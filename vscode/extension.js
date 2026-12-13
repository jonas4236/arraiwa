'use strict';
// ArRaiWa for VS Code.
// The UI is the desktop app's UI (copied into media/ by scripts/build.js) shown in a webview.
// Everything the desktop app's main.js does (HTTP with undici, the JSON data file,
// export/import) is done here, and webview/bridge.js connects the two with postMessage.

const vscode = require('vscode');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { fetch, Agent, FormData } = require('undici');

const VIEW_TYPE = 'arraiwa';
const MAX_TEXT_BYTES = 20 * 1024 * 1024; // don't ship >20MB of text to the UI
const insecureAgent = new Agent({ connect: { rejectUnauthorized: false } });

/* ---------------- data file (same format as the desktop app) ---------------- */
const FILE_FORMAT = 'arraiwa-data';
const FILE_VERSION = 1;
const DATA_KEYS = ['saved', 'env', 'history', 'draft', 'settings'];

function readDataFile(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    const data = parsed && parsed.format === FILE_FORMAT ? parsed.data : parsed;
    return data && typeof data === 'object' && !Array.isArray(data) ? data : null;
  } catch {
    return null;
  }
}

function writeDataFile(file, data) {
  const json = JSON.stringify({ format: FILE_FORMAT, version: FILE_VERSION, savedAt: new Date().toISOString(), data }, null, 2);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, json, 'utf8');
  fs.renameSync(tmp, file);
}

// Where the desktop app keeps its data, so the first run can bring it along.
function desktopAppDataFile() {
  const home = os.homedir();
  const base =
    process.platform === 'win32'
      ? process.env.APPDATA || path.join(home, 'AppData', 'Roaming')
      : process.platform === 'darwin'
        ? path.join(home, 'Library', 'Application Support')
        : process.env.XDG_CONFIG_HOME || path.join(home, '.config');
  return path.join(base, 'ArRaiWa', 'arraiwa-data.json');
}

function createStore(dir) {
  const file = path.join(dir, 'arraiwa-data.json');
  let backedUp = false;
  let importedFromDesktop = false;

  // First run: start with the desktop app's requests/variables if it is installed.
  if (!fs.existsSync(file)) {
    const desktop = readDataFile(desktopAppDataFile());
    if (desktop) {
      try {
        writeDataFile(file, desktop);
        importedFromDesktop = true;
      } catch { /* start fresh */ }
    }
  }

  return {
    file,
    get importedFromDesktop() { return importedFromDesktop; },
    load: () => readDataFile(file) ?? readDataFile(`${file}.bak`),
    save(data) {
      if (!backedUp) {
        backedUp = true;
        if (fs.existsSync(file) && readDataFile(file)) fs.copyFileSync(file, `${file}.bak`);
      }
      writeDataFile(file, data);
    },
    writable() {
      try {
        fs.mkdirSync(dir, { recursive: true });
        fs.accessSync(dir, fs.constants.W_OK);
        return true;
      } catch {
        return false;
      }
    },
  };
}

/* ---------------- HTTP (same as the desktop app's main.js) ---------------- */
function isTextual(contentType) {
  if (!contentType) return true;
  return /^text\/|json|xml|javascript|ecmascript|x-www-form-urlencoded|graphql|yaml|csv/i.test(contentType);
}

function describeError(err) {
  const cause = err && err.cause;
  if (cause) {
    if (cause.code === 'ECONNREFUSED') return `Connection refused (${cause.address || ''}${cause.port ? ':' + cause.port : ''}). Is your server running?`;
    if (cause.code === 'ENOTFOUND') return `Host not found: ${cause.hostname || ''}`;
    if (cause.code) return `${cause.code}: ${cause.message}`;
    if (cause.message) return cause.message;
  }
  return (err && err.message) || String(err);
}

async function sendHttp(req, inflight, userAgent) {
  const { id, method, url, headers, body, timeoutMs, insecure, followRedirects } = req;
  const controller = new AbortController();
  const meta = { abortReason: null };
  inflight.set(id, { controller, meta });

  let timer = null;
  if (timeoutMs > 0) {
    timer = setTimeout(() => {
      meta.abortReason = `Request timed out after ${timeoutMs} ms`;
      controller.abort();
    }, timeoutMs);
  }

  const started = performance.now();
  try {
    let requestBody;
    if (body && method !== 'GET' && method !== 'HEAD') {
      if (body.type === 'form-data') {
        const fd = new FormData();
        for (const [k, v] of body.fields) fd.append(k, v);
        requestBody = fd;
      } else {
        requestBody = body.content;
      }
    }

    const finalHeaders = [...headers];
    if (!finalHeaders.some(([k]) => k.toLowerCase() === 'user-agent')) finalHeaders.push(['User-Agent', userAgent]);

    const res = await fetch(url, {
      method,
      headers: finalHeaders,
      body: requestBody,
      redirect: followRedirects ? 'follow' : 'manual',
      signal: controller.signal,
      dispatcher: insecure ? insecureAgent : undefined,
    });

    const buf = Buffer.from(await res.arrayBuffer());
    const time = performance.now() - started;

    const resHeaders = [];
    res.headers.forEach((value, key) => {
      if (key !== 'set-cookie') resHeaders.push([key, value]);
    });
    for (const c of res.headers.getSetCookie()) resHeaders.push(['set-cookie', c]);

    const contentType = res.headers.get('content-type') || '';
    const textual = isTextual(contentType);
    const isImage = /^image\//i.test(contentType);

    return {
      ok: true,
      status: res.status,
      statusText: res.statusText,
      url: res.url || url,
      redirected: res.redirected,
      headers: resHeaders,
      contentType,
      size: buf.length,
      time,
      text: textual ? buf.subarray(0, MAX_TEXT_BYTES).toString('utf8') : null,
      truncated: textual && buf.length > MAX_TEXT_BYTES,
      base64: isImage && buf.length < MAX_TEXT_BYTES ? buf.toString('base64') : null,
    };
  } catch (err) {
    return {
      ok: false,
      error: controller.signal.aborted && meta.abortReason ? meta.abortReason : describeError(err),
      time: performance.now() - started,
    };
  } finally {
    clearTimeout(timer);
    inflight.delete(id);
  }
}

/* ---------------- the webview page ---------------- */
function renderHtml(context, webview, store, openRequest = null) {
  const mediaDir = path.join(context.extensionPath, 'media');
  const uri = (...p) => webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, ...p)).toString();
  let html = fs.readFileSync(path.join(mediaDir, 'index.html'), 'utf8');

  const boot = {
    data: store.load(),
    storage: { kind: 'vscode', writable: store.writable(), file: store.file },
    openRequest, // a request picked in the sidebar before the panel existed
  };
  const bootJson = JSON.stringify(boot).replace(/</g, '\\u003c');
  const csp = [
    "default-src 'none'",
    `img-src ${webview.cspSource} data:`,
    `style-src ${webview.cspSource} 'unsafe-inline'`,
    `script-src ${webview.cspSource}`,
    `font-src ${webview.cspSource}`,
  ].join('; ');

  // [pattern, replacement]: each must match, so a changed index.html fails loudly
  const swaps = [
    [/<meta\s+http-equiv="Content-Security-Policy"[^>]*>/i, `<meta http-equiv="Content-Security-Policy" content="${csp}" />`],
    [/href="\.\/output\.css"\s*\/?>/, `href="${uri('media', 'output.css')}" />\n    <link rel="stylesheet" href="${uri('webview', 'vscode.css')}" />`],
    [/src="\.\.\/assets\/logo-light\.png"/, `src="${uri('media', 'logo-light.png')}"`],
    [
      /<script src="\.\/editor\.js"><\/script>/,
      `<script type="application/json" id="arraiwa-boot">${bootJson}</script>\n    <script src="${uri('webview', 'bridge.js')}"></script>\n    <script src="${uri('media', 'editor.js')}"></script>`,
    ],
    [/<script src="\.\/ui\.js"><\/script>/, `<script src="${uri('media', 'ui.js')}"></script>`],
    [/<script src="\.\/renderer\.js"><\/script>/, `<script src="${uri('media', 'renderer.js')}"></script>`],
  ];
  for (const [re, rep] of swaps) {
    if (!re.test(html)) throw new Error(`ArRaiWa: index.html changed, cannot find ${re}`);
    html = html.replace(re, () => rep);
  }
  return html.replace('<html lang="en" class="dark">', `<html lang="en" class="dark" data-built="${Date.now()}">`);
}

/* ---------------- sidebar (Activity Bar): saved requests + history ---------------- */
const METHOD_COLOR = {
  GET: 'charts.green',
  POST: 'charts.yellow',
  PUT: 'charts.blue',
  PATCH: 'charts.purple',
  DELETE: 'charts.red',
};

function timeAgo(ts) {
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return new Date(ts).toLocaleDateString();
}

class RequestsTree {
  constructor(store) {
    this.store = store;
    this.data = null; // latest data sent by the panel; until then, the file
    this.emitter = new vscode.EventEmitter();
    this.onDidChangeTreeData = this.emitter.event;
  }

  update(data) {
    this.data = data;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.emitter.fire(), 300);
  }

  reset() {
    this.data = null;
    this.emitter.fire();
  }

  getTreeItem(item) {
    return item;
  }

  getChildren(parent) {
    const d = this.data ?? this.store.load() ?? {};
    const saved = Array.isArray(d.saved) ? d.saved : [];
    const history = Array.isArray(d.history) ? d.history : [];

    if (!parent) {
      if (!saved.length && !history.length) return []; // shows the welcome text + buttons
      const group = (id, label, count, expanded) => {
        const g = new vscode.TreeItem(label, expanded ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed);
        g.id = id;
        g.group = id;
        g.description = String(count);
        g.iconPath = new vscode.ThemeIcon(id === 'saved' ? 'bookmark' : 'history');
        return g;
      };
      return [group('saved', 'Saved', saved.length, true), group('history', 'History', history.length, true)];
    }

    const requestItem = (label, description, tooltip, method, request) => {
      const item = new vscode.TreeItem(label, vscode.TreeItemCollapsibleState.None);
      item.description = description;
      item.tooltip = tooltip;
      item.iconPath = new vscode.ThemeIcon('circle-filled', METHOD_COLOR[method] ? new vscode.ThemeColor(METHOD_COLOR[method]) : undefined);
      item.command = { command: 'arraiwa.openRequest', title: 'Open Request', arguments: [request] };
      return item;
    };

    if (parent.group === 'saved') {
      return saved.map((s) => requestItem(s.name || 'Untitled request', `${s.method} ${s.url}`, `${s.method} ${s.url}`, s.method, s));
    }
    return history.slice(0, 100).map((h) =>
      requestItem(
        String(h.url || '').replace(/^https?:\/\//, ''),
        `${h.method} · ${h.status ?? 'ERR'} · ${timeAgo(h.at)}`,
        `${h.method} ${h.url}\n${h.status ?? 'Error'} · ${Math.round(h.time || 0)} ms · ${new Date(h.at).toLocaleString()}`,
        h.method,
        h.snapshot,
      ),
    );
  }
}

/* ---------------- panel ---------------- */
let currentPanel = null;
let tree = null;

function setupPanel(context, store, panel, openRequest = null) {
  currentPanel = panel;
  const version = context.extension.packageJSON.version;
  const userAgent = `ArRaiWa/${version}`;
  const inflight = new Map();
  const webview = panel.webview;

  webview.options = {
    enableScripts: true,
    localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, 'media'), vscode.Uri.joinPath(context.extensionUri, 'webview')],
  };
  panel.iconPath = vscode.Uri.joinPath(context.extensionUri, 'media', 'icon.png');

  const reload = (request = null) => {
    try {
      webview.html = renderHtml(context, webview, store, request);
    } catch (err) {
      webview.html = `<body style="font-family:sans-serif;padding:20px">${String(err.message).replace(/</g, '&lt;')}</body>`;
    }
  };
  const reply = (callId, result) => webview.postMessage({ type: 'reply', callId, result });

  webview.onDidReceiveMessage(async (m) => {
    switch (m.type) {
      case 'send':
        reply(m.callId, await sendHttp(m.request, inflight, userAgent));
        break;
      case 'cancel': {
        const entry = inflight.get(m.id);
        if (entry) {
          entry.meta.abortReason = 'Request cancelled';
          entry.controller.abort();
        }
        break;
      }
      case 'save':
        try {
          store.save(m.data);
          if (tree) tree.update(m.data);
        } catch (err) {
          webview.postMessage({ type: 'save-failed', error: err.message });
        }
        break;
      case 'export':
        reply(m.callId, await exportData(m.data));
        break;
      case 'import':
        reply(m.callId, await importData(store));
        break;
      case 'reload':
        reload();
        if (tree) tree.reset(); // data was replaced by an import
        break;
      case 'reveal':
        revealData(store);
        break;
      case 'clipboard':
        await vscode.env.clipboard.writeText(String(m.text ?? ''));
        reply(m.callId, undefined);
        break;
    }
  }, null, context.subscriptions);

  panel.onDidDispose(() => {
    for (const { meta, controller } of inflight.values()) {
      meta.abortReason = 'Request cancelled';
      controller.abort();
    }
    if (currentPanel === panel) currentPanel = null;
  }, null, context.subscriptions);

  reload(openRequest);
  if (store.importedFromDesktop) {
    vscode.window.showInformationMessage('ArRaiWa: your requests and variables from the desktop app were copied in.');
  }
}

// action: null (just show it), { request } (load that request) or { newRequest: true }
function openPanel(context, store, action = null) {
  if (currentPanel) {
    currentPanel.reveal();
    if (action && action.request) currentPanel.webview.postMessage({ type: 'load-request', request: action.request });
    if (action && action.newRequest) currentPanel.webview.postMessage({ type: 'new-request' });
    return;
  }
  const panel = vscode.window.createWebviewPanel(VIEW_TYPE, 'ArRaiWa', vscode.ViewColumn.Active, {
    enableScripts: true,
    retainContextWhenHidden: true, // keep the page (and an in-flight request) alive when switching tabs
  });
  const open = action && action.newRequest ? { newRequest: true } : (action && action.request) || null;
  setupPanel(context, store, panel, open);
}

/* ---------------- export / import / reveal ---------------- */
async function exportData(data) {
  const stamp = new Date().toISOString().slice(0, 10);
  const target = await vscode.window.showSaveDialog({
    title: 'Export ArRaiWa data',
    defaultUri: vscode.Uri.file(path.join(os.homedir(), 'Documents', `arraiwa-backup-${stamp}.json`)),
    filters: { 'ArRaiWa data (JSON)': ['json'] },
  });
  if (!target) return { ok: false, canceled: true };
  try {
    writeDataFile(target.fsPath, data);
    return { ok: true, filePath: target.fsPath };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

async function importData(store) {
  const picked = await vscode.window.showOpenDialog({
    title: 'Import ArRaiWa data',
    canSelectMany: false,
    filters: { 'ArRaiWa data (JSON)': ['json'] },
  });
  if (!picked || !picked.length) return { ok: false, canceled: true };
  const data = readDataFile(picked[0].fsPath);
  if (!data || !DATA_KEYS.some((k) => k in data)) return { ok: false, error: 'That file is not an ArRaiWa data file.' };

  const choice = await vscode.window.showWarningMessage(
    'Replace your current requests, history, variables and settings with this file?',
    { modal: true, detail: 'Your current data is backed up first (arraiwa-data.before-import.json in the data folder).' },
    'Replace my data',
  );
  if (choice !== 'Replace my data') return { ok: false, canceled: true };
  try {
    if (fs.existsSync(store.file)) fs.copyFileSync(store.file, path.join(path.dirname(store.file), 'arraiwa-data.before-import.json'));
    writeDataFile(store.file, data);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function revealData(store) {
  const target = fs.existsSync(store.file) ? store.file : path.dirname(store.file);
  vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(target));
}

/* ---------------- activation ---------------- */
function activate(context) {
  const store = createStore(context.globalStorageUri.fsPath);

  tree = new RequestsTree(store);
  context.subscriptions.push(
    vscode.window.registerTreeDataProvider('arraiwa.requests', tree),
    vscode.commands.registerCommand('arraiwa.open', () => openPanel(context, store)),
    vscode.commands.registerCommand('arraiwa.newRequest', () => openPanel(context, store, { newRequest: true })),
    vscode.commands.registerCommand('arraiwa.openRequest', (request) => {
      if (request && typeof request === 'object') openPanel(context, store, { request });
    }),
    vscode.commands.registerCommand('arraiwa.revealData', () => revealData(store)),
    // bring the panel back after VS Code restarts
    vscode.window.registerWebviewPanelSerializer(VIEW_TYPE, {
      async deserializeWebviewPanel(panel) {
        setupPanel(context, store, panel);
      },
    }),
  );

  const button = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  button.text = '$(globe) ArRaiWa';
  button.tooltip = 'Open the ArRaiWa API tester';
  button.command = 'arraiwa.open';
  const updateButton = () => {
    if (vscode.workspace.getConfiguration('arraiwa').get('showStatusBarButton', true)) button.show();
    else button.hide();
  };
  updateButton();
  context.subscriptions.push(
    button,
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('arraiwa.showStatusBarButton')) updateButton();
    }),
  );
}

function deactivate() {}

module.exports = { activate, deactivate };
