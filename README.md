# ArRaiWa – Local API Tester

A lightweight, Postman-like desktop app for testing HTTP APIs, built with **Electron** and **Tailwind CSS**.

Requests are sent **directly from your machine** by Electron's main process (Node.js / [undici](https://github.com/nodejs/undici)), not through a browser or a third-party server. That means:

- `localhost`, `127.0.0.1` and LAN addresses just work
- No CORS restrictions
- Nothing you send leaves your machine except the request itself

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

History, saved requests, variables and settings are stored locally in the app.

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

### Project structure

```
main.js          Electron main process: window + HTTP requests (undici)
preload.js       Safe bridge exposing window.api.send / cancel to the UI
src/
  index.html     App layout
  renderer.js    UI logic, state, history, saved requests, variables
  editor.js      VS Code-style JSON textarea behaviour
  input.css      Tailwind source (compiled to src/output.css)
```

The UI runs with `contextIsolation` and `sandbox` enabled and has no direct Node.js access. It can only call the two functions in `preload.js`.

## Roadmap

- File uploads in `form-data`
- Import from cURL
- Collections / folders and import/export
- Multiple request tabs
- Packaged installers (electron-builder)
