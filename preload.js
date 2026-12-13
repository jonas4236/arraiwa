'use strict';
const { contextBridge, ipcRenderer } = require('electron');

// The only bridge between the UI and Node: send a request / cancel it.
contextBridge.exposeInMainWorld('api', {
  send: (request) => ipcRenderer.invoke('http:send', request),
  cancel: (id) => ipcRenderer.invoke('http:cancel', id),
});
