'use strict';
// Renderer (UI). Never touches the network itself: requests are handed to the
// main process through window.api (see preload.js).

/* ---------------- helpers ---------------- */
const $ = (sel) => document.querySelector(sel);
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clone = (o) => JSON.parse(JSON.stringify(o));
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const hasContent = (row) => row && (row.key || row.value);

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
const METHOD_COLOR = {
  GET: 'text-emerald-400',
  POST: 'text-amber-400',
  PUT: 'text-sky-400',
  PATCH: 'text-violet-400',
  DELETE: 'text-rose-400',
  HEAD: 'text-teal-400',
  OPTIONS: 'text-pink-400',
};
const BODY_TYPES = [
  ['none', 'none'],
  ['json', 'JSON'],
  ['text', 'Text'],
  ['urlencoded', 'x-www-form-urlencoded'],
  ['form-data', 'form-data'],
];

// Data lives in a JSON file managed by the main process (see main.js "persistent storage").
// On the first run with no file yet, whatever older versions kept in localStorage is migrated.
// Older versions kept data in localStorage: until that has been moved into the file once
// (marked by MIGRATED_FLAG), the localStorage copy wins over whatever the file holds.
const STORE_KEYS = ['draft', 'history', 'saved', 'env', 'settings'];
// { kind: 'portable' | 'appdata' | 'documents' | 'none', writable, file } (see main.js "where data is stored")
const STORAGE = window.api.storageInfo();
const MIGRATED_FLAG = 'arraiwa.migratedToFile';
const store = (() => {
  const data = window.api.loadData() || {};
  let migrated = false;
  if (!localStorage.getItem(MIGRATED_FLAG)) {
    for (const k of STORE_KEYS) {
      try {
        const v = JSON.parse(localStorage.getItem(k));
        if (v != null) { data[k] = v; migrated = true; }
      } catch { /* ignore broken entries */ }
    }
  }
  return { migrated, get: (key, fallback) => data[key] ?? fallback };
})();

const emptyRow = () => ({ enabled: true, key: '', value: '' });
const newRequest = () => ({
  id: null,
  name: 'Untitled request',
  method: 'GET',
  url: '{{baseUrl}}/',
  params: [emptyRow()],
  headers: [emptyRow()],
  bodyType: 'none',
  bodyRaw: '',
  form: [emptyRow()],
  auth: { type: 'none', token: '', username: '', password: '' },
});

/* ---------------- state ---------------- */
const state = {
  req: store.get('draft', newRequest()),
  history: store.get('history', []),
  saved: store.get('saved', []),
  env: store.get('env', [{ enabled: true, key: 'baseUrl', value: 'http://localhost:3000' }, emptyRow()]),
  settings: store.get('settings', { timeout: 30000, insecure: false, followRedirects: true }),
  ui: { side: 'history', reqTab: 'params', resTab: 'body', pretty: true },
  pending: null,
  response: null,
};

const snapshot = () => ({
  draft: state.req,
  history: state.history,
  saved: state.saved,
  env: state.env,
  settings: state.settings,
});

let persistTimer = null;
function setSaveStatus(text, cls = 'text-zinc-500', dot = 'bg-emerald-500') {
  const el = $('#save-status');
  if (!el) return;
  el.className = `ml-auto flex items-center gap-1.5 whitespace-nowrap pr-1 ${cls}`;
  el.innerHTML = `<span class="h-1.5 w-1.5 rounded-full ${dot}"></span>${text}`;
  el.title = text === 'Saved' ? `Everything is saved to\n${STORAGE.file}` : '';
}
function saveNow() {
  clearTimeout(persistTimer);
  persistTimer = null;
  const r = window.api.saveData(snapshot());
  if (r && r.ok) {
    setSaveStatus('Saved');
    return true;
  }
  setSaveStatus('Not saved', 'text-rose-400', 'bg-rose-500');
  toast(`Could not save: ${r && r.error}`);
  return false;
}
function persist() {
  clearTimeout(persistTimer);
  setSaveStatus('Saving…', 'text-zinc-500', 'bg-amber-400');
  persistTimer = setTimeout(saveNow, 300);
}
// Don't lose the last keystrokes when the window is closed.
window.addEventListener('beforeunload', () => { if (persistTimer) saveNow(); });

async function exportData() {
  if (persistTimer) saveNow();
  const r = await window.api.exportData(snapshot());
  if (r.ok) toast('Exported');
  else if (!r.canceled) toast(`Export failed: ${r.error}`);
}
async function importData() {
  if (persistTimer) saveNow();
  const r = await window.api.importData();
  // the data file now holds the imported data (the VS Code extension rebuilds its page itself)
  if (r.ok) (window.api.reload ? window.api.reload() : location.reload());
  else if (!r.canceled) toast(r.error);
}

function toast(msg, ms = 1600) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('opacity-0', 'translate-y-2');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.add('opacity-0', 'translate-y-2'), ms);
}

/* ---------------- tabs ---------------- */
function setupTabs(navSel, key, onSwitch) {
  const nav = $(navSel);
  nav.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-tab]');
    if (!btn) return;
    state.ui[key] = btn.dataset.tab;
    paintTabs(nav, state.ui[key]);
    onSwitch(state.ui[key]);
  });
  paintTabs(nav, state.ui[key]);
  onSwitch(state.ui[key]);
}
function paintTabs(nav, active) {
  for (const b of nav.querySelectorAll('[data-tab]')) {
    const on = b.dataset.tab === active;
    b.classList.toggle('border-blue-500', on);
    b.classList.toggle('text-zinc-100', on);
    b.classList.toggle('border-transparent', !on);
    b.classList.toggle('text-zinc-500', !on);
    b.classList.toggle('hover:text-zinc-300', !on);
  }
}
const showOnly = (ids, active) => ids.forEach((id) => $(id).classList.toggle('hidden', id !== active));

/* ---------------- key/value editor ---------------- */
function kvEditor(container, rows, onChange) {
  container.innerHTML = '';
  if (!rows.length || hasContent(rows[rows.length - 1])) rows.push(emptyRow());

  const addRow = (row) => {
    const el = document.createElement('div');
    el.className = 'grid grid-cols-[18px_1fr_1fr_22px] items-center gap-2';
    el.innerHTML = `
      <input type="checkbox" class="checkbox" ${row.enabled ? 'checked' : ''} title="Enabled">
      <input class="field font-mono text-[13px]" placeholder="Key" spellcheck="false" value="${esc(row.key)}">
      <input class="field font-mono text-[13px]" placeholder="Value" spellcheck="false" value="${esc(row.value)}">
      <button class="cursor-pointer text-zinc-600 hover:text-rose-400" title="Remove">✕</button>`;
    const [cb, k, v, del] = el.children;
    attachVarHighlight(k, { getVars: envMap, wrapperClass: 'min-w-0' });
    attachVarHighlight(v, { getVars: envMap, wrapperClass: 'min-w-0' });
    const changed = () => {
      if (row === rows[rows.length - 1] && hasContent(row)) {
        const r = emptyRow();
        rows.push(r);
        addRow(r);
      }
      onChange();
    };
    cb.addEventListener('change', () => { row.enabled = cb.checked; onChange(); });
    k.addEventListener('input', () => { row.key = k.value; changed(); });
    v.addEventListener('input', () => { row.value = v.value; changed(); });
    del.addEventListener('click', () => {
      const i = rows.indexOf(row);
      if (i >= 0) rows.splice(i, 1);
      el.remove();
      if (!rows.length || hasContent(rows[rows.length - 1])) {
        const r = emptyRow();
        rows.push(r);
        addRow(r);
      }
      onChange();
    });
    container.appendChild(el);
  };
  rows.forEach(addRow);
}

/* ---------------- variables ---------------- */
function envMap() {
  const m = {};
  for (const r of state.env) if (r.enabled && r.key) m[r.key.trim()] = r.value;
  return m;
}
function substitute(str, env) {
  return String(str ?? '').replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (match, name) => (name in env ? env[name] : match));
}
function toBase64Utf8(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

/* ---------------- build request ---------------- */
function buildRequest() {
  const r = state.req;
  const env = envMap();
  const sub = (s) => substitute(s, env);

  let url = sub(r.url).trim();
  if (!url) throw new Error('Enter a URL');
  const unresolved = url.match(/\{\{\s*([\w.-]+)\s*\}\}/);
  if (unresolved) throw new Error(`Unknown variable {{${unresolved[1]}}} – define it in Variables`);
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) url = 'http://' + url;

  let u;
  try {
    u = new URL(url);
  } catch {
    throw new Error(`Invalid URL: ${url}`);
  }
  for (const p of r.params) if (p.enabled && p.key) u.searchParams.append(sub(p.key), sub(p.value));

  const headers = [];
  for (const h of r.headers) if (h.enabled && h.key) headers.push([sub(h.key).trim(), sub(h.value)]);
  const hasHeader = (name) => headers.some(([k]) => k.toLowerCase() === name);

  if (r.auth.type === 'bearer' && r.auth.token && !hasHeader('authorization')) {
    headers.push(['Authorization', `Bearer ${sub(r.auth.token)}`]);
  } else if (r.auth.type === 'basic' && !hasHeader('authorization')) {
    headers.push(['Authorization', `Basic ${toBase64Utf8(`${sub(r.auth.username)}:${sub(r.auth.password)}`)}`]);
  }

  let body = null;
  if (r.method !== 'GET' && r.method !== 'HEAD') {
    if (r.bodyType === 'json') {
      body = { type: 'raw', content: sub(r.bodyRaw) };
      if (!hasHeader('content-type')) headers.push(['Content-Type', 'application/json']);
    } else if (r.bodyType === 'text') {
      body = { type: 'raw', content: sub(r.bodyRaw) };
      if (!hasHeader('content-type')) headers.push(['Content-Type', 'text/plain']);
    } else if (r.bodyType === 'urlencoded') {
      const sp = new URLSearchParams();
      for (const f of r.form) if (f.enabled && f.key) sp.append(sub(f.key), sub(f.value));
      body = { type: 'raw', content: sp.toString() };
      if (!hasHeader('content-type')) headers.push(['Content-Type', 'application/x-www-form-urlencoded']);
    } else if (r.bodyType === 'form-data') {
      body = { type: 'form-data', fields: r.form.filter((f) => f.enabled && f.key).map((f) => [sub(f.key), sub(f.value)]) };
    }
  }

  return {
    method: r.method,
    url: u.toString(),
    headers,
    body,
    timeoutMs: Number(state.settings.timeout) || 0,
    insecure: !!state.settings.insecure,
    followRedirects: !!state.settings.followRedirects,
  };
}

/* ---------------- send / cancel ---------------- */
async function send() {
  if (state.pending) {
    window.api.cancel(state.pending);
    return;
  }
  let built;
  try {
    built = buildRequest();
  } catch (e) {
    state.response = { ok: false, error: e.message, time: 0 };
    renderResponse();
    return;
  }

  const id = uid();
  state.pending = id;
  renderSendButton();
  renderResponse();

  const res = await window.api.send({ id, ...built });
  if (state.pending !== id) return;
  state.pending = null;
  state.response = res;
  renderSendButton();
  renderResponse();

  state.history.unshift({
    at: Date.now(),
    method: built.method,
    url: built.url,
    status: res.ok ? res.status : null,
    time: res.time,
    snapshot: clone(state.req),
  });
  state.history = state.history.slice(0, 100);
  renderHistory();
  persist();
}

function renderSendButton() {
  const b = $('#btn-send');
  if (state.pending) {
    b.textContent = 'Cancel';
    b.classList.replace('btn-primary', 'btn-secondary');
  } else {
    b.textContent = 'Send';
    b.classList.replace('btn-secondary', 'btn-primary');
  }
}

/* ---------------- response rendering ---------------- */
function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}
function statusClass(s) {
  if (s >= 500) return 'bg-rose-500/15 text-rose-400';
  if (s >= 400) return 'bg-amber-500/15 text-amber-400';
  if (s >= 300) return 'bg-sky-500/15 text-sky-400';
  return 'bg-emerald-500/15 text-emerald-400';
}
function tryParseJson(text) {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

function renderResponse() {
  const meta = $('#res-meta');
  const toolbar = $('#res-toolbar');
  const content = $('#res-content');
  const r = state.response;
  toolbar.innerHTML = '';

  if (state.pending) {
    meta.innerHTML = '';
    content.innerHTML = `<div class="flex h-full items-center justify-center gap-3 text-zinc-500">
      <div class="h-4 w-4 animate-spin rounded-full border-2 border-zinc-700 border-t-blue-500"></div> Sending request…</div>`;
    return;
  }
  if (!r) {
    meta.innerHTML = '';
    content.innerHTML = `<div class="flex h-full flex-col items-center justify-center gap-1 text-zinc-600">
      <div>Enter a URL and press <b class="text-zinc-400">Send</b></div>
      <div class="text-xs">Ctrl + Enter to send · Ctrl + S to save</div></div>`;
    return;
  }
  if (!r.ok) {
    meta.innerHTML = `<span class="rounded px-1.5 py-0.5 font-semibold bg-rose-500/15 text-rose-400">Error</span>
      ${r.time ? `<span class="text-zinc-500">${Math.round(r.time)} ms</span>` : ''}`;
    content.innerHTML = `<div class="rounded-md border border-rose-500/30 bg-rose-500/10 p-4 text-rose-300">
      <div class="mb-1 font-semibold">Could not get a response</div><div class="font-mono text-xs">${esc(r.error)}</div></div>`;
    return;
  }

  meta.innerHTML = `
    <span class="rounded px-1.5 py-0.5 font-semibold ${statusClass(r.status)}">${r.status} ${esc(r.statusText)}</span>
    <span class="text-zinc-500">Time <b class="text-zinc-300">${Math.round(r.time)} ms</b></span>
    <span class="text-zinc-500">Size <b class="text-zinc-300">${formatBytes(r.size)}</b></span>`;

  if (state.ui.resTab === 'headers') {
    content.innerHTML = `<table class="w-full font-mono text-[13px]"><tbody>
      ${r.headers.map(([k, v]) => `<tr class="border-b border-zinc-900 align-top">
        <td class="w-1/3 py-1.5 pr-4 text-sky-300">${esc(k)}</td><td class="break-all py-1.5 text-zinc-300">${esc(v)}</td></tr>`).join('')}
      </tbody></table>`;
    return;
  }

  // Body tab
  if (r.base64) {
    content.innerHTML = `<img class="max-w-full rounded border border-zinc-800" src="data:${esc(r.contentType.split(';')[0])};base64,${r.base64}">`;
    return;
  }
  if (r.text == null) {
    content.innerHTML = `<div class="text-zinc-500">Binary response (${esc(r.contentType || 'unknown type')}, ${formatBytes(r.size)}) – not displayed.</div>`;
    return;
  }
  if (!r.text) {
    content.innerHTML = `<div class="text-zinc-500">Empty response body.</div>`;
    return;
  }

  const parsed = tryParseJson(r.text);
  const pretty = state.ui.pretty;
  toolbar.innerHTML = `
    <div class="inline-flex overflow-hidden rounded-md border border-zinc-800">
      <button data-pretty="1" class="cursor-pointer px-2 py-1 ${pretty ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'}">Pretty</button>
      <button data-pretty="0" class="cursor-pointer px-2 py-1 ${!pretty ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'}">Raw</button>
    </div>
    <button id="btn-copy" class="btn btn-secondary px-2 py-1 text-xs">Copy</button>
    ${r.truncated ? '<span class="text-amber-400">Body truncated (too large)</span>' : ''}
    ${r.redirected ? `<span class="truncate text-zinc-500">Redirected → ${esc(r.url)}</span>` : ''}`;

  let html;
  if (pretty && parsed.ok) html = highlightJson(JSON.stringify(parsed.value, null, 2));
  else html = esc(r.text);
  content.innerHTML = `<pre class="whitespace-pre-wrap break-all font-mono text-[13px] leading-relaxed text-zinc-300">${html}</pre>`;
}

$('#res-toolbar').addEventListener('click', async (e) => {
  const p = e.target.closest('[data-pretty]');
  if (p) {
    state.ui.pretty = p.dataset.pretty === '1';
    renderResponse();
    return;
  }
  if (e.target.closest('#btn-copy') && state.response?.text != null) {
    const parsed = tryParseJson(state.response.text);
    const text = state.ui.pretty && parsed.ok ? JSON.stringify(parsed.value, null, 2) : state.response.text;
    await navigator.clipboard.writeText(text);
    toast('Copied to clipboard');
  }
});

/* ---------------- sidebar lists ---------------- */
function timeAgo(ts) {
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return new Date(ts).toLocaleDateString();
}

function renderHistory() {
  const el = $('#side-history');
  if (!state.history.length) {
    el.innerHTML = `<p class="p-2 text-xs text-zinc-600">Requests you send will show up here.</p>`;
    return;
  }
  el.innerHTML = `
    <div class="mb-1 flex justify-end"><button id="btn-clear-history" class="cursor-pointer px-2 text-xs text-zinc-500 hover:text-rose-400">Clear</button></div>
    ${state.history.map((h, i) => `
      <button data-history="${i}" class="flex w-full cursor-pointer flex-col gap-0.5 rounded-md px-2 py-1.5 text-left hover:bg-zinc-900">
        <div class="flex w-full items-center gap-2">
          <span class="w-14 shrink-0 text-[11px] font-bold ${METHOD_COLOR[h.method] || ''}">${h.method}</span>
          <span class="truncate font-mono text-xs text-zinc-300">${esc(h.url.replace(/^https?:\/\//, ''))}</span>
        </div>
        <div class="flex gap-2 pl-16 text-[11px] text-zinc-600">
          <span class="${h.status ? (h.status >= 400 ? 'text-rose-400/80' : 'text-emerald-400/80') : 'text-rose-400/80'}">${h.status ?? 'ERR'}</span>
          <span>${Math.round(h.time || 0)} ms</span><span>${timeAgo(h.at)}</span>
        </div>
      </button>`).join('')}`;
}
$('#side-history').addEventListener('click', (e) => {
  if (e.target.closest('#btn-clear-history')) {
    state.history = [];
    renderHistory();
    persist();
    return;
  }
  const b = e.target.closest('[data-history]');
  if (b) loadRequest(clone(state.history[+b.dataset.history].snapshot));
});

function renderSaved() {
  const el = $('#side-saved');
  if (!state.saved.length) {
    el.innerHTML = `<p class="p-2 text-xs text-zinc-600">Press <b>Save</b> (Ctrl+S) to keep a request here.</p>`;
    return;
  }
  el.innerHTML = state.saved.map((s) => `
    <div class="group flex items-center rounded-md hover:bg-zinc-900 ${s.id === state.req.id ? 'bg-zinc-900' : ''}">
      <button data-saved="${esc(s.id)}" class="flex min-w-0 flex-1 cursor-pointer flex-col px-2 py-1.5 text-left">
        <span class="truncate text-[13px] text-zinc-200">${esc(s.name)}</span>
        <span class="flex items-center gap-2 text-[11px]">
          <span class="font-bold ${METHOD_COLOR[s.method] || ''}">${s.method}</span>
          <span class="truncate font-mono text-zinc-500">${esc(s.url)}</span>
        </span>
      </button>
      <button data-delete="${esc(s.id)}" class="mr-1 hidden cursor-pointer px-1.5 text-zinc-600 hover:text-rose-400 group-hover:block" title="Delete">✕</button>
    </div>`).join('');
}
$('#side-saved').addEventListener('click', (e) => {
  const del = e.target.closest('[data-delete]');
  if (del) {
    state.saved = state.saved.filter((s) => s.id !== del.dataset.delete);
    if (state.req.id === del.dataset.delete) state.req.id = null;
    renderSaved();
    persist();
    return;
  }
  const b = e.target.closest('[data-saved]');
  if (b) {
    const s = state.saved.find((x) => x.id === b.dataset.saved);
    if (s) loadRequest(clone(s));
  }
});

function saveRequest() {
  const r = state.req;
  if (!r.name.trim()) r.name = 'Untitled request';
  if (!r.id) r.id = uid();
  const i = state.saved.findIndex((s) => s.id === r.id);
  if (i >= 0) state.saved[i] = clone(r);
  else state.saved.unshift(clone(r));
  renderSaved();
  persist();
  toast(`Saved “${r.name}”`);
}

/* ---------------- request editor ---------------- */
function updateUrlPreview() {
  const el = $('#url-preview');
  try {
    const b = buildRequest();
    const raw = state.req.url.trim();
    el.textContent = b.url !== raw && b.url !== raw + '/' ? `→ ${b.url}` : '';
    el.classList.remove('text-rose-400');
  } catch (e) {
    el.textContent = state.req.url.trim() ? e.message : '';
    el.classList.add('text-rose-400');
  }
}

function updateTabBadges() {
  const count = (rows) => rows.filter((r) => r.enabled && r.key).length;
  const set = (tab, label, n) => {
    const b = $(`#req-tabs [data-tab="${tab}"]`);
    b.innerHTML = n ? `${label} <span class="ml-1 rounded bg-zinc-800 px-1.5 text-[11px] text-zinc-400">${n}</span>` : label;
  };
  set('params', 'Params', count(state.req.params));
  set('headers', 'Headers', count(state.req.headers));
  const bt = state.req.bodyType;
  $('#req-tabs [data-tab="body"]').innerHTML =
    bt !== 'none' ? `Body <span class="ml-1 h-1.5 w-1.5 rounded-full bg-blue-500 inline-block align-middle"></span>` : 'Body';
  $('#req-tabs [data-tab="auth"]').innerHTML =
    state.req.auth.type !== 'none' ? `Auth <span class="ml-1 h-1.5 w-1.5 rounded-full bg-blue-500 inline-block align-middle"></span>` : 'Auth';
}

function onReqChange() {
  refreshVarHighlights();
  updateUrlPreview();
  updateTabBadges();
  persist();
}

function renderBody() {
  const t = state.req.bodyType;
  $('#body-types').innerHTML = BODY_TYPES.map(([v, label]) => `
    <label class="flex cursor-pointer items-center gap-1.5 ${t === v ? 'text-zinc-100' : 'text-zinc-400'}">
      <input type="radio" name="bodyType" value="${v}" class="radio" ${t === v ? 'checked' : ''}> ${label}
    </label>`).join('');
  const isRaw = t === 'json' || t === 'text';
  const isForm = t === 'urlencoded' || t === 'form-data';
  $('#body-raw-wrap').classList.toggle('hidden', !isRaw);
  $('#btn-beautify').classList.toggle('hidden', t !== 'json');
  $('#body-raw').placeholder = t === 'json' ? '{\n  "name": "John"\n}' : '';
  $('#body-form').classList.toggle('hidden', !isForm);
  $('#body-none').classList.toggle('hidden', t !== 'none');
  if (isForm) kvEditor($('#body-form'), state.req.form, onReqChange);
}

function renderAuth() {
  const a = state.req.auth;
  $('#auth-type').value = a.type;
  $('#auth-token').value = a.token;
  $('#auth-user').value = a.username;
  $('#auth-pass').value = a.password;
  $('#auth-bearer').classList.toggle('hidden', a.type !== 'bearer');
  $('#auth-basic').classList.toggle('hidden', a.type !== 'basic');
}

function loadRequest(req) {
  state.req = Object.assign(newRequest(), req);
  $('#req-name').value = state.req.name;
  $('#method').value = state.req.method;
  $('#url').value = state.req.url;
  $('#body-raw').value = state.req.bodyRaw;
  kvEditor($('#panel-params'), state.req.params, onReqChange);
  kvEditor($('#panel-headers'), state.req.headers, onReqChange);
  renderBody();
  renderAuth();
  renderSaved();
  onReqChange();
}

/* ---------------- wire up ---------------- */
$('#method').innerHTML = METHODS.map((m) => `<option value="${m}">${m}</option>`).join('');
enhanceSelect($('#method'), { buttonClass: 'field w-32 shrink-0 font-semibold', optionClass: (m) => `font-semibold ${METHOD_COLOR[m]}` });
enhanceSelect($('#auth-type'), { buttonClass: 'field w-48' });
attachVarHighlight($('#url'), { getVars: envMap, wrapperClass: 'min-w-0 flex-1' });
attachVarHighlight($('#auth-token'), { getVars: envMap });
$('#method').addEventListener('change', (e) => { state.req.method = e.target.value; onReqChange(); });
$('#url').addEventListener('input', (e) => { state.req.url = e.target.value; onReqChange(); });
$('#req-name').addEventListener('input', (e) => { state.req.name = e.target.value; persist(); });
$('#body-raw').addEventListener('input', (e) => { state.req.bodyRaw = e.target.value; persist(); });
// VS Code–style bracket/quote closing + auto-indent (JSON mode only; Text mode just gets Tab).
attachCodeEditor($('#body-raw'), () => state.req.bodyType === 'json');
attachCodeHighlight($('#body-raw'), {
  getVars: envMap,
  isJson: () => state.req.bodyType === 'json',
  wrapperClass: 'flex min-h-[120px] flex-1 flex-col',
});
$('#body-raw').addEventListener('keydown', (e) => {
  if (e.key === 'Tab' && state.req.bodyType !== 'json') {
    e.preventDefault();
    document.execCommand('insertText', false, '  ');
  }
});
$('#body-types').addEventListener('change', (e) => {
  if (e.target.name === 'bodyType') {
    state.req.bodyType = e.target.value;
    renderBody();
    onReqChange();
  }
});
$('#btn-beautify').addEventListener('click', () => {
  const parsed = tryParseJson(state.req.bodyRaw);
  if (!parsed.ok) return toast('Body is not valid JSON');
  state.req.bodyRaw = JSON.stringify(parsed.value, null, 2);
  $('#body-raw').value = state.req.bodyRaw;
  refreshVarHighlights();
  persist();
});

$('#auth-type').addEventListener('change', (e) => { state.req.auth.type = e.target.value; renderAuth(); onReqChange(); });
$('#auth-token').addEventListener('input', (e) => { state.req.auth.token = e.target.value; persist(); });
$('#auth-user').addEventListener('input', (e) => { state.req.auth.username = e.target.value; persist(); });
$('#auth-pass').addEventListener('input', (e) => { state.req.auth.password = e.target.value; persist(); });

$('#set-timeout').value = state.settings.timeout;
$('#set-redirects').checked = state.settings.followRedirects;
$('#set-insecure').checked = state.settings.insecure;
$('#set-timeout').addEventListener('input', (e) => { state.settings.timeout = Math.max(0, +e.target.value || 0); persist(); });
$('#set-redirects').addEventListener('change', (e) => { state.settings.followRedirects = e.target.checked; persist(); });
$('#set-insecure').addEventListener('change', (e) => { state.settings.insecure = e.target.checked; persist(); });

$('#btn-send').addEventListener('click', send);
$('#btn-export').addEventListener('click', exportData);
$('#btn-import').addEventListener('click', importData);
$('#btn-reveal').addEventListener('click', () => window.api.revealData());
$('#btn-save').addEventListener('click', saveRequest);
$('#btn-new').addEventListener('click', () => {
  loadRequest(newRequest());
  state.response = null;
  renderResponse();
  $('#url').focus();
});

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); send(); }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveRequest(); }
});

kvEditor($('#env-editor'), state.env, onReqChange);

setupTabs('#sidebar-tabs', 'side', (t) => showOnly(['#side-history', '#side-saved', '#side-env'], `#side-${t}`));
setupTabs('#req-tabs', 'reqTab', (t) =>
  showOnly(['#panel-params', '#panel-headers', '#panel-body', '#panel-auth', '#panel-settings'], `#panel-${t}`));
setupTabs('#res-tabs', 'resTab', () => renderResponse());

loadRequest(state.req);
renderHistory();
renderResponse();
if (store.migrated) {
  // move old localStorage data into the file right away, then never read it again
  if (saveNow()) localStorage.setItem(MIGRATED_FLAG, '1');
} else {
  setSaveStatus('Saved');
}
$('#btn-reveal').title = `Show the data file in Explorer\n${STORAGE.file}`;
if (!STORAGE.writable) {
  setSaveStatus('Not saved', 'text-rose-400', 'bg-rose-500');
  toast('No folder can be written here, so changes will NOT be kept. Use Export to save a copy.', 8000);
} else if (STORAGE.kind === 'documents') {
  toast('AppData is not writable, so your data is saved in Documents\\ArRaiWa instead.', 6000);
}
