// ==============================================================================
// CUÑADAS CHIC - FLUJO TIKTOK LIVE (4 PESTAÑAS, MOBILE-FIRST)
// Anotar (Vivo) · Cobros y Envíos · Clientas · Control (Yanet / Equipo)
// ==============================================================================

const App = {
  currentTab: 'anotar',
  currentUser: null,

  // Estado reactivo
  metricsData: null,
  bales: [],
  sales: [],
  customers: [],
  allUsersCache: [],

  // Filtros de vistas
  opsTab: 'reservada', // 'reservada' | 'para_despachar' | 'entregada'
  opsSearch: '',
  clientasSearch: '',
  controlTab: 'actividad', // 'actividad' | 'fardos' | 'equipo'
  activityUserFilter: '',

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

  getArgentinaDateKey(value = new Date()) {
    if (!value) return '';
    let input = value;
    if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(value) && !value.includes('Z')) {
      input = value.replace(' ', 'T') + 'Z';
    }
    const date = input instanceof Date ? input : new Date(input);
    if (Number.isNaN(date.getTime())) return String(value).slice(0, 10);
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Argentina/Buenos_Aires',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(date);
  },

  formatDateTime(iso) {
    if (!iso) return '-';
    let input = iso;
    if (typeof iso === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(iso) && !iso.includes('Z')) {
      input = iso.replace(' ', 'T') + 'Z';
    }
    const date = new Date(input);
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

  formatTimeOnly(iso) {
    if (!iso) return '';
    let input = iso;
    if (typeof iso === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(iso) && !iso.includes('Z')) {
      input = iso.replace(' ', 'T') + 'Z';
    }
    const date = new Date(input);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleTimeString('es-AR', {
      timeZone: 'America/Argentina/Buenos_Aires',
      hour: '2-digit',
      minute: '2-digit'
    });
  },

  getSaleWorkflowStatus(sale) {
    if (sale.workflow_status) return sale.workflow_status;
    if (sale.payment_status === 'baja') return 'baja';
    if (sale.payment_status === 'pagado') return 'para_despachar';
    return 'reservada';
  },

  getSaleCode(sale) {
    return sale.item_code || sale.invoice_code || `#${sale.id}`;
  },

  getBuyerDisplay(sale) {
    const name = (sale.customer_name || '').trim();
    const tiktok = (sale.customer_tiktok || '').trim();
    if (name && tiktok && name.toLowerCase() !== tiktok.toLowerCase()) {
      return `${name} (${tiktok})`;
    }
    return name || tiktok || 'Sin nombre';
  },

  buildAuditLine(sale, includeShipped = false) {
    const parts = [];
    if (sale.created_by_name) parts.push(`Anotó: ${sale.created_by_name}`);
    if (sale.paid_by_name) parts.push(`Cobró: ${sale.paid_by_name}`);
    if (includeShipped && sale.shipped_by_name) parts.push(`Despachó: ${sale.shipped_by_name}`);
    if (sale.workflow_status === 'baja' && sale.cancelled_by_name) parts.push(`Dio de baja: ${sale.cancelled_by_name}`);
    return parts.join(' • ');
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
  // AUTENTICACIÓN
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
      if (subtitle) subtitle.textContent = 'Creá la cuenta administradora para empezar';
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
    this.controlTab = 'actividad';
    this.activityUserFilter = '';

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
    const sub = document.getElementById('anotar-subtitle');
    if (sub && firstName) {
      sub.textContent = `¡Hola ${firstName}! Anotá cada prenda en segundos mientras hacés el vivo.`;
    }

    const hash = (window.location.hash || '').toLowerCase();
    const initialTab = isAdmin && (hash === '#control' || hash === '#actividad' || hash === '#equipo')
      ? 'control'
      : 'anotar';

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
    try { await API.logout(); } catch (_) {}
    this.handleUnauthorized(false);
    this.toast('Sesión cerrada');
  },

  handleUnauthorized(showExpiredMsg = true) {
    this.currentUser = null;
    this.metricsData = null;
    this.bales = [];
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
  // NAVEGACIÓN (4 PESTAÑAS)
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
  },

  async switchTab(tabName) {
    if (tabName === 'control' && (!this.currentUser || this.currentUser.role !== 'admin')) {
      tabName = 'anotar';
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

    if (tabName === 'anotar') {
      this.renderAnotar();
    } else if (tabName === 'operaciones') {
      this.renderOperaciones();
    } else if (tabName === 'clientas') {
      this.renderClientas();
    } else if (tabName === 'control') {
      await this.renderControl();
    }
  },

  // ----------------------------------------------------------------------------
  // SINCRONIZACIÓN REACTIVA
  // ----------------------------------------------------------------------------
  async refreshBusinessData() {
    if (!this.currentUser) return;
    try {
      const [metricsRes, balesRes, salesRes, customersRes] = await Promise.all([
        API.getMetrics(),
        API.getBales(),
        API.getSales(),
        API.getCustomers()
      ]);

      this.metricsData = metricsRes.data;
      this.bales = balesRes.data || [];
      this.sales = salesRes.data || [];
      this.customers = customersRes.data || [];

      this.updatePendingBadges();
      this.populateBuyersDatalist();
      this.populateBaleSelects();
      this.renderAnotar();
      this.renderOperaciones();
      this.renderClientas();
      if (this.currentUser.role === 'admin' && this.currentTab === 'control') {
        await this.renderControl();
      } else if (this.currentUser.role === 'admin') {
        this.renderControlSummaryAndBales();
      }
    } catch (err) {
      this.toast('No pudimos actualizar los datos: ' + err.message, 'error');
    }
  },

  updatePendingBadges() {
    const activeOpsCount = this.sales.filter(s => {
      const st = this.getSaleWorkflowStatus(s);
      return st === 'reservada' || st === 'para_despachar';
    }).length;

    const deskBadge = document.getElementById('desktop-badge-ops-count');
    const mobBadge = document.getElementById('mobile-badge-ops-count');
    [deskBadge, mobBadge].forEach(badge => {
      if (!badge) return;
      if (activeOpsCount > 0) {
        badge.style.display = 'inline-flex';
        badge.textContent = String(activeOpsCount);
      } else {
        badge.style.display = 'none';
      }
    });
  },

  populateBuyersDatalist() {
    const list = document.getElementById('buyers-datalist');
    if (!list) return;
    const seen = new Set();
    const opts = [];
    for (const c of this.customers) {
      const val = (c.tiktok || c.name || '').trim();
      if (!val) continue;
      const key = val.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        const label = c.tiktok && c.name && c.tiktok.toLowerCase() !== c.name.toLowerCase()
          ? `${c.tiktok} — ${c.name}`
          : val;
        opts.push(`<option value="${this.escapeHtml(val)}">${this.escapeHtml(label)}</option>`);
      }
    }
    list.innerHTML = opts.join('');
  },

  populateBaleSelects() {
    const ids = ['live-bale', 'edit-sale-bale'];
    ids.forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      const prev = el.value;
      el.innerHTML = `<option value="">Sin fardo</option>` + this.bales.map(b =>
        `<option value="${b.id}">${this.escapeHtml(b.name)}</option>`
      ).join('');
      if (prev && this.bales.some(b => String(b.id) === prev)) {
        el.value = prev;
      }
    });
  },

  // ----------------------------------------------------------------------------
  // 1. ANOTAR (VIVO)
  // ----------------------------------------------------------------------------
  async submitLiveSale(e) {
    e.preventDefault();
    const codeEl = document.getElementById('live-code');
    const priceEl = document.getElementById('live-price');
    const buyerEl = document.getElementById('live-buyer');
    const descEl = document.getElementById('live-desc');
    const baleEl = document.getElementById('live-bale');
    const paidEl = document.getElementById('live-paid-now');
    const btn = document.getElementById('btn-live-submit');

    const itemCode = codeEl.value.trim().toUpperCase();
    const price = parseFloat(priceEl.value);
    const buyerName = buyerEl.value.trim();
    const description = descEl.value.trim();
    const baleId = baleEl.value ? parseInt(baleEl.value, 10) : null;
    const paidNow = paidEl.checked;

    if (!itemCode || Number.isNaN(price) || price < 0 || !buyerName) {
      this.toast('Completá código, precio y clienta', 'error');
      return;
    }

    btn.disabled = true;
    try {
      await API.createSale({
        item_code: itemCode,
        price,
        buyer_name: buyerName,
        description,
        bale_id: baleId,
        paid_now: paidNow
      });

      document.getElementById('form-live-sale').reset();
      this.toast(paidNow ? `✅ ${itemCode} anotada y cobrada` : `✨ ${itemCode} anotada en Falta Pagar`);
      await this.refreshBusinessData();
      setTimeout(() => codeEl.focus(), 60);
    } catch (err) {
      this.toast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  },

  renderAnotar() {
    const listEl = document.getElementById('live-today-list');
    const countEl = document.getElementById('live-today-count');
    if (!listEl) return;

    const todayKey = this.getArgentinaDateKey(new Date());
    const todaySales = this.sales.filter(s => {
      if (this.getSaleWorkflowStatus(s) === 'baja') return false;
      return this.getArgentinaDateKey(s.created_at || s.sale_date) === todayKey;
    });

    if (countEl) countEl.textContent = `${todaySales.length} hoy`;

    if (todaySales.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state-card" style="padding:1.6rem 1rem;">
          <p style="margin:0;">Todavía no anotaste ventas hoy. ¡La primera aparece acá al instante!</p>
        </div>
      `;
      return;
    }

    listEl.innerHTML = todaySales.slice(0, 15).map(s => {
      const st = this.getSaleWorkflowStatus(s);
      const statusBadge = st === 'entregada'
        ? `<span class="badge badge-green">Enviada</span>`
        : (st === 'para_despachar'
            ? `<span class="badge badge-purple">Para despachar</span>`
            : `<span class="badge badge-amber">Falta pagar</span>`);
      const desc = s.notes || (s.items_summary && s.items_summary !== `Prenda ${this.getSaleCode(s)}` ? s.items_summary : '');
      const timeText = this.formatTimeOnly(s.created_at || s.sale_date);

      return `
        <div class="live-today-item">
          <div class="live-today-main">
            <div class="live-today-top">
              <span class="code-chip-live">${this.escapeHtml(this.getSaleCode(s))}</span>
              <strong>${this.escapeHtml(this.getBuyerDisplay(s))}</strong>
              ${statusBadge}
            </div>
            ${desc ? `<div style="font-size:0.84rem; color:var(--text-secondary); margin-top:0.2rem; font-weight:600;">${this.escapeHtml(desc)}</div>` : ''}
            <div class="audit-meta-line">${this.escapeHtml(timeText ? `${timeText} hs` : '')}${s.created_by_name ? `${timeText ? ' • ' : ''}Anotó: ${this.escapeHtml(s.created_by_name)}` : ''}</div>
          </div>
          <div class="live-today-right">
            <strong style="font-size:1.15rem; color:var(--primary-pink);">${this.formatMoney(s.total_amount)}</strong>
            <button type="button" class="btn-garment-icon" title="Corregir venta" onclick="App.openEditSaleModal(${s.id})">✏️</button>
          </div>
        </div>
      `;
    }).join('');
  },

  openEditSaleModal(saleId) {
    const sale = this.sales.find(s => s.id === saleId);
    if (!sale) return;

    this.populateBaleSelects();
    document.getElementById('edit-sale-id').value = sale.id;
    document.getElementById('edit-sale-code').value = this.getSaleCode(sale);
    document.getElementById('edit-sale-price').value = Number(sale.total_amount || 0);
    document.getElementById('edit-sale-buyer').value = sale.customer_tiktok || sale.customer_name || '';
    const descVal = sale.notes || (sale.items_summary && sale.items_summary !== `Prenda ${this.getSaleCode(sale)}` ? sale.items_summary : '');
    document.getElementById('edit-sale-desc').value = descVal;
    document.getElementById('edit-sale-bale').value = sale.bale_id ? String(sale.bale_id) : '';
    this.openModal('modal-edit-sale');
  },

  async saveSaleEdit(e) {
    e.preventDefault();
    const saleId = document.getElementById('edit-sale-id').value;
    const payload = {
      item_code: document.getElementById('edit-sale-code').value.trim().toUpperCase(),
      price: parseFloat(document.getElementById('edit-sale-price').value) || 0,
      buyer_name: document.getElementById('edit-sale-buyer').value.trim(),
      description: document.getElementById('edit-sale-desc').value.trim(),
      bale_id: document.getElementById('edit-sale-bale').value ? parseInt(document.getElementById('edit-sale-bale').value, 10) : null
    };

    try {
      await API.updateSale(saleId, payload);
      this.closeAllModals();
      this.toast('Venta corregida');
      await this.refreshBusinessData();
    } catch (err) {
      this.toast(err.message, 'error');
    }
  },

  // ----------------------------------------------------------------------------
  // 2. COBROS Y ENVÍOS
  // ----------------------------------------------------------------------------
  selectOpsTab(tab) {
    this.opsTab = ['para_despachar', 'entregada'].includes(tab) ? tab : 'reservada';
    this.renderOperaciones();
  },

  onOpsSearch(val) {
    this.opsSearch = String(val || '').trim().toLowerCase();
    this.renderOperaciones();
  },

  matchesOpsSearch(sale) {
    if (!this.opsSearch) return true;
    const hay = `${this.getSaleCode(sale)} ${sale.notes || ''} ${sale.items_summary || ''} ${sale.customer_name || ''} ${sale.customer_tiktok || ''} ${sale.customer_phone || ''}`.toLowerCase();
    return hay.includes(this.opsSearch);
  },

  renderOperaciones() {
    const listEl = document.getElementById('ops-list');
    const guideEl = document.getElementById('ops-guide-text');
    if (!listEl) return;

    const reservadas = this.sales.filter(s => this.getSaleWorkflowStatus(s) === 'reservada');
    const paraDespachar = this.sales.filter(s => this.getSaleWorkflowStatus(s) === 'para_despachar');
    const entregadas = this.sales.filter(s => this.getSaleWorkflowStatus(s) === 'entregada');

    document.getElementById('ops-count-reservada').textContent = String(reservadas.length);
    document.getElementById('ops-count-despachar').textContent = String(paraDespachar.length);
    document.getElementById('ops-count-entregada').textContent = String(entregadas.length);

    document.querySelectorAll('.ops-filter-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.opsTab === this.opsTab);
    });

    const guides = {
      reservada: 'Clientas que reservaron y todavía no transfirieron. Cuando paguen, tocá "Ya pagó".',
      para_despachar: 'Ya pagaron, falta armar y enviar el paquete. Agrupamos varias prendas de la misma clienta.',
      entregada: 'Paquetes ya despachados o entregados, con quién hizo cada paso.'
    };
    if (guideEl) guideEl.textContent = guides[this.opsTab];

    if (this.opsTab === 'reservada') {
      const items = reservadas.filter(s => this.matchesOpsSearch(s));
      if (items.length === 0) {
        listEl.innerHTML = `<div class="empty-state-card"><div class="empty-state-icon">🎉</div><h4>¡No hay pagos pendientes!</h4><p>Todas las reservas están al día.</p></div>`;
        return;
      }

      listEl.innerHTML = items.map(s => {
        const desc = s.notes || (s.items_summary && s.items_summary !== `Prenda ${this.getSaleCode(s)}` ? s.items_summary : '');
        const audit = this.buildAuditLine(s, false);
        return `
          <div class="sale-card is-pending">
            <div class="sale-card-top">
              <div style="min-width:0;">
                <div class="live-today-top">
                  <span class="code-chip-live">${this.escapeHtml(this.getSaleCode(s))}</span>
                  <span class="sale-card-buyer">${this.escapeHtml(this.getBuyerDisplay(s))}</span>
                </div>
                ${desc ? `<div class="sale-card-items">👗 ${this.escapeHtml(desc)}</div>` : ''}
                ${audit ? `<div class="audit-meta-line">${this.escapeHtml(audit)} • ${this.escapeHtml(this.formatDateTime(s.created_at || s.sale_date))}</div>` : `<div class="audit-meta-line">${this.escapeHtml(this.formatDateTime(s.created_at || s.sale_date))}</div>`}
              </div>
              <div class="sale-card-amount">${this.formatMoney(s.total_amount)}</div>
            </div>

            <div class="ops-actions-row">
              <button type="button" class="btn-mark-paid" onclick="App.changeSaleStatus(${s.id}, 'para_despachar')">✅ Ya pagó</button>
              <button type="button" class="btn-garment-icon" title="Corregir" onclick="App.openEditSaleModal(${s.id})">✏️</button>
              <button type="button" class="btn-cancel-sale" onclick="App.cancelSale(${s.id}, '${this.escapeHtml(this.getSaleCode(s))}')">✕ Dar de baja</button>
            </div>
          </div>
        `;
      }).join('');
      return;
    }

    if (this.opsTab === 'para_despachar') {
      const items = paraDespachar.filter(s => this.matchesOpsSearch(s));
      if (items.length === 0) {
        listEl.innerHTML = `<div class="empty-state-card"><div class="empty-state-icon">📦</div><h4>No hay paquetes pendientes</h4><p>Cuando marques una venta como "Ya pagó", aparece acá para armar el envío.</p></div>`;
        return;
      }

      // Agrupar automáticamente por clienta
      const groupsMap = new Map();
      for (const s of items) {
        const key = s.customer_id ? `cust-${s.customer_id}` : `solo-${s.id}`;
        if (!groupsMap.has(key)) {
          groupsMap.set(key, {
            key,
            customerId: s.customer_id || null,
            buyerDisplay: this.getBuyerDisplay(s),
            phone: s.customer_phone || '',
            address: s.customer_address || '',
            city: s.customer_city || '',
            shippingMethod: s.customer_shipping_method || '',
            sales: []
          });
        }
        groupsMap.get(key).sales.push(s);
      }

      const groups = Array.from(groupsMap.values());
      listEl.innerHTML = groups.map(grp => {
        const totalPack = grp.sales.reduce((sum, s) => sum + Number(s.total_amount || 0), 0);
        const idsJson = JSON.stringify(grp.sales.map(s => s.id));
        const missingData = !grp.shippingMethod || (!grp.address && grp.shippingMethod !== 'Retira') || !grp.phone;
        const shippingPill = grp.shippingMethod
          ? `<span class="ship-method-pill">🚚 ${this.escapeHtml(grp.shippingMethod)}</span>`
          : `<span class="ship-method-pill is-missing">⚠️ Falta método de envío</span>`;
        const safeBuyerLabel = this.escapeHtml(grp.buyerDisplay).replace(/'/g, '&#39;');

        return `
          <div class="pack-card">
            <div class="pack-header">
              <div>
                <div class="pack-buyer">${this.escapeHtml(grp.buyerDisplay)}</div>
                <div style="display:flex; gap:0.4rem; flex-wrap:wrap; margin-top:0.3rem; align-items:center;">
                  <span class="badge badge-pink">${grp.sales.length} prenda${grp.sales.length === 1 ? '' : 's'}</span>
                  ${shippingPill}
                </div>
              </div>
              <div class="pack-total">${this.formatMoney(totalPack)}</div>
            </div>

            <div class="pack-shipping-box">
              <div class="pack-shipping-lines">
                <div>📞 ${grp.phone ? this.escapeHtml(grp.phone) : '<span style="color:#b45309;">Falta WhatsApp</span>'}</div>
                <div>📍 ${grp.address || grp.city ? this.escapeHtml([grp.address, grp.city].filter(Boolean).join(' — ')) : (grp.shippingMethod === 'Retira' ? 'Retira personalmente' : '<span style="color:#b45309;">Falta dirección / localidad</span>')}</div>
              </div>
              ${grp.customerId
                ? `<button type="button" class="btn btn-sm btn-outline-pink" onclick="App.openEditCustomerModal(${grp.customerId})">${missingData ? '📝 Completar datos' : '✏️ Ver datos'}</button>`
                : ''}
            </div>

            <div class="pack-items-list">
              ${grp.sales.map(s => {
                const desc = s.notes || (s.items_summary && s.items_summary !== `Prenda ${this.getSaleCode(s)}` ? s.items_summary : '');
                const audit = this.buildAuditLine(s, false);
                return `
                  <div class="pack-item-row">
                    <div style="min-width:0;">
                      <div class="live-today-top">
                        <span class="code-chip-live">${this.escapeHtml(this.getSaleCode(s))}</span>
                        <span style="font-weight:700; font-size:0.9rem;">${this.escapeHtml(desc || 'Prenda del vivo')}</span>
                      </div>
                      ${audit ? `<div class="audit-meta-line">${this.escapeHtml(audit)}</div>` : ''}
                    </div>
                    <div style="display:flex; align-items:center; gap:0.4rem;">
                      <strong style="color:var(--primary-pink);">${this.formatMoney(s.total_amount)}</strong>
                      <button type="button" class="btn-garment-icon" style="width:34px; height:34px; font-size:0.85rem;" title="Corregir" onclick="App.openEditSaleModal(${s.id})">✏️</button>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>

            <button type="button" class="btn-ship-cta" onclick='App.shipPackage(${idsJson}, "${safeBuyerLabel}")'>
              🚚 Marcar como enviado${grp.sales.length > 1 ? ` (${grp.sales.length} prendas)` : ''}
            </button>
          </div>
        `;
      }).join('');
      return;
    }

    // Entregados
    const items = entregadas.filter(s => this.matchesOpsSearch(s));
    if (items.length === 0) {
      listEl.innerHTML = `<div class="empty-state-card"><div class="empty-state-icon">✅</div><h4>Todavía no hay paquetes enviados</h4><p>Acá queda el historial de todo lo que ya salió.</p></div>`;
      return;
    }

    listEl.innerHTML = items.map(s => {
      const desc = s.notes || (s.items_summary && s.items_summary !== `Prenda ${this.getSaleCode(s)}` ? s.items_summary : '');
      const audit = this.buildAuditLine(s, true);
      return `
        <div class="sale-card">
          <div class="sale-card-top">
            <div style="min-width:0;">
              <div class="live-today-top">
                <span class="code-chip-live">${this.escapeHtml(this.getSaleCode(s))}</span>
                <span class="sale-card-buyer">${this.escapeHtml(this.getBuyerDisplay(s))}</span>
                <span class="badge badge-green">Enviado</span>
              </div>
              ${desc ? `<div class="sale-card-items">👗 ${this.escapeHtml(desc)}</div>` : ''}
              <div class="audit-meta-line">${this.escapeHtml(audit || 'Sin responsables registrados')}</div>
            </div>
            <div class="sale-card-amount">${this.formatMoney(s.total_amount)}</div>
          </div>
          <div class="sale-card-bottom">
            <span class="sale-card-date">📅 ${this.escapeHtml(this.formatDateTime(s.shipped_at || s.sale_date))}</span>
          </div>
        </div>
      `;
    }).join('');
  },

  async changeSaleStatus(saleId, nextStatus) {
    try {
      await API.updateSaleStatus(saleId, nextStatus);
      this.toast(nextStatus === 'para_despachar' ? '✅ ¡Pago registrado! Pasó a Para Despachar' : 'Estado actualizado');
      await this.refreshBusinessData();
    } catch (err) {
      this.toast(err.message, 'error');
    }
  },

  async cancelSale(saleId, code) {
    if (!confirm(`¿Dar de baja la venta ${code}? No se va a sumar en la plata ni en los fardos.`)) return;
    try {
      await API.updateSaleStatus(saleId, 'baja');
      this.toast(`Venta ${code} dada de baja`);
      await this.refreshBusinessData();
    } catch (err) {
      this.toast(err.message, 'error');
    }
  },

  async shipPackage(saleIds, buyerLabel) {
    try {
      await API.shipSalesBatch(saleIds, buyerLabel);
      this.toast(`🚚 ¡Paquete de ${buyerLabel} marcado como enviado!`);
      await this.refreshBusinessData();
    } catch (err) {
      this.toast(err.message, 'error');
    }
  },

  // ----------------------------------------------------------------------------
  // 3. CLIENTAS
  // ----------------------------------------------------------------------------
  onClientasSearch(val) {
    this.clientasSearch = String(val || '').trim().toLowerCase();
    this.renderClientas();
  },

  renderClientas() {
    const listEl = document.getElementById('clientas-list');
    if (!listEl) return;

    const filtered = this.customers.filter(c => {
      if (!this.clientasSearch) return true;
      const hay = `${c.name || ''} ${c.tiktok || ''} ${c.phone || ''} ${c.city || ''} ${c.address || ''} ${c.shipping_method || ''}`.toLowerCase();
      return hay.includes(this.clientasSearch);
    });

    if (filtered.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state-card">
          <div class="empty-state-icon">👥</div>
          <h4>${this.clientasSearch ? 'No encontramos esa clienta' : 'Todavía no hay clientas'}</h4>
          <p>${this.clientasSearch ? 'Probá con otro nombre o @usuario.' : 'Se crean solas cuando anotás una venta en el vivo, o podés cargar una ahora.'}</p>
        </div>
      `;
      return;
    }

    listEl.innerHTML = filtered.map(c => {
      const cleanPhone = String(c.phone || '').replace(/[^0-9]/g, '');
      const shipPill = c.shipping_method
        ? `<span class="ship-method-pill">${this.escapeHtml(c.shipping_method)}</span>`
        : `<span class="ship-method-pill is-missing">Envío a definir</span>`;
      const pendingCount = Number(c.pending_count || 0);
      const toShipCount = Number(c.to_ship_count || 0);
      const deliveredCount = Number(c.delivered_count || 0);

      return `
        <div class="clienta-card">
          <div class="clienta-card-top">
            <div>
              <div class="clienta-name">${this.escapeHtml(c.name)}</div>
              ${c.tiktok ? `<div class="clienta-handle">🎵 ${this.escapeHtml(c.tiktok)}</div>` : ''}
            </div>
            ${shipPill}
          </div>

          <div class="clienta-details">
            <div>${cleanPhone ? `<a href="https://wa.me/${cleanPhone}" target="_blank" rel="noopener">💬 ${this.escapeHtml(c.phone)}</a>` : '📞 Sin WhatsApp cargado'}</div>
            <div>📍 ${c.address || c.city ? this.escapeHtml([c.address, c.city].filter(Boolean).join(' — ')) : 'Sin dirección cargada'}</div>
            ${c.notes ? `<div style="color:var(--text-muted);">📝 ${this.escapeHtml(c.notes)}</div>` : ''}
          </div>

          <div class="clienta-chips">
            ${pendingCount > 0 ? `<span class="badge badge-amber">${pendingCount} por pagar</span>` : ''}
            ${toShipCount > 0 ? `<span class="badge badge-purple">${toShipCount} para despachar</span>` : ''}
            ${deliveredCount > 0 ? `<span class="badge badge-green">${deliveredCount} entregada${deliveredCount === 1 ? '' : 's'}</span>` : ''}
            ${pendingCount === 0 && toShipCount === 0 && deliveredCount === 0 ? `<span class="badge badge-gray">Sin compras activas</span>` : ''}
          </div>

          ${c.updated_by_name ? `<div class="audit-meta-line">Actualizó: ${this.escapeHtml(c.updated_by_name)}</div>` : ''}

          <button type="button" class="btn btn-sm btn-outline-pink" style="width:100%; justify-content:center; margin-top:auto;" onclick="App.openEditCustomerModal(${c.id})">
            ✏️ Completar / Editar datos
          </button>
        </div>
      `;
    }).join('');
  },

  openNewCustomerModal() {
    document.getElementById('customer-modal-title').textContent = '✨ Nueva Clienta';
    document.getElementById('form-customer').reset();
    document.getElementById('customer-id').value = '';
    this.openModal('modal-customer');
  },

  openEditCustomerModal(id) {
    const c = this.customers.find(x => x.id === id);
    if (!c) return;
    document.getElementById('customer-modal-title').textContent = '✏️ Datos de la Clienta';
    document.getElementById('customer-id').value = c.id;
    document.getElementById('customer-name').value = c.name || '';
    document.getElementById('customer-tiktok').value = c.tiktok || '';
    document.getElementById('customer-phone').value = c.phone || '';
    document.getElementById('customer-shipping-method').value = c.shipping_method || '';
    document.getElementById('customer-address').value = c.address || '';
    document.getElementById('customer-city').value = c.city || '';
    document.getElementById('customer-notes').value = c.notes || '';
    this.openModal('modal-customer');
  },

  async saveCustomer(e) {
    e.preventDefault();
    const id = document.getElementById('customer-id').value;
    const payload = {
      name: document.getElementById('customer-name').value.trim(),
      tiktok: document.getElementById('customer-tiktok').value.trim(),
      phone: document.getElementById('customer-phone').value.trim(),
      shipping_method: document.getElementById('customer-shipping-method').value,
      address: document.getElementById('customer-address').value.trim(),
      city: document.getElementById('customer-city').value.trim(),
      notes: document.getElementById('customer-notes').value.trim()
    };

    try {
      if (id) {
        await API.updateCustomer(id, payload);
        this.toast('Datos de clienta actualizados');
      } else {
        await API.createCustomer(payload);
        this.toast('Clienta guardada');
      }
      this.closeAllModals();
      await this.refreshBusinessData();
    } catch (err) {
      this.toast(err.message, 'error');
    }
  },

  // ----------------------------------------------------------------------------
  // 4. CONTROL (SOLO PARA YANET / ADMINISTRADORAS)
  // ----------------------------------------------------------------------------
  async renderControl() {
    this.renderControlSummaryAndBales();
    this.switchControlTab(this.controlTab || 'actividad', false);
    await this.loadActivityLogs();
    await this.loadUsers();
  },

  switchControlTab(tab, reload = true) {
    this.controlTab = ['fardos', 'equipo'].includes(tab) ? tab : 'actividad';
    document.querySelectorAll('.control-subtab-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.ctrlTab === this.controlTab);
    });
    document.getElementById('ctrl-panel-actividad').style.display = this.controlTab === 'actividad' ? 'block' : 'none';
    document.getElementById('ctrl-panel-fardos').style.display = this.controlTab === 'fardos' ? 'block' : 'none';
    document.getElementById('ctrl-panel-equipo').style.display = this.controlTab === 'equipo' ? 'block' : 'none';

    if (reload) {
      if (this.controlTab === 'actividad') this.loadActivityLogs();
      if (this.controlTab === 'fardos') this.renderControlSummaryAndBales();
      if (this.controlTab === 'equipo') this.loadUsers();
    }
  },

  renderControlSummaryAndBales() {
    if (!this.metricsData) return;
    const { summary, balePerformance } = this.metricsData;

    const invested = Number(summary.totalBalesInvested || 0);
    const collected = Number(summary.totalCollected || 0);
    const pending = Number(summary.pendingReceivables || 0);
    const balance = collected - invested;

    document.getElementById('ctrl-kpi-invested').textContent = this.formatMoney(invested);
    document.getElementById('ctrl-kpi-invested-sub').textContent = this.bales.length === 0
      ? 'Sin fardos cargados'
      : `${this.bales.length} fardo${this.bales.length === 1 ? '' : 's'} cargado${this.bales.length === 1 ? '' : 's'}`;

    document.getElementById('ctrl-kpi-collected').textContent = this.formatMoney(collected);
    document.getElementById('ctrl-kpi-collected-sub').textContent = invested > 0
      ? (balance >= 0 ? `Ganancia neta: ${this.formatMoney(balance)}` : `Faltan ${this.formatMoney(Math.abs(balance))} para cubrir fardos`)
      : 'Plata ya ingresada';

    document.getElementById('ctrl-kpi-pending').textContent = this.formatMoney(pending);
    const resCount = Number(summary.reservedSalesCount || 0);
    document.getElementById('ctrl-kpi-pending-sub').textContent = resCount > 0
      ? `${resCount} prenda${resCount === 1 ? '' : 's'} en Falta Pagar`
      : 'Sin pagos pendientes';

    const balesList = document.getElementById('ctrl-bales-list');
    if (!balesList) return;
    const list = balePerformance || [];
    if (list.length === 0) {
      balesList.innerHTML = `<div class="empty-state-card"><div class="empty-state-icon">📦</div><h4>Sin fardos anotados</h4><p>Anotá el costo de cada fardo si querés ver cuánto van recuperando.</p></div>`;
      return;
    }

    balesList.innerHTML = list.map(b => {
      const bInvested = Number(b.invested_cost || 0);
      const bRecovered = Number(b.recovered_revenue || 0);
      const bReserved = Number(b.reserved_revenue || 0);
      const pct = bInvested > 0 ? Math.min(100, Math.round((bRecovered / bInvested) * 100)) : 0;
      const rawPct = bInvested > 0 ? Math.round((bRecovered / bInvested) * 100) : 0;
      const isPaidOff = bInvested > 0 && bRecovered >= bInvested;

      return `
        <div class="bale-progress-card ${isPaidOff ? 'is-paid-off' : ''}" style="cursor:default;">
          ${isPaidOff ? `<div class="bale-paid-badge">🏆 ¡Fardo pagado! Todo lo demás es ganancia</div>` : ''}
          <div class="bale-progress-top">
            <div>
              <div class="bale-progress-name">${this.escapeHtml(b.name)}</div>
              <div class="bale-progress-copy">${bInvested > 0
                ? `Cobrado: ${this.formatMoney(bRecovered)} de ${this.formatMoney(bInvested)} (${rawPct}%)${bReserved > 0 ? ` · ${this.formatMoney(bReserved)} por cobrar` : ''}`
                : `Cobrado: ${this.formatMoney(bRecovered)} (sin costo cargado)`}</div>
            </div>
            <div style="display:flex; gap:0.35rem;">
              <button type="button" class="btn-garment-icon" style="width:36px; height:36px;" onclick="App.openEditBaleModal(${b.id})">✏️</button>
              <button type="button" class="btn-garment-icon btn-del" style="width:36px; height:36px;" onclick="App.deleteBale(${b.id})">🗑️</button>
            </div>
          </div>
          <div class="bale-progress-track">
            <div class="bale-progress-fill ${isPaidOff ? 'is-paid-off' : ''}" style="width:${pct}%;"></div>
          </div>
        </div>
      `;
    }).join('');
  },

  selectActivityUserChip(userId) {
    this.activityUserFilter = userId ? String(userId) : '';
    this.loadActivityLogs();
  },

  getActionBadgeMeta(action) {
    switch (action) {
      case 'anotar_venta': return { label: 'Anotó venta', cls: 'badge-action-sale' };
      case 'cobrar': return { label: 'Marcó pago', cls: 'badge-action-create' };
      case 'despachar': return { label: 'Despachó', cls: 'badge-action-session' };
      case 'baja': return { label: 'Dio de baja', cls: 'badge-action-delete' };
      case 'crear': return { label: 'Creó', cls: 'badge-action-create' };
      case 'editar': return { label: 'Editó', cls: 'badge-action-edit' };
      case 'eliminar': return { label: 'Borró', cls: 'badge-action-delete' };
      case 'login': return { label: 'Ingresó', cls: 'badge-action-session' };
      case 'logout': return { label: 'Salió', cls: 'badge-action-session' };
      default: return { label: action || 'Acción', cls: 'badge-action-edit' };
    }
  },

  async loadActivityLogs() {
    const listEl = document.getElementById('ctrl-activity-list');
    const chipsEl = document.getElementById('ctrl-team-chips');
    const actionSelect = document.getElementById('act-filter-action');
    const searchInput = document.getElementById('act-filter-search');

    try {
      const res = await API.getActivity({
        user_id: this.activityUserFilter,
        action: actionSelect ? actionSelect.value : '',
        search: searchInput ? searchInput.value.trim() : '',
        limit: 120
      });
      const { logs, users } = res.data;
      this.allUsersCache = users || [];

      if (chipsEl) {
        const chips = [
          { id: '', label: 'Ver todo' },
          ...this.allUsersCache.map(u => ({ id: String(u.id), label: u.display_name }))
        ];
        chipsEl.innerHTML = chips.map(ch =>
          `<button type="button" class="bale-chip ${this.activityUserFilter === ch.id ? 'active' : ''}" onclick="App.selectActivityUserChip('${ch.id}')">${this.escapeHtml(ch.label)}</button>`
        ).join('');
      }

      if (!listEl) return;
      if (!logs || logs.length === 0) {
        listEl.innerHTML = `<div style="text-align:center; padding:2.5rem 1rem; color:var(--text-muted); font-weight:700;">No hay movimientos para mostrar con este filtro.</div>`;
        return;
      }

      listEl.innerHTML = logs.map(log => {
        const meta = this.getActionBadgeMeta(log.action);
        const initial = (log.display_name || log.username || '?').trim().charAt(0).toUpperCase();
        return `
          <div class="activity-feed-item">
            <span class="user-avatar-mini">${this.escapeHtml(initial)}</span>
            <div class="activity-feed-body">
              <div class="activity-feed-top">
                <div style="display:flex; align-items:center; gap:0.45rem; flex-wrap:wrap;">
                  <strong style="color:var(--text-primary);">${this.escapeHtml(log.display_name)}</strong>
                  <span class="badge ${meta.cls}">${this.escapeHtml(meta.label)}</span>
                </div>
                <span class="activity-feed-time">${this.escapeHtml(this.formatDateTime(log.created_at))}</span>
              </div>
              <div class="activity-feed-text">${this.escapeHtml(log.summary)}</div>
            </div>
          </div>
        `;
      }).join('');
    } catch (err) {
      this.toast('Error al cargar actividad: ' + err.message, 'error');
    }
  },

  openNewBaleModal() {
    document.getElementById('bale-modal-title').textContent = '📦 Anotar Fardo';
    document.getElementById('form-bale').reset();
    document.getElementById('bale-id').value = '';
    document.getElementById('bale-date').value = new Date().toISOString().slice(0, 10);
    this.openModal('modal-bale');
  },

  openEditBaleModal(id) {
    const bale = this.bales.find(b => b.id === id);
    if (!bale) return;
    document.getElementById('bale-modal-title').textContent = '✏️ Editar Fardo';
    document.getElementById('bale-id').value = bale.id;
    document.getElementById('bale-name').value = bale.name || '';
    document.getElementById('bale-purchase-cost').value = bale.calculated_total_cost || bale.purchase_cost || 0;
    document.getElementById('bale-date').value = bale.arrival_date ? String(bale.arrival_date).slice(0, 10) : '';
    this.openModal('modal-bale');
  },

  async saveBale(e) {
    e.preventDefault();
    const id = document.getElementById('bale-id').value;
    const name = document.getElementById('bale-name').value.trim();
    const cost = parseFloat(document.getElementById('bale-purchase-cost').value) || 0;
    const arrivalDate = document.getElementById('bale-date').value || new Date().toISOString().slice(0, 10);

    try {
      if (id) {
        await API.updateBale(id, {
          name,
          purchase_cost: cost,
          shipping_cost: 0,
          customs_cost: 0,
          other_expenses: 0,
          arrival_date: arrivalDate
        });
        this.toast('Fardo actualizado');
      } else {
        await API.createBale({
          name,
          category: 'TikTok Live',
          purchase_cost: cost,
          arrival_date: arrivalDate,
          status: 'abierto_activo'
        });
        this.toast('Fardo guardado');
      }
      this.closeAllModals();
      await this.refreshBusinessData();
    } catch (err) {
      this.toast(err.message, 'error');
    }
  },

  async deleteBale(id) {
    if (!confirm('¿Segura que querés borrar este fardo?')) return;
    try {
      await API.deleteBale(id);
      this.toast('Fardo borrado');
      await this.refreshBusinessData();
    } catch (err) {
      this.toast(err.message, 'error');
    }
  },

  async loadUsers() {
    const listEl = document.getElementById('ctrl-users-list');
    try {
      const res = await API.getUsers();
      this.allUsersCache = res.data || [];
      if (!listEl) return;

      listEl.innerHTML = this.allUsersCache.map(u => {
        const isSelf = this.currentUser && u.id === this.currentUser.id;
        const roleBadge = u.role === 'admin'
          ? `<span class="badge badge-action-sale">👑 Admin</span>`
          : `<span class="badge badge-action-session">Equipo</span>`;
        const statusBadge = u.active
          ? `<span class="badge badge-green">Activa</span>`
          : `<span class="badge badge-action-delete">Inactiva</span>`;
        const initial = (u.display_name || u.username || '?').trim().charAt(0).toUpperCase();

        return `
          <div class="sale-card">
            <div class="sale-card-top">
              <div class="user-cell">
                <span class="user-avatar-mini">${this.escapeHtml(initial)}</span>
                <div>
                  <div class="sale-card-buyer">${this.escapeHtml(u.display_name)} ${isSelf ? '<span style="font-size:0.78rem; color:var(--primary-pink);">(Vos)</span>' : ''}</div>
                  <div class="audit-meta-line">@${this.escapeHtml(u.username)} • ${Number(u.actions_count || 0)} acciones</div>
                </div>
              </div>
              <div style="display:flex; gap:0.35rem; flex-wrap:wrap;">${roleBadge}${statusBadge}</div>
            </div>
            <div class="ops-actions-row">
              <button type="button" class="btn btn-sm btn-outline-pink" onclick="App.openEditUserModal(${u.id})">✏️ Editar</button>
              ${!isSelf ? `
                <button type="button" class="btn btn-sm btn-ghost" onclick="App.toggleUserActive(${u.id}, ${!u.active})">${u.active ? '⏸️ Desactivar' : '▶️ Activar'}</button>
                <button type="button" class="btn btn-sm btn-cancel-sale" onclick="App.deleteUser(${u.id})">🗑️ Borrar</button>
              ` : ''}
            </div>
          </div>
        `;
      }).join('');
    } catch (err) {
      this.toast('Error al cargar equipo: ' + err.message, 'error');
    }
  },

  openNewUserModal() {
    document.getElementById('user-modal-title').textContent = '✨ Nueva Integrante';
    document.getElementById('form-user').reset();
    document.getElementById('user-id').value = '';
    document.getElementById('user-username').disabled = false;
    document.getElementById('user-role').value = 'vendedora';
    document.getElementById('user-password').required = true;
    document.getElementById('user-password-hint').textContent = '(mín. 4 caracteres)';
    document.getElementById('user-active-group').style.display = 'none';
    document.getElementById('user-active').checked = true;
    this.openModal('modal-user');
  },

  openEditUserModal(id) {
    const u = this.allUsersCache.find(x => x.id === id);
    if (!u) return;
    document.getElementById('user-modal-title').textContent = '✏️ Editar Integrante';
    document.getElementById('user-id').value = u.id;
    document.getElementById('user-display-name').value = u.display_name || '';
    const unInput = document.getElementById('user-username');
    unInput.value = u.username || '';
    unInput.disabled = true;
    document.getElementById('user-role').value = u.role === 'admin' ? 'admin' : 'vendedora';
    const pwInput = document.getElementById('user-password');
    pwInput.value = '';
    pwInput.required = false;
    document.getElementById('user-password-hint').textContent = '(vacío = no cambiar)';
    document.getElementById('user-active-group').style.display = 'block';
    document.getElementById('user-active').checked = Boolean(u.active);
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
        this.toast('Integrante agregada');
      }
      this.closeAllModals();
      await this.renderControl();
    } catch (err) {
      this.toast(err.message, 'error');
    }
  },

  async toggleUserActive(id, nextActive) {
    if (!confirm(`¿Segura que querés ${nextActive ? 'activar' : 'desactivar'} este usuario?`)) return;
    try {
      await API.updateUser(id, { active: nextActive });
      this.toast(nextActive ? 'Usuario activado' : 'Usuario desactivado');
      await this.renderControl();
    } catch (err) {
      this.toast(err.message, 'error');
    }
  },

  async deleteUser(id) {
    if (!confirm('¿Segura que querés borrar este usuario? Su historial queda guardado.')) return;
    try {
      await API.deleteUser(id);
      this.toast('Usuario borrado');
      await this.renderControl();
    } catch (err) {
      this.toast(err.message, 'error');
    }
  }
};

document.addEventListener('DOMContentLoaded', () => {
  App.init();
});
