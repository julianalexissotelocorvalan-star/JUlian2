// ==============================================================================
// CUÑADAS CHIC - INTERFAZ SIMPLE Y REACTIVA (3 PESTAÑAS, MOBILE-FIRST)
// Inicio · Mi Ropa · Ventas (+ Equipo/Actividad oculto para administradoras)
// ==============================================================================

const App = {
  currentTab: 'inicio',
  currentUser: null,
  activitySubtab: 'logs',

  // Estado reactivo del negocio
  metricsData: null,
  bales: [],
  garments: [],
  sales: [],
  customers: [],
  allUsersCache: [],

  // Filtros
  selectedBaleFilter: 'all', // 'all' | 'none' | number
  selectedStatusFilter: 'disponible', // 'disponible' | 'vendido'
  ropaSearch: '',
  salesFilter: 'all', // 'all' | 'pending' | 'paid'
  sellPaidState: true,

  // Iniciar la aplicación verificando primero la sesión
  async init() {
    this.bindEvents();
    await this.checkSession();
  },

  // ----------------------------------------------------------------------------
  // UTILIDADES
  // ----------------------------------------------------------------------------
  escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  },

  formatMoney(num) {
    const val = Number(num || 0);
    const hasDecimals = Math.abs(val % 1) > 0.001;
    return '$' + val.toLocaleString('es-AR', {
      minimumFractionDigits: hasDecimals ? 2 : 0,
      maximumFractionDigits: hasDecimals ? 2 : 0
    });
  },

  formatDateTime(iso) {
    if (!iso) return '-';
    const normalized = typeof iso === 'string' && iso.length === 16 && !iso.includes('T')
      ? iso.replace(' ', 'T')
      : iso;
    const date = new Date(normalized);
    if (Number.isNaN(date.getTime())) return String(iso);
    return date.toLocaleString('es-AR', {
      timeZone: 'America/Argentina/Buenos_Aires',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  },

  formatShortDate(iso) {
    if (!iso) return '';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return String(iso).slice(0, 10);
    return date.toLocaleDateString('es-AR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric'
    });
  },

  toast(message, type = 'success') {
    const existing = document.querySelector('.chic-toast');
    if (existing) existing.remove();

    const toast = document.createElement('div');
    toast.className = `chic-toast chic-toast-${type}`;
    const icon = type === 'success' ? '🌸' : '⚠️';
    toast.innerHTML = `<span style="font-size:1.15rem;">${icon}</span> <span>${this.escapeHtml(message)}</span>`;

    Object.assign(toast.style, {
      position: 'fixed',
      bottom: window.innerWidth <= 768 ? '82px' : '24px',
      right: '18px',
      left: window.innerWidth <= 768 ? '18px' : 'auto',
      justifyContent: 'center',
      background: type === 'success' ? 'linear-gradient(135deg, #be185d, #f43f68)' : '#be123c',
      color: '#fff',
      padding: '0.85rem 1.25rem',
      borderRadius: '999px',
      boxShadow: '0 10px 25px rgba(244, 63, 104, 0.35)',
      fontWeight: '800',
      fontSize: '0.92rem',
      display: 'flex',
      alignItems: 'center',
      gap: '0.55rem',
      zIndex: '9999',
      animation: 'fadeIn 0.25s ease'
    });

    document.body.appendChild(toast);
    setTimeout(() => {
      toast.style.transition = 'opacity 0.35s ease';
      toast.style.opacity = '0';
      setTimeout(() => toast.remove(), 350);
    }, 3000);
  },

  openModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) modal.classList.add('active');
  },

  closeAllModals() {
    document.querySelectorAll('.modal-overlay').forEach(m => m.classList.remove('active'));
  },

  // ----------------------------------------------------------------------------
  // AUTENTICACIÓN Y SESIÓN
  // ----------------------------------------------------------------------------
  async checkSession() {
    try {
      const res = await API.getAuthStatus();
      const { needsSetup, authenticated, user } = res.data;
      if (authenticated && user) {
        await this.unlockApp(user);
      } else {
        this.showAuthScreen(Boolean(needsSetup));
      }
    } catch (err) {
      this.showAuthScreen(false, err.message || 'No se pudo verificar la sesión.');
    }
  },

  showAuthScreen(needsSetup = false, errorMsg = '') {
    document.body.classList.add('app-locked');
    this.closeAllModals();

    const screen = document.getElementById('auth-screen');
    const loading = document.getElementById('auth-loading');
    const setupForm = document.getElementById('form-setup');
    const loginForm = document.getElementById('form-login');
    const subtitle = document.getElementById('auth-subtitle');
    const setupErr = document.getElementById('setup-error');
    const loginErr = document.getElementById('login-error');

    if (screen) screen.style.display = 'flex';
    if (loading) loading.style.display = 'none';
    if (setupErr) { setupErr.style.display = 'none'; setupErr.textContent = ''; }
    if (loginErr) { loginErr.style.display = 'none'; loginErr.textContent = ''; }

    if (needsSetup) {
      if (subtitle) subtitle.textContent = 'Creá tu usuario para empezar';
      if (setupForm) setupForm.style.display = 'flex';
      if (loginForm) loginForm.style.display = 'none';
    } else {
      if (subtitle) subtitle.textContent = 'Ingresá con tu usuario para entrar';
      if (setupForm) setupForm.style.display = 'none';
      if (loginForm) loginForm.style.display = 'flex';
      if (errorMsg && loginErr) {
        loginErr.textContent = errorMsg;
        loginErr.style.display = 'block';
      }
    }
  },

  async unlockApp(user) {
    this.currentUser = user;
    this.activitySubtab = 'logs';

    const screen = document.getElementById('auth-screen');
    if (screen) screen.style.display = 'none';
    document.body.classList.remove('app-locked');

    const userMenu = document.getElementById('header-user-menu');
    const userNameEl = document.getElementById('header-user-name');
    if (userMenu) userMenu.style.display = 'inline-flex';
    if (userNameEl) {
      const icon = user.role === 'admin' ? '👑' : '👤';
      const initial = (user.display_name || user.username || '?').trim().charAt(0).toUpperCase();
      userNameEl.title = `${user.display_name} (@${user.username})`;
      userNameEl.innerHTML = `<span class="user-pill-initial">${this.escapeHtml(initial)}</span><span class="user-pill-name">${icon} ${this.escapeHtml(user.display_name)}</span>`;
    }

    const isAdmin = user.role === 'admin';
    document.querySelectorAll('.admin-only').forEach(el => {
      el.style.display = isAdmin ? '' : 'none';
    });

    const firstName = (user.display_name || user.username || '').trim().split(/\s+/)[0];
    const greeting = document.getElementById('inicio-greeting');
    if (greeting) greeting.textContent = firstName ? `¡Hola, ${firstName}! 👋` : '¡Hola! 👋';

    const hash = (window.location.hash || '').toLowerCase();
    const initialTab = isAdmin && (hash === '#actividad' || hash === '#equipo') ? 'activity' : 'inicio';

    this.switchTab(initialTab);
    await this.refreshBusinessData();
  },

  async handleSetup(e) {
    e.preventDefault();
    const errEl = document.getElementById('setup-error');
    const btn = document.getElementById('btn-setup-submit');
    const displayName = document.getElementById('setup-display-name').value.trim();
    const username = document.getElementById('setup-username').value.trim().toLowerCase();
    const password = document.getElementById('setup-password').value;
    const confirmPassword = document.getElementById('setup-password-confirm').value;

    errEl.style.display = 'none';
    if (password !== confirmPassword) {
      errEl.textContent = 'Las contraseñas no coinciden.';
      errEl.style.display = 'block';
      return;
    }

    btn.disabled = true;
    try {
      const res = await API.setupAdmin({ display_name: displayName, username, password });
      document.getElementById('form-setup').reset();
      this.toast(`¡Bienvenida, ${res.data.user.display_name}!`);
      await this.unlockApp(res.data.user);
    } catch (err) {
      errEl.textContent = err.message || 'No se pudo crear el usuario.';
      errEl.style.display = 'block';
    } finally {
      btn.disabled = false;
    }
  },

  async handleLogin(e) {
    e.preventDefault();
    const errEl = document.getElementById('login-error');
    const btn = document.getElementById('btn-login-submit');
    const username = document.getElementById('login-username').value.trim();
    const password = document.getElementById('login-password').value;

    errEl.style.display = 'none';
    btn.disabled = true;
    try {
      const res = await API.login(username, password);
      document.getElementById('login-password').value = '';
      this.toast(`¡Hola, ${res.data.user.display_name}!`);
      await this.unlockApp(res.data.user);
    } catch (err) {
      errEl.textContent = err.message || 'Usuario o contraseña incorrectos.';
      errEl.style.display = 'block';
    } finally {
      btn.disabled = false;
    }
  },

  async logout() {
    try {
      await API.logout();
    } catch (_) {}
    this.handleUnauthorized(false);
    this.toast('Sesión cerrada');
  },

  handleUnauthorized(showExpiredMsg = true) {
    this.currentUser = null;
    this.metricsData = null;
    this.bales = [];
    this.garments = [];
    this.sales = [];
    this.customers = [];
    this.allUsersCache = [];

    const userMenu = document.getElementById('header-user-menu');
    if (userMenu) userMenu.style.display = 'none';
    document.querySelectorAll('.admin-only').forEach(el => {
      el.style.display = 'none';
    });
    const loginPass = document.getElementById('login-password');
    if (loginPass) loginPass.value = '';
    this.showAuthScreen(false, showExpiredMsg ? 'Tu sesión venció. Volvé a ingresar.' : '');
  },

  togglePasswordVisibility(inputId, btn) {
    const input = document.getElementById(inputId);
    if (!input) return;
    const isPassword = input.type === 'password';
    input.type = isPassword ? 'text' : 'password';
    if (btn) btn.textContent = isPassword ? '🙈' : '👁️';
  },

  // ----------------------------------------------------------------------------
  // NAVEGACIÓN (3 PESTAÑAS + RUTA OCULTA ADMIN)
  // ----------------------------------------------------------------------------
  bindEvents() {
    document.querySelectorAll('.nav-tab-btn, .mobile-nav-btn').forEach(btn => {
      btn.addEventListener('click', e => {
        const tab = e.currentTarget.dataset.tab;
        if (tab) this.switchTab(tab);
      });
    });

    document.querySelectorAll('.modal-overlay').forEach(modal => {
      modal.addEventListener('click', e => {
        if (e.target === modal || e.target.closest('.btn-close-modal') || e.target.closest('.btn-cancel-modal')) {
          this.closeAllModals();
        }
      });
    });

    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') this.closeAllModals();
    });

    window.addEventListener('hashchange', () => {
      if (!this.currentUser || this.currentUser.role !== 'admin') return;
      const hash = (window.location.hash || '').toLowerCase();
      if (hash === '#actividad' || hash === '#equipo') {
        this.switchTab('activity');
      }
    });
  },

  async switchTab(tabName) {
    if (tabName === 'activity' && (!this.currentUser || this.currentUser.role !== 'admin')) {
      tabName = 'inicio';
    }
    this.currentTab = tabName;

    document.querySelectorAll('.nav-tab-btn, .mobile-nav-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });

    document.querySelectorAll('.view-section').forEach(view => {
      view.classList.remove('active');
    });

    const activeView = document.getElementById(`view-${tabName}`);
    if (activeView) activeView.classList.add('active');

    if (window.innerWidth <= 768) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    if (tabName === 'activity') {
      await this.loadActivitySection();
    } else if (this.currentUser) {
      if (tabName === 'inicio') this.renderInicio();
      if (tabName === 'ropa') this.renderRopa();
      if (tabName === 'ventas') this.renderVentas();
    }
  },

  // ----------------------------------------------------------------------------
  // SINCRONIZACIÓN REACTIVA AUTOMÁTICA
  // ----------------------------------------------------------------------------
  async refreshBusinessData() {
    if (!this.currentUser) return;
    try {
      const [metricsRes, balesRes, garmentsRes, salesRes, customersRes] = await Promise.all([
        API.getMetrics(),
        API.getBales(),
        API.getGarments(),
        API.getSales(),
        API.getCustomers()
      ]);

      this.metricsData = metricsRes.data;
      this.bales = balesRes.data || [];
      this.garments = garmentsRes.data || [];
      this.sales = salesRes.data || [];
      this.customers = customersRes.data || [];

      if (typeof this.selectedBaleFilter === 'number' && !this.bales.some(b => b.id === this.selectedBaleFilter)) {
        this.selectedBaleFilter = 'all';
      }

      this.updatePendingBadges();
      this.populateBuyersDatalist();
      this.renderInicio();
      this.renderRopa();
      this.renderVentas();
    } catch (err) {
      this.toast('No pudimos actualizar los datos: ' + err.message, 'error');
    }
  },

  updatePendingBadges() {
    const pendingCount = this.sales.filter(s => s.payment_status !== 'pagado').length;
    const deskBadge = document.getElementById('desktop-badge-pending-count');
    const mobBadge = document.getElementById('mobile-badge-pending-count');

    [deskBadge, mobBadge].forEach(badge => {
      if (!badge) return;
      if (pendingCount > 0) {
        badge.style.display = 'inline-flex';
        badge.textContent = String(pendingCount);
      } else {
        badge.style.display = 'none';
      }
    });
  },

  populateBuyersDatalist() {
    const list = document.getElementById('buyers-datalist');
    if (!list) return;
    const seen = new Set();
    const options = [];
    for (const c of this.customers) {
      const label = (c.name || c.instagram || '').trim();
      if (!label) continue;
      const key = label.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      options.push(`<option value="${this.escapeHtml(label)}">`);
    }
    list.innerHTML = options.join('');
  },

  // ----------------------------------------------------------------------------
  // 1. VISTA: INICIO
  // ----------------------------------------------------------------------------
  renderInicio() {
    if (!this.metricsData) return;
    const { summary, balePerformance } = this.metricsData;

    const invested = Number(summary.totalBalesInvested || 0);
    const sold = Number(summary.totalRevenue || 0);
    const pending = Number(summary.pendingReceivables || 0);
    const realProfit = summary.realNetProfit !== undefined
      ? Number(summary.realNetProfit)
      : Number((sold - invested).toFixed(2));

    document.getElementById('kpi-invested').textContent = this.formatMoney(invested);
    const balesCount = this.bales.length;
    document.getElementById('kpi-invested-sub').textContent = balesCount === 0
      ? 'Todavía no anotaste fardos'
      : `${balesCount} fardo${balesCount === 1 ? '' : 's'} cargado${balesCount === 1 ? '' : 's'}`;

    document.getElementById('kpi-sold').textContent = this.formatMoney(sold);
    const salesCount = this.sales.length;
    if (salesCount === 0) {
      document.getElementById('kpi-sold-sub').textContent = 'Todavía no hay ventas';
    } else if (pending > 0) {
      document.getElementById('kpi-sold-sub').textContent = `${salesCount} venta${salesCount === 1 ? '' : 's'} · Falta cobrar ${this.formatMoney(pending)}`;
    } else {
      document.getElementById('kpi-sold-sub').textContent = `${salesCount} venta${salesCount === 1 ? '' : 's'} · ¡Todo cobrado!`;
    }

    const profitCard = document.getElementById('kpi-profit-card');
    const profitEl = document.getElementById('kpi-profit');
    const profitSub = document.getElementById('kpi-profit-sub');

    profitEl.textContent = realProfit < 0
      ? `-${this.formatMoney(Math.abs(realProfit))}`
      : this.formatMoney(realProfit);

    if (invested === 0 && sold === 0) {
      profitCard.classList.add('is-pending');
      profitSub.textContent = 'Anotá tu primer fardo o venta';
    } else if (realProfit >= 0) {
      profitCard.classList.remove('is-pending');
      profitSub.textContent = '¡Ya cubriste los fardos! Es ganancia pura';
    } else {
      profitCard.classList.add('is-pending');
      profitSub.textContent = `Te faltan ${this.formatMoney(Math.abs(realProfit))} para cubrir los fardos`;
    }

    // Barras de progreso por fardo
    const listEl = document.getElementById('inicio-bales-progress');
    if (!listEl) return;

    const list = balePerformance || [];
    if (list.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state-card">
          <div class="empty-state-icon">📦</div>
          <h4>Todavía no anotaste ningún fardo</h4>
          <p>Cargá tu primer fardo para ver cuánto vas recuperando con cada venta.</p>
          <button type="button" class="btn btn-gold" onclick="App.chooseNewBale()">+ Anotar mi primer fardo</button>
        </div>
      `;
      return;
    }

    listEl.innerHTML = list.map(b => {
      const bInvested = Number(b.invested_cost || 0);
      const bRecovered = Number(b.recovered_revenue || 0);
      const pct = b.recoveryProgress !== undefined
        ? Number(b.recoveryProgress)
        : (bInvested > 0 ? Math.min(100, Math.round((bRecovered / bInvested) * 100)) : 0);
      const rawPct = b.rawProgress !== undefined
        ? Number(b.rawProgress)
        : (bInvested > 0 ? Math.round((bRecovered / bInvested) * 100) : 0);
      const isPaidOff = Boolean(b.isPaidOff) || (bInvested > 0 && bRecovered >= bInvested);
      const avail = Number(b.available_pieces || 0);
      const soldPieces = Number(b.sold_pieces || 0);

      let copyLine = '';
      if (bInvested <= 0) {
        copyLine = `Vendiste ${this.formatMoney(bRecovered)} (sin costo cargado)`;
      } else if (isPaidOff) {
        const extra = Math.max(0, bRecovered - bInvested);
        copyLine = `${this.formatMoney(bRecovered)} de ${this.formatMoney(bInvested)} · +${this.formatMoney(extra)} de ganancia`;
      } else {
        copyLine = `Recuperaste el ${rawPct}% (${this.formatMoney(bRecovered)} de ${this.formatMoney(bInvested)})`;
      }

      return `
        <div class="bale-progress-card ${isPaidOff ? 'is-paid-off' : ''}" onclick="App.openBaleInRopa(${b.id})" role="button" tabindex="0">
          ${isPaidOff ? `<div class="bale-paid-badge">🏆 ¡Fardo pagado! Todo lo demás es ganancia</div>` : ''}
          <div class="bale-progress-top">
            <div>
              <div class="bale-progress-name">${this.escapeHtml(b.name)}</div>
              <div class="bale-progress-copy">${this.escapeHtml(copyLine)}</div>
            </div>
            <strong style="font-size:1.1rem; color:${isPaidOff ? '#047857' : 'var(--pink-deep)'};">${bInvested > 0 ? `${Math.min(100, pct)}%` : ''}</strong>
          </div>
          <div class="bale-progress-track">
            <div class="bale-progress-fill ${isPaidOff ? 'is-paid-off' : ''}" style="width:${bInvested > 0 ? pct : 0}%;"></div>
          </div>
          <div class="bale-progress-meta">
            <span>${avail} disponible${avail === 1 ? '' : 's'} · ${soldPieces} vendida${soldPieces === 1 ? '' : 's'}</span>
            <span class="bale-progress-link">Ver prendas →</span>
          </div>
        </div>
      `;
    }).join('');
  },

  openBaleInRopa(baleId) {
    this.selectedBaleFilter = Number(baleId);
    this.selectedStatusFilter = 'disponible';
    this.ropaSearch = '';
    const searchEl = document.getElementById('ropa-search');
    if (searchEl) searchEl.value = '';
    this.switchTab('ropa');
  },

  // ----------------------------------------------------------------------------
  // 2. VISTA: MI ROPA (FARDOS + STOCK UNIFICADOS)
  // ----------------------------------------------------------------------------
  selectBaleChip(value) {
    if (value === 'all' || value === 'none') {
      this.selectedBaleFilter = value;
    } else {
      this.selectedBaleFilter = parseInt(value, 10);
    }
    this.renderRopa();
  },

  selectStatusFilter(status) {
    this.selectedStatusFilter = status === 'vendido' ? 'vendido' : 'disponible';
    this.renderRopa();
  },

  onRopaSearch(val) {
    this.ropaSearch = String(val || '').trim().toLowerCase();
    this.renderRopa();
  },

  getGarmentsMatchingBaleAndSearch() {
    return this.garments.filter(g => {
      if (this.selectedBaleFilter === 'none') {
        if (g.bale_id) return false;
      } else if (typeof this.selectedBaleFilter === 'number') {
        if (Number(g.bale_id) !== this.selectedBaleFilter) return false;
      }
      if (this.ropaSearch) {
        const hay = `${g.name || ''} ${g.sku || ''} ${g.bale_name || ''}`.toLowerCase();
        if (!hay.includes(this.ropaSearch)) return false;
      }
      return true;
    });
  },

  renderRopa() {
    const chipsContainer = document.getElementById('ropa-bale-chips');
    const bannerEl = document.getElementById('selected-bale-banner');
    const listEl = document.getElementById('ropa-garments-list');
    if (!chipsContainer || !listEl) return;

    // 1. Chips de fardos
    const hasLoose = this.garments.some(g => !g.bale_id && g.brand !== 'Venta rápida');
    const chips = [
      { value: 'all', label: 'Todos' },
      ...this.bales.map(b => ({ value: String(b.id), label: b.name }))
    ];
    if (hasLoose || this.selectedBaleFilter === 'none') {
      chips.push({ value: 'none', label: 'Sin fardo' });
    }

    chipsContainer.innerHTML = chips.map(ch => {
      const isActive = String(this.selectedBaleFilter) === ch.value;
      return `<button type="button" class="bale-chip ${isActive ? 'active' : ''}" onclick="App.selectBaleChip('${ch.value}')">${this.escapeHtml(ch.label)}</button>`;
    }).join('');

    // 2. Contadores y toggle Disponibles / Vendidas
    const matched = this.getGarmentsMatchingBaleAndSearch();
    const availCount = matched.filter(g => g.status !== 'vendido').length;
    const soldCount = matched.filter(g => g.status === 'vendido').length;

    document.getElementById('count-disponible').textContent = String(availCount);
    document.getElementById('count-vendido').textContent = String(soldCount);
    document.getElementById('btn-status-disponible').classList.toggle('active', this.selectedStatusFilter === 'disponible');
    document.getElementById('btn-status-vendido').classList.toggle('active', this.selectedStatusFilter === 'vendido');

    // 3. Banner contextual si hay un fardo seleccionado
    if (bannerEl) {
      if (typeof this.selectedBaleFilter === 'number') {
        const bale = this.bales.find(b => b.id === this.selectedBaleFilter);
        if (bale) {
          const bCost = Number(bale.calculated_total_cost || bale.purchase_cost || 0);
          const bRec = Number(bale.total_recovered || 0);
          const pct = bCost > 0 ? Math.round((bRec / bCost) * 100) : 0;
          const isPaidOff = bCost > 0 && bRec >= bCost;
          bannerEl.style.display = 'flex';
          bannerEl.innerHTML = `
            <div class="selected-bale-info">
              <h4>📦 ${this.escapeHtml(bale.name)}</h4>
              <p>${bCost > 0
                ? (isPaidOff
                    ? `🏆 ¡Fardo pagado! Recuperaste ${this.formatMoney(bRec)} de ${this.formatMoney(bCost)}`
                    : `Recuperaste el ${pct}% (${this.formatMoney(bRec)} de ${this.formatMoney(bCost)})`)
                : `Costo: ${this.formatMoney(bCost)} · Recuperado: ${this.formatMoney(bRec)}`}</p>
            </div>
            <div class="selected-bale-actions">
              <button type="button" class="btn btn-sm btn-primary-pink" onclick="App.chooseNewGarment(${bale.id})">+ Agregar prenda a este fardo</button>
              <button type="button" class="btn-garment-icon" title="Editar fardo" onclick="App.openEditBaleModal(${bale.id})">✏️</button>
              <button type="button" class="btn-garment-icon btn-del" title="Borrar fardo" onclick="App.deleteBale(${bale.id})">🗑️</button>
            </div>
          `;
        } else {
          bannerEl.style.display = 'none';
        }
      } else {
        bannerEl.style.display = 'none';
      }
    }

    // 4. Tarjetas de prendas
    const filtered = matched.filter(g => this.selectedStatusFilter === 'vendido'
      ? g.status === 'vendido'
      : g.status !== 'vendido'
    );

    if (filtered.length === 0) {
      const isAvail = this.selectedStatusFilter === 'disponible';
      const emptyBaleId = typeof this.selectedBaleFilter === 'number' ? this.selectedBaleFilter : null;
      listEl.innerHTML = `
        <div class="empty-state-card">
          <div class="empty-state-icon">${isAvail ? '👗' : '🎉'}</div>
          <h4>${isAvail ? 'No hay prendas disponibles acá' : 'Todavía no hay prendas vendidas acá'}</h4>
          <p>${this.ropaSearch
            ? 'Probá con otra palabra en el buscador.'
            : (isAvail ? 'Tocá "+ Nuevo" para cargar un fardo o agregar tu próxima prenda.' : 'Cuando marques una prenda como "¡Vendida!", va a aparecer acá.')}</p>
          ${isAvail && !this.ropaSearch
            ? `<button type="button" class="btn btn-primary-pink" onclick="${emptyBaleId ? `App.chooseNewGarment(${emptyBaleId})` : 'App.openNewChoiceModal()'}">${emptyBaleId ? '+ Agregar prenda a este fardo' : '+ Nuevo'}</button>`
            : ''}
        </div>
      `;
      return;
    }

    listEl.innerHTML = filtered.map(g => {
      const isSold = g.status === 'vendido';
      const baleLabel = g.bale_name ? `<span class="garment-bale-tag">📦 ${this.escapeHtml(g.bale_name)}</span>` : '';
      const skuLabel = g.sku ? `<span class="sku-chip" style="font-size:0.74rem;">${this.escapeHtml(g.sku)}</span>` : '';

      return `
        <div class="garment-card ${isSold ? 'is-sold' : ''}">
          <div class="garment-card-top">
            <div style="min-width:0;">
              <div class="garment-card-title">${this.escapeHtml(g.name)}</div>
              <div class="garment-card-meta">
                ${skuLabel}
                ${baleLabel}
              </div>
            </div>
            <div class="garment-card-price">${this.formatMoney(g.sale_price)}</div>
          </div>

          <div class="garment-card-actions">
            ${isSold
              ? `<span class="sold-pill-badge">✓ Vendida</span>`
              : `<button type="button" class="btn-sold-cta" onclick="App.openQuickSellModal(${g.id})">¡Vendida!</button>`}
            <button type="button" class="btn-garment-icon" title="Editar prenda" onclick="App.openEditGarmentModal(${g.id})">✏️</button>
            <button type="button" class="btn-garment-icon btn-del" title="Borrar prenda" onclick="App.deleteGarment(${g.id})">🗑️</button>
          </div>
        </div>
      `;
    }).join('');
  },

  // ----------------------------------------------------------------------------
  // SELECTOR "+ NUEVO" Y MODALES DE FARDO / PRENDA
  // ----------------------------------------------------------------------------
  openNewChoiceModal() {
    this.openModal('modal-new-choice');
  },

  chooseNewBale() {
    this.closeAllModals();
    document.getElementById('bale-modal-title').textContent = '📦 Anotar Fardo nuevo';
    document.getElementById('form-bale').reset();
    document.getElementById('bale-id').value = '';
    document.getElementById('bale-date').value = new Date().toISOString().slice(0, 10);
    this.openModal('modal-bale');
    setTimeout(() => document.getElementById('bale-name')?.focus(), 80);
  },

  openEditBaleModal(id) {
    const bale = this.bales.find(b => b.id === id);
    if (!bale) return;
    document.getElementById('bale-modal-title').textContent = '✏️ Editar Fardo';
    document.getElementById('bale-id').value = bale.id;
    document.getElementById('bale-name').value = bale.name || '';
    document.getElementById('bale-purchase-cost').value = bale.calculated_total_cost || bale.purchase_cost || 0;
    const rawDate = bale.arrival_date ? String(bale.arrival_date).slice(0, 10) : '';
    document.getElementById('bale-date').value = rawDate;
    this.openModal('modal-bale');
  },

  async saveBale(e) {
    e.preventDefault();
    const id = document.getElementById('bale-id').value;
    const name = document.getElementById('bale-name').value.trim();
    const cost = parseFloat(document.getElementById('bale-purchase-cost').value) || 0;
    const dateVal = document.getElementById('bale-date').value || new Date().toISOString().slice(0, 10);

    try {
      if (id) {
        await API.updateBale(id, {
          name,
          purchase_cost: cost,
          shipping_cost: 0,
          customs_cost: 0,
          other_expenses: 0,
          arrival_date: dateVal
        });
        this.toast('Fardo actualizado');
      } else {
        const res = await API.createBale({
          name,
          category: 'Varios',
          purchase_cost: cost,
          arrival_date: dateVal,
          status: 'abierto_activo'
        });
        if (res.data && res.data.id) {
          this.selectedBaleFilter = res.data.id;
        }
        this.toast('¡Fardo anotado!');
      }
      this.closeAllModals();
      await this.refreshBusinessData();
    } catch (err) {
      this.toast(err.message, 'error');
    }
  },

  async deleteBale(id) {
    if (!confirm('¿Segura que querés borrar este fardo? Las prendas quedarán guardadas sin fardo.')) return;
    try {
      await API.deleteBale(id);
      if (this.selectedBaleFilter === id) this.selectedBaleFilter = 'all';
      this.toast('Fardo borrado');
      await this.refreshBusinessData();
    } catch (err) {
      this.toast(err.message, 'error');
    }
  },

  populateGarmentBaleSelect(selectedId = '') {
    const select = document.getElementById('garment-bale-id');
    if (!select) return;
    select.innerHTML = `<option value="">Sin fardo / Ropa suelta</option>` + this.bales.map(b =>
      `<option value="${b.id}">${this.escapeHtml(b.name)}</option>`
    ).join('');
    select.value = selectedId ? String(selectedId) : '';
  },

  chooseNewGarment(preselectedBaleId = null) {
    this.closeAllModals();
    document.getElementById('garment-modal-title').textContent = '👗 Agregar Prenda';
    document.getElementById('form-garment').reset();
    document.getElementById('garment-id').value = '';

    const defaultBaleId = preselectedBaleId !== null
      ? preselectedBaleId
      : (typeof this.selectedBaleFilter === 'number' ? this.selectedBaleFilter : '');
    this.populateGarmentBaleSelect(defaultBaleId);

    this.openModal('modal-garment');
    setTimeout(() => document.getElementById('garment-name')?.focus(), 80);
  },

  openEditGarmentModal(id) {
    const garment = this.garments.find(g => g.id === id);
    if (!garment) return;

    document.getElementById('garment-modal-title').textContent = '✏️ Editar Prenda';
    document.getElementById('garment-id').value = garment.id;
    document.getElementById('garment-name').value = garment.name || '';
    document.getElementById('garment-sale-price').value = garment.sale_price ?? '';
    document.getElementById('garment-sku').value = garment.sku || '';
    this.populateGarmentBaleSelect(garment.bale_id || '');
    this.openModal('modal-garment');
  },

  async saveGarment(e) {
    e.preventDefault();
    const id = document.getElementById('garment-id').value;
    const name = document.getElementById('garment-name').value.trim();
    const salePrice = parseFloat(document.getElementById('garment-sale-price').value) || 0;
    const baleIdVal = document.getElementById('garment-bale-id').value;
    const skuVal = document.getElementById('garment-sku').value.trim();

    try {
      if (id) {
        const payload = {
          name,
          sale_price: salePrice,
          bale_id: baleIdVal ? parseInt(baleIdVal, 10) : null
        };
        if (skuVal) payload.sku = skuVal;
        await API.updateGarment(id, payload);
        this.toast('Prenda actualizada');
      } else {
        await API.createGarment({
          name,
          sale_price: salePrice,
          bale_id: baleIdVal ? parseInt(baleIdVal, 10) : null,
          sku: skuVal,
          category: 'Varios',
          status: 'disponible'
        });
        this.toast('¡Prenda agregada!');
      }
      this.closeAllModals();
      await this.refreshBusinessData();
    } catch (err) {
      this.toast(err.message, 'error');
    }
  },

  async deleteGarment(id) {
    if (!confirm('¿Segura que querés borrar esta prenda?')) return;
    try {
      await API.deleteGarment(id);
      this.toast('Prenda borrada');
      await this.refreshBusinessData();
    } catch (err) {
      this.toast(err.message, 'error');
    }
  },

  // ----------------------------------------------------------------------------
  // FLUJO DE VENTA EN 2 CLICS ("¡VENDIDA!")
  // ----------------------------------------------------------------------------
  openQuickSellModal(garmentId) {
    const garment = this.garments.find(g => g.id === garmentId);
    if (!garment) return;

    document.getElementById('sell-garment-id').value = garment.id;
    document.getElementById('sell-garment-preview').innerHTML = `
      <span>${this.escapeHtml(garment.name)}</span>
      <span style="color:var(--pink-deep);">${this.formatMoney(garment.sale_price)}</span>
    `;
    document.getElementById('sell-buyer-name').value = '';
    document.getElementById('sell-final-price').value = Number(garment.sale_price || 0);
    this.setSellPaidState(true);

    this.openModal('modal-quick-sell');
    setTimeout(() => document.getElementById('sell-buyer-name')?.focus(), 80);
  },

  setSellPaidState(isPaid) {
    this.sellPaidState = Boolean(isPaid);
    const yesBtn = document.getElementById('btn-sell-paid-yes');
    const noBtn = document.getElementById('btn-sell-paid-no');
    if (yesBtn) yesBtn.className = `pay-toggle-btn ${this.sellPaidState ? 'active-paid' : ''}`;
    if (noBtn) noBtn.className = `pay-toggle-btn ${!this.sellPaidState ? 'active-owes' : ''}`;
  },

  async submitQuickSell(e) {
    e.preventDefault();
    const garmentId = parseInt(document.getElementById('sell-garment-id').value, 10);
    const buyerName = document.getElementById('sell-buyer-name').value.trim();
    const finalPrice = parseFloat(document.getElementById('sell-final-price').value);
    const btn = document.getElementById('btn-confirm-sell');

    if (Number.isNaN(finalPrice) || finalPrice < 0) {
      this.toast('Revisá el precio final', 'error');
      return;
    }

    btn.disabled = true;
    try {
      await API.createSale({
        buyer_name: buyerName,
        items: [{ id: garmentId, final_price: finalPrice }],
        payment_status: this.sellPaidState ? 'pagado' : 'pendiente',
        amount_paid: this.sellPaidState ? finalPrice : 0
      });

      this.closeAllModals();
      this.toast(this.sellPaidState ? '🎉 ¡Venta anotada y cobrada!' : '⏳ Venta anotada como "Me debe"');
      await this.refreshBusinessData();
    } catch (err) {
      this.toast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  },

  // ----------------------------------------------------------------------------
  // 3. VISTA: VENTAS (HISTORIAL + CLIENTAS)
  // ----------------------------------------------------------------------------
  selectSalesFilter(filter) {
    this.salesFilter = ['pending', 'paid'].includes(filter) ? filter : 'all';
    this.renderVentas();
  },

  renderVentas() {
    const listEl = document.getElementById('ventas-list');
    const bannerEl = document.getElementById('ventas-pending-banner');
    if (!listEl) return;

    const pendingSales = this.sales.filter(s => s.payment_status !== 'pagado');
    const paidSales = this.sales.filter(s => s.payment_status === 'pagado');

    document.getElementById('sales-count-all').textContent = String(this.sales.length);
    document.getElementById('sales-count-pending').textContent = String(pendingSales.length);
    document.getElementById('sales-count-paid').textContent = String(paidSales.length);

    document.querySelectorAll('.sales-filter-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.salesFilter === this.salesFilter);
    });

    if (bannerEl) {
      if (pendingSales.length > 0) {
        const pendingTotal = pendingSales.reduce((sum, s) => sum + Math.max(0, Number(s.total_amount || 0) - Number(s.amount_paid || 0)), 0);
        bannerEl.style.display = 'flex';
        bannerEl.textContent = `⏳ Te deben ${this.formatMoney(pendingTotal)} en ${pendingSales.length} venta${pendingSales.length === 1 ? '' : 's'}`;
      } else {
        bannerEl.style.display = 'none';
      }
    }

    const filtered = this.salesFilter === 'pending'
      ? pendingSales
      : (this.salesFilter === 'paid' ? paidSales : this.sales);

    if (filtered.length === 0) {
      const emptyMsg = this.salesFilter === 'pending'
        ? { icon: '🎉', title: '¡Nadie te debe plata!', text: 'Todas tus ventas están al día.' }
        : (this.salesFilter === 'paid'
            ? { icon: '🧾', title: 'Todavía no hay ventas pagadas', text: 'Cuando cobres una prenda, va a aparecer acá.' }
            : { icon: '🛍️', title: 'Todavía no hay ventas', text: 'Entrá a "Mi Ropa" y tocá "¡Vendida!" en la primera prenda que vendas.' });
      listEl.innerHTML = `
        <div class="empty-state-card">
          <div class="empty-state-icon">${emptyMsg.icon}</div>
          <h4>${emptyMsg.title}</h4>
          <p>${emptyMsg.text}</p>
        </div>
      `;
      return;
    }

    listEl.innerHTML = filtered.map(s => {
      const isPending = s.payment_status !== 'pagado';
      const total = Number(s.total_amount || 0);
      const paid = Number(s.amount_paid || 0);
      const remaining = Math.max(0, total - paid);
      const buyer = s.customer_name || s.customer_instagram || 'Sin nombre';
      const igExtra = s.customer_name && s.customer_instagram && s.customer_instagram !== s.customer_name
        ? ` <span style="color:var(--text-muted); font-weight:700; font-size:0.86rem;">(${this.escapeHtml(s.customer_instagram)})</span>`
        : '';
      const itemsText = s.items_summary || `${s.items_count || 1} prenda${s.items_count === 1 ? '' : 's'}`;

      const statusHtml = isPending
        ? `<span class="badge badge-amber">⏳ Falta pagar${paid > 0 ? ` ${this.formatMoney(remaining)}` : ''}</span>`
        : `<span class="badge badge-green">✓ Pagada</span>`;

      return `
        <div class="sale-card ${isPending ? 'is-pending' : ''}">
          <div class="sale-card-top">
            <div style="min-width:0;">
              <div class="sale-card-buyer">${this.escapeHtml(buyer)}${igExtra}</div>
              <div class="sale-card-items">👗 ${this.escapeHtml(itemsText)}</div>
            </div>
            <div class="sale-card-amount">${this.formatMoney(total)}</div>
          </div>

          <div class="sale-card-bottom">
            <div style="display:flex; align-items:center; gap:0.55rem; flex-wrap:wrap;">
              ${statusHtml}
              <span class="sale-card-date">${this.escapeHtml(this.formatDateTime(s.sale_date))}</span>
            </div>
            ${isPending
              ? `<button type="button" class="btn-mark-paid" onclick="App.markSaleAsPaid(${s.id}, ${total})">✓ Marcar como pagado</button>`
              : ''}
          </div>
        </div>
      `;
    }).join('');
  },

  async markSaleAsPaid(saleId, totalAmount) {
    try {
      await API.updateSalePayment(saleId, 'pagado', totalAmount);
      this.toast('✅ ¡Marcada como pagada!');
      await this.refreshBusinessData();
    } catch (err) {
      this.toast(err.message, 'error');
    }
  },

  // ----------------------------------------------------------------------------
  // VISTA OCULTA ADMIN: ACTIVIDAD Y EQUIPO
  // ----------------------------------------------------------------------------
  async loadActivitySection() {
    this.switchActivitySubtab(this.activitySubtab || 'logs', false);
    await this.loadActivityLogs();
    await this.loadUsers();
  },

  switchActivitySubtab(subtab, reload = true) {
    this.activitySubtab = subtab === 'users' ? 'users' : 'logs';

    document.querySelectorAll('.activity-subtab-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.subtab === this.activitySubtab);
    });

    const logsPanel = document.getElementById('activity-panel-logs');
    const usersPanel = document.getElementById('activity-panel-users');
    if (logsPanel) logsPanel.style.display = this.activitySubtab === 'logs' ? 'block' : 'none';
    if (usersPanel) usersPanel.style.display = this.activitySubtab === 'users' ? 'block' : 'none';

    if (reload) {
      if (this.activitySubtab === 'logs') this.loadActivityLogs();
      else this.loadUsers();
    }
  },

  getActionBadgeMeta(action) {
    switch (action) {
      case 'crear': return { label: 'Creó', cls: 'badge-action-create' };
      case 'editar': return { label: 'Editó', cls: 'badge-action-edit' };
      case 'eliminar': return { label: 'Borró', cls: 'badge-action-delete' };
      case 'desempacar': return { label: 'Desempacó', cls: 'badge-action-create' };
      case 'cobrar': return { label: 'Venta', cls: 'badge-action-sale' };
      case 'actualizar_pago': return { label: 'Pago', cls: 'badge-action-edit' };
      case 'login': return { label: 'Ingresó', cls: 'badge-action-session' };
      case 'logout': return { label: 'Salió', cls: 'badge-action-session' };
      default: return { label: action || 'Acción', cls: 'badge-action-edit' };
    }
  },

  getEntityLabel(entity) {
    const map = {
      venta: 'Ventas',
      prenda: 'Prendas',
      fardo: 'Fardos',
      clienta: 'Clientas',
      gasto: 'Gastos',
      usuario: 'Usuarios',
      sesion: 'Sesión'
    };
    return map[entity] || entity || '-';
  },

  async loadActivityLogs() {
    const tbody = document.getElementById('activity-tbody');
    const userSelect = document.getElementById('act-filter-user');
    const entitySelect = document.getElementById('act-filter-entity');
    const actionSelect = document.getElementById('act-filter-action');
    const searchInput = document.getElementById('act-filter-search');

    const filters = {
      user_id: userSelect ? userSelect.value : '',
      entity_type: entitySelect ? entitySelect.value : '',
      action: actionSelect ? actionSelect.value : '',
      search: searchInput ? searchInput.value.trim() : '',
      limit: 150
    };

    try {
      const res = await API.getActivity(filters);
      const { logs, summary, users } = res.data;
      this.allUsersCache = users || [];

      document.getElementById('act-kpi-total').textContent = String(summary.totalActions || 0);
      document.getElementById('act-kpi-today').textContent = String(summary.todayActions || 0);
      document.getElementById('act-kpi-users').textContent = String(summary.activeUsers || 0);
      if (summary.topUser) {
        document.getElementById('act-kpi-top').textContent = summary.topUser.display_name;
        document.getElementById('act-kpi-top-sub').textContent = `${summary.topUser.count} movimiento${summary.topUser.count === 1 ? '' : 's'}`;
      } else {
        document.getElementById('act-kpi-top').textContent = '-';
        document.getElementById('act-kpi-top-sub').textContent = 'Sin movimientos aún';
      }

      if (userSelect) {
        const previousVal = userSelect.value;
        userSelect.innerHTML = `<option value="">Todos los usuarios</option>` + (users || []).map(u =>
          `<option value="${u.id}">${this.escapeHtml(u.display_name)} (@${this.escapeHtml(u.username)})</option>`
        ).join('');
        userSelect.value = previousVal;
      }

      if (!tbody) return;
      if (!logs || logs.length === 0) {
        tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding:3rem; color:var(--text-muted);">🌸 No hay movimientos para mostrar con estos filtros</td></tr>`;
        return;
      }

      tbody.innerHTML = logs.map(log => {
        const meta = this.getActionBadgeMeta(log.action);
        const initial = (log.display_name || log.username || '?').trim().charAt(0).toUpperCase();
        return `
          <tr>
            <td data-label="Fecha y Hora" style="white-space:nowrap; font-size:0.84rem; color:var(--text-secondary);">
              ${this.escapeHtml(this.formatDateTime(log.created_at))}
            </td>
            <td data-label="Usuario">
              <div class="user-cell">
                <span class="user-avatar-mini">${this.escapeHtml(initial)}</span>
                <div>
                  <div style="font-weight:800; color:var(--text-primary);">${this.escapeHtml(log.display_name)}</div>
                  <div style="font-size:0.75rem; color:var(--text-muted);">@${this.escapeHtml(log.username)}</div>
                </div>
              </div>
            </td>
            <td data-label="Acción"><span class="badge ${meta.cls}">${this.escapeHtml(meta.label)}</span></td>
            <td data-label="Módulo"><span class="sku-chip">${this.escapeHtml(this.getEntityLabel(log.entity_type))}</span></td>
            <td data-label="Detalle" style="font-weight:600; color:var(--text-primary);">${this.escapeHtml(log.summary)}</td>
          </tr>
        `;
      }).join('');
    } catch (err) {
      this.toast('Error al cargar actividad: ' + err.message, 'error');
    }
  },

  async loadUsers() {
    const tbody = document.getElementById('users-tbody');
    try {
      const res = await API.getUsers();
      this.allUsersCache = res.data || [];
      if (!tbody) return;

      if (this.allUsersCache.length === 0) {
        tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; padding:3rem; color:var(--text-muted);">No hay usuarios cargados</td></tr>`;
        return;
      }

      tbody.innerHTML = this.allUsersCache.map(u => {
        const isSelf = this.currentUser && u.id === this.currentUser.id;
        const roleBadge = u.role === 'admin'
          ? `<span class="badge badge-action-sale">👑 Administradora</span>`
          : `<span class="badge badge-action-session">🛍️ Vendedora</span>`;
        const statusBadge = u.active
          ? `<span class="badge badge-green">Activo</span>`
          : `<span class="badge badge-action-delete">Desactivado</span>`;
        const initial = (u.display_name || u.username || '?').trim().charAt(0).toUpperCase();

        return `
          <tr>
            <td data-label="Persona">
              <div class="user-cell">
                <span class="user-avatar-mini">${this.escapeHtml(initial)}</span>
                <div style="font-weight:800; color:var(--text-primary);">
                  ${this.escapeHtml(u.display_name)} ${isSelf ? '<span style="font-size:0.75rem; color:var(--primary-pink);">(Vos)</span>' : ''}
                </div>
              </div>
            </td>
            <td data-label="Usuario"><span class="sku-chip">@${this.escapeHtml(u.username)}</span></td>
            <td data-label="Rol">${roleBadge}</td>
            <td data-label="Estado">${statusBadge}</td>
            <td data-label="Movimientos" style="font-weight:800;">${Number(u.actions_count || 0)}</td>
            <td data-label="Último Ingreso" style="font-size:0.84rem; color:var(--text-secondary);">
              ${u.last_login_at ? this.escapeHtml(this.formatDateTime(u.last_login_at)) : 'Nunca'}
            </td>
            <td data-label="Opciones" style="text-align:right; white-space:nowrap;">
              <button class="btn btn-sm btn-ghost" onclick="App.openEditUserModal(${u.id})">✏️ Editar</button>
              ${!isSelf ? `
                <button class="btn btn-sm btn-ghost" onclick="App.toggleUserActive(${u.id}, ${!u.active})">
                  ${u.active ? '⏸️ Desactivar' : '▶️ Activar'}
                </button>
                <button class="btn btn-sm btn-ghost" style="color:#be123c;" onclick="App.deleteUser(${u.id})">🗑️ Borrar</button>
              ` : ''}
            </td>
          </tr>
        `;
      }).join('');
    } catch (err) {
      this.toast('Error al cargar usuarios: ' + err.message, 'error');
    }
  },

  openNewUserModal() {
    document.getElementById('user-modal-title').textContent = '✨ Nuevo Usuario';
    document.getElementById('form-user').reset();
    document.getElementById('user-id').value = '';
    const usernameInput = document.getElementById('user-username');
    usernameInput.disabled = false;
    document.getElementById('user-role').value = 'vendedora';
    const passwordInput = document.getElementById('user-password');
    passwordInput.required = true;
    document.getElementById('user-password-hint').textContent = '(obligatoria, mínimo 4 caracteres)';
    document.getElementById('user-active-group').style.display = 'none';
    document.getElementById('user-active').checked = true;
    this.openModal('modal-user');
  },

  openEditUserModal(id) {
    const user = this.allUsersCache.find(u => u.id === id);
    if (!user) return;

    document.getElementById('user-modal-title').textContent = '✏️ Editar Usuario';
    document.getElementById('user-id').value = user.id;
    document.getElementById('user-display-name').value = user.display_name || '';
    const usernameInput = document.getElementById('user-username');
    usernameInput.value = user.username || '';
    usernameInput.disabled = true;
    document.getElementById('user-role').value = user.role === 'admin' ? 'admin' : 'vendedora';
    const passwordInput = document.getElementById('user-password');
    passwordInput.value = '';
    passwordInput.required = false;
    document.getElementById('user-password-hint').textContent = '(dejar vacío para no cambiarla)';
    document.getElementById('user-active-group').style.display = 'block';
    document.getElementById('user-active').checked = Boolean(user.active);
    this.openModal('modal-user');
  },

  async saveUser(e) {
    e.preventDefault();
    const id = document.getElementById('user-id').value;
    const displayName = document.getElementById('user-display-name').value.trim();
    const username = document.getElementById('user-username').value.trim().toLowerCase();
    const role = document.getElementById('user-role').value;
    const password = document.getElementById('user-password').value;
    const active = document.getElementById('user-active').checked;

    try {
      if (id) {
        const payload = { display_name: displayName, role, active };
        if (password.trim() !== '') payload.password = password;
        const res = await API.updateUser(id, payload);
        if (this.currentUser && Number(id) === this.currentUser.id) {
          this.currentUser = res.data;
          const userNameEl = document.getElementById('header-user-name');
          if (userNameEl) {
            const initial = (res.data.display_name || res.data.username || '?').trim().charAt(0).toUpperCase();
            userNameEl.innerHTML = `<span class="user-pill-initial">${this.escapeHtml(initial)}</span><span class="user-pill-name">👑 ${this.escapeHtml(res.data.display_name)}</span>`;
          }
        }
        this.toast('Usuario actualizado');
      } else {
        await API.createUser({ display_name: displayName, username, role, password, active: true });
        this.toast('Usuario creado');
      }
      this.closeAllModals();
      await this.loadActivitySection();
    } catch (err) {
      this.toast(err.message, 'error');
    }
  },

  async toggleUserActive(id, nextActive) {
    const label = nextActive ? 'activar' : 'desactivar';
    if (!confirm(`¿Segura que querés ${label} este usuario?`)) return;
    try {
      await API.updateUser(id, { active: nextActive });
      this.toast(nextActive ? 'Usuario activado' : 'Usuario desactivado');
      await this.loadActivitySection();
    } catch (err) {
      this.toast(err.message, 'error');
    }
  },

  async deleteUser(id) {
    if (!confirm('¿Segura que querés borrar este usuario? Sus movimientos previos quedarán en el historial.')) return;
    try {
      await API.deleteUser(id);
      this.toast('Usuario borrado');
      await this.loadActivitySection();
    } catch (err) {
      this.toast(err.message, 'error');
    }
  }
};

document.addEventListener('DOMContentLoaded', () => {
  App.init();
});
