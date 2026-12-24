// ==============================================================================
// GESTOR DE BASE DE DATOS (DUAL: POSTGRESQL NEON EN PRODUCCIÓN / SQLITE EN LOCAL)
// ==============================================================================

// Si se configuró DATABASE_URL o POSTGRES_URL (en Vercel con Neon.tech), usar PostgreSQL
const databaseUrl = (process.env.DATABASE_URL || process.env.POSTGRES_URL || '').trim();
if (databaseUrl) {
  module.exports = require('./db-postgres.js');
  return;
}

if (process.env.VERCEL) {
  throw new Error('Falta configurar la variable de entorno DATABASE_URL (o POSTGRES_URL) de Neon en Vercel.');
}

const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const auth = require('./auth.js');

const DB_PATH = process.env.SQLITE_DB_PATH || path.join(__dirname, 'database.sqlite');
const SCHEMA_PATH = path.join(__dirname, 'schema.sql');

// Inicializar conexión local SQLite
const db = new DatabaseSync(DB_PATH);

// Activar claves foráneas
db.exec('PRAGMA foreign_keys = ON;');

function getArgentinaDateKey(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(date);
}

function normalizeUserRow(row) {
  if (!row) return null;
  return {
    ...row,
    active: Boolean(row.active)
  };
}

function ensureColumns(tableName, columnDefs) {
  const existingCols = new Set(
    db.prepare(`PRAGMA table_info(${tableName})`).all().map(c => c.name)
  );
  for (const [colName, colDef] of Object.entries(columnDefs)) {
    if (!existingCols.has(colName)) {
      db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${colName} ${colDef}`);
    }
  }
}

// Ejecutar esquema SQL inicial si no existe, migrar columnas nuevas y bootstrap opcional de admin
function initDatabase() {
  const schemaSql = fs.readFileSync(SCHEMA_PATH, 'utf-8');
  db.exec(schemaSql);

  // Migraciones idempotentes para bases locales existentes
  ensureColumns('customers', {
    tiktok: "TEXT DEFAULT ''",
    shipping_method: "TEXT DEFAULT ''",
    updated_by_id: 'INTEGER',
    updated_by_name: 'TEXT',
    updated_at: 'TEXT'
  });

  ensureColumns('sales', {
    item_code: 'TEXT',
    workflow_status: "TEXT DEFAULT 'reservada'",
    created_by_id: 'INTEGER',
    created_by_name: 'TEXT',
    paid_by_id: 'INTEGER',
    paid_by_name: 'TEXT',
    paid_at: 'TEXT',
    shipped_by_id: 'INTEGER',
    shipped_by_name: 'TEXT',
    shipped_at: 'TEXT',
    cancelled_by_id: 'INTEGER',
    cancelled_by_name: 'TEXT',
    cancelled_at: 'TEXT'
  });

  db.exec(`
    UPDATE sales
    SET workflow_status = CASE
      WHEN payment_status = 'baja' THEN 'baja'
      WHEN payment_status = 'pagado' AND (LOWER(COALESCE(delivery_status, '')) LIKE '%enviad%' OR LOWER(COALESCE(delivery_status, '')) LIKE '%entregad%') THEN 'entregada'
      WHEN payment_status = 'pagado' THEN 'para_despachar'
      ELSE 'reservada'
    END
    WHERE workflow_status IS NULL OR workflow_status = ''
  `);

  const countRow = db.prepare('SELECT COUNT(*) AS count FROM users').get();
  const adminPassword = (process.env.ADMIN_PASSWORD || '').trim();
  if (countRow.count === 0 && adminPassword) {
    const adminUsername = (process.env.ADMIN_USERNAME || 'admin').trim().toLowerCase();
    const adminDisplayName = (process.env.ADMIN_DISPLAY_NAME || 'Administradora').trim();
    const passwordHash = auth.hashPassword(adminPassword);
    db.prepare(`
      INSERT OR IGNORE INTO users (username, display_name, password_hash, role, active, created_at)
      VALUES (?, ?, ?, 'admin', 1, ?)
    `).run(adminUsername, adminDisplayName, passwordHash, new Date().toISOString());
    console.log(`👤 Usuaria administradora inicial creada (${adminUsername}).`);
  }

  console.log('🌸 Base de datos local de Cuñadas Chic lista.');
}

// ------------------------------------------------------------------------------
// CONSULTAS DE MÉTRICAS Y GRÁFICOS FINANCIEROS (DASHBOARD / CONTROL)
// ------------------------------------------------------------------------------
function normalizeTikTok(value) {
  const clean = String(value || '').trim();
  if (!clean) return '';
  const bare = clean.replace(/^@+/, '').trim();
  return bare ? `@${bare}` : '';
}

function getDashboardMetrics() {
  // 1. Ventas Totales y recaudación (excluyendo bajas)
  const salesSummary = db.prepare(`
    SELECT 
      COALESCE(SUM(CASE WHEN COALESCE(workflow_status, 'reservada') <> 'baja' THEN 1 ELSE 0 END), 0) as total_sales_count,
      COALESCE(SUM(CASE WHEN COALESCE(workflow_status, 'reservada') = 'reservada' THEN 1 ELSE 0 END), 0) as reserved_sales_count,
      COALESCE(SUM(CASE WHEN workflow_status = 'para_despachar' THEN 1 ELSE 0 END), 0) as to_ship_sales_count,
      COALESCE(SUM(CASE WHEN workflow_status = 'entregada' THEN 1 ELSE 0 END), 0) as delivered_sales_count,
      COALESCE(SUM(CASE WHEN workflow_status = 'baja' THEN 1 ELSE 0 END), 0) as cancelled_sales_count,
      COALESCE(SUM(CASE WHEN COALESCE(workflow_status, 'reservada') <> 'baja' THEN total_amount ELSE 0 END), 0) as total_revenue,
      COALESCE(SUM(CASE
        WHEN workflow_status IN ('para_despachar', 'entregada') THEN total_amount
        WHEN COALESCE(workflow_status, 'reservada') = 'reservada' THEN amount_paid
        ELSE 0
      END), 0) as total_collected,
      COALESCE(SUM(CASE
        WHEN COALESCE(workflow_status, 'reservada') = 'reservada' THEN MAX(0, total_amount - amount_paid)
        ELSE 0
      END), 0) as pending_receivables
    FROM sales
  `).get();

  // 2. Inversión Total en Fardos
  const balesCostSummary = db.prepare(`
    SELECT 
      COALESCE(SUM(purchase_cost), 0) as total_purchase,
      COALESCE(SUM(shipping_cost), 0) as total_shipping,
      COALESCE(SUM(customs_cost), 0) as total_customs,
      COALESCE(SUM(other_expenses), 0) as total_conditioning,
      COALESCE(SUM(purchase_cost + shipping_cost + customs_cost + other_expenses), 0) as total_bales_invested,
      COUNT(*) as total_bales_count,
      COALESCE(SUM(CASE WHEN status = 'abierto_activo' THEN 1 ELSE 0 END), 0) as active_bales_count
    FROM bales
  `).get();

  // 3. Rendimiento y Rentabilidad por Fardo (solo ventas cobradas, excluyendo bajas)
  const balePerformance = db.prepare(`
    SELECT 
      b.id,
      b.code,
      b.name,
      b.category,
      ROUND(b.purchase_cost + b.shipping_cost + b.customs_cost + b.other_expenses, 2) as invested_cost,
      b.actual_pieces as total_pieces,
      COUNT(DISTINCT g.id) as registered_pieces,
      COUNT(DISTINCT CASE WHEN s.workflow_status IN ('para_despachar', 'entregada') THEN g.id END) as sold_pieces,
      COUNT(DISTINCT CASE WHEN COALESCE(s.workflow_status, 'reservada') = 'reservada' AND s.id IS NOT NULL THEN g.id END) as reserved_pieces,
      COUNT(DISTINCT CASE WHEN g.status = 'disponible' THEN g.id END) as available_pieces,
      COALESCE(ROUND(SUM(CASE WHEN s.workflow_status IN ('para_despachar', 'entregada') THEN si.unit_price ELSE 0 END), 2), 0) as recovered_revenue,
      COALESCE(ROUND(SUM(CASE WHEN COALESCE(s.workflow_status, 'reservada') = 'reservada' AND s.id IS NOT NULL THEN si.unit_price ELSE 0 END), 2), 0) as reserved_revenue
    FROM bales b
    LEFT JOIN garments g ON b.id = g.bale_id
    LEFT JOIN sale_items si ON g.id = si.garment_id
    LEFT JOIN sales s ON si.sale_id = s.id
    GROUP BY b.id
    ORDER BY b.id DESC
  `).all().map(b => {
    const recovered = Number(b.recovered_revenue || 0);
    const reserved = Number(b.reserved_revenue || 0);
    const invested = Number(b.invested_cost || 0);
    const balance = Number((recovered - invested).toFixed(2));
    const roiPercentage = invested > 0 ? ((recovered - invested) / invested) * 100 : 0;
    const rawProgress = invested > 0 ? Math.round((recovered / invested) * 100) : 0;
    const recoveryProgress = Math.min(100, rawProgress);
    const isPaidOff = invested > 0 && recovered >= invested;
    return {
      ...b,
      invested_cost: invested,
      recovered_revenue: recovered,
      reserved_revenue: reserved,
      balance,
      roiPercentage: Number(roiPercentage.toFixed(1)),
      rawProgress,
      recoveryProgress,
      isPaidOff
    };
  });

  const totalRevenue = Number(salesSummary.total_revenue || 0);
  const totalCollected = Number(salesSummary.total_collected || 0);
  const pendingReceivables = Number(salesSummary.pending_receivables || 0);
  const totalBalesInvested = Number(balesCostSummary.total_bales_invested || 0);

  return {
    summary: {
      totalRevenue: Number(totalRevenue.toFixed(2)),
      totalCollected: Number(totalCollected.toFixed(2)),
      pendingReceivables: Number(pendingReceivables.toFixed(2)),
      totalBalesInvested: Number(totalBalesInvested.toFixed(2)),
      realNetProfit: Number((totalCollected - totalBalesInvested).toFixed(2)),
      reservedSalesCount: Number(salesSummary.reserved_sales_count || 0),
      toShipSalesCount: Number(salesSummary.to_ship_sales_count || 0),
      deliveredSalesCount: Number(salesSummary.delivered_sales_count || 0),
      cancelledSalesCount: Number(salesSummary.cancelled_sales_count || 0),
      totalBalesCount: Number(balesCostSummary.total_bales_count || 0),
      activeBalesCount: Number(balesCostSummary.active_bales_count || 0)
    },
    salesTimeline: [],
    balePerformance,
    salesByCategory: [],
    costBreakdown: {
      purchase: Number(balesCostSummary.total_purchase || 0),
      shipping: Number(balesCostSummary.total_shipping || 0),
      customs: Number(balesCostSummary.total_customs || 0),
      conditioning: Number(balesCostSummary.total_conditioning || 0)
    },
    recentSales: []
  };
}

// ------------------------------------------------------------------------------
// OPERACIONES CRUD: FARDOS (Bales)
// ------------------------------------------------------------------------------
function getAllBales() {
  return db.prepare(`
    SELECT 
      b.*,
      ROUND(b.purchase_cost + b.shipping_cost + b.customs_cost + b.other_expenses, 2) as calculated_total_cost,
      (SELECT COUNT(*) FROM garments g WHERE g.bale_id = b.id) as garments_count,
      (SELECT COUNT(*) FROM garments g WHERE g.bale_id = b.id AND g.status = 'disponible') as garments_available,
      (SELECT COUNT(*) FROM garments g WHERE g.bale_id = b.id AND g.status = 'vendido') as garments_sold,
      (SELECT COALESCE(SUM(si.unit_price), 0) FROM garments g JOIN sale_items si ON g.id = si.garment_id JOIN sales s ON si.sale_id = s.id WHERE g.bale_id = b.id AND s.workflow_status IN ('para_despachar', 'entregada')) as total_recovered
    FROM bales b
    ORDER BY b.id DESC
  `).all();
}

function getBaleById(id) {
  const bale = db.prepare(`
    SELECT b.*, ROUND(b.purchase_cost + b.shipping_cost + b.customs_cost + b.other_expenses, 2) as calculated_total_cost
    FROM bales b WHERE b.id = ?
  `).get(id);
  if (!bale) return null;

  const garments = db.prepare('SELECT * FROM garments WHERE bale_id = ? ORDER BY id DESC').all(id);
  return { ...bale, garments };
}

function createBale(data) {
  const code = data.code || `FAR-${new Date().getFullYear()}-${String(Date.now()).slice(-4)}`;
  const stmt = db.prepare(`
    INSERT INTO bales (code, name, category, supplier, origin_country, purchase_cost, shipping_cost, customs_cost, other_expenses, weight_kg, estimated_pieces, actual_pieces, arrival_date, status, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const result = stmt.run(
    code,
    data.name,
    data.category || 'Varios',
    data.supplier || '',
    data.origin_country || 'Estados Unidos',
    Number(data.purchase_cost || 0),
    Number(data.shipping_cost || 0),
    Number(data.customs_cost || 0),
    Number(data.other_expenses || 0),
    Number(data.weight_kg || 0),
    parseInt(data.estimated_pieces || 0),
    parseInt(data.actual_pieces || 0),
    data.arrival_date || new Date().toISOString().slice(0, 10),
    data.status || 'abierto_activo',
    data.notes || ''
  );
  return getBaleById(result.lastInsertRowid);
}

function updateBale(id, data = {}) {
  const existing = getBaleById(id);
  if (!existing) return null;

  const stmt = db.prepare(`
    UPDATE bales 
    SET name = ?, category = ?, supplier = ?, origin_country = ?, purchase_cost = ?, shipping_cost = ?, customs_cost = ?, other_expenses = ?, weight_kg = ?, estimated_pieces = ?, actual_pieces = ?, arrival_date = ?, status = ?, notes = ?
    WHERE id = ?
  `);
  stmt.run(
    data.name !== undefined ? data.name : existing.name,
    data.category !== undefined ? data.category : existing.category,
    data.supplier !== undefined ? data.supplier : existing.supplier,
    data.origin_country !== undefined ? data.origin_country : existing.origin_country,
    data.purchase_cost !== undefined ? Number(data.purchase_cost || 0) : Number(existing.purchase_cost || 0),
    data.shipping_cost !== undefined ? Number(data.shipping_cost || 0) : Number(existing.shipping_cost || 0),
    data.customs_cost !== undefined ? Number(data.customs_cost || 0) : Number(existing.customs_cost || 0),
    data.other_expenses !== undefined ? Number(data.other_expenses || 0) : Number(existing.other_expenses || 0),
    data.weight_kg !== undefined ? Number(data.weight_kg || 0) : Number(existing.weight_kg || 0),
    data.estimated_pieces !== undefined ? parseInt(data.estimated_pieces || 0, 10) : parseInt(existing.estimated_pieces || 0, 10),
    data.actual_pieces !== undefined ? parseInt(data.actual_pieces || 0, 10) : parseInt(existing.actual_pieces || 0, 10),
    data.arrival_date !== undefined && data.arrival_date !== '' ? data.arrival_date : existing.arrival_date,
    data.status !== undefined ? data.status : existing.status,
    data.notes !== undefined ? data.notes : existing.notes,
    id
  );
  return getBaleById(id);
}

function deleteBale(id) {
  return db.prepare('DELETE FROM bales WHERE id = ?').run(id);
}

// ------------------------------------------------------------------------------
// OPERACIONES CRUD: PRENDAS / INVENTARIO (Garments)
// ------------------------------------------------------------------------------
function getAllGarments(filters = {}) {
  let sql = `
    SELECT 
      g.*,
      b.code as bale_code,
      b.name as bale_name
    FROM garments g
    LEFT JOIN bales b ON g.bale_id = b.id
    WHERE 1=1
  `;
  const params = [];

  if (filters.status) {
    sql += ` AND g.status = ?`;
    params.push(filters.status);
  }
  if (filters.bale_id) {
    sql += ` AND g.bale_id = ?`;
    params.push(filters.bale_id);
  }
  if (filters.category) {
    sql += ` AND g.category = ?`;
    params.push(filters.category);
  }
  if (filters.search) {
    sql += ` AND (g.name LIKE ? OR g.sku LIKE ? OR g.brand LIKE ? OR g.color LIKE ?)`;
    const s = `%${filters.search}%`;
    params.push(s, s, s, s);
  }

  sql += ` ORDER BY g.id DESC`;
  return db.prepare(sql).all(...params);
}

function getGarmentById(id) {
  return db.prepare(`
    SELECT g.*, b.code as bale_code, b.name as bale_name
    FROM garments g
    LEFT JOIN bales b ON g.bale_id = b.id
    WHERE g.id = ?
  `).get(id);
}

function createGarment(data) {
  // Generar SKU único si no viene provisto
  const sku = data.sku && data.sku.trim() !== '' 
    ? data.sku.trim().toUpperCase() 
    : `GLAM-${String(Date.now()).slice(-5)}`;
  
  const barcode = data.barcode || `779${String(Date.now()).slice(-9)}`;

  const stmt = db.prepare(`
    INSERT INTO garments (bale_id, sku, name, category, brand, size, color, condition, cost_price, sale_price, status, barcode, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const result = stmt.run(
    data.bale_id ? parseInt(data.bale_id) : null,
    sku,
    data.name,
    data.category || 'Otros',
    data.brand || 'Vintage',
    data.size || 'M',
    data.color || '',
    data.condition || 'Excelente',
    Number(data.cost_price || 0),
    Number(data.sale_price || 0),
    data.status || 'disponible',
    barcode,
    data.notes || ''
  );
  return getGarmentById(result.lastInsertRowid);
}

// Carga rápida masiva de prendas para un fardo (Desempacar fardo)
function unpackBaleGarments(baleId, count, baseCategory, defaultPrice) {
  const bale = db.prepare(`
    SELECT *, (purchase_cost + shipping_cost + customs_cost + other_expenses) as total_cost
    FROM bales WHERE id = ?
  `).get(baleId);

  if (!bale) throw new Error('Fardo no encontrado');

  const unitCost = count > 0 ? Number((bale.total_cost / count).toFixed(2)) : 0;
  const createdItems = [];

  const insertStmt = db.prepare(`
    INSERT INTO garments (bale_id, sku, name, category, brand, size, color, condition, cost_price, sale_price, status, barcode, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const timestamp = Date.now();
  for (let i = 1; i <= count; i++) {
    const sku = `${bale.code.replace('FAR-', 'F')}-${String(i).padStart(3, '0')}`;
    const name = `Prenda #${i} - ${baseCategory || bale.category}`;
    const barcode = `779${String(timestamp + i).slice(-9)}`;

    const res = insertStmt.run(
      bale.id,
      sku,
      name,
      baseCategory || bale.category,
      'Vintage Selección',
      'M',
      'Surtido',
      'Excelente',
      unitCost,
      defaultPrice || Number((unitCost * 3).toFixed(2)),
      'disponible',
      barcode,
      `Generada desde fardo ${bale.code}`
    );
    createdItems.push(res.lastInsertRowid);
  }

  // Actualizar actual_pieces en el fardo si estaba en 0
  db.prepare(`UPDATE bales SET actual_pieces = (SELECT COUNT(*) FROM garments WHERE bale_id = ?), status = 'abierto_activo' WHERE id = ?`).run(baleId, baleId);

  return { message: `Se generaron exitosamente ${createdItems.length} prendas vinculadas al fardo ${bale.code}`, count: createdItems.length };
}

function updateGarment(id, data = {}) {
  const existing = getGarmentById(id);
  if (!existing) return null;

  const nextBaleId = data.bale_id !== undefined
    ? (data.bale_id ? parseInt(data.bale_id, 10) : null)
    : existing.bale_id;
  const nextSku = data.sku !== undefined && String(data.sku).trim() !== ''
    ? String(data.sku).trim().toUpperCase()
    : existing.sku;

  const stmt = db.prepare(`
    UPDATE garments
    SET bale_id = ?, sku = ?, name = ?, category = ?, brand = ?, size = ?, color = ?, condition = ?, cost_price = ?, sale_price = ?, status = ?, barcode = ?, notes = ?
    WHERE id = ?
  `);
  stmt.run(
    nextBaleId,
    nextSku,
    data.name !== undefined ? data.name : existing.name,
    data.category !== undefined ? data.category : existing.category,
    data.brand !== undefined ? data.brand : existing.brand,
    data.size !== undefined ? data.size : existing.size,
    data.color !== undefined ? data.color : existing.color,
    data.condition !== undefined ? data.condition : existing.condition,
    data.cost_price !== undefined ? Number(data.cost_price || 0) : Number(existing.cost_price || 0),
    data.sale_price !== undefined ? Number(data.sale_price || 0) : Number(existing.sale_price || 0),
    data.status !== undefined ? data.status : existing.status,
    data.barcode !== undefined ? data.barcode : existing.barcode,
    data.notes !== undefined ? data.notes : existing.notes,
    id
  );
  return getGarmentById(id);
}

function deleteGarment(id) {
  return db.prepare('DELETE FROM garments WHERE id = ?').run(id);
}

// ------------------------------------------------------------------------------
// OPERACIONES CRUD: CLIENTES (Customers)
// ------------------------------------------------------------------------------
function getAllCustomers() {
  return db.prepare(`
    SELECT 
      c.*,
      COALESCE(SUM(CASE WHEN COALESCE(s.workflow_status, 'reservada') <> 'baja' THEN 1 ELSE 0 END), 0) as sales_count,
      COALESCE(SUM(CASE WHEN COALESCE(s.workflow_status, 'reservada') = 'reservada' AND s.id IS NOT NULL THEN 1 ELSE 0 END), 0) as pending_count,
      COALESCE(SUM(CASE WHEN s.workflow_status = 'para_despachar' THEN 1 ELSE 0 END), 0) as to_ship_count,
      COALESCE(SUM(CASE WHEN s.workflow_status = 'entregada' THEN 1 ELSE 0 END), 0) as delivered_count,
      COALESCE(SUM(CASE WHEN COALESCE(s.workflow_status, 'reservada') <> 'baja' THEN s.total_amount ELSE 0 END), 0) as total_spent,
      COALESCE(SUM(CASE WHEN COALESCE(s.workflow_status, 'reservada') = 'reservada' THEN MAX(0, s.total_amount - s.amount_paid) ELSE 0 END), 0) as pending_amount,
      COALESCE(SUM(CASE WHEN COALESCE(s.workflow_status, 'reservada') = 'reservada' THEN MAX(0, s.total_amount - s.amount_paid) ELSE 0 END), 0) as debt_amount
    FROM customers c
    LEFT JOIN sales s ON c.id = s.customer_id
    GROUP BY c.id
    ORDER BY c.name ASC
  `).all();
}

function createCustomer(data, actor = null) {
  const cleanName = String(data.name || '').trim();
  if (!cleanName) {
    const err = new Error('Ingresá el nombre de la clienta.');
    err.statusCode = 400;
    throw err;
  }
  const nowIso = new Date().toISOString();
  const stmt = db.prepare(`
    INSERT INTO customers (name, tiktok, phone, email, instagram, city, address, shipping_method, notes, updated_by_id, updated_by_name, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const result = stmt.run(
    cleanName,
    normalizeTikTok(data.tiktok),
    String(data.phone || '').trim(),
    String(data.email || '').trim(),
    String(data.instagram || '').trim(),
    String(data.city || '').trim(),
    String(data.address || '').trim(),
    String(data.shipping_method || '').trim(),
    String(data.notes || '').trim(),
    actor ? actor.id : null,
    actor ? actor.display_name : null,
    nowIso
  );
  return db.prepare('SELECT * FROM customers WHERE id = ?').get(result.lastInsertRowid);
}

function updateCustomer(id, data = {}, actor = null) {
  const existing = getCustomerById(id);
  if (!existing) return null;
  const nextName = data.name !== undefined ? String(data.name || '').trim() : existing.name;
  if (!nextName) {
    const err = new Error('El nombre de la clienta no puede estar vacío.');
    err.statusCode = 400;
    throw err;
  }
  const nowIso = new Date().toISOString();

  db.prepare(`
    UPDATE customers
    SET name = ?, tiktok = ?, phone = ?, email = ?, instagram = ?, city = ?, address = ?, shipping_method = ?, notes = ?,
        updated_by_id = ?, updated_by_name = ?, updated_at = ?
    WHERE id = ?
  `).run(
    nextName,
    data.tiktok !== undefined ? normalizeTikTok(data.tiktok) : normalizeTikTok(existing.tiktok),
    data.phone !== undefined ? String(data.phone || '').trim() : (existing.phone || ''),
    data.email !== undefined ? String(data.email || '').trim() : (existing.email || ''),
    data.instagram !== undefined ? String(data.instagram || '').trim() : (existing.instagram || ''),
    data.city !== undefined ? String(data.city || '').trim() : (existing.city || ''),
    data.address !== undefined ? String(data.address || '').trim() : (existing.address || ''),
    data.shipping_method !== undefined ? String(data.shipping_method || '').trim() : (existing.shipping_method || ''),
    data.notes !== undefined ? String(data.notes || '').trim() : (existing.notes || ''),
    actor ? actor.id : existing.updated_by_id,
    actor ? actor.display_name : existing.updated_by_name,
    nowIso,
    id
  );
  return db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
}

function getCustomerById(id) {
  return db.prepare('SELECT * FROM customers WHERE id = ?').get(id) || null;
}

function countCustomerSales(id) {
  const row = db.prepare('SELECT COUNT(*) AS count FROM sales WHERE customer_id = ?').get(id);
  return Number(row ? row.count : 0);
}

function deleteCustomer(id) {
  return db.prepare('DELETE FROM customers WHERE id = ?').run(id);
}

function mergeCustomers(sourceId, targetId, actor = null) {
  const srcId = parseInt(sourceId, 10);
  const tgtId = parseInt(targetId, 10);
  if (!Number.isInteger(srcId) || srcId <= 0 || !Number.isInteger(tgtId) || tgtId <= 0 || srcId === tgtId) {
    const err = new Error('Elegí dos clientas distintas para unificar.');
    err.statusCode = 400;
    throw err;
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    const source = db.prepare('SELECT * FROM customers WHERE id = ?').get(srcId);
    const target = db.prepare('SELECT * FROM customers WHERE id = ?').get(tgtId);
    if (!source || !target) {
      const err = new Error('No se encontró una de las clientas seleccionadas.');
      err.statusCode = 404;
      throw err;
    }

    const salesCountRow = db.prepare('SELECT COUNT(*) AS count FROM sales WHERE customer_id = ?').get(srcId);
    const movedSalesCount = Number(salesCountRow ? salesCountRow.count : 0);
    db.prepare('UPDATE sales SET customer_id = ? WHERE customer_id = ?').run(tgtId, srcId);

    const pick = (a, b) => (String(a || '').trim() ? String(a).trim() : String(b || '').trim());
    const tNotes = String(target.notes || '').trim();
    const sNotes = String(source.notes || '').trim();
    const mergedNotes = tNotes && sNotes && tNotes.toLowerCase() !== sNotes.toLowerCase()
      ? `${tNotes} | ${sNotes}`
      : pick(tNotes, sNotes);

    const nowIso = new Date().toISOString();
    db.prepare(`
      UPDATE customers
      SET tiktok = ?, phone = ?, email = ?, instagram = ?, city = ?, address = ?, shipping_method = ?, notes = ?,
          updated_by_id = ?, updated_by_name = ?, updated_at = ?
      WHERE id = ?
    `).run(
      normalizeTikTok(pick(target.tiktok, source.tiktok)),
      pick(target.phone, source.phone),
      pick(target.email, source.email),
      pick(target.instagram, source.instagram),
      pick(target.city, source.city),
      pick(target.address, source.address),
      pick(target.shipping_method, source.shipping_method),
      mergedNotes,
      actor ? actor.id : target.updated_by_id,
      actor ? actor.display_name : target.updated_by_name,
      nowIso,
      tgtId
    );

    db.prepare('DELETE FROM customers WHERE id = ?').run(srcId);
    const updatedTarget = db.prepare('SELECT * FROM customers WHERE id = ?').get(tgtId);

    db.exec('COMMIT');
    return { target: updatedTarget, movedSalesCount, mergedSourceName: source.name };
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch (_) {}
    throw err;
  }
}

// ------------------------------------------------------------------------------
// OPERACIONES: VENTAS (TIKTOK LIVE) Y REGISTRO DE RESPONSABLES
// ------------------------------------------------------------------------------
function resolveOrCreateCustomerSqlite(buyerName, actor = null) {
  const cleanBuyer = String(buyerName || '').trim();
  if (!cleanBuyer) return null;

  const bare = cleanBuyer.replace(/^@+/, '').trim().toLowerCase();
  const withAt = bare ? `@${bare}` : cleanBuyer.toLowerCase();

  const existingCust = db.prepare(`
    SELECT id, tiktok FROM customers
    WHERE LOWER(name) = LOWER(?)
       OR LOWER(name) = ?
       OR LOWER(name) = ?
       OR (tiktok IS NOT NULL AND tiktok <> '' AND (LOWER(tiktok) = LOWER(?) OR LOWER(tiktok) = ? OR LOWER(tiktok) = ?))
       OR (instagram IS NOT NULL AND instagram <> '' AND (LOWER(instagram) = LOWER(?) OR LOWER(instagram) = ? OR LOWER(instagram) = ?))
    LIMIT 1
  `).get(cleanBuyer, bare, withAt, cleanBuyer, bare, withAt, cleanBuyer, bare, withAt);

  if (existingCust) {
    if (cleanBuyer.startsWith('@') && !String(existingCust.tiktok || '').trim()) {
      db.prepare(`
        UPDATE customers
        SET tiktok = ?, updated_by_id = COALESCE(?, updated_by_id), updated_by_name = COALESCE(?, updated_by_name), updated_at = ?
        WHERE id = ?
      `).run(
        normalizeTikTok(cleanBuyer),
        actor ? actor.id : null,
        actor ? actor.display_name : null,
        new Date().toISOString(),
        existingCust.id
      );
    }
    return existingCust.id;
  }

  const isHandle = cleanBuyer.startsWith('@');
  const newCustRes = db.prepare(`
    INSERT INTO customers (name, tiktok, phone, email, instagram, city, address, shipping_method, notes, updated_by_id, updated_by_name, updated_at)
    VALUES (?, ?, '', '', '', '', '', '', '', ?, ?, ?)
  `).run(
    cleanBuyer,
    isHandle ? normalizeTikTok(cleanBuyer) : '',
    actor ? actor.id : null,
    actor ? actor.display_name : null,
    new Date().toISOString()
  );
  return Number(newCustRes.lastInsertRowid);
}

function getAllSales() {
  return db.prepare(`
    SELECT 
      s.*,
      c.name as customer_name,
      c.tiktok as customer_tiktok,
      c.phone as customer_phone,
      c.instagram as customer_instagram,
      c.city as customer_city,
      c.address as customer_address,
      c.shipping_method as customer_shipping_method,
      (SELECT COUNT(*) FROM sale_items si WHERE si.sale_id = s.id) as items_count,
      (SELECT COALESCE(SUM(si.profit), 0) FROM sale_items si WHERE si.sale_id = s.id) as total_profit,
      (SELECT GROUP_CONCAT(g.name, ', ') FROM sale_items si JOIN garments g ON si.garment_id = g.id WHERE si.sale_id = s.id) as items_summary,
      (SELECT g.bale_id FROM sale_items si JOIN garments g ON si.garment_id = g.id WHERE si.sale_id = s.id ORDER BY si.id ASC LIMIT 1) as bale_id,
      (SELECT b.name FROM sale_items si JOIN garments g ON si.garment_id = g.id LEFT JOIN bales b ON g.bale_id = b.id WHERE si.sale_id = s.id ORDER BY si.id ASC LIMIT 1) as bale_name
    FROM sales s
    LEFT JOIN customers c ON s.customer_id = c.id
    ORDER BY s.id DESC
  `).all();
}

function getSaleById(id) {
  const sale = db.prepare(`
    SELECT 
      s.*,
      c.name as customer_name,
      c.tiktok as customer_tiktok,
      c.phone as customer_phone,
      c.email as customer_email,
      c.instagram as customer_instagram,
      c.address as customer_address,
      c.city as customer_city,
      c.shipping_method as customer_shipping_method,
      (SELECT g.bale_id FROM sale_items si JOIN garments g ON si.garment_id = g.id WHERE si.sale_id = s.id ORDER BY si.id ASC LIMIT 1) as bale_id,
      (SELECT b.name FROM sale_items si JOIN garments g ON si.garment_id = g.id LEFT JOIN bales b ON g.bale_id = b.id WHERE si.sale_id = s.id ORDER BY si.id ASC LIMIT 1) as bale_name
    FROM sales s
    LEFT JOIN customers c ON s.customer_id = c.id
    WHERE s.id = ?
  `).get(id);

  if (!sale) return null;

  const items = db.prepare(`
    SELECT 
      si.*,
      g.sku,
      g.name as garment_name,
      g.category as garment_category,
      g.brand,
      g.size,
      g.color,
      g.bale_id,
      g.barcode
    FROM sale_items si
    JOIN garments g ON si.garment_id = g.id
    WHERE si.sale_id = ?
    ORDER BY si.id ASC
  `).all(id);

  return { ...sale, items };
}

// Registrar una nueva venta (soporta TikTok Live en 1 paso y modo legacy por items)
function createSale(data, actor = null) {
  const isLiveSale = data.item_code !== undefined && (!Array.isArray(data.items) || data.items.length === 0);

  if (isLiveSale) {
    const cleanCode = String(data.item_code || '').trim().toUpperCase();
    const price = Number(data.price);
    const cleanBuyer = String(data.buyer_name || '').trim();
    const cleanDesc = String(data.description || '').trim();
    const baleId = data.bale_id ? parseInt(data.bale_id, 10) : null;
    const paidNow = Boolean(data.paid_now || data.payment_status === 'pagado' || data.workflow_status === 'para_despachar');

    if (!cleanCode) {
      const err = new Error('Ingresá el código que dijiste en el vivo.');
      err.statusCode = 400;
      throw err;
    }
    if (!Number.isFinite(price) || price < 0) {
      const err = new Error('Ingresá un precio válido.');
      err.statusCode = 400;
      throw err;
    }
    if (!cleanBuyer && !data.customer_id) {
      const err = new Error('Escribí el usuario o nombre de la clienta.');
      err.statusCode = 400;
      throw err;
    }

    const safeCode = cleanCode.replace(/[^A-Z0-9_-]/g, '').slice(0, 20) || 'LIVE';
    const shortTs = String(Date.now()).slice(-6);
    const rand = Math.floor(Math.random() * 900 + 100);
    const internalSku = `${safeCode}-${shortTs}-${rand}`;
    const invoiceCode = data.invoice_code || `LV-${new Date().getFullYear()}-${shortTs}-${rand}`;
    const nowIso = new Date().toISOString();
    const garmentName = cleanDesc || `Prenda ${cleanCode}`;
    const workflowStatus = paidNow ? 'para_despachar' : 'reservada';
    const paymentStatus = paidNow ? 'pagado' : 'pendiente';
    const garmentStatus = paidNow ? 'vendido' : 'reservado';

    db.exec('BEGIN IMMEDIATE');
    try {
      let resolvedCustomerId = data.customer_id ? parseInt(data.customer_id, 10) : null;
      if (!resolvedCustomerId) {
        resolvedCustomerId = resolveOrCreateCustomerSqlite(cleanBuyer, actor);
      }

      const gRes = db.prepare(`
        INSERT INTO garments (bale_id, sku, name, category, brand, size, color, condition, cost_price, sale_price, status, barcode, notes)
        VALUES (?, ?, ?, 'TikTok Live', 'Live', 'Único', '', 'Excelente', 0, ?, ?, ?, ?)
      `).run(
        Number.isInteger(baleId) && baleId > 0 ? baleId : null,
        internalSku,
        garmentName,
        price,
        garmentStatus,
        cleanCode,
        cleanDesc
      );
      const garmentId = Number(gRes.lastInsertRowid);

      const sRes = db.prepare(`
        INSERT INTO sales (
          invoice_code, item_code, customer_id, sale_date, subtotal, discount, total_amount,
          workflow_status, payment_status, amount_paid, payment_method, delivery_status, notes,
          created_by_id, created_by_name,
          paid_by_id, paid_by_name, paid_at, created_at
        )
        VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, 'Pendiente', ?, ?, ?, ?, ?, ?, ?)
      `).run(
        invoiceCode,
        cleanCode,
        resolvedCustomerId,
        nowIso,
        price,
        price,
        workflowStatus,
        paymentStatus,
        paidNow ? price : 0,
        paidNow ? (data.payment_method || 'Transferencia') : 'Pendiente',
        cleanDesc,
        actor ? actor.id : null,
        actor ? actor.display_name : null,
        paidNow && actor ? actor.id : null,
        paidNow && actor ? actor.display_name : null,
        paidNow ? nowIso : null,
        nowIso
      );
      const saleId = Number(sRes.lastInsertRowid);

      db.prepare(`
        INSERT INTO sale_items (sale_id, garment_id, unit_price, unit_cost)
        VALUES (?, ?, ?, 0)
      `).run(saleId, garmentId, price);

      db.exec('COMMIT');
      return getSaleById(saleId);
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch (_) {}
      throw err;
    }
  }

  if (!Array.isArray(data.items) || data.items.length === 0) {
    const err = new Error('La venta debe incluir al menos una prenda o ítem rápido');
    err.statusCode = 400;
    throw err;
  }

  const existingIds = [];
  const finalPriceById = new Map();
  const quickItems = [];

  for (const rawItem of data.items) {
    if (rawItem && typeof rawItem === 'object' && rawItem.quick) {
      const name = String(rawItem.name || '').trim();
      const price = Number(rawItem.price);
      const quantity = parseInt(rawItem.quantity || 1, 10);
      if (!name || !Number.isFinite(price) || price < 0 || Number.isNaN(quantity) || quantity < 1) {
        const err = new Error('Revisá el nombre, precio y cantidad del ítem rápido');
        err.statusCode = 400;
        throw err;
      }
      quickItems.push({
        name,
        price,
        quantity,
        category: String(rawItem.category || 'Venta rápida').trim() || 'Venta rápida',
        bale_id: rawItem.bale_id ? parseInt(rawItem.bale_id, 10) : null,
        cost_price: Number(rawItem.cost_price || 0)
      });
    } else {
      const id = typeof rawItem === 'object' && rawItem !== null ? parseInt(rawItem.id, 10) : parseInt(rawItem, 10);
      if (Number.isInteger(id) && id > 0 && !existingIds.includes(id)) {
        existingIds.push(id);
        if (rawItem && typeof rawItem === 'object' && rawItem.final_price !== undefined && rawItem.final_price !== null && rawItem.final_price !== '') {
          const fp = Number(rawItem.final_price);
          if (Number.isFinite(fp) && fp >= 0) {
            finalPriceById.set(id, fp);
          }
        }
      }
    }
  }

  if (existingIds.length === 0 && quickItems.length === 0) {
    const err = new Error('La venta debe incluir al menos una prenda o ítem rápido');
    err.statusCode = 400;
    throw err;
  }

  const shortTs = String(Date.now()).slice(-6);
  const rand = Math.floor(Math.random() * 900 + 100);
  const invoiceCode = data.invoice_code || `VTA-${new Date().getFullYear()}-${shortTs}-${rand}`;
  const saleDate = data.sale_date || new Date().toISOString();

  db.exec('BEGIN IMMEDIATE');
  try {
    let garments = [];
    if (existingIds.length > 0) {
      const placeholders = existingIds.map(() => '?').join(',');
      garments = db.prepare(`SELECT * FROM garments WHERE id IN (${placeholders})`).all(...existingIds);

      if (garments.length !== existingIds.length) {
        const err = new Error('Una o más prendas seleccionadas no existen');
        err.statusCode = 400;
        throw err;
      }

      const alreadySold = garments.find(g => g.status === 'vendido');
      if (alreadySold) {
        const err = new Error(`La prenda "${alreadySold.name}" ya fue vendida`);
        err.statusCode = 400;
        throw err;
      }
    }

    const soldItems = [];
    let subtotal = 0;

    for (const g of garments) {
      const hasFinalPrice = finalPriceById.has(g.id);
      const salePrice = hasFinalPrice ? finalPriceById.get(g.id) : Number(g.sale_price);
      const costPrice = Number(g.cost_price);
      subtotal += salePrice;
      soldItems.push({ id: g.id, sale_price: salePrice, cost_price: costPrice, isQuick: false, updatePrice: hasFinalPrice });
    }

    const insertQuickStmt = db.prepare(`
      INSERT INTO garments (bale_id, sku, name, category, brand, size, color, condition, cost_price, sale_price, status, barcode, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'vendido', ?, ?)
    `);

    for (let idx = 0; idx < quickItems.length; idx++) {
      const q = quickItems[idx];
      const sku = `RAP-${shortTs}-${idx + 1}-${Math.floor(Math.random() * 90 + 10)}`;
      const itemName = q.quantity > 1 ? `${q.name} (x${q.quantity})` : q.name;
      const itemSalePrice = Number((q.price * q.quantity).toFixed(2));
      const itemCostPrice = Number((q.cost_price * q.quantity).toFixed(2));
      const baleId = Number.isInteger(q.bale_id) && q.bale_id > 0 ? q.bale_id : null;

      const quickResult = insertQuickStmt.run(
        baleId,
        sku,
        itemName,
        q.category,
        'Venta rápida',
        'Único',
        '',
        'Excelente',
        itemCostPrice,
        itemSalePrice,
        '',
        'Venta rápida'
      );

      subtotal += itemSalePrice;
      soldItems.push({
        id: Number(quickResult.lastInsertRowid),
        sale_price: itemSalePrice,
        cost_price: itemCostPrice,
        isQuick: true
      });
    }

    let resolvedCustomerId = data.customer_id ? parseInt(data.customer_id, 10) : null;
    if (!resolvedCustomerId && data.buyer_name) {
      resolvedCustomerId = resolveOrCreateCustomerSqlite(data.buyer_name, actor);
    }

    const discount = Number(data.discount || 0);
    const totalAmount = Math.max(0, subtotal - discount);
    const paymentStatus = data.payment_status || 'pagado';
    const isPaid = paymentStatus === 'pagado';
    const amountPaid = isPaid ? totalAmount : Number(data.amount_paid || 0);
    const workflowStatus = data.workflow_status || (isPaid ? 'para_despachar' : 'reservada');
    const itemCode = garments[0] ? (garments[0].barcode || garments[0].sku) : null;
    const nowIso = new Date().toISOString();

    const insertSaleStmt = db.prepare(`
      INSERT INTO sales (
        invoice_code, item_code, customer_id, sale_date, subtotal, discount, total_amount,
        workflow_status, payment_status, amount_paid, payment_method, delivery_status, notes,
        created_by_id, created_by_name,
        paid_by_id, paid_by_name, paid_at, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const saleResult = insertSaleStmt.run(
      invoiceCode,
      itemCode,
      resolvedCustomerId,
      saleDate,
      subtotal,
      discount,
      totalAmount,
      workflowStatus,
      paymentStatus,
      amountPaid,
      data.payment_method || 'Efectivo',
      data.delivery_status || 'Pendiente',
      data.notes || '',
      actor ? actor.id : null,
      actor ? actor.display_name : null,
      isPaid && actor ? actor.id : null,
      isPaid && actor ? actor.display_name : null,
      isPaid ? nowIso : null,
      nowIso
    );

    const saleId = Number(saleResult.lastInsertRowid);

    const insertItemStmt = db.prepare(`
      INSERT INTO sale_items (sale_id, garment_id, unit_price, unit_cost)
      VALUES (?, ?, ?, ?)
    `);

    const updateGarmentStmt = db.prepare(`UPDATE garments SET status = 'vendido' WHERE id = ?`);
    const updateGarmentPriceStmt = db.prepare(`UPDATE garments SET status = 'vendido', sale_price = ? WHERE id = ?`);

    for (const item of soldItems) {
      insertItemStmt.run(saleId, item.id, item.sale_price, item.cost_price);
      if (!item.isQuick) {
        if (item.updatePrice) {
          updateGarmentPriceStmt.run(item.sale_price, item.id);
        } else {
          updateGarmentStmt.run(item.id);
        }
      }
    }

    db.exec('COMMIT');
    return getSaleById(saleId);
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch (_) {}
    throw err;
  }
}

function updateSaleDetails(saleId, data = {}, actor = null) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const existing = db.prepare('SELECT * FROM sales WHERE id = ?').get(saleId);
    if (!existing) {
      try { db.exec('ROLLBACK'); } catch (_) {}
      return null;
    }

    const nextCode = data.item_code !== undefined && String(data.item_code).trim() !== ''
      ? String(data.item_code).trim().toUpperCase()
      : existing.item_code;

    const nextPrice = data.price !== undefined && data.price !== ''
      ? Number(data.price)
      : Number(existing.total_amount);

    if (!Number.isFinite(nextPrice) || nextPrice < 0) {
      const err = new Error('Ingresá un precio válido.');
      err.statusCode = 400;
      throw err;
    }

    const nextDesc = data.description !== undefined
      ? String(data.description || '').trim()
      : (existing.notes || '');

    let nextCustomerId = existing.customer_id;
    if (data.buyer_name !== undefined && String(data.buyer_name || '').trim() !== '') {
      nextCustomerId = resolveOrCreateCustomerSqlite(data.buyer_name, actor);
    }

    const isPaid = existing.workflow_status === 'para_despachar' || existing.workflow_status === 'entregada';
    const nextAmountPaid = isPaid ? nextPrice : Number(existing.amount_paid || 0);

    db.prepare(`
      UPDATE sales
      SET item_code = ?, customer_id = ?, subtotal = ?, discount = 0, total_amount = ?, amount_paid = ?, notes = ?
      WHERE id = ?
    `).run(nextCode, nextCustomerId, nextPrice, nextPrice, nextAmountPaid, nextDesc, saleId);

    const firstItem = db.prepare('SELECT * FROM sale_items WHERE sale_id = ? ORDER BY id ASC LIMIT 1').get(saleId);
    if (firstItem) {
      db.prepare('UPDATE sale_items SET unit_price = ? WHERE id = ?').run(nextPrice, firstItem.id);
      const nextName = nextDesc || `Prenda ${nextCode || ''}`.trim();
      if (data.bale_id !== undefined) {
        const baleVal = data.bale_id ? parseInt(data.bale_id, 10) : null;
        db.prepare(`UPDATE garments SET name = ?, barcode = ?, sale_price = ?, bale_id = ? WHERE id = ?`).run(
          nextName,
          nextCode || '',
          nextPrice,
          Number.isInteger(baleVal) && baleVal > 0 ? baleVal : null,
          firstItem.garment_id
        );
      } else {
        db.prepare(`UPDATE garments SET name = ?, barcode = ?, sale_price = ? WHERE id = ?`).run(
          nextName,
          nextCode || '',
          nextPrice,
          firstItem.garment_id
        );
      }
    }

    db.exec('COMMIT');
    return getSaleById(saleId);
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch (_) {}
    throw err;
  }
}

function updateSaleWorkflowStatus(saleId, nextStatus, actor = null) {
  const allowed = ['reservada', 'para_despachar', 'entregada', 'baja'];
  if (!allowed.includes(nextStatus)) {
    const err = new Error('Estado inválido.');
    err.statusCode = 400;
    throw err;
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    const existing = db.prepare('SELECT * FROM sales WHERE id = ?').get(saleId);
    if (!existing) {
      try { db.exec('ROLLBACK'); } catch (_) {}
      return null;
    }

    const nowIso = new Date().toISOString();
    const actorId = actor ? actor.id : null;
    const actorName = actor ? actor.display_name : null;

    if (nextStatus === 'para_despachar') {
      db.prepare(`
        UPDATE sales
        SET workflow_status = 'para_despachar',
            payment_status = 'pagado',
            amount_paid = total_amount,
            delivery_status = 'Pendiente',
            paid_by_id = COALESCE(paid_by_id, ?),
            paid_by_name = COALESCE(paid_by_name, ?),
            paid_at = COALESCE(paid_at, ?),
            shipped_by_id = NULL,
            shipped_by_name = NULL,
            shipped_at = NULL,
            cancelled_by_id = NULL,
            cancelled_by_name = NULL,
            cancelled_at = NULL
        WHERE id = ?
      `).run(actorId, actorName, nowIso, saleId);
      db.prepare(`
        UPDATE garments SET status = 'vendido'
        WHERE id IN (SELECT garment_id FROM sale_items WHERE sale_id = ?)
      `).run(saleId);
    } else if (nextStatus === 'entregada') {
      db.prepare(`
        UPDATE sales
        SET workflow_status = 'entregada',
            payment_status = 'pagado',
            amount_paid = total_amount,
            delivery_status = 'Enviado',
            paid_by_id = COALESCE(paid_by_id, ?),
            paid_by_name = COALESCE(paid_by_name, ?),
            paid_at = COALESCE(paid_at, ?),
            shipped_by_id = ?,
            shipped_by_name = ?,
            shipped_at = ?,
            cancelled_by_id = NULL,
            cancelled_by_name = NULL,
            cancelled_at = NULL
        WHERE id = ?
      `).run(actorId, actorName, nowIso, actorId, actorName, nowIso, saleId);
      db.prepare(`
        UPDATE garments SET status = 'vendido'
        WHERE id IN (SELECT garment_id FROM sale_items WHERE sale_id = ?)
      `).run(saleId);
    } else if (nextStatus === 'baja') {
      db.prepare(`
        UPDATE sales
        SET workflow_status = 'baja',
            payment_status = 'baja',
            amount_paid = 0,
            delivery_status = 'Pendiente',
            paid_by_id = NULL,
            paid_by_name = NULL,
            paid_at = NULL,
            shipped_by_id = NULL,
            shipped_by_name = NULL,
            shipped_at = NULL,
            cancelled_by_id = ?,
            cancelled_by_name = ?,
            cancelled_at = ?
        WHERE id = ?
      `).run(actorId, actorName, nowIso, saleId);
      db.prepare(`
        UPDATE garments SET status = 'descarte_merma'
        WHERE id IN (SELECT garment_id FROM sale_items WHERE sale_id = ?)
      `).run(saleId);
    } else if (nextStatus === 'reservada') {
      db.prepare(`
        UPDATE sales
        SET workflow_status = 'reservada',
            payment_status = 'pendiente',
            amount_paid = 0,
            delivery_status = 'Pendiente',
            paid_by_id = NULL,
            paid_by_name = NULL,
            paid_at = NULL,
            shipped_by_id = NULL,
            shipped_by_name = NULL,
            shipped_at = NULL,
            cancelled_by_id = NULL,
            cancelled_by_name = NULL,
            cancelled_at = NULL
        WHERE id = ?
      `).run(saleId);
      db.prepare(`
        UPDATE garments SET status = 'reservado'
        WHERE id IN (SELECT garment_id FROM sale_items WHERE sale_id = ?)
      `).run(saleId);
    }

    db.exec('COMMIT');
    return getSaleById(saleId);
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch (_) {}
    throw err;
  }
}

function paySalesBatch(saleIds, actor = null) {
  const cleanIds = Array.isArray(saleIds)
    ? [...new Set(saleIds.map(v => parseInt(v, 10)).filter(n => Number.isInteger(n) && n > 0))]
    : [];
  if (cleanIds.length === 0) {
    const err = new Error('No se indicaron prendas para cobrar.');
    err.statusCode = 400;
    throw err;
  }

  const nowIso = new Date().toISOString();
  const actorId = actor ? actor.id : null;
  const actorName = actor ? actor.display_name : null;
  const placeholders = cleanIds.map(() => '?').join(',');

  db.exec('BEGIN IMMEDIATE');
  try {
    const targets = db.prepare(
      `SELECT id, item_code, customer_id, total_amount FROM sales WHERE id IN (${placeholders}) AND COALESCE(workflow_status, 'reservada') = 'reservada'`
    ).all(...cleanIds);

    if (targets.length > 0) {
      const targetIds = targets.map(t => t.id);
      const tPlaceholders = targetIds.map(() => '?').join(',');
      db.prepare(`
        UPDATE sales
        SET workflow_status = 'para_despachar',
            payment_status = 'pagado',
            amount_paid = total_amount,
            paid_by_id = ?,
            paid_by_name = ?,
            paid_at = ?
        WHERE id IN (${tPlaceholders})
      `).run(actorId, actorName, nowIso, ...targetIds);

      db.prepare(`
        UPDATE garments SET status = 'vendido'
        WHERE id IN (SELECT garment_id FROM sale_items WHERE sale_id IN (${tPlaceholders}))
      `).run(...targetIds);
    }

    db.exec('COMMIT');
    return targets;
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch (_) {}
    throw err;
  }
}

function shipSalesBatch(saleIds, actor = null) {
  const cleanIds = Array.isArray(saleIds)
    ? [...new Set(saleIds.map(v => parseInt(v, 10)).filter(n => Number.isInteger(n) && n > 0))]
    : [];
  if (cleanIds.length === 0) {
    const err = new Error('No se indicaron prendas para despachar.');
    err.statusCode = 400;
    throw err;
  }

  const nowIso = new Date().toISOString();
  const actorId = actor ? actor.id : null;
  const actorName = actor ? actor.display_name : null;
  const placeholders = cleanIds.map(() => '?').join(',');

  db.exec('BEGIN IMMEDIATE');
  try {
    const targets = db.prepare(
      `SELECT id, item_code, customer_id, total_amount FROM sales WHERE id IN (${placeholders}) AND workflow_status = 'para_despachar'`
    ).all(...cleanIds);

    if (targets.length > 0) {
      const targetIds = targets.map(t => t.id);
      const tPlaceholders = targetIds.map(() => '?').join(',');
      db.prepare(`
        UPDATE sales
        SET workflow_status = 'entregada',
            payment_status = 'pagado',
            amount_paid = total_amount,
            delivery_status = 'Enviado',
            shipped_by_id = ?,
            shipped_by_name = ?,
            shipped_at = ?
        WHERE id IN (${tPlaceholders})
      `).run(actorId, actorName, nowIso, ...targetIds);

      db.prepare(`
        UPDATE garments SET status = 'vendido'
        WHERE id IN (SELECT garment_id FROM sale_items WHERE sale_id IN (${tPlaceholders}))
      `).run(...targetIds);
    }

    db.exec('COMMIT');
    return targets;
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch (_) {}
    throw err;
  }
}

// Actualizar estado de pago de una venta existente
function updateSalePayment(saleId, paymentStatus, amountPaid, actor = null) {
  if (paymentStatus === 'pagado') {
    return updateSaleWorkflowStatus(saleId, 'para_despachar', actor);
  }
  if (paymentStatus === 'baja') {
    return updateSaleWorkflowStatus(saleId, 'baja', actor);
  }
  db.prepare(`
    UPDATE sales 
    SET payment_status = ?, amount_paid = ?, workflow_status = 'reservada'
    WHERE id = ?
  `).run(paymentStatus, Number(amountPaid || 0), saleId);
  return getSaleById(saleId);
}

// ------------------------------------------------------------------------------
// OPERACIONES: GASTOS GENERALES (Expenses)
// ------------------------------------------------------------------------------
function getAllExpenses() {
  return db.prepare('SELECT * FROM expenses ORDER BY expense_date DESC, id DESC').all();
}

function createExpense(data) {
  const stmt = db.prepare(`
    INSERT INTO expenses (category, description, amount, expense_date, notes)
    VALUES (?, ?, ?, ?, ?)
  `);
  const res = stmt.run(
    data.category || 'Varios',
    data.description,
    Number(data.amount || 0),
    data.expense_date || new Date().toISOString().slice(0, 10),
    data.notes || ''
  );
  return db.prepare('SELECT * FROM expenses WHERE id = ?').get(res.lastInsertRowid);
}

function getExpenseById(id) {
  return db.prepare('SELECT * FROM expenses WHERE id = ?').get(id) || null;
}

function deleteExpense(id) {
  return db.prepare('DELETE FROM expenses WHERE id = ?').run(id);
}

// ------------------------------------------------------------------------------
// USUARIOS Y ROLES - SQLITE
// ------------------------------------------------------------------------------
function countUsers() {
  return db.prepare('SELECT COUNT(*) AS count FROM users').get().count;
}

function countActiveAdmins() {
  return db.prepare(`SELECT COUNT(*) AS count FROM users WHERE role = 'admin' AND active = 1`).get().count;
}

function getUserByUsername(username) {
  const normalized = String(username || '').trim().toLowerCase();
  if (!normalized) return null;
  const row = db.prepare('SELECT * FROM users WHERE LOWER(username) = ? LIMIT 1').get(normalized);
  return normalizeUserRow(row);
}

function getUserById(id) {
  const row = db.prepare(`
    SELECT id, username, display_name, role, active, created_at, last_login_at
    FROM users
    WHERE id = ?
  `).get(id);
  return normalizeUserRow(row);
}

function getAllUsers() {
  const rows = db.prepare(`
    SELECT
      u.id,
      u.username,
      u.display_name,
      u.role,
      u.active,
      u.created_at,
      u.last_login_at,
      COUNT(a.id) AS actions_count
    FROM users u
    LEFT JOIN activity_logs a ON a.user_id = u.id
    GROUP BY u.id
    ORDER BY u.id ASC
  `).all();
  return rows.map(normalizeUserRow);
}

function createUser({ username, display_name, password, role = 'vendedora', active = true }) {
  const normalizedUsername = String(username || '').trim().toLowerCase();
  const cleanDisplayName = String(display_name || '').trim();
  const rawPassword = String(password || '');
  if (rawPassword.length < 4) {
    const err = new Error('La contraseña debe tener al menos 4 caracteres');
    err.statusCode = 400;
    throw err;
  }
  const cleanRole = role === 'admin' ? 'admin' : 'vendedora';
  const isActive = active !== false ? 1 : 0;
  const passwordHash = auth.hashPassword(rawPassword);

  try {
    const res = db.prepare(`
      INSERT INTO users (username, display_name, password_hash, role, active, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(normalizedUsername, cleanDisplayName, passwordHash, cleanRole, isActive, new Date().toISOString());
    return getUserById(Number(res.lastInsertRowid));
  } catch (err) {
    if (err && String(err.message || '').includes('UNIQUE constraint failed: users.username')) {
      const dupErr = new Error('Ya existe un usuario con ese nombre');
      dupErr.statusCode = 409;
      throw dupErr;
    }
    throw err;
  }
}

function createInitialAdmin({ username, display_name, password }) {
  const normalizedUsername = String(username || '').trim().toLowerCase();
  const cleanDisplayName = String(display_name || '').trim();
  const rawPassword = String(password || '');
  if (rawPassword.length < 4) {
    const err = new Error('La contraseña debe tener al menos 4 caracteres');
    err.statusCode = 400;
    throw err;
  }
  const passwordHash = auth.hashPassword(rawPassword);

  db.exec('BEGIN IMMEDIATE');
  try {
    const countRow = db.prepare('SELECT COUNT(*) AS count FROM users').get();
    if (countRow.count > 0) {
      const err = new Error('El sistema ya fue configurado. Iniciá sesión con tu usuario.');
      err.statusCode = 403;
      throw err;
    }
    const res = db.prepare(`
      INSERT INTO users (username, display_name, password_hash, role, active, created_at)
      VALUES (?, ?, ?, 'admin', 1, ?)
    `).run(normalizedUsername, cleanDisplayName, passwordHash, new Date().toISOString());
    db.exec('COMMIT');
    return getUserById(Number(res.lastInsertRowid));
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch (_) {}
    throw err;
  }
}

function updateUser(id, data = {}) {
  const existing = getUserById(id);
  if (!existing) return null;

  const displayName = data.display_name !== undefined
    ? String(data.display_name || '').trim()
    : existing.display_name;
  const role = data.role !== undefined
    ? (data.role === 'admin' ? 'admin' : 'vendedora')
    : existing.role;
  const active = data.active !== undefined ? (data.active ? 1 : 0) : (existing.active ? 1 : 0);
  const rawPassword = data.password !== undefined ? String(data.password) : '';

  if (rawPassword.trim() !== '') {
    if (rawPassword.length < 4) {
      const err = new Error('La contraseña debe tener al menos 4 caracteres');
      err.statusCode = 400;
      throw err;
    }
    const passwordHash = auth.hashPassword(rawPassword);
    db.prepare(`
      UPDATE users
      SET display_name = ?, role = ?, active = ?, password_hash = ?
      WHERE id = ?
    `).run(displayName, role, active, passwordHash, id);
  } else {
    db.prepare(`
      UPDATE users
      SET display_name = ?, role = ?, active = ?
      WHERE id = ?
    `).run(displayName, role, active, id);
  }

  return getUserById(id);
}

function updateUserLastLogin(id) {
  db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(new Date().toISOString(), id);
}

function deleteUser(id) {
  return db.prepare('DELETE FROM users WHERE id = ?').run(id);
}

// ------------------------------------------------------------------------------
// REGISTRO DE ACTIVIDAD (AUDITORÍA) - SQLITE
// ------------------------------------------------------------------------------
function logActivity({
  user_id = null,
  username = 'sistema',
  display_name = 'Sistema',
  action,
  entity_type,
  entity_id = null,
  summary,
  details = null
}) {
  const detailsText = details === null || details === undefined
    ? null
    : (typeof details === 'string' ? details : JSON.stringify(details));
  const nowIso = new Date().toISOString();

  const res = db.prepare(`
    INSERT INTO activity_logs (user_id, username, display_name, action, entity_type, entity_id, summary, details, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(user_id, username, display_name, action, entity_type, entity_id, summary, detailsText, nowIso);

  return db.prepare('SELECT * FROM activity_logs WHERE id = ?').get(Number(res.lastInsertRowid));
}

function getActivityLogs(filters = {}) {
  let sql = `
    SELECT id, user_id, username, display_name, action, entity_type, entity_id, summary, details, created_at
    FROM activity_logs
    WHERE 1=1
  `;
  const params = [];

  if (filters.user_id) {
    params.push(parseInt(filters.user_id, 10));
    sql += ` AND user_id = ?`;
  }
  if (filters.entity_type) {
    params.push(filters.entity_type);
    sql += ` AND entity_type = ?`;
  }
  if (filters.action) {
    params.push(filters.action);
    sql += ` AND action = ?`;
  }
  if (filters.search) {
    const like = `%${filters.search}%`;
    params.push(like, like, like);
    sql += ` AND (LOWER(summary) LIKE LOWER(?) OR LOWER(display_name) LIKE LOWER(?) OR LOWER(username) LIKE LOWER(?))`;
  }

  let limit = parseInt(filters.limit, 10);
  if (Number.isNaN(limit) || limit <= 0) limit = 100;
  if (limit > 500) limit = 500;
  params.push(limit);
  sql += ` ORDER BY created_at DESC, id DESC LIMIT ?`;

  const logs = db.prepare(sql).all(...params);

  return {
    logs,
    summary: {
      totalActions: logs.length
    }
  };
}

// Exportar módulos y funciones
module.exports = {
  db,
  initDatabase,
  getDashboardMetrics,
  getAllBales,
  getBaleById,
  createBale,
  updateBale,
  deleteBale,
  getAllGarments,
  getGarmentById,
  createGarment,
  unpackBaleGarments,
  updateGarment,
  deleteGarment,
  getAllCustomers,
  getCustomerById,
  countCustomerSales,
  createCustomer,
  updateCustomer,
  mergeCustomers,
  deleteCustomer,
  getAllSales,
  getSaleById,
  createSale,
  updateSaleDetails,
  updateSaleWorkflowStatus,
  paySalesBatch,
  shipSalesBatch,
  updateSalePayment,
  getAllExpenses,
  getExpenseById,
  createExpense,
  deleteExpense,
  countUsers,
  countActiveAdmins,
  getUserByUsername,
  getUserById,
  getAllUsers,
  createUser,
  createInitialAdmin,
  updateUser,
  updateUserLastLogin,
  deleteUser,
  logActivity,
  getActivityLogs
};
