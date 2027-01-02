# CLAUDE.md

`hotcodepush`, the HotCodePush CLI: the npm package and the binary that set up, release and manage over-the-air (OTA) updates from the terminal and CI.
The repo is public and MIT; the commands in `src/registry.ts`'s registry are built, for React Native, Expo, Capacitor and Cordova projects, and the rest of the spec arrives issue by issue.
Stack: TypeScript compiled by `tsc` into ESM in `dist/`, zodline and zod for the commands, `@hotcodepush/node` for the API, `@clack/prompts` for the prompts, `@napi-rs/keyring` for the token, ESLint, Prettier, Vitest, Node 22 as the floor, developed on 24.

The plan is the private `handbook` repo, checked out beside this one: `../handbook/docs/`.
Its `cli.md` is the spec — every command, flag, file, error code and exit code — and `repositories.md` › _The CLI's structure_ the layout; both are binding, with `api.md` for the API the commands call.
When code and plan disagree, stop and surface it; never improvise.

## Layout

```
src/
  index.ts     the entry point: runs the command line through the registry
  registry.ts  the registry: space-separated command names, each a lazy import
  commands/    a folder per noun and a file per verb, channel/create.ts, resource-file/write.ts; the standalone commands flat, login.ts, logout.ts, whoami.ts, doctor.ts, init.ts, open.ts, fingerprint.ts, completion.ts, api.ts;
               init/steps.ts beside init.ts: init's step runner
  resources/   a file per command noun in the plural of the API paths, mass nouns as they are, holding what the noun's commands share: its option shape (--channel),
               the fetch functions that turn the flag into the resource, the pure resolvers and the formatters: apps, audience, binaries, bundles, devices, invitations, members,
               organizations, resource-files, signing-keys, sso-providers, statistics, telemetry-exports, usage, webhooks; a noun past about 200 lines is a folder split by job,
               channels/ (fetch, fields) and releases/ (fetch, conditions, progression, output, serving); a noun with no shared code has no file
  frameworks/  framework detection and the build's directory, one module per framework behind one interface and the registry line in index.ts that makes the CLI package it,
               React Native's release build, which Expo's module runs too, the SDK package's install and check, the native projects as named or asked for,
               the native glue the Capacitor and Cordova modules name, the native-project edits: the binary create phase in the Xcode project, the lines a React Native project is wired with,
               and the build step both build commands share
  upload/      the bundle upload path: the files of a build hashed, their gzip copies, the pack writer, the project's fingerprint through the protocol's recipe,
               the git provenance, the private key an upload is given, read into the pair that signs, and the writer of its file, the upload flow and the flags of a bundle upload read into its options
  utils/       what belongs to no noun: the runner, command resolution and did-you-mean, the CLI's `defineCommand` and the authentication gate, the error catalog and its one mapping,
               the diagnostics on stderr, the global options, environment detection, config.json, the token store, the auth client, the login flow, the signed-in user and its credential line,
               the API client, hotcodepush.json and its directory, the JSON files a person edits, package.json reading, a reference told apart as an id or a number,
               a resource by id or name, the name=value pairs of a flag, the file a flag names, the arguments a command takes too many of, the device hosts derived from the API URL, the prompts and the confirmation, the pages of a list, the boolean flag,
               a nullable field from its flag and its clear flag, a duration as a time bound, the package manager and its visible runs, the outcome rows init and doctor print,
               the progress lines, the browser opener, the JSON, tables and details output, the settled delivery of a webhook or the telemetry export, the telemetry, the update notice,
               the shell completion: the command tree, a script builder per shell and the script files the build writes and `completion` reads
  config/      consts: the API URL, the client id and header, the config file, the completion scripts' folder, the docs and issues URLs,
               the keyring entry, package.json, the project file, the SDK packages' names and pinned specs,
               the manual step that runs `init`
test/          the command tests' harness, the API faked behind fetch, their fixtures, the release routes
               and the Capacitor project a test writes, with the pbxproj of `cap add ios`, its Gradle file and the old resource reference, the fingerprint inputs,
               the Cordova project with its `config.xml` and the native glue a platform copy carries, the React Native project with its pbxproj,
               the protocol's fixtures read from the installed package; never built
scripts/       the build's last step: the completion scripts written into dist/completion/
dist/          the build output, never committed
```

Tests live beside the code they test, `*.test.ts` next to the file.
There is no `services/` and no `types/`: `@hotcodepush/node` is the API layer and the type source, pinned to an exact npm version.
The one exception is Better Auth's `/v1/auth/*` slice, reached through `better-auth/client` in `utils/auth-client.ts`, as the handbook's architecture.md places it.

## Commands

| Command             | Does                                                          |
| ------------------- | ------------------------------------------------------------- |
| `npm run build`     | compile `src/` into `dist/`                                   |
| `npm run fmt`       | ESLint's fixes and Prettier                                   |
| `npm run lint`      | ESLint and Prettier's check                                   |
| `npm test`          | Vitest                                                        |
| `npm run typecheck` | `tsc --noEmit`, tests included                                |
| `npm run verify`    | lint, typecheck, test and build, the local gate before a push |

Run `npm run fmt` before every commit; lint, typecheck, test and build must pass, as `ci.yml` checks on every push to `main` and every pull request, on Ubuntu, macOS and Windows, each on Node 22 and 24.
`.prettierignore` keeps the `CHANGELOG.md` and manifest that release-please writes as it writes them.
A test of a POSIX file mode is skipped on Windows, which has none: a file there is protected by the access list of its folder, the user profile's for `config.json` and the project's own for a private key file.
`node dist/index.js --help` runs the build locally.
`ci.yml`'s `preview` job publishes every push to `main` and every pull request to pkg.pr.new, so a build can be tried before its release: `npm install --save-dev https://pkg.pr.new/hotcodepush-team/cli/hotcodepush@<sha>`.
Consumers pin a released npm version.
Release-please keeps a release pull request open on `main`, and merging it tags the release.
`release.yml` then sets the telemetry keys from the repository variables and publishes to npm with provenance over OIDC, `prepublishOnly` building a clean `dist/` first.

## Adding a command

1. `src/commands/<noun>/<verb>.ts`, or `src/commands/<name>.ts` for a standalone one, default-exports the CLI's `defineCommand` from `utils/command.ts`, zodline's with one more field.
2. Its options are `defineCommandOptions({ … })`, so the global options come with every command; a global option the command gives its own meaning, `app transfer`'s `--organization`, joins its shape with its own description.
3. It has a `description` and exactly two `examples`, which end its `--help`.
4. One line joins the registry in `src/registry.ts`: `'channel create': () => import('./commands/channel/create.js')`.
5. The runner authenticates before the action runs; a command that works without a login, as the build step and `doctor` do, declares `authentication: 'optional'` after its description.

## Adding a framework

1. `src/frameworks/<framework>.ts` exports a `FrameworkModule`: the package that detects it and whether its config file is there, which breaks a tie, the build output, read when the upload runs, or the reason there is none, the optional `nativeGluePaths` left out of the embedded manifest and of an upload, what `init` installs and wires,
   what `doctor` checks.
2. One line joins the registry in `src/frameworks/index.ts`.
   One subpath joins `exports` in `package.json`, `./frameworks/<framework>` with its `types` and `default`: the bridges' CI imports the module from the installed CLI to wire a fresh app as `init` does, and nothing else of `dist/` is exported.
3. Nothing outside the module names the framework: a command asks the module, never a config file or a path of its own.

Capacitor's module reads `capacitor.config` as text and no native file, `webDir` when the upload runs, and a config with no `webDir` readable as a quoted string makes `--path` required, `missing_parameter` naming the reason; Cordova's reads `config.xml` through `fast-xml-parser` for the file-mode preference alone. The store build's identity comes from the build on every framework, never from a project file: the hook script passes the version and the build number it read from the processed `Info.plist` or the variant. React Native and Capacitor are wired the same way, `init` adding the phase and the Gradle line; Expo's config plugin and Cordova's plugin wire themselves.
Capacitor's `import` check looks for the SDK's package name, quoted, in the entry file and in the script and component files under `src/`, since the import tells the SDK the app rendered. `init`'s `import` step writes that import itself, in the entry file that the module script of the root `index.html` names, or else the `browser` or `main` build option of `angular.json`, in `frameworks/capacitor-entry-file.ts`: one import line before the first import line of the file, recognised afterwards by the same check.
A project where neither file names a script file gets no edit: the step stops with `entry_file_unknown`, the import to add being the manual step.
React Native's and Expo's have no build output to read and share React Native's release build in `frameworks/react-native-build.ts`: `packageReactNativeBundle` runs the module's bundler and Hermes' compiler for the one platform the command names into its packaging directory, `collectEmbeddedFiles` takes `main.jsbundle` and `assets/` out of the app the Xcode phase points at, the native build passes the identity and `--resource-file-path` in.
The bundler is all the two differ in there: `react-native bundle` with the project's entry file for React Native, `expo export:embed`, which resolves the entry file itself, for Expo.
`--path` is the prepared bundle directory of the one platform `--platform` names, refused without the JavaScript under the name that platform's app loads.
`--platform` takes one value, in `frameworks/platform.ts`: a framework with `packageBundle` makes a bundle serve one platform, so `bundle upload`, `release create` where it uploads or promotes and `release rollback` require it there, asked on a terminal and `missing_parameter` otherwise; on Capacitor and Cordova it narrows the shared bundle, both platforms by default. The upload reads the framework from the project, `--from-channel` and `rollback` from the app.
One run makes one release on one channel: `--channel` is single, `release create --json` prints the release, its dry run the audience and `bundle upload --json` the bundle, each one object.
React Native's wiring is four edits, each recognised afterwards by what it wrote: the Xcode phase through the `xcode` package, and one line each in `build.gradle`, the Swift file that overrides `bundleURL()` (`SceneDelegate.swift` from React Native 0.88, `AppDelegate.swift` before) and `MainApplication.kt`, in `frameworks/react-native-project.ts`. A missing or non-template file, `AppDelegate.mm`, `MainApplication.java` or no app Gradle file, is the manual step, `native_project` naming it, never a skipped edit; an `AppDelegate.mm` returning `[HotCodePush bundleURL]` or a `MainApplication.java` using `HotCodePushReactHost` counts as wired, so `init` leaves it alone and `doctor` passes it.
Expo's wiring is one entry, the SDK's config plugin in the plugins of the JSON app config, `app.config.json` before `app.json`, and a project without an app config gets an `app.json`; the plugin makes React Native's four edits at prebuild, so the module names no native file and `init` runs no prebuild.
A project with an app config that is code, or with a JSON one that does not parse, gets no edit: the entry to add is the manual step.
`doctor`'s `hook` row finds the entry in either app config: among the plugins of a JSON config it parses, otherwise by the package's name in the text, never by evaluating code.

## Rules the code does not show

- **A command throws, the entry point exits.**
  A command never calls `process.exit`: it throws an error from `utils/errors.ts`, and `runCli` maps it to the message and the exit code once.
  A new code joins that catalog as a class with its code, exit code, message and fix, and gets its section at `hotcodepush.com/docs/cli/errors#<code>`.
- **An error is three lines**: what happened, what to do, then the docs URL, the one place the code appears; an API error has no fix, so two; `--json` carries the code.
  The message and the fix each start with a capital letter and end with a full stop, in plain English; a stack trace only with `--verbose`.
  Every text a person reads, descriptions, warnings, notices and empty-list lines included, is whole sentences: no semicolon joins two clauses, and a default reads `Defaults to X.`
- **Diagnostics go through `utils/diagnostics.ts`** on stderr: `printError`, `printWarning`, `printNotice`, `printSuccess`, each one symbol and its lines with no gutter around them; nothing else writes a symbol or a `Warning:` prefix. The prompts render one line each through `utils/prompt-renderers.ts`, our renderers on clack's core, the answer staying on the question's line.
  Advice, a next step or a hint, is a notice, never a line of the result.
- **A result is a sentence and rows**, `printResult` in `utils/output.ts`: what the command did, then aligned label and value rows, the `ID` first and every long value, a key, a URL, a path or a secret, in a row of its own, never inside the sentence.
  On a terminal the sentence carries the success symbol, the rows are indented and a blank line follows; when stdout is no terminal, the same lines are plain.
  A read prints `printDetails` rows or a `printTable`, and the caller separates stacked blocks with one blank line on every stream, `printResultGap` between two results, since a result's own blank line is terminal-only.
  A non-event, nothing deleted, nothing to revoke, no session, a page only opened, is a plain sentence or plain rows, never a result, so the success symbol claims nothing.
- **API errors pass through verbatim**, their code and message as received, never re-mapped and with no fix; the CLI's catalog covers only what happens before or without the API.
- **`api` is the API as typed**: `commands/api.ts` sends one request through the client's `request` and prints the response body, JSON as `printJson` prints it and anything else as the bytes received.
  It fills `{appId}` and `{organizationId}` through `fetchAppId` and `fetchOrganizationId`, refuses any other placeholder before a request, and adds a missing leading slash, since Git Bash on Windows rewrites an argument that has one.
  It confirms nothing, and `--json` changes the format of its errors alone. A new option joins it only when a caller asks for it.
- **Exit codes**: `0` done, `1` an error, `2` a missing or invalid parameter, `3` not logged in, `4` a confirmation required without `--yes`.
- **Parameters are the API's field names**, `--rollout-percent`, `--channel`: nothing is renamed between the console, the API and the terminal.
  The one exception is a version: `--version` is the CLI's own flag, so a bundle's `version` is `--bundle-version` and a binary's `version` and `build` are `--binary-version` and `--binary-build`, the names a device's `binaryVersion` and `binaryBuild` already carry.
  A condition flag is named after the device field it ranges over, `--binary-version <range>` and `--os-version <range>` on `release create` and `audience get`, while a resource flag stays `--<noun> <id|name>`.
  The schema key is the camelCase field, and zodline takes the kebab-case flag.
- **Options are optional in the schema.**
  A missing required parameter is a prompt when interactive and a `MissingParameterError` naming the flag otherwise, never a zod error.
- **A nullable field a command updates has a `--clear-<field>` flag that sends null**; `--<field>` and `--clear-<field>` together are refused, and a flag left out is a field left out.
- **Interactive** means a TTY on stdin and stdout, not in CI as `ci-info` detects it, and neither `--yes` nor `--no-input`, which `isInteractive(options)` decides; nothing prompts without it.
  `--json` only formats: at a terminal a command under `--json` still asks, on stderr, and a program reading stdout gets `missing_parameter` naming the flag.
- **A command confirms once** when it changes what devices receive, sends something to a person or cannot be undone, stating the consequence.
  `--yes` skips the question; non-interactive without `--yes` throws `ConfirmationRequiredError`; creates and reads never confirm.
- **`--json` is data only on stdout**: the human output's content and nothing else; prompts, progress lines and notices go to stderr.
  An error under `--json` is `{ "error": { "code", "message", "fix" } }` with its exit code; without `--json`, output goes to stdout and diagnostics to stderr.
  `--json` prints the rows as the API serves them; what the CLI joins or computes for a reader, the fleet's counts per release, channel and binary, the progression step and gate, the caller's roles, the SSO URLs and TXT record name, is human output only.
- **A command asks the API only for the relations it reads**: a relation joins a read only when the command's human output, a prompt, a confirmation or its logic reads the embedded row, and `--json` prints the row as that one read returned it.
  A shared fetch function takes the relations from its caller, as `fetchReleaseInChannel`, `fetchReleaseLog`, `waitUntilLive` and `fetchMember` do, so each command names its own, an empty list where it reads none.
  `release create` keeps `bundle` and `channel` on the release it prints, since a pipeline reads the bundle number and the channel name from that JSON, such as the HotCodePush Release Action. No command takes a `--relations` flag.
- **Colour** only where `isColorEnabled(stream)` holds: a TTY, no `NO_COLOR`, no `TERM=dumb`.
  zodline colours its help regardless, so `runCli` strips the codes from its output where colour is off.
- **Commands call commands, and stdout is one document**: a command that needs what another does runs that command's action in place, never a copy of its logic.
  Under `--json` stdout carries exactly one JSON document, the outer command's, so a nested action never runs under `--json`: the step is `skipped` and its row names the command to run, as `init`'s signing key and first release are, or the outer command calls the shared resource function and folds the result into its own document.
  Without `--json` the nested command prints as it would alone.
- **A command that reports several outcomes** — `init`'s steps, `doctor`'s checks — prints them itself and ends with `ReportedFailureError` when one failed,
  so the exit code is set without a second message; nothing else throws it.
  Under `--json` a stopped step and a failed check carry a `code`: the error's code, or the reason a check built itself, such as `wiring_missing`.
- **`init` edits only what it can recognise afterwards**: the Xcode project gains one run-script phase through the `xcode` package and loses the resource reference an earlier `init` added,
  a React Native or Capacitor project's other files one line each,
  an Expo project's JSON app config one plugin entry,
  and `init` names the files it will change and asks once before touching them.
- **The token** is `readToken()`: `HOTCODEPUSH_TOKEN` when set, then the keyring, then the `config.json` fallback that any keyring failure latches for the rest of the process.
- **Authentication is a precondition**, `ensureAuthentication` in `utils/authentication.ts`, run by `runCli` before the action unless the command says `optional`: interactively a missing token or a stored `sessionExpiresAt` that has passed and that `get-session` does not renew asks `Log in now?` and runs `logIn` in place; non-interactively only a missing token fails, `not_logged_in`, and the API judges the rest. Nothing retries a command after a 401.
- **The API URL** is `readApiUrl()`: `HOTCODEPUSH_API_BASE_URL` when set, then the URL `login --api-url` stored in `config.json`, then production; an empty variable is unset.
- **An upload never holds a file in memory**: every file is hashed and gzip-compressed through streams into a temporary directory,
  put as a `Blob` opened from disk so the client can retry it, and the Node client splits it into parts above its `SINGLE_UPLOAD_LIMIT_BYTES`; the packs go the same way.
  Only the hashes of the bundle's files the files list answers with `isStored=false` move, each once, then the full pack; the platform derives the deltas and the patches by its own triggers, so the CLI reads no base, fetches no base file and computes no patch (cli#82, 2026-10-10).
- **An upload is signed when `hotcodepush.json` lists a public key**, with the private key it is given:
  the file `--private-key-path` names, otherwise the key's text in `HOTCODEPUSH_SIGNING_KEY`, which a CI sets from a secret; an empty variable is unset.
  The CLI stores no private key and looks for none; `bundle upload` and `release create`, where it uploads, take both, and the key must belong to one of the listed public keys.
  A key is read through Node's key import as PKCS #8 or as PKCS #1, the form Expo's tool writes, with its PEM lines or without them, on one line too.
  Keys listed and no key given is `signing_key_unavailable` before a byte moves, since the app would refuse the unsigned bundle.
  A dry run requires no key, since it signs nothing; a key it is given is still checked.
  A key given while none is listed, a file that cannot be read, an encrypted key, a key that is no RSA key of at least 2048 bits and a key that belongs to no listed public key are `invalid_parameter`, the message naming the flag or the variable the key came through.
  No listed key and no key given means no signature, and the API's `signature_required` passes through.
  The signed bytes are the manifest as the API rebuilds it — the files by path, the platforms sorted, by code units — so `buildManifestToSign` and the API's builder change together.
  `signing-key create` writes the private key as a PEM file of PKCS #8 through Node's key export, to `--private-key-path` or to `hotcodepush-private-key.pem` in the working directory, mode `0600` on macOS and Linux.
  It refuses an existing file and a missing folder before any request, writes the file before it registers the public key and removes it again when the registration fails, and appends the public key to `publicKeys` last; its `--json` carries `privateKeyPath`, never the key.
  `doctor` looks for no key file: it checks that the app has registered the listed public keys and, where the variable is set, that its key belongs to one of them.
  `signing-key add` reads the private key file `--private-key-path` names through the same import, derives the public key from it, refuses a key that is no RSA key of at least 2048 bits before any request, registers the public key and appends it to `publicKeys` unless listed; it writes, copies and moves no key file, and its `--json` is `create`'s without `privateKeyPath`.
  A private key never reaches a message, a progress line or an error.
  Signing is RSA alone, `rsa-v1_5-sha256`, the keys of 4096 bits and none under 2048 taken; `binary create` writes each listed public key into the resource file in the encoding the platform's own API imports — PKCS #1 DER on iOS, SPKI DER on Android — beside its key id, through Node's key export in `resources/resource-files.ts`, never by hand.
- **The platform makes the deltas and the patches, never the CLI**: an upload is the files the app lacks, the signed manifest and the full pack, and the deltas against the bases a channel's devices run, with the main bundle of a React Native or Expo build as a BSDIFF40 patch inside them, are built on the platform after the release.
- **The build step is two commands over one module, `frameworks/build-step.ts`**: `resource-file write` resolves the channel and writes the resource file; `binary create` does the same and creates the binary first, so the file carries its embedded bundle's id. An id is taken as it is and never asks the API; a name is resolved through the API, which alone knows the id the resource file carries, and a name the app lacks fails everywhere with `invalid_parameter`. On Capacitor and Cordova the embedded manifest leaves out `NATIVE_GLUE_PATHS`, and `bundle upload`, `release create`'s upload and its dry run leave out the same glue, with one progress line.
  `resource-file write` never fails for want of a token or an API, in CI too: with `HOTCODEPUSH_OFFLINE=1`, read in `utils/environment.ts`, or without a token, the API is asked nothing, the file carries `channelId: null` or the id it was given, one warning is printed and the exit is 0; an API that cannot be reached or refuses while a name is resolved ends the same way.
  `binary create` is the same on a laptop, warning and creating nothing, and loud in CI: without a token the build fails with `not_logged_in`, exit 3, its fix naming `HOTCODEPUSH_TOKEN`, and a failed resolution or a failed creation fails the build there, the resource file written first, `binary_conflict` under an unbumped build number being a pipeline mistake. `isCi()` decides that alone; whether a binary is created is the hook script's choice, by the build's own variables, never the CLI's.
  A build that bundled nothing — a React Native or Expo debug build, Metro serving its JavaScript — is neither: before any token is read, the file is written with `embeddedBundle: null` and the channel id only where the project named the channel by id, no binary is created, one line on stderr says so and the exit is 0; every check in that build answers `skipped` with `build_debug`.
  The fingerprint is the strict half too: a project the recipe cannot read is `fingerprint_unavailable` on `binary create` and upload alike, never `null`, since a release targets it.
  The device hosts it writes derive from the API URL: none for production, the staging hosts for staging, `<apiUrl>/files` and `/updates` for any other, `HOTCODEPUSH_FILES_BASE_URL` and `HOTCODEPUSH_UPDATES_BASE_URL` overriding.
- **Telemetry is one switch**: `HOTCODEPUSH_TELEMETRY_DISABLED=1` or `DO_NOT_TRACK=1` turns off both the `cli.command_finished` event to PostHog and the unexpected errors to Sentry; the first run on a machine prints the notice on stderr, remembered as `telemetryNoticeShownAt`; `completion`, which a shell runs as it starts, sends neither and prints no notice.
  `runCli` sends both through two `fetch` calls of ours, no SDK, waited for at most 1.5 seconds and silent when they fail: PostHog's capture endpoint takes `command`, `outcome`, `stopped_step` for `init`, `duration_ms`, `cli_version`, `is_ci`, `framework` and `source` under the hashed host name; Sentry's envelope endpoint takes `unexpected` and `unexpected_response` with the code, the command and a stack cut below `node_modules`, never the message.
  The keys are `telemetry.posthogProjectKey` and `telemetry.sentryDsn` in `package.json`, empty in the repository so every build but the release sends nothing; the release build sets them from the repository variables `POSTHOG_PROJECT_KEY` and `SENTRY_DSN` with `npm pkg set` before publishing.
- **The update notice** is one line on stderr after a command once the registry knows a newer version, read from `latestKnownVersion`; `runCli` asks the npm registry beside the command at most once a day by `lastUpdateCheckAt`, a failed check included, with a one-second timeout and silent failures, never in CI, under `HOTCODEPUSH_UPDATE_NOTICE_DISABLED=1` or for `completion`, which prints no notice either.
- **Every login** keeps its device code, expiry, user code and verification URL in `config.json` until approved or denied; the next `login` redeems the code first and, while it is pending, shows the same code again, so an agent sees one output until the person decides.

## Naming

- A name says what the function does on first read: the verb, the object and, where it matters, the qualifier.
- Prefixes from the monorepo's vocabulary: `fetch` HTTP, `resolve` derivations without I/O, `build` functions that assemble a document without sending it; `read`, `write` and `delete` for the files and the keyring.
- Result variables carry the past participle of their operation, `loadedCommands`.
- Alphabetical ordering within a scope.
  The object passed to `defineCommand` is the one exception, read in the order `description`, `authentication`, `examples`, `args`, `options`, `action`: what the command is, how it is called, what it does.
- One thing per function, its name saying which; never a function that both decides something and phrases the message about it.
- Booleans carry `is` or `has`; a state with a moment is a timestamp such as `pausedAt`, never a boolean.
- Every value of a catalog is lowercase snake_case with no prefix, error codes included; a name a platform owns keeps that platform's form: environment variables, HTTP headers, shell command and flag names, identifiers, JSON field names and telemetry event names.
- Never the non-null assertion; nullish coalescing or a real check.
- Test titles read `should <verb> …`, lowercase, conditions starting with `when`.
- A test earns its place by catching a bug nothing else catches, at the lowest layer that can prove it; one test per branch, never per value, and nothing for what the types, the framework or a library guarantee.
- A new test names the behaviour or the bug it proves; if deleting the production code would not fail it, it does not get in.
- Fixtures and examples carry invented data only.
- HotCodePush ships over-the-air (OTA) updates: a surface, the root `--help`, a command's `--help`, a message or the README, writes "over-the-air (OTA) update" on its first mention and "OTA update" after it. "Live update" names the Capacitor offering alone, `capacitor-live-updates`, or sits in a list of alternative names for search, never as the product's own term.
- Prose names the supported frameworks in the order React Native, Expo, Capacitor and Cordova, the larger communities first; a list a reader scans for their own item, such as an enum's choices, a prompt, a tab set or a table, sorts alphabetically. Identifiers and the detection order are logic, not lists.

## Comments

- Comment only what the code cannot say: the why behind a choice, an outside quirk or limit, what a regex matches, a TODO with its issue link. Never what the code does.
- Before adding a comment, try a clearer name or a small extracted function first.
- One or two short plain sentences. Capital letter, full stop, own line above the code. No run-on sentences, no chains of possessives.
- Doc comments (JSDoc, KDoc, `///`, docstrings) only on a package's public API: one line that says what it does, then only what a caller must know.
- Never: section banners, commented-out code, change history, the same comment in two places.

## Agent workspace

- No `.mcp.json`: no server covers this repo's stack yet; the HotCodePush server joins when it exists.
- `.claude/skills/` holds the developer skills copied from `hotcodepush-team/.github` with the skills CLI and pinned in `skills-lock.json`; update them with `npx skills update`.
- `.github/copilot-instructions.md` holds the review criteria, the only Copilot-specific file.
- Commits are conventional commits; `main` is trunk, CI is the gate, and a commit that lands an issue says `Closes #<n>`. A `feat!` commit adds its section to `BREAKING.md` in the same change.
