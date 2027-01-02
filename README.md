# Riftline

One Windows library for the games you own across Steam, Epic, Xbox and other PC launchers. Pick a game and press **Play now**. Riftline opens the right launcher for you.

![Riftline Focus view showing Forza Horizon 5 and a shelf of game covers](docs/focus.png)

*Sample library in the Windows app. Artwork comes from the games’ Steam pages. Game art belongs to its respective owners.*

## Getting started

Riftline was previously called EyadVault. It keeps the same Windows app ID and reads the same local profile, including your favorites, saved journal entries, ratings and preferred versions.

- **Windows 10 or 11, x64.** The per-user installer is named `Riftline-Setup.exe`. Local builds are unsigned.
- [Download the latest release](https://github.com/abdallaeyad102-spec/EyadVault/releases/latest). For a ZIP installation, extract the whole Windows x64 archive into its own folder and run Riftline.exe.
- Open Riftline to scan the launchers on this PC. Use **Add a game** to include a standalone executable or shortcut.

## Updates

Choose **Tools → Check for updates** in the sidebar. Starting with 2.0.1, Riftline also checks GitHub Releases shortly after launch and every six hours while open. The Windows installer edition downloads new stable versions in the background, verifies the release SHA-512, and installs when you close Riftline. Choose **Restart to update** to apply it sooner. Save any journal changes first.

For the standalone ZIP, **Get latest ZIP** opens the release page when a newer version is available. Extract the new Windows ZIP into a fresh folder. Your library remains in the same Windows profile.

## Make the library yours

- **Continue Playing** shows up to eight recently played, installed games in All games. Select a tile to launch it.
- **Customize** in Focus or Details lets you pick a cover and a background separately. Riftline saves local copies of PNG or JPEG files up to 25 MB. Reset either image to use the launcher artwork again. Turn off **Match accent to artwork** in Settings to keep the orange theme.
- **Collections** starts with Racing, Multiplayer, Story Games, Backlog and Completed. Use the + beside Collections to create, rename or remove a list. Choose **Customize** on a game to add it to one or more lists. Matching titles share artwork and collections across stores.
- **Storage manager** groups visible installations by drive and ranks them by size. **Measure missing sizes** reads files in recognized game folders when launcher sizes are missing. Protected folders and standalone shortcuts may show Unknown. Totals include known sizes only.
- **Focus** puts the selected game above a row of covers. Browse every page using the arrows, or switch to **Grid** for a wall of covers and **List** for a compact table. Your layout and sort order persist.
- **Details** lets you pick a preferred store copy, open the game folder, or hand off removal to the registered uninstaller. Copies with matching normalized titles share a rating, journal, favorite status and combined play history. The chosen copy determines the launch action and displayed install size.
- **Insights** highlights playtime, storage use, recent launches and your most-played games. Open **Journal** under a game to leave yourself a note. Save it before closing the app.
- **Downloads** follows Steam and Epic installs and updates. The progress bar uses transferred bytes across known sizes. Waiting jobs stay visible. For concurrent active transfers, the longest available estimate is shown only if all active jobs have an estimate. Paused jobs have no ETA. Dismissing a waiting job removes it from Riftline and leaves the launcher alone.

| Shortcut | Action |
| --- | --- |
| `/` or `Ctrl+F` | Find a game, including close spellings |
| `←` and `→` | Move through games in Focus |
| `Ctrl+K` | Open commands |
| `Ctrl+S` | Save the current journal note |
| `F5` | Rescan launchers |
| `Esc` | Close the dialog or clear search |

## Supported launchers

| Launcher | Detect installed | Launch | Install | Uninstall |
| --- | --- | --- | --- | --- |
| Steam | ✅ | ✅ | ✅ (`steam://install/…`) | ✅ (`steam://uninstall/…`) |
| Epic Games | ✅ | ✅ | ✅ (`action=install`) | ✅ (`action=uninstall`) |
| Xbox / Microsoft Store | ✅ | ✅ | via Xbox app | Windows Settings |
| GOG Galaxy | ✅ | ✅ | via GOG | via GOG |
| EA app | ✅ | ✅ | via EA | via EA |
| Ubisoft Connect | ✅ | ✅ | via Ubisoft | via Ubisoft |
| Battle.net | ✅ | ✅ | via Battle.net | via Battle.net |
| Riot Client | ✅ | ✅ | via Riot | via Riot |
| Rockstar Games | ✅ | ✅ | via Rockstar | via Rockstar |
| itch.io | ✅ | ✅ | via itch | via itch |
| Standalone (Minecraft, Roblox, FiveM, Lunar Client, custom) | ✅ | ✅ | — | registered uninstaller when available |

Steam and Epic can list uninstalled games from local launcher caches. Results depend on what the launcher has cached. Other sources focus on installed games. Steam Web API sync is optional for per-account ownership and reported playtime.

Steam progress comes from library manifests. Epic progress uses launcher logs, installation records and an estimate of the size on disk. Other launchers may show a waiting state. Game downloads and file removal are handled by the original launcher or a registered Windows uninstaller.

## Settings and privacy

Riftline has no separate account or telemetry service. Settings, play history, notes and caches live in `%APPDATA%\EyadVault` for compatibility. Keep this folder private.

| File or directory | Contents |
| --- | --- |
| `settings.json` | Preferences, custom entries, journal, ratings, history, jobs and optional account credentials |
| `library-cache.json` | Last scan for quick startup |
| `artwork` | Copies of the covers and backgrounds you select |
| `img-cache` and `icon-cache` | Downloaded artwork and locally extracted icons |
| `meta-cache.json` | Matches between game titles and Steam entries |

**Playtime.** Automatic tracking is on by default. While open or minimized, Riftline checks executable paths in your Windows session about every 15 seconds. It matches installed games by executable or game folder, skips hidden games and saves play history locally. Very short sessions, protected processes and shortcuts may be missed. Playtime estimates include launcher totals, avoiding double counting when launchers catch up. The Focus view shows separately tracked time under **On this PC**.

**Discord Rich Presence** is off by default. Enable it in Settings with tracking on to share the current game name, elapsed time and Riftline logo through Discord desktop. The game title may include your custom name. Visibility depends on your Discord activity settings. Disabling tracking also disables sharing.

**Network requests.** By default, scans can send non-Steam titles to Steam Store search for artwork. Turn off **Settings → Find artwork by game title** to stop new title searches. This setting leaves other requests enabled, including store details by game ID, artwork, profile images and optional Steam library sync. Steam and Epic image services supply missing artwork. Windows encryption is required to store new Steam keys and Epic refresh tokens.

**Epic free games.** Connecting Epic uses the local launcher sign-in and contacts Epic account, catalog, entitlement and purchase services. Automatic claims are off for new profiles. Existing preferences carry over. If enabled, Riftline checks for due offers at startup and hourly while running, with a six-hour interval between checks. Offers requiring extra checkout steps stay in the store. Disconnect in Settings to remove the saved Epic session.

## Run and build

Use Node.js 22.12+ on Windows x64. The lockfile pins the build tools.

```powershell
npm ci
npm test
npm start
```

Run `npm run dist` to build `..\riftline-dist\Riftline-Setup.exe` and `..\riftline-dist\win-unpacked\Riftline.exe`. Run `npm run scan` for a local scanner report. The report can contain account names and installation paths.

For a release, publish the installer, its .blockmap, and latest.yml together under the matching stable version tag on GitHub. Include the Windows ZIP for standalone users. The build command creates local files only. Keep the installer name Riftline-Setup.exe so the updater recognizes it.

## Testing

`npm test` runs offline fixtures for Epic offers, Steam and Epic install tracking, the renderer’s library helpers, the update flow, artwork, collections, storage, playtime and simulated Discord IPC.

The Electron screenshot runner accepts `GV_SHOT` and `GV_SMOKE_ACTION`. Supported examples include `focus`, `grid`, `list`, `detail`, `settings`, `stats`, `palette`, `versions` and `installs`. Use `GV_SMOKE_INSTALL_FIXTURE=1` or `GV_SMOKE_EPIC_FREE_FIXTURE=1` for sample jobs or offers. The window renders offscreen. Set `GV_SMOKE_PROFILE` to a dedicated test directory to isolate profile writes. A profile without a cached library triggers a real launcher scan. For synthetic testing, provide a sample `library-cache.json` and set `scanOnStartup` to false in its `settings.json`.

## Project layout

```
main.js                 Electron main process: window, IPC, gvcover:// image protocol, launch/install/uninstall, store
preload.js              Safe contextBridge API (window.eyadvault)
lib/scanner.js          Detects launchers, accounts and installed games, returns raw scan + local Steam/Epic libraries
lib/steamlocal.js       Steam local library discovery: librarycache art, appinfo names, licensecache + packageinfo parsers
lib/epiclocal.js        Epic local library discovery: library/catalog caches, playtime, cached art, installations.jsonl
lib/appinfo.js          Steam appcache/appinfo sharded (and legacy) binary VDF parser
lib/meta.js             Steam store search for non-Steam art, appdetails enrichment + store text decoding
lib/epicfree.js         Epic free-games discovery, ownership/price checks, quickPurchase claims and launcher sign-in bootstrap
lib/updates.js          Windows app update checks, download progress and restart handling
lib/library.js          Collections, local artwork and storage measurement
lib/play.js             Windows game detection and playtime accounting
lib/presence.js         Discord desktop Rich Presence
lib/installs.js         Read-only install/update progress reader for Steam manifests and Epic launcher logs, speed/ETA tracker
lib/vdf.js              Small text VDF parser (loginusers.vdf, libraryfolders.vdf, appmanifest_*.acf)
public/                 Renderer (vanilla JS, no framework): index.html, css (component styles and Riftline theme), js (core, views, modals, app, icons), fonts, assets
build/                  logo.svg (source icon), logo.png (raster export) + generated icon.ico / icon.png used for the window, taskbar and installer
tools/icon.js           Regenerates build/icon.* and public/assets/{logo,favicon}.png from build/logo.png (run with Electron)
test/features-test.js   Library tools, session tracking and Discord fixtures
test/updates-test.js    Offline update checks and retry tests
test/library-test.js    Offline search, grouping, journal and download summary checks
test/scan-test.js       CLI scanner report (`npm run scan`)
test/epicfree-test.js   Offline Epic free-games backend fixture checks (`npm test`)
test/installs-test.js   Offline install-progress parser/tracker fixture checks (`npm test`)
```

## License

All rights reserved. Barlow Condensed is bundled under the [SIL Open Font License](public/fonts/OFL-Barlow.txt).
