'use strict';

// Only use the configured GitHub release feed. The renderer never
// supplies an update URL, executable path, version or command.
function createUpdates(updater, installed, notify) {
  let state = { phase: 'idle' };
  let pending;
  const change = (phase, fields = {}) => {
    state = { phase, ...fields };
    notify(state);
  };
  const failed = () => change('error');

  updater.allowPrerelease = false;
  updater.allowDowngrade = false;
  updater.disableWebInstaller = true;
  updater.autoInstallOnAppQuit = installed;
  // Inspect the release metadata first. A ZIP must never run the installer.
  updater.autoDownload = false;
  updater.on('error', failed);
  updater.on('download-progress', ({ percent }) => {
    const progress = Math.min(100, Math.max(0, Math.floor(percent || 0)));
    if (state.phase === 'downloading' && state.progress !== progress) {
      change('downloading', { version: state.version, progress });
    }
  });
  updater.on('update-downloaded', info => {
    if (installed) change('ready', { version: info.version });
  });

  async function run() {
    change('checking');
    const result = await updater.checkForUpdates();
    if (!result) return failed();
    if (!result.isUpdateAvailable) return change('current');
    const { version, files } = result.updateInfo;
    if (!installed) return change('portable', { version });
    // electron-updater verifies the release SHA-512 before reporting ready.
    if (files?.length !== 1 || files[0].url !== 'Riftline-Setup.exe' || !files[0].sha512) {
      return failed();
    }
    change('downloading', { version, progress: 0 });
    await updater.downloadUpdate();
  }

  function check() {
    if (pending) return pending;
    if (state.phase === 'ready' || state.phase === 'installing') return Promise.resolve(state);
    pending = run().catch(failed).then(() => state).finally(() => { pending = null; });
    return pending;
  }

  function restart() {
    if (state.phase !== 'ready' || !installed) return;
    change('installing', { version: state.version });
    try { updater.quitAndInstall(true, true); } catch { failed(); }
  }

  return { check, restart, status: () => state };
}

module.exports = { createUpdates };
