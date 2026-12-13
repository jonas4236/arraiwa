# ArRaiWa – Local API Tester

A lightweight, Postman-like desktop app for testing HTTP APIs, built with **Electron** and **Tailwind CSS**.

Requests are sent **directly from your machine** by Electron's main process (Node.js / [undici](https://github.com/nodejs/undici)), not through a browser or a third-party server. That means:

- `localhost`, `127.0.0.1` and LAN addresses just work
- No CORS restrictions
- Nothing you send leaves your machine except the request itself

## Download

Get the latest Windows version from the [Releases page](https://github.com/jonas4236/arraiwa-api-testing/releases/latest):

- **`ArRaiWa-Setup-x.y.z.exe`**: installer with Start menu and desktop shortcuts (recommended)
- **`ArRaiWa-Portable-x.y.z.exe`**: a single exe you can run without installing

> **"Windows protected your PC"?** The app isn't code-signed yet, so Windows SmartScreen warns about it.
> Click **More info → Run anyway**.

### VS Code extension

ArRaiWa also runs inside VS Code. Install it from the [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=Jonas4236.arraiwa), or open the Extensions view (`Ctrl+Shift+X`) and search for **ArRaiWa**.

- Click the **ArRaiWa icon** in the Activity Bar to see your saved requests and history, and click one to open it.
- Or click **ArRaiWa** in the status bar, or run **ArRaiWa: Open API Tester** from the Command Palette.

The extension has the same features as the desktop app. On first run it copies in your requests and variables from the desktop app, if that's installed.

## Features

- **Methods:** GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS
- **Params & headers:** key/value editors with enable/disable checkboxes
- **Body:** JSON, plain text, `x-www-form-urlencoded`, `form-data`
- **JSON editor:** VS Code–style auto-closing brackets and quotes, smart indent on Enter, Tab / Shift+Tab block indent, and a Beautify button
- **Auth:** Bearer token, Basic auth
- **Variables:** define `{{baseUrl}}`, `{{token}}`, … once and use them in the URL, params, headers, body and auth
- **Response viewer:** status, time and size; pretty-printed and highlighted JSON or raw view; response headers; image preview; copy to clipboard
- **History:** your last 100 requests, one click to reload
- **Saved requests:** name and save requests for later
- **Settings:** request timeout, follow redirects, disable SSL verification (for self-signed local HTTPS)
- **Variable highlighting:** `{{variables}}` are coloured as you type (blue = defined, red = unknown), with auto-closing `{ }`

### Your data

History, saved requests, variables and settings are saved automatically to `arraiwa-data.json`, in the first of these folders that can be written to:

| | Folder |
|---|---|
| **Portable exe** | `ArRaiWa-data\` next to the exe, so your data travels with it (e.g. on a USB stick) |
| **Installed app** | `%APPDATA%\ArRaiWa\` |
| **Fallback** (AppData locked) | `Documents\ArRaiWa\` |

If no folder can be written to, the sidebar shows a red **Not saved**: use **Export** to keep a copy.
Hover **Folder** in the sidebar to see the exact path, or click it to open the folder.

Writes are crash-safe (temp file + rename), and the previous session is kept as `arraiwa-data.json.bak`.
Use **Export** / **Import** in the sidebar to back up your data or move it to another PC.

## Getting started

Requirements: [Node.js](https://nodejs.org/) 20 or newer.

```bash
git clone https://github.com/jonas4236/arraiwa-api-testing.git
cd arraiwa-api-testing
npm install
npm start
```

`npm start` builds the Tailwind CSS and then launches the app.

> **Electron won't start?** Newer npm versions may skip the script that downloads Electron's binary. Run `node node_modules/electron/install.js` once, then `npm start` again.

## Keyboard shortcuts

| Shortcut | Action |
|---|---|
| `Ctrl + Enter` | Send request (or cancel while sending) |
| `Ctrl + S` | Save request |
| `Tab` / `Shift + Tab` | Indent / unindent in the body editor |

## Development

```bash
npm run watch:css   # rebuild Tailwind CSS on change (run in a second terminal)
npm start           # build CSS once and launch the app
```

### Building a release

```bash
npm run dist
```

This builds the CSS and packages the app with [electron-builder](https://www.electron.build/) into `dist/`:

- `dist/ArRaiWa-Setup-<version>.exe`: installer
- `dist/ArRaiWa-Portable-<version>.exe`: portable exe
- `dist/win-unpacked/`: the unpacked app, handy for a quick test

To publish a new version on GitHub (needs the [GitHub CLI](https://cli.github.com/), `gh auth login` once):

```bash
npm version patch            # 0.1.0 -> 0.1.1, commits and tags v0.1.1 (use minor / major for bigger releases)
npm run dist
git push origin main --follow-tags
gh release create v0.1.1 dist/ArRaiWa-Setup-0.1.1.exe dist/ArRaiWa-Portable-0.1.1.exe --title "ArRaiWa v0.1.1" --generate-notes
```

To change the logo, edit `ArRaiWa.png` and run `npm run logo` (needs Python with Pillow).

### Project structure

```
main.js          Electron main process: window + HTTP requests (undici)
preload.js       Safe bridge exposing window.api (send / cancel requests, load / save / export / import data)
src/
  index.html     App layout
  renderer.js    UI logic, state, history, saved requests, variables
  ui.js          Dropdowns, {{variable}} and JSON highlighting, auto-closing brackets
  editor.js      VS Code-style JSON textarea behaviour
  input.css      Tailwind source (compiled to src/output.css)
assets/          Logo and app icons (generated from ArRaiWa.png)
scripts/         make-logo.py
vscode/          The VS Code extension (see below)
```

The UI runs with `contextIsolation` and `sandbox` enabled and has no direct Node.js access. It can only call the functions in `preload.js`.

### VS Code extension

`vscode/` contains the same app as a VS Code extension. It reuses the UI in `src/`: `vscode/scripts/build.js` copies it into `vscode/media/`, so a UI change shows up in both the desktop app and the extension.

```
vscode/
  extension.js        Does what main.js does: HTTP requests, the data file, export/import, and opening the panel
  webview/bridge.js   Gives the UI the same window.api that preload.js does, using VS Code messages
  webview/vscode.css  Undoes VS Code's default webview styles
  scripts/build.js    Builds the CSS and copies the shared UI into media/
```

```bash
cd vscode
npm install
npm run package        # builds arraiwa-x.y.z.vsix
code --install-extension arraiwa-x.y.z.vsix   # try it in your own VS Code
```

**Try changes:** press **F5** in VS Code with this folder open. It builds the extension and opens a test window with it loaded (see `.vscode/launch.json`).

**Release an update** (the extension has its own version number, separate from the desktop app):

1. `cd vscode`, then `npm version patch` (or `minor` / `major`)
2. Add the changes to `vscode/CHANGELOG.md`
3. `npm run package`
4. On [marketplace.visualstudio.com/manage](https://marketplace.visualstudio.com/manage/publishers/Jonas4236), open **⋯ → Update** on ArRaiWa and upload the new `.vsix`

Instead of steps 3–4 you can run `npm run publish`, after `npx vsce login Jonas4236` with an Azure DevOps token (scope: Marketplace → Manage).

## Roadmap

- File uploads in `form-data`
- Import from cURL
- Collections / folders
- Multiple request tabs
- Code signing and auto-update
- macOS and Linux builds
