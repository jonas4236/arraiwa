'use strict';
const { contextBridge, ipcRenderer } = require('electron');

// The only bridge between the UI and Node: HTTP requests and the data file.
contextBridge.exposeInMainWorld('api', {
  send: (request) => ipcRenderer.invoke('http:send', request),
  cancel: (id) => ipcRenderer.invoke('http:cancel', id),
  loadData: () => ipcRenderer.sendSync('store:load'),
  saveData: (data) => ipcRenderer.sendSync('store:save', data),
  exportData: (data) => ipcRenderer.invoke('store:export', data),
  importData: () => ipcRenderer.invoke('store:import'),
  revealData: () => ipcRenderer.invoke('store:reveal'),
  storageInfo: () => ipcRenderer.sendSync('store:info'),
});
