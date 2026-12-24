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
  opsTab: 'reservada', // 'reservada' | 'para_despachar' | 'entregada' | 'baja'
  opsSearch: '',
  clientasSearch: '',
  controlTab: 'actividad', // 'actividad' | 'fardos' | 'equipo'
  activityUserFilter: '',

  // Sincronización multiusuario y control de concurrencia en UI
  lastSyncAt: 0,
  isRefreshing: false,
  showAllTodaySales: false,
  activitySearchTimer: null,
  activityAbortController: null,
  activityReqSeq: 0,
  pendingActionKeys: new Set(),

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

  buildWhatsAppUrl(rawPhone, text = '') {
    let digits = String(rawPhone || '').replace(/\D+/g, '');
    if (!digits) return '';

    // Quitar prefijo internacional 00
    if (digits.startsWith('00')) digits = digits.slice(2);

    if (digits.startsWith('549')) {
      if (digits.length < 12) return '';
    } else if (digits.startsWith('54')) {
      let rest = digits.slice(2);
      if (rest.startsWith('0')) rest = rest.slice(1);
      if (!rest.startsWith('9')) {
        rest = this._stripArgMobile15(rest);
        digits = `549${rest}`;
      } else {
        digits = `54${rest}`;
      }
    } else {
      if (digits.startsWith('0')) digits = digits.slice(1);
      digits = this._stripArgMobile15(digits);
      if (digits.length === 10) {
        digits = `549${digits}`;
      } else if (digits.length < 10) {
        return '';
      }
    }

    const base = `https://wa.me/${digits}`;
    return text ? `${base}?text=${encodeURIComponent(text)}` : base;
  },

  _stripArgMobile15(rest) {
    // Quitar el "15" local después del código de área (2, 3 o 4 dígitos) cuando el total es 12 dígitos
    if (rest.length === 12) {
      if (rest.startsWith('1115')) return `11${rest.slice(4)}`;
      if (rest.slice(3, 5) === '15') return `${rest.slice(0, 3)}${rest.slice(5)}`;
      if (rest.slice(4, 6) === '15') return `${rest.slice(0, 4)}${rest.slice(6)}`;
    }
    return rest;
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
    this.lastSyncAt = 0;
    this.showAllTodaySales = false;
    this.pendingActionKeys.clear();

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

    // Sincronización automática al volver a la pestaña/app desde el celular
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.currentUser && Date.now() - this.lastSyncAt > 8000) {
        this.refreshBusinessData({ silent: true });
      }
    });

    window.addEventListener('focus', () => {
      if (this.currentUser && Date.now() - this.lastSyncAt > 8000) {
        this.refreshBusinessData({ silent: true });
      }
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

    if (this.currentUser && Date.now() - this.lastSyncAt > 4000) {
      this.refreshBusinessData({ silent: true });
    }
  },

  async manualSync() {
    if (!this.currentUser || this.isRefreshing) return;
    const btn = document.getElementById('btn-sync-data');
    if (btn) btn.classList.add('is-spinning');
    try {
      await this.refreshBusinessData({ silent: false });
      this.toast('Datos actualizados');
    } finally {
      if (btn) setTimeout(() => btn.classList.remove('is-spinning'), 300);
    }
  },

  // ----------------------------------------------------------------------------
  // SINCRONIZACIÓN REACTIVA
  // ----------------------------------------------------------------------------
  async refreshBusinessData({ silent = false } = {}) {
    if (!this.currentUser || this.isRefreshing) return;
    this.isRefreshing = true;
    try {
      const isAdmin = this.currentUser.role === 'admin';
      const requests = [
        API.getBales(),
        API.getSales(),
        API.getCustomers()
      ];
      if (isAdmin) {
        requests.unshift(API.getMetrics());
      }

      const results = await Promise.all(requests);
      if (isAdmin) {
        this.metricsData = results[0].data;
        this.bales = results[1].data || [];
        this.sales = results[2].data || [];
        this.customers = results[3].data || [];
      } else {
        this.metricsData = null;
        this.bales = results[0].data || [];
        this.sales = results[1].data || [];
        this.customers = results[2].data || [];
      }
      this.lastSyncAt = Date.now();

      this.updatePendingBadges();
      this.populateBuyersDatalist();
      this.populateBaleSelects();
      this.renderAnotar();
      this.renderOperaciones();
      this.renderClientas();
      if (isAdmin && this.currentTab === 'control') {
        await this.renderControl();
      } else if (isAdmin) {
        this.renderControlSummaryAndBales();
      }
    } catch (err) {
      if (!silent) {
        this.toast('No pudimos actualizar los datos: ' + err.message, 'error');
      }
    } finally {
      this.isRefreshing = false;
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
      const name = (c.name || '').trim();
      const tiktok = (c.tiktok || '').trim();
      const entries = [];
      if (tiktok) {
        entries.push({
          val: tiktok,
          label: name && name.toLowerCase() !== tiktok.toLowerCase() ? `${tiktok} — ${name}` : tiktok
        });
      }
      if (name && name.toLowerCase() !== tiktok.toLowerCase()) {
        entries.push({
          val: name,
          label: tiktok ? `${name} (${tiktok})` : name
        });
      }
      for (const entry of entries) {
        const key = entry.val.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          opts.push(`<option value="${this.escapeHtml(entry.val)}">${this.escapeHtml(entry.label)}</option>`);
        }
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
  encodeArg(value) {
    return encodeURIComponent(String(value ?? '')).replace(/'/g, '%27');
  },

  startAddingForBuyer(encodedBuyer) {
    const buyer = typeof encodedBuyer === 'string' ? decodeURIComponent(encodedBuyer) : '';
    const buyerEl = document.getElementById('live-buyer');
    const keepEl = document.getElementById('live-keep-buyer');
    const codeEl = document.getElementById('live-code');
    if (buyerEl) buyerEl.value = buyer;
    if (keepEl) keepEl.checked = true;
    this.switchTab('anotar');
    setTimeout(() => codeEl?.focus(), 60);
  },

  async copyTextFallback(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (_) {}
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (_) {
      return false;
    }
  },

  async copyBuyerSummary(encodedText) {
    const text = decodeURIComponent(encodedText || '');
    const ok = await this.copyTextFallback(text);
    this.toast(ok ? '📋 Resumen copiado para pegar en WhatsApp' : 'No se pudo copiar automáticamente', ok ? 'success' : 'error');
  },

  async submitLiveSale(e) {
    e.preventDefault();
    const codeEl = document.getElementById('live-code');
    const priceEl = document.getElementById('live-price');
    const buyerEl = document.getElementById('live-buyer');
    const descEl = document.getElementById('live-desc');
    const baleEl = document.getElementById('live-bale');
    const paidEl = document.getElementById('live-paid-now');
    const keepEl = document.getElementById('live-keep-buyer');
    const btn = document.getElementById('btn-live-submit');

    const itemCode = codeEl.value.trim().toUpperCase();
    const price = parseFloat(priceEl.value);
    const buyerName = buyerEl.value.trim();
    const description = descEl.value.trim();
    const baleId = baleEl.value ? parseInt(baleEl.value, 10) : null;
    const paidNow = paidEl.checked;
    const keepBuyer = Boolean(keepEl && keepEl.checked);

    if (!itemCode || Number.isNaN(price) || price < 0 || !buyerName) {
      this.toast('Completá código, precio y clienta', 'error');
      return;
    }

    // Avisar si el mismo código ya fue anotado hoy (evita duplicados por apuro en el vivo)
    const todayKey = this.getArgentinaDateKey(new Date());
    const dupSale = this.sales.find(s =>
      this.getSaleWorkflowStatus(s) !== 'baja' &&
      this.getArgentinaDateKey(s.created_at || s.sale_date) === todayKey &&
      this.getSaleCode(s).toUpperCase() === itemCode
    );
    if (dupSale) {
      const dupBuyer = this.getBuyerDisplay(dupSale);
      if (!confirm(`El código ${itemCode} ya fue anotado hoy para ${dupBuyer}. ¿Querés anotarlo igual?`)) {
        return;
      }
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

      codeEl.value = '';
      priceEl.value = '';
      descEl.value = '';
      // Siempre destildar "Ya pagó en el acto" para no cobrar por error la próxima prenda
      paidEl.checked = false;
      if (!keepBuyer) {
        buyerEl.value = '';
      }

      this.toast(
        paidNow
          ? `✅ ${itemCode} anotada y cobrada`
          : (keepBuyer ? `✨ ${itemCode} sumada a ${buyerName}` : `✨ ${itemCode} anotada en Falta Pagar`)
      );
      await this.refreshBusinessData();
      setTimeout(() => codeEl.focus(), 60);
    } catch (err) {
      this.toast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  },

  toggleShowAllTodaySales() {
    this.showAllTodaySales = !this.showAllTodaySales;
    this.renderAnotar();
  },

  renderAnotar() {
    const listEl = document.getElementById('live-today-list');
    const countEl = document.getElementById('live-today-count');
    const chipsEl = document.getElementById('live-buyer-chips');
    if (!listEl) return;

    const todayKey = this.getArgentinaDateKey(new Date());
    const todaySales = this.sales.filter(s => {
      if (this.getSaleWorkflowStatus(s) === 'baja') return false;
      return this.getArgentinaDateKey(s.created_at || s.sale_date) === todayKey;
    });

    // Chips rápidos de clientas activas hoy con cantidad acumulada
    if (chipsEl) {
      const buyerCounts = new Map();
      for (const s of todaySales) {
        const raw = (s.customer_tiktok || s.customer_name || '').trim();
        if (!raw) continue;
        const key = s.customer_id ? `c-${s.customer_id}` : raw.toLowerCase();
        if (!buyerCounts.has(key)) {
          buyerCounts.set(key, { label: raw, count: 0 });
        }
        buyerCounts.get(key).count += 1;
      }
      const chips = Array.from(buyerCounts.values());
      if (chips.length > 0) {
        chipsEl.style.display = 'flex';
        chipsEl.innerHTML = chips.map(ch =>
          `<button type="button" class="bale-chip" onclick="App.startAddingForBuyer('${this.encodeArg(ch.label)}')">${this.escapeHtml(ch.label)} (${ch.count})</button>`
        ).join('');
      } else {
        chipsEl.style.display = 'none';
        chipsEl.innerHTML = '';
      }
    }

    if (countEl) countEl.textContent = `${todaySales.length} hoy`;

    if (todaySales.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state-card" style="padding:1.6rem 1rem;">
          <p style="margin:0;">Todavía no anotaste ventas hoy. ¡La primera aparece acá al instante!</p>
        </div>
      `;
      return;
    }

    const visibleSales = this.showAllTodaySales ? todaySales : todaySales.slice(0, 15);
    const itemsHtml = visibleSales.map(s => {
      const st = this.getSaleWorkflowStatus(s);
      const statusBadge = st === 'entregada'
        ? `<span class="badge badge-green">Enviada</span>`
        : (st === 'para_despachar'
            ? `<span class="badge badge-purple">Para despachar</span>`
            : `<span class="badge badge-amber">Falta pagar</span>`);
      const desc = s.notes || (s.items_summary && s.items_summary !== `Prenda ${this.getSaleCode(s)}` ? s.items_summary : '');
      const timeText = this.formatTimeOnly(s.created_at || s.sale_date);
      const quickBuyer = (s.customer_tiktok || s.customer_name || '').trim();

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
            ${quickBuyer ? `<button type="button" class="btn-another-item" onclick="App.startAddingForBuyer('${this.encodeArg(quickBuyer)}')">+ Otra</button>` : ''}
            <button type="button" class="btn-garment-icon" title="Corregir venta" onclick="App.openEditSaleModal(${s.id})">✏️</button>
          </div>
        </div>
      `;
    }).join('');

    const toggleHtml = todaySales.length > 15
      ? `<button type="button" class="btn-show-all-today" onclick="App.toggleShowAllTodaySales()">${this.showAllTodaySales ? 'Mostrar menos' : `Ver todas las de hoy (${todaySales.length})`}</button>`
      : '';

    listEl.innerHTML = itemsHtml + toggleHtml;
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
    const btn = document.getElementById('btn-edit-sale-submit');
    const saleId = document.getElementById('edit-sale-id').value;
    const payload = {
      item_code: document.getElementById('edit-sale-code').value.trim().toUpperCase(),
      price: parseFloat(document.getElementById('edit-sale-price').value) || 0,
      buyer_name: document.getElementById('edit-sale-buyer').value.trim(),
      description: document.getElementById('edit-sale-desc').value.trim(),
      bale_id: document.getElementById('edit-sale-bale').value ? parseInt(document.getElementById('edit-sale-bale').value, 10) : null
    };

    if (btn) btn.disabled = true;
    try {
      await API.updateSale(saleId, payload);
      this.closeAllModals();
      this.toast('Venta corregida');
      await this.refreshBusinessData();
    } catch (err) {
      this.toast(err.message, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  },

  // ----------------------------------------------------------------------------
  // 2. COBROS Y ENVÍOS
  // ----------------------------------------------------------------------------
  selectOpsTab(tab) {
    this.opsTab = ['para_despachar', 'entregada', 'baja'].includes(tab) ? tab : 'reservada';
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
    const bajas = this.sales.filter(s => this.getSaleWorkflowStatus(s) === 'baja');

    document.getElementById('ops-count-reservada').textContent = String(reservadas.length);
    document.getElementById('ops-count-despachar').textContent = String(paraDespachar.length);
    document.getElementById('ops-count-entregada').textContent = String(entregadas.length);
    const bajaCountEl = document.getElementById('ops-count-baja');
    if (bajaCountEl) bajaCountEl.textContent = String(bajas.length);

    document.querySelectorAll('.ops-filter-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.opsTab === this.opsTab);
    });

    const guides = {
      reservada: 'Clientas que reservaron y todavía no transfirieron. Cuando paguen, tocá "Ya pagó" (o ✓ en una sola prenda).',
      para_despachar: 'Ya pagaron, falta armar y enviar el paquete. Agrupamos varias prendas de la misma clienta.',
      entregada: 'Paquetes ya despachados o entregados, con quién hizo cada paso.',
      baja: 'Ventas canceladas o dadas de baja. Podés reactivarlas si hubo un error.'
    };
    if (guideEl) guideEl.textContent = guides[this.opsTab];

    if (this.opsTab === 'reservada') {
      const items = reservadas.filter(s => this.matchesOpsSearch(s));
      if (items.length === 0) {
        listEl.innerHTML = `<div class="empty-state-card"><div class="empty-state-icon">🎉</div><h4>¡No hay pagos pendientes!</h4><p>Todas las reservas están al día.</p></div>`;
        return;
      }

      // Agrupar reservas por clienta (cuenta acumulada)
      const groupsMap = new Map();
      for (const s of items) {
        const key = s.customer_id ? `cust-${s.customer_id}` : `solo-${s.id}`;
        if (!groupsMap.has(key)) {
          groupsMap.set(key, {
            key,
            customerId: s.customer_id || null,
            buyerDisplay: this.getBuyerDisplay(s),
            quickBuyer: (s.customer_tiktok || s.customer_name || '').trim(),
            phone: s.customer_phone || '',
            sales: []
          });
        }
        groupsMap.get(key).sales.push(s);
      }

      const groups = Array.from(groupsMap.values());
      const grandTotal = items.reduce((sum, s) => sum + Number(s.total_amount || 0), 0);
      const summaryBanner = `
        <div class="ops-summary-banner">
          ⏳ Falta cobrar ${this.formatMoney(grandTotal)} · ${groups.length} clienta${groups.length === 1 ? '' : 's'} · ${items.length} prenda${items.length === 1 ? '' : 's'}
        </div>
      `;

      listEl.innerHTML = summaryBanner + groups.map(grp => {
        const totalAcc = grp.sales.reduce((sum, s) => sum + Number(s.total_amount || 0), 0);
        const idsJson = JSON.stringify(grp.sales.map(s => s.id));
        const encodedBuyer = this.encodeArg(grp.buyerDisplay);
        const encodedQuickBuyer = this.encodeArg(grp.quickBuyer);

        const waLines = [
          `Hola ${grp.buyerDisplay}! Te paso el resumen de tus prendas en Cuñadas Chic:`,
          ...grp.sales.map(s => {
            const d = s.notes || (s.items_summary && s.items_summary !== `Prenda ${this.getSaleCode(s)}` ? s.items_summary : '');
            return `• ${this.getSaleCode(s)}${d ? ` (${d})` : ''}: ${this.formatMoney(s.total_amount)}`;
          }),
          `Total: ${this.formatMoney(totalAcc)}`
        ].join('\n');
        const encodedSummary = this.encodeArg(waLines);
        const waUrl = this.buildWhatsAppUrl(grp.phone, waLines);

        const paidBtnText = grp.sales.length > 1
          ? `✅ Ya pagó todo (${this.formatMoney(totalAcc)})`
          : `✅ Ya pagó`;

        return `
          <div class="pack-card is-reserved">
            <div class="pack-header">
              <div>
                <div class="pack-buyer">${this.escapeHtml(grp.buyerDisplay)}</div>
                <div style="display:flex; gap:0.4rem; flex-wrap:wrap; margin-top:0.3rem; align-items:center;">
                  <span class="badge badge-amber">${grp.sales.length} prenda${grp.sales.length === 1 ? '' : 's'}</span>
                </div>
              </div>
              <div class="pack-total" style="color:var(--primary-pink);">${this.formatMoney(totalAcc)}</div>
            </div>

            <div class="pack-items-list">
              ${grp.sales.map(s => {
                const desc = s.notes || (s.items_summary && s.items_summary !== `Prenda ${this.getSaleCode(s)}` ? s.items_summary : '');
                const audit = this.buildAuditLine(s, false);
                const encodedCode = this.encodeArg(this.getSaleCode(s));
                return `
                  <div class="pack-item-row">
                    <div style="min-width:0;">
                      <div class="live-today-top">
                        <span class="code-chip-live">${this.escapeHtml(this.getSaleCode(s))}</span>
                        <span style="font-weight:700; font-size:0.9rem;">${this.escapeHtml(desc || 'Prenda del vivo')}</span>
                      </div>
                      <div class="audit-meta-line">${this.escapeHtml(audit ? `${audit} • ` : '')}${this.escapeHtml(this.formatDateTime(s.created_at || s.sale_date))}</div>
                    </div>
                    <div class="pack-item-actions">
                      <strong style="color:var(--primary-pink); margin-right:0.2rem;">${this.formatMoney(s.total_amount)}</strong>
                      ${grp.sales.length > 1 ? `<button type="button" class="btn-mini-pay" title="Ya pagó solo esta prenda" onclick="App.paySingleSale(${s.id}, '${encodedCode}')">✓</button>` : ''}
                      <button type="button" class="btn-garment-icon" style="width:32px; height:32px; font-size:0.82rem;" title="Corregir prenda" onclick="App.openEditSaleModal(${s.id})">✏️</button>
                      <button type="button" class="btn-mini-cancel" title="Dar de baja solo esta prenda" onclick="App.cancelSale(${s.id}, '${encodedCode}')">✕</button>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>

            <div class="ops-actions-row">
              <button type="button" class="btn-mark-paid" onclick='App.payPackage(${idsJson}, "${encodedBuyer}")'>${paidBtnText}</button>
              ${waUrl ? `<a class="btn-wa-summary" href="${this.escapeHtml(waUrl)}" target="_blank" rel="noopener">💬 WhatsApp</a>` : ''}
              <button type="button" class="btn-copy-summary" onclick="App.copyBuyerSummary('${encodedSummary}')">📋 Copiar resumen</button>
              ${grp.quickBuyer ? `<button type="button" class="btn-another-item" style="padding:0.72rem 0.9rem; font-size:0.86rem;" onclick="App.startAddingForBuyer('${encodedQuickBuyer}')">+ Sumar prenda</button>` : ''}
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

      // Mapa de cuántas prendas sin pagar tiene cada clienta (para avisar antes de despachar)
      const pendingByCustomer = new Map();
      for (const s of reservadas) {
        if (!s.customer_id) continue;
        pendingByCustomer.set(s.customer_id, (pendingByCustomer.get(s.customer_id) || 0) + 1);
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
            quickBuyer: (s.customer_tiktok || s.customer_name || '').trim(),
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
        const encodedBuyer = this.encodeArg(grp.buyerDisplay);
        const encodedQuickBuyer = this.encodeArg(grp.quickBuyer);
        const extraPending = grp.customerId ? (pendingByCustomer.get(grp.customerId) || 0) : 0;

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

            ${extraPending > 0
              ? `<div class="pack-pending-warning">⚠️ Tiene además ${extraPending} prenda${extraPending === 1 ? '' : 's'} sin pagar en "Falta Pagar".</div>`
              : ''}

            <div class="pack-shipping-box">
              <div class="pack-shipping-lines">
                <div>📞 ${grp.phone ? this.escapeHtml(grp.phone) : '<span style="color:#b45309;">Falta WhatsApp</span>'}</div>
                <div>📍 ${grp.address || grp.city ? this.escapeHtml([grp.address, grp.city].filter(Boolean).join(' — ')) : (grp.shippingMethod === 'Retira' ? 'Retira personalmente' : '<span style="color:#b45309;">Falta dirección / localidad</span>')}</div>
              </div>
              <div style="display:flex; gap:0.4rem; flex-wrap:wrap;">
                ${grp.customerId
                  ? `<button type="button" class="btn btn-sm btn-outline-pink" onclick="App.openEditCustomerModal(${grp.customerId})">${missingData ? '📝 Completar datos' : '✏️ Ver datos'}</button>`
                  : ''}
                ${grp.quickBuyer
                  ? `<button type="button" class="btn-another-item" onclick="App.startAddingForBuyer('${encodedQuickBuyer}')">+ Sumar prenda</button>`
                  : ''}
              </div>
            </div>

            <div class="pack-items-list">
              ${grp.sales.map(s => {
                const desc = s.notes || (s.items_summary && s.items_summary !== `Prenda ${this.getSaleCode(s)}` ? s.items_summary : '');
                const audit = this.buildAuditLine(s, false);
                const encodedCode = this.encodeArg(this.getSaleCode(s));
                return `
                  <div class="pack-item-row">
                    <div style="min-width:0;">
                      <div class="live-today-top">
                        <span class="code-chip-live">${this.escapeHtml(this.getSaleCode(s))}</span>
                        <span style="font-weight:700; font-size:0.9rem;">${this.escapeHtml(desc || 'Prenda del vivo')}</span>
                      </div>
                      ${audit ? `<div class="audit-meta-line">${this.escapeHtml(audit)}</div>` : ''}
                    </div>
                    <div class="pack-item-actions">
                      <strong style="color:var(--primary-pink);">${this.formatMoney(s.total_amount)}</strong>
                      <button type="button" class="btn-mini-undo" title="Volver a Falta Pagar" onclick="App.revertSaleStatus(${s.id}, 'reservada', '${encodedCode}')">↩️</button>
                      <button type="button" class="btn-garment-icon" style="width:32px; height:32px; font-size:0.82rem;" title="Corregir" onclick="App.openEditSaleModal(${s.id})">✏️</button>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>

            <button type="button" class="btn-ship-cta" onclick='App.shipPackage(${idsJson}, "${encodedBuyer}")'>
              🚚 Marcar como enviado${grp.sales.length > 1 ? ` (${grp.sales.length} prendas)` : ''}
            </button>
          </div>
        `;
      }).join('');
      return;
    }

    if (this.opsTab === 'baja') {
      const items = bajas.filter(s => this.matchesOpsSearch(s));
      if (items.length === 0) {
        listEl.innerHTML = `<div class="empty-state-card"><div class="empty-state-icon">🗑️</div><h4>No hay ventas dadas de baja</h4><p>Si alguien cancela una prenda, queda guardada acá por si hace falta reactivarla.</p></div>`;
        return;
      }

      listEl.innerHTML = items.map(s => {
        const desc = s.notes || (s.items_summary && s.items_summary !== `Prenda ${this.getSaleCode(s)}` ? s.items_summary : '');
        const encodedCode = this.encodeArg(this.getSaleCode(s));
        const who = s.cancelled_by_name ? `Dio de baja: ${s.cancelled_by_name}` : 'Dada de baja';
        const when = s.cancelled_at ? this.formatDateTime(s.cancelled_at) : this.formatDateTime(s.created_at || s.sale_date);
        return `
          <div class="pack-card is-cancelled">
            <div class="pack-header">
              <div>
                <div class="live-today-top">
                  <span class="code-chip-live">${this.escapeHtml(this.getSaleCode(s))}</span>
                  <span class="pack-buyer">${this.escapeHtml(this.getBuyerDisplay(s))}</span>
                  <span class="badge badge-action-delete">Baja</span>
                </div>
                ${desc ? `<div style="font-size:0.86rem; color:var(--text-secondary); margin-top:0.25rem; font-weight:600;">${this.escapeHtml(desc)}</div>` : ''}
                <div class="audit-meta-line">${this.escapeHtml(who)} • ${this.escapeHtml(when)}</div>
              </div>
              <div class="pack-total" style="color:var(--text-muted); text-decoration:line-through;">${this.formatMoney(s.total_amount)}</div>
            </div>
            <div class="ops-actions-row">
              <button type="button" class="btn-reactivate" onclick="App.revertSaleStatus(${s.id}, 'reservada', '${encodedCode}')">♻️ Reactivar en Falta Pagar</button>
            </div>
          </div>
        `;
      }).join('');
      return;
    }

    // Entregados — agrupados por envío/paquete
    const items = entregadas.filter(s => this.matchesOpsSearch(s));
    if (items.length === 0) {
      listEl.innerHTML = `<div class="empty-state-card"><div class="empty-state-icon">✅</div><h4>Todavía no hay paquetes enviados</h4><p>Acá queda el historial de todo lo que ya salió.</p></div>`;
      return;
    }

    const delivMap = new Map();
    for (const s of items) {
      const stamp = s.shipped_at ? String(s.shipped_at).slice(0, 19) : this.getArgentinaDateKey(s.sale_date);
      const key = s.customer_id ? `deliv-${s.customer_id}-${stamp}` : `solo-${s.id}`;
      if (!delivMap.has(key)) {
        delivMap.set(key, {
          buyerDisplay: this.getBuyerDisplay(s),
          shippedAt: s.shipped_at || s.sale_date,
          sales: []
        });
      }
      delivMap.get(key).sales.push(s);
    }

    listEl.innerHTML = Array.from(delivMap.values()).map(grp => {
      const totalPack = grp.sales.reduce((sum, s) => sum + Number(s.total_amount || 0), 0);
      const creators = [...new Set(grp.sales.map(s => s.created_by_name).filter(Boolean))];
      const payers = [...new Set(grp.sales.map(s => s.paid_by_name).filter(Boolean))];
      const shippers = [...new Set(grp.sales.map(s => s.shipped_by_name).filter(Boolean))];
      const auditParts = [];
      if (creators.length) auditParts.push(`Anotó: ${creators.join(', ')}`);
      if (payers.length) auditParts.push(`Cobró: ${payers.join(', ')}`);
      if (shippers.length) auditParts.push(`Despachó: ${shippers.join(', ')}`);

      return `
        <div class="pack-card is-delivered">
          <div class="pack-header">
            <div>
              <div class="live-today-top">
                <span class="pack-buyer">${this.escapeHtml(grp.buyerDisplay)}</span>
                <span class="badge badge-green">Enviado</span>
                ${grp.sales.length > 1 ? `<span class="badge badge-pink">${grp.sales.length} prendas</span>` : ''}
              </div>
              <div class="audit-meta-line">${this.escapeHtml(auditParts.join(' • ') || 'Sin responsables registrados')}</div>
            </div>
            <div class="pack-total" style="color:var(--primary-pink);">${this.formatMoney(totalPack)}</div>
          </div>

          <div class="pack-items-list">
            ${grp.sales.map(s => {
              const desc = s.notes || (s.items_summary && s.items_summary !== `Prenda ${this.getSaleCode(s)}` ? s.items_summary : '');
              const encodedCode = this.encodeArg(this.getSaleCode(s));
              return `
                <div class="pack-item-row">
                  <div class="live-today-top">
                    <span class="code-chip-live">${this.escapeHtml(this.getSaleCode(s))}</span>
                    <span style="font-weight:700; font-size:0.9rem;">${this.escapeHtml(desc || 'Prenda del vivo')}</span>
                  </div>
                  <div class="pack-item-actions">
                    <strong style="color:var(--text-secondary);">${this.formatMoney(s.total_amount)}</strong>
                    <button type="button" class="btn-mini-undo" title="Volver a Para Despachar" onclick="App.revertSaleStatus(${s.id}, 'para_despachar', '${encodedCode}')">↩️</button>
                  </div>
                </div>
              `;
            }).join('')}
          </div>

          <div class="sale-card-date">📅 ${this.escapeHtml(this.formatDateTime(grp.shippedAt))}</div>
        </div>
      `;
    }).join('');
  },

  async payPackage(saleIds, encodedBuyer) {
    const key = `pay-pack-${saleIds.join(',')}`;
    if (this.pendingActionKeys.has(key)) return;
    this.pendingActionKeys.add(key);

    const buyerLabel = decodeURIComponent(encodedBuyer || '');
    try {
      const res = await API.paySalesBatch(saleIds, buyerLabel);
      const count = res.data ? Number(res.data.count || 0) : saleIds.length;
      if (count === 0) {
        this.toast('Esas prendas ya habían sido actualizadas', 'error');
      } else {
        this.toast(count > 1
          ? `✅ ¡${count} prendas de ${buyerLabel} marcadas como pagadas!`
          : `✅ ¡Pago registrado! Pasó a Para Despachar`
        );
      }
      await this.refreshBusinessData();
    } catch (err) {
      this.toast(err.message, 'error');
    } finally {
      this.pendingActionKeys.delete(key);
    }
  },

  async paySingleSale(saleId, encodedCode) {
    const key = `pay-single-${saleId}`;
    if (this.pendingActionKeys.has(key)) return;
    this.pendingActionKeys.add(key);

    const code = decodeURIComponent(encodedCode || '');
    try {
      await API.updateSaleStatus(saleId, 'para_despachar');
      this.toast(`✅ Prenda ${code} marcada como pagada`);
      await this.refreshBusinessData();
    } catch (err) {
      this.toast(err.message, 'error');
    } finally {
      this.pendingActionKeys.delete(key);
    }
  },

  async revertSaleStatus(saleId, targetStatus, encodedCode) {
    const code = decodeURIComponent(encodedCode || '');
    const prompts = {
      reservada: `¿Volver la prenda ${code} a "Falta Pagar"?`,
      para_despachar: `¿Volver la prenda ${code} a "Para Despachar"?`
    };
    if (!confirm(prompts[targetStatus] || `¿Cambiar estado de ${code}?`)) return;

    const key = `revert-${saleId}-${targetStatus}`;
    if (this.pendingActionKeys.has(key)) return;
    this.pendingActionKeys.add(key);

    try {
      await API.updateSaleStatus(saleId, targetStatus);
      this.toast(targetStatus === 'reservada'
        ? `↩️ ${code} volvió a Falta Pagar`
        : `↩️ ${code} volvió a Para Despachar`
      );
      await this.refreshBusinessData();
    } catch (err) {
      this.toast(err.message, 'error');
    } finally {
      this.pendingActionKeys.delete(key);
    }
  },

  async changeSaleStatus(saleId, nextStatus) {
    const key = `status-${saleId}-${nextStatus}`;
    if (this.pendingActionKeys.has(key)) return;
    this.pendingActionKeys.add(key);

    try {
      await API.updateSaleStatus(saleId, nextStatus);
      this.toast(nextStatus === 'para_despachar' ? '✅ ¡Pago registrado! Pasó a Para Despachar' : 'Estado actualizado');
      await this.refreshBusinessData();
    } catch (err) {
      this.toast(err.message, 'error');
    } finally {
      this.pendingActionKeys.delete(key);
    }
  },

  async cancelSale(saleId, encodedCode) {
    const code = decodeURIComponent(encodedCode || '');
    if (!confirm(`¿Dar de baja solo la prenda ${code}? Las demás prendas de la clienta siguen activas.`)) return;

    const key = `cancel-${saleId}`;
    if (this.pendingActionKeys.has(key)) return;
    this.pendingActionKeys.add(key);

    try {
      await API.updateSaleStatus(saleId, 'baja');
      this.toast(`Prenda ${code} dada de baja`);
      await this.refreshBusinessData();
    } catch (err) {
      this.toast(err.message, 'error');
    } finally {
      this.pendingActionKeys.delete(key);
    }
  },

  async shipPackage(saleIds, encodedBuyer) {
    const key = `ship-pack-${saleIds.join(',')}`;
    if (this.pendingActionKeys.has(key)) return;
    this.pendingActionKeys.add(key);

    const buyerLabel = decodeURIComponent(encodedBuyer || '');
    try {
      const res = await API.shipSalesBatch(saleIds, buyerLabel);
      const count = res.data ? Number(res.data.count || 0) : saleIds.length;
      if (count === 0) {
        this.toast('Esas prendas ya habían sido actualizadas', 'error');
      } else {
        this.toast(`🚚 ¡Paquete de ${buyerLabel} marcado como enviado!`);
      }
      await this.refreshBusinessData();
    } catch (err) {
      this.toast(err.message, 'error');
    } finally {
      this.pendingActionKeys.delete(key);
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
      const waUrl = this.buildWhatsAppUrl(c.phone);
      const shipPill = c.shipping_method
        ? `<span class="ship-method-pill">${this.escapeHtml(c.shipping_method)}</span>`
        : `<span class="ship-method-pill is-missing">Envío a definir</span>`;
      const pendingCount = Number(c.pending_count || 0);
      const toShipCount = Number(c.to_ship_count || 0);
      const deliveredCount = Number(c.delivered_count || 0);
      const quickBuyer = (c.tiktok || c.name || '').trim();

      const customerSales = this.sales.filter(s =>
        Number(s.customer_id) === Number(c.id) && this.getSaleWorkflowStatus(s) !== 'baja'
      );
      const hasAnySaleHistory = this.sales.some(s => Number(s.customer_id) === Number(c.id));
      const canDelete = this.currentUser && this.currentUser.role === 'admin' && Number(c.sales_count || 0) === 0 && !hasAnySaleHistory;
      const canMerge = this.customers.length > 1;
      const encodedName = this.encodeArg(c.name || '');

      const garmentsHtml = customerSales.length > 0 ? `
        <details class="clienta-garments-details">
          <summary>👗 Ver sus ${customerSales.length} prenda${customerSales.length === 1 ? '' : 's'}</summary>
          <div class="clienta-garments-list">
            ${customerSales.map(s => {
              const st = this.getSaleWorkflowStatus(s);
              const badge = st === 'entregada'
                ? '<span class="badge badge-green">Enviada</span>'
                : (st === 'para_despachar'
                    ? '<span class="badge badge-purple">Paga</span>'
                    : '<span class="badge badge-amber">Debe</span>');
              const d = s.notes || (s.items_summary && s.items_summary !== `Prenda ${this.getSaleCode(s)}` ? s.items_summary : '');
              return `
                <div class="clienta-garment-row">
                  <div style="min-width:0; display:flex; gap:0.35rem; align-items:center; flex-wrap:wrap;">
                    <span class="code-chip-live" style="font-size:0.72rem; padding:0.1rem 0.45rem;">${this.escapeHtml(this.getSaleCode(s))}</span>
                    <span style="font-weight:700;">${this.escapeHtml(d || 'Prenda')}</span>
                  </div>
                  <div style="display:flex; gap:0.35rem; align-items:center; flex-shrink:0;">
                    ${badge}
                    <strong>${this.formatMoney(s.total_amount)}</strong>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        </details>
      ` : '';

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
            <div>${waUrl ? `<a href="${this.escapeHtml(waUrl)}" target="_blank" rel="noopener">💬 ${this.escapeHtml(c.phone)}</a>` : (c.phone ? `📞 ${this.escapeHtml(c.phone)}` : '📞 Sin WhatsApp cargado')}</div>
            <div>📍 ${c.address || c.city ? this.escapeHtml([c.address, c.city].filter(Boolean).join(' — ')) : 'Sin dirección cargada'}</div>
            ${c.notes ? `<div style="color:var(--text-muted);">📝 ${this.escapeHtml(c.notes)}</div>` : ''}
          </div>

          <div class="clienta-chips">
            ${pendingCount > 0 ? `<span class="badge badge-amber">${pendingCount} por pagar</span>` : ''}
            ${toShipCount > 0 ? `<span class="badge badge-purple">${toShipCount} para despachar</span>` : ''}
            ${deliveredCount > 0 ? `<span class="badge badge-green">${deliveredCount} entregada${deliveredCount === 1 ? '' : 's'}</span>` : ''}
            ${pendingCount === 0 && toShipCount === 0 && deliveredCount === 0 ? `<span class="badge badge-gray">Sin compras activas</span>` : ''}
          </div>

          ${garmentsHtml}

          ${c.updated_by_name ? `<div class="audit-meta-line">Actualizó: ${this.escapeHtml(c.updated_by_name)}</div>` : ''}

          <div class="clienta-actions-row">
            <button type="button" class="btn btn-sm btn-outline-pink" onclick="App.openEditCustomerModal(${c.id})">
              ✏️ Editar datos
            </button>
            ${quickBuyer ? `<button type="button" class="btn-another-item" onclick="App.startAddingForBuyer('${this.encodeArg(quickBuyer)}')">+ Anotar prenda</button>` : ''}
            ${canMerge ? `<button type="button" class="btn-garment-icon" style="flex:0 0 36px; width:36px; height:36px; font-size:0.9rem;" title="Unificar con otra clienta" onclick="App.openMergeCustomerModal(${c.id})">🔀</button>` : ''}
            ${canDelete ? `<button type="button" class="btn-garment-icon btn-del" style="flex:0 0 36px; width:36px; height:36px; font-size:0.9rem;" title="Borrar ficha vacía" onclick="App.deleteCustomer(${c.id}, '${encodedName}')">🗑️</button>` : ''}
          </div>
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
    const btn = document.getElementById('btn-customer-submit');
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

    if (btn) btn.disabled = true;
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
    } finally {
      if (btn) btn.disabled = false;
    }
  },

  openMergeCustomerModal(sourceId) {
    const source = this.customers.find(c => Number(c.id) === Number(sourceId));
    if (!source) return;
    const others = this.customers.filter(c => Number(c.id) !== Number(sourceId));
    if (others.length === 0) {
      this.toast('Necesitás al menos otra clienta para unificar', 'error');
      return;
    }

    document.getElementById('merge-source-id').value = String(source.id);
    document.getElementById('merge-source-label').textContent = `${source.name}${source.tiktok ? ` (${source.tiktok})` : ''}`;

    const selectEl = document.getElementById('merge-target-id');
    selectEl.innerHTML = `<option value="">Elegí la clienta principal...</option>` + others.map(c => {
      const label = `${c.name}${c.tiktok ? ` (${c.tiktok})` : ''}`;
      return `<option value="${c.id}">${this.escapeHtml(label)}</option>`;
    }).join('');
    this.openModal('modal-merge-customer');
  },

  async saveMergeCustomer(e) {
    e.preventDefault();
    const btn = document.getElementById('btn-merge-submit');
    const sourceId = parseInt(document.getElementById('merge-source-id').value, 10);
    const targetId = parseInt(document.getElementById('merge-target-id').value, 10);
    if (!sourceId || !targetId || sourceId === targetId) {
      this.toast('Elegí la clienta principal', 'error');
      return;
    }

    if (btn) btn.disabled = true;
    try {
      const res = await API.mergeCustomers(sourceId, targetId);
      const moved = res.data ? Number(res.data.movedSalesCount || 0) : 0;
      this.closeAllModals();
      this.toast(`🔀 ¡Clientas unificadas! (${moved} prenda${moved === 1 ? '' : 's'} movida${moved === 1 ? '' : 's'})`);
      await this.refreshBusinessData();
    } catch (err) {
      this.toast(err.message, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  },

  async deleteCustomer(id, encodedName) {
    const name = decodeURIComponent(encodedName || '');
    if (!confirm(`¿Borrar la ficha vacía de "${name}"?`)) return;
    const key = `del-cust-${id}`;
    if (this.pendingActionKeys.has(key)) return;
    this.pendingActionKeys.add(key);

    try {
      await API.deleteCustomer(id);
      this.toast(`Clienta "${name}" borrada`);
      await this.refreshBusinessData();
    } catch (err) {
      this.toast(err.message, 'error');
    } finally {
      this.pendingActionKeys.delete(key);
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

  onActivitySearchInput() {
    if (this.activitySearchTimer) clearTimeout(this.activitySearchTimer);
    this.activitySearchTimer = setTimeout(() => {
      this.loadActivityLogs();
    }, 300);
  },

  async loadActivityLogs() {
    const listEl = document.getElementById('ctrl-activity-list');
    const chipsEl = document.getElementById('ctrl-team-chips');
    const actionSelect = document.getElementById('act-filter-action');
    const searchInput = document.getElementById('act-filter-search');

    if (this.activityAbortController) {
      try { this.activityAbortController.abort(); } catch (_) {}
    }
    const controller = new AbortController();
    this.activityAbortController = controller;
    const reqSeq = ++this.activityReqSeq;

    try {
      const res = await API.getActivity({
        user_id: this.activityUserFilter,
        action: actionSelect ? actionSelect.value : '',
        search: searchInput ? searchInput.value.trim() : '',
        limit: 120
      }, controller.signal);

      if (reqSeq !== this.activityReqSeq) return;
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
      if (err && err.name === 'AbortError') return;
      if (reqSeq !== this.activityReqSeq) return;
      this.toast('Error al cargar actividad: ' + err.message, 'error');
    }
  },

  openNewBaleModal() {
    document.getElementById('bale-modal-title').textContent = '📦 Anotar Fardo';
    document.getElementById('form-bale').reset();
    document.getElementById('bale-id').value = '';
    document.getElementById('bale-date').value = this.getArgentinaDateKey(new Date());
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
    const btn = document.getElementById('btn-bale-submit');
    const id = document.getElementById('bale-id').value;
    const name = document.getElementById('bale-name').value.trim();
    const cost = parseFloat(document.getElementById('bale-purchase-cost').value) || 0;
    const arrivalDate = document.getElementById('bale-date').value || this.getArgentinaDateKey(new Date());

    if (btn) btn.disabled = true;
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
    } finally {
      if (btn) btn.disabled = false;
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
    const roleEl = document.getElementById('user-role');
    roleEl.value = 'vendedora';
    roleEl.disabled = false;
    document.getElementById('user-password').required = true;
    document.getElementById('user-password-hint').textContent = '(mín. 4 caracteres)';
    document.getElementById('user-active-group').style.display = 'none';
    document.getElementById('user-active').checked = true;
    this.openModal('modal-user');
  },

  openEditUserModal(id) {
    const u = this.allUsersCache.find(x => x.id === id);
    if (!u) return;
    const isSelf = this.currentUser && Number(u.id) === Number(this.currentUser.id);
    document.getElementById('user-modal-title').textContent = '✏️ Editar Integrante';
    document.getElementById('user-id').value = u.id;
    document.getElementById('user-display-name').value = u.display_name || '';
    const unInput = document.getElementById('user-username');
    unInput.value = u.username || '';
    unInput.disabled = true;
    const roleEl = document.getElementById('user-role');
    roleEl.value = u.role === 'admin' ? 'admin' : 'vendedora';
    roleEl.disabled = Boolean(isSelf);
    const pwInput = document.getElementById('user-password');
    pwInput.value = '';
    pwInput.required = false;
    document.getElementById('user-password-hint').textContent = '(vacío = no cambiar)';
    document.getElementById('user-active-group').style.display = isSelf ? 'none' : 'block';
    document.getElementById('user-active').checked = Boolean(u.active);
    this.openModal('modal-user');
  },

  async saveUser(e) {
    e.preventDefault();
    const btn = document.getElementById('btn-user-submit');
    const id = document.getElementById('user-id').value;
    const displayName = document.getElementById('user-display-name').value.trim();
    const username = document.getElementById('user-username').value.trim().toLowerCase();
    const role = document.getElementById('user-role').value;
    const password = document.getElementById('user-password').value;
    const active = document.getElementById('user-active').checked;

    if (btn) btn.disabled = true;
    try {
      if (id) {
        const isSelf = this.currentUser && Number(id) === Number(this.currentUser.id);
        const payload = { display_name: displayName, role, active: isSelf ? true : active };
        if (password.trim() !== '') payload.password = password;
        const res = await API.updateUser(id, payload);
        if (isSelf) {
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
    } finally {
      if (btn) btn.disabled = false;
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
