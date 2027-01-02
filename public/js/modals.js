/* Riftline renderer - detail, settings, add, command palette, insights and screenshot modals. */
(function () {
  'use strict';

  const GV = window.GV;
  const {
    $, $$, svg, esc, enc, fmtBytes, fmtPlaytime, fmtTotalPlaytime, timeAgo, fmtDateTime, initials, firstLetter, plural,
    lcInfo, installLabel, allGames, visibleBase, hydrateImages, bindAvatars, delay, titleKey, gameNote,
    searchList, sortList, filteredGames,
    installItems, installCompleted, installForGame, installPercent, installStatusLabel, installEtaText,
    installMetricsText, installStatusSentence, installSummary, fmtEta, fmtSpeed,
  } = GV;
  const API = window.eyadvault;

  function gameKeyOf(g) {
    return (g && (g.groupKey || titleKey(g.title))) || '';
  }

  function noteValueFor(g) {
    const key = gameKeyOf(g);
    const drafts = GV.ui.noteDrafts;
    if (Object.prototype.hasOwnProperty.call(drafts, key)) return drafts[key];
    return gameNote(g);
  }

  function artFallback(g, lc, withTitle) {
    if (GV.artFallbackHTML) return GV.artFallbackHTML(g, lc, withTitle);
    const color = (lc || lcInfo(g.launcher)).color;
    return `<span class="pf" style="--lc:${esc(color)}"><span class="pf-letter">${esc(GV.firstLetter(g.title))}</span>`
      + (withTitle ? `<span class="pf-bottom"><span class="pf-title">${esc(g.title)}</span></span>` : '') + '</span>';
  }

  /* ================================================================== */
  /*  Modal shell                                                        */
  /* ================================================================== */

  let previousFocus;
  function renderModal() {
    const root = $('#modal-root');
    if (!root) return;
    const ui = GV.ui;
    const app = $('#app');
    if (!app.inert && ui.modal) previousFocus = document.activeElement;
    app.inert = Boolean(ui.modal);
    const oldScroll = $('.installs-modal .modal-scroll', root)?.scrollTop || 0;
    if (!ui.modal) {
      root.innerHTML = '';
      return;
    }
    if (ui.modal === 'detail') renderDetailModal();
    else if (ui.modal === 'settings') renderSettingsModal();
    else if (ui.modal === 'add') renderAddModal();
    else if (ui.modal === 'palette') renderPaletteModal();
    else if (ui.modal === 'stats') renderStatsModal();
    else if (ui.modal === 'epic-free') renderEpicFreeModal();
    else if (ui.modal === 'installs') renderInstallsModal();
    else if (ui.modal === 'shot') renderShotModal();
    else root.innerHTML = '';

    if (root.firstElementChild) {
      const scroll = $('.installs-modal .modal-scroll', root);
      if (scroll) scroll.scrollTop = oldScroll;
      hydrateImages(root);
      bindAvatars(root);
      const modal = $('.modal', root) || $('.shot-viewer', root);
      if (modal && ui.modal !== 'palette') {
        try { modal.focus({ preventScroll: true }); } catch { /* ignore */ }
      }
      const renameInput = $('#rename-input', root);
      if (renameInput) {
        renameInput.focus();
        renameInput.select();
      }
      if (ui.modal === 'palette') {
        const inp = $('#palette-input', root);
        if (inp) {
          inp.focus();
          const end = inp.value.length;
          try { inp.setSelectionRange(end, end); } catch { /* ignore */ }
        }
      }
    }
  }

  function closeModal() {
    const ui = GV.ui;
    if (ui.modal === 'shot' && ui.shot && ui.shot.returnTo === 'detail') {
      const returnId = ui.shot.returnId;
      ui.shot = null;
      ui.modal = 'detail';
      ui.detailId = returnId;
      renderModal();
      return;
    }
    const hadModal = Boolean(ui.modal);
    ui.modal = null;
    ui.detailId = null;
    ui.renaming = false;
    ui.renameValue = '';
    ui.add = null;
    ui.shot = null;
    ui.palette = { query: '', index: 0 };
    const root = $('#modal-root');
    if (root) root.innerHTML = '';
    $('#app').inert = false;
    if (hadModal && GV.renderContent) GV.renderContent();
    if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    else if (hadModal) ($('.shelf-card.active') || $('#content')).focus({ preventScroll: true });
    previousFocus = null;
  }

  function openDetail(id) {
    const game = GV.mergedGameForId(id);
    if (!game) {
      GV.toast('err', 'That game is no longer in your library.');
      return;
    }
    const ui = GV.ui;
    ui.modal = 'detail';
    ui.detailId = game.id;
    GV.resetAccent();
    ui.focusKey = game.groupKey;
    ui.renaming = false;
    ui.renameValue = '';
    renderModal();
    GV.ensureDetails(game);
    requestAnimationFrame(() => {
      const m = $('.modal');
      if (m) { try { m.focus({ preventScroll: true }); } catch { /* ignore */ } }
    });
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

  function openStats() {
    GV.ui.modal = 'stats';
    GV.ui.detailId = null;
    renderModal();
  }

  function openEpicFree() {
    GV.ui.modal = 'epic-free';
    GV.ui.detailId = null;
    renderModal();
  }

  function openInstalls() {
    GV.ui.modal = 'installs';
    GV.ui.detailId = null;
    renderModal();
  }

  function openPalette(query) {
    GV.ui.modal = 'palette';
    GV.ui.detailId = null;
    GV.ui.palette = { query: String(query || ''), index: 0 };
    renderModal();
  }

  /* ================================================================== */
  /*  Detail modal                                                       */
  /* ================================================================== */

  function defaultDescription(g, d) {
    if (d && d.error) return 'We could not load the store description for this game right now, but you can still launch it from here.';
    if (g.custom) return 'A custom game you added to Riftline. It launches directly from here.';
    return 'No description is available for this game yet. You can still launch it from here.';
  }

  function detailFactsHTML(d) {
    if (!d || d.error) return '';
    const parts = [];
    if (Array.isArray(d.developers) && d.developers.length) parts.push(esc(d.developers.slice(0, 2).join(', ')));
    if (d.releaseDate) parts.push(esc(d.releaseDate));
    if (Array.isArray(d.genres) && d.genres.length) parts.push(esc(d.genres.slice(0, 3).join(', ')));
    return parts.join('<span class="sep">·</span>');
  }

  function detailDescHTML(g) {
    const ui = GV.ui;
    if (ui.detailLoading[g.id] && !ui.details[g.id]) {
      return '<div class="desc-skeleton"><div class="skel skel-line" style="width:96%"></div><div class="skel skel-line"></div><div class="skel skel-line" style="width:74%"></div></div>';
    }
    const d = ui.details[g.id];
    const text = d && d.description ? d.description : defaultDescription(g, d);
    return String(text).split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('');
  }

  function detailShotsInnerHTML(g) {
    const ui = GV.ui;
    const d = ui.details[g.id];
    if (ui.detailLoading[g.id] && !d) {
      return `<div class="shots-row">${Array.from({ length: 3 }, () => '<div class="shot-skel skel"></div>').join('')}</div>`;
    }
    const shots = d && Array.isArray(d.screenshots) ? d.screenshots : [];
    if (!shots.length) return '<div class="shots-empty compact">No screenshots available for this game yet.</div>';
    const visibleCount = shots.length > 6 ? 5 : shots.length;
    const cards = shots.slice(0, visibleCount).map((url, idx) => `<button class="shot-card" type="button" data-action="open-shot" data-id="${esc(g.id)}" data-index="${idx}" aria-label="View screenshot ${idx + 1}">`
      + `<img src="${esc(url)}" alt="" loading="lazy" draggable="false" referrerpolicy="no-referrer"></button>`).join('');
    const more = shots.length > 6
      ? `<button class="shot-card shot-more" type="button" data-action="open-shot" data-id="${esc(g.id)}" data-index="5" aria-label="View all screenshots">`
        + `<img src="${esc(shots[5])}" alt="" loading="lazy" draggable="false" referrerpolicy="no-referrer"><span>+${shots.length - 5}</span></button>`
      : '';
    return `<div class="shots-row detail-shots-row">${cards}${more}</div>`;
  }

  function updateDetailDynamic() {
    const ui = GV.ui;
    if (ui.modal !== 'detail') return;
    const g = GV.currentDetailGame();
    if (!g) return;
    const d = ui.details[g.id];
    const descEl = $('#detail-desc');
    const factsEl = $('#detail-facts');
    const shotsEl = $('#detail-shots');
    if (descEl) descEl.innerHTML = detailDescHTML(g);
    if (factsEl) factsEl.innerHTML = detailFactsHTML(d);
    if (shotsEl) shotsEl.innerHTML = detailShotsInnerHTML(g);
  }

  function versionPickerHTML(g) {
    const variants = Array.isArray(g.variants) ? g.variants : [];
    if (variants.length < 2) return '';
    const opts = variants.map((v) => {
      const vlc = lcInfo(v.launcher);
      const active = v.id === g.id;
      const bits = [v.installed ? 'Installed' : 'Not installed'];
      if (v.playtimeMinutes) bits.push(`${fmtPlaytime(v.playtimeMinutes)} played`);
      else if (v.sizeBytes) bits.push(fmtBytes(v.sizeBytes));
      return `<button class="version-opt${active ? ' active' : ''}" type="button" data-action="set-version" data-id="${esc(v.id)}" aria-pressed="${active ? 'true' : 'false'}">`
        + `<span class="version-dot" style="--lc:${vlc.color}"></span>`
        + `<span class="version-meta"><span class="version-name">${esc(vlc.name)}</span><span class="version-sub">${esc(bits.join(' · '))}</span></span>`
        + `<span class="version-check">${svg('check')}</span></button>`;
    }).join('');
    return '<div class="version-picker" role="group" aria-label="Game version">'
      + `<div class="version-label"><h3>${variants.length} versions</h3><span>Choose which copy Riftline plays, installs and tracks.</span></div>`
      + `<div class="version-opts">${opts}</div>`
      + '<div class="version-hint">You can switch any time - your choice is remembered for this game.</div>'
      + '</div>';
  }

  function detailMainActionHTML(g, inst) {
    if (inst) {
      const pct = installPercent(inst);
      return `<button class="btn btn-play btn-installing" type="button" data-action="open-installs" style="--p:${pct != null ? pct : 0}%" title="Open install progress">${svg(inst.status === 'paused' ? 'pause' : 'download')}<span>${esc(pct != null ? `${inst.status === 'paused' ? 'Paused' : 'Installing'} · ${pct}%` : installStatusLabel(inst))}</span></button>`;
    }
    const playIcon = g.installed ? 'play' : (g.canInstall ? 'download' : 'play');
    const playLabel = g.installed ? 'Play now' : (g.canInstall ? installLabel(g) : 'Play now');
    return `<button class="btn btn-play" type="button" data-action="play" data-id="${esc(g.id)}">${svg(playIcon, playIcon === 'play' ? 'ico-play' : '')}${esc(playLabel)}</button>`;
  }

  function renderDetailModal() {
    const ui = GV.ui;
    const g = GV.currentDetailGame();
    const root = $('#modal-root');
    if (!g) { closeModal(); return; }
    const oldModal = root.querySelector('.detail-modal');
    const prevScroll = oldModal && oldModal.dataset.detailId === g.id && oldModal.querySelector('.modal-scroll')
      ? oldModal.querySelector('.modal-scroll').scrollTop
      : 0;
    const lc = lcInfo(g.launcher);
    const d = ui.details[g.id];
    const facts = detailFactsHTML(d);
    const path = g.installDir || g.exe || g.customPath || '';
    const key = gameKeyOf(g);
    const noteVal = noteValueFor(g);
    const inst = installForGame(g);
    const instPct = inst ? installPercent(inst) : null;

    const badges = [];
    if (Array.isArray(g.variants) && g.variants.length > 1) {
      badges.push(`<span class="pill versions">${svg('layers')}${g.variants.length} versions</span>`);
    }
    if (inst) {
      badges.push(`<span class="pill installing"><span class="spinner xs"></span>${esc(installStatusLabel(inst))}${instPct != null ? ` ${instPct}%` : ''}</span>`);
    } else if (g.installed) {
      badges.push(`<span class="pill good"><span class="dot"></span>Installed</span>`);
    } else {
      badges.push(`<span class="pill warn"><span class="dot"></span>${g.custom ? 'File missing' : 'Not installed'}</span>`);
    }
    if (g.favorite) badges.push(`<span class="pill hot">${svg('heartFill')}Favorite</span>`);

    const mainAction = detailMainActionHTML(g, inst);

    const actions = [
      mainAction,
      `<button class="btn btn-glass${g.favorite ? ' on' : ''}" type="button" data-action="fav" data-id="${esc(g.id)}" aria-pressed="${g.favorite ? 'true' : 'false'}">${svg(g.favorite ? 'heartFill' : 'heart')}${g.favorite ? 'Favorited' : 'Favorite'}</button>`,
    ];
    if (g.installed || g.custom) {
      actions.push(`<button class="btn btn-ghost" type="button" data-action="open-folder" data-id="${esc(g.id)}">${svg('folder')}Open folder</button>`);
    }
    if (g.installed && !g.custom && !(g.launch && g.launch.type === 'appsfolder')) {
      actions.push(`<button class="btn btn-ghost btn-uninstall" type="button" data-action="uninstall" data-id="${esc(g.id)}" title="Uninstall this game">${svg('trash')}Uninstall</button>`);
    }
    if (g.steamAppId) {
      actions.push(`<button class="btn btn-ghost" type="button" data-action="open-link" data-url="https://store.steampowered.com/app/${enc(g.steamAppId)}/">${svg('external')}Store page</button>`);
    }
    actions.push(`<button class="btn btn-ghost" data-action="organize" data-id="${esc(g.id)}">${svg('image')}Customize</button>`);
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
        + `<button class="btn btn-play btn-sm" type="button" data-action="rename-save" data-id="${esc(g.id)}">${svg('check')}Save</button>`
        + `<button class="btn btn-ghost btn-sm" type="button" data-action="rename-cancel">Cancel</button></div>`;
    } else {
      titleHTML = `<h2 class="detail-title">${esc(g.title)}</h2>`;
    }

    const stats = [
      ['Playtime', g.playtimeMinutes ? fmtPlaytime(g.playtimeMinutes) : '-'],
      ['Last played', g.lastPlayed ? timeAgo(g.lastPlayed) : 'Never'],
      ['Size on disk', fmtBytes(g.sizeBytes) || (inst && inst.totalBytes ? fmtBytes(inst.totalBytes) : '-')],
      ['Launches', String(g.launches || 0)],
      ['Your rating', g.rating ? `${g.rating} / 5` : '-'],
      ['Status', inst ? `${installStatusLabel(inst)}${instPct != null ? ` ${instPct}%` : ''}` : (g.installed ? 'Installed' : 'Not installed')],
    ].map(([k, v]) => `<div class="stat"><div class="stat-k">${esc(k)}</div><div class="stat-v" title="${esc(v)}">${esc(v)}</div></div>`).join('');

    root.innerHTML = '<div class="overlay modal-overlay" data-action="backdrop">'
      + '<div class="modal detail-modal glass-modal" role="dialog" aria-modal="true" aria-label="' + esc(g.title) + '" data-detail-id="' + esc(g.id) + '" tabindex="-1">'
      + `<button class="modal-close" type="button" data-action="close-modal" aria-label="Close">${svg('x')}</button>`
      + '<div class="modal-scroll">'
      + `<div class="detail-hero" style="--lc:${esc(lc.color)}">`
      + `<img class="detail-hero-art" data-img="hero" data-id="${esc(g.id)}" alt="" draggable="false">`
      + '<div class="detail-hero-shade"></div>'
      + `<div class="detail-hero-fallback">${artFallback(g, lc, false)}</div>`
      + '</div>'
      + '<div class="detail-body">'
      + '<div class="detail-top">'
      + `<div class="detail-cover" style="--lc:${esc(lc.color)}"><img class="cover-img" data-img="cover" data-id="${esc(g.id)}" alt="" draggable="false">${artFallback(g, lc, true)}</div>`
      + '<div class="detail-info">'
      + `<div class="detail-badges">${badges.join('')}</div>`
      + titleHTML
      + `<div class="detail-meta" id="detail-facts">${facts}</div>`
      + `<div class="detail-desc" id="detail-desc">${detailDescHTML(g)}</div>`
      + `<div class="detail-actions">${actions.join('')}</div>`
      + (inst ? `<div class="detail-install-box">${GV.installMiniHTML(inst)}</div>` : '')
      + '</div></div>'
      + versionPickerHTML(g)
      + `<div class="detail-stats">${stats}</div>`
      + '<div class="detail-personal">'
      + `<section class="glass-card detail-rating-box"><div class="card-head"><span class="card-label">Your rating</span><span class="card-value">${g.rating ? `${g.rating} / 5` : 'Not rated'}</span></div>${GV.ratingStarsHTML(g, true)}</section>`
      + `<section class="glass-card detail-note-box"><div class="card-head"><span class="card-label">Journal</span><span class="card-hint">Stored privately on this PC</span></div>`
      + `<textarea class="note-input" aria-label="Game journal" id="detail-note" data-note-key="${esc(key)}" rows="2" maxlength="4000" placeholder="A note, a goal, or something to remember...">${esc(noteVal)}</textarea>`
      + `<div class="note-foot"><span class="note-status">${GV.noteStatus(g, noteVal)}</span><button class="btn btn-glass btn-sm" type="button" data-action="save-note" data-key="${esc(key)}">${svg('note')}Save note</button></div></section>`
      + '</div>'
      + `<section class="detail-shots"><div class="card-head"><span class="card-label">Screenshots</span></div><div id="detail-shots">${detailShotsInnerHTML(g)}</div></section>`
      + (path ? `<div class="detail-path">${svg('folder')}<span>${esc(path)}</span></div>` : '')
      + '</div></div></div></div>';
    if (prevScroll) {
      const scroller = root.querySelector('.detail-modal .modal-scroll');
      if (scroller) scroller.scrollTop = prevScroll;
    }
  }

  /* ================================================================== */
  /*  Settings modal                                                     */
  /* ================================================================== */

  function accountsHtml() {
    const lib = GV.state && GV.state.library;
    const accounts = (lib && lib.accounts && lib.accounts.steam && lib.accounts.steam.accounts) || [];
    if (!accounts.length) {
      return '<div class="nav-empty" style="padding:14px 10px">No Steam accounts found on this PC yet. Sign in to Steam once, then hit rescan.</div>';
    }
    const rows = accounts.map((a) => {
      const active = a.active ? ' active' : '';
      const sub = [a.accountName ? `@${a.accountName}` : '', a.steamId || ''].filter(Boolean).join(' · ');
      return `<button class="acct-row${active}" type="button" data-action="select-account" data-id="${esc(a.steamId)}" aria-pressed="${a.active ? 'true' : 'false'}">`
        + GV.avatarHTML(a.personaName, a.avatarUrl)
        + `<span class="acct-meta"><span class="acct-name">${esc(a.personaName)}</span><span class="acct-sub">${esc(sub)}</span></span>`
        + `<span class="acct-radio">${svg('check')}</span></button>`;
    }).join('');
    return rows + '<div class="acct-note">Riftline reads the Steam accounts already signed in on this PC. Pick the one whose owned games you want to browse and track.</div>';
  }

  function syncAreaHtml() {
    const lib = GV.state && GV.state.library;
    const sync = (lib && lib.steamSync) || {};
    const hasKey = Boolean(GV.state && GV.state.settings && GV.state.settings.steam && GV.state.settings.steam.hasApiKey);
    let status;
    if (sync.syncing) {
      status = `<div class="status-line"><span class="spinner sm"></span><span>Syncing your library...</span></div>`;
    } else if (sync.lastSyncError) {
      status = `<div class="status-line err">${svg('alert')}<span>${esc(sync.lastSyncError)}</span></div>`;
    } else if (sync.lastSyncAt) {
      status = `<div class="status-line ok">${svg('check')}<span>Last synced ${esc(timeAgo(sync.lastSyncAt))} · ${sync.ownedCount || 0} owned games${sync.ownedCount ? ' in your library' : ''}</span></div>`;
    } else if (hasKey) {
      status = `<div class="status-line warn">${svg('info')}<span>Key saved securely. Hit "Sync now" to fetch the games you own.</span></div>`;
    } else if (sync.localUninstalledCount) {
      status = `<div class="status-line ok">${svg('check')}<span>No API key needed - showing ${sync.localUninstalledCount} ${plural(sync.localUninstalledCount, 'game')} from this PC's library that are not installed.</span></div>`;
    } else {
      status = `<div class="status-line">${svg('info')}<span>No API key yet - installed Steam games are already detected automatically. Open Steam once so it caches your library, then rescan.</span></div>`;
    }
    const buttons = [
      `<button class="btn btn-play btn-sm" type="button" data-action="sync-steam" ${(!hasKey || sync.syncing || !sync.steamId) ? 'disabled' : ''}>${svg('refresh')}${sync.syncing ? 'Syncing...' : 'Sync now'}</button>`,
    ];
    if (hasKey) buttons.push(`<button class="btn btn-danger btn-sm" type="button" data-action="clear-key" ${sync.syncing ? 'disabled' : ''}>${svg('trash')}Remove key</button>`);
    return status + `<div class="key-actions">${buttons.join('')}</div>`;
  }

  function prefsHtml() {
    const s = (GV.state && GV.state.settings) || {};
    const items = [
      { key: 'autoAccent', title: 'Match accent to artwork', sub: 'Use the colors of your selected game.', value: s.autoAccent !== false },
      { key: 'trackTime', title: 'Track playtime automatically', sub: 'While Riftline is open, check running apps for visible library games, including games opened elsewhere. Turning this off also stops Discord sharing.', value: s.trackTime !== false },
      { key: 'discord', title: 'Discord Rich Presence', sub: 'Share the current game and elapsed time with your Discord activity audience. Requires playtime tracking and Discord desktop.', value: !!s.discord, disabled: s.trackTime === false },
      { key: 'showUninstalled', title: 'Show games I own but have not installed', sub: 'Lists owned games that are not installed, including games found in this PC\'s library caches.', value: !(s.steam && s.steam.showUninstalled === false) },
      { key: 'matchTitles', title: 'Find artwork by game title', sub: 'Allow Steam Store searches for non-Steam titles during scans. Other artwork and sync requests are separate.', value: s.matchTitles !== false },
      { key: 'scanOnStartup', title: 'Rescan on startup', sub: 'Look for newly installed or removed games each time Riftline opens.', value: s.scanOnStartup !== false },
      { key: 'startWithWindows', title: 'Start with Windows', sub: 'Open Riftline automatically when you sign in to your PC.', value: Boolean(s.startWithWindows) },
    ];
    return items.map((it) => `<div class="toggle-row"><div><div class="tr-title">${esc(it.title)}</div><div class="tr-sub">${esc(it.sub)}</div></div>`
      + `<button class="switch${it.value ? ' on' : ''}" type="button" role="switch" aria-checked="${it.value ? 'true' : 'false'}" aria-label="${esc(it.title)}" data-action="toggle-setting" data-key="${it.key}" ${it.disabled ? "disabled" : ""}></button></div>`
      + (it.key === "discord" && s.discord ? `<div id="presence-status" role="status">${esc(GV.presenceText())}</div>` : "")).join('');
  }

  function hiddenHtml() {
    const hidden = allGames().filter((g) => g.hidden);
    if (!hidden.length) return '';
    const rows = hidden.map((g) => {
      const extra = g.versionCount > 1 ? ` <span style="color:var(--text-3);font-weight:400">· ${g.versionCount} versions</span>` : '';
      return `<div class="hidden-row">`
        + `<span class="hidden-name">${esc(g.title)}${extra}</span>`
        + `<button class="btn btn-ghost btn-sm" type="button" data-action="unhide-game" data-id="${esc(g.id)}">${svg('refreshSmall')}Restore</button></div>`;
    }).join('');
    return '<div class="set-section"><div class="sec-label"><span>Hidden games</span><span>' + hidden.length + '</span></div><div class="card">'
      + rows + '<div class="acct-note" style="margin-top:6px">Hidden games stay on your PC - restore them here any time.</div></div></div>';
  }

  function renderSettingsModal() {
    const root = $('#modal-root');
    root.innerHTML = '<div class="overlay modal-overlay" data-action="backdrop">'
      + '<div class="modal settings-modal glass-modal" role="dialog" aria-modal="true" aria-label="Settings and accounts" tabindex="-1">'
      + `<button class="modal-close" type="button" data-action="close-modal" aria-label="Close">${svg('x')}</button>`
      + '<div class="modal-head"><span class="modal-kicker">Preferences</span><h2>Settings &amp; accounts</h2><p>Manage accounts, sync your library and choose how Riftline scans your PC.</p></div>'
      + '<div class="modal-scroll"><div class="settings-body">'
      + '<section class="set-section"><div class="sec-label"><span>Connected accounts</span><span>Detected on this PC</span></div><div class="card" id="set-accounts"></div></section>'
      + '<section class="set-section"><div class="sec-label"><span>Epic free games</span><span>Weekly auto-claim</span></div><div class="card" id="set-epic-free"></div></section>'
      + '<section class="set-section"><div class="sec-label"><span>Owned games</span><span>Optional · Web API key</span></div><div class="card">'
      + '<label class="field-label" for="api-key-input">Steam Web API key</label>'
      + '<div class="key-row"><input class="input" id="api-key-input" type="password" placeholder="Paste your Steam Web API key" autocomplete="off" spellcheck="false">'
      + `<button class="btn btn-play btn-sm" type="button" data-action="save-key">${svg('key')}Save key</button></div>`
      + '<div id="set-sync-area"></div>'
      + '<p class="hint">Without a key, Riftline lists the Steam games found in this PC\'s library cache - installed or not. With a free <button class="link-btn" type="button" data-action="open-link" data-url="https://steamcommunity.com/dev/apikey">Steam Web API key</button> it can fetch every game the selected account owns, plus playtime; your Steam profile\'s game details must be public. The key is encrypted and stored only on this PC.</p>'
      + '</div></section>'
      + '<section class="set-section"><div class="sec-label"><span>Library preferences</span></div><div class="card" id="set-prefs"></div></section>'
      + '<div id="set-hidden-wrap" hidden></div>'
      + `<div class="about-foot"><b>Riftline</b> v${esc((GV.state && GV.state.version) || '1.0')} · PC game library<br>Games install, uninstall and launch the way they normally would. Riftline never modifies your game files.</div>`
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
    const epicFree = $('#set-epic-free');
    if (epicFree) epicFree.innerHTML = epicFreeSettingsHtml();
    const hiddenWrap = $('#set-hidden-wrap');
    if (hiddenWrap) {
      const html = hiddenHtml();
      hiddenWrap.innerHTML = html;
      hiddenWrap.hidden = !html;
    }
    const input = $('#api-key-input');
    if (input) {
      const hasKey = Boolean(GV.state.settings && GV.state.settings.steam && GV.state.settings.steam.hasApiKey);
      input.placeholder = hasKey ? 'A key is saved - paste a new one to replace it' : 'Paste your Steam Web API key';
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

    root.innerHTML = '<div class="overlay modal-overlay" data-action="backdrop">'
      + '<div class="modal add-modal glass-modal" role="dialog" aria-modal="true" aria-label="Add a game" tabindex="-1">'
      + `<button class="modal-close" type="button" data-action="close-modal" aria-label="Close">${svg('x')}</button>`
      + '<div class="modal-head add-head"><span class="modal-kicker">Your library</span><h2>Add a game</h2><p>Point Riftline at any .exe or shortcut. It will sit in your library next to everything else.</p></div>'
      + '<div class="add-body">'
      + `<div class="dropzone${a.path ? ' has-file' : ''}" id="dropzone" role="button" tabindex="0" data-action="pick-exe" aria-label="Choose a game file">${dropInner}</div>`
      + `<div class="form-row"><label class="field-label" for="add-title">Game name</label><input class="input" id="add-title" type="text" maxlength="80" placeholder="e.g. Halo: Campaign Evolved" value="${esc(a.title)}" autocomplete="off" spellcheck="false"></div>`
      + `<div class="form-row"><label class="field-label" for="add-args">Launch arguments <span class="label-opt">(optional)</span></label><input class="input" id="add-args" type="text" maxlength="300" placeholder="e.g. -windowed -dx11" value="${esc(a.args)}" autocomplete="off" spellcheck="false"></div>`
      + `<div class="form-error" id="add-error"${a.error ? '' : ' hidden'}>${svg('alert')}<span>${esc(a.error || '')}</span></div>`
      + '<div class="modal-foot">'
      + '<button class="btn btn-ghost" type="button" data-action="close-modal">Cancel</button>'
      + `<button class="btn btn-play" type="button" data-action="add-submit" id="add-submit"${a.path && (a.title || '').trim() ? '' : ' disabled'}>${svg('plus')}Add to library</button>`
      + '</div></div></div></div>';
    bindAddInputs();
  }

  /* ================================================================== */
  /*  Command palette                                                    */
  /* ================================================================== */

  function paletteActions() {
    const ui = GV.ui;
    const actions = [
      { run: 'view-focus', label: 'Go to Focus view', sub: 'Selected game workspace and shelves', icon: 'focus' },
      { run: 'view-grid', label: 'Go to Grid view', sub: 'Cover grid grouped by status', icon: 'grid' },
      { run: 'view-list', label: 'Go to List view', sub: 'Compact table of your library', icon: 'list' },
      { run: 'filter:all', label: 'Show all games', sub: 'Clear the library filter', icon: 'library' },
      { run: 'filter:installed', label: 'Show installed games', sub: 'Only games ready to play', icon: 'drive' },
      { run: 'filter:favorites', label: 'Show favorites', sub: 'Games you pinned', icon: 'heart' },
      { run: 'filter:uninstalled', label: 'Show not installed', sub: 'Owned games waiting to install', icon: 'archive' },
      { run: 'stats', label: 'Open library insights', sub: 'Playtime, disk usage and activity', icon: 'chart' },
      { run: 'installs', label: 'Open install progress', sub: 'Downloading games, speed and time remaining', icon: 'download' },
      { run: 'epic-free', label: 'Open Epic free games', sub: 'Claim this week\'s free games on Epic Games', icon: 'sparkles' },
      { run: 'scan', label: 'Rescan library', sub: 'Look for newly installed or removed games', icon: 'refresh' },
      { run: 'add', label: 'Add a game', sub: 'Pick an .exe or shortcut', icon: 'plus' },
      { run: 'settings', label: 'Open settings & accounts', sub: 'Sync, preferences and hidden games', icon: 'settings' },
    ];
    if (ui.search) actions.unshift({ run: 'clear-search', label: 'Clear search', sub: `Stop filtering by "${ui.search}"`, icon: 'x' });
    return actions;
  }

  function paletteRows() {
    const ui = GV.ui;
    const q = String(ui.palette.query || '').trim();
    const rows = [];
    let games;
    if (q) {
      games = sortList(visibleBase(), 'recent');
      games = searchList(games, q).slice(0, 6);
    } else {
      const recent = visibleBase().filter((g) => g.lastPlayed).sort((a, b) => b.lastPlayed - a.lastPlayed);
      games = (recent.length ? recent : sortList(visibleBase(), 'name-asc')).slice(0, 4);
    }
    for (const g of games) {
      rows.push({
        type: 'game',
        run: `game:${g.id}`,
        id: g.id,
        title: g.title,
        sub: `${g.installed ? 'Installed' : 'Not installed'}${g.playtimeMinutes ? ` · ${fmtPlaytime(g.playtimeMinutes)} played` : ''}${g.versionCount > 1 ? ` · ${g.versionCount} versions` : ''}`,
        icon: 'gamepad',
        game: g,
      });
    }
    const actions = paletteActions().filter((a) => {
      if (!q) return true;
      const hay = `${a.label} ${a.sub}`.toLowerCase();
      return q.toLowerCase().split(/\s+/).every((t) => hay.includes(t));
    });
    for (const a of actions) rows.push({ type: 'action', run: a.run, title: a.label, sub: a.sub, icon: a.icon });
    return rows;
  }

  function renderPaletteModal() {
    const root = $('#modal-root');
    const ui = GV.ui;
    const rows = paletteRows();
    if (ui.palette.index >= rows.length) ui.palette.index = Math.max(0, rows.length - 1);
    if (ui.palette.index < 0) ui.palette.index = 0;
    const q = ui.palette.query || '';
    const gameRows = rows.filter((r) => r.type === 'game');
    const actionRows = rows.filter((r) => r.type === 'action');
    let cursor = 0;
    const rowHTML = (r) => {
      const idx = cursor++;
      const active = idx === ui.palette.index;
      if (r.type === 'game') {
        const lc = lcInfo(r.game.launcher);
        return `<button class="palette-row${active ? ' active' : ''}" type="button" data-action="palette-run" data-run="${esc(r.run)}" data-index="${idx}">`
          + `<span class="palette-thumb" style="--lc:${esc(lc.color)}"><img data-img="cover" data-id="${esc(r.game.id)}" alt=""><span>${esc(GV.firstLetter(r.game.title))}</span></span>`
          + `<span class="palette-row-text"><span class="palette-row-title">${esc(r.title)}</span><span class="palette-row-sub">${esc(r.sub)}</span></span>`
          + `<span class="palette-row-ico">${svg('chevronRight')}</span></button>`;
      }
      return `<button class="palette-row${active ? ' active' : ''}" type="button" data-action="palette-run" data-run="${esc(r.run)}" data-index="${idx}">`
        + `<span class="palette-action-ico">${svg(r.icon)}</span>`
        + `<span class="palette-row-text"><span class="palette-row-title">${esc(r.title)}</span><span class="palette-row-sub">${esc(r.sub)}</span></span>`
        + `<span class="palette-row-ico">${svg('chevronRight')}</span></button>`;
    };
    let body = '';
    if (gameRows.length) body += `<div class="palette-group-label">${q ? 'Games' : 'Jump back in'}</div>` + gameRows.map(rowHTML).join('');
    if (actionRows.length) body += `<div class="palette-group-label">${q ? 'Actions' : 'Commands'}</div>` + actionRows.map(rowHTML).join('');
    if (!rows.length) body = `<div class="palette-empty">${svg('search')}<span>No games or commands match "${esc(q)}".</span></div>`;

    root.innerHTML = '<div class="overlay palette-overlay" data-action="backdrop">'
      + '<div class="modal palette-modal glass-modal" role="dialog" aria-modal="true" aria-label="Command palette">'
      + '<div class="palette-search">'
      + `<span class="palette-search-ico">${svg('search')}</span>`
      + `<input id="palette-input" type="text" value="${esc(q)}" placeholder="Search games or run a command..." autocomplete="off" spellcheck="false" aria-label="Search games or commands">`
      + '<kbd>Esc</kbd></div>'
      + `<div class="palette-results" id="palette-results">${body}</div>`
      + '<div class="palette-foot"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>Enter</kbd> open</span><span><kbd>Esc</kbd> close</span></div>'
      + '</div></div>';
  }

  function movePalette(delta) {
    const ui = GV.ui;
    if (ui.modal !== 'palette') return;
    const rows = paletteRows();
    if (!rows.length) return;
    ui.palette.index = (ui.palette.index + delta + rows.length) % rows.length;
    $$('.palette-row').forEach((el) => {
      const idx = Number(el.dataset.index);
      el.classList.toggle('active', idx === ui.palette.index);
      if (idx === ui.palette.index) {
        try { el.scrollIntoView({ block: 'nearest' }); } catch { /* ignore */ }
      }
    });
  }

  function runPaletteRow(run) {
    if (!run) return;
    if (run.startsWith('game:')) {
      const id = run.slice('game:'.length);
      const g = GV.mergedGameForId(id);
      GV.closeModal();
      if (g) {
        GV.ui.focusKey = g.groupKey;
        openDetail(g.id);
      }
      return;
    }
    const ui = GV.ui;
    GV.closeModal();
    switch (run) {
      case 'view-focus':
      case 'view-grid':
      case 'view-list':
        ui.view = run.slice('view-'.length);
        GV.saveLayout();
        if (GV.renderTopbarState) GV.renderTopbarState();
        if (GV.renderContent) GV.renderContent();
        break;
      case 'filter:all':
      case 'filter:installed':
      case 'filter:favorites':
      case 'filter:uninstalled':
      case 'filter:recent':
        ui.filter = run.slice('filter:'.length);
        if (GV.renderSidebar) GV.renderSidebar();
        if (GV.renderContent) GV.renderContent();
        break;
      case 'stats': openStats(); break;
      case 'installs': openInstalls(); break;
      case 'epic-free': openEpicFree(); break;
      case 'settings': openSettings(); break;
      case 'add': openAdd(); break;
      case 'scan': if (GV.rescan) GV.rescan(); break;
      case 'clear-search':
        ui.search = '';
        { const inp = $('#search'); if (inp) inp.value = ''; }
        if (GV.renderTopbarState) GV.renderTopbarState();
        if (GV.renderContent) GV.renderContent();
        break;
      default: break;
    }
  }

  /* ================================================================== */
  /*  Library insights                                                   */
  /* ================================================================== */

  function statBarsHTML(list, valueKey, formatter, limit) {
    if (!list.length) return '<div class="stats-empty">Not enough data yet. Launch or install a few games and check back.</div>';
    const items = list.slice(0, limit);
    const max = Math.max(...items.map((g) => Number(g[valueKey]) || 0), 1);
    return `<div class="stat-bars">${items.map((g) => {
      const val = Number(g[valueKey]) || 0;
      const pct = Math.max(4, Math.round((val / max) * 100));
      const lc = lcInfo(g.launcher);
      return `<button class="stat-bar-row" type="button" data-action="detail" data-id="${esc(g.id)}">`
        + `<span class="stat-bar-name">${esc(g.title)}</span>`
        + `<span class="stat-bar-track"><span class="stat-bar-fill" style="width:${pct}%;--lc:${esc(lc.color)}"></span></span>`
        + `<span class="stat-bar-val">${esc(formatter(val))}</span></button>`;
    }).join('')}</div>`;
  }

  function recentRowsHTML(list) {
    if (!list.length) return '<div class="stats-empty">Nothing played yet through Riftline. Your launches will show up here.</div>';
    return `<div class="recent-list">${list.map((g) => `<button class="recent-item" type="button" data-action="detail" data-id="${esc(g.id)}">`
      + `<span class="recent-item-title">${esc(g.title)}</span>`
      + `<span class="recent-item-sub">${g.launches ? `${g.launches} ${plural(g.launches, 'launch', 'launches')}` : 'Played'}${g.playtimeMinutes ? ` · ${fmtPlaytime(g.playtimeMinutes)} total` : ''}</span>`
      + `<span class="recent-item-time">${esc(timeAgo(g.lastPlayed))}</span></button>`).join('')}</div>`;
  }

  function renderStatsModal() {
    const root = $('#modal-root');
    const base = visibleBase();
    const installed = base.filter((g) => g.installed);
    const waiting = base.filter((g) => !g.installed);
    const totalPlay = base.reduce((s, g) => s + (Number(g.playtimeMinutes) || 0), 0);
    const totalSize = installed.reduce((s, g) => s + (Number(g.sizeBytes) || 0), 0);
    const favCount = base.filter((g) => g.favorite).length;
    const rated = base.filter((g) => g.rating > 0);
    const avgRating = rated.length ? (rated.reduce((s, g) => s + g.rating, 0) / rated.length).toFixed(1) : '-';
    const noteCount = base.filter((g) => gameNote(g).trim()).length;
    const launchCount = base.reduce((s, g) => s + (Number(g.launches) || 0), 0);
    const topPlayed = base.filter((g) => g.playtimeMinutes > 0).sort((a, b) => b.playtimeMinutes - a.playtimeMinutes);
    const largest = installed.filter((g) => g.sizeBytes > 0).sort((a, b) => b.sizeBytes - a.sizeBytes);
    const recent = base.filter((g) => g.lastPlayed).sort((a, b) => b.lastPlayed - a.lastPlayed).slice(0, 6);
    const topGenreCounts = new Map();
    for (const g of base) {
      const d = GV.ui.details[g.id];
      if (!d || !Array.isArray(d.genres)) continue;
      for (const genre of d.genres) topGenreCounts.set(genre, (topGenreCounts.get(genre) || 0) + 1);
    }
    const topGenres = [...topGenreCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
    const cards = [
      ['Games in library', String(base.length), `${installed.length} installed · ${waiting.length} waiting`],
      ['Total playtime', fmtTotalPlaytime(totalPlay), `${launchCount} ${plural(launchCount, 'launch', 'launches')} logged here`],
      ['Installed size', totalSize ? fmtBytes(totalSize) : '0 B', `${installed.length} ${plural(installed.length, 'game')} on disk`],
      ['Favorites', String(favCount), noteCount ? `${noteCount} ${plural(noteCount, 'journal note')}` : 'Heart games to pin them'],
      ['Your ratings', String(rated.length), rated.length ? `${avgRating} average rating` : 'Rate games in Focus or details'],
    ];

    root.innerHTML = '<div class="overlay modal-overlay" data-action="backdrop">'
      + '<div class="modal stats-modal glass-modal" role="dialog" aria-modal="true" aria-label="Library insights" tabindex="-1">'
      + `<button class="modal-close" type="button" data-action="close-modal" aria-label="Close">${svg('x')}</button>`
      + '<div class="modal-head"><span class="modal-kicker">Your library at a glance</span><h2>Library insights</h2><p>Playtime, storage and activity across your unified library.</p></div>'
      + '<div class="modal-scroll"><div class="stats-body">'
      + `<div class="stats-cards">${cards.map(([label, value, sub]) => `<div class="glass-card stat-card"><span class="stat-card-label">${esc(label)}</span><span class="stat-card-value">${esc(value)}</span><span class="stat-card-sub">${esc(sub)}</span></div>`).join('')}</div>`
      + '<div class="stats-grid">'
      + `<section class="glass-card stats-panel"><div class="card-head"><span class="card-label">Most played</span><span class="card-hint">by tracked playtime</span></div>${statBarsHTML(topPlayed, 'playtimeMinutes', (v) => fmtPlaytime(v), 6)}</section>`
      + `<section class="glass-card stats-panel"><div class="card-head"><span class="card-label">Largest installed</span><span class="card-hint">disk usage</span></div>${statBarsHTML(largest, 'sizeBytes', (v) => fmtBytes(v), 6)}</section>`
      + `<section class="glass-card stats-panel wide"><div class="card-head"><span class="card-label">Recent activity</span><span class="card-hint">latest launches</span></div>${recentRowsHTML(recent)}</section>`
      + (topGenres.length ? `<section class="glass-card stats-panel wide"><div class="card-head"><span class="card-label">Genres you play</span><span class="card-hint">from loaded store details</span></div><div class="genre-chips">${topGenres.map(([name, count]) => `<span class="genre-chip">${esc(name)}<b>${count}</b></span>`).join('')}</div></section>` : '')
      + '</div></div></div></div></div>';
  }

  /* ================================================================== */
  /*  Epic free games                                                    */
  /* ================================================================== */

  function cssUrl(url) {
    return encodeURI(String(url || '')).replace(/'/g, '%27').replace(/\(/g, '%28').replace(/\)/g, '%29');
  }

  function epicFreeDateLabel(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }

  function epicFreeGameMeta(game, upcoming) {
    const parts = [];
    if (Number(game.originalPrice) > 0) {
      const cur = game.currency ? ` ${esc(game.currency)}` : '';
      parts.push(`${(Number(game.originalPrice) / 100).toFixed(2)}${cur}`);
    }
    if (game.seller) parts.push(esc(game.seller));
    const date = epicFreeDateLabel(upcoming ? game.startDate : game.endDate);
    if (date) parts.push(upcoming ? `Starts ${esc(date)}` : `Free until ${esc(date)}`);
    return parts.join(' · ');
  }

  function epicFreeRowHTML(entry, upcoming, busy) {
    const game = entry.game || entry || {};
    const av = upcoming ? { state: 'upcoming' } : (entry.availability || { state: 'unavailable' });
    const title = game.title || 'Unknown game';
    const url = game.image || game.wideImage || '';
    const bg = url && /^https:\/\//i.test(url)
      ? `<span class="free-cover-bg" style="background-image:url('${esc(cssUrl(url))}')"></span>`
      : '';
    let pill = '';
    let claim = '';
    if (av.state === 'owned') {
      pill = '<span class="pill good"><span class="dot"></span>In library</span>';
    } else if (av.state === 'claimable') {
      pill = '<span class="pill good"><span class="dot"></span>Free now</span>';
      claim = `<button class="btn btn-play btn-sm" type="button" data-action="epic-claim" data-id="${esc(game.id)}"${busy ? ' disabled' : ''}>Claim</button>`;
    } else if (av.state === 'not_free') {
      pill = `<span class="pill warn" title="${esc(av.detail || '')}"><span class="dot"></span>Not free</span>`;
    } else if (av.state === 'upcoming') {
      pill = '<span class="pill versions"><span class="dot"></span>Upcoming</span>';
    } else {
      pill = `<span class="pill warn" title="${esc(av.detail || '')}"><span class="dot"></span>Unavailable</span>`;
    }
    const store = game.url
      ? `<button class="btn btn-glass btn-sm" type="button" data-action="open-link" data-url="${esc(game.url)}">${svg('external')}Store page</button>`
      : '';
    return `<div class="free-row">`
      + `<div class="free-cover" style="--lc:${esc(lcInfo('epic').color)}">${bg}<span class="free-cover-letter">${esc(firstLetter(title))}</span></div>`
      + `<div class="free-info"><div class="free-title">${esc(title)}</div><div class="free-meta">${epicFreeGameMeta(game, upcoming)}</div></div>`
      + `<div class="free-actions">${pill}${store}${claim}</div>`
      + '</div>';
  }

  function epicFreeSettingsHtml() {
    const ef = (GV.state && GV.state.epicFree) || {};
    const busy = Boolean(ef.busy);
    let html = '';
    if (!ef.connected) {
      html += `<div class="status-line">${svg('sparkles')}<span>Connect Epic Games to claim the free games Epic gives away each week. Riftline uses the Epic Games Launcher sign-in on this PC.</span></div>`
        + `<div class="key-actions"><button class="btn btn-play btn-sm" type="button" data-action="epic-connect"${busy ? ' disabled' : ''}>${svg('sparkles')}${busy ? 'Connecting...' : 'Connect Epic account'}</button></div>`;
    } else {
      const checked = ef.lastChecked ? `Last checked ${timeAgo(ef.lastChecked)}` : 'Not checked yet';
      html += `<div class="status-line ok">${svg('check')}<span>Connected as ${esc(ef.accountName || 'Epic player')} · ${esc(ef.country || 'US')} · ${esc(checked)}</span></div>`
        + `<div class="toggle-row"><div><div class="tr-title">Claim free games automatically</div><div class="tr-sub">Check Epic's free games at startup and periodically, and claim the ones you do not own yet.</div></div>`
        + `<button class="switch${ef.autoClaim ? ' on' : ''}" type="button" role="switch" aria-checked="${ef.autoClaim ? 'true' : 'false'}" aria-label="Claim free games automatically" data-action="epic-toggle-auto"${busy ? ' disabled' : ''}></button></div>`
        + `<div class="key-actions"><button class="btn btn-play btn-sm" type="button" data-action="open-epic-free">${svg('sparkles')}Open free games</button>`
        + `<button class="btn btn-glass btn-sm" type="button" data-action="epic-check"${busy ? ' disabled' : ''}>${svg('refresh')}${busy ? 'Working...' : 'Check now'}</button>`
        + `<button class="btn btn-ghost btn-sm" type="button" data-action="epic-disconnect"${busy ? ' disabled' : ''}>${svg('x')}Disconnect</button></div>`;
    }
    if (ef.lastError) html += `<div class="status-line err">${svg('alert')}<span>${esc(ef.lastError)}</span></div>`;
    return html;
  }

  function renderEpicFreeModal() {
    const root = $('#modal-root');
    const ef = (GV.state && GV.state.epicFree) || {};
    const entries = Array.isArray(ef.entries) ? ef.entries : [];
    const upcoming = Array.isArray(ef.upcoming) ? ef.upcoming : [];
    const busy = Boolean(ef.busy);
    const claimable = entries.filter((e) => e.availability && e.availability.state === 'claimable').length;
    const checked = ef.lastChecked ? `Last checked ${timeAgo(ef.lastChecked)}` : 'Not checked yet';

    let body;
    if (!ef.connected) {
      body = '<div class="free-connect glass-card">'
        + `<div class="empty-orb">${svg('sparkles')}</div>`
        + '<h3 class="empty-title">Connect Epic Games</h3>'
        + '<p class="empty-text">Claim the games Epic gives away each week. Riftline uses the Epic Games Launcher sign-in already on this PC and never sees your password.</p>'
        + `<button class="btn btn-play" type="button" data-action="epic-connect"${busy ? ' disabled' : ''}>${svg('sparkles')}${busy ? 'Connecting...' : 'Connect Epic account'}</button>`
        + '<div class="hint">Open Epic Games Launcher once and sign in, then connect here. Your Epic session is encrypted and stored only on this PC.</div>'
        + (ef.lastError ? `<div class="status-line err">${svg('alert')}<span>${esc(ef.lastError)}</span></div>` : '')
        + '</div>';
    } else {
      const activeRows = entries.length
        ? entries.map((e) => epicFreeRowHTML(e, false, busy)).join('')
        : `<div class="free-empty">${busy ? 'Checking the Epic Games Store...' : 'No free games right now.'}</div>`;
      const upcomingRows = upcoming.length
        ? `<div class="free-section-label card-label">Upcoming</div>${upcoming.map((g) => epicFreeRowHTML(g, true, busy)).join('')}`
        : '';
      body = '<div class="free-account-row">'
        + '<div class="free-account-meta">'
        + `<div class="free-account-name">${esc(ef.accountName || 'Epic player')}</div>`
        + `<div class="free-account-sub">${esc(ef.country || 'US')} · ${esc(checked)}</div>`
        + '</div>'
        + '<div class="free-hero-actions">'
        + `<button class="btn btn-glass btn-sm" type="button" data-action="epic-check"${busy ? ' disabled' : ''}>${svg('refresh')}Check now</button>`
        + `<button class="btn btn-play btn-sm" type="button" data-action="epic-claim-all"${busy || claimable === 0 ? ' disabled' : ''}>${svg('sparkles')}Claim all${claimable ? ` (${claimable})` : ''}</button>`
        + '</div></div>'
        + `<div class="glass-card free-toggle-card"><div class="toggle-row"><div><div class="tr-title">Claim free games automatically</div>`
        + '<div class="tr-sub">Riftline checks Epic Games Store free games at startup and periodically, and claims the ones you do not own yet. Some offers may still ask you to finish in the store.</div></div>'
        + `<button class="switch${ef.autoClaim ? ' on' : ''}" type="button" role="switch" aria-checked="${ef.autoClaim ? 'true' : 'false'}" aria-label="Claim free games automatically" data-action="epic-toggle-auto"${busy ? ' disabled' : ''}></button></div></div>`
        + (busy ? `<div class="status-line"><span class="spinner sm"></span><span>Working with Epic Games...</span></div>` : '')
        + (ef.lastError ? `<div class="status-line err">${svg('alert')}<span>${esc(ef.lastError)}</span></div>` : '')
        + `<div class="glass-card free-list-card"><div class="card-head"><span class="card-label">Free now</span><span class="card-hint">${entries.length} ${plural(entries.length, 'offer')}</span></div>`
        + `<div class="free-list">${activeRows}</div>${upcomingRows}</div>`
        + '<div class="hint">Claims use Epic\'s own free purchase API. If Epic asks for checkout or a captcha, finish that claim on the store page.</div>'
        + `<div class="key-actions"><button class="btn btn-ghost btn-sm" type="button" data-action="epic-disconnect"${busy ? ' disabled' : ''}>${svg('x')}Disconnect Epic account</button></div>`;
    }

    root.innerHTML = '<div class="overlay modal-overlay" data-action="backdrop">'
      + '<div class="modal epic-free-modal glass-modal" role="dialog" aria-modal="true" aria-label="Epic free games" tabindex="-1">'
      + `<button class="modal-close" type="button" data-action="close-modal" aria-label="Close">${svg('x')}</button>`
      + '<div class="modal-head"><span class="modal-kicker">Epic Games Store</span><h2>Free games</h2><p>Claim the games Epic gives away each week, or let Riftline claim them for you automatically.</p></div>'
      + `<div class="modal-scroll"><div class="epic-free-body">${body}</div></div>`
      + '</div></div>';
  }

  /* ================================================================== */
  /*  Installing / download progress modal                               */
  /* ================================================================== */

  /** Updates the open detail modal's install bits without rebuilding its note editor. */
  function refreshInstallModalUI() {
    const ui = GV.ui;
    if (ui.modal !== 'detail') return;
    const g = GV.currentDetailGame();
    if (!g) return;
    const root = $('#modal-root');
    if (!root) return;
    const inst = installForGame(g);
    const pct = inst ? installPercent(inst) : null;

    const badges = root.querySelector('.detail-badges');
    if (badges) {
      const pill = badges.querySelector('.pill.installing');
      if (inst) {
        const html = `<span class="pill installing"><span class="spinner xs"></span>${esc(installStatusLabel(inst))}${pct != null ? ` ${pct}%` : ''}</span>`;
        if (pill) pill.outerHTML = html;
        else badges.insertAdjacentHTML('afterbegin', html);
      } else if (pill) {
        pill.remove();
        if (!badges.querySelector('.pill.good, .pill.warn')) {
          badges.insertAdjacentHTML('afterbegin', g.installed
            ? '<span class="pill good"><span class="dot"></span>Installed</span>'
            : `<span class="pill warn"><span class="dot"></span>${g.custom ? 'File missing' : 'Not installed'}</span>`);
        }
      }
    }

    const actions = root.querySelector('.detail-actions');
    if (actions) {
      const btn = actions.querySelector(':scope > .btn');
      if (inst) {
        if (btn && btn.classList.contains('btn-installing')) {
          btn.style.setProperty('--p', `${pct != null ? pct : 0}%`);
          const label = btn.querySelector('span');
          if (label) label.textContent = pct != null ? `${inst.status === 'paused' ? 'Paused' : 'Installing'} · ${pct}%` : installStatusLabel(inst);
          const ico = btn.querySelector('svg');
          if (ico) ico.outerHTML = svg(inst.status === 'paused' ? 'pause' : 'download');
        } else if (btn) {
          btn.outerHTML = detailMainActionHTML(g, inst);
        }
      } else if (btn && btn.classList.contains('btn-installing')) {
        btn.outerHTML = detailMainActionHTML(g, null);
      }

      let box = root.querySelector('.detail-install-box');
      if (inst) {
        if (!box) {
          box = document.createElement('div');
          box.className = 'detail-install-box';
          actions.insertAdjacentElement('afterend', box);
        }
        box.innerHTML = GV.installMiniHTML(inst);
      } else if (box) {
        box.remove();
      }
    }

    const statVals = root.querySelectorAll('.detail-stats .stat .stat-v');
    if (statVals.length >= 6) {
      statVals[5].textContent = inst
        ? `${installStatusLabel(inst)}${pct != null ? ` ${pct}%` : ''}`
        : (g.installed ? 'Installed' : 'Not installed');
    }
  }
  GV.refreshInstallModalUI = refreshInstallModalUI;

  function installCardHTML(item) {
    const game = item.gameId ? GV.mergedGameForId(item.gameId) : null;
    const lc = lcInfo((game && game.launcher) || item.launcher);
    const title = item.title || (game && game.title) || 'Unknown game';
    const pct = installPercent(item);
    const status = installStatusLabel(item);
    const sentence = installStatusSentence(item);
    const metrics = [];
    if (item.totalBytes > 0 && item.doneBytes != null) metrics.push(`${fmtBytes(item.doneBytes)} of ${fmtBytes(item.totalBytes)}`);
    else if (item.totalBytes > 0) metrics.push(fmtBytes(item.totalBytes));
    else if (item.doneBytes > 0) metrics.push(fmtBytes(item.doneBytes));
    if (item.speedBps > 0) metrics.push(fmtSpeed(item.speedBps));
    const eta = installEtaText(item);
    if (eta && item.status !== 'waiting') metrics.push(eta);
    const paused = item.status === 'paused';
    const openLabel = paused ? 'Resume in launcher' : (item.status === 'waiting' ? 'Open launcher' : 'Manage in launcher');
    return `<article class="install-card glass-card" data-install-key="${esc(item.key || '')}">`
      + `<div class="install-art" style="--lc:${esc(lc.color)}">${artFallback({ title, launcher: item.launcher }, lc, false)}${game ? `<img data-img="cover" data-id="${esc(game.id)}" alt="" draggable="false">` : ''}</div>`
      + '<div class="install-main">'
      + '<div class="install-top">'
      + `<div class="install-title-wrap"><h3 class="install-title">${esc(title)}</h3>`
      + `<div class="install-status ${esc(item.status || '')}"><span class="install-pulse${paused ? ' paused' : ''}"></span>${esc(status)}</div></div>`
      + `<div class="install-pct">${pct != null ? `${pct}%` : '<span class="spinner sm"></span>'}</div>`
      + '</div>'
      + GV.installProgressHTML(item, 'install-card-progress')
      + (metrics.length ? `<div class="install-meta">${metrics.map((m) => `<span>${esc(m)}</span>`).join('')}</div>` : '')
      + (sentence ? `<div class="install-note">${esc(sentence)}</div>` : '')
      + '<div class="install-actions">'
      + (game ? `<button class="btn btn-glass btn-sm" type="button" data-action="detail" data-id="${esc(game.id)}">${svg('info')}View game</button>` : '')
      + `<button class="btn btn-ghost btn-sm" type="button" data-action="install-open-launcher" data-key="${esc(item.key || '')}">${svg('external')}${esc(openLabel)}</button>`
      + (item.canDismiss ? `<button class="btn btn-ghost btn-sm" type="button" data-action="install-dismiss" data-key="${esc(item.key || '')}">${svg('x')}Dismiss</button>` : '')
      + '</div></div></article>';
  }

  function installDoneHTML(item) {
    const game = item.gameId ? GV.mergedGameForId(item.gameId) : null;
    const title = item.title || (game && game.title) || 'Game';
    return `<div class="install-done glass-card">`
      + `<span class="install-done-ico">${svg('check')}</span>`
      + `<div class="install-done-meta"><b>${esc(title)}</b><span>Installed ${esc(timeAgo(item.completedAt))}</span></div>`
      + (game ? `<button class="btn btn-glass btn-sm" type="button" data-action="detail" data-id="${esc(game.id)}">View game</button>` : '')
      + '</div>';
  }

  function renderInstallsModal() {
    const root = $('#modal-root');
    const items = installItems();
    const completed = installCompleted();
    const sum = installSummary();
    let body = '';
    if (!items.length) {
      body += '<div class="installs-empty glass-card">'
        + `<div class="empty-orb">${svg('download')}</div>`
        + '<h3 class="empty-title">Nothing is installing right now</h3>'
        + '<p class="empty-text">Start an install from any game in your library. Live progress, speed and time remaining will appear here.</p>'
        + '</div>';
    } else {
      const parts = [];
      if (sum.percent != null) parts.push(`${sum.percent}% ${sum.partial ? "of known sizes" : "overall"}`);
      if (sum.etaSeconds) parts.push(fmtEta(sum.etaSeconds));
      if (sum.paused) parts.push(`${sum.paused} paused`);
      if (sum.waiting) parts.push(`${sum.waiting} waiting`);
      body += `<div class="installs-summary"><span>${items.length} ${plural(items.length, 'install')} in progress</span><span>${esc(parts.join(' · '))}</span></div>`;
      body += `<div class="install-cards">${items.map(installCardHTML).join('')}</div>`;
    }
    if (completed.length) {
      body += `<div class="install-done-head card-label">Just finished</div>${completed.slice().reverse().map(installDoneHTML).join('')}`;
    }
    body += '<div class="hint installs-hint">Progress is read from each launcher\'s own install state. Riftline only tracks it and never modifies your game files.</div>';
    root.innerHTML = '<div class="overlay modal-overlay" data-action="backdrop">'
      + '<div class="modal installs-modal glass-modal" role="dialog" aria-modal="true" aria-label="Installing games" tabindex="-1">'
      + `<button class="modal-close" type="button" data-action="close-modal" aria-label="Close">${svg('x')}</button>`
      + '<div class="modal-head"><span class="modal-kicker">Download queue</span><h2>Installing</h2><p>Live progress for games installing on this PC — size, speed and time remaining.</p></div>'
      + `<div class="modal-scroll"><div class="installs-body">${body}</div></div>`
      + '</div></div>';
  }

  /* ================================================================== */
  /*  Screenshot viewer                                                  */
  /* ================================================================== */

  function openShot(id, index) {
    const g = GV.mergedGameForId(id);
    if (!g) return;
    const d = GV.ui.details[g.id];
    const shots = d && Array.isArray(d.screenshots) ? d.screenshots : [];
    if (!shots.length) return;
    const returnTo = GV.ui.modal === 'detail' ? 'detail' : null;
    const returnId = returnTo ? g.id : null;
    const idx = Math.max(0, Math.min(shots.length - 1, Number(index) || 0));
    GV.ui.modal = 'shot';
    GV.ui.shot = { id: g.id, urls: shots, index: idx, returnTo, returnId };
    renderModal();
  }

  function renderShotModal() {
    const root = $('#modal-root');
    const shot = GV.ui.shot;
    if (!shot || !shot.urls || !shot.urls.length) { closeModal(); return; }
    const idx = Math.max(0, Math.min(shot.urls.length - 1, shot.index));
    shot.index = idx;
    const url = shot.urls[idx];
    root.innerHTML = '<div class="overlay shot-overlay" data-action="backdrop">'
      + '<div class="shot-viewer" role="dialog" aria-modal="true" aria-label="Screenshot viewer" tabindex="-1">'
      + `<button class="modal-close shot-close" type="button" data-action="close-modal" aria-label="Close">${svg('x')}</button>`
      + `<button class="shot-nav prev" type="button" data-action="shot-prev" aria-label="Previous screenshot"${idx <= 0 ? ' disabled' : ''}>${svg('arrowLeft')}</button>`
      + `<div class="shot-stage"><img src="${esc(url)}" alt="Screenshot ${idx + 1} of ${shot.urls.length}" draggable="false" referrerpolicy="no-referrer"></div>`
      + `<button class="shot-nav next" type="button" data-action="shot-next" aria-label="Next screenshot"${idx >= shot.urls.length - 1 ? ' disabled' : ''}>${svg('arrowRight')}</button>`
      + `<div class="shot-cap">${idx + 1} / ${shot.urls.length}</div>`
      + '</div></div>';
  }

  GV.renderModal = renderModal;
  GV.closeModal = closeModal;
  GV.openDetail = openDetail;
  GV.openSettings = openSettings;
  GV.openAdd = openAdd;
  GV.openStats = openStats;
  GV.openInstalls = openInstalls;
  GV.openEpicFree = openEpicFree;
  GV.openPalette = openPalette;
  GV.movePalette = movePalette;
  GV.runPaletteRow = runPaletteRow;
  GV.openShot = openShot;
  GV.updateDetailDynamic = updateDetailDynamic;
  GV.updateSettingsModal = updateSettingsModal;
  GV.renderSettingsModal = renderSettingsModal;
  GV.renderAddModal = renderAddModal;
  GV.fetchDetails = GV.ensureDetails;
})();
