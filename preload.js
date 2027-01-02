'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('eyadvault', {
  artwork: (id, kind, reset) => ipcRenderer.invoke('gv:artwork', { id, kind, reset }),
  collections: data => ipcRenderer.invoke('gv:collections', data),
  storage: measure => ipcRenderer.invoke('gv:storage', measure),
  onPresence: cb => {
    const listener = (_event, status) => cb(status);
    ipcRenderer.on('gv:presence', listener);
    return () => ipcRenderer.removeListener('gv:presence', listener);
  },
  getState: () => ipcRenderer.invoke('gv:get-state'),
  scan: (opts) => ipcRenderer.invoke('gv:scan', opts || {}),
  launch: (id) => ipcRenderer.invoke('gv:launch', id),
  install: (id) => ipcRenderer.invoke('gv:install', id),
  installDismiss: (key) => ipcRenderer.invoke('gv:install-dismiss', key),
  openInstallLauncher: (key) => ipcRenderer.invoke('gv:install-open-launcher', key),
  uninstall: (id) => ipcRenderer.invoke('gv:uninstall', id),
  openFolder: (id) => ipcRenderer.invoke('gv:open-folder', id),
  pickExe: () => ipcRenderer.invoke('gv:pick-exe'),
  addCustom: (data) => ipcRenderer.invoke('gv:add-custom', data),
  removeCustom: (id) => ipcRenderer.invoke('gv:remove-custom', id),
  renameCustom: (id, title) => ipcRenderer.invoke('gv:rename-custom', { id, title }),
  toggleFavorite: (id) => ipcRenderer.invoke('gv:toggle-favorite', id),
  toggleHidden: (id) => ipcRenderer.invoke('gv:toggle-hidden', id),
  setPreferredVersion: (key, id) => ipcRenderer.invoke('gv:set-preferred-version', { key, id }),
  setGroupFavorite: (ids, value) => ipcRenderer.invoke('gv:set-group-favorite', { ids, value }),
  setGroupHidden: (ids, value) => ipcRenderer.invoke('gv:set-group-hidden', { ids, value }),
  setGroupMeta: (key, meta) => ipcRenderer.invoke('gv:set-group-meta', { key, meta }),
  saveSettings: (patch) => ipcRenderer.invoke('gv:save-settings', patch),
  syncSteam: () => ipcRenderer.invoke('gv:sync-steam'),
  connectEpicFree: () => ipcRenderer.invoke('gv:epic-free-connect'),
  disconnectEpicFree: () => ipcRenderer.invoke('gv:epic-free-disconnect'),
  checkEpicFree: () => ipcRenderer.invoke('gv:epic-free-check'),
  claimAllEpicFree: () => ipcRenderer.invoke('gv:epic-free-claim-all'),
  claimEpicFree: (id) => ipcRenderer.invoke('gv:epic-free-claim', id),
  setEpicFreeAuto: (value) => ipcRenderer.invoke('gv:epic-free-set-auto', value),
  getDetails: (id) => ipcRenderer.invoke('gv:game-details', id),
  openExternal: (url) => ipcRenderer.invoke('gv:open-external', url),
  checkUpdates: () => ipcRenderer.invoke('gv:check-updates'),
  applyUpdate: () => ipcRenderer.invoke('gv:apply-update'),
  onUpdate: (cb) => {
    const listener = (_event, status) => cb(status);
    ipcRenderer.on('gv:update-status', listener);
    return () => ipcRenderer.removeListener('gv:update-status', listener);
  },
  onState: (cb) => {
    const listener = (_event, state) => { try { cb(state); } catch (err) { console.error(err); } };
    ipcRenderer.on('gv:state', listener);
    return () => ipcRenderer.removeListener('gv:state', listener);
  },
  smokeReady: (info) => ipcRenderer.send('gv:smoke-ready', info || {}),
  getPathForFile: (file) => {
    try { return webUtils.getPathForFile(file) || ''; } catch { return ''; }
  },
  platform: process.platform,
});
