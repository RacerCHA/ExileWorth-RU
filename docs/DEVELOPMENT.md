# Development Setup

## Prerequisites

- macOS 14+ (the app's deployment target, set by React Native macOS 0.81)
- Xcode 16+ with the macOS SDK
- Node.js 20+
- CocoaPods (`brew install cocoapods`)

## Getting started

```bash
git clone https://github.com/wild-butterfly/ExileWorth.git
cd vaaluation
npm install
cd apps/macos/macos && pod install && cd -
```

## Running the app

```bash
# Terminal 1 — Metro bundler
cd apps/macos && npm start

# Terminal 2 — build & run
cd apps/macos && npx react-native run-macos
```

Or open `apps/macos/macos/Vaaluation.xcworkspace` in Xcode and run the
`Vaaluation-macOS` scheme.

## Running it like a normal app

The commands above run a **Debug** build: it lives in Xcode's build folder and
needs Metro running in a terminal. To get a standalone app in `/Applications`
that needs neither:

```bash
npm run app:install
```

This builds Release (bundling the JavaScript into the app), signs it ad-hoc for
local use, and installs it. Note that ExileWorth is a menu-bar app — no Dock
icon, no window on launch; look for the scales icon in the menu bar.

The resulting app is **not notarized** and is for your own machine only.
Distributable builds need Developer ID signing and notarization.

Because installing replaces the app and changes its signature, macOS treats it
as a new program: re-grant Accessibility in System Settings afterwards.

## Repository layout

See [ARCHITECTURE.md](ARCHITECTURE.md). The short version: TypeScript domain
logic lives in `packages/` (testable without Xcode), the app and its Swift
shell live in `apps/macos/`.

## Checks

Run everything CI runs:

```bash
npm run typecheck   # strict TS across all workspaces
npm run lint        # eslint, zero warnings allowed
npm test            # vitest (packages)
npm run format:check
```

Native build check:

```bash
cd apps/macos/macos
xcodebuild -workspace Vaaluation.xcworkspace -scheme Vaaluation-macOS \
  -configuration Debug -destination 'platform=macOS' build
```

### Runeshape checks on Windows and Mac

Run the Mac tests in `apps/macos/__tests__/runeshapes.test.ts` and the Windows
desktop checks in `apps/windows/test/desktop/Program.cs` when changing either
scanner. Replay the same PoE 2 panel on both platforms with the same league.

- Check Olroth’s, Vorana’s, Uhtred’s and Medved’s Sagas alongside Greater Robust,
  Resolve and Adept Runes and a stack of three Artificer’s Orbs.
- With trade requests rate-limited, confirm exchange prices still load. With the
  exchange unavailable, keep names visible without inventing a winning offer.
- Verify corrected names are flagged, unknown quantities stay unranked, and
  reading a partial Orb label twice does not add a Shard.
- Pin, scroll and pause to verify overlapping rewards count once and distinct
  stack sizes remain separate.

## Releases and updates

Windows and Mac have separate version lines and tags: `v0.1.45` (Windows,
asset `ExileWorth-0.1.45-Windows-x64.zip`) and `v0.1.31-macos` (Mac, asset
`ExileWorth-0.1.31-macOS.zip`). The apps rely on these names to find their own
updates (`packages/updates`), so keep them exactly.

- **Windows** checks the GitHub releases API and installs the release ZIP
  itself, verifying the SHA-256 digest GitHub records for the asset. Publishing
  the release is all that is needed. The unpacked new version installs itself
  with `ExileWorth.exe --apply-update <pid> <folder>`; every future version must
  keep accepting those arguments (CI tests them).
- **Mac** uses Sparkle. Once per machine, run `bash scripts/sparkle-keys.sh`:
  it creates the EdDSA signing key in your login Keychain and writes the public
  key to `Info.plist` (commit that, and back up the private key as the script
  explains). Raise `CFBundleShortVersionString` and `CFBundleVersion` for each
  release. `npm run release` then signs the notarized ZIP and adds it to
  `website/appcast.xml`. Publish the GitHub release first, then push the
  appcast to main so GitHub Pages serves it.

GitHub Pages deploys from `main` when the website changes. After a Windows-only
release without website changes, run `gh workflow run pages.yml --ref main`
to refresh the download links. Release tags cannot deploy to this environment.

## Conventions

- Strict TypeScript; discriminated unions over optional-field bags.
- Conventional Commits (`feat:`, `fix:`, `docs:`, `chore:`…).
- No React Native or AppKit imports inside `packages/`.
- Native modules stay small and typed — see ARCHITECTURE.md.

## Troubleshooting

See [TROUBLESHOOTING.md](TROUBLESHOOTING.md).
