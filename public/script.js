(() => {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';

  const state = {
    needsSetup: false,
    categories: [],
    links: [],
    activeFilter: 'all', // 'all' | 'pinned' | 'uncategorized' | number (category id)
    search: '',
    pendingConfirm: null,
    returnToLinkModalAfterCat: false
  };

  const el = {
    authScreen: document.getElementById('auth-screen'),
    authTitle: document.getElementById('auth-title'),
    authSubtitle: document.getElementById('auth-subtitle'),
    authForm: document.getElementById('auth-form'),
    authPassword: document.getElementById('auth-password'),
    authConfirmWrap: document.getElementById('auth-confirm-wrap'),
    authPasswordConfirm: document.getElementById('auth-password-confirm'),
    authError: document.getElementById('auth-error'),
    authSubmit: document.getElementById('auth-submit'),
    authSubmitLabel: document.getElementById('auth-submit-label'),

    appShell: document.getElementById('app-shell'),
    totalCount: document.getElementById('total-count'),
    btnNewLink: document.getElementById('btn-new-link'),
    btnBackup: document.getElementById('btn-backup'),
    btnLogout: document.getElementById('btn-logout'),

    searchInput: document.getElementById('search-input'),
    searchClear: document.getElementById('search-clear'),
    categoriesList: document.getElementById('categories-list'),
    btnManageCategories: document.getElementById('btn-manage-categories'),

    pinnedSection: document.getElementById('pinned-section'),
    pinnedList: document.getElementById('pinned-list'),
    pinnedCount: document.getElementById('pinned-count'),

    regularSection: document.getElementById('regular-section'),
    regularEyebrow: document.getElementById('regular-eyebrow'),
    regularHeading: document.getElementById('regular-heading'),
    regularList: document.getElementById('regular-list'),
    regularCount: document.getElementById('regular-count'),

    emptyState: document.getElementById('empty-state'),
    emptyTitle: document.getElementById('empty-title'),
    emptyText: document.getElementById('empty-text'),
    emptyAction: document.getElementById('empty-action'),
    emptyActionLabel: document.getElementById('empty-action-label'),

    linkModal: document.getElementById('link-modal'),
    linkModalTitle: document.getElementById('link-modal-title'),
    linkForm: document.getElementById('link-form'),
    linkId: document.getElementById('link-id'),
    linkUrl: document.getElementById('link-url'),
    linkTitle: document.getElementById('link-title'),
    linkDescription: document.getElementById('link-description'),
    linkCategory: document.getElementById('link-category'),
    linkPinned: document.getElementById('link-pinned'),
    linkFormError: document.getElementById('link-form-error'),
    linkSaveBtn: document.getElementById('link-save-btn'),
    linkSaveLabel: document.getElementById('link-save-label'),
    btnQuickNewCat: document.getElementById('btn-quick-new-cat'),

    categoriesModal: document.getElementById('categories-modal'),
    categoryCreateForm: document.getElementById('category-create-form'),
    newCategoryName: document.getElementById('new-category-name'),
    categoryFormError: document.getElementById('category-form-error'),
    manageCatList: document.getElementById('manage-cat-list'),

    backupModal: document.getElementById('backup-modal'),
    importFileInput: document.getElementById('import-file-input'),
    importError: document.getElementById('import-error'),

    confirmModal: document.getElementById('confirm-modal'),
    confirmTitle: document.getElementById('confirm-title'),
    confirmText: document.getElementById('confirm-text'),
    confirmOkBtn: document.getElementById('confirm-ok-btn'),

    toast: document.getElementById('toast')
  };

  let toastTimer = null;

  function showToast(message) {
    el.toast.textContent = message;
    el.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.toast.hidden = true;
    }, 2800);
  }

  /* Nexus cursor-following flashlight on any .glow-card */
  function attachGlowTracking(card) {
    card.addEventListener('mousemove', (e) => {
      const rect = card.getBoundingClientRect();
      card.style.setProperty('--mouse-x', `${e.clientX - rect.left}px`);
      card.style.setProperty('--mouse-y', `${e.clientY - rect.top}px`);
    });
  }

  document.querySelectorAll('.glow-card').forEach(attachGlowTracking);

  async function api(path, options = {}) {
    const config = {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
      ...options
    };
    if (options.body !== undefined) {
      config.headers['Content-Type'] = 'application/json';
      config.body = JSON.stringify(options.body);
    }

    const res = await fetch(path, config);
    const data = await res.json().catch(() => ({}));

    if (res.status === 401 && !path.startsWith('/api/auth/')) {
      showAuthScreen(false);
      throw new Error('Sessão expirada. Entre novamente.');
    }
    if (!res.ok) {
      throw new Error(data.error || `Erro HTTP ${res.status}`);
    }
    return data;
  }

  function createSvg(paths, size = 15, filled = false) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('fill', filled ? 'currentColor' : 'none');
    if (!filled) {
      svg.setAttribute('stroke', 'currentColor');
      svg.setAttribute('stroke-width', '1.9');
      svg.setAttribute('stroke-linecap', 'round');
      svg.setAttribute('stroke-linejoin', 'round');
    }
    svg.setAttribute('aria-hidden', 'true');
    for (const [tag, attrs] of paths) {
      const node = document.createElementNS(SVG_NS, tag);
      for (const [k, v] of Object.entries(attrs)) {
        node.setAttribute(k, v);
      }
      svg.appendChild(node);
    }
    return svg;
  }

  const ICONS = {
    pinFilled: () => createSvg([
      ['path', { d: 'M16 3H8a1 1 0 0 0-.7 1.7l2.2 2.2v4.6L7.3 14a1 1 0 0 0 .7 1.7H11V21l1 1 1-1v-5.3h3a1 1 0 0 0 .7-1.7l-2.2-2.5V6.9l2.2-2.2A1 1 0 0 0 16 3z' }]
    ], 14, true),
    pinOutline: () => createSvg([
      ['path', { d: 'M12 17v5' }],
      ['path', { d: 'M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z' }]
    ], 14, false),
    edit: () => createSvg([
      ['path', { d: 'M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7' }],
      ['path', { d: 'M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z' }]
    ], 14, false),
    trash: () => createSvg([
      ['polyline', { points: '3 6 5 6 21 6' }],
      ['path', { d: 'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6' }],
      ['path', { d: 'M10 11v6' }],
      ['path', { d: 'M14 11v6' }],
      ['path', { d: 'M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2' }]
    ], 14, false),
    check: () => createSvg([
      ['polyline', { points: '20 6 9 17 4 12' }]
    ], 14, false),
    close: () => createSvg([
      ['line', { x1: '18', y1: '6', x2: '6', y2: '18' }],
      ['line', { x1: '6', y1: '6', x2: '18', y2: '18' }]
    ], 14, false)
  };

  function extractHost(rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol === 'mailto:') return parsed.pathname;
      return parsed.hostname.replace(/^www\./i, '') || rawUrl;
    } catch {
      return rawUrl;
    }
  }

  function badgeLetter(title, url) {
    const clean = (title || extractHost(url) || 'L').trim();
    const match = clean.match(/[a-zA-Z0-9À-ÿ]/);
    return (match ? match[0] : 'L').toUpperCase();
  }

  function categoryMap() {
    const map = new Map();
    for (const c of state.categories) {
      map.set(c.id, c.name);
    }
    return map;
  }

  function createCorners() {
    const frag = document.createDocumentFragment();
    for (const pos of ['tl', 'tr', 'bl', 'br']) {
      const span = document.createElement('span');
      span.className = `corner corner-${pos}`;
      span.setAttribute('aria-hidden', 'true');
      frag.appendChild(span);
    }
    return frag;
  }

  /* ==================== Auth Flow ==================== */
  function showAuthScreen(needsSetup) {
    state.needsSetup = needsSetup;
    el.appShell.hidden = true;
    el.authScreen.hidden = false;
    el.authError.hidden = true;
    el.authForm.reset();

    if (needsSetup) {
      el.authTitle.textContent = 'Criar senha';
      el.authSubtitle.textContent = 'Primeiro acesso: defina uma senha para proteger seus links salvos.';
      el.authConfirmWrap.hidden = false;
      el.authPasswordConfirm.required = true;
      el.authPassword.autocomplete = 'new-password';
      el.authSubmitLabel.textContent = 'Salvar senha e entrar';
    } else {
      el.authTitle.textContent = 'Meus Links';
      el.authSubtitle.textContent = 'Digite sua senha para acessar seus links salvos.';
      el.authConfirmWrap.hidden = true;
      el.authPasswordConfirm.required = false;
      el.authPassword.autocomplete = 'current-password';
      el.authSubmitLabel.textContent = 'Entrar';
    }

    el.authPassword.focus();
  }

  async function showApp() {
    el.authScreen.hidden = true;
    el.appShell.hidden = false;
    await refreshData();
  }

  el.authForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    el.authError.hidden = true;
    const password = el.authPassword.value;

    if (state.needsSetup) {
      if (password.trim().length < 4) {
        el.authError.textContent = 'A senha precisa ter pelo menos 4 caracteres.';
        el.authError.hidden = false;
        return;
      }
      if (password !== el.authPasswordConfirm.value) {
        el.authError.textContent = 'As senhas não conferem.';
        el.authError.hidden = false;
        return;
      }
    }

    el.authSubmit.disabled = true;
    try {
      const endpoint = state.needsSetup ? './api/auth/setup' : './api/auth/login';
      await api(endpoint, { method: 'POST', body: { password } });
      await showApp();
    } catch (err) {
      el.authError.textContent = err.message;
      el.authError.hidden = false;
      el.authPassword.select();
    } finally {
      el.authSubmit.disabled = false;
    }
  });

  el.btnLogout.addEventListener('click', async () => {
    try {
      await api('./api/auth/logout', { method: 'POST' });
    } catch {
      // ignora erro de rede ao sair
    }
    showAuthScreen(false);
  });

  /* ==================== Data Loading & Rendering ==================== */
  async function refreshData() {
    const data = await api('./api/data');
    state.categories = data.categories || [];
    state.links = data.links || [];

    if (typeof state.activeFilter === 'number' && !state.categories.some((c) => c.id === state.activeFilter)) {
      state.activeFilter = 'all';
    }
    if (state.activeFilter === 'pinned' && !state.links.some((l) => l.pinned)) {
      state.activeFilter = 'all';
    }
    if (state.activeFilter === 'uncategorized' && !state.links.some((l) => l.category_id === null)) {
      state.activeFilter = 'all';
    }

    renderAll();
  }

  function renderAll() {
    const total = state.links.length;
    el.totalCount.textContent = `[${String(total).padStart(2, '0')}]`;
    el.totalCount.setAttribute('aria-label', total === 1 ? '1 link salvo' : `${total} links salvos`);
    renderCategoriesBar();
    renderLinks();
    if (el.categoriesModal.open) {
      renderManageCategoriesList();
    }
  }

  function createPill(label, count, filterValue, isPinnedPill = false) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pill' + (state.activeFilter === filterValue ? ' is-active' : '');
    btn.setAttribute('aria-pressed', String(state.activeFilter === filterValue));

    if (isPinnedPill) {
      const icon = ICONS.pinFilled();
      icon.style.color = 'var(--amber)';
      btn.appendChild(icon);
    }

    const text = document.createElement('span');
    text.textContent = label;

    const badge = document.createElement('span');
    badge.className = 'pill-count';
    badge.textContent = `[${count}]`;

    btn.append(text, badge);
    btn.addEventListener('click', () => {
      state.activeFilter = filterValue;
      renderCategoriesBar();
      renderLinks();
    });
    return btn;
  }

  function renderCategoriesBar() {
    const frag = document.createDocumentFragment();
    const total = state.links.length;
    const pinnedCount = state.links.filter((l) => l.pinned).length;
    const uncatCount = state.links.filter((l) => l.category_id === null).length;

    frag.appendChild(createPill('Todos', total, 'all'));
    if (pinnedCount > 0) {
      frag.appendChild(createPill('Fixados', pinnedCount, 'pinned', true));
    }

    for (const cat of state.categories) {
      const count = state.links.filter((l) => l.category_id === cat.id).length;
      frag.appendChild(createPill(cat.name, count, cat.id));
    }

    if (uncatCount > 0) {
      frag.appendChild(createPill('Sem pasta', uncatCount, 'uncategorized'));
    }

    el.categoriesList.replaceChildren(frag);
  }

  function getFilteredLinks() {
    const query = state.search.trim().toLowerCase();
    const cats = categoryMap();

    return state.links.filter((item) => {
      if (state.activeFilter === 'pinned' && !item.pinned) return false;
      if (state.activeFilter === 'uncategorized' && item.category_id !== null) return false;
      if (typeof state.activeFilter === 'number' && item.category_id !== state.activeFilter) return false;

      if (!query) return true;
      const catName = item.category_id ? (cats.get(item.category_id) || '') : '';
      const haystack = `${item.title} ${item.url} ${item.description} ${catName}`.toLowerCase();
      return haystack.includes(query);
    });
  }

  function createBookmarkCard(item, cats) {
    const li = document.createElement('li');
    li.className = 'link-item';

    const card = document.createElement('article');
    card.className = 'bookmark-card glow-card' + (item.pinned ? ' is-pinned' : '');
    attachGlowTracking(card);

    const blob = document.createElement('span');
    blob.className = 'card-blob';
    blob.setAttribute('aria-hidden', 'true');
    card.appendChild(blob);
    card.appendChild(createCorners());

    const mainLink = document.createElement('a');
    mainLink.className = 'bookmark-main';
    mainLink.href = item.url;
    if (/^https?:\/\//i.test(item.url)) {
      mainLink.target = '_blank';
      mainLink.rel = 'noopener noreferrer';
    }

    const badge = document.createElement('span');
    badge.className = 'bookmark-badge';
    badge.setAttribute('aria-hidden', 'true');
    badge.textContent = badgeLetter(item.title, item.url);

    const info = document.createElement('div');
    info.className = 'bookmark-info';

    const titleRow = document.createElement('div');
    titleRow.className = 'bookmark-title-row';

    const titleEl = document.createElement('span');
    titleEl.className = 'bookmark-title';
    titleEl.textContent = item.title;
    titleRow.appendChild(titleEl);

    const hostEl = document.createElement('span');
    hostEl.className = 'bookmark-host';
    hostEl.textContent = extractHost(item.url);

    info.append(titleRow, hostEl);

    if (item.description) {
      const descEl = document.createElement('p');
      descEl.className = 'bookmark-desc';
      descEl.textContent = item.description;
      info.appendChild(descEl);
    }

    const catName = item.category_id ? cats.get(item.category_id) : null;
    const showCatTag = Boolean(catName && typeof state.activeFilter !== 'number');
    if (showCatTag || item.pinned) {
      const meta = document.createElement('div');
      meta.className = 'bookmark-meta';

      if (item.pinned) {
        const pinPill = document.createElement('span');
        pinPill.className = 'pin-status-pill';
        const dot = document.createElement('span');
        dot.className = 'status-dot';
        dot.setAttribute('aria-hidden', 'true');
        const txt = document.createElement('span');
        txt.textContent = 'Fixado';
        pinPill.append(dot, txt);
        meta.appendChild(pinPill);
      }

      if (showCatTag) {
        const tag = document.createElement('span');
        tag.className = 'cat-tag';
        tag.textContent = catName;
        meta.appendChild(tag);
      }
      info.appendChild(meta);
    }

    mainLink.append(badge, info);

    const actions = document.createElement('div');
    actions.className = 'bookmark-actions';

    const pinBtn = document.createElement('button');
    pinBtn.type = 'button';
    pinBtn.className = 'action-btn' + (item.pinned ? ' is-pinned' : '');
    pinBtn.setAttribute('aria-label', item.pinned ? `Desafixar ${item.title}` : `Fixar ${item.title} no topo`);
    pinBtn.title = item.pinned ? 'Desafixar do topo' : 'Fixar no topo';
    pinBtn.appendChild(item.pinned ? ICONS.pinFilled() : ICONS.pinOutline());
    pinBtn.addEventListener('click', () => togglePin(item));

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'action-btn';
    editBtn.setAttribute('aria-label', `Editar ${item.title}`);
    editBtn.title = 'Editar';
    editBtn.appendChild(ICONS.edit());
    editBtn.addEventListener('click', () => openLinkModal(item));

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'action-btn is-danger';
    delBtn.setAttribute('aria-label', `Excluir ${item.title}`);
    delBtn.title = 'Excluir';
    delBtn.appendChild(ICONS.trash());
    delBtn.addEventListener('click', () => confirmDeleteLink(item));

    actions.append(pinBtn, editBtn, delBtn);
    card.append(mainLink, actions);
    li.appendChild(card);
    return li;
  }

  function renderLinks() {
    const filtered = getFilteredLinks();
    const cats = categoryMap();

    if (filtered.length === 0) {
      el.pinnedSection.hidden = true;
      el.regularSection.hidden = true;
      el.emptyState.hidden = false;

      if (state.search.trim()) {
        el.emptyTitle.textContent = 'Nenhum link encontrado';
        el.emptyText.textContent = `Não encontramos resultados para "${state.search.trim()}".`;
        el.emptyActionLabel.textContent = 'Limpar busca';
        el.emptyAction.onclick = () => {
          state.search = '';
          el.searchInput.value = '';
          el.searchClear.hidden = true;
          renderLinks();
          el.searchInput.focus();
        };
      } else {
        const activeCat = typeof state.activeFilter === 'number' ? cats.get(state.activeFilter) : null;
        el.emptyTitle.textContent = activeCat ? `Pasta "${activeCat}" vazia` : 'Nenhum link salvo ainda';
        el.emptyText.textContent = 'Adicione seu primeiro link para mantê-lo sempre acessível em qualquer dispositivo.';
        el.emptyActionLabel.textContent = 'Adicionar link';
        el.emptyAction.onclick = () => openLinkModal(null);
      }
      return;
    }

    el.emptyState.hidden = true;

    const pinnedItems = filtered.filter((l) => l.pinned);
    const regularItems = filtered.filter((l) => !l.pinned);

    if (state.activeFilter === 'pinned') {
      el.pinnedSection.hidden = false;
      el.regularSection.hidden = true;
      el.pinnedCount.textContent = `[${String(pinnedItems.length).padStart(2, '0')}]`;
      const frag = document.createDocumentFragment();
      for (const item of pinnedItems) frag.appendChild(createBookmarkCard(item, cats));
      el.pinnedList.replaceChildren(frag);
      return;
    }

    if (pinnedItems.length > 0) {
      el.pinnedSection.hidden = false;
      el.pinnedCount.textContent = `[${String(pinnedItems.length).padStart(2, '0')}]`;
      const pinFrag = document.createDocumentFragment();
      for (const item of pinnedItems) pinFrag.appendChild(createBookmarkCard(item, cats));
      el.pinnedList.replaceChildren(pinFrag);
    } else {
      el.pinnedSection.hidden = true;
    }

    if (regularItems.length > 0) {
      el.regularSection.hidden = false;
      let heading = 'Todos os links';
      let eyebrow = 'ARCHIVE_02';
      if (typeof state.activeFilter === 'number') {
        heading = cats.get(state.activeFilter) || 'Pasta';
        eyebrow = 'DIRECTORY';
      } else if (state.activeFilter === 'uncategorized') {
        heading = 'Sem pasta';
        eyebrow = 'UNSORTED';
      } else if (pinnedItems.length > 0) {
        heading = 'Outros links';
      }
      el.regularEyebrow.textContent = eyebrow;
      el.regularHeading.textContent = heading;
      el.regularCount.textContent = `[${String(regularItems.length).padStart(2, '0')}]`;

      const regFrag = document.createDocumentFragment();
      for (const item of regularItems) regFrag.appendChild(createBookmarkCard(item, cats));
      el.regularList.replaceChildren(regFrag);
    } else {
      el.regularSection.hidden = true;
    }
  }

  /* ==================== Search & Keyboard Shortcuts ==================== */
  el.searchInput.addEventListener('input', () => {
    state.search = el.searchInput.value;
    el.searchClear.hidden = !state.search;
    renderLinks();
  });

  el.searchClear.addEventListener('click', () => {
    state.search = '';
    el.searchInput.value = '';
    el.searchClear.hidden = true;
    renderLinks();
    el.searchInput.focus();
  });

  document.addEventListener('keydown', (e) => {
    if (el.appShell.hidden) return;
    const tag = document.activeElement?.tagName;
    const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    const anyModalOpen = document.querySelector('dialog[open]') !== null;

    if (e.key === '/' && !inInput && !anyModalOpen) {
      e.preventDefault();
      el.searchInput.focus();
    } else if (e.key === 'Escape' && document.activeElement === el.searchInput && state.search) {
      state.search = '';
      el.searchInput.value = '';
      el.searchClear.hidden = true;
      renderLinks();
    }
  });

  /* ==================== Link CRUD ==================== */
  function populateCategorySelect(selectedId) {
    const frag = document.createDocumentFragment();
    const noneOpt = document.createElement('option');
    noneOpt.value = '';
    noneOpt.textContent = 'Sem pasta';
    frag.appendChild(noneOpt);

    for (const cat of state.categories) {
      const opt = document.createElement('option');
      opt.value = String(cat.id);
      opt.textContent = cat.name;
      frag.appendChild(opt);
    }

    el.linkCategory.replaceChildren(frag);
    el.linkCategory.value = selectedId != null ? String(selectedId) : '';
  }

  function openLinkModal(linkItem) {
    el.linkForm.reset();
    el.linkFormError.hidden = true;

    if (linkItem) {
      el.linkModalTitle.textContent = 'Editar link';
      el.linkSaveLabel.textContent = 'Salvar alterações';
      el.linkId.value = String(linkItem.id);
      el.linkUrl.value = linkItem.url;
      el.linkTitle.value = linkItem.title;
      el.linkDescription.value = linkItem.description || '';
      el.linkPinned.checked = Boolean(linkItem.pinned);
      populateCategorySelect(linkItem.category_id);
    } else {
      el.linkModalTitle.textContent = 'Novo link';
      el.linkSaveLabel.textContent = 'Salvar link';
      el.linkId.value = '';
      el.linkPinned.checked = state.activeFilter === 'pinned';
      const defaultCat = typeof state.activeFilter === 'number' ? state.activeFilter : null;
      populateCategorySelect(defaultCat);
    }

    el.linkModal.showModal();
    el.linkUrl.focus();
  }

  el.btnNewLink.addEventListener('click', () => openLinkModal(null));

  el.linkForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    el.linkFormError.hidden = true;

    const id = el.linkId.value;
    const payload = {
      url: el.linkUrl.value.trim(),
      title: el.linkTitle.value.trim(),
      description: el.linkDescription.value.trim(),
      category_id: el.linkCategory.value ? Number(el.linkCategory.value) : null,
      pinned: el.linkPinned.checked
    };

    el.linkSaveBtn.disabled = true;
    try {
      if (id) {
        await api(`./api/links/${id}`, { method: 'PUT', body: payload });
        showToast('Link atualizado');
      } else {
        await api('./api/links', { method: 'POST', body: payload });
        showToast('Link salvo no vault');
      }
      el.linkModal.close();
      await refreshData();
    } catch (err) {
      el.linkFormError.textContent = err.message;
      el.linkFormError.hidden = false;
    } finally {
      el.linkSaveBtn.disabled = false;
    }
  });

  async function togglePin(item) {
    try {
      const res = await api(`./api/links/${item.id}/pin`, { method: 'PATCH' });
      const nowPinned = res.link?.pinned;
      showToast(nowPinned ? 'Link fixado no topo' : 'Link desafixado');
      await refreshData();
    } catch (err) {
      showToast(err.message);
    }
  }

  function confirmDeleteLink(item) {
    openConfirmModal(
      'Excluir link',
      `Deseja remover "${item.title}" dos seus links salvos?`,
      async () => {
        await api(`./api/links/${item.id}`, { method: 'DELETE' });
        showToast('Link removido');
        await refreshData();
      }
    );
  }

  /* ==================== Categories CRUD ==================== */
  function openCategoriesModal(returnToLinkModal = false) {
    state.returnToLinkModalAfterCat = returnToLinkModal;
    el.categoryFormError.hidden = true;
    el.newCategoryName.value = '';
    renderManageCategoriesList();
    el.categoriesModal.showModal();
    el.newCategoryName.focus();
  }

  el.btnManageCategories.addEventListener('click', () => openCategoriesModal(false));
  el.btnQuickNewCat.addEventListener('click', () => openCategoriesModal(true));

  function renderManageCategoriesList() {
    const frag = document.createDocumentFragment();

    if (state.categories.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'helper-note';
      empty.textContent = 'Nenhuma pasta criada ainda.';
      frag.appendChild(empty);
      el.manageCatList.replaceChildren(frag);
      return;
    }

    for (const cat of state.categories) {
      const li = document.createElement('li');
      li.className = 'manage-cat-row';
      const count = state.links.filter((l) => l.category_id === cat.id).length;

      const renderDisplay = () => {
        li.replaceChildren();

        const left = document.createElement('div');
        left.style.minWidth = '0';
        left.style.display = 'flex';
        left.style.alignItems = 'baseline';

        const nameEl = document.createElement('span');
        nameEl.className = 'manage-cat-name';
        nameEl.textContent = cat.name;

        const metaEl = document.createElement('span');
        metaEl.className = 'manage-cat-meta';
        metaEl.textContent = `[${count}]`;

        left.append(nameEl, metaEl);

        const actions = document.createElement('div');
        actions.className = 'manage-cat-actions';

        const renameBtn = document.createElement('button');
        renameBtn.type = 'button';
        renameBtn.className = 'action-btn';
        renameBtn.setAttribute('aria-label', `Renomear pasta ${cat.name}`);
        renameBtn.title = 'Renomear';
        renameBtn.appendChild(ICONS.edit());
        renameBtn.addEventListener('click', renderEdit);

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'action-btn is-danger';
        delBtn.setAttribute('aria-label', `Excluir pasta ${cat.name}`);
        delBtn.title = 'Excluir pasta';
        delBtn.appendChild(ICONS.trash());
        delBtn.addEventListener('click', () => {
          openConfirmModal(
            'Excluir pasta',
            `Deseja excluir a pasta "${cat.name}"? Os links dentro dela serão mantidos em "Sem pasta".`,
            async () => {
              await api(`./api/categories/${cat.id}`, { method: 'DELETE' });
              showToast('Pasta removida');
              await refreshData();
              if (el.linkModal.open) {
                populateCategorySelect(el.linkCategory.value ? Number(el.linkCategory.value) : null);
              }
            }
          );
        });

        actions.append(renameBtn, delBtn);
        li.append(left, actions);
      };

      const renderEdit = () => {
        li.replaceChildren();
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'cat-edit-input';
        input.value = cat.name;
        input.maxLength = 40;

        const save = async () => {
          const nextName = input.value.trim();
          if (!nextName || nextName === cat.name) {
            renderDisplay();
            return;
          }
          el.categoryFormError.hidden = true;
          try {
            await api(`./api/categories/${cat.id}`, { method: 'PUT', body: { name: nextName } });
            showToast('Pasta renomeada');
            await refreshData();
            if (el.linkModal.open) {
              populateCategorySelect(el.linkCategory.value ? Number(el.linkCategory.value) : null);
            }
          } catch (err) {
            el.categoryFormError.textContent = err.message;
            el.categoryFormError.hidden = false;
          }
        };

        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            save();
          } else if (e.key === 'Escape') {
            e.stopPropagation();
            renderDisplay();
          }
        });

        const actions = document.createElement('div');
        actions.className = 'manage-cat-actions';

        const okBtn = document.createElement('button');
        okBtn.type = 'button';
        okBtn.className = 'action-btn is-pinned';
        okBtn.setAttribute('aria-label', 'Salvar novo nome');
        okBtn.appendChild(ICONS.check());
        okBtn.addEventListener('click', save);

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'action-btn';
        cancelBtn.setAttribute('aria-label', 'Cancelar edição');
        cancelBtn.appendChild(ICONS.close());
        cancelBtn.addEventListener('click', renderDisplay);

        actions.append(okBtn, cancelBtn);
        li.append(input, actions);
        input.focus();
        input.select();
      };

      renderDisplay();
      frag.appendChild(li);
    }

    el.manageCatList.replaceChildren(frag);
  }

  el.categoryCreateForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    el.categoryFormError.hidden = true;
    const name = el.newCategoryName.value.trim();
    if (!name) return;

    try {
      const res = await api('./api/categories', { method: 'POST', body: { name } });
      el.newCategoryName.value = '';
      showToast(`Pasta "${res.category.name}" criada`);
      await refreshData();

      if (state.returnToLinkModalAfterCat && el.linkModal.open) {
        populateCategorySelect(res.category.id);
        el.categoriesModal.close();
        state.returnToLinkModalAfterCat = false;
      }
    } catch (err) {
      el.categoryFormError.textContent = err.message;
      el.categoryFormError.hidden = false;
    }
  });

  /* ==================== Backup (Export / Import) ==================== */
  el.btnBackup.addEventListener('click', () => {
    el.importError.hidden = true;
    el.importFileInput.value = '';
    el.backupModal.showModal();
  });

  el.importFileInput.addEventListener('change', async () => {
    el.importError.hidden = true;
    const file = el.importFileInput.files?.[0];
    if (!file) return;

    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = await api('./api/import', { method: 'POST', body: parsed });
      el.backupModal.close();
      await refreshData();
      showToast(`Importado: ${res.addedLinks} link(s) e ${res.addedCategories} pasta(s)`);
    } catch (err) {
      el.importError.textContent = err.message || 'Arquivo JSON inválido.';
      el.importError.hidden = false;
    } finally {
      el.importFileInput.value = '';
    }
  });

  /* ==================== Confirm & Modal Closing ==================== */
  function openConfirmModal(title, message, onConfirm) {
    el.confirmTitle.textContent = title;
    el.confirmText.textContent = message;
    state.pendingConfirm = onConfirm;
    el.confirmModal.showModal();
    el.confirmOkBtn.focus();
  }

  el.confirmOkBtn.addEventListener('click', async () => {
    const fn = state.pendingConfirm;
    state.pendingConfirm = null;
    if (!fn) return;
    el.confirmOkBtn.disabled = true;
    try {
      await fn();
      el.confirmModal.close();
    } catch (err) {
      showToast(err.message);
    } finally {
      el.confirmOkBtn.disabled = false;
    }
  });

  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const dialog = btn.closest('dialog');
      if (dialog?.open) dialog.close();
    });
  });

  document.querySelectorAll('dialog.modal').forEach((dialog) => {
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) dialog.close();
    });
  });

  /* ==================== Bootstrap ==================== */
  async function init() {
    try {
      const status = await api('./api/auth/status');
      if (status.authenticated) {
        await showApp();
      } else {
        showAuthScreen(Boolean(status.needsSetup));
      }
    } catch {
      showAuthScreen(false);
      el.authError.textContent = 'Não foi possível conectar ao servidor.';
      el.authError.hidden = false;
    }
  }

  init();
})();
