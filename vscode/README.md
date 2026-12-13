# ArRaiWa – API Tester for VS Code

A simple, local API tester that opens right inside VS Code.

- **Send requests** with any method (GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS) to `localhost`, your LAN or the internet. Requests go straight from your machine: there's no cloud, no account, and no CORS limits.
- **Params, headers, body** (JSON, text, x-www-form-urlencoded, form-data) and **auth** (Bearer, Basic).
- **`{{variables}}`** work in the URL, params, headers, body and auth, and are highlighted as you type.
- **JSON colouring** in both the body editor and the response viewer, with Beautify and auto-closing brackets.
- **History** of the last 100 requests and **Saved** requests (Ctrl+S).
- Settings for timeout, redirects, and turning off SSL checks for self-signed local HTTPS.

## How to open it

- Click the **ArRaiWa icon** in the Activity Bar (left side). The sidebar lists your **Saved** requests and **History**: click one to open it, or press **+** for a new request.
- Click **ArRaiWa** in the status bar (bottom right).
- Open the Command Palette (`Ctrl+Shift+P`) and run **ArRaiWa: Open API Tester**.

Ctrl + Enter sends the request. Ctrl + S saves it.

## Your data

Everything is saved automatically to one JSON file in VS Code's storage for this extension. Run **ArRaiWa: Show Data File** to see it.

- **Export** and **Import** (at the bottom of the sidebar) make or restore a backup `.json` file. The format is the same as the ArRaiWa desktop app's, so you can move data between the two.
- On the first run, if the ArRaiWa desktop app is installed, its requests and variables are copied in automatically.

## Desktop app

ArRaiWa is also a standalone Windows app (installer and portable `.exe`): see the [GitHub releases](https://github.com/jonas4236/arraiwa-api-testing/releases).

## License

© 2026 jonas4236. All rights reserved.
