/* Riftline renderer - actions, event wiring, scanning and smoke-test hooks. */
(function () {
  'use strict';

  const GV = window.GV;
  const API = window.eyadvault;
  const { $, $$, svg, esc, delay, setState, toast, allGames, filteredGames, prettifyName, baseName, gameNote } = GV;
  const ui = GV.ui;

  /* ================================================================== */
  /*  Rendering                                                          */
  /* ================================================================== */

  function renderAll() {
    if (!GV.state) return;
    const editor = document.activeElement;
    const note = editor?.dataset.noteKey && { id: editor.id, key: editor.dataset.noteKey,
      start: editor.selectionStart, end: editor.selectionEnd, top: editor.scrollTop };
    const shelfFocused = editor?.classList.contains('shelf-card');
    GV.renderSidebar();
    GV.renderTopbarState();
    GV.renderContent();
    if (ui.modal === 'detail') {
      if (!GV.currentDetailGame()) GV.closeModal();
      else GV.renderModal();
    } else if (ui.modal === 'settings') {
      GV.updateSettingsModal();
    } else if (ui.modal === 'epic-free') {
      GV.renderModal();
    } else if (ui.modal === 'installs') {
      GV.renderModal();
    }
    if (note) {
      const replacement = document.getElementById(note.id);
      if (replacement && replacement.dataset.noteKey === note.key) {
        replacement.focus({ preventScroll: true });
        replacement.setSelectionRange(note.start, note.end);
        replacement.scrollTop = note.top;
      }
    } else if (shelfFocused && !ui.modal) {
      $('.shelf-card.active')?.focus({ preventScroll: true });
    }
  }
  GV.renderAll = renderAll;

  /* ================================================================== */
  /*  Small action helpers                                               */
  /* ================================================================== */

  function scrollTop() {
    const c = $('#content');
    if (c) c.scrollTop = 0;
  }

  function clearSearch() {
    ui.search = '';
    const input = $('#search');
    if (input) { input.value = ''; input.focus(); }
    GV.renderTopbarState();
    GV.renderContent();
  }

  async function launchOrInstall(game) {
    if (!game) return;
    const installing = GV.installForGame ? GV.installForGame(game) : null;
    if (installing) {
      if (GV.openInstalls) GV.openInstalls();
      return;
    }
    if (GV.launchBusy.has(game.id)) return;
    GV.launchBusy.add(game.id);
    try {
      if (!game.installed && game.canInstall) {
        const res = await API.install(game.id);
        if (res && res.ok) {
          toast('info', res.message || `Starting the installation of ${game.title}... Progress will show in Riftline.`, { ttl: 5200 });
          if (res.installing && GV.openInstalls) GV.openInstalls();
        } else {
          toast('err', (res && res.error) || 'Could not start the installation.');
        }
        return;
      }
      const res = await API.launch(game.id);
      if (res && res.ok) {
        if (res.installing) {
          toast('info', res.message || `${game.title} is already installing.`, { ttl: 4200 });
          if (GV.openInstalls) GV.openInstalls();
        } else {
          toast('ok', res.message || `Launching ${game.title}...`);
        }
      } else {
        toast('err', (res && res.error) || `Could not launch ${game.title}.`);
      }
    } catch (err) {
      toast('err', 'Could not launch the game: ' + ((err && err.message) || err));
    } finally {
      GV.launchBusy.delete(game.id);
    }
  }

  async function uninstallGame(id) {
    if (!id || GV.launchBusy.has(id)) return;
    GV.launchBusy.add(id);
    try {
      const res = await API.uninstall(id);
      if (res && res.ok) toast('info', res.message || 'Starting the uninstall...', { ttl: 5200 });
      else toast('err', (res && res.error) || 'Could not start the uninstall.');
    } catch (err) {
      toast('err', 'Could not start the uninstall: ' + ((err && err.message) || err));
    } finally {
      GV.launchBusy.delete(id);
    }
  }

  async function toggleFav(id) {
    try {
      const g = GV.mergedGameForId(id);
      const ids = g && g.variants ? g.variants.map((v) => v.id) : [id];
      const res = ids.length > 1
        ? await API.setGroupFavorite(ids, !(g && g.favorite))
        : await API.toggleFavorite(id);
      if (res && res.state) setState(res.state);
      const isFav = Boolean(res && (res.favorite !== undefined ? res.favorite : res.value));
      if (res && res.ok) toast(isFav ? 'ok' : 'info', isFav ? 'Added to favorites.' : 'Removed from favorites.', { ttl: 2200 });
    } catch (err) {
      toast('err', 'Could not update favorites.');
    }
  }

  async function changeVersion(id) {
    const group = GV.mergedGameForId(id);
    if (!group) return;
    if (group.id === id) return;
    try {
      const res = await API.setPreferredVersion(group.groupKey, id);
      if (!res || !res.ok) {
        toast('err', (res && res.error) || 'Could not switch version.');
        return;
      }
      if (res.state) setState(res.state);
      GV.openDetail(id);
      const picked = allGames().find((g) => g.id === id);
      const label = picked ? GV.lcInfo(picked.launcher).name : '';
      toast('ok', label ? `Now using the ${label} version.` : 'Version updated.', { ttl: 2400 });
    } catch (err) {
      toast('err', 'Could not switch version.');
    }
  }

  async function openFolder(id) {
    try {
      const res = await API.openFolder(id);
      if (!res || !res.ok) toast('err', (res && res.error) || 'Could not open the game folder.');
    } catch (err) {
      toast('err', 'Could not open the game folder.');
    }
  }

  async function dismissInstall(key) {
    if (!key) return;
    try {
      const res = await API.installDismiss(key);
      if (res && res.state) setState(res.state);
      if (res && res.ok) toast('info', 'Removed from your install list. The launcher was not changed.', { ttl: 3400 });
      else toast('err', (res && res.error) || 'Could not dismiss that installation.');
    } catch (err) {
      toast('err', 'Could not dismiss that installation.');
    }
  }

  async function openInstallLauncher(key) {
    if (!key) return;
    try {
      const res = await API.openInstallLauncher(key);
      if (res && res.ok) {
        if (res.message) toast('info', res.message, { ttl: 2600 });
      } else {
        toast('err', (res && res.error) || 'Could not open the launcher.');
      }
    } catch (err) {
      toast('err', 'Could not open the launcher.');
    }
  }

  async function hideGame(id) {
    try {
      const g = GV.mergedGameForId(id);
      const ids = g && g.variants ? g.variants.map((v) => v.id) : [id];
      const res = ids.length > 1 ? await API.setGroupHidden(ids, true) : await API.toggleHidden(id);
      if (res && res.state) setState(res.state);
      GV.closeModal();
      toast('info', 'Hidden from your library. You can restore it any time in Settings.');
    } catch (err) {
      toast('err', 'Could not hide that game.');
    }
  }

  async function unhideGame(id) {
    try {
      const g = GV.mergedGameForId(id);
      const ids = g && g.variants ? g.variants.map((v) => v.id) : [id];
      const res = ids.length > 1 ? await API.setGroupHidden(ids, false) : await API.toggleHidden(id);
      if (res && res.state) setState(res.state);
      toast('ok', 'Game restored to your library.');
    } catch (err) {
      toast('err', 'Could not restore that game.');
    }
  }

  async function saveRename(id) {
    const title = String(ui.renameValue || '').trim();
    if (!title) {
      toast('err', 'Enter a name for the game.');
      const input = $('#rename-input');
      if (input) input.focus();
      return;
    }
    try {
      const res = await API.renameCustom(id, title);
      if (!res || !res.ok) { toast('err', (res && res.error) || 'Could not rename the game.'); return; }
      ui.renaming = false;
      ui.renameValue = '';
      if (res.state) setState(res.state);
      toast('ok', 'Game renamed.');
    } catch (err) {
      toast('err', 'Could not rename the game.');
    }
  }

  async function removeCustom(id) {
    try {
      const res = await API.removeCustom(id);
      if (res && res.state) setState(res.state);
      GV.closeModal();
      toast('ok', 'Removed from Riftline. Your game files were not touched.');
    } catch (err) {
      toast('err', 'Could not remove that game.');
    }
  }

  function openLink(url) {
    if (!url) return;
    API.openExternal(url).catch(() => {});
  }

  async function setRating(key, rating) {
    if (!key) return;
    const g = allGames().find((x) => x.groupKey === key);
    const value = g && Number(g.rating) === Number(rating) ? 0 : Number(rating) || 0;
    try {
      const res = await API.setGroupMeta(key, { rating: value });
      if (!res || !res.ok) { toast('err', (res && res.error) || 'Could not save your rating.'); return; }
      if (res.state) setState(res.state);
      toast('ok', value > 0 ? `Rated ${value} out of 5.` : 'Rating cleared.', { ttl: 2000 });
    } catch (err) {
      toast('err', 'Could not save your rating.');
    }
  }

  async function saveNote(key) {
    if (!key) return;
    let value = Object.prototype.hasOwnProperty.call(ui.noteDrafts, key) ? ui.noteDrafts[key] : null;
    if (value === null) {
      const el = $$('[data-note-key]').find((x) => x.dataset.noteKey === key);
      if (el) value = el.value;
      else {
        const g = allGames().find((x) => x.groupKey === key);
        value = g ? gameNote(g) : '';
      }
    }
    try {
      const res = await API.setGroupMeta(key, { note: value });
      if (!res || !res.ok) { toast('err', (res && res.error) || 'Could not save your note.'); return; }
      const stored = res.state && res.state.settings && res.state.settings.notes ? (res.state.settings.notes[key] || '') : String(value || '');
      if (ui.noteDrafts[key] === value) delete ui.noteDrafts[key];
      if (res.state) setState(res.state);
      toast('ok', stored.trim() ? 'Note saved.' : 'Note cleared.', { ttl: 2200 });
    } catch (err) {
      toast('err', 'Could not save your note.');
    }
  }
  GV.setRating = setRating;
  GV.saveNote = saveNote;

  async function epicConnect() {
    try {
      const res = await API.connectEpicFree();
      if (res && res.state) setState(res.state);
      if (res && res.ok) toast('ok', 'Epic Games connected. Free games updated.');
      else toast('err', (res && res.error) || 'Could not connect Epic Games.');
    } catch (err) {
      toast('err', 'Could not connect Epic Games.');
    }
  }

  async function epicDisconnect() {
    try {
      const res = await API.disconnectEpicFree();
      if (res && res.state) setState(res.state);
      if (res && res.ok) toast('info', 'Epic Games disconnected.');
      else toast('err', (res && res.error) || 'Could not disconnect Epic Games.');
    } catch (err) {
      toast('err', 'Could not disconnect Epic Games.');
    }
  }

  async function epicCheck() {
    try {
      const res = await API.checkEpicFree();
      if (res && res.state) setState(res.state);
      if (res && res.ok) {
        const ef = (res.state && res.state.epicFree) || GV.state.epicFree || {};
        const entries = Array.isArray(ef.entries) ? ef.entries : [];
        const free = entries.filter((e) => e.availability && e.availability.state === 'claimable').length;
        toast('ok', free ? `Free games updated - ${free} ready to claim.` : 'Free games updated.', { ttl: 3200 });
      } else {
        toast('err', (res && res.error) || 'Could not check Epic free games.');
      }
    } catch (err) {
      toast('err', 'Could not check Epic free games.');
    }
  }

  async function epicClaimAll() {
    try {
      const res = await API.claimAllEpicFree();
      if (res && res.state) setState(res.state);
      if (res && res.ok) toast('ok', 'Checked Epic free games. Available games were claimed.', { ttl: 3600 });
      else toast('err', (res && res.error) || 'Could not claim Epic free games.');
    } catch (err) {
      toast('err', 'Could not claim Epic free games.');
    }
  }

  async function epicClaim(id) {
    try {
      const res = await API.claimEpicFree(id);
      if (res && res.state) setState(res.state);
      const o = res && res.outcome;
      if (!res || !res.ok) {
        toast('err', (res && res.error) || (o && o.detail) || 'Could not claim that game.');
        return;
      }
      if (!o || o.state === 'claimed') {
        toast('ok', o && o.orderId ? 'Claimed on Epic Games!' : 'Already in your Epic Games library.');
      } else if (o.state === 'unconfirmed') {
        toast('info', o.detail || 'Epic accepted the claim; checking your library soon.', { ttl: 5200 });
      } else if (o.state === 'not_free') {
        toast('info', o.detail || 'That game is not free right now.');
      } else if (o.state === 'rejected' || o.state === 'failed') {
        toast('err', o.detail || 'Epic could not claim that game.');
      } else {
        toast('info', o.detail || 'Claim requested.');
      }
    } catch (err) {
      toast('err', 'Could not claim that game.');
    }
  }

  async function epicToggleAuto() {
    const current = Boolean(GV.state && GV.state.epicFree && GV.state.epicFree.autoClaim);
    try {
      const res = await API.setEpicFreeAuto(!current);
      if (res && res.state) setState(res.state);
      toast('info', !current ? 'Riftline will claim Epic free games automatically.' : 'Automatic Epic free game claims are off.');
    } catch (err) {
      toast('err', 'Could not save that setting.');
    }
  }

  function handleFocusSelect(id) {
    const g = GV.mergedGameForId(id);
    if (!g) return;
    ui.focusKey = g.groupKey;
    GV.ensureDetails(g);
    scrollTop();
    GV.renderContent();
    $('.shelf-card.active')?.focus({ preventScroll: true });
  }

  function moveSelection(direction, page = false) {
    const games = filteredGames();
    const current = games.findIndex(g => g.groupKey === ui.focusKey);
    if (current < 0) return;
    const size = GV.pageSize();
    const idx = page ? (Math.floor(current / size) + direction) * size : current + direction;
    if (games[idx]) handleFocusSelect(games[idx].id);
  }

  function shiftShot(delta) {
    if (ui.modal !== 'shot' || !ui.shot || !ui.shot.urls) return;
    const next = Math.max(0, Math.min(ui.shot.urls.length - 1, ui.shot.index + delta));
    if (next === ui.shot.index) return;
    ui.shot.index = next;
    GV.renderModal();
  }

  /* ================================================================== */
  /*  Settings actions                                                   */
  /* ================================================================== */

  async function selectAccount(steamId) {
    if (!steamId) return;
    try {
      const res = await API.saveSettings({ steamId });
      if (res && res.state) setState(res.state);
      const hasKey = Boolean(res && res.state && res.state.library && res.state.library.steamSync && res.state.library.steamSync.hasApiKey);
      if (hasKey) toast('info', 'Switched Steam account. Syncing owned games...');
      else toast('ok', 'Steam account selected.');
    } catch (err) {
      toast('err', 'Could not switch Steam account.');
    }
  }

  async function saveApiKey() {
    const input = $('#api-key-input');
    if (!input) return;
    const key = input.value.trim();
    if (!key) { toast('err', 'Paste your Steam Web API key first.'); input.focus(); return; }
    if (!/^[0-9a-fA-F]{32}$/.test(key)) {
      toast('err', 'That does not look like a Steam Web API key - keys are 32 letters and numbers.');
      input.focus();
      return;
    }
    try {
      const res = await API.saveSettings({ steamApiKey: key });
      if (!res || !res.ok) { toast('err', res?.error || 'Could not save the key.'); return; }
      input.value = '';
      if (res && res.state) setState(res.state);
      toast('ok', 'Steam API key saved securely. Syncing your owned games...');
    } catch (err) {
      toast('err', 'Could not save the API key.');
    }
  }

  async function clearApiKey() {
    try {
      const res = await API.saveSettings({ clearSteamKey: true });
      if (res && res.state) setState(res.state);
      toast('info', 'Steam API key removed from this PC.');
    } catch (err) {
      toast('err', 'Could not remove the API key.');
    }
  }

  let syncingLocal = false;
  async function syncSteamNow() {
    if (syncingLocal) return;
    syncingLocal = true;
    try {
      const s = GV.state;
      if (s && s.library && s.library.steamSync) {
        s.library.steamSync.syncing = true;
        s.library.steamSync.lastSyncError = '';
        GV.updateSettingsModal();
      }
      const res = await API.syncSteam();
      if (res && res.state) setState(res.state);
      if (res && res.ok) toast('ok', `Synced ${res.count} Steam ${GV.plural(res.count, 'game')} from your Steam library.`);
      else toast('err', (res && res.error) || 'Steam sync failed.');
    } catch (err) {
      toast('err', 'Steam sync failed: ' + ((err && err.message) || err));
    } finally {
      syncingLocal = false;
    }
  }

  async function toggleSetting(key, value) {
    if (!key) return;
    try {
      const res = await API.saveSettings({ [key]: Boolean(value) });
      if (!res?.ok) { toast('err', res?.error || 'Could not save that setting.'); return; }
      if (res.state) setState(res.state);
      if (key === 'matchTitles') toast('info', value ? 'Steam title searches enabled for the next scan.' : 'Steam title searches turned off.');
      if (key === 'startWithWindows') toast('info', value ? 'Riftline will start with Windows.' : 'Riftline will not start with Windows.');
      if (key === 'scanOnStartup') toast('info', value ? 'Riftline will rescan your launchers on startup.' : 'Startup rescan turned off.');
    } catch (err) {
      toast('err', 'Could not save that setting.');
    }
  }

  /* ================================================================== */
  /*  Add-game actions                                                   */
  /* ================================================================== */

  async function pickExe() {
    if (ui.modal !== 'add' || !ui.add) return;
    try {
      const res = await API.pickExe();
      if (!res || !res.ok) {
        if (res && res.error) toast('err', res.error);
        return;
      }
      const a = ui.add;
      if (!a) return;
      a.path = res.path;
      a.error = '';
      if (!a.titleTouched || !a.title) a.title = res.suggestedTitle || prettifyName(res.path);
      GV.renderModal();
      const t = $('#add-title');
      if (t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); }
    } catch (err) {
      toast('err', 'Could not open the file picker.');
    }
  }

  function handleDroppedPath(p) {
    if (ui.modal !== 'add' || !ui.add || !p) return;
    const a = ui.add;
    if (!/\.(exe|lnk|bat|cmd|url)$/i.test(p)) {
      a.error = 'Pick a game\'s .exe or a shortcut (.lnk) to add.';
      GV.renderModal();
      return;
    }
    a.path = p;
    a.error = '';
    if (!a.titleTouched || !a.title) a.title = prettifyName(p);
    GV.renderModal();
    const t = $('#add-title');
    if (t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); }
  }

  async function submitAdd() {
    const a = ui.add;
    if (!a) return;
    if (!a.path) {
      a.error = 'Choose a game file first.';
      GV.renderModal();
      return;
    }
    const title = String(a.title || '').trim() || prettifyName(a.path);
    const btn = $('#add-submit');
    if (btn) btn.disabled = true;
    try {
      const res = await API.addCustom({ path: a.path, title, args: a.args || '' });
      if (!res || !res.ok) {
        a.error = (res && res.error) || 'Could not add that game.';
        GV.renderModal();
        return;
      }
      if (res.state) setState(res.state);
      GV.closeModal();
      toast('ok', `Added "${res.title || title}" to your library.`);
    } catch (err) {
      a.error = 'Could not add that game: ' + ((err && err.message) || err);
      GV.renderModal();
    }
  }

  /* ================================================================== */
  /*  Scanning                                                           */
  /* ================================================================== */

  async function doScan() {
    if (GV.scanning) return null;
    GV.scanning = true;
    GV.renderTopbarState();
    if (!GV.state || !GV.state.library) GV.renderContent();
    try {
      const res = await API.scan({});
      if (res && res.library !== undefined) setState(res);
      await delay(40);
      return res;
    } catch (err) {
      toast('err', 'Scan failed: ' + ((err && err.message) || err));
      return null;
    } finally {
      GV.scanning = false;
      GV.renderTopbarState();
      if (ui.modal === 'settings') GV.updateSettingsModal();
    }
  }

  async function rescan() {
    if (GV.scanning) return;
    const res = await doScan();
    if (res) {
      const merged = allGames().filter((g) => !g.hidden);
      toast('ok', `Library refreshed - ${merged.length} ${GV.plural(merged.length, 'game')} in your library.`);
    }
  }
  GV.rescan = rescan;

  /* ================================================================== */
  /*  Action dispatcher                                                  */
  /* ================================================================== */

  function showUpdate(status) {
    const previous = GV.state.appUpdate?.phase;
    GV.state.appUpdate = status;
    GV.updateButton();
    if (previous === status.phase) return;
    if (status.phase === 'ready') toast('ok', 'Riftline ' + status.version + ' will install when you close the app.', { ttl: 6500 });
    if (status.phase === 'portable') toast('info', 'Riftline ' + status.version + ' is available. Select Get latest ZIP to download it.');
  }

  async function handleUpdate() {
    const phase = GV.state.appUpdate?.phase;
    try {
      if (phase === 'ready' || phase === 'portable') {
        if (phase === 'ready' && Object.keys(ui.noteDrafts).some(key => GV.noteStatus(GV.mergedGameForKey(key), ui.noteDrafts[key]) === 'Unsaved changes')) {
          if (!window.confirm('You have unsaved journal changes. Restart and discard them?')) return;
        }
        await API.applyUpdate();
        return;
      }
      const result = await API.checkUpdates();
      showUpdate(result);
      if (result.phase === 'current') toast('ok', 'Riftline ' + GV.state.version + ' is up to date.');
      if (result.phase === 'development') toast('info', 'Updates are available in Windows builds.');
      if (result.phase === 'error') toast('err', 'Could not update Riftline. Check your connection and try again.');
    } catch {
      toast('err', 'Could not update Riftline. Try again later.');
    }
  }

  function handleAction(action, target) {
    const id = target.dataset.id || '';
    switch (action) {
      case 'storage': GV.openStorage(); break;
      case 'manage-collections': GV.openOrganizer(); break;
      case 'organize': GV.openOrganizer(id); break;
      case 'fold-collections': GV.toggleCollections(); break;
      case 'app-update': handleUpdate(); break;
      case 'page-prev': moveSelection(-1, true); break;
      case 'page-next': moveSelection(1, true); break;
      case 'open-grid': $('#view-grid').click(); break;
      case 'open-stats': GV.openStats(); break;
      case 'set-filter':
        ui.focusKey = '';
        ui.filter = target.dataset.filter || 'all';
        scrollTop();
        GV.renderSidebar();
        GV.renderContent();
        break;
      case 'clear-search': clearSearch(); break;
      case 'show-all':
        ui.filter = 'all';
        ui.search = '';
        { const inp = $('#search'); if (inp) inp.value = ''; }
        scrollTop();
        renderAll();
        break;
      case 'open-add': GV.openAdd(); break;
      case 'open-settings': GV.openSettings(); break;
      case 'open-installs': if (GV.openInstalls) GV.openInstalls(); break;
      case 'install-dismiss': dismissInstall(target.dataset.key || id); break;
      case 'install-open-launcher': openInstallLauncher(target.dataset.key || id); break;
      case 'open-epic-free': GV.openEpicFree(); break;
      case 'epic-connect': epicConnect(); break;
      case 'epic-disconnect': epicDisconnect(); break;
      case 'epic-check': epicCheck(); break;
      case 'epic-claim-all': epicClaimAll(); break;
      case 'epic-claim': epicClaim(id); break;
      case 'epic-toggle-auto': epicToggleAuto(); break;
      case 'close-modal': GV.closeModal(); break;
      case 'detail': GV.openDetail(id); break;
      case 'focus-select': handleFocusSelect(id); break;
      case 'fav': toggleFav(id); break;
      case 'set-version': changeVersion(id); break;
      case 'set-rating': setRating(target.dataset.key, Number(target.dataset.rating)); break;
      case 'save-note': saveNote(target.dataset.key); break;
      case 'open-shot': GV.openShot(id, Number(target.dataset.index) || 0); break;
      case 'shot-prev': shiftShot(-1); break;
      case 'shot-next': shiftShot(1); break;
      case 'palette-run': GV.runPaletteRow(target.dataset.run); break;
      case 'play':
      case 'install': {
        const g = allGames().find((x) => x.id === id);
        if (g) launchOrInstall(g);
        break;
      }
      case 'uninstall': uninstallGame(id); break;
      case 'open-folder': openFolder(id); break;
      case 'hide-game': hideGame(id); break;
      case 'unhide-game': unhideGame(id); break;
      case 'rename-start': {
        const g = allGames().find((x) => x.id === id);
        if (g) { ui.renaming = true; ui.renameValue = g.title; GV.renderModal(); }
        break;
      }
      case 'rename-cancel': ui.renaming = false; ui.renameValue = ''; GV.renderModal(); break;
      case 'rename-save': saveRename(id); break;
      case 'remove-custom': removeCustom(id); break;
      case 'select-account': selectAccount(id); break;
      case 'save-key': saveApiKey(); break;
      case 'clear-key': clearApiKey(); break;
      case 'sync-steam': syncSteamNow(); break;
      case 'toggle-setting': toggleSetting(target.dataset.key, target.getAttribute('aria-checked') !== 'true'); break;
      case 'open-link': openLink(target.dataset.url); break;
      case 'rescan': rescan(); break;
      case 'pick-exe': if (ui.modal === 'add') pickExe(); break;
      case 'add-submit': submitAdd(); break;
      default: break;
    }
  }

  function onActionClick(e) {
    const target = e.target && e.target.closest ? e.target.closest('[data-action]') : null;
    if (!target) return;
    const action = target.dataset.action;
    if (action === 'backdrop') {
      if (e.target === target) GV.closeModal();
      return;
    }
    if (target.disabled) return;
    handleAction(action, target);
  }

  /* ================================================================== */
  /*  Static wiring                                                      */
  /* ================================================================== */

  function bindStatic() {
    const iconMap = {
      'search-ico': 'search',
      'search-clear': 'x',
      'sort-chev': 'chevronDown',
      'palette-ico': 'command',
      'view-focus-ico': 'focus',
      'view-grid-ico': 'grid',
      'view-list-ico': 'list',
      'btn-scan': 'refresh',
      'btn-settings': 'settings',
    };
    Object.keys(iconMap).forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.innerHTML = svg(iconMap[id]);
    });
    const bootMark = document.getElementById('boot-mark');
    if (bootMark) bootMark.innerHTML = '<img src="assets/logo.png" alt="">';

    const search = $('#search');
    search.addEventListener('input', () => {
      ui.search = search.value;
      ui.focusKey = '';
      GV.renderTopbarState();
      GV.renderContent();
      scrollTop();
    });
    $('#search-clear').addEventListener('click', clearSearch);
    $('#btn-palette').addEventListener('click', () => GV.openPalette(''));
    const installsBtn = $('#btn-installs');
    if (installsBtn) installsBtn.addEventListener('click', () => { if (GV.openInstalls) GV.openInstalls(); });

    $('#sort').addEventListener('change', (e) => {
      ui.sort = e.target.value;
      ui.focusKey = '';
      GV.saveLayout();
      GV.renderContent();
    });
    for (const view of ['focus', 'grid', 'list']) {
      document.getElementById('view-' + view).addEventListener('click', () => {
        ui.view = view;
        GV.saveLayout();
        GV.renderTopbarState();
        GV.renderContent();
        scrollTop();
      });
    }
    let slots = GV.pageSize();
    window.addEventListener('resize', () => {
      if (slots === GV.pageSize()) return;
      slots = GV.pageSize();
      if (ui.view === 'focus' && !ui.modal) GV.scheduleRender();
    });
    $('#btn-scan').addEventListener('click', rescan);
    $('#btn-settings').addEventListener('click', () => GV.openSettings());

    $('#sidebar').addEventListener('click', onActionClick);
    $('#content').addEventListener('click', onActionClick);
    $('#modal-root').addEventListener('click', onActionClick);

    $('#content').addEventListener('input', (e) => {
      const t = e.target;
      if (t && t.dataset && t.dataset.noteKey) {
        ui.noteDrafts[t.dataset.noteKey] = t.value;
        const status = $('#focus-note-status');
        if (status && status.id === 'focus-note-status' && $('#focus-note') === t) {
          status.textContent = GV.noteStatus(GV.mergedGameForKey(t.dataset.noteKey), t.value);
        }
      }
    });

    $('#modal-root').addEventListener('input', (e) => {
      const t = e.target;
      if (!t) return;
      if (t.id === 'rename-input') ui.renameValue = t.value;
      else if (t.id === 'palette-input') {
        ui.palette.query = t.value;
        ui.palette.index = 0;
        GV.renderModal();
      } else if (t.dataset && t.dataset.noteKey) {
        ui.noteDrafts[t.dataset.noteKey] = t.value;
        const noteBox = t.closest('.detail-note-box');
        const status = noteBox && noteBox.querySelector('.note-status');
        if (status) status.textContent = GV.noteStatus(GV.mergedGameForKey(t.dataset.noteKey), t.value);
      }
    });

    // Drag & drop for the add-game modal.
    const modalRoot = $('#modal-root');
    modalRoot.addEventListener('dragover', (e) => {
      if (ui.modal !== 'add') return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      const dz = $('#dropzone');
      if (dz) dz.classList.add('dragover');
    });
    modalRoot.addEventListener('dragleave', (e) => {
      if (ui.modal !== 'add') return;
      const dz = $('#dropzone');
      if (dz && (!e.relatedTarget || !dz.contains(e.relatedTarget))) dz.classList.remove('dragover');
    });
    modalRoot.addEventListener('drop', (e) => {
      if (ui.modal !== 'add') return;
      e.preventDefault();
      const dz = $('#dropzone');
      if (dz) dz.classList.remove('dragover');
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (!file) return;
      let p = '';
      try { p = API.getPathForFile(file); } catch { p = ''; }
      if (!p) { toast('err', 'Could not read that file. Click the box to browse instead.'); return; }
      handleDroppedPath(p);
    });
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => e.preventDefault());

    window.addEventListener('keydown', (e) => {
      if (document.querySelector('#library-tools[open]')) return;
      const t = e.target;
      const tag = (t && t.tagName ? t.tagName : '').toLowerCase();
      const typing = tag === 'input' || tag === 'textarea' || tag === 'select';

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && t?.dataset?.noteKey) {
        e.preventDefault();
        saveNote(t.dataset.noteKey);
        return;
      }
      if (!ui.modal && ui.view === 'focus' && !typing && !e.altKey && !e.metaKey && !e.ctrlKey
          && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault();
        moveSelection(e.key === 'ArrowLeft' ? -1 : 1);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (ui.modal === 'palette') GV.closeModal();
        else GV.openPalette('');
        return;
      }
      if (ui.modal === 'palette' && t && t.id === 'palette-input') {
        if (e.key === 'ArrowDown') { e.preventDefault(); GV.movePalette(1); return; }
        if (e.key === 'ArrowUp') { e.preventDefault(); GV.movePalette(-1); return; }
        if (e.key === 'Enter') {
          e.preventDefault();
          const active = document.querySelector('.palette-row.active') || document.querySelector('.palette-row');
          if (active) GV.runPaletteRow(active.dataset.run || '');
          return;
        }
      }
      if (ui.modal === 'shot') {
        if (e.key === 'ArrowLeft') { e.preventDefault(); shiftShot(-1); return; }
        if (e.key === 'ArrowRight') { e.preventDefault(); shiftShot(1); return; }
      }
      if (e.key === 'Enter' && t && t.id === 'rename-input') {
        e.preventDefault();
        saveRename(ui.detailId);
        return;
      }
      if (e.key === 'Enter' && t && (t.id === 'add-title' || t.id === 'add-args')) {
        e.preventDefault();
        const btn = $('#add-submit');
        if (btn && !btn.disabled) submitAdd();
        return;
      }
      if (e.key === 'Escape') {
        if (ui.modal) {
          if (ui.renaming) { ui.renaming = false; ui.renameValue = ''; GV.renderModal(); return; }
          e.preventDefault();
          GV.closeModal();
          return;
        }
        if (ui.search) { clearSearch(); return; }
        return;
      }
      if ((e.key === '/' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f')) && !typing && !ui.modal) {
        e.preventDefault();
        const inp = $('#search');
        if (inp) { inp.focus(); inp.select(); }
        return;
      }
      if (e.key === 'F5' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'r')) {
        e.preventDefault();
        if (!ui.modal) rescan();
        return;
      }
      if (e.key === 'Enter' || e.key === ' ') {
        if (t && t.matches && t.matches('.poster-card, .list-row, .recent-card, .dropzone')) {
          e.preventDefault();
          t.click();
        }
      }
    });
  }

  /* ================================================================== */
  /*  Smoke-test mode                                                    */
  /* ================================================================== */

  function smokeGame() {
    const all = allGames();
    return all.find((g) => g.launcher === 'steam' && g.installed) || all.find((g) => g.installed) || all[0] || null;
  }

  function imagesSettled() {
    const roots = [$('#content'), $('#modal-root')].filter(Boolean);
    let settled = true;
    roots.forEach((r) => {
      $$('img[data-img][data-hydrated]', r).forEach((img) => {
        if (!(img.classList.contains('is-loaded') || img.classList.contains('is-failed') || img.hidden)) settled = false;
      });
      $$('.shot-card img, .shot-stage img', r).forEach((img) => {
        if (!img.complete) settled = false;
      });
    });
    return settled;
  }

  async function settleImages(maxMs) {
    const start = Date.now();
    while (Date.now() - start < maxMs) {
      if (imagesSettled()) return true;
      await delay(120);
    }
    return false;
  }

  async function waitUntil(fn, maxMs) {
    const start = Date.now();
    while (Date.now() - start < maxMs) {
      if (fn()) return true;
      await delay(80);
    }
    return false;
  }

  async function waitDetailsFor(id, maxMs) {
    await waitUntil(() => !ui.detailLoading[id] || Boolean(ui.details[id]), maxMs || 5000);
    await delay(120);
  }

  async function simulateInstallTick() {
    const items = GV.installItems ? GV.installItems() : [];
    const it = items.find((x) => x && x.progress != null && x.status === 'downloading');
    if (!it) return;
    const nextProgress = Math.min(0.92, Number(it.progress) + 0.04);
    const nextInstalls = {
      ...(GV.state.installs || {}),
      items: items.map((x) => (x.key === it.key
        ? { ...x, progress: nextProgress, doneBytes: Math.round((Number(x.totalBytes) || 0) * nextProgress), etaSeconds: 412, updatedAt: Date.now() }
        : x)),
    };
    setState({ installsOnly: true, installs: nextInstalls });
    await delay(220);
  }

  async function runSmoke(action) {
    await delay(200);
    if (action === 'detail') {
      const g = smokeGame();
      if (g) {
        GV.openDetail(g.id);
        await waitDetailsFor(g.id, 4500);
      }
    } else if (action === 'settings') {
      GV.openSettings();
    } else if (action === 'add') {
      GV.openAdd();
    } else if (action === 'grid') {
      ui.view = 'grid';
      renderAll();
    } else if (action === 'list') {
      ui.view = 'list';
      renderAll();
    } else if (action === 'focus') {
      ui.view = 'focus';
      renderAll();
    } else if (action === 'scrolldown') {
      const c = $('#content');
      if (c) c.scrollTop = 560;
    } else if (action === 'empty') {
      ui.search = 'zzzz-no-match';
      const inp = $('#search');
      if (inp) inp.value = ui.search;
      renderAll();
    } else if (action === 'typo') {
      ui.search = 'deadlok';
      const inp = $('#search');
      if (inp) inp.value = ui.search;
      ui.view = 'grid';
      renderAll();
    } else if (action === 'favorites') {
      ui.filter = 'favorites';
      renderAll();
    } else if (action === 'recent') {
      ui.filter = 'recent';
      renderAll();
    } else if (action === 'installed') {
      ui.filter = 'installed';
      renderAll();
    } else if (action === 'uninstalled') {
      ui.filter = 'uninstalled';
      renderAll();
    } else if (action === 'uninstalled-detail') {
      const g = allGames().find((x) => x.launcher === 'steam' && !x.installed && x.canInstall);
      if (g) { GV.openDetail(g.id); await waitDetailsFor(g.id, 4500); }
    } else if (action === 'epic') {
      ui.filter = 'launcher:epic';
      ui.view = 'grid';
      renderAll();
    } else if (action === 'epic-detail') {
      const g = allGames().find((x) => x.launcher === 'epic' && !x.installed && x.canInstall)
        || allGames().find((x) => x.launcher === 'epic');
      if (g) { GV.openDetail(g.id); await waitDetailsFor(g.id, 4500); }
    } else if (action === 'palette') {
      GV.openPalette('contr');
    } else if (action === 'palette-empty') {
      GV.openPalette('');
    } else if (action === 'stats') {
      GV.openStats();
    } else if (action === 'epic-free') {
      GV.openEpicFree();
      await delay(250);
    } else if (action === 'installs') {
      if (GV.openInstalls) GV.openInstalls();
      await delay(300);
      await simulateInstallTick();
    } else if (action === 'installing') {
      ui.view = 'focus';
      ui.filter = 'all';
      const items = GV.installItems ? GV.installItems() : [];
      const first = items[0];
      if (first) {
        const target = GV.mergedGameForId(first.gameId) || GV.mergedGameForId(first.key);
        if (target) {
          ui.focusKey = target.groupKey;
          GV.ensureDetails(target);
        }
      }
      renderAll();
      await delay(200);
      await simulateInstallTick();
    } else if (action === 'install-detail') {
      const items = GV.installItems ? GV.installItems() : [];
      const first = items[0];
      const target = first ? (GV.mergedGameForId(first.gameId) || GV.mergedGameForId(first.key)) : null;
      if (target) {
        GV.openDetail(target.id);
        await waitDetailsFor(target.id, 4500);
        await simulateInstallTick();
      }
    } else if (action === 'epic-free-settings') {
      GV.openSettings();
      await delay(250);
    } else if (action === 'shot') {
      const g = allGames().find((x) => x.steamAppId && x.installed) || allGames().find((x) => x.steamAppId);
      if (g) {
        GV.ensureDetails(g);
        await waitDetailsFor(g.id, 5000);
        if (ui.details[g.id] && ui.details[g.id].screenshots && ui.details[g.id].screenshots.length) {
          GV.openShot(g.id, 0);
        }
      }
    } else if (action === 'personal') {
      const g = smokeGame();
      if (g) {
        await API.setGroupMeta(g.groupKey, { rating: 4, note: 'Finish the co-op campaign this weekend.' });
        const res = await API.getState();
        if (res && res.library) setState(res);
        await delay(180);
        ui.view = 'focus';
        ui.focusKey = g.groupKey;
        renderAll();
      }
    } else if (action === 'versions' || action === 'versions-switch') {
      const g = allGames().find((x) => x.versionCount > 1);
      if (g) {
        GV.openDetail(g.id);
        await waitDetailsFor(g.id, 4500);
        await delay(150);
        if (action === 'versions-switch') {
          const alt = g.variants.find((v) => v.id !== g.id);
          if (alt) {
            await changeVersion(alt.id);
            await waitDetailsFor(alt.id, 4500);
            await delay(250);
          }
        }
      }
    }
    await delay(150);
    const settled = await settleImages(5500);
    await delay(500);
    if (API && API.smokeReady) {
      const raws = GV.rawAllGames();
      const merged = allGames();
      const detailGame = ui.detailId ? GV.mergedGameForId(ui.detailId) : null;
      const focusGame = merged.find((g) => g.groupKey === ui.focusKey) || null;
      API.smokeReady({
        errors: GV.errors.slice(),
        info: {
          action,
          games: raws.length,
          uninstalled: raws.filter((g) => !g.installed).length,
          epic: raws.filter((g) => g.launcher === 'epic').length,
          epicUninstalled: raws.filter((g) => g.launcher === 'epic' && !g.installed).length,
          shown: filteredGames().length,
          mergedGames: merged.length,
          multiVersion: merged.filter((g) => g.versionCount > 1).length,
          modal: ui.modal,
          filter: ui.filter,
          view: ui.view,
          detailId: ui.detailId || '',
          focusKey: ui.focusKey || '',
          focusTitle: focusGame ? focusGame.title : '',
          detailTitle: detailGame ? detailGame.title : '',
          rating: detailGame ? detailGame.rating : (focusGame ? focusGame.rating : 0),
          noteLength: detailGame ? String(detailGame.note || '').length : (focusGame ? String(focusGame.note || '').length : 0),
          screenshots: document.querySelectorAll('.shot-card:not(.shot-more)').length,
          installs: (GV.state && GV.state.installs && Array.isArray(GV.state.installs.items)) ? GV.state.installs.items.length : 0,
          installCards: document.querySelectorAll('.install-card').length,
          installStrip: Boolean(document.querySelector('.install-strip')),
          installPill: Boolean(document.getElementById('btn-installs') && !document.getElementById('btn-installs').hidden),
          freeGames: (GV.state && GV.state.epicFree && Array.isArray(GV.state.epicFree.entries)) ? GV.state.epicFree.entries.length : 0,
          gridGroups: document.querySelectorAll('.poster-group').length,
          paletteRows: document.querySelectorAll('.palette-row').length,
          skeletons: document.querySelectorAll('.desc-skeleton').length,
          descStart: ((document.querySelector('#detail-desc') || {}).textContent || '').slice(0, 24),
          heroArt: Boolean($('.feature-art img.is-loaded')),
          imagesSettled: settled,
          detailsLoaded: Object.keys(ui.details).length,
        },
      });
    }
  }

  /* ================================================================== */
  /*  Boot                                                               */
  /* ================================================================== */

  async function init() {
    try {
      const layout = JSON.parse(localStorage.getItem('riftline.layout') || '{}');
      if (!location.search.includes('smoke')) {
        if (['focus', 'grid', 'list'].includes(layout.view)) ui.view = layout.view;
        if (Array.from($('#sort').options).some(o => o.value === layout.sort)) ui.sort = layout.sort;
      }
    } catch { /* Defaults work without persistent browser storage. */ }
    bindStatic();
    let s;
    try {
      s = await API.getState();
    } catch (err) {
      GV.errors.push('getState failed: ' + ((err && err.message) || err));
      const txt = $('.boot-text');
      if (txt) txt.textContent = 'Could not start Riftline. Close and reopen the app.';
      return;
    }
    GV.state = s;
    API.onUpdate?.(showUpdate);
    document.body.classList.add('ready');
    const boot = $('#boot');
    if (boot) boot.classList.add('hide');
    renderAll();

    API.onPresence?.(status => {
      if (GV.state) GV.state.discordStatus = status;
      const line = document.getElementById('presence-status');
      if (line) line.textContent = GV.presenceText();
    });
    API.onState((next) => {
      if (!next) return;
      if (next.installsOnly) setState(next);
      else if (next.library !== undefined) setState(next);
    });

    const needScan = !s.library || !s.settings || s.settings.scanOnStartup !== false;
    if (needScan) await doScan();
    await delay(80);

    const smoke = new URLSearchParams(location.search).get('smoke');
    if (smoke) await runSmoke(smoke);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
