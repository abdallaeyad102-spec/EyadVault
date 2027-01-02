# EyadVault

**All your PC games, installed or not, in one dark, fast vault.**

EyadVault gathers the games from Steam, Epic Games, Xbox / Microsoft Store, GOG, EA app, Ubisoft Connect, Battle.net, Riot Client, Rockstar Games, itch.io and standalone installs into one library. Browse, search, install, uninstall and launch everything from a single window — no more digging through five launchers.

**[Download EyadVault for Windows](https://github.com/abdallaeyad102-spec/EyadVault/releases/latest/download/EyadVault-Setup.exe)** — Windows 10/11 x64, no admin prompt.

![EyadVault](build/icon.png)

## Highlights

- **One unified library** — installed games from every supported source, owned games that aren’t installed, plus custom `.exe` / shortcut entries you add yourself. Everything is shown in a single combined library: no per-launcher tabs, filters or badges in the browsing UI.
- **Owned but not installed, out of the box** — without any API key, EyadVault reads the local caches already on your PC:
  - **Steam**: `appcache/librarycache` + `appcache/appinfo`, so Steam library games that aren’t installed show up with box art and hero art.
  - **Epic Games**: the launcher’s `library-cache.json` + `catalog-cache.json` (plus its cached images), so owned Epic games that aren’t installed show up with covers, hero art, descriptions, genres and playtime.
- **Epic free games, automatically** — connect your Epic Games account in Settings (it reuses the Epic Games Launcher sign-in already on this PC; EyadVault never sees your password). Open **Epic free games** from Settings or the command palette to see this week’s offers and upcoming games, claim one with **Claim**, or use **Claim all**. With **Claim free games automatically** on, EyadVault checks at startup, hourly while running, and claims every offer you do not own yet. Before every claim it re-checks the live price and your entitlements, then confirms the game arrived in your Epic library and refreshes your library. Tokens are encrypted with Windows DPAPI and stored only on this PC; offers that need checkout or a captcha are left for you to finish on the store page.
- **Optional Steam Web API sync** — paste a free Steam Web API key in Settings for exact per-account ownership and playtime for the selected Steam account. The key is encrypted with Windows DPAPI via Electron `safeStorage` and stored only on this PC.
- **Install games** — click **Install** on any not-installed game (card, hero or detail view). EyadVault hands off to the source’s own install flow (`steam://install/<appid>` or `com.epicgames.launcher://apps/…?action=install`), the normal install dialog appears, and EyadVault refreshes when the install finishes.
- **Live install progress** — while a game installs or updates, EyadVault tracks the launcher’s own read-only install state and shows it everywhere it matters:
  - a **progress pill in the top bar** and a **progress strip above your library** with the game(s), overall percentage, speed and estimated time remaining;
  - an **Installing** panel (click the pill or strip, or open it from the command palette) with a card per install: cover art, status, progress bar, downloaded/total size, download speed and ETA, plus **Open launcher**, **Dismiss** (for installs waiting on the launcher) and **View game** actions;
  - **Installing** badges and live progress cards on the game’s card, Focus workspace and details view, with installing games kept in sync when they finish (the library refreshes and a short notification appears).
  Steam (all library folders) and Epic Games Launcher (EGLv2 logs + `installations.jsonl`) installs and updates are tracked, including ones started directly in the launcher. Updated games stay in the library while their update downloads. EyadVault never downloads, pauses or deletes files itself; if time remaining cannot be estimated yet it shows “Estimating time left”, and launchers that expose no progress show a “Waiting for launcher” state.
- **Uninstall games** — click **Uninstall** in a game’s detail view:
  - Steam games open Steam’s own uninstall flow (`steam://uninstall/<appid>`).
  - Epic games use Epic’s uninstall action.
  - Standalone / other launcher games (Roblox, FiveM, Lunar Client, …) are matched to their registered Windows uninstaller by install folder or name and the vendor uninstaller is started.
  - If no uninstaller can be found, EyadVault tells you where to remove it instead of deleting anything itself.
  - EyadVault never deletes game files on its own.
- **Launch through the right launcher** — Steam `steam://rungameid/…`, Epic `com.epicgames.launcher://apps/…`, Xbox `shell:AppsFolder\…`, Battle.net, Ubisoft `uplay://`, Riot Client, or the game’s own executable.
- **One game, one entry** — when you own the same game on more than one source (for example Steam and Epic Games), EyadVault merges the copies into one library entry with a version count. Open the game’s detail view to switch which copy is used; the choice is remembered per game, and favorites, hiding and personal notes apply across all copies. Launcher names appear only inside the detail view’s version picker.
- **Tidal Glass interface** — a redesigned, ambient glass workspace inspired by modern game launchers but built around EyadVault’s unified library:
  - **Focus view** (default) keeps your grouped shelves on the left, the selected game’s cover, Play/Install action, screenshots, overview, journal and play timeline in the middle, and rich details on the right, all over a softly blurred backdrop of the selected game’s art.
  - **Grid view** groups covers by status (Installed / Ready to install), and **List view** presents a compact table with status, rating, playtime, genre and size.
  - **Ambient art, glass cards and a mint-to-sky accent** come from the EyadVault logo palette, with a floating glass sidebar that still holds only the library filters and account card.
- **More ways to make it yours** — rate games out of five stars, keep a private journal note per game, browse a play timeline and screenshot lightbox, and open **Library insights** for playtime, storage, favorites, ratings, most-played games, largest installs and recent activity.
- **Fast to navigate** — typo-tolerant search, `/` to search, `Ctrl+K` command palette for jumping to any game or action, `F5` to rescan, sort by recent / name / rating / playtime / size, filters (All, Installed, Favorites, Recent, Not installed), favorites, hide/restore, and full detail modals with store description, metadata and screenshots.
- **Cover art that just works** — local Steam and Epic Games art is preferred (works offline and for brand-new releases), with Steam CDN, Epic CDN, Steam appdetails store art and a designed gradient fallback poster when nothing is available.
- **Local and private** — no accounts, no telemetry, no servers. Settings, ratings, notes and play sessions live in `%APPDATA%\EyadVault`.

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

> Steam and Epic Games both expose “owned but not installed” games without any key or API setup, because their launchers cache the library locally. Other launchers show their installed games; add anything else with **Add a game**.
>
> Live install progress (percentage, size, speed and time remaining) is available for Steam and Epic Games Launcher installs and updates. Installs started from EyadVault for other sources show a waiting state until their launcher reports the game as installed.

## Install (Windows)

Download the latest [EyadVault-Setup.exe](https://github.com/abdallaeyad102-spec/EyadVault/releases/latest/download/EyadVault-Setup.exe) and run it. The installer is per-user (no admin prompt), creates Desktop and Start-menu shortcuts, and can be removed from Windows Settings → Apps. Windows may show a SmartScreen warning because the installer is not code-signed yet: choose **More info** → **Run anyway**.

A portable build is available in `eyadvault-dist\win-unpacked\EyadVault.exe` after building.

## Run from source

Requirements: Windows 10/11 x64, Node.js 22.

```powershell
npm install
npm start
```

Other scripts:

```powershell
npm run scan   # print what the scanner detects (launchers, accounts, games) without opening the UI
npm run dist   # build EyadVault-Setup.exe + win-unpacked/ with electron-builder (NSIS, x64)
```

Build output goes to `..\eyadvault-dist\` (`EyadVault-Setup.exe`, `win-unpacked\EyadVault.exe`).

## Where your data lives

| Path | Purpose |
| --- | --- |
| `%APPDATA%\EyadVault\settings.json` | Favorites, hidden games, custom games, play history and sessions, ratings, journal notes, preferred versions for duplicate games, tracked install jobs, settings, encrypted Steam API key, Steam owned-library cache, encrypted Epic refresh token and free-game claim history |
| `%APPDATA%\EyadVault\library-cache.json` | Last scan result, shown instantly on next launch |
| `%APPDATA%\EyadVault\img-cache\` | Cached cover / hero images downloaded from Steam’s CDN |
| `%APPDATA%\EyadVault\icon-cache\` | Extracted executable icons for standalone / custom games |
| `%APPDATA%\EyadVault\meta-cache.json` | Steam store search cache for matching non-Steam games to art |
| `%LOCALAPPDATA%\com.epicgames.eglv2\` | Read-only source of the local Epic Games library, playtime, cached art and install/download logs |
| Steam library folders | Read-only source of `appmanifest_*.acf` install/update state (`BytesDownloaded`, `StateFlags`, …) for live progress |
| `build/icon.ico` | App / taskbar / installer icon generated from `build/logo.png` |

Network requests are limited to Steam (`store.steampowered.com` store search / appdetails, `api.steampowered.com` only when you provide a Web API key, `steamcommunity.com` public profile avatars, Steam’s image CDNs), Epic Games’ image CDN (`cdn1.epicgames.com`) when an Epic cover or hero isn’t cached locally, and — only after you connect Epic Games — Epic’s own account, entitlement, catalog, store and purchase services for free-game checks and claims. No game data ever leaves your PC; passwords are never read or stored, only an encrypted Epic session refresh token.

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
lib/installs.js         Read-only install/update progress reader for Steam manifests and Epic launcher logs, speed/ETA tracker
lib/vdf.js              Small text VDF parser (loginusers.vdf, libraryfolders.vdf, appmanifest_*.acf)
public/                 Renderer (vanilla JS, no framework): index.html, css (Tidal Glass theme), js (core, views, modals, app, icons), fonts, assets
build/                  logo.png (master logo) + generated icon.ico / icon.png used for the window, taskbar and installer
tools/icon.js           Regenerates build/icon.* and public/assets/{logo,favicon}.png from build/logo.png (run with Electron)
test/scan-test.js       CLI scanner report (`npm run scan`)
test/epicfree-test.js   Offline Epic free-games backend fixture checks (`npm test`)
test/installs-test.js   Offline install-progress parser/tracker fixture checks (`npm test`)
```

## How uninstalling works

EyadVault never removes game files itself. Every uninstall is handed to the software that owns the game:

1. **Steam** → opens `steam://uninstall/<appid>`; Steam shows its own confirmation/removal dialog.
2. **Epic** → opens the launcher’s uninstall action.
3. **Everything else** → reads the registered Windows uninstall entries (`HKLM` / `HKCU`, 64- and 32-bit) and runs the vendor uninstaller whose install location sits inside the game folder, or whose display name matches the game name. The vendor uninstaller shows its own UI.
4. If none is found, EyadVault asks you to remove the game from its launcher or Windows Settings → Apps → Installed apps.

After any install or uninstall EyadVault rescans automatically (shortly after the operation and again when you return to the window).

## How install progress works

EyadVault never downloads or modifies game files itself. While the app is open it polls the launchers’ own read-only progress data every couple of seconds and folds in any install jobs you started from EyadVault:

1. **Steam** → reads `appmanifest_<appid>.acf` in every Steam library folder (`StateFlags`, `BytesDownloaded`/`BytesToDownload`, `BytesStaged`/`BytesToStage`) to show downloading, preparing, verifying, paused and finalizing states, live size progress and speed/ETA from consecutive samples.
2. **Epic Games Launcher (EGLv2)** → reads `installations.jsonl` (incomplete/complete installs and install folders) and the latest `logs/EpicGamesLauncher_*.log` `Download.Started`/`Paused`/`Resumed`/`Ended` events for total download/install sizes, then measures the install folder size on disk for live progress and speed/ETA. Cancelled downloads (latest `Download.Ended` with a cancelled outcome) are ignored even though Epic leaves an incomplete entry behind; updates to already-installed games keep working while they download.
3. **Waiting jobs** → an install handed off from EyadVault shows “Waiting for launcher” until its launcher exposes real progress (for example until you confirm the install dialog). A waiting job can be dismissed from the Installing panel; this only removes it from EyadVault’s list and never cancels or changes the launcher’s install.
4. **Completion** → when the launcher reports the game installed, EyadVault drops the job from the active list, briefly shows it under “Just finished” in the Installing panel, rescans the library and shows a notification. Games that vanish from launcher progress without finishing are dropped after a short grace period (for example if you cancel in the launcher), and waiting jobs expire automatically after 20 minutes without launcher activity. Tracked jobs persist across restarts in `settings.json` so they are picked up again on launch.

Speed and ETA are estimates based on the most recent samples (about 10 seconds). Some launchers expose no progress data at all; those show a waiting state with no invented progress or time remaining.

## Smoke testing (development)

Set `GV_SHOT` to a PNG path and optionally `GV_SMOKE_ACTION` (`main`, `grid`, `list`, `focus`, `detail`, `versions`, `versions-switch`, `personal`, `palette`, `palette-empty`, `stats`, `shot`, `installs`, `installing`, `install-detail`, `epic-free`, `epic-free-settings`, `settings`, `add`, `scrolldown`, `empty`, `typo`, `favorites`, `recent`, `installed`, `uninstalled`, `uninstalled-detail`, `epic`, `epic-detail`) before launching Electron. Set `GV_SMOKE_EPIC_FREE_FIXTURE=1` in smoke mode to show sample Epic free-game entries without signing in. Set `GV_SMOKE_INSTALL_FIXTURE=1` in smoke mode to show sample downloading, paused and waiting installs (with progress, speed and ETA) without touching real downloads. The app loads, applies the action, waits for images, saves a screenshot to `GV_SHOT`, prints `SMOKE_RENDERER_OK` / `SMOKE_RENDERER_ERRORS` and quits. Smoke mode never launches, installs, uninstalls or claims real games, and never starts the real auto-claim or install-polling jobs.

Run the offline unit checks with `npm test` (fixtures only; no network, no account, no real installs): Epic free-games checks plus install-progress parser/tracker checks for Steam manifests, Epic logs/installation entries, cancellation handling, speed/ETA sampling and completion.

```powershell
$env:GV_SHOT="$env:TEMP\eyadvault-main.png"; $env:GV_SMOKE_ACTION="main"; npx electron .
```

## License

Private project — all rights reserved.
