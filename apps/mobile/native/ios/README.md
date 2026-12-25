# PenEcho for iPad — native iOS layer

The contract is `apps/mobile/IPAD.md`; this file records what the Swift side does with it.

## Build

```
npm ci --prefix apps/mobile                          # Capacitor 8 + plugins (once)
node apps/mobile/build-mobile.js sim                 # build for the iPad Pro 13-inch (M5) simulator, install, launch
node apps/mobile/build-mobile.js sim --test-page     # same, and open the native test page (Debug only)
node apps/mobile/build-mobile.js ios                 # Release archive + App Store Connect export → release/mobile/PenEcho-<version>-ios.ipa
```

`IOS_SIM_DEVICE` (a device name) or `IOS_SIM_UDID` pick another simulator. `IOS_BUILD_VERBOSE=1` shows the full xcodebuild log.
`ios/` is generated and ignored: `build-mobile.js` runs `cap add ios` when it is missing, copies `App/` and `ShareExtension/` into it, runs
`configure-project.rb` (iPad only, iPadOS 17+, entitlements, privacy manifest, the Share extension target) and edits Info.plist.
`configure-project.rb` needs the `xcodeproj` Ruby gem, which CocoaPods ships (`brew install cocoapods`; `XCODEPROJ_GEM_HOME` overrides).

Signing for `ios` (`IOS_SIGNING=manual|auto|unsigned` forces one):

| Mode | When | Needs |
|---|---|---|
| auto | an App Store Connect API key is found, or this Mac has an "Apple Distribution" identity | the Apple ID signed in to Xcode, or `ASC_KEY_PATH`+`ASC_KEY_ID`+`ASC_ISSUER_ID` (or `APPLE_API_KEY_ID`+`APPLE_API_ISSUER` with the key in `~/.appstoreconnect/private_keys/`); runs with `-allowProvisioningUpdates` |
| manual | `IOS_PROVISIONING_PROFILE_SPECIFIER` / `IOS_SIGNING_IDENTITY` set | `APPLE_TEAM_ID`, `IOS_SIGNING_IDENTITY`, `IOS_PROVISIONING_PROFILE_SPECIFIER` (app, `ai.penecho.mobile`) and `IOS_SHARE_PROVISIONING_PROFILE_SPECIFIER` (extension, `ai.penecho.mobile.share`) |
| unsigned | neither | nothing; produces `PenEcho-<version>-ios-unsigned.ipa` |

## Layout

```
PenEchoNative/        Capacitor plugin (Swift package). Sources/PenEchoNative/
                        PenEchoNativePlugin.swift  method table, events, dispatch
                        Storage.swift              roots local / icloud / cache, path safety, fs operations
                        Keychain.swift  Attestation.swift  Auth.swift  Sharing.swift  Push.swift  ShareInbox.swift  PencilInput.swift
App/                  AppDelegate, SceneDelegate, PenEchoViewController, App.entitlements, PrivacyInfo.xcprivacy  → ios/App/App
ShareExtension/       "PenEcho" in the Share Sheet                                                              → ios/App/ShareExtension
configure-project.rb  patches the generated Xcode project
test/native-test.html development-only page that calls every method (never in web/)
test/ui-tap/          XCUITest helper that taps system sheets on the simulator (see below)
```

## Plugin call shapes (`PenEchoNative`)

Paths are POSIX, relative to `root` (`local` | `icloud` | `cache`), never absolute, never containing `..`. Failures reject with a `code`.
`mtime` is milliseconds. `local` is the app's Documents folder itself, so a project is `On My iPad › PenEcho › <Project name>`
in the Files app; the system's `Inbox` folder is hidden from `fsList`.

| Call | Arguments | Result |
|---|---|---|
| `fsRoots()` | | `{ local:{path,available}, icloud:{path,available}, cache:{path} }` |
| `fsList` | `{ root, path }` | `{ entries:[{ name, path, dir, size, mtime, downloaded? }] }` (iCloud files not on the device have `downloaded:false`) |
| `fsRead` | `{ root, path, as:'text'\|'base64' }` | `{ data }` (≤ 64 MB; load bigger files with `fs.url`) |
| `fsWrite` | `{ root, path, data, as }` | `{}` (atomic; creates parents) |
| `fsRemove` | `{ root, path }` | `{}` (a missing path is fine) |
| `fsMove` | `{ root, from, to, toRoot? }` | `{}` (`EEXIST` if the target exists; `toRoot` copies between roots) |
| `fsMkdir` / `fsStat` | `{ root, path }` | `{}` / `{ exists, dir, size, mtime }` |
| `keychainGet/Set/Delete` | `{ key, value? }` | `{ value }` (`null` when absent) |
| `deviceId()` | | `{ id }` |
| `appAttestKey` | `{ renew? }` | `{ supported, keyId }` (a key from an earlier install is replaced automatically) |
| `appAttestAttest` | `{ keyId, challenge }` | `{ attestation }` base64; clientDataHash = SHA-256 of the UTF-8 `challenge` |
| `appAttestAssert` | `{ keyId, clientData }` | `{ assertion }` base64; clientDataHash = SHA-256 of the UTF-8 `clientData`; `invalidKey` → call `appAttestKey({renew:true})` |
| `deviceCheckToken()` | | `{ token }` or `{ supported:false }` |
| `signInWithApple` | `{ nonce? }` (raw; sent to Apple as its SHA-256) | `{ identityToken, authorizationCode, user, email?, givenName?, familyName? }`; rejects `cancelled`, `unavailable` |
| `webAuth` | `{ url, callbackScheme, ephemeral? }` | `{ url }`; rejects `cancelled` |
| `share` | `{ paths?, url?, text?, x?,y?,width?,height? }` | `{ completed, activity }` (popover at the top-right, or at the given rectangle) |
| `pickFiles` | `{ types?, multiple? }` | `{ files:[{ root:'cache', path:'imports/<id>/<name>', name, size, type }] }`; none picked → `files:[]` |
| `exportFile` / `openInFiles` | `{ root, path }` | `{ exported }` / `{ opened }` |
| `pushPermission` | `{ request? }` (default true: asks if undecided) | `{ status:'granted'\|'denied'\|'prompt' }` |
| `pushRegister()` | | `{ token, environment }`; rejects `registrationFailed`, `timeout` (20 s) |
| `shareInbox()` | | `{ items:[{ id, kind, name, path?, size?, type?, url?, text?, project?, createdAt }] }`; `path` is relative to the cache root |
| `shareInboxClear` | `{ ids }` | `{}` |
| `shareProjects` | `{ projects:[{ ref, name, kind }] }` | `{}`; **not in the contract table** — publishes the list the Share extension offers as destinations |
| `appInfo()` | | `{ version, build, environment, iCloudSignedIn }` |

Events: `pencil` `{kind:'doubleTap'\|'squeeze', phase?, x?, y?}` · `pushToken` `{token, environment}` · `pushOpened` `{data}` (Cloud's `data:{project,line}`) ·
`shareInbox` `{items}` (new items; also kept for a listener added later) · `openUrl` `{url}` (anything that is not a file; files go to the inbox).

The native bridge answers **only the top frame of the app's own origin** (`PenEchoViewController`): a widget iframe cannot call fs, Keychain or purchases.

## Share extension handoff

Per item, in the App Group `group.ai.penecho.mobile`: `inbox/<id>/<file>` and `inbox/<id>/manifest.json`
(`{ id, kind: pdf|image|url|text|file, name, createdAt, type?, url?, text?, file?, project? }`, written last).
The app moves each folder to `Library/Caches/PenEcho/inbox/<id>/` and fires `shareInbox` (on launch, on foreground, and live through a Darwin
notification while the app is open in Split View). The extension offers the projects in `projects.json` (written by `shareProjects`) and
otherwise "Choose in PenEcho". A file opened with "Open in PenEcho" is copied to the same folder.

## Testing on the simulator

`sim --test-page` opens `native-test.html`. Every test also runs without touching the screen: write
`{"id":<n>,"run":["fs","keychain",…]}` to `<app container>/Library/Caches/PenEcho/test-command.json` and read `test-results.json` next to it.
The simulator cannot be tapped from a shell here (no Simulator.app in this Xcode, no Accessibility), so `test/ui-tap/` is an XCUITest that taps
system sheets (`ui-tap/run.sh '[{"tap":"Add","type":"button"}]'`; first run builds it).

## What a simulator cannot prove

Real App Attest and DeviceCheck tokens, an APNs token, Sign in with Apple against a real Apple ID, StoreKit/RevenueCat purchases, iCloud Drive
(`fsRoots().icloud.available` is false there), Apple Pencil double-tap and squeeze (`UIPencilInteraction`), Stage Manager.
