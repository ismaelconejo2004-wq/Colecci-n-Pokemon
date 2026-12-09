/* Mi Colección Pokémon TCG
 * Datos de cartas: API pública de TCGdex (https://tcgdex.dev).
 * Colección: se guarda en localStorage de este navegador.
 */
(() => {
  'use strict';

  const API = 'https://api.tcgdex.net/v2';
  const ASSETS = 'https://assets.tcgdex.net';
  const COLLECTION_KEY = 'pk-coleccion-v1';
  const LANG_KEY = 'pk-lang';
  const CACHE_PREFIX = 'pk-cache-';
  const CACHE_TTL = 24 * 60 * 60 * 1000; // 1 día

  const app = document.getElementById('app');
  const topStats = document.getElementById('topStats');
  const langSelect = document.getElementById('langSelect');

  const state = {
    lang: localStorage.getItem(LANG_KEY) || 'es',
    collection: loadCollection(),        // { setId: { cardId: cantidad } }
    series: null,                        // [{ id, name, logo, sets: [...] }]
    homeQuery: '',
    homeOnlyStarted: false,
    setFilter: 'all',                    // all | owned | missing
    setQuery: '',
  };

  // ---------- Utilidades ----------
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
  const pct = (a, b) => (b ? Math.min(100, Math.round((a / b) * 100)) : 0);
  const norm = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

  function loadCollection() {
    try {
      const data = JSON.parse(localStorage.getItem(COLLECTION_KEY));
      return data && typeof data === 'object' && data.sets ? data.sets : {};
    } catch { return {}; }
  }
  function saveCollection() {
    localStorage.setItem(COLLECTION_KEY, JSON.stringify({ version: 1, sets: state.collection }));
  }

  const qtyOf = (setId, cardId) => (state.collection[setId] && state.collection[setId][cardId]) || 0;
  function setQty(setId, cardId, n) {
    n = Math.max(0, Math.min(999, n | 0));
    if (!state.collection[setId]) state.collection[setId] = {};
    if (n === 0) delete state.collection[setId][cardId];
    else state.collection[setId][cardId] = n;
    if (!Object.keys(state.collection[setId]).length) delete state.collection[setId];
    saveCollection();
  }
  const ownedInSet = (setId) => Object.keys(state.collection[setId] || {}).length;

  function totals() {
    let unique = 0, copies = 0, sets = 0;
    for (const setId in state.collection) {
      const cards = state.collection[setId];
      const n = Object.keys(cards).length;
      if (n) sets++;
      unique += n;
      for (const id in cards) copies += cards[id];
    }
    return { unique, copies, sets };
  }
  function renderTopStats() {
    const t = totals();
    topStats.innerHTML = `<b>${t.unique}</b> cartas distintas · <b>${t.copies}</b> en total · <b>${t.sets}</b> colecciones empezadas`;
  }

  // ---------- Red + caché ----------
  async function getJSON(path) {
    const res = await fetch(API + path);
    if (!res.ok) throw new Error(`HTTP ${res.status} en ${path}`);
    return res.json();
  }
  function cacheGet(key) {
    try {
      const raw = JSON.parse(localStorage.getItem(CACHE_PREFIX + key));
      if (raw && Date.now() - raw.t < CACHE_TTL) return raw.d;
    } catch { /* ignorar */ }
    return null;
  }
  function cacheSet(key, data) {
    try { localStorage.setItem(CACHE_PREFIX + key, JSON.stringify({ t: Date.now(), d: data })); }
    catch {
      // Sin espacio: borrar caché antigua (nunca la colección) y seguir sin cachear.
      Object.keys(localStorage).filter((k) => k.startsWith(CACHE_PREFIX)).forEach((k) => localStorage.removeItem(k));
    }
  }

  async function loadSeries() {
    const key = `series-${state.lang}`;
    const cached = cacheGet(key);
    if (cached) return cached;

    const list = await getJSON(`/${state.lang}/series`);
    const details = await Promise.all(list.map((s) =>
      getJSON(`/${state.lang}/series/${encodeURIComponent(s.id)}`).catch(() => ({ ...s, sets: [] }))
    ));
    const series = details
      .map((s) => ({
        id: s.id,
        name: s.name,
        logo: s.logo || null,
        sets: (s.sets || []).map((x) => ({
          id: x.id,
          name: x.name,
          logo: x.logo || null,
          symbol: x.symbol || null,
          total: (x.cardCount && (x.cardCount.total || x.cardCount.official)) || 0,
          official: (x.cardCount && x.cardCount.official) || 0,
        })),
      }))
      .filter((s) => s.sets.length)
      .reverse(); // las series más recientes primero
    series.forEach((s) => s.sets.reverse());
    cacheSet(key, series);
    return series;
  }

  async function loadSet(setId) {
    const key = `set-${state.lang}-${setId}`;
    const cached = cacheGet(key);
    if (cached) return cached;

    let set = await getJSON(`/${state.lang}/sets/${encodeURIComponent(setId)}`).catch(() => null);
    let fallback = false;
    // Algunas colecciones antiguas no existen (o vienen sin cartas) en español: usar inglés.
    if ((!set || !set.cards || !set.cards.length) && state.lang !== 'en') {
      set = await getJSON(`/en/sets/${encodeURIComponent(setId)}`);
      fallback = true;
    }
    if (!set) throw new Error('Colección no encontrada');
    const data = {
      id: set.id,
      name: set.name,
      logo: set.logo || null,
      symbol: set.symbol || null,
      serie: set.serie || null,
      releaseDate: set.releaseDate || '',
      cardCount: set.cardCount || {},
      fallback,
      cards: (set.cards || []).map((c) => ({ id: c.id, localId: c.localId, name: c.name, image: c.image || null })),
    };
    cacheSet(key, data);
    return data;
  }

  function imageCandidates(set, card, quality) {
    const ext = quality === 'high' ? 'high.webp' : 'low.webp';
    const urls = [];
    if (card.image) urls.push(`${card.image}/${ext}`);
    if (set.serie && set.serie.id) {
      const en = `${ASSETS}/en/${set.serie.id}/${set.id}/${card.localId}/${ext}`;
      if (!urls.includes(en)) urls.push(en);
    }
    return urls;
  }

  // Carga una imagen probando varias URLs; si todas fallan, muestra un marcador.
  function attachImage(img, urls, onFail) {
    let i = 0;
    const next = () => {
      if (i < urls.length) img.src = urls[i++];
      else { img.remove(); onFail && onFail(); }
    };
    img.addEventListener('error', next);
    next();
  }

  // ---------- Vista: inicio ----------
  async function renderHome() {
    document.title = 'Mi Colección Pokémon TCG';
    if (!state.series) {
      app.innerHTML = '<p class="loading">Cargando colecciones…</p>';
      try { state.series = await loadSeries(); }
      catch (e) {
        app.innerHTML = `<p class="error">No se pudieron cargar las colecciones (${esc(e.message)}). Revisa tu conexión y recarga.</p>`;
        return;
      }
    }

    app.innerHTML = `
      <div class="toolbar">
        <input type="search" id="homeSearch" placeholder="Buscar colección…" value="${esc(state.homeQuery)}">
        <label class="chk"><input type="checkbox" id="onlyStarted" ${state.homeOnlyStarted ? 'checked' : ''}> Solo colecciones que he empezado</label>
      </div>
      <div id="seriesList"></div>`;

    const listEl = document.getElementById('seriesList');
    const draw = () => {
      const q = norm(state.homeQuery);
      let html = '';
      for (const serie of state.series) {
        const sets = serie.sets.filter((s) =>
          (!q || norm(s.name).includes(q) || norm(serie.name).includes(q) || norm(s.id).includes(q)) &&
          (!state.homeOnlyStarted || ownedInSet(s.id) > 0)
        );
        if (!sets.length) continue;
        const owned = sets.reduce((a, s) => a + ownedInSet(s.id), 0);
        const total = sets.reduce((a, s) => a + s.total, 0);
        html += `
          <section class="serie">
            <div class="serie-head">
              <h2>${esc(serie.name)}</h2>
              <span class="meta">${owned} / ${total} cartas</span>
            </div>
            <div class="set-grid">${sets.map(setTile).join('')}</div>
          </section>`;
      }
      listEl.innerHTML = html || '<p class="empty">No hay colecciones que coincidan.</p>';
    };

    document.getElementById('homeSearch').addEventListener('input', (e) => { state.homeQuery = e.target.value; draw(); });
    document.getElementById('onlyStarted').addEventListener('change', (e) => { state.homeOnlyStarted = e.target.checked; draw(); });
    draw();
  }

  function setTile(s) {
    const owned = ownedInSet(s.id);
    const p = pct(owned, s.total);
    const complete = s.total > 0 && owned >= s.total;
    const logo = s.logo
      ? `<img loading="lazy" src="${esc(s.logo)}.webp" alt="" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'noimg',textContent:${esc(JSON.stringify(s.name))}}))">`
      : `<span class="noimg">${esc(s.name)}</span>`;
    const symbol = s.symbol ? `<img loading="lazy" src="${esc(s.symbol)}.webp" alt="" onerror="this.remove()">` : '';
    return `
      <a class="set-tile ${complete ? 'complete' : ''}" href="#/set/${encodeURIComponent(s.id)}">
        <div class="set-logo">${logo}</div>
        <div class="set-name">${symbol}${esc(s.name)}</div>
        <div class="bar"><span style="width:${p}%"></span></div>
        <div class="set-count"><span>${owned} / ${s.total}</span><span>${p}%</span></div>
      </a>`;
  }

  // ---------- Vista: colección ----------
  async function renderSet(setId) {
    app.innerHTML = '<p class="loading">Cargando cartas…</p>';
    let set;
    try { set = await loadSet(setId); }
    catch (e) {
      app.innerHTML = `<a class="back" href="#/">← Volver</a><p class="error">No se pudo cargar la colección (${esc(e.message)}).</p>`;
      return;
    }
    if (location.hash !== `#/set/${encodeURIComponent(setId)}`) return; // el usuario ya navegó a otra parte
    document.title = `${set.name} · Mi Colección Pokémon`;

    const total = Math.max(set.cards.length, set.cardCount.total || 0);
    const official = set.cardCount.official || 0;

    app.innerHTML = `
      <a class="back" href="#/">← Todas las colecciones</a>
      <div class="set-header">
        ${set.logo ? `<img class="logo" src="${esc(set.logo)}.webp" alt="" onerror="this.remove()">` : ''}
        <div class="info">
          <h1>${esc(set.name)}</h1>
          <div class="sub">${esc(set.serie ? set.serie.name : '')}${set.releaseDate ? ' · ' + esc(set.releaseDate) : ''}${official ? ` · ${official} cartas oficiales + ${Math.max(0, total - official)} secretas` : ''}</div>
          <div class="big" id="setCount"></div>
          <div class="bar" id="setBar"><span></span></div>
        </div>
      </div>
      ${set.fallback ? '<p class="note">Esta colección no está disponible en español; se muestra en inglés.</p>' : ''}
      <div class="toolbar">
        <input type="search" id="cardSearch" placeholder="Buscar carta por nombre o número…" value="${esc(state.setQuery)}">
        <div class="seg" id="filterSeg">
          <button data-f="all">Todas</button>
          <button data-f="owned">Las tengo</button>
          <button data-f="missing">Me faltan</button>
        </div>
        <button class="btn small" id="markAll">Marcar todas</button>
        <button class="btn small" id="unmarkAll">Desmarcar todas</button>
      </div>
      <div class="card-grid" id="cardGrid"></div>`;

    const grid = document.getElementById('cardGrid');
    const cardEls = new Map();

    const updateHeader = () => {
      const owned = ownedInSet(set.id);
      const p = pct(owned, total);
      document.getElementById('setCount').innerHTML = `${owned} / ${total} <small>(${p}%)</small>`;
      const bar = document.getElementById('setBar');
      bar.firstElementChild.style.width = p + '%';
      bar.classList.toggle('done', owned >= total && total > 0);
      renderTopStats();
    };

    const updateCard = (card) => {
      const el = cardEls.get(card.id);
      if (!el) return;
      const n = qtyOf(set.id, card.id);
      el.classList.toggle('owned', n > 0);
      el.querySelector('.n').textContent = `×${n}`;
      el.querySelector('.check').textContent = n > 0 ? '✓' : '';
    };

    const matches = (card) => {
      const q = norm(state.setQuery);
      if (q && !norm(card.name).includes(q) && !norm(card.localId).includes(q)) return false;
      const n = qtyOf(set.id, card.id);
      if (state.setFilter === 'owned' && !n) return false;
      if (state.setFilter === 'missing' && n) return false;
      return true;
    };

    const drawGrid = () => {
      document.querySelectorAll('#filterSeg button').forEach((b) => b.classList.toggle('on', b.dataset.f === state.setFilter));
      grid.innerHTML = '';
      cardEls.clear();
      const frag = document.createDocumentFragment();
      for (const card of set.cards) {
        if (!matches(card)) continue;
        const el = document.createElement('div');
        el.className = 'card';
        el.dataset.id = card.id;
        el.innerHTML = `
          <div class="img-wrap" title="Pulsa para marcar / desmarcar">
            <span class="check"></span>
            <button class="zoom" title="Ver en grande">🔍</button>
          </div>
          <div class="card-meta">
            <span class="name" title="${esc(card.name)}">${esc(card.name)}</span>
            <span class="num">${esc(card.localId)}${official ? '/' + official : ''}</span>
          </div>
          <div class="qty">
            <button class="minus" title="Quitar una copia">−</button>
            <span class="n"></span>
            <button class="plus" title="Añadir una copia">+</button>
          </div>`;
        const wrap = el.querySelector('.img-wrap');
        const img = document.createElement('img');
        img.loading = 'lazy';
        img.alt = card.name;
        wrap.prepend(img);
        attachImage(img, imageCandidates(set, card, 'low'), () => {
          const ph = document.createElement('div');
          ph.className = 'placeholder';
          ph.textContent = `${card.name} (#${card.localId})`;
          wrap.prepend(ph);
        });
        cardEls.set(card.id, el);
        frag.appendChild(el);
        updateCard(card);
      }
      grid.appendChild(frag);
      if (!cardEls.size) grid.innerHTML = '<p class="empty">No hay cartas que mostrar con este filtro.</p>';
    };

    const cardById = new Map(set.cards.map((c) => [c.id, c]));
    grid.addEventListener('click', (e) => {
      const el = e.target.closest('.card');
      if (!el) return;
      const card = cardById.get(el.dataset.id);
      const n = qtyOf(set.id, card.id);
      if (e.target.closest('.zoom')) { openModal(set, card); return; }
      if (e.target.closest('.plus')) setQty(set.id, card.id, n + 1);
      else if (e.target.closest('.minus')) setQty(set.id, card.id, n - 1);
      else if (e.target.closest('.img-wrap')) setQty(set.id, card.id, n ? 0 : 1);
      else return;
      updateCard(card);
      updateHeader();
      // Si la carta ya no cumple el filtro, ocultarla.
      if (state.setFilter !== 'all' && !matches(card)) {
        el.remove();
        cardEls.delete(card.id);
      }
    });

    document.getElementById('cardSearch').addEventListener('input', (e) => { state.setQuery = e.target.value; drawGrid(); });
    document.getElementById('filterSeg').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      state.setFilter = b.dataset.f;
      drawGrid();
    });
    document.getElementById('markAll').addEventListener('click', () => {
      if (!confirm(`¿Marcar las ${set.cards.length} cartas de «${set.name}» como conseguidas?`)) return;
      set.cards.forEach((c) => { if (!qtyOf(set.id, c.id)) setQty(set.id, c.id, 1); });
      drawGrid(); updateHeader();
    });
    document.getElementById('unmarkAll').addEventListener('click', () => {
      if (!confirm(`¿Desmarcar todas las cartas de «${set.name}»? Se perderán también las cantidades.`)) return;
      delete state.collection[set.id];
      saveCollection();
      drawGrid(); updateHeader();
    });

    drawGrid();
    updateHeader();
  }

  // ---------- Modal ----------
  const modal = document.getElementById('modal');
  const modalImg = document.getElementById('modalImg');
  function openModal(set, card) {
    const fresh = modalImg.cloneNode(); // nuevo <img> para no arrastrar listeners de error
    modalImg.replaceWith(fresh);
    fresh.alt = card.name;
    attachImage(fresh, imageCandidates(set, card, 'high'));
    document.getElementById('modalCaption').textContent = `${card.name} · ${set.name} #${card.localId}`;
    modal.hidden = false;
  }
  function closeModal() { modal.hidden = true; }
  document.getElementById('modalClose').addEventListener('click', closeModal);
  modal.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });

  // ---------- Exportar / importar ----------
  document.getElementById('exportBtn').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify({ version: 1, exported: new Date().toISOString(), sets: state.collection }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `coleccion-pokemon-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  document.getElementById('importInput').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!data || typeof data.sets !== 'object') throw new Error('formato no válido');
      if (!confirm('Esto sustituirá tu colección actual por la del archivo. ¿Continuar?')) return;
      state.collection = data.sets;
      saveCollection();
      route();
    } catch (err) {
      alert('No se pudo importar el archivo: ' + err.message);
    }
  });

  // ---------- Idioma ----------
  langSelect.value = state.lang;
  langSelect.addEventListener('change', () => {
    state.lang = langSelect.value;
    localStorage.setItem(LANG_KEY, state.lang);
    state.series = null;
    route();
  });

  // ---------- Router ----------
  function route() {
    renderTopStats();
    window.scrollTo(0, 0);
    const m = location.hash.match(/^#\/set\/(.+)$/);
    if (m) {
      state.setQuery = '';
      state.setFilter = 'all';
      renderSet(decodeURIComponent(m[1]));
    } else {
      renderHome();
    }
  }
  window.addEventListener('hashchange', route);
  route();
})();
