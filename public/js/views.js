/* EyadVault renderer — sidebar, topbar state and main library views. */
(function () {
  'use strict';

  const GV = window.GV;
  const {
    $, svg, esc, fmtBytes, fmtPlaytime, timeAgo, initials, firstLetter, plural,
    lcInfo, launchers, visibleBase, filteredGames, pickHero, recentsList, filterLabel,
    fallbackPosterHTML, hydrateImages, bindAvatars, FILTER_LABELS, NAV_ITEMS,
    LAUNCHER_FALLBACK, encodeURIComponent: _unused,
  } = GV;

  function avatarHTML(name, url, extraCls) {
    const ini = initials(name);
    const img = url ? `<img data-avatar="1" data-src="${esc(url)}" alt="">` : '';
    return `<span class="avatar ${extraCls || ''}"><span>${esc(ini)}</span>${img}</span>`;
  }
  GV.avatarHTML = avatarHTML;

  /* ================================================================== */
  /*  Sidebar                                                            */
  /* ================================================================== */

  function renderSidebar() {
    const el = $('#sidebar');
    if (!el) return;
    const state = GV.state;
    const lib = state && state.library;
    const ui = GV.ui;
    const version = (state && state.version) || '1.0';

    const brand = `<div class="brand"><span class="brand-mark">${svg('logo')}</span>`
      + `<span class="brand-name">EyadVault</span><span class="brand-chip">v${esc(version)}</span></div>`;

    if (!lib) {
      el.innerHTML = brand
        + '<div class="side-scroll"><div class="nav-label">Library</div>'
        + '<div class="nav-empty">Scanning your launchers…</div></div>'
        + '<div class="side-foot"><button class="btn-add" type="button" disabled>' + svg('plus') + 'Add a game</button></div>';
      return;
    }

    const base = visibleBase();
    const counts = { all: base.length, installed: 0, favorites: 0, recent: 0, uninstalled: 0 };
    const launcherCounts = {};
    const customCount = base.filter((g) => g.launcher === 'custom').length;
    for (const g of base) {
      if (g.installed) counts.installed++;
      if (g.favorite) counts.favorites++;
      if (g.lastPlayed) counts.recent++;
      if (!g.installed) counts.uninstalled++;
      launcherCounts[g.launcher] = (launcherCounts[g.launcher] || 0) + 1;
    }

    const navHTML = NAV_ITEMS.map((item) => {
      const active = ui.filter === item.id ? ' active' : '';
      return `<button class="nav-item${active}" type="button" data-action="set-filter" data-filter="${item.id}">`
        + `${svg(item.icon)}<span class="nav-text">${esc(item.label)}</span><span class="count">${counts[item.id]}</span></button>`;
    }).join('');

    let launcherDefs = launchers().filter((l) => launcherCounts[l.id] > 0).map((l) => ({ id: l.id, name: l.name, color: l.color }));
    if (customCount > 0 && !launcherDefs.some((l) => l.id === 'custom')) {
      launcherDefs.push({ id: 'custom', name: LAUNCHER_FALLBACK.custom.name, color: LAUNCHER_FALLBACK.custom.color });
    }
    const launcherHTML = launcherDefs.length
      ? launcherDefs.map((l) => {
          const filter = `launcher:${l.id}`;
          const active = ui.filter === filter ? ' active' : '';
          return `<button class="nav-item launcher${active}" type="button" style="--lc:${l.color}" data-action="set-filter" data-filter="${esc(filter)}">`
            + `<span class="launcher-dot"></span><span class="nav-text">${esc(l.name)}</span><span class="count">${launcherCounts[l.id]}</span></button>`;
        }).join('')
      : '<div class="nav-empty">Launchers will appear here once games are found.</div>';

    // Account card
    const steam = (lib.accounts && lib.accounts.steam) || { accounts: [] };
    const accounts = steam.accounts || [];
    const activeAcct = accounts.find((a) => a.active) || accounts[0] || null;
    const sync = lib.steamSync || {};
    let accountCard;
    if (activeAcct) {
      let subParts;
      if (sync.hasApiKey) subParts = [`Steam · ${sync.ownedCount || 0} owned`];
      else if (sync.ownedCount) subParts = [`Steam · ${sync.ownedCount} games`];
      else subParts = [`Steam · ${accounts.length} ${plural(accounts.length, 'account')}`];
      accountCard = `<button class="account-card" type="button" data-action="open-settings" title="Steam account & settings">`
        + avatarHTML(activeAcct.personaName, activeAcct.avatarUrl)
        + `<span class="account-meta"><span class="account-name">${esc(activeAcct.personaName)}</span>`
        + `<span class="account-sub"><span class="online-dot"></span>${esc(subParts.join(' · '))}</span></span>`
        + `<span class="account-chevron">${svg('chevronRight')}</span></button>`;
    } else {
      accountCard = `<button class="account-card" type="button" data-action="open-settings" title="Connect Steam">`
        + avatarHTML('Steam', '')
        + `<span class="account-meta"><span class="account-name">Connect Steam</span>`
        + `<span class="account-sub"><span class="online-dot off"></span>Link your Steam accounts</span></span>`
        + `<span class="account-chevron">${svg('chevronRight')}</span></button>`;
    }

    el.innerHTML = brand
      + '<div class="side-scroll">'
      + '<div class="nav-label">Library</div>' + navHTML
      + `<div class="nav-label" style="margin-top:18px">Launchers</div>${launcherHTML}`
      + '</div>'
      + `<div class="side-foot"><button class="btn-add" type="button" data-action="open-add">${svg('plus')}Add a game</button>${accountCard}</div>`;
    bindAvatars(el);
  }

  /* ================================================================== */
  /*  Topbar                                                             */
  /* ================================================================== */

  function renderTopbarState() {
    const ui = GV.ui;
    const sort = $('#sort');
    if (sort && sort.value !== ui.sort) sort.value = ui.sort;
    const vg = $('#view-grid');
    const vl = $('#view-list');
    if (vg) vg.classList.toggle('active', ui.view === 'grid');
    if (vl) vl.classList.toggle('active', ui.view === 'list');
    const scanBtn = $('#btn-scan');
    if (scanBtn) {
      scanBtn.classList.toggle('spinning', Boolean(GV.scanning));
      scanBtn.disabled = Boolean(GV.scanning);
    }
    const input = $('#search');
    const clear = $('#search-clear');
    const box = input && input.closest('.searchbox');
    const hasText = Boolean(ui.search);
    if (clear) clear.hidden = !hasText;
    if (box) box.classList.toggle('has-text', hasText);
  }

  /* ================================================================== */
  /*  Hero                                                               */
  /* ================================================================== */

  function heroHTML(g) {
    if (!g) return '';
    const lc = lcInfo(g.launcher);
    const last = Boolean(g.lastPlayed);
    const eyebrow = last ? 'Jump back in' : 'Featured in your vault';
    const chips = [`<span class="mchip"><span class="dot"></span>${esc(lc.name)}</span>`];
    if (g.installed) chips.push(`<span class="mchip">${svg('check')}Installed</span>`);
    else chips.push(`<span class="mchip warn">${svg('archive')}Not installed</span>`);
    if (g.sizeBytes) chips.push(`<span class="mchip">${svg('drive')}${esc(fmtBytes(g.sizeBytes))}</span>`);
    if (g.playtimeMinutes) chips.push(`<span class="mchip">${svg('clock')}${esc(fmtPlaytime(g.playtimeMinutes))} played</span>`);
    else if (g.lastPlayed) chips.push(`<span class="mchip">${svg('clock')}Played ${esc(timeAgo(g.lastPlayed))}</span>`);

    const playIcon = g.installed ? 'play' : (g.canInstall ? 'download' : 'play');
    const playLabel = g.installed ? 'Play now' : (g.canInstall ? 'Install on Steam' : 'Play now');

    return `<section class="hero" style="--lc:${lc.color}" aria-label="Featured game">`
      + `<div class="hero-bg"><img class="hero-art" data-img="hero" data-id="${esc(g.id)}" alt="" draggable="false"></div>`
      + `<div class="hero-fallback"><img data-img="icon" data-id="${esc(g.id)}" data-lazy="1" alt=""><span class="icon-fallback" hidden>${esc(firstLetter(g.title))}</span></div>`
      + '<div class="hero-shade"></div>'
      + '<div class="hero-body">'
      + `<span class="hero-eyebrow"><span class="pulse"></span>${eyebrow}</span>`
      + `<h1 class="hero-title">${esc(g.title)}</h1>`
      + `<div class="hero-meta">${chips.join('')}</div>`
      + '<div class="hero-actions">'
      + `<button class="btn btn-primary" type="button" data-action="play" data-id="${esc(g.id)}">${svg(playIcon, playIcon === 'play' ? 'ico-play' : '')}${playLabel}</button>`
      + `<button class="btn btn-glass" type="button" data-action="detail" data-id="${esc(g.id)}">${svg('info')}Details</button>`
      + `<button class="btn btn-glass btn-heart-icon ${g.favorite ? 'on' : ''}" type="button" data-action="fav" data-id="${esc(g.id)}" title="${g.favorite ? 'Remove from favorites' : 'Add to favorites'}" aria-label="Toggle favorite" aria-pressed="${g.favorite ? 'true' : 'false'}">${svg(g.favorite ? 'heartFill' : 'heart')}</button>`
      + '</div></div></section>';
  }

  /* ================================================================== */
  /*  Recently played rail                                               */
  /* ================================================================== */

  function recentsHTML(list) {
    if (!list || !list.length) return '';
    const cards = list.map((g) => {
      const lc = lcInfo(g.launcher);
      return `<div class="recent-card" role="button" tabindex="0" data-action="detail" data-id="${esc(g.id)}" style="--lc:${lc.color}" aria-label="${esc(g.title)}">`
        + '<span class="rc-bg"></span>'
        + `<img class="rc-img" data-img="cover" data-id="${esc(g.id)}" alt="" draggable="false">`
        + '<span class="rc-shade"></span>'
        + `<span class="rc-body"><span class="rc-title">${esc(g.title)}</span>`
        + `<span class="rc-sub"><span class="dot"></span>${esc(lc.name)} · ${esc(timeAgo(g.lastPlayed))}</span></span>`
        + `<button class="rc-play" type="button" data-action="play" data-id="${esc(g.id)}" title="Play ${esc(g.title)}" aria-label="Play ${esc(g.title)}">${svg('play')}</button>`
        + '</div>';
    }).join('');
    return `<section aria-label="Recently played"><div class="section-head"><h2 class="sec-title">Recently played</h2><span class="sec-sub">Pick up where you left off</span></div>`
      + `<div class="recents">${cards}</div></section>`;
  }

  /* ================================================================== */
  /*  Poster + list cards                                                */
  /* ================================================================== */

  function playActionIcon(g) {
    return g.installed || !g.canInstall ? 'play' : 'download';
  }

  function subLine(g) {
    if (!g.installed) return 'Not installed';
    const bits = [];
    if (g.playtimeMinutes) bits.push(`${fmtPlaytime(g.playtimeMinutes)} played`);
    else if (g.sizeBytes) bits.push(fmtBytes(g.sizeBytes));
    else bits.push('Installed');
    return bits.join(' · ');
  }

  function posterCardHTML(g) {
    const lc = lcInfo(g.launcher);
    const icon = playActionIcon(g);
    const label = g.installed ? `Play ${g.title}` : (g.canInstall ? `Install ${g.title}` : `Play ${g.title}`);
    return `<div class="poster-card${g.installed ? '' : ' is-uninstalled'}" tabindex="0" role="button" data-action="detail" data-id="${esc(g.id)}" style="--lc:${lc.color}" aria-label="${esc(g.title)}">`
      + `<div class="poster-media"><img class="poster-img" data-img="cover" data-id="${esc(g.id)}" alt="" draggable="false">${fallbackPosterHTML(g, lc)}</div>`
      + '<div class="poster-shade"></div>'
      + `<div class="poster-info"><div class="poster-name">${esc(g.title)}</div>`
      + `<div class="poster-sub"><span class="dot"></span>${esc(subLine(g))}</div></div>`
      + `<div class="poster-badge"><span class="dot"></span>${esc(lc.name)}</div>`
      + `<button class="poster-fav${g.favorite ? ' is-fav' : ''}" type="button" data-action="fav" data-id="${esc(g.id)}" title="${g.favorite ? 'Remove from favorites' : 'Add to favorites'}" aria-label="Toggle favorite" aria-pressed="${g.favorite ? 'true' : 'false'}">${svg(g.favorite ? 'heartFill' : 'heart')}</button>`
      + `<button class="poster-play" type="button" data-action="play" data-id="${esc(g.id)}" title="${esc(label)}" aria-label="${esc(label)}">${svg(icon, icon === 'play' ? 'ico-play' : '')}</button>`
      + '</div>';
  }

  function listRowHTML(g) {
    const lc = lcInfo(g.launcher);
    const icon = playActionIcon(g);
    const label = g.installed ? `Play ${g.title}` : (g.canInstall ? `Install ${g.title}` : `Play ${g.title}`);
    const playtime = g.playtimeMinutes ? fmtPlaytime(g.playtimeMinutes) : '—';
    const lastPlayed = g.lastPlayed ? timeAgo(g.lastPlayed) : 'Never';
    const size = g.sizeBytes ? fmtBytes(g.sizeBytes) : '—';
    return `<div class="list-row${g.installed ? '' : ' is-uninstalled'}" tabindex="0" role="button" data-action="detail" data-id="${esc(g.id)}" style="--lc:${lc.color}" aria-label="${esc(g.title)}">`
      + `<div class="list-thumb"><img class="thumb-img" data-img="cover" data-id="${esc(g.id)}" alt="" draggable="false">`
      + `<img class="thumb-icon" data-img="icon" data-id="${esc(g.id)}" data-lazy="1" alt=""><span class="thumb-letter icon-fallback">${esc(firstLetter(g.title))}</span></div>`
      + `<div class="list-main"><div class="list-name">${esc(g.title)}</div>`
      + `<div class="list-sub"><span class="dot"></span>${esc(lc.name)}${g.installed ? '' : ' · Not installed'}</div></div>`
      + '<div class="list-facts">'
      + `<div class="list-fact"><b>Playtime</b><span>${esc(playtime)}</span></div>`
      + `<div class="list-fact"><b>Last played</b><span>${esc(lastPlayed)}</span></div>`
      + `<div class="list-fact"><b>Size</b><span>${esc(size)}</span></div>`
      + '</div>'
      + '<div class="list-actions">'
      + `<button class="row-btn${g.favorite ? ' fav-on' : ''}" type="button" data-action="fav" data-id="${esc(g.id)}" title="Toggle favorite" aria-label="Toggle favorite">${svg(g.favorite ? 'heartFill' : 'heart')}</button>`
      + `<button class="row-btn play" type="button" data-action="play" data-id="${esc(g.id)}" title="${esc(label)}" aria-label="${esc(label)}">${svg(icon, icon === 'play' ? 'ico-play' : '')}</button>`
      + '</div></div>';
  }

  /* ================================================================== */
  /*  Main content                                                       */
  /* ================================================================== */

  function skeletonHTML() {
    const seeds = Array.from({ length: 10 }, () => '<div class="skel" style="aspect-ratio:2/3"></div>').join('');
    return '<div class="content-inner">'
      + '<div class="scan-banner"><span class="spinner"></span><span>Scanning your launchers for games…</span></div>'
      + '<div class="skel skel-hero"></div>'
      + '<div class="section-head"><div class="skel skel-line" style="width:170px;height:16px"></div></div>'
      + `<div class="grid">${seeds}</div></div>`;
  }

  function emptyVaultHTML() {
    return '<div class="content-inner"><div class="empty" style="padding:88px 24px 92px">'
      + `<div class="empty-ico">${svg('library')}</div>`
      + '<h2 class="empty-title">Your vault is waiting</h2>'
      + '<p class="empty-text">We couldn’t find any installed games yet. Add a game or shortcut by hand, or rescan after installing something new. Launchers like Steam, Epic Games, Xbox and Battle.net are detected automatically.</p>'
      + '<div class="empty-actions">'
      + `<button class="btn btn-primary" type="button" data-action="open-add">${svg('plus')}Add a game</button>`
      + `<button class="btn btn-glass" type="button" data-action="rescan">${svg('refresh')}Scan again</button>`
      + `<button class="btn btn-ghost" type="button" data-action="open-settings">${svg('settings')}Settings</button>`
      + '</div></div></div>';
  }

  function emptyFilterHTML(query) {
    const ui = GV.ui;
    const base = visibleBase();
    let icon = 'library';
    let title = 'Nothing here yet';
    let text = 'Try another filter or add more games to your vault.';
    if (query) {
      icon = 'search';
      title = 'No games match your search';
      text = `Nothing in your vault matches “${query}”. Try a shorter name or a different spelling.`;
    } else if (ui.filter === 'favorites') {
      icon = 'heart';
      title = 'No favorites yet';
      text = 'Tap the heart on any game to pin it here for quick access.';
    } else if (ui.filter === 'recent') {
      icon = 'clock';
      title = 'Nothing played yet';
      text = 'Games you launch through EyadVault — or that Steam reports as recently played — will show up here.';
    } else if (ui.filter === 'uninstalled') {
      icon = 'archive';
      title = 'Nothing waiting to be installed';
      text = 'Every game from your Steam library that isn’t installed shows up here. Add a Steam Web API key in Settings for exact account ownership.';
    } else if (ui.filter === 'installed') {
      icon = 'drive';
      title = 'No installed games found';
      text = 'None of the games in your vault are installed right now. Check the Not installed tab or rescan.';
    } else if (typeof ui.filter === 'string' && ui.filter.startsWith('launcher:')) {
      icon = 'library';
      const name = filterLabel(ui.filter);
      title = `No ${name} games yet`;
      text = 'Installed games from this launcher will show up here automatically after a scan.';
      if (base.length) text = 'No games from this launcher are in your vault yet.';
    }
    const actions = [];
    if (query) actions.push(`<button class="btn btn-glass btn-sm" type="button" data-action="clear-search">${svg('x')}Clear search</button>`);
    if (ui.filter !== 'all' || query) actions.push('<button class="btn btn-ghost btn-sm" type="button" data-action="show-all">Show all games</button>');
    if (!query && base.length === 0) actions.push(`<button class="btn btn-primary btn-sm" type="button" data-action="open-add">${svg('plus')}Add a game</button>`);
    return '<div class="empty">'
      + `<div class="empty-ico">${svg(icon)}</div>`
      + `<h3 class="empty-title">${esc(title)}</h3>`
      + `<p class="empty-text">${esc(text)}</p>`
      + (actions.length ? `<div class="empty-actions">${actions.join('')}</div>` : '')
      + '</div>';
  }

  function renderContent() {
    const content = $('#content');
    if (!content) return;
    const state = GV.state;
    const lib = state && state.library;
    if (!lib) {
      content.innerHTML = skeletonHTML();
      return;
    }

    const ui = GV.ui;
    const base = visibleBase();
    if (!base.length) {
      content.innerHTML = emptyVaultHTML();
      return;
    }

    const games = filteredGames();
    const q = ui.search.trim();
    const showHero = !q && (ui.filter === 'all' || ui.filter === 'recent');
    const hero = showHero ? heroHTML(pickHero()) : '';
    const recents = showHero && ui.filter === 'all' ? recentsHTML(recentsList()) : '';

    const heading = q ? `Results for “${q}”` : filterLabel(ui.filter);
    let sub;
    const installedCount = base.filter((g) => g.installed).length;
    const notInstalledCount = base.filter((g) => !g.installed).length;
    if (q) {
      sub = `${games.length} ${plural(games.length, 'result')}`;
    } else if (ui.filter === 'all') {
      sub = `${base.length} ${plural(base.length, 'game')} · ${installedCount} installed`
        + (notInstalledCount ? ` · ${notInstalledCount} not installed` : '');
    } else if (ui.filter === 'installed') {
      const bytes = games.reduce((s, g) => s + (g.sizeBytes || 0), 0);
      sub = `${games.length} ${plural(games.length, 'game')}${bytes ? ` · ${fmtBytes(bytes)}` : ''}`;
    } else if (ui.filter === 'favorites') {
      sub = `${games.length} ${plural(games.length, 'favorite')}`;
    } else if (ui.filter === 'recent') {
      sub = `${games.length} ${plural(games.length, 'game')} played`;
    } else if (ui.filter === 'uninstalled') {
      sub = `${games.length} ${plural(games.length, 'game')} in your Steam library`;
    } else {
      sub = `${games.length} ${plural(games.length, 'game')}`;
    }

    let body;
    if (!games.length) {
      body = emptyFilterHTML(q);
    } else if (ui.view === 'list') {
      body = `<div class="list">${games.map(listRowHTML).join('')}</div>`;
    } else {
      body = `<div class="grid">${games.map(posterCardHTML).join('')}</div>`;
    }

    content.innerHTML = '<div class="content-inner">'
      + hero + recents
      + '<section aria-label="Library">'
      + `<div class="lib-head"><div class="lib-title-wrap"><h2 class="lib-title">${esc(heading)}</h2><span class="lib-sub">${esc(sub)}</span></div></div>`
      + body
      + '</section></div>';

    hydrateImages(content);
  }

  GV.renderSidebar = renderSidebar;
  GV.renderTopbarState = renderTopbarState;
  GV.renderContent = renderContent;
})();
