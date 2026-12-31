# EyadVault

**All your PC games, installed or not, in one dark, fast vault.**

EyadVault gathers the games from Steam, Epic Games, Xbox / Microsoft Store, GOG, EA app, Ubisoft Connect, Battle.net, Riot Client, Rockstar Games, itch.io and standalone installs into one library. Browse, search, install, uninstall and launch everything from a single window — no more digging through five launchers.

![EyadVault](build/icon.png)

## Highlights

- **One unified library** — installed games from every supported launcher plus custom `.exe` / shortcut entries you add yourself.
- **Owned but not installed, out of the box** — without any API key, EyadVault reads the Steam library cache and app-info already on your PC (`appcache/librarycache` + `appcache/appinfo`) so the Steam games in your library that aren’t installed still show up, complete with box art and hero art.
- **Optional Steam Web API sync** — paste a free Steam Web API key in Settings for exact per-account ownership and playtime for the selected Steam account. The key is encrypted with Windows DPAPI via Electron `safeStorage` and stored only on this PC.
- **Install games** — click **Install on Steam** on any not-installed game (card, hero or detail view). EyadVault hands off to `steam://install/<appid>`, Steam shows its normal install dialog, and EyadVault refreshes when the install finishes.
- **Uninstall games** — click **Uninstall** in a game’s detail view:
  - Steam games open Steam’s own uninstall flow (`steam://uninstall/<appid>`).
  - Epic games use Epic’s uninstall action.
  - Standalone / other launcher games (Roblox, FiveM, Lunar Client, …) are matched to their registered Windows uninstaller by install folder or name and the vendor uninstaller is started.
  - If no uninstaller can be found, EyadVault tells you where to remove it instead of deleting anything itself.
  - EyadVault never deletes game files on its own.
- **Launch through the right launcher** — Steam `steam://rungameid/…`, Epic `com.epicgames.launcher://apps/…`, Xbox `shell:AppsFolder\…`, Battle.net, Ubisoft `uplay://`, Riot Client, or the game’s own executable.
- **Built for a big library** — hero “Jump back in” banner, recently played rail, poster grid and list views, search, sort (recent / name / size / playtime), filters (All, Installed, Favorites, Recent, Not installed + per-launcher), favorites, hide/restore, play history, detail view with Steam store description, stats and cover/hero art.
- **Cover art that just works** — local Steam library art is preferred (works offline and for brand-new releases), with Steam CDN, Steam appdetails store art and a designed gradient fallback poster when nothing is available.
- **Local and private** — no accounts, no telemetry, no servers. Settings live in `%APPDATA%\EyadVault`.

## Supported launchers

| Launcher | Detect installed | Launch | Install | Uninstall |
| --- | --- | --- | --- | --- |
| Steam | ✅ | ✅ | ✅ (`steam://install/…`) | ✅ (`steam://uninstall/…`) |
| Epic Games | ✅ | ✅ | via Epic | ✅ (`action=uninstall`) |
| Xbox / Microsoft Store | ✅ | ✅ | via Xbox app | Windows Settings |
| GOG Galaxy | ✅ | ✅ | via GOG | via GOG |
| EA app | ✅ | ✅ | via EA | via EA |
| Ubisoft Connect | ✅ | ✅ | via Ubisoft | via Ubisoft |
| Battle.net | ✅ | ✅ | via Battle.net | via Battle.net |
| Riot Client | ✅ | ✅ | via Riot | via Riot |
| Rockstar Games | ✅ | ✅ | via Rockstar | via Rockstar |
| itch.io | ✅ | ✅ | via itch | via itch |
| Standalone (Minecraft, Roblox, FiveM, Lunar Client, custom) | ✅ | ✅ | — | registered uninstaller when available |

> Only Steam currently exposes “owned but not installed” games without a key, because Steam caches its library locally. Other launchers show their installed games; add anything else with **Add a game**.

## Install (Windows)

Download / build `EyadVault-Setup.exe` and run it. The installer is per-user (no admin prompt), creates Desktop and Start-menu shortcuts, and can be removed from Windows Settings → Apps.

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
| `%APPDATA%\EyadVault\settings.json` | Favorites, hidden games, custom games, play history, settings, encrypted Steam API key, Steam owned-library cache |
| `%APPDATA%\EyadVault\library-cache.json` | Last scan result, shown instantly on next launch |
| `%APPDATA%\EyadVault\img-cache\` | Cached cover / hero images downloaded from Steam’s CDN |
| `%APPDATA%\EyadVault\icon-cache\` | Extracted executable icons for standalone / custom games |
| `%APPDATA%\EyadVault\meta-cache.json` | Steam store search cache for matching non-Steam games to art |

Network requests are limited to Steam: `store.steampowered.com` (store search, appdetails), `api.steampowered.com` (only when you provide a Web API key), `steamcommunity.com` (public profile avatars) and Steam’s image CDNs.

## Project layout

```
main.js                 Electron main process: window, IPC, gvcover:// image protocol, launch/install/uninstall, store
preload.js              Safe contextBridge API (window.eyadvault)
lib/scanner.js          Detects launchers, accounts and installed games, returns raw scan + local Steam library
lib/steamlocal.js       Steam local library discovery: librarycache art, appinfo names, licensecache + packageinfo parsers
lib/appinfo.js          Steam appcache/appinfo sharded (and legacy) binary VDF parser
lib/meta.js             Steam store search for non-Steam art, appdetails enrichment + store text decoding
lib/vdf.js              Small text VDF parser (loginusers.vdf, libraryfolders.vdf, appmanifest_*.acf)
public/                 Renderer (vanilla JS, no framework): index.html, css, js, fonts, assets
build/                  icon.ico / icon.png used for the window and installer
tools/icon.js           Regenerates build/icon.* from inline SVG (run with Electron)
test/scan-test.js       CLI scanner report (`npm run scan`)
```

## How uninstalling works

EyadVault never removes game files itself. Every uninstall is handed to the software that owns the game:

1. **Steam** → opens `steam://uninstall/<appid>`; Steam shows its own confirmation/removal dialog.
2. **Epic** → opens the launcher’s uninstall action.
3. **Everything else** → reads the registered Windows uninstall entries (`HKLM` / `HKCU`, 64- and 32-bit) and runs the vendor uninstaller whose install location sits inside the game folder, or whose display name matches the game name. The vendor uninstaller shows its own UI.
4. If none is found, EyadVault asks you to remove the game from its launcher or Windows Settings → Apps → Installed apps.

After any install or uninstall EyadVault rescans automatically (shortly after the operation and again when you return to the window).

## Smoke testing (development)

Set `GV_SHOT` to a PNG path and optionally `GV_SMOKE_ACTION` (`main`, `detail`, `settings`, `add`, `list`, `scrolldown`, `empty`, `favorites`, `recent`, `installed`, `uninstalled`, `uninstalled-detail`) before launching Electron. The app loads, applies the action, waits for images, saves a screenshot to `GV_SHOT`, prints `SMOKE_RENDERER_OK` / `SMOKE_RENDERER_ERRORS` and quits. Smoke mode never launches, installs or uninstalls real games.

```powershell
$env:GV_SHOT="$env:TEMP\eyadvault-main.png"; $env:GV_SMOKE_ACTION="main"; npx electron .
```

## License

Private project — all rights reserved.
