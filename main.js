'use strict';
// Main process: owns the window and performs all HTTP requests with Node (undici),
// so requests go straight from this machine to the target (localhost, LAN, etc.)
// with no browser CORS restrictions and no third-party proxy server.

const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { fetch, Agent, FormData } = require('undici');

// Used only when "Disable SSL verification" is on (self-signed local certs).
const insecureAgent = new Agent({ connect: { rejectUnauthorized: false } });

// In-flight requests, so the renderer can cancel them.
const inflight = new Map();

const MAX_TEXT_BYTES = 20 * 1024 * 1024; // don't ship >20MB of text to the UI

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#09090b',
    autoHideMenuBar: true,
    title: 'ArRaiWa – API Tester',
    icon: path.join(__dirname, 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadFile(path.join(__dirname, 'src', 'index.html'));
}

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

ipcMain.handle('http:send', async (_event, req) => {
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
    if (!finalHeaders.some(([k]) => k.toLowerCase() === 'user-agent')) {
      finalHeaders.push(['User-Agent', `ArRaiWa/${app.getVersion()}`]);
    }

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
});

ipcMain.handle('http:cancel', (_event, id) => {
  const entry = inflight.get(id);
  if (entry) {
    entry.meta.abortReason = 'Request cancelled';
    entry.controller.abort();
  }
});

/* ---------------- where data is stored ----------------
   The first folder we can actually write to wins:
     1. portable exe only: "ArRaiWa-data" next to the exe, so data travels with it (e.g. on a USB stick)
     2. the normal user-data folder: %APPDATA%\ArRaiWa
     3. Documents\ArRaiWa, for PCs where AppData is locked
   The chosen folder becomes Electron's userData, so Chromium's own files go there too.
   This must run before the app is ready and before the single-instance lock (which is per folder). */
const DEFAULT_USER_DATA = app.getPath('userData');
const PORTABLE_DIR = process.env.PORTABLE_EXECUTABLE_DIR; // set by electron-builder's portable exe

function isWritableDir(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, `.write-test-${process.pid}`);
    fs.writeFileSync(probe, 'ok');
    fs.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

function chooseStorage() {
  const candidates = [];
  if (PORTABLE_DIR) candidates.push({ kind: 'portable', dir: path.join(PORTABLE_DIR, 'ArRaiWa-data') });
  candidates.push({ kind: 'appdata', dir: DEFAULT_USER_DATA });
  try {
    candidates.push({ kind: 'documents', dir: path.join(app.getPath('documents'), 'ArRaiWa') });
  } catch { /* no Documents folder */ }

  const pick = candidates.find((c) => isWritableDir(c.dir));
  if (!pick) return { kind: 'none', dir: DEFAULT_USER_DATA, writable: false };
  if (pick.dir !== DEFAULT_USER_DATA) app.setPath('userData', pick.dir);

  // First run in a new folder: bring along data that older versions saved in %APPDATA%.
  const file = path.join(pick.dir, 'arraiwa-data.json');
  const oldFile = path.join(DEFAULT_USER_DATA, 'arraiwa-data.json');
  if (pick.dir !== DEFAULT_USER_DATA && !fs.existsSync(file)) {
    try {
      if (fs.existsSync(oldFile)) fs.copyFileSync(oldFile, file);
    } catch { /* AppData unreadable: start fresh */ }
  }
  return { ...pick, writable: true };
}

const storage = chooseStorage();

/* ---------------- persistent storage ----------------
   Everything the UI keeps (draft, saved requests, history, variables, settings) lives in
   one JSON file in the folder chosen above, e.g. %APPDATA%\ArRaiWa\arraiwa-data.json.
   Writes are atomic (temp file + rename) so a crash never leaves a half-written file, and
   the previous session's file is kept as .bak. */
const FILE_FORMAT = 'arraiwa-data';
const FILE_VERSION = 1;
const dataFile = () => path.join(app.getPath('userData'), 'arraiwa-data.json');

function readDataFile(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    // accept our wrapped format, or a bare { saved, env, ... } object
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

let backedUpThisSession = false;
function saveData(data) {
  const file = dataFile();
  if (!backedUpThisSession) {
    backedUpThisSession = true;
    if (fs.existsSync(file) && readDataFile(file)) fs.copyFileSync(file, `${file}.bak`);
  }
  writeDataFile(file, data);
}

// Sync on purpose: the UI needs its data before it can render anything.
ipcMain.on('store:load', (event) => {
  const file = dataFile();
  event.returnValue = readDataFile(file) ?? readDataFile(`${file}.bak`);
});

// Sync so the final save on window close completes before the page unloads.
ipcMain.on('store:save', (event, data) => {
  try {
    saveData(data);
    event.returnValue = { ok: true };
  } catch (err) {
    event.returnValue = { ok: false, error: err.message };
  }
});

ipcMain.handle('store:export', async (event, data) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const stamp = new Date().toISOString().slice(0, 10);
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: 'Export ArRaiWa data',
    defaultPath: path.join(app.getPath('documents'), `arraiwa-backup-${stamp}.json`),
    filters: [{ name: 'ArRaiWa data (JSON)', extensions: ['json'] }],
  });
  if (canceled || !filePath) return { ok: false, canceled: true };
  try {
    writeDataFile(filePath, data);
    return { ok: true, filePath };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('store:import', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: 'Import ArRaiWa data',
    properties: ['openFile'],
    filters: [{ name: 'ArRaiWa data (JSON)', extensions: ['json'] }],
  });
  if (canceled || !filePaths.length) return { ok: false, canceled: true };
  const data = readDataFile(filePaths[0]);
  if (!data || !['saved', 'env', 'history', 'draft', 'settings'].some((k) => k in data)) {
    return { ok: false, error: 'That file is not an ArRaiWa data file.' };
  }
  const { response } = await dialog.showMessageBox(win, {
    type: 'warning',
    buttons: ['Replace my data', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    title: 'Import data',
    message: 'Replace your current requests, history, variables and settings with this file?',
    detail: 'Your current data is backed up first (arraiwa-data.before-import.json in the data folder).',
  });
  if (response !== 0) return { ok: false, canceled: true };
  try {
    const file = dataFile();
    if (fs.existsSync(file)) fs.copyFileSync(file, path.join(path.dirname(file), 'arraiwa-data.before-import.json'));
    writeDataFile(file, data);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

// Where data lives, so the UI can show it (and warn when nothing is writable).
ipcMain.on('store:info', (event) => {
  event.returnValue = { kind: storage.kind, writable: storage.writable, file: dataFile() };
});

ipcMain.handle('store:reveal', () => {
  const file = dataFile();
  if (fs.existsSync(file)) shell.showItemInFolder(file);
  else shell.openPath(path.dirname(file));
});

// One running copy only: two copies would overwrite each other's data file
// (and Chromium's own storage can't be opened by two copies at once).
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const [win] = BrowserWindow.getAllWindows();
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
