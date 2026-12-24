// ==============================================================================
// GESTOR DE BASE DE DATOS POSTGRESQL PARA NEON.TECH (VERCEL SERVERLESS)
// Implementación asíncrona compatible con Neon Serverless Postgres y Pool de Conexiones
// ==============================================================================

const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');
const auth = require('./auth.js');

const SCHEMA_POSTGRES_PATH = path.join(__dirname, 'schema.postgres.sql');

// Soportar DATABASE_URL y POSTGRES_URL, limpiando parámetros incompatibles con pg
let dbUrl = (process.env.DATABASE_URL || process.env.POSTGRES_URL || '').trim();
let useSsl = true;
if (dbUrl) {
  try {
    const parsed = new URL(dbUrl);
    if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
      useSsl = false;
    }
    parsed.searchParams.delete('channel_binding');
    parsed.searchParams.delete('sslmode');
    dbUrl = parsed.toString();
  } catch (_) {}
}

// Configuración del Pool de conexiones para Neon (serverless-friendly en Vercel)
const pool = new Pool({
  connectionString: dbUrl,
  ssl: useSsl
    ? { rejectUnauthorized: false }
    : false,
  max: process.env.VERCEL ? 3 : 10,
  idleTimeoutMillis: process.env.VERCEL ? 10000 : 30000,
  connectionTimeoutMillis: 10000
});

pool.on('error', (err) => {
  console.error('Error imprevisto en el cliente PostgreSQL de Neon:', err);
});

// Inicializar tablas en Neon si no existen, migrar columnas nuevas y bootstrap opcional de admin
async function initDatabase() {
  console.log('🌸 Conectando a la base de datos Neon (PostgreSQL)...');
  const client = await pool.connect();
  try {
    const schemaSql = fs.readFileSync(SCHEMA_POSTGRES_PATH, 'utf-8');
    await client.query(schemaSql);

    // Migraciones idempotentes para tablas creadas con versiones anteriores
    const migrations = [
      `ALTER TABLE customers ADD COLUMN IF NOT EXISTS tiktok VARCHAR(120) DEFAULT ''`,
      `ALTER TABLE customers ADD COLUMN IF NOT EXISTS shipping_method VARCHAR(60) DEFAULT ''`,
      `ALTER TABLE customers ADD COLUMN IF NOT EXISTS updated_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL`,
      `ALTER TABLE customers ADD COLUMN IF NOT EXISTS updated_by_name VARCHAR(120)`,
      `ALTER TABLE customers ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP WITH TIME ZONE`,
      `ALTER TABLE sales ADD COLUMN IF NOT EXISTS item_code VARCHAR(60)`,
      `ALTER TABLE sales ADD COLUMN IF NOT EXISTS workflow_status VARCHAR(30) DEFAULT 'reservada'`,
      `ALTER TABLE sales ADD COLUMN IF NOT EXISTS created_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL`,
      `ALTER TABLE sales ADD COLUMN IF NOT EXISTS created_by_name VARCHAR(120)`,
      `ALTER TABLE sales ADD COLUMN IF NOT EXISTS paid_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL`,
      `ALTER TABLE sales ADD COLUMN IF NOT EXISTS paid_by_name VARCHAR(120)`,
      `ALTER TABLE sales ADD COLUMN IF NOT EXISTS paid_at TIMESTAMP WITH TIME ZONE`,
      `ALTER TABLE sales ADD COLUMN IF NOT EXISTS shipped_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL`,
      `ALTER TABLE sales ADD COLUMN IF NOT EXISTS shipped_by_name VARCHAR(120)`,
      `ALTER TABLE sales ADD COLUMN IF NOT EXISTS shipped_at TIMESTAMP WITH TIME ZONE`,
      `ALTER TABLE sales ADD COLUMN IF NOT EXISTS cancelled_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL`,
      `ALTER TABLE sales ADD COLUMN IF NOT EXISTS cancelled_by_name VARCHAR(120)`,
      `ALTER TABLE sales ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMP WITH TIME ZONE`
    ];
    for (const sql of migrations) {
      await client.query(sql);
    }

    // Backfill seguro de workflow_status para ventas previas sin ese campo
    await client.query(`
      UPDATE sales
      SET workflow_status = CASE
        WHEN payment_status = 'baja' THEN 'baja'
        WHEN payment_status = 'pagado' AND (delivery_status ILIKE '%enviad%' OR delivery_status ILIKE '%entregad%') THEN 'entregada'
        WHEN payment_status = 'pagado' THEN 'para_despachar'
        ELSE 'reservada'
      END
      WHERE workflow_status IS NULL OR workflow_status = ''
    `);

    // Bootstrap opcional de usuaria administradora por variables de entorno
    const countRes = await client.query('SELECT COUNT(*)::int AS count FROM users');
    const adminPassword = (process.env.ADMIN_PASSWORD || '').trim();
    if (countRes.rows[0].count === 0 && adminPassword) {
      const adminUsername = (process.env.ADMIN_USERNAME || 'admin').trim().toLowerCase();
      const adminDisplayName = (process.env.ADMIN_DISPLAY_NAME || 'Administradora').trim();
      const passwordHash = auth.hashPassword(adminPassword);
      await client.query(
        `INSERT INTO users (username, display_name, password_hash, role, active)
         VALUES ($1, $2, $3, 'admin', TRUE)
         ON CONFLICT (username) DO NOTHING`,
        [adminUsername, adminDisplayName, passwordHash]
      );
      console.log(`👤 Usuaria administradora inicial creada (${adminUsername}).`);
    }

    console.log('✅ Base de datos Neon de Cuñadas Chic lista y sincronizada.');
  } catch (err) {
    console.error('Error al inicializar esquema en Neon:', err);
    throw err;
  } finally {
    client.release();
  }
}

// ------------------------------------------------------------------------------
// MÉTRICAS FINANCIERAS (DASHBOARD / CONTROL)
// ------------------------------------------------------------------------------
function normalizeTikTok(value) {
  const clean = String(value || '').trim();
  if (!clean) return '';
  const bare = clean.replace(/^@+/, '').trim();
  return bare ? `@${bare}` : '';
}

async function getDashboardMetrics() {
  // Solo 3 consultas en paralelo sin retener cliente dedicado secuencialmente
  const [salesRes, balesRes, balesPerfRes] = await Promise.all([
    pool.query(`
      SELECT 
        COUNT(*) FILTER (WHERE COALESCE(workflow_status, 'reservada') <> 'baja')::int as total_sales_count,
        COUNT(*) FILTER (WHERE COALESCE(workflow_status, 'reservada') = 'reservada')::int as reserved_sales_count,
        COUNT(*) FILTER (WHERE workflow_status = 'para_despachar')::int as to_ship_sales_count,
        COUNT(*) FILTER (WHERE workflow_status = 'entregada')::int as delivered_sales_count,
        COUNT(*) FILTER (WHERE workflow_status = 'baja')::int as cancelled_sales_count,
        COALESCE(SUM(CASE WHEN COALESCE(workflow_status, 'reservada') <> 'baja' THEN total_amount ELSE 0 END), 0)::float as total_revenue,
        COALESCE(SUM(CASE
          WHEN workflow_status IN ('para_despachar', 'entregada') THEN total_amount
          WHEN COALESCE(workflow_status, 'reservada') = 'reservada' THEN amount_paid
          ELSE 0
        END), 0)::float as total_collected,
        COALESCE(SUM(CASE
          WHEN COALESCE(workflow_status, 'reservada') = 'reservada' THEN GREATEST(0, total_amount - amount_paid)
          ELSE 0
        END), 0)::float as pending_receivables
      FROM sales
    `),
    pool.query(`
      SELECT 
        COALESCE(SUM(purchase_cost), 0)::float as total_purchase,
        COALESCE(SUM(shipping_cost), 0)::float as total_shipping,
        COALESCE(SUM(customs_cost), 0)::float as total_customs,
        COALESCE(SUM(other_expenses), 0)::float as total_conditioning,
        COALESCE(SUM(purchase_cost + shipping_cost + customs_cost + other_expenses), 0)::float as total_bales_invested,
        COUNT(*)::int as total_bales_count,
        COALESCE(SUM(CASE WHEN status = 'abierto_activo' THEN 1 ELSE 0 END), 0)::int as active_bales_count
      FROM bales
    `),
    pool.query(`
      SELECT 
        b.id,
        b.code,
        b.name,
        b.category,
        ROUND((b.purchase_cost + b.shipping_cost + b.customs_cost + b.other_expenses)::numeric, 2)::float as invested_cost,
        b.actual_pieces as total_pieces,
        COUNT(DISTINCT g.id)::int as registered_pieces,
        COUNT(DISTINCT CASE WHEN s.workflow_status IN ('para_despachar', 'entregada') THEN g.id END)::int as sold_pieces,
        COUNT(DISTINCT CASE WHEN COALESCE(s.workflow_status, 'reservada') = 'reservada' AND s.id IS NOT NULL THEN g.id END)::int as reserved_pieces,
        COUNT(DISTINCT CASE WHEN g.status = 'disponible' THEN g.id END)::int as available_pieces,
        COALESCE(ROUND(SUM(CASE WHEN s.workflow_status IN ('para_despachar', 'entregada') THEN si.unit_price ELSE 0 END)::numeric, 2), 0)::float as recovered_revenue,
        COALESCE(ROUND(SUM(CASE WHEN COALESCE(s.workflow_status, 'reservada') = 'reservada' AND s.id IS NOT NULL THEN si.unit_price ELSE 0 END)::numeric, 2), 0)::float as reserved_revenue
      FROM bales b
      LEFT JOIN garments g ON b.id = g.bale_id
      LEFT JOIN sale_items si ON g.id = si.garment_id
      LEFT JOIN sales s ON si.sale_id = s.id
      GROUP BY b.id
      ORDER BY b.id DESC
    `)
  ]);

  const salesSummary = salesRes.rows[0] || {};
  const balesCostSummary = balesRes.rows[0] || {};

  const balePerformance = balesPerfRes.rows.map(b => {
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
// FARDOS (Bales) - POSTGRESQL
// ------------------------------------------------------------------------------
async function getAllBales() {
  const query = `
    SELECT 
      b.*,
      ROUND((b.purchase_cost + b.shipping_cost + b.customs_cost + b.other_expenses)::numeric, 2)::float as calculated_total_cost,
      (SELECT COUNT(*)::int FROM garments g WHERE g.bale_id = b.id) as garments_count,
      (SELECT COUNT(*)::int FROM garments g WHERE g.bale_id = b.id AND g.status = 'disponible') as garments_available,
      (SELECT COUNT(*)::int FROM garments g WHERE g.bale_id = b.id AND g.status = 'vendido') as garments_sold,
      (SELECT COALESCE(SUM(si.unit_price), 0)::float FROM garments g JOIN sale_items si ON g.id = si.garment_id JOIN sales s ON si.sale_id = s.id WHERE g.bale_id = b.id AND s.workflow_status IN ('para_despachar', 'entregada')) as total_recovered
    FROM bales b
    ORDER BY b.id DESC
  `;
  const res = await pool.query(query);
  return res.rows;
}

async function getBaleById(id) {
  const baleRes = await pool.query(`
    SELECT b.*, ROUND((b.purchase_cost + b.shipping_cost + b.customs_cost + b.other_expenses)::numeric, 2)::float as calculated_total_cost
    FROM bales b WHERE b.id = $1
  `, [id]);
  if (baleRes.rows.length === 0) return null;

  const garmentsRes = await pool.query('SELECT * FROM garments WHERE bale_id = $1 ORDER BY id DESC', [id]);
  return { ...baleRes.rows[0], garments: garmentsRes.rows };
}

async function createBale(data) {
  const code = data.code || `FARDO-${new Date().getFullYear()}-${String(Date.now()).slice(-3)}`;
  const query = `
    INSERT INTO bales (code, name, category, supplier, origin_country, purchase_cost, shipping_cost, customs_cost, other_expenses, weight_kg, estimated_pieces, actual_pieces, arrival_date, status, notes)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
    RETURNING id
  `;
  const values = [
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
  ];
  const res = await pool.query(query, values);
  return getBaleById(res.rows[0].id);
}

async function updateBale(id, data = {}) {
  const existing = await getBaleById(id);
  if (!existing) return null;

  const existingDate = existing.arrival_date instanceof Date
    ? existing.arrival_date.toISOString().slice(0, 10)
    : existing.arrival_date;

  const query = `
    UPDATE bales 
    SET name = $1, category = $2, supplier = $3, origin_country = $4, purchase_cost = $5, shipping_cost = $6, customs_cost = $7, other_expenses = $8, weight_kg = $9, estimated_pieces = $10, actual_pieces = $11, arrival_date = $12, status = $13, notes = $14
    WHERE id = $15
  `;
  const values = [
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
    data.arrival_date !== undefined && data.arrival_date !== '' ? data.arrival_date : existingDate,
    data.status !== undefined ? data.status : existing.status,
    data.notes !== undefined ? data.notes : existing.notes,
    id
  ];
  await pool.query(query, values);
  return getBaleById(id);
}

async function deleteBale(id) {
  return pool.query('DELETE FROM bales WHERE id = $1', [id]);
}

async function unpackBaleGarments(baleId, count, baseCategory, defaultPrice) {
  const baleRes = await pool.query(`
    SELECT *, (purchase_cost + shipping_cost + customs_cost + other_expenses) as total_cost
    FROM bales WHERE id = $1
  `, [baleId]);

  if (baleRes.rows.length === 0) throw new Error('Fardo no encontrado');
  const bale = baleRes.rows[0];

  const unitCost = count > 0 ? Number((bale.total_cost / count).toFixed(2)) : 0;
  const timestamp = Date.now();

  for (let i = 1; i <= count; i++) {
    const sku = `${bale.code.replace('FARDO-', 'F').replace('FAR-', 'F')}-${String(i).padStart(3, '0')}`;
    const name = `Prenda #${i} - ${baseCategory || bale.category}`;
    const barcode = `779${String(timestamp + i).slice(-9)}`;

    await pool.query(`
      INSERT INTO garments (bale_id, sku, name, category, brand, size, color, condition, cost_price, sale_price, status, barcode, notes)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
    `, [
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
    ]);
  }

  await pool.query(`
    UPDATE bales 
    SET actual_pieces = (SELECT COUNT(*)::int FROM garments WHERE bale_id = $1), status = 'abierto_activo' 
    WHERE id = $1
  `, [baleId]);

  return { message: `Se generaron exitosamente ${count} prendas del fardo ${bale.code}`, count };
}

// ------------------------------------------------------------------------------
// PRENDAS / INVENTARIO - POSTGRESQL
// ------------------------------------------------------------------------------
async function getAllGarments(filters = {}) {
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
    params.push(filters.status);
    sql += ` AND g.status = $${params.length}`;
  }
  if (filters.bale_id) {
    params.push(filters.bale_id);
    sql += ` AND g.bale_id = $${params.length}`;
  }
  if (filters.category) {
    params.push(filters.category);
    sql += ` AND g.category = $${params.length}`;
  }
  if (filters.search) {
    params.push(`%${filters.search}%`);
    const pIdx = params.length;
    sql += ` AND (g.name ILIKE $${pIdx} OR g.sku ILIKE $${pIdx} OR g.brand ILIKE $${pIdx} OR g.color ILIKE $${pIdx})`;
  }

  sql += ` ORDER BY g.id DESC`;
  const res = await pool.query(sql, params);
  return res.rows;
}

async function getGarmentById(id) {
  const res = await pool.query(`
    SELECT g.*, b.code as bale_code, b.name as bale_name
    FROM garments g
    LEFT JOIN bales b ON g.bale_id = b.id
    WHERE g.id = $1
  `, [id]);
  return res.rows[0] || null;
}

async function createGarment(data) {
  const sku = data.sku && data.sku.trim() !== '' 
    ? data.sku.trim().toUpperCase() 
    : `CHIC-${String(Date.now()).slice(-4)}`;
  const barcode = data.barcode || `779${String(Date.now()).slice(-9)}`;

  const query = `
    INSERT INTO garments (bale_id, sku, name, category, brand, size, color, condition, cost_price, sale_price, status, barcode, notes)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
    RETURNING id
  `;
  const values = [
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
  ];
  const res = await pool.query(query, values);
  return getGarmentById(res.rows[0].id);
}

async function updateGarment(id, data = {}) {
  const existing = await getGarmentById(id);
  if (!existing) return null;

  const nextBaleId = data.bale_id !== undefined
    ? (data.bale_id ? parseInt(data.bale_id, 10) : null)
    : existing.bale_id;
  const nextSku = data.sku !== undefined && String(data.sku).trim() !== ''
    ? String(data.sku).trim().toUpperCase()
    : existing.sku;

  const query = `
    UPDATE garments
    SET bale_id = $1, sku = $2, name = $3, category = $4, brand = $5, size = $6, color = $7, condition = $8, cost_price = $9, sale_price = $10, status = $11, barcode = $12, notes = $13
    WHERE id = $14
  `;
  const values = [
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
  ];
  await pool.query(query, values);
  return getGarmentById(id);
}

async function deleteGarment(id) {
  return pool.query('DELETE FROM garments WHERE id = $1', [id]);
}

// ------------------------------------------------------------------------------
// CLIENTAS - POSTGRESQL
// ------------------------------------------------------------------------------
async function getAllCustomers() {
  const query = `
    SELECT 
      c.*,
      COUNT(s.id) FILTER (WHERE COALESCE(s.workflow_status, 'reservada') <> 'baja')::int as sales_count,
      COUNT(s.id) FILTER (WHERE COALESCE(s.workflow_status, 'reservada') = 'reservada')::int as pending_count,
      COUNT(s.id) FILTER (WHERE s.workflow_status = 'para_despachar')::int as to_ship_count,
      COUNT(s.id) FILTER (WHERE s.workflow_status = 'entregada')::int as delivered_count,
      COALESCE(SUM(CASE WHEN COALESCE(s.workflow_status, 'reservada') <> 'baja' THEN s.total_amount ELSE 0 END), 0)::float as total_spent,
      COALESCE(SUM(CASE WHEN COALESCE(s.workflow_status, 'reservada') = 'reservada' THEN GREATEST(0, s.total_amount - s.amount_paid) ELSE 0 END), 0)::float as pending_amount,
      COALESCE(SUM(CASE WHEN COALESCE(s.workflow_status, 'reservada') = 'reservada' THEN GREATEST(0, s.total_amount - s.amount_paid) ELSE 0 END), 0)::float as debt_amount
    FROM customers c
    LEFT JOIN sales s ON c.id = s.customer_id
    GROUP BY c.id
    ORDER BY c.name ASC
  `;
  const res = await pool.query(query);
  return res.rows;
}

async function createCustomer(data, actor = null) {
  const cleanName = String(data.name || '').trim();
  if (!cleanName) {
    const err = new Error('Ingresá el nombre de la clienta.');
    err.statusCode = 400;
    throw err;
  }
  const query = `
    INSERT INTO customers (name, tiktok, phone, email, instagram, city, address, shipping_method, notes, updated_by_id, updated_by_name, updated_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, CURRENT_TIMESTAMP)
    RETURNING *
  `;
  const values = [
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
    actor ? actor.display_name : null
  ];
  const res = await pool.query(query, values);
  return res.rows[0];
}

async function updateCustomer(id, data = {}, actor = null) {
  const existing = await getCustomerById(id);
  if (!existing) return null;
  const nextName = data.name !== undefined ? String(data.name || '').trim() : existing.name;
  if (!nextName) {
    const err = new Error('El nombre de la clienta no puede estar vacío.');
    err.statusCode = 400;
    throw err;
  }

  const query = `
    UPDATE customers
    SET name = $1, tiktok = $2, phone = $3, email = $4, instagram = $5, city = $6, address = $7, shipping_method = $8, notes = $9,
        updated_by_id = $10, updated_by_name = $11, updated_at = CURRENT_TIMESTAMP
    WHERE id = $12
    RETURNING *
  `;
  const values = [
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
    id
  ];
  const res = await pool.query(query, values);
  return res.rows[0];
}

async function getCustomerById(id) {
  const res = await pool.query('SELECT * FROM customers WHERE id = $1', [id]);
  return res.rows[0] || null;
}

async function countCustomerSales(id) {
  const res = await pool.query('SELECT COUNT(*)::int AS count FROM sales WHERE customer_id = $1', [id]);
  return Number(res.rows[0] ? res.rows[0].count : 0);
}

async function deleteCustomer(id) {
  return pool.query('DELETE FROM customers WHERE id = $1', [id]);
}

async function mergeCustomers(sourceId, targetId, actor = null) {
  const srcId = parseInt(sourceId, 10);
  const tgtId = parseInt(targetId, 10);
  if (!Number.isInteger(srcId) || srcId <= 0 || !Number.isInteger(tgtId) || tgtId <= 0 || srcId === tgtId) {
    const err = new Error('Elegí dos clientas distintas para unificar.');
    err.statusCode = 400;
    throw err;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const sourceRes = await client.query('SELECT * FROM customers WHERE id = $1', [srcId]);
    const targetRes = await client.query('SELECT * FROM customers WHERE id = $1', [tgtId]);
    const source = sourceRes.rows[0];
    const target = targetRes.rows[0];
    if (!source || !target) {
      const err = new Error('No se encontró una de las clientas seleccionadas.');
      err.statusCode = 404;
      throw err;
    }

    const salesCountRes = await client.query('SELECT COUNT(*)::int AS count FROM sales WHERE customer_id = $1', [srcId]);
    const movedSalesCount = Number(salesCountRes.rows[0] ? salesCountRes.rows[0].count : 0);
    await client.query('UPDATE sales SET customer_id = $1 WHERE customer_id = $2', [tgtId, srcId]);

    const pick = (a, b) => (String(a || '').trim() ? String(a).trim() : String(b || '').trim());
    const tNotes = String(target.notes || '').trim();
    const sNotes = String(source.notes || '').trim();
    const mergedNotes = tNotes && sNotes && tNotes.toLowerCase() !== sNotes.toLowerCase()
      ? `${tNotes} | ${sNotes}`
      : pick(tNotes, sNotes);

    const updatedRes = await client.query(
      `UPDATE customers
       SET tiktok = $1, phone = $2, email = $3, instagram = $4, city = $5, address = $6, shipping_method = $7, notes = $8,
           updated_by_id = $9, updated_by_name = $10, updated_at = CURRENT_TIMESTAMP
       WHERE id = $11
       RETURNING *`,
      [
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
        tgtId
      ]
    );

    await client.query('DELETE FROM customers WHERE id = $1', [srcId]);
    await client.query('COMMIT');
    return { target: updatedRes.rows[0], movedSalesCount, mergedSourceName: source.name };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// ------------------------------------------------------------------------------
// VENTAS (TIKTOK LIVE) - POSTGRESQL
// ------------------------------------------------------------------------------
async function resolveOrCreateCustomerPg(client, buyerName, actor = null) {
  const cleanBuyer = String(buyerName || '').trim();
  if (!cleanBuyer) return null;

  const bare = cleanBuyer.replace(/^@+/, '').trim().toLowerCase();
  const withAt = bare ? `@${bare}` : cleanBuyer.toLowerCase();

  const existingRes = await client.query(
    `SELECT id, tiktok FROM customers
     WHERE LOWER(name) = LOWER($1)
        OR LOWER(name) = $2
        OR LOWER(name) = $3
        OR (tiktok IS NOT NULL AND tiktok <> '' AND (LOWER(tiktok) = LOWER($1) OR LOWER(tiktok) = $2 OR LOWER(tiktok) = $3))
        OR (instagram IS NOT NULL AND instagram <> '' AND (LOWER(instagram) = LOWER($1) OR LOWER(instagram) = $2 OR LOWER(instagram) = $3))
     LIMIT 1`,
    [cleanBuyer, bare, withAt]
  );
  if (existingRes.rows.length > 0) {
    const existingCust = existingRes.rows[0];
    if (cleanBuyer.startsWith('@') && !String(existingCust.tiktok || '').trim()) {
      await client.query(
        `UPDATE customers
         SET tiktok = $1, updated_by_id = COALESCE($2, updated_by_id), updated_by_name = COALESCE($3, updated_by_name), updated_at = CURRENT_TIMESTAMP
         WHERE id = $4`,
        [
          normalizeTikTok(cleanBuyer),
          actor ? actor.id : null,
          actor ? actor.display_name : null,
          existingCust.id
        ]
      );
    }
    return existingCust.id;
  }

  const isHandle = cleanBuyer.startsWith('@');
  const newRes = await client.query(
    `INSERT INTO customers (name, tiktok, phone, email, instagram, city, address, shipping_method, notes, updated_by_id, updated_by_name, updated_at)
     VALUES ($1, $2, '', '', $3, '', '', '', '', $4, $5, CURRENT_TIMESTAMP)
     RETURNING id`,
    [
      cleanBuyer,
      isHandle ? normalizeTikTok(cleanBuyer) : '',
      '',
      actor ? actor.id : null,
      actor ? actor.display_name : null
    ]
  );
  return newRes.rows[0].id;
}

async function getAllSales() {
  const query = `
    SELECT 
      s.*,
      TO_CHAR(s.sale_date AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as sale_date,
      s.subtotal::float as subtotal,
      s.discount::float as discount,
      s.total_amount::float as total_amount,
      s.amount_paid::float as amount_paid,
      c.name as customer_name,
      c.tiktok as customer_tiktok,
      c.phone as customer_phone,
      c.instagram as customer_instagram,
      c.city as customer_city,
      c.address as customer_address,
      c.shipping_method as customer_shipping_method,
      (SELECT COUNT(*)::int FROM sale_items si WHERE si.sale_id = s.id) as items_count,
      (SELECT COALESCE(SUM(si.profit), 0)::float FROM sale_items si WHERE si.sale_id = s.id) as total_profit,
      (SELECT STRING_AGG(g.name, ', ' ORDER BY si.id) FROM sale_items si JOIN garments g ON si.garment_id = g.id WHERE si.sale_id = s.id) as items_summary,
      (SELECT g.bale_id FROM sale_items si JOIN garments g ON si.garment_id = g.id WHERE si.sale_id = s.id ORDER BY si.id ASC LIMIT 1) as bale_id,
      (SELECT b.name FROM sale_items si JOIN garments g ON si.garment_id = g.id LEFT JOIN bales b ON g.bale_id = b.id WHERE si.sale_id = s.id ORDER BY si.id ASC LIMIT 1) as bale_name
    FROM sales s
    LEFT JOIN customers c ON s.customer_id = c.id
    ORDER BY s.id DESC
  `;
  const res = await pool.query(query);
  return res.rows;
}

async function getSaleById(id) {
  const saleRes = await pool.query(`
    SELECT 
      s.*,
      TO_CHAR(s.sale_date AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as sale_date,
      s.subtotal::float as subtotal,
      s.discount::float as discount,
      s.total_amount::float as total_amount,
      s.amount_paid::float as amount_paid,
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
    WHERE s.id = $1
  `, [id]);

  if (saleRes.rows.length === 0) return null;
  const sale = saleRes.rows[0];

  const itemsRes = await pool.query(`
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
    WHERE si.sale_id = $1
    ORDER BY si.id ASC
  `, [id]);

  return { ...sale, items: itemsRes.rows };
}

async function createSale(data, actor = null) {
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
    const garmentName = cleanDesc || `Prenda ${cleanCode}`;
    const workflowStatus = paidNow ? 'para_despachar' : 'reservada';
    const paymentStatus = paidNow ? 'pagado' : 'pendiente';
    const garmentStatus = paidNow ? 'vendido' : 'reservado';

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      let resolvedCustomerId = data.customer_id ? parseInt(data.customer_id, 10) : null;
      if (!resolvedCustomerId) {
        resolvedCustomerId = await resolveOrCreateCustomerPg(client, cleanBuyer, actor);
      }

      const garmentRes = await client.query(`
        INSERT INTO garments (bale_id, sku, name, category, brand, size, color, condition, cost_price, sale_price, status, barcode, notes)
        VALUES ($1, $2, $3, 'TikTok Live', 'Live', 'Único', '', 'Excelente', 0, $4, $5, $6, $7)
        RETURNING id
      `, [
        Number.isInteger(baleId) && baleId > 0 ? baleId : null,
        internalSku,
        garmentName,
        price,
        garmentStatus,
        cleanCode,
        cleanDesc
      ]);

      const garmentId = garmentRes.rows[0].id;
      const saleRes = await client.query(`
        INSERT INTO sales (
          invoice_code, item_code, customer_id, subtotal, discount, total_amount,
          workflow_status, payment_status, amount_paid, payment_method, delivery_status, notes,
          created_by_id, created_by_name,
          paid_by_id, paid_by_name, paid_at
        )
        VALUES ($1, $2, $3, $4, 0, $4, $5, $6, $7, $8, 'Pendiente', $9, $10, $11, $12, $13, $14)
        RETURNING id
      `, [
        invoiceCode,
        cleanCode,
        resolvedCustomerId,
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
        paidNow ? new Date().toISOString() : null
      ]);

      const saleId = saleRes.rows[0].id;
      await client.query(`
        INSERT INTO sale_items (sale_id, garment_id, unit_price, unit_cost)
        VALUES ($1, $2, $3, 0)
      `, [saleId, garmentId, price]);

      await client.query('COMMIT');
      return getSaleById(saleId);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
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
  const invoiceCode = data.invoice_code || `TICKET-${new Date().getFullYear()}-${shortTs}-${rand}`;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    let garments = [];
    if (existingIds.length > 0) {
      const garmentsRes = await client.query(`SELECT * FROM garments WHERE id = ANY($1::int[])`, [existingIds]);
      garments = garmentsRes.rows;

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
      const salePrice = hasFinalPrice ? finalPriceById.get(g.id) : parseFloat(g.sale_price);
      const costPrice = parseFloat(g.cost_price);
      subtotal += salePrice;
      soldItems.push({ id: g.id, sale_price: salePrice, cost_price: costPrice, isQuick: false, updatePrice: hasFinalPrice });
    }

    for (let idx = 0; idx < quickItems.length; idx++) {
      const q = quickItems[idx];
      const sku = `RAP-${shortTs}-${idx + 1}-${Math.floor(Math.random() * 90 + 10)}`;
      const itemName = q.quantity > 1 ? `${q.name} (x${q.quantity})` : q.name;
      const itemSalePrice = Number((q.price * q.quantity).toFixed(2));
      const itemCostPrice = Number((q.cost_price * q.quantity).toFixed(2));
      const baleId = Number.isInteger(q.bale_id) && q.bale_id > 0 ? q.bale_id : null;

      const quickRes = await client.query(`
        INSERT INTO garments (bale_id, sku, name, category, brand, size, color, condition, cost_price, sale_price, status, barcode, notes)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'vendido', $11, $12)
        RETURNING id
      `, [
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
      ]);

      subtotal += itemSalePrice;
      soldItems.push({
        id: quickRes.rows[0].id,
        sale_price: itemSalePrice,
        cost_price: itemCostPrice,
        isQuick: true
      });
    }

    let resolvedCustomerId = data.customer_id ? parseInt(data.customer_id, 10) : null;
    if (!resolvedCustomerId && data.buyer_name) {
      resolvedCustomerId = await resolveOrCreateCustomerPg(client, data.buyer_name, actor);
    }

    const discount = Number(data.discount || 0);
    const totalAmount = Math.max(0, subtotal - discount);
    const paymentStatus = data.payment_status || 'pagado';
    const isPaid = paymentStatus === 'pagado';
    const amountPaid = isPaid ? totalAmount : Number(data.amount_paid || 0);
    const workflowStatus = data.workflow_status || (isPaid ? 'para_despachar' : 'reservada');
    const itemCode = garments[0] ? (garments[0].barcode || garments[0].sku) : null;

    const insertSaleRes = await client.query(`
      INSERT INTO sales (
        invoice_code, item_code, customer_id, subtotal, discount, total_amount,
        workflow_status, payment_status, amount_paid, payment_method, delivery_status, notes,
        created_by_id, created_by_name,
        paid_by_id, paid_by_name, paid_at
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
      RETURNING id
    `, [
      invoiceCode,
      itemCode,
      resolvedCustomerId,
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
      isPaid ? new Date().toISOString() : null
    ]);

    const saleId = insertSaleRes.rows[0].id;

    for (const item of soldItems) {
      await client.query(`
        INSERT INTO sale_items (sale_id, garment_id, unit_price, unit_cost)
        VALUES ($1, $2, $3, $4)
      `, [saleId, item.id, item.sale_price, item.cost_price]);

      if (!item.isQuick) {
        if (item.updatePrice) {
          await client.query(`UPDATE garments SET status = 'vendido', sale_price = $1 WHERE id = $2`, [item.sale_price, item.id]);
        } else {
          await client.query(`UPDATE garments SET status = 'vendido' WHERE id = $1`, [item.id]);
        }
      }
    }

    await client.query('COMMIT');
    return getSaleById(saleId);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function updateSaleDetails(saleId, data = {}, actor = null) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const saleRes = await client.query('SELECT * FROM sales WHERE id = $1', [saleId]);
    if (saleRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return null;
    }
    const existing = saleRes.rows[0];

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
      nextCustomerId = await resolveOrCreateCustomerPg(client, data.buyer_name, actor);
    }

    const isPaid = existing.workflow_status === 'para_despachar' || existing.workflow_status === 'entregada';
    const nextAmountPaid = isPaid ? nextPrice : Number(existing.amount_paid || 0);

    await client.query(`
      UPDATE sales
      SET item_code = $1, customer_id = $2, subtotal = $3, discount = 0, total_amount = $3, amount_paid = $4, notes = $5
      WHERE id = $6
    `, [nextCode, nextCustomerId, nextPrice, nextAmountPaid, nextDesc, saleId]);

    const itemRes = await client.query('SELECT * FROM sale_items WHERE sale_id = $1 ORDER BY id ASC LIMIT 1', [saleId]);
    if (itemRes.rows.length > 0) {
      const firstItem = itemRes.rows[0];
      await client.query('UPDATE sale_items SET unit_price = $1 WHERE id = $2', [nextPrice, firstItem.id]);

      const nextName = nextDesc || `Prenda ${nextCode || ''}`.trim();
      if (data.bale_id !== undefined) {
        const baleVal = data.bale_id ? parseInt(data.bale_id, 10) : null;
        await client.query(
          `UPDATE garments SET name = $1, barcode = $2, sale_price = $3, bale_id = $4 WHERE id = $5`,
          [nextName, nextCode || '', nextPrice, Number.isInteger(baleVal) && baleVal > 0 ? baleVal : null, firstItem.garment_id]
        );
      } else {
        await client.query(
          `UPDATE garments SET name = $1, barcode = $2, sale_price = $3 WHERE id = $4`,
          [nextName, nextCode || '', nextPrice, firstItem.garment_id]
        );
      }
    }

    await client.query('COMMIT');
    return getSaleById(saleId);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function updateSaleWorkflowStatus(saleId, nextStatus, actor = null) {
  const allowed = ['reservada', 'para_despachar', 'entregada', 'baja'];
  if (!allowed.includes(nextStatus)) {
    const err = new Error('Estado inválido.');
    err.statusCode = 400;
    throw err;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const saleRes = await client.query('SELECT * FROM sales WHERE id = $1', [saleId]);
    if (saleRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return null;
    }
    const existing = saleRes.rows[0];
    const nowIso = new Date().toISOString();

    if (nextStatus === 'para_despachar') {
      await client.query(`
        UPDATE sales
        SET workflow_status = 'para_despachar',
            payment_status = 'pagado',
            amount_paid = total_amount,
            delivery_status = 'Pendiente',
            paid_by_id = COALESCE(paid_by_id, $1),
            paid_by_name = COALESCE(paid_by_name, $2),
            paid_at = COALESCE(paid_at, $3),
            shipped_by_id = NULL,
            shipped_by_name = NULL,
            shipped_at = NULL,
            cancelled_by_id = NULL,
            cancelled_by_name = NULL,
            cancelled_at = NULL
        WHERE id = $4
      `, [actor ? actor.id : null, actor ? actor.display_name : null, nowIso, saleId]);
      await client.query(`
        UPDATE garments SET status = 'vendido'
        WHERE id IN (SELECT garment_id FROM sale_items WHERE sale_id = $1)
      `, [saleId]);
    } else if (nextStatus === 'entregada') {
      await client.query(`
        UPDATE sales
        SET workflow_status = 'entregada',
            payment_status = 'pagado',
            amount_paid = total_amount,
            delivery_status = 'Enviado',
            paid_by_id = COALESCE(paid_by_id, $1),
            paid_by_name = COALESCE(paid_by_name, $2),
            paid_at = COALESCE(paid_at, $3),
            shipped_by_id = $1,
            shipped_by_name = $2,
            shipped_at = $3,
            cancelled_by_id = NULL,
            cancelled_by_name = NULL,
            cancelled_at = NULL
        WHERE id = $4
      `, [actor ? actor.id : null, actor ? actor.display_name : null, nowIso, saleId]);
      await client.query(`
        UPDATE garments SET status = 'vendido'
        WHERE id IN (SELECT garment_id FROM sale_items WHERE sale_id = $1)
      `, [saleId]);
    } else if (nextStatus === 'baja') {
      await client.query(`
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
            cancelled_by_id = $1,
            cancelled_by_name = $2,
            cancelled_at = $3
        WHERE id = $4
      `, [actor ? actor.id : null, actor ? actor.display_name : null, nowIso, saleId]);
      await client.query(`
        UPDATE garments SET status = 'descarte_merma'
        WHERE id IN (SELECT garment_id FROM sale_items WHERE sale_id = $1)
      `, [saleId]);
    } else if (nextStatus === 'reservada') {
      await client.query(`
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
        WHERE id = $1
      `, [saleId]);
      await client.query(`
        UPDATE garments SET status = 'reservado'
        WHERE id IN (SELECT garment_id FROM sale_items WHERE sale_id = $1)
      `, [saleId]);
    }

    await client.query('COMMIT');
    return getSaleById(saleId);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function paySalesBatch(saleIds, actor = null) {
  const cleanIds = Array.isArray(saleIds)
    ? [...new Set(saleIds.map(v => parseInt(v, 10)).filter(n => Number.isInteger(n) && n > 0))]
    : [];
  if (cleanIds.length === 0) {
    const err = new Error('No se indicaron prendas para cobrar.');
    err.statusCode = 400;
    throw err;
  }

  const nowIso = new Date().toISOString();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const updatedRes = await client.query(`
      UPDATE sales
      SET workflow_status = 'para_despachar',
          payment_status = 'pagado',
          amount_paid = total_amount,
          paid_by_id = $1,
          paid_by_name = $2,
          paid_at = $3
      WHERE id = ANY($4::int[]) AND COALESCE(workflow_status, 'reservada') = 'reservada'
      RETURNING id, item_code, customer_id, total_amount::float as total_amount
    `, [actor ? actor.id : null, actor ? actor.display_name : null, nowIso, cleanIds]);

    if (updatedRes.rows.length > 0) {
      const targetIds = updatedRes.rows.map(r => r.id);
      await client.query(`
        UPDATE garments SET status = 'vendido'
        WHERE id IN (SELECT garment_id FROM sale_items WHERE sale_id = ANY($1::int[]))
      `, [targetIds]);
    }

    await client.query('COMMIT');
    return updatedRes.rows;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function shipSalesBatch(saleIds, actor = null) {
  const cleanIds = Array.isArray(saleIds)
    ? [...new Set(saleIds.map(v => parseInt(v, 10)).filter(n => Number.isInteger(n) && n > 0))]
    : [];
  if (cleanIds.length === 0) {
    const err = new Error('No se indicaron prendas para despachar.');
    err.statusCode = 400;
    throw err;
  }

  const nowIso = new Date().toISOString();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const updatedRes = await client.query(`
      UPDATE sales
      SET workflow_status = 'entregada',
          payment_status = 'pagado',
          amount_paid = total_amount,
          delivery_status = 'Enviado',
          shipped_by_id = $1,
          shipped_by_name = $2,
          shipped_at = $3
      WHERE id = ANY($4::int[]) AND workflow_status = 'para_despachar'
      RETURNING id, item_code, customer_id, total_amount::float as total_amount
    `, [actor ? actor.id : null, actor ? actor.display_name : null, nowIso, cleanIds]);

    if (updatedRes.rows.length > 0) {
      const targetIds = updatedRes.rows.map(r => r.id);
      await client.query(`
        UPDATE garments SET status = 'vendido'
        WHERE id IN (SELECT garment_id FROM sale_items WHERE sale_id = ANY($1::int[]))
      `, [targetIds]);
    }

    await client.query('COMMIT');
    return updatedRes.rows;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function updateSalePayment(saleId, paymentStatus, amountPaid, actor = null) {
  if (paymentStatus === 'pagado') {
    return updateSaleWorkflowStatus(saleId, 'para_despachar', actor);
  }
  if (paymentStatus === 'baja') {
    return updateSaleWorkflowStatus(saleId, 'baja', actor);
  }
  await pool.query(`
    UPDATE sales 
    SET payment_status = $1, amount_paid = $2, workflow_status = 'reservada'
    WHERE id = $3
  `, [paymentStatus, Number(amountPaid || 0), saleId]);
  return getSaleById(saleId);
}

// ------------------------------------------------------------------------------
// GASTOS GENERALES - POSTGRESQL
// ------------------------------------------------------------------------------
async function getAllExpenses() {
  const res = await pool.query('SELECT * FROM expenses ORDER BY expense_date DESC, id DESC');
  return res.rows;
}

async function createExpense(data) {
  const res = await pool.query(`
    INSERT INTO expenses (category, description, amount, expense_date, notes)
    VALUES ($1, $2, $3, $4, $5)
    RETURNING *
  `, [
    data.category || 'Varios',
    data.description,
    Number(data.amount || 0),
    data.expense_date || new Date().toISOString().slice(0, 10),
    data.notes || ''
  ]);
  return res.rows[0];
}

async function getExpenseById(id) {
  const res = await pool.query('SELECT * FROM expenses WHERE id = $1', [id]);
  return res.rows[0] || null;
}

async function deleteExpense(id) {
  return pool.query('DELETE FROM expenses WHERE id = $1', [id]);
}

// ------------------------------------------------------------------------------
// USUARIOS Y ROLES - POSTGRESQL
// ------------------------------------------------------------------------------
async function countUsers() {
  const res = await pool.query('SELECT COUNT(*)::int AS count FROM users');
  return res.rows[0].count;
}

async function countActiveAdmins() {
  const res = await pool.query(
    `SELECT COUNT(*)::int AS count FROM users WHERE role = 'admin' AND active = TRUE`
  );
  return res.rows[0].count;
}

async function getUserByUsername(username) {
  const normalized = String(username || '').trim().toLowerCase();
  if (!normalized) return null;
  const res = await pool.query('SELECT * FROM users WHERE LOWER(username) = $1 LIMIT 1', [normalized]);
  return res.rows[0] || null;
}

async function getUserById(id) {
  const res = await pool.query(
    `SELECT id, username, display_name, role, active, created_at, last_login_at
     FROM users
     WHERE id = $1`,
    [id]
  );
  return res.rows[0] || null;
}

async function getAllUsers() {
  const res = await pool.query(`
    SELECT
      u.id,
      u.username,
      u.display_name,
      u.role,
      u.active,
      u.created_at,
      u.last_login_at,
      COUNT(a.id)::int AS actions_count
    FROM users u
    LEFT JOIN activity_logs a ON a.user_id = u.id
    GROUP BY u.id
    ORDER BY u.id ASC
  `);
  return res.rows;
}

async function createUser({ username, display_name, password, role = 'vendedora', active = true }) {
  const normalizedUsername = String(username || '').trim().toLowerCase();
  const cleanDisplayName = String(display_name || '').trim();
  const rawPassword = String(password || '');
  if (rawPassword.length < 4) {
    const err = new Error('La contraseña debe tener al menos 4 caracteres');
    err.statusCode = 400;
    throw err;
  }
  const cleanRole = role === 'admin' ? 'admin' : 'vendedora';
  const isActive = active !== false;
  const passwordHash = auth.hashPassword(rawPassword);

  try {
    const res = await pool.query(
      `INSERT INTO users (username, display_name, password_hash, role, active)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, username, display_name, role, active, created_at, last_login_at`,
      [normalizedUsername, cleanDisplayName, passwordHash, cleanRole, isActive]
    );
    return res.rows[0];
  } catch (err) {
    if (err && err.code === '23505') {
      const dupErr = new Error('Ya existe un usuario con ese nombre');
      dupErr.statusCode = 409;
      throw dupErr;
    }
    throw err;
  }
}

async function createInitialAdmin({ username, display_name, password }) {
  const normalizedUsername = String(username || '').trim().toLowerCase();
  const cleanDisplayName = String(display_name || '').trim();
  const rawPassword = String(password || '');
  if (rawPassword.length < 4) {
    const err = new Error('La contraseña debe tener al menos 4 caracteres');
    err.statusCode = 400;
    throw err;
  }
  const passwordHash = auth.hashPassword(rawPassword);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('LOCK TABLE users IN EXCLUSIVE MODE');
    const countRes = await client.query('SELECT COUNT(*)::int AS count FROM users');
    if (countRes.rows[0].count > 0) {
      const err = new Error('El sistema ya fue configurado. Iniciá sesión con tu usuario.');
      err.statusCode = 403;
      throw err;
    }
    const res = await client.query(
      `INSERT INTO users (username, display_name, password_hash, role, active)
       VALUES ($1, $2, $3, 'admin', TRUE)
       RETURNING id, username, display_name, role, active, created_at, last_login_at`,
      [normalizedUsername, cleanDisplayName, passwordHash]
    );
    await client.query('COMMIT');
    return res.rows[0];
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function updateUser(id, data = {}) {
  const existing = await getUserById(id);
  if (!existing) return null;

  const displayName = data.display_name !== undefined
    ? String(data.display_name || '').trim()
    : existing.display_name;
  const role = data.role !== undefined
    ? (data.role === 'admin' ? 'admin' : 'vendedora')
    : existing.role;
  const active = data.active !== undefined ? Boolean(data.active) : existing.active;
  const rawPassword = data.password !== undefined ? String(data.password) : '';

  if (rawPassword.trim() !== '') {
    if (rawPassword.length < 4) {
      const err = new Error('La contraseña debe tener al menos 4 caracteres');
      err.statusCode = 400;
      throw err;
    }
    const passwordHash = auth.hashPassword(rawPassword);
    const res = await pool.query(
      `UPDATE users
       SET display_name = $1, role = $2, active = $3, password_hash = $4
       WHERE id = $5
       RETURNING id, username, display_name, role, active, created_at, last_login_at`,
      [displayName, role, active, passwordHash, id]
    );
    return res.rows[0] || null;
  }

  const res = await pool.query(
    `UPDATE users
     SET display_name = $1, role = $2, active = $3
     WHERE id = $4
     RETURNING id, username, display_name, role, active, created_at, last_login_at`,
    [displayName, role, active, id]
  );
  return res.rows[0] || null;
}

async function updateUserLastLogin(id) {
  await pool.query('UPDATE users SET last_login_at = CURRENT_TIMESTAMP WHERE id = $1', [id]);
}

async function deleteUser(id) {
  return pool.query('DELETE FROM users WHERE id = $1', [id]);
}

// ------------------------------------------------------------------------------
// REGISTRO DE ACTIVIDAD (AUDITORÍA) - POSTGRESQL
// ------------------------------------------------------------------------------
async function logActivity({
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

  const res = await pool.query(
    `INSERT INTO activity_logs (user_id, username, display_name, action, entity_type, entity_id, summary, details)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING *`,
    [user_id, username, display_name, action, entity_type, entity_id, summary, detailsText]
  );
  return res.rows[0];
}

async function getActivityLogs(filters = {}) {
  let sql = `
    SELECT id, user_id, username, display_name, action, entity_type, entity_id, summary, details, created_at
    FROM activity_logs
    WHERE 1=1
  `;
  const params = [];

  if (filters.user_id) {
    params.push(parseInt(filters.user_id, 10));
    sql += ` AND user_id = $${params.length}`;
  }
  if (filters.entity_type) {
    params.push(filters.entity_type);
    sql += ` AND entity_type = $${params.length}`;
  }
  if (filters.action) {
    params.push(filters.action);
    sql += ` AND action = $${params.length}`;
  }
  if (filters.search) {
    params.push(`%${filters.search}%`);
    const pIdx = params.length;
    sql += ` AND (summary ILIKE $${pIdx} OR display_name ILIKE $${pIdx} OR username ILIKE $${pIdx})`;
  }

  let limit = parseInt(filters.limit, 10);
  if (Number.isNaN(limit) || limit <= 0) limit = 100;
  if (limit > 500) limit = 500;
  params.push(limit);
  sql += ` ORDER BY created_at DESC, id DESC LIMIT $${params.length}`;

  const logsRes = await pool.query(sql, params);
  const logs = logsRes.rows;

  return {
    logs,
    summary: {
      totalActions: logs.length
    }
  };
}

// Exportar funciones
module.exports = {
  pool,
  initDatabase,
  getDashboardMetrics,
  getAllBales,
  getBaleById,
  createBale,
  updateBale,
  deleteBale,
  unpackBaleGarments,
  getAllGarments,
  getGarmentById,
  createGarment,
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
