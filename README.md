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
```

The UI runs with `contextIsolation` and `sandbox` enabled and has no direct Node.js access. It can only call the functions in `preload.js`.

## Roadmap

- File uploads in `form-data`
- Import from cURL
- Collections / folders
- Multiple request tabs
- Code signing and auto-update
- macOS and Linux builds
