/* Library tools share the main view's grouped game identifiers. */
(function () {
  'use strict';
  const GV = window.GV;
  const { svg, esc, fmtBytes, API, ui } = GV;
  const collections = () => GV.state.settings.collections || [];
  GV.collection = filter => collections().find(c => 'collection:' + c.id === filter);
  let expanded = window.innerHeight >= 860;
  GV.toggleCollections = () => { expanded = !expanded; GV.renderSidebar(); };
  GV.collectionsHTML = base => {
    const filter = GV.collection(ui.filter);
    const visible = new Set(base.map(g => g.groupKey));
    const items = collections().filter(c => expanded || c === filter);
    return `<div class="nav-label collection-heading">
      <button data-action="fold-collections" aria-expanded="${expanded}">Collections ${svg(expanded ? 'chevronDown' : 'chevronRight')}</button>
      <button data-action="manage-collections" aria-label="Manage collections" title="Create or edit collections">${svg('plus')}</button>
    </div>` + items.map(c => `<button class="nav-item collection-item${filter === c ? ' active' : ''}"
      data-action="set-filter" data-filter="collection:${esc(c.id)}" title="${esc(c.name)}">
      <span class="nav-ico">${svg('folder')}</span><span class="nav-text">${esc(c.name)}</span>
      <span class="count">${c.games.filter(k => visible.has(k)).length}</span></button>`).join('');
  };

  GV.continueHTML = () => {
    if (ui.filter !== 'all' || ui.search.trim()) return '';
    const recent = GV.visibleBase().filter(g => g.installed && g.lastPlayed)
      .sort((a, b) => b.lastPlayed - a.lastPlayed).slice(0, 8);
    if (!recent.length) return '';
    return `<section class="continue" aria-label="Continue Playing"><h3>Continue Playing</h3>
      <div class="continue-strip">${recent.map(g => {
        const playing = g.variants.some(v => v.id === GV.state.playing?.id);
        const label = playing ? 'Playing now' : GV.timeAgo(g.lastPlayed);
        return `<button class="continue-item" data-action="${playing ? 'detail' : 'play'}" data-id="${esc(g.id)}"
          title="${playing ? 'View' : 'Play'} ${esc(g.title)}">
          <span class="resume-art">${svg('gamepad')}<img data-img="cover" data-id="${esc(g.id)}" alt=""></span>
          <span class="resume-copy"><b>${esc(g.title)}</b><small>${esc(label)}</small></span>
          ${svg(playing ? 'chart' : 'play')}</button>`;
      }).join('')}</div></section>`;
  };

  GV.presenceText = () => {
    const state = GV.state;
    return ({
      sharing: 'Sharing ' + (state.playing?.title || 'your game') + ' with Riftline',
      connecting: 'Connecting to Discord…', offline: 'Waiting for Discord desktop',
      error: 'Discord declined the activity. Retrying…',
    })[state.discordStatus] || 'Waiting for a game';
  };

  // Weight colorful midtones more heavily than shadows, whites and title lettering.
  let priority = 0;
  const palette = new Map();
  const root = document.documentElement.style;
  GV.resetAccent = () => {
    priority = 0;
    root.removeProperty('--accent');
    root.removeProperty('--accent-2');
  };
  function sample(img) {
    const canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 20;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, 32, 20);
    const data = ctx.getImageData(0, 0, 32, 20).data;
    const buckets = Array(24).fill(0);
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b, alpha] = data.subarray(i, i + 4);
      const max = Math.max(r, g, b);
      const diff = max - Math.min(r, g, b);
      if (alpha < 128 || diff < 32 || max < 58) continue;
      const hue = max === r ? (g - b) / diff : max === g ? 2 + (b - r) / diff : 4 + (r - g) / diff;
      buckets[(Math.round(hue * 4) + 24) % 24] += diff;
    }
    const peak = Math.max(...buckets);
    return peak < 450 ? null : buckets.indexOf(peak) * 15;
  }
  GV.sampleAccent = img => {
    if (!img.isConnected || GV.state.settings.autoAccent === false) return;
    const rank = img.matches('.detail-hero-art, .feature-art img') ? 2 :
      img.matches('.detail-cover img.cover-img, .shelf-card.active img.shelf-img') ? 1 : 0;
    if (!rank || rank < priority || GV.mergedGameForId(img.dataset.id)?.groupKey !== ui.focusKey) return;
    try {
      if (!palette.has(img.src)) palette.set(img.src, sample(img));
      const hue = palette.get(img.src);
      if (hue == null) return;
      priority = rank;
      const light = hue >= 210 && hue <= 285 ? 74 : 63;
      root.setProperty('--accent', `hsl(${hue} 83% ${light}%)`);
      root.setProperty('--accent-2', `hsl(${hue} 88% ${light + 7}%)`);
    } catch { /* Keep the default accent if the image cannot be sampled. */ }
  };

  const dialog = document.createElement('dialog');
  dialog.id = 'library-tools';
  dialog.setAttribute('aria-labelledby', 'tools-title');
  document.body.append(dialog);
  function show(title, subtitle, html, wide = false) {
    const scroll = dialog.scrollTop;
    dialog.classList.toggle('wide', wide);
    dialog.innerHTML = `<header><div><h2 id="tools-title">${esc(title)}</h2><p>${esc(subtitle)}</p></div>
      <button class="tool-icon" data-op="close" aria-label="Close">${svg('x')}</button></header>
      <p class="tool-error" role="alert"></p>${html}`;
    if (!dialog.open) dialog.showModal();
    else dialog.scrollTop = scroll;
    GV.hydrateImages(dialog);
  }
  function error(message) {
    const line = dialog.querySelector('.tool-error');
    line.textContent = message;
    line.scrollIntoView({ block: 'nearest' });
  }
  let gameId, editId, removeId;
  GV.openOrganizer = id => {
    gameId = id;
    editId = removeId = null;
    drawOrganizer();
  };
  function form(item) {
    return `<form data-id="${esc(item?.id || '')}"><input aria-label="Collection name" placeholder="New collection"
      maxlength="40" required value="${esc(item?.name || '')}"><button class="btn btn-glass btn-sm">${item ? 'Save' : 'Create'}</button>
      ${item ? '<button type="button" class="tool-icon" data-op="cancel" aria-label="Cancel">' + svg('x') + '</button>' : ''}</form>`;
  }
  function drawOrganizer() {
    const g = GV.mergedGameForId(gameId);
    if (gameId && !g) return dialog.close();
    const rows = collections().map(c => {
      const id = esc(c.id), name = esc(c.name);
      if (g) {
        const included = c.games.includes(g.groupKey);
        return `<button class="membership" data-op="toggle" data-id="${id}" aria-pressed="${included}">
          ${svg(included ? 'check' : 'plus')} ${name}</button>`;
      }
      if (editId === c.id) return form(c);
      if (removeId === c.id) return `<div class="manage-row"><b>Remove ${name}? Games will stay in your library.</b>
        <button data-op="cancel">Cancel</button><button class="remove" data-op="delete" data-id="${id}">Remove</button></div>`;
      return `<div class="manage-row">${svg('folder')}<b>${name}</b><small>${c.games.length}</small>
        <button class="tool-icon" data-op="edit" aria-label="Rename ${name}" data-id="${id}">${svg('edit')}</button>
        <button class="tool-icon" data-op="remove" aria-label="Remove ${name}" data-id="${id}">${svg('trash')}</button></div>`;
    }).join('');
    if (!g) return show('Collections', 'Choose Customize on any game to add it to a collection.', form() + rows);
    const art = GV.state.settings.artwork?.[g.groupKey] || {};
    const previews = ['cover', 'hero'].map(kind => {
      const name = kind === 'cover' ? 'Cover' : 'Background';
      return `<div><button class="art-pick" data-op="art" data-kind="${kind}">
        <img data-img="${kind}" data-id="${esc(g.id)}" alt=""><span>${svg('image')} ${name}</span></button>
        ${art[kind] ? `<button class="art-reset" data-op="reset" data-kind="${kind}">Reset ${name.toLowerCase()}</button>` : ''}</div>`;
    }).join('');
    show(g.title, 'Choose a cover or background from this PC. PNG or JPEG up to 25 MB.',
      `<div class="art-grid">${previews}</div><h3>Collections</h3><div class="memberships">${rows}</div>${form()}`);
  }
  async function update(job, focusId) {
    if (dialog.hasAttribute('aria-busy')) return;
    dialog.setAttribute('aria-busy', 'true');
    try {
      const result = await job();
      if (result.canceled) return;
      if (!result.ok) return error(result.error || 'Could not save your changes.');
      GV.setState(result.state);
      if (ui.filter.startsWith('collection:') && !GV.collection(ui.filter)) ui.filter = 'all';
      editId = removeId = null;
      if (dialog.open) {
        drawOrganizer();
        if (focusId) dialog.querySelector(`[data-id="${CSS.escape(focusId)}"]`)?.focus({ preventScroll: true });
      }
    } catch { error('Could not save your changes. Please try again.'); }
    finally { dialog.removeAttribute('aria-busy'); }
  }
  dialog.addEventListener('submit', e => {
    e.preventDefault();
    const name = e.target.querySelector('input').value;
    const id = e.target.dataset.id;
    update(() => API.collections({ action: id ? 'rename' : 'create', id, name, gameId }));
  });

  let storage, drive, request = 0;
  GV.openStorage = async (measure = false) => {
    const token = ++request;
    if (!measure) drive = '';
    show('Storage manager', measure ? 'Measuring game folders…' : 'Checking drives…',
      '<div class="spinner"></div>', true);
    try {
      const result = await API.storage(measure);
      if (token !== request || !dialog.open) return;
      storage = result;
      drawStorage();
    } catch { error('Could not read storage information. Try opening Storage manager again.'); }
  };
  function drawStorage() {
    const { rows, drives } = storage;
    const sum = items => items.reduce((n, row) => n + (row.bytes || 0), 0);
    const buttons = [{ name: '' }, ...drives].map(d => {
      const games = d.name ? rows.filter(row => row.drive === d.name) : rows;
      const size = sum(games);
      const usage = d.total ? Math.min(100, (d.total - d.free) * 100 / d.total) : 0;
      return `<button data-op="drive" data-id="${esc(d.name)}" aria-pressed="${drive === d.name}">
        <b>${esc(d.name || 'All drives')}</b>
        <span>${size ? fmtBytes(size) : games.length ? 'Unknown size' : 'No games'}${size ? ' in games' : ''}</span>
        ${d.total ? `<div class="drive-meter"><i style="width:${usage}%"></i></div>
        <small>${fmtBytes(d.free) || '0 B'} free of ${fmtBytes(d.total)}</small>` : `<small>${games.length} installations</small>`}
        </button>`;
    }).join('');
    const shown = rows.filter(r => !drive || r.drive === drive);
    const list = shown.map(r => `<button class="storage-game" data-op="detail" data-id="${esc(r.id)}" title="${esc(r.location)}">
      <span>${esc(r.drive)}</span><b>${esc(r.name)}</b><small>${esc(r.launcher)}</small>
      <strong>${r.bytes ? fmtBytes(r.bytes) : 'Unknown'}</strong>${svg('chevronRight')}</button>`).join('');
    const canMeasure = rows.some(r => !r.bytes && r.canMeasure);
    show('Storage manager', 'Totals include known game sizes. Drive meters show all used space.',
      `<div class="drive-picker">${buttons}</div>
      <div class="storage-heading"><h3>Largest games first</h3>
      ${canMeasure ? '<button class="btn btn-glass btn-sm" data-op="measure">Measure missing sizes</button>' : ''}</div>
      ${list || '<p>No installations found on this drive.</p>'}`, true);
  }
  dialog.addEventListener('close', () => { if (!dialog.open) { request++; dialog.innerHTML = ''; } });
  dialog.addEventListener('click', e => {
    const target = e.target.closest('[data-op]');
    if (!target) return;
    const { op, id, kind } = target.dataset;
    switch (op) {
      case 'close': dialog.close(); break;
      case 'edit': case 'remove': case 'cancel':
        editId = op === 'edit' ? id : null;
        removeId = op === 'remove' ? id : null;
        drawOrganizer();
        dialog.querySelector('form[data-id]:not([data-id=""]) input')?.select();
        break;
      case 'delete': case 'toggle': update(() => API.collections({ action: op, id, gameId }), id); break;
      case 'art': case 'reset': update(() => API.artwork(gameId, kind, op === 'reset')); break;
      case 'drive': drive = id; drawStorage(); break;
      case 'measure': GV.openStorage(true); break;
      case 'detail': dialog.close(); GV.openDetail(id); break;
    }
  });
})();
