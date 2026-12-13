'use strict';
// Main process: owns the window and performs all HTTP requests with Node (undici),
// so requests go straight from this machine to the target (localhost, LAN, etc.)
// with no browser CORS restrictions and no third-party proxy server.

const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path');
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

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
