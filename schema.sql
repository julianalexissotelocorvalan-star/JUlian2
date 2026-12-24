-- ==============================================================================
-- SISTEMA DE GESTIÓN DE FARDOS DE ROPA USADA & BOUTIQUE VINTAGE
-- Esquema de Base de Datos Relacional SQLite (SQL Estándar)
-- ==============================================================================

PRAGMA foreign_keys = ON;

-- 1. TABLA DE FARDOS (Bales)
-- Registra los lotes/fardos adquiridos, desglosando todos sus costos y gastos asociados.
CREATE TABLE IF NOT EXISTS bales (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,                       -- Ej: 'FAR-2026-001'
    name TEXT NOT NULL,                              -- Ej: 'Fardo Chaquetas Vintage Denim USA'
    category TEXT NOT NULL,                          -- Ej: 'Abrigos & Chaquetas', 'Vestidos Seda', etc.
    supplier TEXT,                                   -- Proveedor o importadora
    origin_country TEXT DEFAULT 'Estados Unidos',   -- País de procedencia (USA, Corea, etc.)
    purchase_cost REAL NOT NULL DEFAULT 0.0,         -- Costo base de adquisición del fardo
    shipping_cost REAL NOT NULL DEFAULT 0.0,         -- Flete / Transporte internacional o local
    customs_cost REAL NOT NULL DEFAULT 0.0,          -- Aranceles aduaneros / Impuestos de importación
    other_expenses REAL NOT NULL DEFAULT 0.0,        -- Gastos adicionales (lavado, desinfección, perchas)
    total_cost REAL GENERATED ALWAYS AS (purchase_cost + shipping_cost + customs_cost + other_expenses) VIRTUAL,
    weight_kg REAL DEFAULT 0.0,                      -- Peso del fardo en kg
    estimated_pieces INTEGER DEFAULT 0,              -- Cantidad estimada según el proveedor
    actual_pieces INTEGER DEFAULT 0,                 -- Cantidad real de prendas útiles al abrirlo
    arrival_date TEXT NOT NULL,                      -- Fecha de recepción (YYYY-MM-DD)
    status TEXT NOT NULL DEFAULT 'recibido',         -- 'recibido', 'clasificando', 'abierto_activo', 'agotado'
    notes TEXT,                                      -- Observaciones sobre calidad, estado de las prendas
    created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- 2. TABLA DE PRENDAS / INVENTARIO (Garments)
-- Inventario individualizado de cada prenda con código único (SKU) vinculado a su fardo de origen.
CREATE TABLE IF NOT EXISTS garments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bale_id INTEGER,                                 -- Fardo de procedencia (FK opcional)
    sku TEXT NOT NULL UNIQUE,                        -- Código único (Ej: 'ROSA-0101', 'FAR1-TOP-002')
    name TEXT NOT NULL,                              -- Nombre descriptivo (Ej: 'Blazer Oversized Lana')
    category TEXT NOT NULL,                          -- 'Chaquetas', 'Vestidos', 'Tops', 'Jeans', 'Accesorios'
    brand TEXT DEFAULT 'Vintage / Sin Marca',        -- Marca de la prenda (Levi's, Zara, Polo, etc.)
    size TEXT DEFAULT 'M',                           -- Talle (XS, S, M, L, XL, Único, etc.)
    color TEXT,                                      -- Color predominante (Rosa pastel, Dorado, etc.)
    condition TEXT DEFAULT 'Excelente',              -- 'Premium / Nueva con etiqueta', 'Excelente', 'Muy Bueno', 'Con Detalle'
    cost_price REAL NOT NULL DEFAULT 0.0,            -- Costo unitario prorrateado o asignado
    sale_price REAL NOT NULL DEFAULT 0.0,            -- Precio de venta al público
    status TEXT NOT NULL DEFAULT 'disponible',       -- 'disponible', 'reservado', 'vendido', 'descarte_merma'
    barcode TEXT,                                    -- Código de barras generado para impresión
    notes TEXT,                                      -- Medidas, detalles de bordado, etc.
    created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    FOREIGN KEY (bale_id) REFERENCES bales(id) ON DELETE SET NULL
);

-- 3. TABLA DE CLIENTES (Customers)
-- Registro de clientas, contacto, usuario de redes sociales (TikTok/Instagram/WhatsApp) y dirección.
CREATE TABLE IF NOT EXISTS customers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,                              -- Nombre y apellido
    tiktok TEXT DEFAULT '',                          -- Usuario de TikTok (Ej: '@mili_tiktok')
    phone TEXT,                                      -- WhatsApp de contacto
    email TEXT,                                      -- Correo electrónico
    instagram TEXT,                                  -- Usuario de Instagram (Ej: '@sofia_vintage')
    city TEXT,                                       -- Ciudad / Localidad
    address TEXT,                                    -- Dirección de envío o entrega
    shipping_method TEXT DEFAULT '',                 -- 'Correo', 'Moto', 'Retira'
    notes TEXT,                                      -- Gustos, talles frecuentes, clienta frecuente
    updated_by_id INTEGER,
    updated_by_name TEXT,
    updated_at TEXT,
    created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- 4. TABLA DE VENTAS (Sales)
-- Cabecera de venta: código del vivo, flujo de cobro/envío y responsables.
CREATE TABLE IF NOT EXISTS sales (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    invoice_code TEXT NOT NULL UNIQUE,               -- Ej: 'VTA-2026-0001'
    item_code TEXT,                                  -- Código inventado en el vivo (Ej: 'V14', '105')
    customer_id INTEGER,                             -- Cliente asociado (FK opcional)
    sale_date TEXT NOT NULL,                         -- Fecha y hora (ISO o YYYY-MM-DD HH:MM)
    subtotal REAL NOT NULL DEFAULT 0.0,              -- Suma de prendas
    discount REAL NOT NULL DEFAULT 0.0,              -- Descuentos aplicados
    total_amount REAL NOT NULL DEFAULT 0.0,          -- Monto final neto de la venta
    workflow_status TEXT NOT NULL DEFAULT 'reservada', -- 'reservada', 'para_despachar', 'entregada', 'baja'
    payment_status TEXT NOT NULL DEFAULT 'pendiente',  -- 'pagado', 'pendiente', 'seña_anticipo', 'baja'
    amount_paid REAL NOT NULL DEFAULT 0.0,           -- Monto efectivamente cobrado hasta la fecha
    payment_method TEXT DEFAULT 'Transferencia',     -- 'Efectivo', 'Transferencia', 'Mercado Pago', etc.
    delivery_status TEXT DEFAULT 'Pendiente',        -- 'Pendiente', 'Enviado', 'Entregado'
    notes TEXT,                                      -- Observaciones
    created_by_id INTEGER,
    created_by_name TEXT,
    paid_by_id INTEGER,
    paid_by_name TEXT,
    paid_at TEXT,
    shipped_by_id INTEGER,
    shipped_by_name TEXT,
    shipped_at TEXT,
    cancelled_by_id INTEGER,
    cancelled_by_name TEXT,
    cancelled_at TEXT,
    created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL
);

-- 5. TABLA DE DETALLE DE VENTA (Sale Items)
-- Relación de prendas vendidas en cada transacción para cálculo exacto de ingresos y márgenes de ganancia.
CREATE TABLE IF NOT EXISTS sale_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sale_id INTEGER NOT NULL,
    garment_id INTEGER NOT NULL,
    unit_price REAL NOT NULL,                        -- Precio al que se vendió
    unit_cost REAL NOT NULL,                         -- Costo que tenía la prenda (para ROI histórico)
    profit REAL GENERATED ALWAYS AS (unit_price - unit_cost) VIRTUAL,
    FOREIGN KEY (sale_id) REFERENCES sales(id) ON DELETE CASCADE,
    FOREIGN KEY (garment_id) REFERENCES garments(id) ON DELETE RESTRICT
);

-- 6. TABLA DE GASTOS GENERALES (Expenses)
-- Gastos operativos ajenos a un fardo directo (ej: bolsas boutique rosa gold, publicidad, insumos).
CREATE TABLE IF NOT EXISTS expenses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    category TEXT NOT NULL,                          -- 'Publicidad & Redes', 'Packaging & Etiquetas', 'Alquiler / Showroom', 'Insumos'
    description TEXT NOT NULL,
    amount REAL NOT NULL,
    expense_date TEXT NOT NULL,
    notes TEXT,
    created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- 7. TABLA DE USUARIOS
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'vendedora',
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    last_login_at TEXT
);

-- 8. TABLA DE REGISTRO DE ACTIVIDAD (AUDITORÍA)
CREATE TABLE IF NOT EXISTS activity_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    username TEXT NOT NULL,
    display_name TEXT NOT NULL,
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id INTEGER,
    summary TEXT NOT NULL,
    details TEXT,
    created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
);

-- Índices para optimizar búsquedas y reportes
CREATE INDEX IF NOT EXISTS idx_garments_bale ON garments(bale_id);
CREATE INDEX IF NOT EXISTS idx_garments_sku ON garments(sku);
CREATE INDEX IF NOT EXISTS idx_garments_status ON garments(status);
CREATE INDEX IF NOT EXISTS idx_sales_date ON sales(sale_date);
CREATE INDEX IF NOT EXISTS idx_sales_customer ON sales(customer_id);
CREATE INDEX IF NOT EXISTS idx_sale_items_sale ON sale_items(sale_id);
CREATE INDEX IF NOT EXISTS idx_sale_items_garment ON sale_items(garment_id);
CREATE INDEX IF NOT EXISTS idx_activity_created ON activity_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_user ON activity_logs(user_id);
CREATE INDEX IF NOT EXISTS idx_activity_entity ON activity_logs(entity_type);
