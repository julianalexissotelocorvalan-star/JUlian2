// ==============================================================================
// CLIENTE API REST
// Conecta la interfaz de usuario con el backend Node.js (Neon PostgreSQL / SQLite)
// ==============================================================================

const API = {
  baseUrl: '/api',

  async request(endpoint, options = {}) {
    const defaultHeaders = {
      'Content-Type': 'application/json'
    };

    try {
      const response = await fetch(`${this.baseUrl}${endpoint}`, {
        credentials: 'same-origin',
        ...options,
        headers: {
          ...defaultHeaders,
          ...options.headers
        }
      });

      const json = await response.json().catch(() => ({}));

      if (response.status === 401 && !endpoint.startsWith('/auth/')) {
        if (typeof App !== 'undefined' && typeof App.handleUnauthorized === 'function') {
          App.handleUnauthorized();
        }
        throw new Error(json.error || 'Tu sesión venció. Volvé a ingresar.');
      }

      if (!response.ok) {
        throw new Error(json.error || `Error ${response.status}: Error en la petición`);
      }

      return json;
    } catch (err) {
      if (err && err.name === 'AbortError') {
        throw err;
      }
      console.error(`Error en API [${endpoint}]:`, err);
      throw err;
    }
  },

  // 0. AUTENTICACIÓN
  async getAuthStatus() {
    return this.request('/auth/status');
  },

  async setupAdmin(data) {
    return this.request('/auth/setup', {
      method: 'POST',
      body: JSON.stringify(data)
    });
  },

  async login(username, password) {
    return this.request('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password })
    });
  },

  async logout() {
    return this.request('/auth/logout', {
      method: 'POST'
    });
  },

  // 1. MÉTRICAS FINANCIERAS
  async getMetrics() {
    return this.request('/metrics');
  },

  // 2. FARDOS
  async getBales() {
    return this.request('/bales');
  },

  async getBale(id) {
    return this.request(`/bales/${id}`);
  },

  async createBale(data) {
    return this.request('/bales', {
      method: 'POST',
      body: JSON.stringify(data)
    });
  },

  async updateBale(id, data) {
    return this.request(`/bales/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data)
    });
  },

  async deleteBale(id) {
    return this.request(`/bales/${id}`, {
      method: 'DELETE'
    });
  },

  async unpackBale(baleId, data) {
    return this.request(`/bales/${baleId}/unpack`, {
      method: 'POST',
      body: JSON.stringify(data)
    });
  },

  // 3. PRENDAS / INVENTARIO
  async getGarments(filters = {}) {
    const query = new URLSearchParams();
    if (filters.status) query.append('status', filters.status);
    if (filters.bale_id) query.append('bale_id', filters.bale_id);
    if (filters.category) query.append('category', filters.category);
    if (filters.search) query.append('search', filters.search);

    const qs = query.toString() ? `?${query.toString()}` : '';
    return this.request(`/garments${qs}`);
  },

  async getGarment(id) {
    return this.request(`/garments/${id}`);
  },

  async createGarment(data) {
    return this.request('/garments', {
      method: 'POST',
      body: JSON.stringify(data)
    });
  },

  async updateGarment(id, data) {
    return this.request(`/garments/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data)
    });
  },

  async deleteGarment(id) {
    return this.request(`/garments/${id}`, {
      method: 'DELETE'
    });
  },

  // 4. CLIENTES
  async getCustomers() {
    return this.request('/customers');
  },

  async createCustomer(data) {
    return this.request('/customers', {
      method: 'POST',
      body: JSON.stringify(data)
    });
  },

  async updateCustomer(id, data) {
    return this.request(`/customers/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data)
    });
  },

  async deleteCustomer(id) {
    return this.request(`/customers/${id}`, {
      method: 'DELETE'
    });
  },

  async mergeCustomers(sourceId, targetId) {
    return this.request('/customers/merge', {
      method: 'POST',
      body: JSON.stringify({ source_id: sourceId, target_id: targetId })
    });
  },

  // 5. VENTAS
  async getSales() {
    return this.request('/sales');
  },

  async getSale(id) {
    return this.request(`/sales/${id}`);
  },

  async createSale(data) {
    return this.request('/sales', {
      method: 'POST',
      body: JSON.stringify(data)
    });
  },

  async updateSale(id, data) {
    return this.request(`/sales/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data)
    });
  },

  async updateSaleStatus(id, status) {
    return this.request(`/sales/${id}/status`, {
      method: 'PUT',
      body: JSON.stringify({ status })
    });
  },

  async paySalesBatch(saleIds, customerLabel = '') {
    return this.request('/sales/pay-batch', {
      method: 'POST',
      body: JSON.stringify({ sale_ids: saleIds, customer_label: customerLabel })
    });
  },

  async shipSalesBatch(saleIds, customerLabel = '') {
    return this.request('/sales/ship-batch', {
      method: 'POST',
      body: JSON.stringify({ sale_ids: saleIds, customer_label: customerLabel })
    });
  },

  async updateSalePayment(id, status, amount) {
    return this.request(`/sales/${id}/payment`, {
      method: 'PUT',
      body: JSON.stringify({ payment_status: status, amount_paid: amount })
    });
  },

  // 6. GASTOS GENERALES
  async getExpenses() {
    return this.request('/expenses');
  },

  async createExpense(data) {
    return this.request('/expenses', {
      method: 'POST',
      body: JSON.stringify(data)
    });
  },

  async deleteExpense(id) {
    return this.request(`/expenses/${id}`, {
      method: 'DELETE'
    });
  },

  // 7. USUARIOS Y ACTIVIDAD (SOLO ADMINISTRADORAS)
  async getUsers() {
    return this.request('/users');
  },

  async createUser(data) {
    return this.request('/users', {
      method: 'POST',
      body: JSON.stringify(data)
    });
  },

  async updateUser(id, data) {
    return this.request(`/users/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data)
    });
  },

  async deleteUser(id) {
    return this.request(`/users/${id}`, {
      method: 'DELETE'
    });
  },

  async getActivity(filters = {}, signal = null) {
    const query = new URLSearchParams();
    if (filters.user_id) query.append('user_id', filters.user_id);
    if (filters.entity_type) query.append('entity_type', filters.entity_type);
    if (filters.action) query.append('action', filters.action);
    if (filters.search) query.append('search', filters.search);
    if (filters.limit) query.append('limit', filters.limit);

    const qs = query.toString() ? `?${query.toString()}` : '';
    return this.request(`/activity${qs}`, signal ? { signal } : {});
  }
};
