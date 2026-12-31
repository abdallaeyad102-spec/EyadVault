/* EyadVault renderer — detail, settings and add-game modals. */
(function () {
  'use strict';

  const GV = window.GV;
  const {
    $, svg, esc, enc, fmtBytes, fmtPlaytime, timeAgo, initials, plural, lcInfo, allGames,
    fallbackPosterHTML, hydrateImages, bindAvatars, imgSrc, delay,
  } = GV;
  const API = window.eyadvault;

  /* ================================================================== */
  /*  Modal shell                                                        */
  /* ================================================================== */

  function renderModal() {
    const root = $('#modal-root');
    if (!root) return;
    const ui = GV.ui;
    if (!ui.modal) {
      root.innerHTML = '';
      return;
    }
    if (ui.modal === 'detail') renderDetailModal();
    else if (ui.modal === 'settings') renderSettingsModal();
    else if (ui.modal === 'add') renderAddModal();
    else root.innerHTML = '';

    if (root.firstElementChild) {
      hydrateImages(root);
      bindAvatars(root);
      const modal = $('.modal', root);
      if (modal) {
        try { modal.focus({ preventScroll: true }); } catch { /* ignore */ }
      }
      const renameInput = $('#rename-input', root);
      if (renameInput) {
        renameInput.focus();
        renameInput.select();
      }
    }
  }

  function closeModal() {
    const ui = GV.ui;
    ui.modal = null;
    ui.detailId = null;
    ui.renaming = false;
    ui.renameValue = '';
    ui.add = null;
    const root = $('#modal-root');
    if (root) root.innerHTML = '';
  }

  function openDetail(id) {
    const game = allGames().find((g) => g.id === id);
    if (!game) {
      GV.toast('err', 'That game is no longer in your library.');
      return;
    }
    const ui = GV.ui;
    ui.modal = 'detail';
    ui.detailId = id;
    ui.renaming = false;
    ui.renameValue = '';
    renderModal();
    fetchDetails(game);
    // Wait a tick for the modal to animate in, then focus it.
    requestAnimationFrame(() => { const m = $('.modal'); if (m) { try { m.focus({ preventScroll: true }); } catch { /* ignore */ } } });
  }

  function fetchDetails(game) {
    const ui = GV.ui;
    if (!game || !game.steamAppId) return;
    if (ui.details[game.id] || ui.detailLoading[game.id]) return;
    ui.detailLoading[game.id] = true;
    API.getDetails(game.id).then((d) => {
      ui.details[game.id] = d || { description: '' };
    }).catch((err) => {
      ui.details[game.id] = { description: '', error: String((err && err.message) || err) };
    }).finally(() => {
      ui.detailLoading[game.id] = false;
      if (ui.modal === 'detail' && ui.detailId === game.id) updateDetailDynamic();
      else if (ui.modal === 'detail' && ui.detailId !== game.id) {
        // A second detail modal was opened while this one was loading; refresh if needed.
        scheduleDetailRefresh(game.id);
      }
    });
  }

  function scheduleDetailRefresh() {
    // When the user quickly switches between games, make sure their details load too.
    const g = GV.currentDetailGame();
    if (g && GV.ui.modal === 'detail') fetchDetails(g);
  }

  function openSettings() {
    GV.ui.modal = 'settings';
    GV.ui.detailId = null;
    renderModal();
  }

  function openAdd() {
    GV.ui.modal = 'add';
    GV.ui.add = { path: '', title: '', args: '', error: '', titleTouched: false };
    renderModal();
  }

  /* ================================================================== */
  /*  Detail modal                                                       */
  /* ================================================================== */

  function defaultDescription(g, d) {
    if (d && d.error) return 'We couldn’t load the store description for this game right now, but you can still launch it from here.';
    if (g.custom) return 'A custom game you added to EyadVault. It launches directly — no launcher needed.';
    if (g.launcher === 'steam' || g.steamAppId) return 'No description is available for this game yet. Use “Store page” to open it on Steam.';
    return `${g.title} is part of your ${lcInfo(g.launcher).name} library. EyadVault launches it through ${lcInfo(g.launcher).name}, so you can skip digging through the launcher.`;
  }

  function detailFactsHTML(d) {
    if (!d || d.error) return '';
    const parts = [];
    if (Array.isArray(d.developers) && d.developers.length) parts.push(esc(d.developers.slice(0, 2).join(', ')));
    if (d.releaseDate) parts.push(esc(d.releaseDate));
    if (Array.isArray(d.genres) && d.genres.length) parts.push(esc(d.genres.slice(0, 3).join(', ')));
    return parts.join('<span class="sep">•</span>');
  }

  function detailDescHTML(g) {
    const ui = GV.ui;
    if (ui.detailLoading[g.id]) {
      return '<div class="desc-skeleton"><div class="skel skel-line" style="width:96%"></div><div class="skel skel-line"></div><div class="skel skel-line"></div></div>';
    }
    const d = ui.details[g.id];
    const text = d && d.description ? d.description : defaultDescription(g, d);
    return esc(text);
  }

  function updateDetailDynamic() {
    const ui = GV.ui;
    if (ui.modal !== 'detail') return;
    const g = GV.currentDetailGame();
    if (!g) return;
    const d = ui.details[g.id];
    const descEl = $('#detail-desc');
    const factsEl = $('#detail-facts');
    if (descEl) descEl.innerHTML = detailDescHTML(g);
    if (factsEl) factsEl.innerHTML = detailFactsHTML(d);
  }

  function renderDetailModal() {
    const ui = GV.ui;
    const g = GV.currentDetailGame();
    const root = $('#modal-root');
    if (!g) { closeModal(); return; }
    const lc = lcInfo(g.launcher);
    const d = ui.details[g.id];
    const facts = detailFactsHTML(d);
    const cover = fallbackPosterHTML(g, lc);
    const path = g.installDir || g.exe || g.customPath || '';

    const badges = [
      `<span class="pill" style="--lc:${lc.color}"><span class="dot"></span>${esc(g.source && g.source !== lc.name ? `${lc.name} · ${g.source}` : lc.name)}</span>`,
    ];
    if (g.installed) badges.push('<span class="pill good">Installed</span>');
    else badges.push(`<span class="pill warn">${g.custom ? 'File missing' : 'Not installed'}</span>`);
    if (g.favorite) badges.push('<span class="pill hot">Favorite</span>');

    const playIcon = g.installed ? 'play' : (g.canInstall ? 'download' : 'play');
    const playLabel = g.installed ? 'Play now' : (g.canInstall ? 'Install on Steam' : 'Play now');

    const actions = [
      `<button class="btn btn-primary" type="button" data-action="play" data-id="${esc(g.id)}">${svg(playIcon, playIcon === 'play' ? 'ico-play' : '')}${playLabel}</button>`,
      `<button class="btn btn-glass${g.favorite ? ' on' : ''}" type="button" data-action="fav" data-id="${esc(g.id)}" aria-pressed="${g.favorite ? 'true' : 'false'}">${svg(g.favorite ? 'heartFill' : 'heart')}${g.favorite ? 'Favorited' : 'Favorite'}</button>`,
    ];
    if (g.installed || g.custom) {
      actions.push(`<button class="btn btn-ghost" type="button" data-action="open-folder" data-id="${esc(g.id)}">${svg('folder')}Open folder</button>`);
    }
    if (g.installed && !g.custom && !(g.launch && g.launch.type === 'appsfolder')) {
      const unTitle = g.launcher === 'steam' ? 'Uninstall through Steam' : 'Uninstall this game';
      actions.push(`<button class="btn btn-ghost btn-uninstall" type="button" data-action="uninstall" data-id="${esc(g.id)}" title="${unTitle}">${svg('trash')}Uninstall</button>`);
    }
    if (g.steamAppId) {
      actions.push(`<button class="btn btn-ghost" type="button" data-action="open-link" data-url="https://store.steampowered.com/app/${enc(g.steamAppId)}/">${svg('external')}Store page</button>`);
    }
    actions.push('<span class="spacer"></span>');
    if (g.custom) {
      if (!ui.renaming) actions.push(`<button class="btn btn-ghost" type="button" data-action="rename-start" data-id="${esc(g.id)}">${svg('edit')}Rename</button>`);
      actions.push(`<button class="btn btn-danger" type="button" data-action="remove-custom" data-id="${esc(g.id)}">${svg('trash')}Remove</button>`);
    } else {
      actions.push(`<button class="btn btn-ghost" type="button" data-action="hide-game" data-id="${esc(g.id)}" title="Hide this game from your library">${svg('eyeOff')}Hide</button>`);
    }

    let titleHTML;
    if (ui.renaming) {
      const val = ui.renameValue || g.title;
      titleHTML = `<div class="rename-row"><input class="input" id="rename-input" type="text" maxlength="80" value="${esc(val)}" autocomplete="off" spellcheck="false" aria-label="Game name">`
        + `<button class="btn btn-primary btn-sm" type="button" data-action="rename-save" data-id="${esc(g.id)}">${svg('check')}Save</button>`
        + `<button class="btn btn-ghost btn-sm" type="button" data-action="rename-cancel">Cancel</button></div>`;
    } else {
      titleHTML = `<h2 class="detail-title">${esc(g.title)}</h2>`;
    }

    const stats = [
      ['Playtime', g.playtimeMinutes ? fmtPlaytime(g.playtimeMinutes) : '—'],
      ['Last played', g.lastPlayed ? timeAgo(g.lastPlayed) : 'Never'],
      ['Size on disk', fmtBytes(g.sizeBytes) || '—'],
      ['Source', g.source || lc.name],
    ].map(([k, v]) => `<div class="stat"><div class="stat-k">${esc(k)}</div><div class="stat-v" title="${esc(v)}">${esc(v)}</div></div>`).join('');

    root.innerHTML = '<div class="overlay" data-action="backdrop">'
      + '<div class="modal detail-modal" role="dialog" aria-modal="true" aria-label="' + esc(g.title) + '" tabindex="-1">'
      + `<button class="modal-close" type="button" data-action="close-modal" aria-label="Close">${svg('x')}</button>`
      + '<div class="modal-scroll">'
      + `<div class="detail-hero" style="--lc:${lc.color}">`
      + `<img class="detail-hero-art" data-img="hero" data-id="${esc(g.id)}" alt="" draggable="false">`
      + `<img class="detail-hero-icon" data-img="icon" data-id="${esc(g.id)}" data-lazy="1" alt="">`
      + '<div class="detail-hero-shade"></div></div>'
      + '<div class="detail-body">'
      + '<div class="detail-top">'
      + `<div class="detail-cover" style="--lc:${lc.color}"><img class="poster-img" data-img="cover" data-id="${esc(g.id)}" alt="" draggable="false">${cover}</div>`
      + '<div class="detail-info">'
      + `<div class="detail-badges">${badges.join('')}</div>`
      + titleHTML
      + `<div class="detail-meta" id="detail-facts">${facts}</div>`
      + `<p class="detail-desc" id="detail-desc">${detailDescHTML(g)}</p>`
      + `<div class="detail-actions">${actions.join('')}</div>`
      + '</div></div>'
      + `<div class="detail-stats">${stats}</div>`
      + (path ? `<div class="detail-path">${svg('folder')}<span>${esc(path)}</span></div>` : '')
      + '</div></div></div></div>';
  }

  /* ================================================================== */
  /*  Settings modal                                                     */
  /* ================================================================== */

  function accountsHtml() {
    const lib = GV.state && GV.state.library;
    const accounts = (lib && lib.accounts && lib.accounts.steam && lib.accounts.steam.accounts) || [];
    if (!accounts.length) {
      return '<div class="nav-empty" style="padding:10px 6px">No Steam accounts found on this PC yet. Sign in to Steam once, then hit rescan.</div>';
    }
    const rows = accounts.map((a) => {
      const active = a.active ? ' active' : '';
      const sub = [a.accountName ? `@${a.accountName}` : '', a.steamId || ''].filter(Boolean).join(' · ');
      return `<button class="acct-row${active}" type="button" data-action="select-account" data-id="${esc(a.steamId)}" aria-pressed="${a.active ? 'true' : 'false'}">`
        + GV.avatarHTML(a.personaName, a.avatarUrl)
        + `<span class="acct-meta"><span class="acct-name">${esc(a.personaName)}</span><span class="acct-sub">${esc(sub)}</span></span>`
        + `<span class="acct-radio">${svg('check')}</span></button>`;
    }).join('');
    return rows + '<div class="acct-note">EyadVault reads the Steam accounts already signed in on this PC. Pick the one whose owned games you want to browse and track.</div>';
  }

  function syncAreaHtml() {
    const lib = GV.state && GV.state.library;
    const sync = (lib && lib.steamSync) || {};
    const hasKey = Boolean(GV.state && GV.state.settings && GV.state.settings.steam && GV.state.settings.steam.hasApiKey);
    let status;
    if (sync.syncing) {
      status = `<div class="status-line"><span class="spinner sm"></span><span>Syncing your Steam library…</span></div>`;
    } else if (sync.lastSyncError) {
      status = `<div class="status-line err">${svg('alert')}<span>${esc(sync.lastSyncError)}</span></div>`;
    } else if (sync.lastSyncAt) {
      status = `<div class="status-line ok">${svg('check')}<span>Last synced ${esc(timeAgo(sync.lastSyncAt))} · ${sync.ownedCount || 0} owned games${sync.ownedCount ? ' in your Steam library' : ''}</span></div>`;
    } else if (hasKey) {
      status = `<div class="status-line warn">${svg('info')}<span>Key saved securely. Hit “Sync now” to fetch the games you own.</span></div>`;
    } else if (sync.localUninstalledCount) {
      status = `<div class="status-line ok">${svg('check')}<span>No API key needed — showing ${sync.localUninstalledCount} Steam ${plural(sync.localUninstalledCount, 'game')} from this PC’s library that aren’t installed.</span></div>`;
    } else {
      status = `<div class="status-line">${svg('info')}<span>No API key yet — installed Steam games are already detected automatically. Open Steam once so it caches your library, then rescan.</span></div>`;
    }
    const buttons = [
      `<button class="btn btn-primary btn-sm" type="button" data-action="sync-steam" ${(!hasKey || sync.syncing || !sync.steamId) ? 'disabled' : ''}>${svg('refresh')}${sync.syncing ? 'Syncing…' : 'Sync now'}</button>`,
    ];
    if (hasKey) buttons.push(`<button class="btn btn-danger btn-sm" type="button" data-action="clear-key" ${sync.syncing ? 'disabled' : ''}>${svg('trash')}Remove key</button>`);
    return status + `<div class="key-actions">${buttons.join('')}</div>`;
  }

  function prefsHtml() {
    const s = (GV.state && GV.state.settings) || {};
    const items = [
      { key: 'showUninstalled', title: 'Show games I own but haven’t installed', sub: 'Lists Steam library games that aren’t installed, including games found in this PC’s Steam cache. A Steam API key gives exact account ownership.', value: !(s.steam && s.steam.showUninstalled === false) },
      { key: 'scanOnStartup', title: 'Rescan launchers on startup', sub: 'Look for newly installed or removed games each time EyadVault opens.', value: s.scanOnStartup !== false },
      { key: 'startWithWindows', title: 'Start with Windows', sub: 'Open EyadVault automatically when you sign in to your PC.', value: Boolean(s.startWithWindows) },
    ];
    return items.map((it) => `<div class="toggle-row"><div><div class="tr-title">${esc(it.title)}</div><div class="tr-sub">${esc(it.sub)}</div></div>`
      + `<button class="switch${it.value ? ' on' : ''}" type="button" role="switch" aria-checked="${it.value ? 'true' : 'false'}" aria-label="${esc(it.title)}" data-action="toggle-setting" data-key="${it.key}"></button></div>`).join('');
  }

  function launchersHtml() {
    const lib = GV.state && GV.state.library;
    const list = ((lib && lib.launchers) || []).filter((l) => l.id !== 'custom');
    if (!list.length) return '<div class="card"><div class="nav-empty" style="padding:2px 0">No launchers detected yet. Hit rescan to check again.</div></div>';
    const rows = list.map((l) => {
      let path = l.path || '';
      if (l.id === 'other' && l.detected) path = 'Standalone games found in your folders';
      if (l.detected && l.error) path = 'Scan error — see logs';
      const count = l.detected ? (l.count > 0 ? `${l.count} ${plural(l.count, 'game')}` : 'No games yet') : 'Not detected';
      return `<div class="launcher-row${l.detected ? '' : ' off'}" style="--lc:${l.color}">`
        + '<div class="launcher-tile"><i></i></div>'
        + `<div class="launcher-meta"><div class="launcher-name">${esc(l.name)}</div><div class="launcher-path" title="${esc(path)}">${esc(path || 'Not found on this PC')}</div></div>`
        + `<span class="launcher-count">${esc(count)}</span></div>`;
    }).join('');
    return `<div class="launcher-grid">${rows}</div>`;
  }

  function hiddenHtml() {
    const hidden = allGames().filter((g) => g.hidden);
    if (!hidden.length) return '';
    const rows = hidden.map((g) => {
      const lc = lcInfo(g.launcher);
      return `<div class="hidden-row"><span class="launcher-dot" style="--lc:${lc.color};margin:0 2px"></span>`
        + `<span class="hidden-name">${esc(g.title)} <span style="color:var(--text-3);font-weight:400">· ${esc(lc.name)}</span></span>`
        + `<button class="btn btn-ghost btn-sm" type="button" data-action="unhide-game" data-id="${esc(g.id)}">${svg('refreshSmall')}Restore</button></div>`;
    }).join('');
    return '<div class="set-section"><div class="sec-label"><span>Hidden games</span></div><div class="card">'
      + rows + '<div class="acct-note" style="margin-top:6px">Hidden games stay on your PC — restore them here any time.</div></div></div>';
  }

  function renderSettingsModal() {
    const root = $('#modal-root');
    root.innerHTML = '<div class="overlay" data-action="backdrop">'
      + '<div class="modal settings-modal" role="dialog" aria-modal="true" aria-label="Settings and accounts" tabindex="-1">'
      + `<button class="modal-close" type="button" data-action="close-modal" aria-label="Close">${svg('x')}</button>`
      + '<div class="modal-head"><h2>Settings &amp; accounts</h2><p>Manage accounts, sync your Steam library and choose how EyadVault scans your PC.</p></div>'
      + '<div class="modal-scroll"><div class="settings-body">'
      + '<section class="set-section"><div class="sec-label"><span>Steam accounts</span><span>Detected on this PC</span></div><div class="card flush" id="set-accounts"></div></section>'
      + '<section class="set-section"><div class="sec-label"><span>Steam owned library</span><span>Optional · Web API key</span></div><div class="card">'
      + '<label class="field-label" for="api-key-input">Steam Web API key</label>'
      + '<div class="key-row"><input class="input" id="api-key-input" type="password" placeholder="Paste your Steam Web API key" autocomplete="off" spellcheck="false">'
      + `<button class="btn btn-primary btn-sm" type="button" data-action="save-key">${svg('key')}Save key</button></div>`
      + '<div id="set-sync-area"></div>'
      + '<p class="hint">Without a key, EyadVault lists the Steam games found in this PC’s library cache — installed or not. With a free <button class="link-btn" type="button" data-action="open-link" data-url="https://steamcommunity.com/dev/apikey">Steam Web API key</button> it can fetch every game the selected account owns, plus playtime; your Steam profile’s game details must be public. The key is encrypted and stored only on this PC.</p>'
      + '</div></section>'
      + '<section class="set-section"><div class="sec-label"><span>Library preferences</span></div><div class="card" id="set-prefs"></div></section>'
      + '<section class="set-section"><div class="sec-label"><span>Launchers on this PC</span><button class="link-btn" type="button" data-action="rescan">Rescan</button></div><div id="set-launchers"></div></section>'
      + '<div id="set-hidden-wrap" hidden></div>'
      + `<div class="about-foot"><b>EyadVault</b> v${esc((GV.state && GV.state.version) || '1.0')} · Your games, one vault.<br>Games install, uninstall and launch through their own launchers. EyadVault never modifies your game files.</div>`
      + '</div></div></div></div>';
    updateSettingsModal();
  }

  function updateSettingsModal() {
    if (GV.ui.modal !== 'settings' || !GV.state) return;
    const lib = GV.state.library;
    const acc = $('#set-accounts');
    if (acc) { acc.innerHTML = accountsHtml(); bindAvatars(acc); }
    const syncArea = $('#set-sync-area');
    if (syncArea) syncArea.innerHTML = syncAreaHtml();
    const prefs = $('#set-prefs');
    if (prefs) prefs.innerHTML = prefsHtml();
    const lch = $('#set-launchers');
    if (lch) lch.innerHTML = launchersHtml();
    const hiddenWrap = $('#set-hidden-wrap');
    if (hiddenWrap) {
      const html = hiddenHtml();
      hiddenWrap.innerHTML = html;
      hiddenWrap.hidden = !html;
    }
    const input = $('#api-key-input');
    if (input) {
      const hasKey = Boolean(GV.state.settings && GV.state.settings.steam && GV.state.settings.steam.hasApiKey);
      input.placeholder = hasKey ? 'A key is saved — paste a new one to replace it' : 'Paste your Steam Web API key';
    }
    if (lib && lib.accounts && lib.accounts.steam) {
      const note = $('#set-accounts .acct-note');
      if (note && !note.dataset.bound && lib.scanError) { /* reserved */ }
    }
  }

  /* ================================================================== */
  /*  Add-game modal                                                     */
  /* ================================================================== */

  function bindAddInputs() {
    const a = GV.ui.add;
    if (!a) return;
    const title = $('#add-title');
    const args = $('#add-args');
    const submit = $('#add-submit');
    const update = () => {
      if (submit) submit.disabled = !(a.path && (a.title || '').trim());
    };
    if (title) {
      title.addEventListener('input', () => {
        a.title = title.value;
        a.titleTouched = true;
        update();
      });
    }
    if (args) {
      args.addEventListener('input', () => { a.args = args.value; });
    }
    update();
  }

  function renderAddModal() {
    const root = $('#modal-root');
    const a = GV.ui.add || { path: '', title: '', args: '', error: '', titleTouched: false };

    let dropInner;
    if (a.path) {
      dropInner = `<div class="chosen-ico">${svg('monitor')}</div>`
        + `<div class="chosen-meta"><div class="chosen-name">${esc(GV.baseName(a.path))}</div><div class="chosen-path">${esc(a.path)}</div></div>`
        + '<span class="link-btn">Change file</span>';
    } else {
      dropInner = `<div class="dropzone-ico">${svg('upload')}</div>`
        + '<div class="dropzone-title">Drop your game here</div>'
        + '<div class="dropzone-sub">or click to browse for an .exe or shortcut</div>';
    }

    root.innerHTML = '<div class="overlay" data-action="backdrop">'
      + '<div class="modal add-modal" role="dialog" aria-modal="true" aria-label="Add a game" tabindex="-1">'
      + `<button class="modal-close" type="button" data-action="close-modal" aria-label="Close">${svg('x')}</button>`
      + '<div class="add-head"><h2>Add a game</h2><p>Point EyadVault at any .exe or shortcut. It will sit in your vault next to everything else.</p></div>'
      + '<div class="add-body">'
      + `<div class="dropzone${a.path ? ' has-file' : ''}" id="dropzone" role="button" tabindex="0" data-action="pick-exe" aria-label="Choose a game file">${dropInner}</div>`
      + `<div class="form-row"><label class="field-label" for="add-title">Game name</label><input class="input" id="add-title" type="text" maxlength="80" placeholder="e.g. Halo: Campaign Evolved" value="${esc(a.title)}" autocomplete="off" spellcheck="false"></div>`
      + `<div class="form-row"><label class="field-label" for="add-args">Launch arguments <span style="color:var(--text-3);font-weight:500">(optional)</span></label><input class="input" id="add-args" type="text" maxlength="300" placeholder="e.g. -windowed -dx11" value="${esc(a.args)}" autocomplete="off" spellcheck="false"></div>`
      + `<div class="form-error" id="add-error"${a.error ? '' : ' hidden'}>${svg('alert')}<span>${esc(a.error || '')}</span></div>`
      + '<div class="modal-foot">'
      + '<button class="btn btn-ghost" type="button" data-action="close-modal">Cancel</button>'
      + `<button class="btn btn-primary" type="button" data-action="add-submit" id="add-submit"${a.path && (a.title || '').trim() ? '' : ' disabled'}>${svg('plus')}Add to vault</button>`
      + '</div></div></div></div>';
    bindAddInputs();
  }

  GV.renderModal = renderModal;
  GV.closeModal = closeModal;
  GV.openDetail = openDetail;
  GV.openSettings = openSettings;
  GV.openAdd = openAdd;
  GV.updateDetailDynamic = updateDetailDynamic;
  GV.updateSettingsModal = updateSettingsModal;
  GV.renderSettingsModal = renderSettingsModal;
  GV.renderAddModal = renderAddModal;
  GV.fetchDetails = fetchDetails;
})();
