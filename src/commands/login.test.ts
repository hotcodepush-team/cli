import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveDiagnosticText } from '../../test/diagnostics.js';
import { PACKAGE_JSON } from '../config/consts.js';
import { openBrowser } from '../utils/browser.js';
import { runCli } from '../utils/cli.js';
import { LoginDeniedError, LoginExpiredError } from '../utils/errors.js';
import { readUserConfig, writeUserConfig } from '../utils/user-config.js';
import loginCommand from './login.js';

const keyring = vi.hoisted(() => ({
  deletePassword: vi.fn(),
  getPassword: vi.fn(),
  setPassword: vi.fn(),
}));

vi.mock('@napi-rs/keyring', () => ({
  Entry: vi.fn(function () {
    return keyring;
  }),
}));
vi.mock('node:timers/promises', () => ({ setTimeout: vi.fn() }));
vi.mock('../utils/browser.js', () => ({ openBrowser: vi.fn() }));

const API_URL = 'https://api.example.com';

const DEVICE_AUTHORIZATION = {
  device_code: 'device-code-1',
  expires_in: 1800,
  interval: 5,
  user_code: 'WDJBMJHT',
  verification_uri: 'https://console.example.com/device',
  verification_uri_complete:
    'https://console.example.com/device?user_code=WDJBMJHT',
};

const SESSION_EXPIRES_AT = '2099-01-01T00:00:00.000Z';

const SESSION = {
  session: {
    expiresAt: SESSION_EXPIRES_AT,
    id: 'session-1',
    userId: 'user-1',
  },
  user: { email: 'anna@example.com', id: 'user-1', name: 'Anna Example' },
};

const TOKEN = {
  access_token: 'session-token-1',
  expires_in: 2592000,
  scope: '',
  token_type: 'Bearer',
};

const originalStdinIsTty = process.stdin.isTTY;
const originalStdoutIsTty = process.stdout.isTTY;

function captureStdout() {
  const stdoutWrite = vi
    .spyOn(process.stdout, 'write')
    .mockImplementation(() => true);
  return {
    clear: () => stdoutWrite.mockClear(),
    read: () => stdoutWrite.mock.calls.map(([chunk]) => String(chunk)).join(''),
  };
}

function respondWithDeviceError(error: string): Response {
  return Response.json(
    { error, error_description: 'A device-flow error' },
    { status: 400 },
  );
}

function runLogin(flags: string[]) {
  return runCli(
    { login: () => import('./login.js') },
    { argv: ['login', ...flags], meta: PACKAGE_JSON },
  );
}

describe('login', () => {
  let configHomePath: string;
  const fetchMock = vi.fn<typeof fetch>();

  function readDiagnostics(): string {
    return resolveDiagnosticText(
      vi
        .mocked(process.stderr.write)
        .mock.calls.map(([chunk]) => String(chunk))
        .join(''),
    );
  }

  function readRequests(): Request[] {
    return fetchMock.mock.calls.map(
      ([input, init]) => new Request(input, init),
    );
  }

  beforeEach(() => {
    configHomePath = mkdtempSync(join(tmpdir(), 'hotcodepush-'));
    vi.stubEnv('APPDATA', configHomePath);
    vi.stubEnv('XDG_CONFIG_HOME', configHomePath);
    vi.stubEnv('CI', undefined);
    vi.stubEnv('HOTCODEPUSH_UPDATE_NOTICE_DISABLED', '1');
    vi.stubGlobal('fetch', fetchMock);
    process.stdin.isTTY = true;
    process.stdout.isTTY = true;
    vi.useFakeTimers({ toFake: ['Date'] });
    keyring.setPassword.mockReset();
    fetchMock.mockReset();
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    writeUserConfig({ apiUrl: API_URL });
  });

  afterEach(() => {
    process.stdin.isTTY = originalStdinIsTty;
    process.stdout.isTTY = originalStdoutIsTty;
    vi.unstubAllGlobals();
    vi.useRealTimers();
    rmSync(configHomePath, { force: true, recursive: true });
  });

  it('should store the session token and the session id when the login is approved', async () => {
    fetchMock
      .mockResolvedValueOnce(Response.json(DEVICE_AUTHORIZATION))
      .mockResolvedValueOnce(respondWithDeviceError('authorization_pending'))
      .mockResolvedValueOnce(Response.json(TOKEN))
      .mockResolvedValueOnce(Response.json(SESSION));

    await loginCommand.action({}, undefined);

    expect(keyring.setPassword).toHaveBeenCalledWith('session-token-1');
    expect(readUserConfig()).toEqual({
      apiUrl: API_URL,
      sessionExpiresAt: SESSION_EXPIRES_AT,
      sessionId: 'session-1',
    });
    expect(openBrowser).toHaveBeenCalledWith(
      DEVICE_AUTHORIZATION.verification_uri_complete,
    );
    expect(readDiagnostics()).toBe(
      'Open https://console.example.com/device?user_code=WDJBMJHT and approve the code WDJBMJHT.\nWaiting for the approval…\n',
    );
    expect(console.log).toHaveBeenCalledWith(
      'Logged in as Anna Example (anna@example.com).',
    );
    const [codeRequest, tokenRequest, , sessionRequest] = readRequests();
    expect(codeRequest?.url).toBe(`${API_URL}/v1/auth/device/code`);
    expect(await codeRequest?.json()).toEqual({ client_id: 'hotcodepush-cli' });
    expect(codeRequest?.headers.get('X-HotCodePush-Client')).toBe(
      `cli/${PACKAGE_JSON.version}`,
    );
    expect(codeRequest?.headers.get('Authorization')).toBeNull();
    expect(await tokenRequest?.json()).toEqual({
      client_id: 'hotcodepush-cli',
      device_code: 'device-code-1',
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    });
    expect(sessionRequest?.url).toBe(`${API_URL}/v1/auth/get-session`);
    expect(sessionRequest?.headers.get('Authorization')).toBe(
      'Bearer session-token-1',
    );
  });

  it('should send the cli as the user agent on every request', async () => {
    fetchMock
      .mockResolvedValueOnce(Response.json(DEVICE_AUTHORIZATION))
      .mockResolvedValueOnce(Response.json(TOKEN))
      .mockResolvedValueOnce(Response.json(SESSION));

    await loginCommand.action({}, undefined);

    expect(
      readRequests().map(request => request.headers.get('User-Agent')),
    ).toEqual(Array(3).fill(`hotcodepush-cli/${PACKAGE_JSON.version}`));
  });

  it("should poll at the server's interval", async () => {
    fetchMock
      .mockResolvedValueOnce(
        Response.json({ ...DEVICE_AUTHORIZATION, interval: 7 }),
      )
      .mockResolvedValueOnce(respondWithDeviceError('authorization_pending'))
      .mockResolvedValueOnce(Response.json(TOKEN))
      .mockResolvedValueOnce(Response.json(SESSION));

    await loginCommand.action({}, undefined);

    expect(vi.mocked(setTimeout).mock.calls).toEqual([[7000], [7000]]);
  });

  it('should poll five seconds slower from a slow_down on', async () => {
    fetchMock
      .mockResolvedValueOnce(Response.json(DEVICE_AUTHORIZATION))
      .mockResolvedValueOnce(respondWithDeviceError('slow_down'))
      .mockResolvedValueOnce(respondWithDeviceError('authorization_pending'))
      .mockResolvedValueOnce(Response.json(TOKEN))
      .mockResolvedValueOnce(Response.json(SESSION));

    await loginCommand.action({}, undefined);

    expect(vi.mocked(setTimeout).mock.calls).toEqual([
      [5000],
      [10000],
      [10000],
    ]);
  });

  it('should throw `login_expired` when the code expires before it is approved', async () => {
    fetchMock
      .mockResolvedValueOnce(Response.json(DEVICE_AUTHORIZATION))
      .mockResolvedValueOnce(respondWithDeviceError('expired_token'));

    await expect(loginCommand.action({}, undefined)).rejects.toThrow(
      LoginExpiredError,
    );
    expect(keyring.setPassword).not.toHaveBeenCalled();
  });

  it('should throw `login_denied` and delete the kept code when the login is denied', async () => {
    fetchMock
      .mockResolvedValueOnce(Response.json(DEVICE_AUTHORIZATION))
      .mockResolvedValueOnce(respondWithDeviceError('access_denied'));

    await expect(loginCommand.action({}, undefined)).rejects.toThrow(
      LoginDeniedError,
    );
    expect(keyring.setPassword).not.toHaveBeenCalled();
    expect(readUserConfig()).not.toHaveProperty('pendingDeviceCode');
  });

  it('should poll again after a dropped connection, a server error and the rate limit', async () => {
    fetchMock
      .mockResolvedValueOnce(Response.json(DEVICE_AUTHORIZATION))
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(new Response('Bad Gateway', { status: 502 }))
      .mockResolvedValueOnce(
        Response.json(
          { code: 'rate_limited', message: 'Too many requests.' },
          { status: 429 },
        ),
      )
      .mockResolvedValueOnce(Response.json(TOKEN))
      .mockResolvedValueOnce(Response.json(SESSION));

    await loginCommand.action({}, undefined);

    expect(vi.mocked(setTimeout).mock.calls).toEqual([
      [5000],
      [5000],
      [5000],
      [5000],
    ]);
    expect(keyring.setPassword).toHaveBeenCalledWith('session-token-1');
  });

  it("should throw `login_expired` at the code's own expiry without asking again", async () => {
    vi.mocked(setTimeout).mockImplementation(async delay => {
      vi.setSystemTime(Date.now() + (delay ?? 0));
    });
    fetchMock
      .mockResolvedValueOnce(
        Response.json({ ...DEVICE_AUTHORIZATION, expires_in: 12 }),
      )
      .mockResolvedValueOnce(respondWithDeviceError('authorization_pending'))
      .mockResolvedValueOnce(new Response('Bad Gateway', { status: 502 }));

    await expect(loginCommand.action({}, undefined)).rejects.toThrow(
      LoginExpiredError,
    );
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(keyring.setPassword).not.toHaveBeenCalled();
  });

  it('should keep the code while it polls, so a login killed before the approval is redeemed by the next', async () => {
    let keptUserConfig: unknown;
    fetchMock
      .mockResolvedValueOnce(Response.json(DEVICE_AUTHORIZATION))
      .mockImplementationOnce(async () => {
        keptUserConfig = readUserConfig();
        return respondWithDeviceError('authorization_pending');
      })
      .mockResolvedValueOnce(Response.json(TOKEN))
      .mockResolvedValueOnce(Response.json(SESSION));

    await loginCommand.action({}, undefined);

    expect(keptUserConfig).toMatchObject({
      pendingDeviceCode: 'device-code-1',
      pendingUserCode: 'WDJBMJHT',
      pendingVerificationUrl: DEVICE_AUTHORIZATION.verification_uri_complete,
    });
    expect(readUserConfig()).toEqual({
      apiUrl: API_URL,
      sessionExpiresAt: SESSION_EXPIRES_AT,
      sessionId: 'session-1',
    });
  });

  it("should pass any other answer of the device flow through as the API's error", async () => {
    fetchMock
      .mockResolvedValueOnce(Response.json(DEVICE_AUTHORIZATION))
      .mockResolvedValueOnce(respondWithDeviceError('invalid_grant'));

    await expect(loginCommand.action({}, undefined)).rejects.toMatchObject({
      code: 'invalid_grant',
      message: 'A device-flow error',
    });
  });

  it('should keep the stored API URL and log in against it when --api-url is not passed', async () => {
    fetchMock
      .mockResolvedValueOnce(Response.json(DEVICE_AUTHORIZATION))
      .mockResolvedValueOnce(Response.json(TOKEN))
      .mockResolvedValueOnce(Response.json(SESSION));

    const exitCode = await runLogin([]);

    expect(exitCode).toBe(0);
    expect(readUserConfig()).toEqual({
      apiUrl: API_URL,
      sessionExpiresAt: SESSION_EXPIRES_AT,
      sessionId: 'session-1',
    });
    expect(readRequests()[0]?.url).toBe(`${API_URL}/v1/auth/device/code`);
  });

  describe('when --api-url is passed', () => {
    const OTHER_API_URL = 'https://api.other.example.com';

    it('should store the URL without its trailing slash before the device authorization and log in against it', async () => {
      let storedUserConfig: unknown;
      fetchMock
        .mockImplementationOnce(async () => {
          storedUserConfig = readUserConfig();
          return Response.json(DEVICE_AUTHORIZATION);
        })
        .mockResolvedValueOnce(Response.json(TOKEN))
        .mockResolvedValueOnce(Response.json(SESSION));

      const exitCode = await runLogin(['--api-url', `${OTHER_API_URL}/`]);

      expect(exitCode).toBe(0);
      expect(storedUserConfig).toEqual({ apiUrl: OTHER_API_URL });
      expect(readUserConfig()).toEqual({
        apiUrl: OTHER_API_URL,
        sessionExpiresAt: SESSION_EXPIRES_AT,
        sessionId: 'session-1',
      });
      expect(readRequests().map(request => request.url)).toEqual([
        `${OTHER_API_URL}/v1/auth/device/code`,
        `${OTHER_API_URL}/v1/auth/device/token`,
        `${OTHER_API_URL}/v1/auth/get-session`,
      ]);
    });

    it.each(['api.example.com', 'ftp://api.example.com', '/v1'])(
      'should exit 2 with `invalid_parameter` and keep the stored URL when it is %s',
      async apiUrl => {
        const stdout = captureStdout();

        const exitCode = await runLogin(['--api-url', apiUrl, '--json']);

        expect(exitCode).toBe(2);
        expect(JSON.parse(stdout.read())).toEqual({
          error: {
            code: 'invalid_parameter',
            fix: 'Run the command with --help to see its options.',
            message:
              'The value of --api-url is invalid. Expected an absolute http or https URL such as https://api.example.com.',
          },
        });
        expect(readUserConfig()).toEqual({ apiUrl: API_URL });
        expect(fetchMock).not.toHaveBeenCalled();
      },
    );
  });

  describe('when it cannot wait for the approval', () => {
    it('should keep the code and print the URL and the code as JSON, exiting 3 without polling', async () => {
      vi.setSystemTime(new Date('2026-09-29T10:00:00.000Z'));
      const stdout = captureStdout();
      fetchMock.mockResolvedValueOnce(Response.json(DEVICE_AUTHORIZATION));

      const exitCode = await runLogin(['--json', '--no-input']);

      expect(exitCode).toBe(3);
      expect(JSON.parse(stdout.read())).toEqual({
        error: {
          code: 'not_logged_in',
          fix: 'Approve at https://console.example.com/device?user_code=WDJBMJHT with code WDJBMJHT, then run "hotcodepush login" again.',
          message: 'You are not logged in.',
        },
      });
      expect(readUserConfig()).toEqual({
        apiUrl: API_URL,
        pendingDeviceCode: 'device-code-1',
        pendingDeviceCodeExpiresAt: '2026-09-29T10:30:00.000Z',
        pendingUserCode: 'WDJBMJHT',
        pendingVerificationUrl:
          'https://console.example.com/device?user_code=WDJBMJHT',
      });
      expect(readRequests().map(request => request.url)).toEqual([
        `${API_URL}/v1/auth/device/code`,
      ]);
      expect(setTimeout).not.toHaveBeenCalled();
      expect(openBrowser).not.toHaveBeenCalled();
    });

    it('should exit 3 without polling when in CI', async () => {
      vi.stubEnv('CI', 'true');
      vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
      fetchMock.mockResolvedValueOnce(Response.json(DEVICE_AUTHORIZATION));

      const exitCode = await runLogin([]);

      expect(exitCode).toBe(3);
      expect(fetchMock).toHaveBeenCalledOnce();
    });

    it('should log in with the kept code on the next login once it is approved', async () => {
      const stdout = captureStdout();
      fetchMock.mockResolvedValueOnce(Response.json(DEVICE_AUTHORIZATION));
      await runLogin(['--json', '--no-input']);
      fetchMock
        .mockResolvedValueOnce(Response.json(TOKEN))
        .mockResolvedValueOnce(Response.json(SESSION));
      stdout.clear();

      const exitCode = await runLogin(['--json', '--no-input']);

      expect(exitCode).toBe(0);
      expect(JSON.parse(stdout.read())).toEqual({ user: SESSION.user });
      expect(keyring.setPassword).toHaveBeenCalledWith('session-token-1');
      expect(readUserConfig()).toEqual({
        apiUrl: API_URL,
        sessionExpiresAt: SESSION_EXPIRES_AT,
        sessionId: 'session-1',
      });
      const [, tokenRequest, sessionRequest] = readRequests();
      expect(tokenRequest?.url).toBe(`${API_URL}/v1/auth/device/token`);
      expect(await tokenRequest?.json()).toMatchObject({
        device_code: 'device-code-1',
      });
      expect(sessionRequest?.url).toBe(`${API_URL}/v1/auth/get-session`);
      expect(setTimeout).not.toHaveBeenCalled();
    });
  });

  describe('when a non-interactive login kept a code', () => {
    const KEPT_VERIFICATION_URL =
      'https://console.example.com/device?user_code=KEPTCODE';

    function writeKeptCode(expiresAt: Date): void {
      writeUserConfig({
        apiUrl: API_URL,
        pendingDeviceCode: 'device-code-0',
        pendingDeviceCodeExpiresAt: expiresAt.toISOString(),
        pendingUserCode: 'KEPTCODE',
        pendingVerificationUrl: KEPT_VERIFICATION_URL,
      });
    }

    beforeEach(() => {
      writeKeptCode(new Date(Date.now() + 60_000));
    });

    it('should exit 1 with `login_denied` and delete the kept code when it was denied', async () => {
      const stdout = captureStdout();
      fetchMock.mockResolvedValueOnce(respondWithDeviceError('access_denied'));

      const exitCode = await runLogin(['--json', '--no-input']);

      expect(exitCode).toBe(1);
      expect(JSON.parse(stdout.read())).toMatchObject({
        error: { code: 'login_denied' },
      });
      expect(readRequests().map(request => request.url)).toEqual([
        `${API_URL}/v1/auth/device/token`,
      ]);
      expect(readUserConfig()).toEqual({ apiUrl: API_URL });
    });

    it.each(['expired_token', 'invalid_grant'])(
      'should keep a new code instead when the kept one answers %s',
      async error => {
        captureStdout();
        fetchMock
          .mockResolvedValueOnce(respondWithDeviceError(error))
          .mockResolvedValueOnce(Response.json(DEVICE_AUTHORIZATION));

        const exitCode = await runLogin(['--json', '--no-input']);

        expect(exitCode).toBe(3);
        expect(readRequests().map(request => request.url)).toEqual([
          `${API_URL}/v1/auth/device/token`,
          `${API_URL}/v1/auth/device/code`,
        ]);
        expect(readUserConfig()).toMatchObject({
          pendingDeviceCode: 'device-code-1',
          pendingUserCode: 'WDJBMJHT',
        });
      },
    );

    it('should request a new code without asking about the kept one when it expired', async () => {
      captureStdout();
      writeKeptCode(new Date(Date.now() - 1));
      fetchMock.mockResolvedValueOnce(Response.json(DEVICE_AUTHORIZATION));

      await runLogin(['--json', '--no-input']);

      expect(readRequests().map(request => request.url)).toEqual([
        `${API_URL}/v1/auth/device/code`,
      ]);
      expect(readUserConfig().pendingDeviceCode).toBe('device-code-1');
    });

    it('should show the kept code again and exit 3 when it still waits for its approval', async () => {
      const stdout = captureStdout();
      fetchMock.mockResolvedValueOnce(
        respondWithDeviceError('authorization_pending'),
      );

      const exitCode = await runLogin(['--json', '--no-input']);

      expect(exitCode).toBe(3);
      expect(JSON.parse(stdout.read())).toEqual({
        error: {
          code: 'not_logged_in',
          fix: `Approve at ${KEPT_VERIFICATION_URL} with code KEPTCODE, then run "hotcodepush login" again.`,
          message: 'You are not logged in.',
        },
      });
      expect(fetchMock).toHaveBeenCalledOnce();
      expect(readUserConfig().pendingDeviceCode).toBe('device-code-0');
    });

    it('should show the kept code and poll it when interactive and it still waits', async () => {
      fetchMock
        .mockResolvedValueOnce(respondWithDeviceError('authorization_pending'))
        .mockResolvedValueOnce(respondWithDeviceError('authorization_pending'))
        .mockResolvedValueOnce(Response.json(TOKEN))
        .mockResolvedValueOnce(Response.json(SESSION));

      await loginCommand.action({}, undefined);

      expect(readDiagnostics()).toBe(
        `Open ${KEPT_VERIFICATION_URL} and approve the code KEPTCODE.\nWaiting for the approval…\n`,
      );
      expect(openBrowser).toHaveBeenCalledWith(KEPT_VERIFICATION_URL);
      expect(vi.mocked(setTimeout).mock.calls).toEqual([[5000], [5000]]);
      const tokenRequests = readRequests().slice(0, 3);
      for (const tokenRequest of tokenRequests) {
        expect(tokenRequest.url).toBe(`${API_URL}/v1/auth/device/token`);
        expect(await tokenRequest.json()).toMatchObject({
          device_code: 'device-code-0',
        });
      }
      expect(readUserConfig()).toEqual({
        apiUrl: API_URL,
        sessionExpiresAt: SESSION_EXPIRES_AT,
        sessionId: 'session-1',
      });
    });
  });
});
