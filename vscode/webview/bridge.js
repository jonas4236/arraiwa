'use strict';
// Runs inside the VS Code webview before the shared UI scripts.
// Provides the same window.api the desktop app's preload.js does, but talks to the
// extension (extension.js) with postMessage instead of Electron IPC.
(() => {
  const vscode = acquireVsCodeApi();
  // data + storage info are put into the page by the extension, so loading is instant
  const boot = JSON.parse(document.getElementById('arraiwa-boot').textContent);

  let nextCall = 1;
  const waiting = new Map();
  const call = (type, payload = {}) =>
    new Promise((resolve) => {
      const callId = nextCall++;
      waiting.set(callId, resolve);
      vscode.postMessage({ type, callId, ...payload });
    });

  // A request picked in the VS Code sidebar (loadRequest comes from renderer.js).
  function openFromSidebar(request) {
    if (!request || typeof request !== 'object') return;
    if (request.newRequest) {
      document.getElementById('btn-new')?.click();
    } else if (typeof loadRequest === 'function') {
      loadRequest(JSON.parse(JSON.stringify(request)));
    }
  }
  // the panel was opened by a click in the sidebar: apply it once the UI is ready
  window.addEventListener('load', () => openFromSidebar(boot.openRequest));

  window.addEventListener('message', (e) => {
    const m = e.data;
    if (!m || typeof m !== 'object') return;
    if (m.type === 'reply') {
      const resolve = waiting.get(m.callId);
      if (resolve) {
        waiting.delete(m.callId);
        resolve(m.result);
      }
    } else if (m.type === 'load-request' || m.type === 'new-request') {
      openFromSidebar(m.type === 'new-request' ? { newRequest: true } : m.request);
    } else if (m.type === 'save-failed') {
      // saves are fire-and-forget here; the extension reports failures back
      if (typeof setSaveStatus === 'function') setSaveStatus('Not saved', 'text-rose-400', 'bg-rose-500');
      if (typeof toast === 'function') toast(`Could not save: ${m.error}`, 6000);
    }
  });

  window.api = {
    send: (request) => call('send', { request }),
    cancel: (id) => vscode.postMessage({ type: 'cancel', id }),
    loadData: () => boot.data,
    // The extension writes the file as soon as the message arrives (messages stay in order).
    saveData: (data) => {
      vscode.postMessage({ type: 'save', data });
      return { ok: true };
    },
    exportData: (data) => call('export', { data }),
    importData: () => call('import'),
    revealData: () => vscode.postMessage({ type: 'reveal' }),
    storageInfo: () => boot.storage,
    // after an import the extension re-creates the page with the new data
    reload: () => vscode.postMessage({ type: 'reload' }),
  };

  // Clipboard access can be blocked inside webviews: copy through VS Code instead.
  try {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: (text) => call('clipboard', { text }) },
    });
  } catch {
    /* keep the browser's clipboard */
  }
})();
