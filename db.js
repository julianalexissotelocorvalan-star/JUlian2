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

// Ejecutar esquema SQL inicial si no existe y bootstrap opcional de admin
function initDatabase() {
  const schemaSql = fs.readFileSync(SCHEMA_PATH, 'utf-8');
  db.exec(schemaSql);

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
// CONSULTAS DE MÉTRICAS Y GRÁFICOS FINANCIEROS (DASHBOARD)
// ------------------------------------------------------------------------------
function getDashboardMetrics() {
  // 1. Ventas Totales y recaudación
  const salesSummary = db.prepare(`
    SELECT 
      COUNT(*) as total_sales_count,
      COALESCE(SUM(total_amount), 0) as total_revenue,
      COALESCE(SUM(amount_paid), 0) as total_collected,
      COALESCE(SUM(CASE WHEN payment_status = 'pendiente' OR payment_status = 'seña_anticipo' THEN (total_amount - amount_paid) ELSE 0 END), 0) as pending_receivables
    FROM sales
  `).get();

  // 2. Costo de mercancía vendida (COGS)
  const cogsSummary = db.prepare(`
    SELECT 
      COALESCE(SUM(unit_cost), 0) as cost_of_goods_sold,
      COALESCE(SUM(profit), 0) as gross_profit
    FROM sale_items
  `).get();

  // 3. Inversión Total en Fardos (Costos de compra + flete + aduana + acondicionamiento)
  const balesCostSummary = db.prepare(`
    SELECT 
      COALESCE(SUM(purchase_cost), 0) as total_purchase,
      COALESCE(SUM(shipping_cost), 0) as total_shipping,
      COALESCE(SUM(customs_cost), 0) as total_customs,
      COALESCE(SUM(other_expenses), 0) as total_conditioning,
      COALESCE(SUM(purchase_cost + shipping_cost + customs_cost + other_expenses), 0) as total_bales_invested,
      COUNT(*) as total_bales_count,
      SUM(CASE WHEN status = 'abierto_activo' THEN 1 ELSE 0 END) as active_bales_count
    FROM bales
  `).get();

  // 4. Gastos operativos generales
  const expensesSummary = db.prepare(`
    SELECT COALESCE(SUM(amount), 0) as total_operating_expenses
    FROM expenses
  `).get();

  // 5. Inventario de prendas
  const inventorySummary = db.prepare(`
    SELECT 
      COUNT(*) as total_garments,
      SUM(CASE WHEN status = 'disponible' THEN 1 ELSE 0 END) as available_count,
      SUM(CASE WHEN status = 'reservado' THEN 1 ELSE 0 END) as reserved_count,
      SUM(CASE WHEN status = 'vendido' THEN 1 ELSE 0 END) as sold_count,
      SUM(CASE WHEN status = 'descarte_merma' THEN 1 ELSE 0 END) as waste_count,
      COALESCE(SUM(CASE WHEN status = 'disponible' THEN sale_price ELSE 0 END), 0) as potential_inventory_revenue,
      COALESCE(SUM(CASE WHEN status = 'disponible' THEN cost_price ELSE 0 END), 0) as inventory_cost_valuation
    FROM garments
  `).get();

  // Cálculos financieros globales
  const totalRevenue = salesSummary.total_revenue;
  const costOfSold = cogsSummary.cost_of_goods_sold;
  const operatingExpenses = expensesSummary.total_operating_expenses;
  const netProfitOnSold = (totalRevenue - costOfSold) - operatingExpenses;
  const grossProfitMargin = totalRevenue > 0 ? ((totalRevenue - costOfSold) / totalRevenue) * 100 : 0;
  const netMargin = totalRevenue > 0 ? (netProfitOnSold / totalRevenue) * 100 : 0;

  // 6. Evolución de Ventas vs Costo por Fecha
  const salesTimeline = db.prepare(`
    SELECT 
      substr(s.sale_date, 1, 10) as date,
      COUNT(DISTINCT s.id) as sales_count,
      ROUND(SUM(s.total_amount), 2) as revenue,
      ROUND(SUM(si.unit_cost), 2) as cost,
      ROUND(SUM(s.total_amount) - SUM(si.unit_cost), 2) as profit
    FROM sales s
    LEFT JOIN sale_items si ON s.id = si.sale_id
    GROUP BY substr(s.sale_date, 1, 10)
    ORDER BY date ASC
    LIMIT 15
  `).all();

  // 7. Rendimiento y Rentabilidad por Fardo (ROI)
  const balePerformance = db.prepare(`
    SELECT 
      b.id,
      b.code,
      b.name,
      b.category,
      ROUND(b.purchase_cost + b.shipping_cost + b.customs_cost + b.other_expenses, 2) as invested_cost,
      b.actual_pieces as total_pieces,
      COUNT(g.id) as registered_pieces,
      SUM(CASE WHEN g.status = 'vendido' THEN 1 ELSE 0 END) as sold_pieces,
      SUM(CASE WHEN g.status = 'disponible' THEN 1 ELSE 0 END) as available_pieces,
      COALESCE(ROUND(SUM(CASE WHEN g.status = 'vendido' THEN si.unit_price ELSE 0 END), 2), 0) as recovered_revenue,
      COALESCE(ROUND(SUM(CASE WHEN g.status = 'disponible' THEN g.sale_price ELSE 0 END), 2), 0) as remaining_potential_revenue
    FROM bales b
    LEFT JOIN garments g ON b.id = g.bale_id
    LEFT JOIN sale_items si ON g.id = si.garment_id
    GROUP BY b.id
    ORDER BY b.id DESC
  `).all().map(b => {
    const recovered = Number(b.recovered_revenue || 0);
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
      balance,
      roiPercentage: Number(roiPercentage.toFixed(1)),
      rawProgress,
      recoveryProgress,
      isPaidOff
    };
  });

  // 8. Ventas por Categoría de Prendas
  const salesByCategory = db.prepare(`
    SELECT 
      g.category,
      COUNT(si.id) as count,
      ROUND(SUM(si.unit_price), 2) as revenue,
      ROUND(SUM(si.profit), 2) as profit
    FROM sale_items si
    JOIN garments g ON si.garment_id = g.id
    GROUP BY g.category
    ORDER BY revenue DESC
  `).all();

  // 9. Desglose de Gastos y Costos Totales de Fardos
  const costBreakdown = {
    purchase: balesCostSummary.total_purchase,
    shipping: balesCostSummary.total_shipping,
    customs: balesCostSummary.total_customs,
    conditioning: balesCostSummary.total_conditioning,
    operating_expenses: expensesSummary.total_operating_expenses
  };

  // 10. Últimas Ventas
  const recentSales = db.prepare(`
    SELECT 
      s.id,
      s.invoice_code,
      s.sale_date,
      s.total_amount,
      s.amount_paid,
      s.payment_status,
      s.payment_method,
      c.name as customer_name,
      c.instagram as customer_instagram
    FROM sales s
    LEFT JOIN customers c ON s.customer_id = c.id
    ORDER BY s.id DESC
    LIMIT 5
  `).all();

  return {
    summary: {
      totalRevenue: Number(totalRevenue.toFixed(2)),
      totalCollected: Number(salesSummary.total_collected.toFixed(2)),
      pendingReceivables: Number(salesSummary.pending_receivables.toFixed(2)),
      costOfSold: Number(costOfSold.toFixed(2)),
      totalBalesInvested: Number(balesCostSummary.total_bales_invested.toFixed(2)),
      realNetProfit: Number((totalRevenue - balesCostSummary.total_bales_invested).toFixed(2)),
      operatingExpenses: Number(operatingExpenses.toFixed(2)),
      netProfitOnSold: Number(netProfitOnSold.toFixed(2)),
      grossProfitMargin: Number(grossProfitMargin.toFixed(1)),
      netMargin: Number(netMargin.toFixed(1)),
      totalBalesCount: balesCostSummary.total_bales_count || 0,
      activeBalesCount: balesCostSummary.active_bales_count || 0,
      totalGarments: inventorySummary.total_garments || 0,
      availableCount: inventorySummary.available_count || 0,
      soldCount: inventorySummary.sold_count || 0,
      reservedCount: inventorySummary.reserved_count || 0,
      potentialInventoryRevenue: Number((inventorySummary.potential_inventory_revenue || 0).toFixed(2))
    },
    salesTimeline,
    balePerformance,
    salesByCategory,
    costBreakdown,
    recentSales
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
      (SELECT COALESCE(SUM(si.unit_price), 0) FROM garments g JOIN sale_items si ON g.id = si.garment_id WHERE g.bale_id = b.id) as total_recovered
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
      COUNT(s.id) as sales_count,
      COALESCE(SUM(s.total_amount), 0) as total_spent,
      COALESCE(SUM(CASE WHEN s.payment_status = 'pendiente' OR s.payment_status = 'seña_anticipo' THEN (s.total_amount - s.amount_paid) ELSE 0 END), 0) as debt_amount
    FROM customers c
    LEFT JOIN sales s ON c.id = s.customer_id
    GROUP BY c.id
    ORDER BY c.name ASC
  `).all();
}

function createCustomer(data) {
  const stmt = db.prepare(`
    INSERT INTO customers (name, phone, email, instagram, city, address, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const result = stmt.run(
    data.name,
    data.phone || '',
    data.email || '',
    data.instagram || '',
    data.city || '',
    data.address || '',
    data.notes || ''
  );
  return db.prepare('SELECT * FROM customers WHERE id = ?').get(result.lastInsertRowid);
}

function updateCustomer(id, data) {
  db.prepare(`
    UPDATE customers
    SET name = ?, phone = ?, email = ?, instagram = ?, city = ?, address = ?, notes = ?
    WHERE id = ?
  `).run(
    data.name,
    data.phone,
    data.email,
    data.instagram,
    data.city,
    data.address,
    data.notes,
    id
  );
  return db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
}

function getCustomerById(id) {
  return db.prepare('SELECT * FROM customers WHERE id = ?').get(id) || null;
}

function deleteCustomer(id) {
  return db.prepare('DELETE FROM customers WHERE id = ?').run(id);
}

// ------------------------------------------------------------------------------
// OPERACIONES: VENTAS (Sales) Y REGISTRO DE TRANSACCIÓN
// ------------------------------------------------------------------------------
function getAllSales() {
  const sales = db.prepare(`
    SELECT 
      s.*,
      c.name as customer_name,
      c.phone as customer_phone,
      c.instagram as customer_instagram,
      (SELECT COUNT(*) FROM sale_items si WHERE si.sale_id = s.id) as items_count,
      (SELECT COALESCE(SUM(si.profit), 0) FROM sale_items si WHERE si.sale_id = s.id) as total_profit,
      (SELECT GROUP_CONCAT(g.name, ', ') FROM sale_items si JOIN garments g ON si.garment_id = g.id WHERE si.sale_id = s.id) as items_summary
    FROM sales s
    LEFT JOIN customers c ON s.customer_id = c.id
    ORDER BY s.id DESC
  `).all();
  return sales;
}

function getSaleById(id) {
  const sale = db.prepare(`
    SELECT 
      s.*,
      c.name as customer_name,
      c.phone as customer_phone,
      c.email as customer_email,
      c.instagram as customer_instagram,
      c.address as customer_address,
      c.city as customer_city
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
      g.color
    FROM sale_items si
    JOIN garments g ON si.garment_id = g.id
    WHERE si.sale_id = ?
  `).all(id);

  return { ...sale, items };
}

// Registrar una nueva venta completa (soporta prendas del inventario e ítems de venta rápida)
function createSale(data) {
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
      if (!name || Number.isNaN(price) || price < 0 || Number.isNaN(quantity) || quantity < 1) {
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

  const invoiceCode = data.invoice_code || `VTA-${new Date().getFullYear()}-${String(Date.now()).slice(-4)}`;
  const saleDate = data.sale_date || new Date().toISOString().replace('T', ' ').slice(0, 16);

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

    const tsSuffix = String(Date.now()).slice(-6);
    for (let idx = 0; idx < quickItems.length; idx++) {
      const q = quickItems[idx];
      const sku = `RAP-${tsSuffix}-${idx + 1}-${Math.floor(Math.random() * 90 + 10)}`;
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
    const cleanBuyerName = String(data.buyer_name || '').trim();
    if (!resolvedCustomerId && cleanBuyerName) {
      const existingCust = db.prepare(`
        SELECT id FROM customers
        WHERE LOWER(name) = LOWER(?) OR (instagram IS NOT NULL AND instagram <> '' AND LOWER(instagram) = LOWER(?))
        LIMIT 1
      `).get(cleanBuyerName, cleanBuyerName);
      if (existingCust) {
        resolvedCustomerId = existingCust.id;
      } else {
        const igHandle = cleanBuyerName.startsWith('@') ? cleanBuyerName : '';
        const newCustRes = db.prepare(`
          INSERT INTO customers (name, phone, email, instagram, city, address, notes)
          VALUES (?, '', '', ?, '', '', '')
        `).run(cleanBuyerName, igHandle);
        resolvedCustomerId = Number(newCustRes.lastInsertRowid);
      }
    }

    const discount = Number(data.discount || 0);
    const totalAmount = Math.max(0, subtotal - discount);
    const paymentStatus = data.payment_status || 'pagado';
    const amountPaid = paymentStatus === 'pagado' ? totalAmount : Number(data.amount_paid || 0);

    const insertSaleStmt = db.prepare(`
      INSERT INTO sales (invoice_code, customer_id, sale_date, subtotal, discount, total_amount, payment_status, amount_paid, payment_method, delivery_status, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const saleResult = insertSaleStmt.run(
      invoiceCode,
      resolvedCustomerId,
      saleDate,
      subtotal,
      discount,
      totalAmount,
      paymentStatus,
      amountPaid,
      data.payment_method || 'Efectivo',
      data.delivery_status || 'Entregado',
      data.notes || ''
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

// Actualizar estado de pago de una venta existente
function updateSalePayment(saleId, paymentStatus, amountPaid) {
  db.prepare(`
    UPDATE sales 
    SET payment_status = ?, amount_paid = ? 
    WHERE id = ?
  `).run(paymentStatus, Number(amountPaid), saleId);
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
  const totalActions = db.prepare('SELECT COUNT(*) AS count FROM activity_logs').get().count;
  const activeUsers = db.prepare('SELECT COUNT(*) AS count FROM users WHERE active = 1').get().count;
  const topUser = db.prepare(`
    SELECT display_name, COUNT(*) AS count
    FROM activity_logs
    GROUP BY user_id, username, display_name
    ORDER BY count DESC, display_name ASC
    LIMIT 1
  `).get() || null;

  const todayKey = getArgentinaDateKey(new Date());
  const allDates = db.prepare('SELECT created_at FROM activity_logs').all();
  let todayActions = 0;
  for (const row of allDates) {
    if (getArgentinaDateKey(row.created_at) === todayKey) {
      todayActions += 1;
    }
  }

  return {
    logs,
    summary: {
      totalActions,
      todayActions,
      activeUsers,
      topUser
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
  createCustomer,
  updateCustomer,
  deleteCustomer,
  getAllSales,
  getSaleById,
  createSale,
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
