/* EyadVault renderer - sidebar, topbar state and library views. */
(function () {
  'use strict';

  const GV = window.GV;
  const {
    $, $$, svg, esc, fmtBytes, fmtPlaytime, fmtTotalPlaytime, timeAgo, fmtDateTime, todayLabel, initials,
    firstLetter, plural, lcInfo, installLabel, visibleBase, filteredGames, pickHero, sortList,
    filterLabel, hydrateImages, bindAvatars, NAV_ITEMS, imgSrc, ensureDetails, gameNote,
    titleKey, mergedGameForKey, mergedGameForId,
    fmtEta, installItems, installForGame, installStatusLabel, installPercent, installEtaText,
    installSummary, installStatusSentence, installMetricsText,
  } = GV;

  function avatarHTML(name, url, extraCls) {
    const ini = initials(name);
    const img = url ? `<img data-avatar="1" data-src="${esc(url)}" alt="">` : '';
    return `<span class="avatar ${extraCls || ''}"><span>${esc(ini)}</span>${img}</span>`;
  }
  GV.avatarHTML = avatarHTML;

  function gameKeyOf(g) {
    return (g && (g.groupKey || titleKey(g.title))) || '';
  }

  function noteValueFor(g) {
    const key = gameKeyOf(g);
    const drafts = GV.ui.noteDrafts;
    if (Object.prototype.hasOwnProperty.call(drafts, key)) return drafts[key];
    return gameNote(g);
  }

  function artFallbackHTML(g, lc, withTitle) {
    const color = (lc || lcInfo(g.launcher)).color;
    return `<span class="pf" style="--lc:${esc(color)}"><span class="pf-glow"></span>`
      + `<span class="pf-letter">${esc(firstLetter(g.title))}</span>`
      + (withTitle ? `<span class="pf-bottom"><span class="pf-title">${esc(g.title)}</span></span>` : '')
      + '</span>';
  }
  GV.artFallbackHTML = artFallbackHTML;

  /* ================================================================== */
  /*  Install progress pieces                                            */
  /* ================================================================== */

  function installLabelForPill(item) {
    if (!item) return '';
    const pct = installPercent(item);
    if (item.status === 'waiting') return 'Waiting';
    if (item.status === 'paused') return pct != null ? `Paused ${pct}%` : 'Paused';
    if (pct != null) return `${installStatusLabel(item)} ${pct}%`;
    return installStatusLabel(item);
  }
  GV.installLabelForPill = installLabelForPill;

  function installProgressHTML(item, extraClass) {
    const pct = installPercent(item);
    const paused = item && item.status === 'paused';
    return `<div class="install-progress${pct == null ? ' indeterminate' : ''}${paused ? ' paused' : ''}${extraClass ? ` ${extraClass}` : ''}" role="progressbar" aria-valuemin="0" aria-valuemax="100"${pct != null ? ` aria-valuenow="${pct}"` : ''}>`
      + `<span style="width:${pct != null ? pct : 35}%"></span></div>`;
  }
  GV.installProgressHTML = installProgressHTML;

  function installMiniHTML(item) {
    if (!item) return '';
    const pct = installPercent(item);
    const status = installStatusLabel(item);
    const sentence = installStatusSentence(item);
    const metrics = installMetricsText(item);
    const paused = item.status === 'paused';
    return `<div class="install-mini" data-install-key="${esc(item.key || '')}">`
      + '<div class="install-mini-head">'
      + `<span class="install-live"><span class="install-pulse${paused ? ' paused' : ''}"></span>${esc(status)}</span>`
      + `<span class="install-mini-pct">${pct != null ? `${pct}%` : '<span class="spinner sm"></span>'}</span>`
      + '</div>'
      + installProgressHTML(item)
      + ((metrics || sentence)
        ? `<div class="install-mini-foot">${metrics ? `<span>${esc(metrics)}</span>` : ''}${sentence ? `<span class="install-hint">${esc(sentence)}</span>` : ''}</div>`
        : '')
      + '</div>';
  }
  GV.installMiniHTML = installMiniHTML;

  function installStripData() {
    const items = installItems();
    if (!items.length) return null;
    const sum = installSummary();
    const pct = sum.percent;
    const eta = sum.etaSeconds ? fmtEta(sum.etaSeconds) : '';
    const names = items.slice(0, 3).map((it) => {
      const p = installPercent(it);
      const bit = it.status === 'waiting'
        ? 'Waiting'
        : it.status === 'paused'
          ? (p != null ? `${p}% paused` : 'Paused')
          : p != null ? `${p}%` : installStatusLabel(it);
      return `${it.title || 'Game'} ${bit}`;
    }).join('  \u2022  ');
    const title = items.length === 1 ? (items[0].title || 'Installing') : `${items.length} games installing`;
    const detailBits = [];
    if (items.length === 1) {
      detailBits.push(installStatusLabel(items[0]));
      if (pct != null) detailBits.push(`${pct}%`);
      if (eta) detailBits.push(eta);
    } else {
      if (pct != null) detailBits.push(`${pct}% overall`);
      if (eta) detailBits.push(eta);
      if (sum.paused) detailBits.push(`${sum.paused} paused`);
      if (sum.waiting) detailBits.push(`${sum.waiting} waiting`);
    }
    return {
      items,
      sum,
      pct,
      title,
      detail: detailBits.join(' \u00B7 '),
      sub: `${names}${items.length > 3 ? `   +${items.length - 3} more` : ''}`,
    };
  }

  function installStripHTML() {
    const data = installStripData();
    if (!data) return '';
    const { items, sum, pct } = data;
    return '<section class="install-strip glass-card" aria-label="Installing games">'
      + `<span class="install-strip-ico${sum.paused && !sum.active ? ' paused' : ''}">${svg('download')}</span>`
      + '<div class="install-strip-main">'
      + `<div class="install-strip-head"><strong>${esc(data.title)}</strong><span>${esc(data.detail)}</span></div>`
      + installProgressHTML({ progress: sum.percent != null ? sum.percent / 100 : null, status: items.length && sum.paused === items.length ? 'paused' : '' })
      + `<div class="install-strip-sub">${esc(data.sub)}</div>`
      + '</div>'
      + `<button class="btn btn-glass btn-sm install-strip-btn" type="button" data-action="open-installs">${svg('arrowRight')}View progress</button>`
      + '</section>';
  }
  GV.installStripHTML = installStripHTML;

  function renderInstallPill() {
    const btn = $('#btn-installs');
    if (!btn) return;
    const items = installItems();
    if (!items.length) {
      btn.hidden = true;
      btn.innerHTML = '';
      btn.removeAttribute('title');
      return;
    }
    const sum = installSummary();
    btn.hidden = false;
    let label;
    let detail;
    if (items.length === 1) {
      const it = items[0];
      label = it.title || 'Installing';
      const pct = installPercent(it);
      const eta = installEtaText(it);
      const status = installStatusLabel(it);
      detail = pct != null
        ? `${pct}%${eta && eta !== status ? ` \u00B7 ${eta}` : ''}`
        : (eta || status);
    } else {
      label = `${items.length} installing`;
      const parts = [];
      if (sum.percent != null) parts.push(`${sum.percent}%`);
      if (sum.etaSeconds) parts.push(fmtEta(sum.etaSeconds));
      detail = parts.join(' \u00B7 ') || `${sum.count} in progress`;
    }
    btn.innerHTML = `<span class="ip-ico">${svg('download')}</span>`
      + `<span class="ip-text"><span class="ip-label">${esc(label)}</span><span class="ip-detail">${esc(detail)}</span></span>`
      + `<span class="ip-bar" aria-hidden="true"><span style="width:${sum.percent != null ? sum.percent : 35}%"></span></span>`;
    btn.classList.toggle('indeterminate', sum.percent == null);
    btn.title = items.length === 1
      ? `${label} - ${installStatusLabel(items[0])}${items[0].etaSeconds ? ` - ${fmtEta(items[0].etaSeconds)}` : ''}`
      : `${items.length} installs in progress`;
  }

  /* ================================================================== */
  /*  Ambient background                                                 */
  /* ================================================================== */

  let ambientId = '';
  let ambientHasArt = true;

  function updateAmbient(game) {
    const wrap = $('#ambient');
    const img = $('#ambient-img');
    if (!wrap || !img) return;
    if (!game || !game.id) {
      ambientId = '';
      wrap.classList.remove('has-art');
      return;
    }
    const key = `${game.id}|${game.launcher || ''}`;
    if (ambientId === key) return;
    ambientId = key;
    ambientHasArt = false;
    wrap.classList.remove('has-art');
    const attempt = (kind, fallbackKind) => {
      img.onload = () => {
        if (ambientId !== key) return;
        ambientHasArt = true;
        wrap.classList.add('has-art');
      };
      img.onerror = () => {
        if (ambientId !== key) return;
        if (fallbackKind) attempt(fallbackKind, null);
        else wrap.classList.remove('has-art');
      };
      img.src = imgSrc(game.id, kind);
    };
    attempt('hero', 'art');
  }
  GV.updateAmbient = updateAmbient;
  GV.ambientReady = () => !ambientId || !ambientHasArt || Boolean($('#ambient') && $('#ambient').classList.contains('has-art'));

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

    const brand = `<div class="brand"><span class="brand-mark"><img src="assets/logo.png" alt=""></span>`
      + `<span class="brand-text"><span class="brand-name">EyadVault</span><span class="brand-sub">Unified game library</span></span>`
      + `<span class="brand-chip">v${esc(version)}</span></div>`;

    if (!lib) {
      el.innerHTML = brand
        + '<div class="side-scroll"><div class="nav-label"><span>Library</span></div>'
        + '<div class="nav-empty"><span class="spinner sm"></span>Scanning for games...</div></div>'
        + `<div class="side-foot"><button class="btn-add" type="button" disabled>${svg('plus')}<span>Add a game</span></button></div>`;
      return;
    }

    const base = visibleBase();
    const counts = { all: base.length, installed: 0, favorites: 0, recent: 0, uninstalled: 0 };
    for (const g of base) {
      if (g.installed) counts.installed++;
      if (g.favorite) counts.favorites++;
      if (g.lastPlayed) counts.recent++;
      if (!g.installed) counts.uninstalled++;
    }

    const navHTML = NAV_ITEMS.map((item) => {
      const active = ui.filter === item.id ? ' active' : '';
      return `<button class="nav-item${active}" type="button" data-action="set-filter" data-filter="${item.id}" aria-current="${active ? 'page' : 'false'}">`
        + `<span class="nav-ico">${svg(item.icon)}</span><span class="nav-text">${esc(item.label)}</span><span class="count">${counts[item.id]}</span></button>`;
    }).join('');

    const steam = (lib.accounts && lib.accounts.steam) || { accounts: [] };
    const accounts = steam.accounts || [];
    const activeAcct = accounts.find((a) => a.active) || accounts[0] || null;
    const sub = `${base.length} ${plural(base.length, 'game')} in vault`;
    let accountCard;
    if (activeAcct) {
      accountCard = `<button class="account-card" type="button" data-action="open-settings" title="Account &amp; settings">`
        + avatarHTML(activeAcct.personaName, activeAcct.avatarUrl)
        + `<span class="account-meta"><span class="account-name">${esc(activeAcct.personaName)}</span>`
        + `<span class="account-sub"><span class="online-dot"></span><span>${esc(sub)}</span></span></span>`
        + `<span class="account-chevron">${svg('chevronRight')}</span></button>`;
    } else {
      accountCard = `<button class="account-card" type="button" data-action="open-settings" title="Settings &amp; accounts">`
        + avatarHTML('You', '')
        + `<span class="account-meta"><span class="account-name">Your vault</span>`
        + `<span class="account-sub"><span class="online-dot"></span><span>${esc(sub)}</span></span></span>`
        + `<span class="account-chevron">${svg('chevronRight')}</span></button>`;
    }

    el.innerHTML = brand
      + '<div class="side-scroll">'
      + '<div class="nav-label"><span>Library</span><span class="nav-total">' + counts.all + '</span></div>'
      + navHTML
      + '</div>'
      + `<div class="side-foot"><button class="btn-add" type="button" data-action="open-add">${svg('plus')}<span>Add a game</span></button>${accountCard}</div>`;
    bindAvatars(el);
  }

  /* ================================================================== */
  /*  Topbar                                                             */
  /* ================================================================== */

  function renderTopbarState() {
    const ui = GV.ui;
    const sort = $('#sort');
    if (sort && sort.value !== ui.sort) sort.value = ui.sort;
    const views = { focus: $('#view-focus'), grid: $('#view-grid'), list: $('#view-list') };
    Object.keys(views).forEach((key) => {
      if (views[key]) views[key].classList.toggle('active', ui.view === key);
    });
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
    renderInstallPill();
  }

  /* ================================================================== */
  /*  Small shared pieces                                                */
  /* ================================================================== */

  function playActionIcon(g) {
    return g.installed || !g.canInstall ? 'play' : 'download';
  }

  function statusInlineHTML(g) {
    const inst = GV.installForGame(g);
    if (inst) {
      return `<span class="status-inline installing"><span class="dot"></span>${esc(installLabelForPill(inst))}</span>`;
    }
    return `<span class="status-inline ${g.installed ? 'on' : 'off'}"><span class="dot"></span>${g.installed ? 'Installed' : 'Not installed'}</span>`;
  }

  function posterSub(g) {
    const inst = GV.installForGame(g);
    if (inst) {
      const pct = installPercent(inst);
      if (inst.status === 'waiting') return 'Waiting for launcher';
      if (inst.status === 'paused') return pct != null ? `Paused · ${pct}%` : 'Paused';
      return pct != null ? `Installing · ${pct}%` : installStatusLabel(inst);
    }
    if (!g.installed) return 'Not installed';
    if (g.playtimeMinutes) return `${fmtPlaytime(g.playtimeMinutes)} played`;
    if (g.sizeBytes) return fmtBytes(g.sizeBytes);
    return 'Ready to play';
  }

  function shelfSub(g) {
    const inst = GV.installForGame(g);
    if (inst) {
      const pct = installPercent(inst);
      return pct != null ? `${pct}%` : (inst.status === 'waiting' ? 'Waiting' : installStatusLabel(inst));
    }
    if (!g.installed) return 'Not installed';
    if (g.playtimeMinutes) return fmtPlaytime(g.playtimeMinutes);
    return 'Installed';
  }

  function listSub(g) {
    const inst = GV.installForGame(g);
    if (inst) {
      const pct = installPercent(inst);
      if (inst.status === 'waiting') return 'Waiting for launcher';
      if (inst.status === 'paused') return pct != null ? `Paused · ${pct}%` : 'Paused';
      return pct != null ? `Installing · ${pct}%` : installStatusLabel(inst);
    }
    const bits = [];
    if (g.versionCount > 1) bits.push(`${g.versionCount} versions`);
    if (g.launches) bits.push(`${g.launches} ${plural(g.launches, 'launch', 'launches')}`);
    if (g.custom) bits.push('Added by you');
    if (!bits.length) bits.push(g.installed ? 'Ready to play' : 'Ready to install');
    return bits.join(' · ');
  }

  function ratingStarsHTML(game, interactive) {
    const rating = Number(game && game.rating) || 0;
    const rounded = Math.round(rating);
    if (!interactive) {
      if (!rating) return '<span class="rating-empty">-</span>';
      const icons = Array.from({ length: 5 }, (_, i) => `<span class="star ${i < rounded ? 'on' : ''}">${svg(i < rounded ? 'starFill' : 'star')}</span>`).join('');
      return `<span class="stars readonly" title="${rating} out of 5">${icons}</span>`;
    }
    const key = gameKeyOf(game);
    const stars = Array.from({ length: 5 }, (_, i) => {
      const n = i + 1;
      const on = n <= rounded;
      return `<button class="star-btn${on ? ' on' : ''}" type="button" data-action="set-rating" data-key="${esc(key)}" data-rating="${n}" title="${n} out of 5" aria-label="Rate ${n} out of 5" aria-pressed="${on ? 'true' : 'false'}">${svg(on ? 'starFill' : 'star')}</button>`;
    }).join('');
    const clear = rating ? `<button class="rate-clear" type="button" data-action="set-rating" data-key="${esc(key)}" data-rating="0">Clear</button>` : '';
    return `<div class="stars-input"><div class="stars">${stars}</div>${clear}</div>`;
  }
  GV.ratingStarsHTML = ratingStarsHTML;

  function overviewHTML(g, d, loading) {
    if (loading && !d) {
      return '<div class="desc-skeleton"><div class="skel skel-line" style="width:94%"></div><div class="skel skel-line"></div><div class="skel skel-line" style="width:72%"></div></div>';
    }
    let text;
    if (d && d.error) text = 'We could not load the store description for this game right now, but you can still launch it from here.';
    else if (d && d.description) text = d.description;
    else if (g.custom) text = 'A custom game you added to EyadVault. It launches directly from here.';
    else text = 'No description is available for this game yet. You can still launch it from here.';
    return String(text).split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('');
  }

  function screenshotsHTML(g, d, loading) {
    if (loading && !d) {
      return `<div class="shots-row">${Array.from({ length: 3 }, () => '<div class="shot-skel skel"></div>').join('')}</div>`;
    }
    const shots = d && Array.isArray(d.screenshots) ? d.screenshots : [];
    if (!shots.length) {
      return `<div class="shots-empty">${svg('image')}<span>No screenshots for this game yet. Store art and details will appear as they load.</span></div>`;
    }
    const visibleCount = shots.length > 4 ? 3 : 4;
    const cards = shots.slice(0, visibleCount).map((url, idx) => `<button class="shot-card" type="button" data-action="open-shot" data-id="${esc(g.id)}" data-index="${idx}" aria-label="View screenshot ${idx + 1}">`
      + `<img src="${esc(url)}" alt="" loading="lazy" draggable="false" referrerpolicy="no-referrer"></button>`).join('');
    const more = shots.length > 4
      ? `<button class="shot-card shot-more" type="button" data-action="open-shot" data-id="${esc(g.id)}" data-index="3" aria-label="View all screenshots">`
        + `<img src="${esc(shots[3])}" alt="" loading="lazy" draggable="false" referrerpolicy="no-referrer"><span>+${shots.length - 3}</span></button>`
      : '';
    return `<div class="shots-row">${cards}${more}</div>`;
  }

  function timelineHTML(g) {
    const sessions = Array.isArray(g.playSessions) ? g.playSessions.slice(0, 6) : [];
    if (!sessions.length) {
      const last = g.lastPlayed
        ? `<div class="tl-item"><span class="tl-node"></span><div class="tl-date">${esc(todayLabel(g.lastPlayed))}</div><div class="tl-body"><b>Last played</b><span>${esc(fmtDateTime(g.lastPlayed))}</span></div></div>`
        : '';
      return last + `<div class="timeline-empty"><span class="tl-dot"></span><div><b>No sessions logged yet</b><span>Launch this game from EyadVault and your play sessions will appear here.</span></div></div>`;
    }
    const rows = sessions.map((ts, idx) => `<div class="tl-item">`
      + `<span class="tl-node${idx === 0 ? ' latest' : ''}"></span>`
      + `<div class="tl-date">${esc(todayLabel(ts))}</div>`
      + `<div class="tl-body"><b>Play session${idx === 0 ? ' · latest' : ''}</b><span>${esc(fmtDateTime(ts))}</span></div>`
      + '</div>').join('');
    const more = g.launches > sessions.length
      ? `<div class="tl-foot">${g.launches} ${plural(g.launches, 'launch', 'launches')} recorded in total</div>`
      : '';
    return rows + more;
  }

  /* ================================================================== */
  /*  Focus view                                                         */
  /* ================================================================== */

  function selectFocusGame(games) {
    const ui = GV.ui;
    let g = games.find((x) => x.groupKey === ui.focusKey) || null;
    if (!g) {
      const hero = pickHero();
      g = (hero && games.find((x) => x.groupKey === hero.groupKey)) || games[0] || null;
    }
    if (g) {
      ui.focusKey = g.groupKey;
      ensureDetails(g);
      updateAmbient(g);
    }
    return g;
  }

  function makeShelf(title, subtitle, pool, sortMode, limit, selected) {
    const sorted = sortList(pool, sortMode);
    let list = sorted.slice(0, limit);
    if (selected) {
      const idx = sorted.findIndex((g) => g.groupKey === selected.groupKey);
      if (idx >= 0 && !list.some((g) => g.groupKey === selected.groupKey)) {
        list = [sorted[idx], ...list.slice(0, Math.max(0, limit - 1))];
      }
    }
    return list.length ? { title, subtitle, games: list } : null;
  }

  function buildShelves(games, selected) {
    const ui = GV.ui;
    const q = ui.search.trim();
    const shelves = [];
    if (q) {
      const s = makeShelf('Matches', `${games.length} ${plural(games.length, 'result')}`, games, ui.sort, 24, selected);
      if (s) shelves.push(s);
      return shelves;
    }
    if (ui.filter !== 'all') {
      const labels = {
        installed: 'Installed',
        favorites: 'Favorites',
        recent: 'Recently played',
        uninstalled: 'Ready to install',
      };
      const title = labels[ui.filter] || filterLabel(ui.filter);
      const s = makeShelf(title, `${games.length} ${plural(games.length, 'game')}`, games, ui.sort, 24, selected);
      if (s) shelves.push(s);
    } else {
      const add = (s) => { if (s) shelves.push(s); };
      add(makeShelf('Jump back in', 'Pick up where you left off', games.filter((g) => g.lastPlayed), 'recent', 10, selected));
      add(makeShelf('Installed', 'Ready to play now', games.filter((g) => g.installed), 'recent', 12, selected));
      add(makeShelf('Favorites', 'Pinned by you', games.filter((g) => g.favorite), 'recent', 12, selected));
      add(makeShelf('Ready to install', 'Owned, not on disk yet', games.filter((g) => !g.installed), 'name-asc', 12, selected));
    }
    if (selected && !shelves.some((s) => s.games.some((g) => g.groupKey === selected.groupKey))) {
      shelves.unshift({ title: 'Selected', subtitle: 'In focus', games: [selected] });
    }
    return shelves;
  }

  function shelfCardHTML(g, active) {
    const lc = lcInfo(g.launcher);
    return `<button class="shelf-card${active ? ' active' : ''}" type="button" data-action="focus-select" data-id="${esc(g.id)}" aria-pressed="${active ? 'true' : 'false'}" aria-label="${esc(g.title)}">`
      + `<span class="shelf-cover${g.installed || GV.installForGame(g) ? '' : ' is-uninstalled'}" style="--lc:${esc(lc.color)}">`
      + `<img class="shelf-img" data-img="cover" data-id="${esc(g.id)}" alt="" draggable="false">`
      + artFallbackHTML(g, lc, false)
      + (g.versionCount > 1 ? `<span class="shelf-versions">${g.versionCount}</span>` : '')
      + '</span>'
      + `<span class="shelf-title">${esc(g.title)}</span>`
      + `<span class="shelf-sub">${esc(shelfSub(g))}</span>`
      + '</button>';
  }

  function shelvesHTML(shelves, selected) {
    const html = shelves.map((s) => `<section class="shelf" aria-label="${esc(s.title)}">`
      + `<div class="shelf-head"><h3>${esc(s.title)}</h3><span class="shelf-count">${s.games.length}</span>`
      + `<span class="shelf-note">${esc(s.subtitle || '')}</span></div>`
      + `<div class="shelf-row">${s.games.map((g) => shelfCardHTML(g, selected && g.groupKey === selected.groupKey)).join('')}</div>`
      + '</section>').join('');
    return `<aside class="focus-shelves" aria-label="Library shelves">${html}</aside>`;
  }

  function focusDetailsRowsHTML(g, d, loading) {
    const pending = loading && !d ? '<span class="meta-loading">...</span>' : '';
    const join = (arr) => (Array.isArray(arr) && arr.length ? esc(arr.slice(0, 3).join(', ')) : '');
    const inst = installForGame(g);
    const rows = [
      ['Developer', join(d && d.developers) || pending || '-'],
      ['Publisher', join(d && d.publishers) || pending || '-'],
      ['Release', d && d.releaseDate ? esc(d.releaseDate) : (pending || '-')],
      ['Genres', join(d && d.genres) || pending || '-'],
      ['Playtime', g.playtimeMinutes ? esc(fmtPlaytime(g.playtimeMinutes)) : '-'],
      ['Last played', g.lastPlayed ? esc(timeAgo(g.lastPlayed)) : 'Never'],
      ['Size on disk', g.sizeBytes ? esc(fmtBytes(g.sizeBytes)) : (inst && inst.totalBytes ? esc(fmtBytes(inst.totalBytes)) : '-')],
      ['Status', esc(inst ? installLabelForPill(inst) : (g.installed ? 'Installed' : 'Not installed'))],
    ];
    return rows.map(([k, v]) => `<div class="detail-fact"><span class="fact-k">${esc(k)}</span><span class="fact-v">${v}</span></div>`).join('');
  }

  function focusStatusPillHTML(g, inst) {
    if (inst) {
      return `<span class="status-pill installing"><span class="dot"></span>${esc(installLabelForPill(inst))}</span>`;
    }
    return g.installed
      ? `<span class="status-pill on"><span class="dot"></span>Installed</span>`
      : `<span class="status-pill off"><span class="dot"></span>${g.custom ? 'File missing' : 'Not installed'}</span>`;
  }

  function focusActionButtonHTML(g, inst) {
    if (inst) {
      const pct = installPercent(inst);
      return `<button class="btn btn-play btn-installing" type="button" data-action="open-installs" style="--p:${pct != null ? pct : 0}%" title="Open install progress">${svg(inst.status === 'paused' ? 'pause' : 'download')}<span>${esc(pct != null ? `${inst.status === 'paused' ? 'Paused' : 'Installing'} \u00B7 ${pct}%` : installStatusLabel(inst))}</span></button>`;
    }
    const icon = playActionIcon(g);
    const label = g.installed ? 'Play now' : (g.canInstall ? installLabel(g) : 'Play now');
    return `<button class="btn btn-play" type="button" data-action="play" data-id="${esc(g.id)}">${svg(icon, icon === 'play' ? 'ico-play' : '')}${esc(label)}</button>`;
  }

  function versionsSideHTML(g) {
    if (!g || g.versionCount < 2) return '';
    return `<section class="glass-card side-card versions-side">`
      + `<div class="card-head"><span class="card-label">Versions</span><span class="count-chip">${g.versionCount}</span></div>`
      + `<p class="side-copy">This game is in your library more than once. Pick which copy EyadVault plays, installs and tracks.</p>`
      + `<button class="btn btn-glass btn-sm" type="button" data-action="detail" data-id="${esc(g.id)}">${svg('layers')}Manage versions</button>`
      + '</section>';
  }

  function focusWorkspaceHTML(g) {
    const lc = lcInfo(g.launcher);
    const ui = GV.ui;
    const d = ui.details[g.id];
    const loading = Boolean(ui.detailLoading[g.id]);
    const inst = installForGame(g);
    const metaParts = [];
    if (d && !d.error) {
      if (Array.isArray(d.developers) && d.developers.length) metaParts.push(d.developers[0]);
      if (Array.isArray(d.genres) && d.genres.length) metaParts.push(d.genres.slice(0, 2).join(' / '));
      if (d.releaseDate) metaParts.push(d.releaseDate);
    }
    if (!metaParts.length) {
      if (inst) metaParts.push(installEtaText(inst) || installStatusSentence(inst) || 'Installation in progress');
      else metaParts.push(g.installed ? 'Installed and ready to play' : 'Owned and ready to install');
    }
    const key = gameKeyOf(g);
    const noteVal = noteValueFor(g);
    const statusPill = focusStatusPillHTML(g, inst);
    const versionPill = g.versionCount > 1
      ? `<button class="soft-pill pill-btn" type="button" data-action="detail" data-id="${esc(g.id)}">${svg('layers')}${g.versionCount} versions</button>`
      : '';
    const favoritePill = g.favorite ? `<span class="soft-pill hot">${svg('heartFill')}Favorite</span>` : '';
    const tools = [
      `<button class="round-btn${g.favorite ? ' on' : ''}" type="button" data-action="fav" data-id="${esc(g.id)}" title="${g.favorite ? 'Remove from favorites' : 'Add to favorites'}" aria-label="Toggle favorite" aria-pressed="${g.favorite ? 'true' : 'false'}">${svg(g.favorite ? 'heartFill' : 'heart')}</button>`,
      (g.installed || g.custom)
        ? `<button class="round-btn" type="button" data-action="open-folder" data-id="${esc(g.id)}" title="Open game folder" aria-label="Open game folder">${svg('folder')}</button>`
        : '',
      `<button class="round-btn" type="button" data-action="detail" data-id="${esc(g.id)}" title="Open full details" aria-label="Open full details">${svg('info')}</button>`,
      g.custom
        ? `<button class="round-btn danger" type="button" data-action="remove-custom" data-id="${esc(g.id)}" title="Remove from EyadVault" aria-label="Remove custom game">${svg('trash')}</button>`
        : `<button class="round-btn" type="button" data-action="hide-game" data-id="${esc(g.id)}" title="Hide from library" aria-label="Hide this game">${svg('eyeOff')}</button>`,
    ].join('');

    return `<section class="focus-workspace" aria-label="Selected game">`
      + '<header class="workspace-head">'
      + `<div class="workspace-kicker">${statusPill}${versionPill}${favoritePill}</div>`
      + `<h1 class="workspace-title">${esc(g.title)}</h1>`
      + `<p class="workspace-meta">${esc(metaParts.join(' · '))}</p>`
      + '</header>'
      + '<div class="workspace-grid">'
      + '<div class="workspace-cover-col">'
      + `<div class="focus-cover${g.installed || inst ? '' : ' is-uninstalled'}" style="--lc:${esc(lc.color)}">`
      + `<img class="cover-img" data-img="cover" data-id="${esc(g.id)}" alt="" draggable="false">`
      + artFallbackHTML(g, lc, true)
      + (g.versionCount > 1 ? `<span class="cover-badge">${svg('layers')}${g.versionCount}</span>` : '')
      + '</div>'
      + `<div class="focus-actions">`
      + focusActionButtonHTML(g, inst)
      + `<div class="focus-tools">${tools}</div></div>`
      + (inst ? `<div class="focus-install-slot">${installMiniHTML(inst)}</div>` : '')
      + `<section class="glass-card rating-card"><div class="card-head"><span class="card-label">Your rating</span><span class="card-value">${g.rating ? `${g.rating} / 5` : 'Not rated'}</span></div>`
      + ratingStarsHTML(g, true)
      + '</section>'
      + '<section class="glass-card glance-card">'
      + `<div class="glance-row"><span>Playtime</span><b>${g.playtimeMinutes ? esc(fmtPlaytime(g.playtimeMinutes)) : '-'}</b></div>`
      + `<div class="glance-row"><span>Last played</span><b>${g.lastPlayed ? esc(timeAgo(g.lastPlayed)) : 'Never'}</b></div>`
      + `<div class="glance-row"><span>Size on disk</span><b>${g.sizeBytes ? esc(fmtBytes(g.sizeBytes)) : '-'}</b></div>`
      + '</section>'
      + '</div>'
      + '<div class="workspace-main">'
      + `<section class="glass-card shots-panel"><div class="card-head"><span class="card-label">Screenshots</span>`
      + `${d && Array.isArray(d.screenshots) && d.screenshots.length ? `<span class="card-hint">${d.screenshots.length}</span>` : ''}</div>${screenshotsHTML(g, d, loading)}</section>`
      + `<section class="glass-card overview-panel"><div class="card-head"><span class="card-label">Overview</span></div>`
      + `<div class="overview-text" id="focus-desc">${overviewHTML(g, d, loading)}</div></section>`
      + `<section class="glass-card notes-panel"><div class="card-head"><span class="card-label">Journal</span><span class="card-hint">Stored privately on this PC</span></div>`
      + `<textarea class="note-input" id="focus-note" data-note-key="${esc(key)}" rows="3" maxlength="4000" placeholder="A note, a goal, or something to remember...">${esc(noteVal)}</textarea>`
      + `<div class="note-foot"><span class="note-status" id="focus-note-status">${noteVal ? 'Saved note' : 'No note yet'}</span>`
      + `<button class="btn btn-glass btn-sm" type="button" data-action="save-note" data-key="${esc(key)}">${svg('note')}Save note</button></div></section>`
      + `<section class="glass-card timeline-panel"><div class="card-head"><span class="card-label">Play timeline</span>`
      + `<span class="card-hint">${g.launches ? `${g.launches} ${plural(g.launches, 'launch', 'launches')}` : ''}</span></div>`
      + `<div class="timeline">${timelineHTML(g)}</div></section>`
      + '</div></div></section>';
  }

  function focusSideHTML(g) {
    const ui = GV.ui;
    const d = ui.details[g.id];
    const loading = Boolean(ui.detailLoading[g.id]);
    return '<aside class="focus-side" aria-label="Game details">'
      + `<section class="glass-card details-card"><div class="card-head"><span class="card-label">Details</span>${loading ? '<span class="spinner sm"></span>' : ''}</div>`
      + `<div class="detail-facts">${focusDetailsRowsHTML(g, d, loading)}</div></section>`
      + versionsSideHTML(g)
      + '<section class="glass-card side-card tip-card">'
      + `<div class="card-head"><span class="card-label">Shortcuts</span></div>`
      + '<div class="shortcut-row"><kbd>Ctrl</kbd><kbd>K</kbd><span>Command palette</span></div>'
      + '<div class="shortcut-row"><kbd>/</kbd><span>Search library</span></div>'
      + '<div class="shortcut-row"><kbd>F5</kbd><span>Rescan library</span></div>'
      + '</section></aside>';
  }

  function renderFocusView(games) {
    const g = selectFocusGame(games);
    if (!g) return '';
    const shelves = buildShelves(games, g);
    return `<div class="focus-view">${shelvesHTML(shelves, g)}${focusWorkspaceHTML(g)}${focusSideHTML(g)}</div>`;
  }

  /* ================================================================== */
  /*  Grid + list views                                                  */
  /* ================================================================== */

  function posterCardHTML(g) {
    const lc = lcInfo(g.launcher);
    const icon = playActionIcon(g);
    const inst = installForGame(g);
    const label = g.installed ? `Play ${g.title}` : (g.canInstall ? `Install ${g.title}` : `Play ${g.title}`);
    const versions = g.versionCount > 1
      ? `<span class="poster-versions">${svg('layers')}${g.versionCount}</span>`
      : '';
    const stateBadge = inst
      ? `<span class="poster-state installing">${esc(installLabelForPill(inst))}</span>`
      : (g.installed ? '' : '<span class="poster-state">Not installed</span>');
    return `<div class="poster-card${inst ? ' is-installing' : (g.installed ? '' : ' is-uninstalled')}" tabindex="0" role="button" data-action="detail" data-id="${esc(g.id)}" aria-label="${esc(g.title)}">`
      + `<div class="poster-media" style="--lc:${esc(lc.color)}">`
      + `<img class="poster-img" data-img="cover" data-id="${esc(g.id)}" alt="" draggable="false">`
      + artFallbackHTML(g, lc, true)
      + versions
      + stateBadge
      + `<div class="poster-hover">`
      + `<button class="poster-fav${g.favorite ? ' is-fav' : ''}" type="button" data-action="fav" data-id="${esc(g.id)}" title="${g.favorite ? 'Remove from favorites' : 'Add to favorites'}" aria-label="Toggle favorite" aria-pressed="${g.favorite ? 'true' : 'false'}">${svg(g.favorite ? 'heartFill' : 'heart')}</button>`
      + `<button class="poster-play" type="button" data-action="play" data-id="${esc(g.id)}" title="${esc(label)}" aria-label="${esc(label)}">${svg(icon, icon === 'play' ? 'ico-play' : '')}</button>`
      + '</div></div>'
      + '<div class="poster-meta">'
      + `<div class="poster-name">${esc(g.title)}</div>`
      + `<div class="poster-sub"><span class="dot"></span>${esc(posterSub(g))}</div>`
      + '</div></div>';
  }

  function groupSectionHTML(title, subtitle, games) {
    return `<section class="poster-group" aria-label="${esc(title)}">`
      + `<div class="group-head"><div class="group-title-wrap"><h3>${esc(title)}</h3><span class="group-sub">${esc(subtitle)}</span></div><span class="count-chip">${games.length}</span></div>`
      + `<div class="poster-grid">${games.map(posterCardHTML).join('')}</div></section>`;
  }

  function renderGridView(games) {
    const ui = GV.ui;
    const q = ui.search.trim();
    if (!q && ui.filter === 'all') {
      const installed = games.filter((g) => g.installed);
      const waiting = games.filter((g) => !g.installed);
      let body = '';
      if (installed.length) body += groupSectionHTML('Installed', 'Ready to play right now', installed);
      if (waiting.length) body += groupSectionHTML('Ready to install', 'Owned in your library, not on disk yet', waiting);
      return body;
    }
    return `<div class="poster-grid">${games.map(posterCardHTML).join('')}</div>`;
  }

  function listRowHTML(g) {
    const lc = lcInfo(g.launcher);
    const icon = playActionIcon(g);
    const inst = installForGame(g);
    const label = g.installed ? `Play ${g.title}` : (g.canInstall ? `Install ${g.title}` : `Play ${g.title}`);
    const d = GV.ui.details[g.id];
    const genre = d && Array.isArray(d.genres) && d.genres.length ? d.genres.slice(0, 2).join(', ') : '-';
    const playtime = g.playtimeMinutes ? fmtPlaytime(g.playtimeMinutes) : '-';
    const size = g.sizeBytes ? fmtBytes(g.sizeBytes) : '-';
    const versionTag = g.versionCount > 1 ? `<span class="list-version">${svg('layers')}${g.versionCount}</span>` : '';
    return `<div class="list-row${inst ? ' is-installing' : (g.installed ? '' : ' is-uninstalled')}" tabindex="0" role="button" data-action="detail" data-id="${esc(g.id)}" aria-label="${esc(g.title)}">`
      + `<div class="list-game">`
      + `<div class="list-thumb" style="--lc:${esc(lc.color)}"><img class="thumb-img" data-img="cover" data-id="${esc(g.id)}" alt="" draggable="false">${artFallbackHTML(g, lc, false)}</div>`
      + `<div class="list-main"><div class="list-name">${esc(g.title)}${versionTag}</div><div class="list-sub">${esc(listSub(g))}</div></div>`
      + '</div>'
      + `<div class="list-status">${statusInlineHTML(g)}</div>`
      + `<div class="list-rating">${ratingStarsHTML(g, false)}</div>`
      + `<div class="list-playtime">${esc(playtime)}</div>`
      + `<div class="list-genre col-genre">${esc(genre)}</div>`
      + `<div class="list-size col-size">${esc(size)}</div>`
      + `<div class="list-actions">`
      + `<button class="row-btn${g.favorite ? ' fav-on' : ''}" type="button" data-action="fav" data-id="${esc(g.id)}" title="Toggle favorite" aria-label="Toggle favorite">${svg(g.favorite ? 'heartFill' : 'heart')}</button>`
      + `<button class="row-btn play" type="button" data-action="play" data-id="${esc(g.id)}" title="${esc(label)}" aria-label="${esc(label)}">${svg(icon, icon === 'play' ? 'ico-play' : '')}</button>`
      + '</div></div>';
  }

  function renderListView(games) {
    return '<div class="list-wrap">'
      + '<div class="list-head"><span>Game</span><span>Status</span><span>Rating</span><span>Playtime</span><span class="col-genre">Genre</span><span class="col-size">Size</span><span></span></div>'
      + `<div class="list">${games.map(listRowHTML).join('')}</div>`
      + '</div>';
  }

  /* ================================================================== */
  /*  Headings, empties and skeletons                                    */
  /* ================================================================== */

  function browseHeaderHTML(games, q) {
    const ui = GV.ui;
    const base = visibleBase();
    const heading = q ? `Results for "${q}"` : filterLabel(ui.filter);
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
      sub = `${games.length} ${plural(games.length, 'game')} ready to install`;
    } else {
      sub = `${games.length} ${plural(games.length, 'game')}`;
    }
    const grouped = ui.view === 'grid' && ui.filter === 'all' && !q;
    return `<div class="browse-head"><div class="browse-title-wrap"><h2 class="lib-title">${esc(heading)}</h2><span class="lib-sub">${esc(sub)}</span></div>`
      + (grouped ? '<span class="browse-note">Grouped by status</span>' : '')
      + '</div>';
  }

  function skeletonHTML() {
    const shelf = Array.from({ length: 4 }, () => '<div class="skel" style="width:104px;height:156px;border-radius:12px;flex:none"></div>').join('');
    return '<div class="content-inner focus-inner"><div class="focus-view">'
      + '<aside class="focus-shelves">'
      + `<div class="shelf"><div class="skel skel-line" style="width:110px;height:14px;margin-bottom:12px"></div><div class="shelf-row">${shelf}</div></div>`
      + `<div class="shelf"><div class="skel skel-line" style="width:90px;height:14px;margin-bottom:12px"></div><div class="shelf-row">${shelf}</div></div>`
      + `<div class="shelf"><div class="skel skel-line" style="width:130px;height:14px;margin-bottom:12px"></div><div class="shelf-row">${shelf}</div></div>`
      + '</aside>'
      + '<section class="focus-workspace"><div class="skel skel-line" style="width:60%;height:30px;margin-bottom:10px"></div><div class="skel skel-line" style="width:35%;height:14px;margin-bottom:22px"></div>'
      + '<div class="workspace-grid"><div class="workspace-cover-col"><div class="skel" style="width:100%;aspect-ratio:2/3;border-radius:16px"></div><div class="skel" style="height:46px;border-radius:999px;margin-top:14px"></div></div>'
      + '<div class="workspace-main"><div class="skel" style="height:130px;border-radius:18px"></div><div class="skel" style="height:170px;border-radius:18px"></div></div></div></section>'
      + '<aside class="focus-side"><div class="skel" style="height:320px;border-radius:20px"></div></aside>'
      + '</div></div>';
  }

  function emptyVaultHTML() {
    return '<div class="content-inner">' + installStripHTML() + '<div class="empty-state">'
      + `<div class="empty-orb">${svg('library')}</div>`
      + '<h2 class="empty-title">Your vault is waiting</h2>'
      + '<p class="empty-text">We could not find any games yet. Add a game or shortcut by hand, or rescan after installing something new. Games installed on this PC are detected automatically.</p>'
      + '<div class="empty-actions">'
      + `<button class="btn btn-play" type="button" data-action="open-add">${svg('plus')}Add a game</button>`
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
      text = `Nothing in your vault matches "${query}". Try a shorter name or a different spelling.`;
    } else if (ui.filter === 'favorites') {
      icon = 'heart';
      title = 'No favorites yet';
      text = 'Tap the heart on any game to pin it here for quick access.';
    } else if (ui.filter === 'recent') {
      icon = 'clock';
      title = 'Nothing played yet';
      text = 'Games you launch through EyadVault will show up here.';
    } else if (ui.filter === 'uninstalled') {
      icon = 'archive';
      title = 'Nothing waiting to be installed';
      text = 'Games you own that are not installed show up here automatically.';
    } else if (ui.filter === 'installed') {
      icon = 'drive';
      title = 'No installed games found';
      text = 'None of the games in your vault are installed right now. Check Not installed or rescan.';
    }
    const actions = [];
    if (query) actions.push(`<button class="btn btn-glass btn-sm" type="button" data-action="clear-search">${svg('x')}Clear search</button>`);
    if (ui.filter !== 'all' || query) actions.push('<button class="btn btn-ghost btn-sm" type="button" data-action="show-all">Show all games</button>');
    if (!query && base.length === 0) actions.push(`<button class="btn btn-play btn-sm" type="button" data-action="open-add">${svg('plus')}Add a game</button>`);
    return '<div class="empty-state">'
      + `<div class="empty-orb">${svg(icon)}</div>`
      + `<h3 class="empty-title">${esc(title)}</h3>`
      + `<p class="empty-text">${esc(text)}</p>`
      + (actions.length ? `<div class="empty-actions">${actions.join('')}</div>` : '')
      + '</div>';
  }

  /* ================================================================== */
  /*  Main content                                                       */
  /* ================================================================== */

  function renderContent() {
    const content = $('#content');
    if (!content) return;
    const state = GV.state;
    const lib = state && state.library;
    if (!lib) {
      content.innerHTML = skeletonHTML();
      updateAmbient(null);
      return;
    }

    const ui = GV.ui;
    const base = visibleBase();
    if (!base.length) {
      content.innerHTML = emptyVaultHTML();
      updateAmbient(null);
      return;
    }

    const games = filteredGames();
    const q = ui.search.trim();

    if (ui.view === 'focus') {
      if (!games.length) {
        content.innerHTML = `<div class="content-inner">${installStripHTML()}${emptyFilterHTML(q)}</div>`;
        updateAmbient(null);
        return;
      }
      content.innerHTML = `<div class="content-inner focus-inner">${installStripHTML()}${renderFocusView(games)}</div>`;
      hydrateImages(content);
      return;
    }

    const ambientGame = mergedGameForKey(ui.focusKey) || (games.length ? (pickHero() || games[0]) : null);
    updateAmbient(ambientGame && games.some((g) => g.groupKey === ambientGame.groupKey) ? ambientGame : (games[0] || null));

    let body;
    if (!games.length) body = emptyFilterHTML(q);
    else if (ui.view === 'list') body = renderListView(games);
    else body = renderGridView(games);

    content.innerHTML = `<div class="content-inner browse-inner">${installStripHTML()}${browseHeaderHTML(games, q)}<div class="browse-view">${body}</div></div>`;
    hydrateImages(content);
  }

  function refreshInstallUI() {
    if (!GV.state || !GV.state.library) return;
    renderTopbarState();

    const data = installStripData();
    const strip = $('#content .install-strip');
    if (!data) {
      if (strip) strip.remove();
    } else if (strip) {
      const pausedAll = Boolean(data.items.length && data.sum.paused === data.items.length);
      const ico = strip.querySelector('.install-strip-ico');
      if (ico) ico.className = `install-strip-ico${pausedAll ? ' paused' : ''}`;
      const headStrong = strip.querySelector('.install-strip-head strong');
      const headSpan = strip.querySelector('.install-strip-head span');
      if (headStrong) headStrong.textContent = data.title;
      if (headSpan) headSpan.textContent = data.detail;
      const bar = strip.querySelector('.install-progress');
      if (bar) {
        bar.classList.toggle('indeterminate', data.pct == null);
        bar.classList.toggle('paused', pausedAll);
        const fill = bar.querySelector('span');
        if (fill) fill.style.width = `${data.pct != null ? data.pct : 35}%`;
        if (data.pct != null) bar.setAttribute('aria-valuenow', String(data.pct));
        else bar.removeAttribute('aria-valuenow');
      }
      const sub = strip.querySelector('.install-strip-sub');
      if (sub) sub.textContent = data.sub;
    } else {
      const inner = $('#content .content-inner');
      if (inner && !inner.querySelector('.skel')) inner.insertAdjacentHTML('afterbegin', installStripHTML());
    }

    $$('#content .poster-card[data-id]').forEach((card) => {
      const g = mergedGameForId(card.dataset.id);
      if (!g) return;
      const inst = installForGame(g);
      card.classList.toggle('is-installing', Boolean(inst));
      card.classList.toggle('is-uninstalled', !inst && !g.installed);
      const media = card.querySelector('.poster-media');
      if (media) {
        let badge = media.querySelector('.poster-state');
        if (inst) {
          if (!badge) {
            badge = document.createElement('span');
            badge.className = 'poster-state';
            const hover = media.querySelector('.poster-hover');
            media.insertBefore(badge, hover || null);
          }
          badge.className = 'poster-state installing';
          badge.textContent = installLabelForPill(inst);
        } else if (g.installed) {
          if (badge) badge.remove();
        } else {
          if (!badge) {
            badge = document.createElement('span');
            badge.className = 'poster-state';
            const hover = media.querySelector('.poster-hover');
            media.insertBefore(badge, hover || null);
          }
          badge.className = 'poster-state';
          badge.textContent = 'Not installed';
        }
      }
      const sub = card.querySelector('.poster-sub');
      if (sub) sub.innerHTML = `<span class="dot"></span>${esc(posterSub(g))}`;
    });

    $$('#content .list-row[data-id]').forEach((row) => {
      const g = mergedGameForId(row.dataset.id);
      if (!g) return;
      const inst = installForGame(g);
      row.classList.toggle('is-installing', Boolean(inst));
      row.classList.toggle('is-uninstalled', !inst && !g.installed);
      const status = row.querySelector('.list-status');
      if (status) status.innerHTML = statusInlineHTML(g);
      const sub = row.querySelector('.list-sub');
      if (sub) sub.textContent = listSub(g);
    });

    $$('#content .shelf-card[data-id]').forEach((card) => {
      const g = mergedGameForId(card.dataset.id);
      if (!g) return;
      const inst = installForGame(g);
      const sub = card.querySelector('.shelf-sub');
      if (sub) sub.textContent = shelfSub(g);
      const cover = card.querySelector('.shelf-cover');
      if (cover) cover.classList.toggle('is-uninstalled', !inst && !g.installed);
    });

    const focus = $('#content .focus-workspace');
    if (focus) {
      const sel = mergedGameForKey(GV.ui.focusKey);
      if (sel) {
        const inst = installForGame(sel);
        const kicker = focus.querySelector('.workspace-kicker');
        if (kicker) {
          const pill = kicker.querySelector('.status-pill');
          if (pill) pill.outerHTML = focusStatusPillHTML(sel, inst);
        }
        const actions = focus.querySelector('.focus-actions');
        if (actions) {
          const btn = actions.querySelector(':scope > .btn');
          if (btn) btn.outerHTML = focusActionButtonHTML(sel, inst);
          let slot = focus.querySelector('.focus-install-slot');
          if (inst) {
            if (!slot) {
              slot = document.createElement('div');
              slot.className = 'focus-install-slot';
              actions.insertAdjacentElement('afterend', slot);
            }
            slot.innerHTML = installMiniHTML(inst);
          } else if (slot) {
            slot.remove();
          }
        }
        const facts = $('#content .focus-side .detail-facts');
        if (facts) facts.innerHTML = focusDetailsRowsHTML(sel, GV.ui.details[sel.id], Boolean(GV.ui.detailLoading[sel.id]));
        const cover = focus.querySelector('.focus-cover');
        if (cover) cover.classList.toggle('is-uninstalled', !sel.installed && !inst);
      }
    }

    if (GV.refreshInstallModalUI) GV.refreshInstallModalUI();
    if (GV.ui.modal === 'installs') GV.renderModal();
  }
  GV.refreshInstallUI = refreshInstallUI;

  GV.renderSidebar = renderSidebar;
  GV.renderTopbarState = renderTopbarState;
  GV.renderContent = renderContent;
})();
