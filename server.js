// ==============================================================================
// SERVIDOR WEB HTTP & REST API (NATIVO NODE.JS)
// Compatible con Vercel Serverless + Neon PostgreSQL y ejecución local con SQLite
// ==============================================================================

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

// Cargar variables de entorno desde .env antes de requerir db
const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  if (typeof process.loadEnvFile === 'function') {
    try {
      process.loadEnvFile(envPath);
    } catch (_) {}
  } else {
    try {
      const lines = fs.readFileSync(envPath, 'utf-8').split('\n');
      for (const line of lines) {
        const match = line.match(/^\s*([\w.-]+)\s*=\s*(.*)?\s*$/);
        if (match) {
          const key = match[1];
          let val = (match[2] || '').trim();
          if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
            val = val.slice(1, -1);
          }
          if (!process.env[key]) {
            process.env[key] = val;
          }
        }
      }
    } catch (_) {}
  }
}

const db = require('./db.js');
const auth = require('./auth.js');

// Inicialización perezosa cacheada (segura para cold starts de Vercel Serverless)
let dbInitPromise = null;
function ensureDbInitialized() {
  if (!dbInitPromise) {
    dbInitPromise = Promise.resolve(db.initDatabase()).catch(err => {
      dbInitPromise = null;
      throw err;
    });
  }
  return dbInitPromise;
}

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const USERNAME_REGEX = /^[a-z0-9._-]{3,30}$/i;

// Tipos MIME soportados para archivos estáticos
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};

// Utilidad para responder en formato JSON (sin CORS wildcard junto a cookies)
function sendJSON(res, statusCode, data, extraHeaders = {}) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end(JSON.stringify(data));
}

// Utilidad para formatear montos en resúmenes de actividad
function formatMoneyText(value) {
  return '$' + Number(value || 0).toLocaleString('es-AR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

// Utilidad para parsear el cuerpo JSON de peticiones POST/PUT
function parseRequestBody(req) {
  return new Promise((resolve, reject) => {
    // Si la plataforma (ej. Vercel) ya parseó el body
    if (req.body !== undefined && req.body !== null) {
      if (typeof req.body === 'object') return resolve(req.body);
      try {
        return resolve(JSON.parse(req.body));
      } catch (err) {
        const parseErr = new Error('JSON malformado en la petición');
        parseErr.statusCode = 400;
        return reject(parseErr);
      }
    }

    const MAX_BODY_BYTES = 5 * 1024 * 1024; // Límite de 5MB
    let settled = false;
    let totalBytes = 0;
    const chunks = [];

    req.on('data', chunk => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > MAX_BODY_BYTES) {
        settled = true;
        const sizeErr = new Error('La petición supera el tamaño máximo permitido.');
        sizeErr.statusCode = 413;
        try { req.destroy(); } catch (_) {}
        return reject(sizeErr);
      }
      chunks.push(buf);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      const body = Buffer.concat(chunks).toString('utf-8');
      if (!body.trim()) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch (err) {
        const parseErr = new Error('JSON malformado en la petición');
        parseErr.statusCode = 400;
        reject(parseErr);
      }
    });
    req.on('error', err => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

// Protección básica contra fuerza bruta en login (en memoria por IP + usuario)
const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const LOGIN_MAX_FAILURES = 8;
const loginAttempts = new Map();

function getClientIp(req) {
  const fwd = String((req && req.headers && req.headers['x-forwarded-for']) || '')
    .split(',')[0]
    .trim();
  return fwd || (req && req.socket && req.socket.remoteAddress) || 'unknown';
}

function getLoginAttemptKey(req, username) {
  return `${getClientIp(req)}::${String(username || '').trim().toLowerCase()}`;
}

function cleanupLoginAttempts(now = Date.now()) {
  if (loginAttempts.size <= 500) return;
  for (const [k, entry] of loginAttempts.entries()) {
    if (now - entry.firstAt > LOGIN_WINDOW_MS) {
      loginAttempts.delete(k);
    }
  }
}

function isLoginRateLimited(key, now = Date.now()) {
  const entry = loginAttempts.get(key);
  if (!entry) return false;
  if (now - entry.firstAt > LOGIN_WINDOW_MS) {
    loginAttempts.delete(key);
    return false;
  }
  return entry.count >= LOGIN_MAX_FAILURES;
}

function recordLoginFailure(key, now = Date.now()) {
  cleanupLoginAttempts(now);
  const entry = loginAttempts.get(key);
  if (!entry || now - entry.firstAt > LOGIN_WINDOW_MS) {
    loginAttempts.set(key, { count: 1, firstAt: now });
  } else {
    entry.count += 1;
  }
}

function clearLoginFailures(key) {
  loginAttempts.delete(key);
}

// Helper RBAC: exigir rol administradora
function requireAdmin(currentUser, res) {
  if (!currentUser || currentUser.role !== 'admin') {
    sendJSON(res, 403, {
      success: false,
      error: 'Solo una administradora puede realizar esta acción.'
    });
    return false;
  }
  return true;
}

function validateNonNegativeFinite(value, label) {
  if (value === undefined || value === null || value === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) {
    return `${label} debe ser un número válido mayor o igual a 0.`;
  }
  return null;
}

// Resolver usuaria autenticada desde cookie de sesión
async function getAuthenticatedUser(req) {
  const cookies = auth.parseCookies(req.headers.cookie || '');
  const token = cookies[auth.COOKIE_NAME];
  if (!token) return null;

  const payload = auth.verifySessionToken(token);
  if (!payload) return null;

  const user = await db.getUserById(payload.uid);
  if (!user || !user.active) return null;
  return user;
}

// Registrar una acción en la bitácora sin interrumpir la operación principal si falla
async function recordActivity(user, action, entityType, entityId, summary, details = null) {
  try {
    await db.logActivity({
      user_id: user ? user.id : null,
      username: user ? user.username : 'sistema',
      display_name: user ? user.display_name : 'Sistema',
      action,
      entity_type: entityType,
      entity_id: entityId !== undefined && entityId !== null ? Number(entityId) : null,
      summary,
      details
    });
  } catch (err) {
    console.error('Error registrando actividad:', err);
  }
}

// Servir archivos estáticos
function serveStaticFile(req, res, pathname) {
  let safePath = pathname === '/' ? '/index.html' : pathname;
  // Prevenir Directory Traversal
  safePath = path.normalize(safePath).replace(/^(\.\.[\/\\])+/, '');
  const filePath = path.join(PUBLIC_DIR, safePath);

  fs.stat(filePath, (err, stats) => {
    if (err || !stats.isFile()) {
      // Si no existe, servir index.html para soportar rutas SPA
      const indexPath = path.join(PUBLIC_DIR, 'index.html');
      fs.readFile(indexPath, (readErr, content) => {
        if (readErr) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('404 Recurso no encontrado');
        } else {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(content);
        }
      });
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';

    fs.readFile(filePath, (readErr, content) => {
      if (readErr) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('500 Error de lectura de archivo');
      } else {
        res.writeHead(200, {
          'Content-Type': contentType,
          'Cache-Control': 'no-cache'
        });
        res.end(content);
      }
    });
  });
}

// Validar nombre de usuario, nombre visible y contraseña
function validateNewUserFields(body, requirePassword = true) {
  const username = String(body.username || '').trim().toLowerCase();
  const displayName = String(body.display_name || '').trim();
  const password = String(body.password || '');

  if (!USERNAME_REGEX.test(username)) {
    return 'El usuario debe tener entre 3 y 30 caracteres (letras, números, punto, guión o guión bajo).';
  }
  if (displayName.length < 2) {
    return 'Ingresá un nombre visible de al menos 2 caracteres.';
  }
  if (requirePassword && password.length < 4) {
    return 'La contraseña debe tener al menos 4 caracteres.';
  }
  if (!requirePassword && password.trim() !== '' && password.length < 4) {
    return 'La nueva contraseña debe tener al menos 4 caracteres.';
  }
  return null;
}

// Router principal del servidor
async function handleRequest(req, res) {
  // Parsear req.url primero para no perder query params en Vercel rewrites
  const reqUrl = new URL(req.url || '/', 'http://localhost');
  let pathname = reqUrl.pathname;

  // Resolver ruta real cuando Vercel reescribe /api/(.*) hacia /api/index.js?__path=$1
  if (pathname === '/api/index.js' || pathname === '/api/index' || pathname === '/api') {
    const subpath = reqUrl.searchParams.get('__path')
      || reqUrl.searchParams.get('path')
      || (req.query && (req.query.__path || req.query.path));
    if (subpath) {
      const cleanSubpath = String(subpath).replace(/^\/+/, '');
      pathname = `/api/${cleanSubpath}`;
    } else if (req.headers['x-forwarded-uri']) {
      try {
        const forwardedUrl = new URL(req.headers['x-forwarded-uri'], 'http://localhost');
        pathname = forwardedUrl.pathname;
      } catch (_) {}
    }
  }

  const method = req.method;
  const queryParams = Object.fromEntries(reqUrl.searchParams.entries());
  if (req.query && typeof req.query === 'object') {
    for (const [key, value] of Object.entries(req.query)) {
      if (queryParams[key] === undefined && value !== undefined) {
        queryParams[key] = Array.isArray(value) ? value[0] : String(value);
      }
    }
  }
  delete queryParams.__path;
  delete queryParams.path;

  if (method === 'OPTIONS') {
    res.writeHead(204, {
      'Allow': 'GET, POST, PUT, DELETE, OPTIONS'
    });
    res.end();
    return;
  }

  // Rutas de API REST
  if (pathname.startsWith('/api/') || pathname === '/api') {
    try {
      await ensureDbInitialized();
      const secureCookie = auth.isSecureRequest(req);

      // ------------------------------------------------------------------------
      // 0. AUTENTICACIÓN (PÚBLICAS)
      // ------------------------------------------------------------------------
      if (pathname === '/api/auth/status' && method === 'GET') {
        const usersCount = await db.countUsers();
        const user = await getAuthenticatedUser(req);
        return sendJSON(res, 200, {
          success: true,
          data: {
            needsSetup: usersCount === 0,
            authenticated: Boolean(user),
            user
          }
        });
      }

      if (pathname === '/api/auth/setup' && method === 'POST') {
        const body = await parseRequestBody(req);
        const validationError = validateNewUserFields(body, true);
        if (validationError) {
          return sendJSON(res, 400, { success: false, error: validationError });
        }

        const adminUser = await db.createInitialAdmin({
          username: body.username,
          display_name: body.display_name,
          password: body.password
        });
        await db.updateUserLastLogin(adminUser.id);
        await recordActivity(
          adminUser,
          'crear',
          'sesion',
          adminUser.id,
          `Configuró la cuenta administradora inicial (@${adminUser.username})`
        );

        const token = auth.createSessionToken(adminUser);
        return sendJSON(
          res,
          201,
          { success: true, data: { user: adminUser } },
          { 'Set-Cookie': auth.buildSessionCookie(token, secureCookie) }
        );
      }

      if (pathname === '/api/auth/login' && method === 'POST') {
        const body = await parseRequestBody(req);
        const username = String(body.username || '').trim().toLowerCase();
        const password = String(body.password || '');

        if (!username || !password) {
          return sendJSON(res, 400, { success: false, error: 'Ingresá tu usuario y contraseña.' });
        }

        const attemptKey = getLoginAttemptKey(req, username);
        if (isLoginRateLimited(attemptKey)) {
          return sendJSON(res, 429, {
            success: false,
            error: 'Demasiados intentos fallidos. Esperá unos minutos y volvé a probar.'
          });
        }

        const userRow = await db.getUserByUsername(username);
        if (!userRow) {
          recordLoginFailure(attemptKey);
          await new Promise(r => setTimeout(r, 300));
          return sendJSON(res, 401, { success: false, error: 'Usuario o contraseña incorrectos.' });
        }
        if (!userRow.active) {
          recordLoginFailure(attemptKey);
          await new Promise(r => setTimeout(r, 300));
          return sendJSON(res, 403, {
            success: false,
            error: 'Tu usuario está desactivado. Pedile acceso a una administradora.'
          });
        }
        if (!auth.verifyPassword(password, userRow.password_hash)) {
          recordLoginFailure(attemptKey);
          await new Promise(r => setTimeout(r, 300));
          return sendJSON(res, 401, { success: false, error: 'Usuario o contraseña incorrectos.' });
        }

        clearLoginFailures(attemptKey);
        await db.updateUserLastLogin(userRow.id);
        const safeUser = await db.getUserById(userRow.id);
        await recordActivity(safeUser, 'login', 'sesion', safeUser.id, 'Inició sesión');

        const token = auth.createSessionToken(safeUser);
        return sendJSON(
          res,
          200,
          { success: true, data: { user: safeUser } },
          { 'Set-Cookie': auth.buildSessionCookie(token, secureCookie) }
        );
      }

      if (pathname === '/api/auth/logout' && method === 'POST') {
        const current = await getAuthenticatedUser(req);
        if (current) {
          await recordActivity(current, 'logout', 'sesion', current.id, 'Cerró sesión');
        }
        return sendJSON(
          res,
          200,
          { success: true, message: 'Sesión cerrada' },
          { 'Set-Cookie': auth.buildClearSessionCookie(secureCookie) }
        );
      }

      // ------------------------------------------------------------------------
      // MIDDLEWARE: TODAS LAS DEMÁS RUTAS REQUIEREN SESIÓN ACTIVA
      // ------------------------------------------------------------------------
      const currentUser = await getAuthenticatedUser(req);
      if (!currentUser) {
        return sendJSON(res, 401, {
          success: false,
          error: 'Iniciá sesión para continuar',
          code: 'AUTH_REQUIRED'
        });
      }

      // ------------------------------------------------------------------------
      // 1. MÉTRICAS FINANCIERAS Y DASHBOARD (SOLO ADMINISTRADORAS)
      // ------------------------------------------------------------------------
      if (pathname === '/api/metrics' && method === 'GET') {
        if (!requireAdmin(currentUser, res)) return;
        const metrics = await db.getDashboardMetrics();
        return sendJSON(res, 200, { success: true, data: metrics });
      }

      // ------------------------------------------------------------------------
      // 2. FARDOS (Bales)
      // ------------------------------------------------------------------------
      if (pathname === '/api/bales' && method === 'GET') {
        const bales = await db.getAllBales();
        return sendJSON(res, 200, { success: true, data: bales });
      }

      const baleMatch = pathname.match(/^\/api\/bales\/(\d+)$/);
      if (baleMatch && method === 'GET') {
        const bale = await db.getBaleById(parseInt(baleMatch[1], 10));
        if (!bale) return sendJSON(res, 404, { success: false, error: 'Fardo no encontrado' });
        return sendJSON(res, 200, { success: true, data: bale });
      }

      if (pathname === '/api/bales' && method === 'POST') {
        if (!requireAdmin(currentUser, res)) return;
        const body = await parseRequestBody(req);
        const cleanName = String(body.name || '').trim();
        if (!cleanName) {
          return sendJSON(res, 400, { success: false, error: 'Ingresá un nombre para el fardo.' });
        }
        const costErr = validateNonNegativeFinite(body.purchase_cost, 'El costo del fardo')
          || validateNonNegativeFinite(body.shipping_cost, 'El envío')
          || validateNonNegativeFinite(body.customs_cost, 'Aduana')
          || validateNonNegativeFinite(body.other_expenses, 'Otros gastos');
        if (costErr) {
          return sendJSON(res, 400, { success: false, error: costErr });
        }
        const newBale = await db.createBale({ ...body, name: cleanName });
        await recordActivity(
          currentUser,
          'crear',
          'fardo',
          newBale ? newBale.id : null,
          `Cargó el fardo "${newBale.name}" (${newBale.code}) por ${formatMoneyText(newBale.calculated_total_cost || newBale.purchase_cost)}`,
          { code: newBale.code, category: newBale.category }
        );
        return sendJSON(res, 201, { success: true, data: newBale });
      }

      if (baleMatch && method === 'PUT') {
        if (!requireAdmin(currentUser, res)) return;
        const baleId = parseInt(baleMatch[1], 10);
        const body = await parseRequestBody(req);
        if (body.name !== undefined && !String(body.name || '').trim()) {
          return sendJSON(res, 400, { success: false, error: 'El nombre del fardo no puede estar vacío.' });
        }
        const costErr = validateNonNegativeFinite(body.purchase_cost, 'El costo del fardo')
          || validateNonNegativeFinite(body.shipping_cost, 'El envío')
          || validateNonNegativeFinite(body.customs_cost, 'Aduana')
          || validateNonNegativeFinite(body.other_expenses, 'Otros gastos');
        if (costErr) {
          return sendJSON(res, 400, { success: false, error: costErr });
        }
        const payload = body.name !== undefined ? { ...body, name: String(body.name).trim() } : body;
        const updated = await db.updateBale(baleId, payload);
        if (!updated) return sendJSON(res, 404, { success: false, error: 'Fardo no encontrado' });
        await recordActivity(
          currentUser,
          'editar',
          'fardo',
          updated.id,
          `Modificó el fardo "${updated.name}" (${updated.code})`,
          { status: updated.status }
        );
        return sendJSON(res, 200, { success: true, data: updated });
      }

      if (baleMatch && method === 'DELETE') {
        if (!requireAdmin(currentUser, res)) return;
        const baleId = parseInt(baleMatch[1], 10);
        const existing = await db.getBaleById(baleId);
        await db.deleteBale(baleId);
        await recordActivity(
          currentUser,
          'eliminar',
          'fardo',
          baleId,
          existing
            ? `Borró el fardo "${existing.name}" (${existing.code})`
            : `Borró el fardo #${baleId}`
        );
        return sendJSON(res, 200, { success: true, message: 'Fardo eliminado correctamente' });
      }

      // Desempacar fardo (crear prendas en lote)
      const unpackMatch = pathname.match(/^\/api\/bales\/(\d+)\/unpack$/);
      if (unpackMatch && method === 'POST') {
        if (!requireAdmin(currentUser, res)) return;
        const baleId = parseInt(unpackMatch[1], 10);
        const existing = await db.getBaleById(baleId);
        const body = await parseRequestBody(req);
        const count = parseInt(body.count ?? 20, 10);
        if (!Number.isInteger(count) || count < 1 || count > 500) {
          return sendJSON(res, 400, { success: false, error: 'La cantidad de prendas debe estar entre 1 y 500.' });
        }
        const priceErr = validateNonNegativeFinite(body.default_price, 'El precio por defecto');
        if (priceErr) {
          return sendJSON(res, 400, { success: false, error: priceErr });
        }
        const result = await db.unpackBaleGarments(
          baleId,
          count,
          body.category,
          Number(body.default_price || 0)
        );
        await recordActivity(
          currentUser,
          'desempacar',
          'fardo',
          baleId,
          existing
            ? `Desempacó ${count} prendas del fardo "${existing.name}" (${existing.code})`
            : `Desempacó ${count} prendas del fardo #${baleId}`,
          { count, category: body.category || (existing && existing.category) }
        );
        return sendJSON(res, 200, { success: true, data: result });
      }

      // ------------------------------------------------------------------------
      // 3. PRENDAS / INVENTARIO (Garments)
      // ------------------------------------------------------------------------
      if (pathname === '/api/garments' && method === 'GET') {
        const garments = await db.getAllGarments(queryParams);
        return sendJSON(res, 200, { success: true, data: garments });
      }

      const garmentMatch = pathname.match(/^\/api\/garments\/(\d+)$/);
      if (garmentMatch && method === 'GET') {
        const garment = await db.getGarmentById(parseInt(garmentMatch[1], 10));
        if (!garment) return sendJSON(res, 404, { success: false, error: 'Prenda no encontrada' });
        return sendJSON(res, 200, { success: true, data: garment });
      }

      if (pathname === '/api/garments' && method === 'POST') {
        const body = await parseRequestBody(req);
        const newGarment = await db.createGarment(body);
        await recordActivity(
          currentUser,
          'crear',
          'prenda',
          newGarment ? newGarment.id : null,
          `Cargó la prenda "${newGarment.name}" (${newGarment.sku}) a ${formatMoneyText(newGarment.sale_price)}`,
          { sku: newGarment.sku, category: newGarment.category }
        );
        return sendJSON(res, 201, { success: true, data: newGarment });
      }

      if (garmentMatch && method === 'PUT') {
        const garmentId = parseInt(garmentMatch[1], 10);
        const body = await parseRequestBody(req);
        const updated = await db.updateGarment(garmentId, body);
        if (!updated) return sendJSON(res, 404, { success: false, error: 'Prenda no encontrada' });
        await recordActivity(
          currentUser,
          'editar',
          'prenda',
          updated.id,
          `Modificó la prenda "${updated.name}" (${updated.sku}) - ${formatMoneyText(updated.sale_price)}`,
          { status: updated.status }
        );
        return sendJSON(res, 200, { success: true, data: updated });
      }

      if (garmentMatch && method === 'DELETE') {
        const garmentId = parseInt(garmentMatch[1], 10);
        const existing = await db.getGarmentById(garmentId);
        await db.deleteGarment(garmentId);
        await recordActivity(
          currentUser,
          'eliminar',
          'prenda',
          garmentId,
          existing
            ? `Borró la prenda "${existing.name}" (${existing.sku})`
            : `Borró la prenda #${garmentId}`
        );
        return sendJSON(res, 200, { success: true, message: 'Prenda eliminada correctamente' });
      }

      // ------------------------------------------------------------------------
      // 4. CLIENTAS (Customers)
      // ------------------------------------------------------------------------
      if (pathname === '/api/customers' && method === 'GET') {
        const customers = await db.getAllCustomers();
        return sendJSON(res, 200, { success: true, data: customers });
      }

      if (pathname === '/api/customers' && method === 'POST') {
        const body = await parseRequestBody(req);
        if (!String(body.name || '').trim()) {
          return sendJSON(res, 400, { success: false, error: 'Ingresá el nombre de la clienta.' });
        }
        const newCustomer = await db.createCustomer(body, currentUser);
        await recordActivity(
          currentUser,
          'crear',
          'clienta',
          newCustomer ? newCustomer.id : null,
          `Agregó a la clienta "${newCustomer.name}"${newCustomer.tiktok ? ` (${newCustomer.tiktok})` : ''}`
        );
        return sendJSON(res, 201, { success: true, data: newCustomer });
      }

      if (pathname === '/api/customers/merge' && method === 'POST') {
        const body = await parseRequestBody(req);
        const result = await db.mergeCustomers(body.source_id, body.target_id, currentUser);
        await recordActivity(
          currentUser,
          'editar',
          'clienta',
          result.target ? result.target.id : null,
          `Unificó la ficha "${result.mergedSourceName}" dentro de "${result.target.name}" (${result.movedSalesCount} prenda${result.movedSalesCount === 1 ? '' : 's'} movida${result.movedSalesCount === 1 ? '' : 's'})`,
          { source_id: Number(body.source_id), target_id: Number(body.target_id), moved_sales: result.movedSalesCount }
        );
        return sendJSON(res, 200, { success: true, data: result });
      }

      const customerMatch = pathname.match(/^\/api\/customers\/(\d+)$/);
      if (customerMatch && method === 'PUT') {
        const customerId = parseInt(customerMatch[1], 10);
        const body = await parseRequestBody(req);
        if (body.name !== undefined && !String(body.name || '').trim()) {
          return sendJSON(res, 400, { success: false, error: 'El nombre de la clienta no puede estar vacío.' });
        }
        const updated = await db.updateCustomer(customerId, body, currentUser);
        if (!updated) return sendJSON(res, 404, { success: false, error: 'Clienta no encontrada' });
        await recordActivity(
          currentUser,
          'editar',
          'clienta',
          updated.id,
          `Actualizó los datos de "${updated.name}"${updated.shipping_method ? ` · envío: ${updated.shipping_method}` : ''}`
        );
        return sendJSON(res, 200, { success: true, data: updated });
      }

      if (customerMatch && method === 'DELETE') {
        if (!requireAdmin(currentUser, res)) return;
        const customerId = parseInt(customerMatch[1], 10);
        const existing = await db.getCustomerById(customerId);
        if (!existing) return sendJSON(res, 404, { success: false, error: 'Clienta no encontrada' });
        const salesCount = await db.countCustomerSales(customerId);
        if (salesCount > 0) {
          return sendJSON(res, 400, {
            success: false,
            error: "Esta clienta tiene ventas registradas. Si está duplicada, usá 'Unificar' para no perder sus prendas."
          });
        }
        await db.deleteCustomer(customerId);
        await recordActivity(
          currentUser,
          'eliminar',
          'clienta',
          customerId,
          `Borró a la clienta "${existing.name}"`
        );
        return sendJSON(res, 200, { success: true, message: 'Cliente eliminado correctamente' });
      }

      // ------------------------------------------------------------------------
      // 5. VENTAS (Sales)
      // ------------------------------------------------------------------------
      if (pathname === '/api/sales' && method === 'GET') {
        const sales = await db.getAllSales();
        return sendJSON(res, 200, { success: true, data: sales });
      }

      const saleMatch = pathname.match(/^\/api\/sales\/(\d+)$/);
      if (saleMatch && method === 'GET') {
        const sale = await db.getSaleById(parseInt(saleMatch[1], 10));
        if (!sale) return sendJSON(res, 404, { success: false, error: 'Venta no encontrada' });
        return sendJSON(res, 200, { success: true, data: sale });
      }

      if (pathname === '/api/sales' && method === 'POST') {
        const body = await parseRequestBody(req);
        const newSale = await db.createSale(body, currentUser);
        const customerLabel = newSale.customer_name || newSale.customer_tiktok || 'Mostrador';
        const codeLabel = newSale.item_code || newSale.invoice_code;
        const statusLabel = newSale.workflow_status === 'para_despachar' ? 'pagada en el acto' : 'reservada (falta pagar)';
        await recordActivity(
          currentUser,
          'anotar_venta',
          'venta',
          newSale.id,
          `Anotó venta ${codeLabel} por ${formatMoneyText(newSale.total_amount)} para ${customerLabel} (${statusLabel})`,
          { item_code: newSale.item_code, workflow_status: newSale.workflow_status }
        );
        return sendJSON(res, 201, { success: true, data: newSale });
      }

      if (pathname === '/api/sales/pay-batch' && method === 'POST') {
        const body = await parseRequestBody(req);
        const paidRows = await db.paySalesBatch(body.sale_ids, currentUser);
        const totalAmount = paidRows.reduce((sum, r) => sum + Number(r.total_amount || 0), 0);
        if (paidRows.length > 0) {
          const codes = paidRows.map(r => r.item_code || `#${r.id}`).join(', ');
          const buyerLabel = String(body.customer_label || '').trim();
          await recordActivity(
            currentUser,
            'cobrar',
            'venta',
            paidRows[0].id,
            `Cobró ${paidRows.length} prenda${paidRows.length === 1 ? '' : 's'}${buyerLabel ? ` de ${buyerLabel}` : ''} (${formatMoneyText(totalAmount)}${codes ? `: ${codes}` : ''})`,
            { sale_ids: paidRows.map(r => r.id), total_amount: totalAmount }
          );
        }
        return sendJSON(res, 200, {
          success: true,
          data: {
            count: paidRows.length,
            alreadyProcessed: paidRows.length === 0,
            total_amount: totalAmount,
            sales: paidRows
          }
        });
      }

      if (pathname === '/api/sales/ship-batch' && method === 'POST') {
        const body = await parseRequestBody(req);
        const shippedRows = await db.shipSalesBatch(body.sale_ids, currentUser);
        if (shippedRows.length > 0) {
          const codes = shippedRows.map(r => r.item_code || `#${r.id}`).join(', ');
          const buyerLabel = String(body.customer_label || '').trim();
          await recordActivity(
            currentUser,
            'despachar',
            'venta',
            shippedRows[0].id,
            `Despachó paquete${buyerLabel ? ` de ${buyerLabel}` : ''} (${shippedRows.length} prenda${shippedRows.length === 1 ? '' : 's'}${codes ? `: ${codes}` : ''})`,
            { sale_ids: shippedRows.map(r => r.id) }
          );
        }
        return sendJSON(res, 200, {
          success: true,
          data: {
            count: shippedRows.length,
            alreadyProcessed: shippedRows.length === 0,
            sales: shippedRows
          }
        });
      }

      if (saleMatch && method === 'PUT') {
        const saleId = parseInt(saleMatch[1], 10);
        const body = await parseRequestBody(req);
        const updated = await db.updateSaleDetails(saleId, body, currentUser);
        if (!updated) return sendJSON(res, 404, { success: false, error: 'Venta no encontrada' });
        const codeLabel = updated.item_code || updated.invoice_code;
        await recordActivity(
          currentUser,
          'editar',
          'venta',
          updated.id,
          `Corrigió la venta ${codeLabel} (${formatMoneyText(updated.total_amount)} - ${updated.customer_name || 'Mostrador'})`
        );
        return sendJSON(res, 200, { success: true, data: updated });
      }

      const statusMatch = pathname.match(/^\/api\/sales\/(\d+)\/status$/);
      if (statusMatch && method === 'PUT') {
        const saleId = parseInt(statusMatch[1], 10);
        const body = await parseRequestBody(req);
        const nextStatus = String(body.status || '').trim();
        if (!['reservada', 'para_despachar', 'entregada', 'baja'].includes(nextStatus)) {
          return sendJSON(res, 400, { success: false, error: 'Estado de venta inválido.' });
        }
        const updated = await db.updateSaleWorkflowStatus(saleId, nextStatus, currentUser);
        if (!updated) return sendJSON(res, 404, { success: false, error: 'Venta no encontrada' });

        const codeLabel = updated.item_code || updated.invoice_code;
        const customerLabel = updated.customer_name || 'Mostrador';
        const actionMap = {
          para_despachar: { action: 'cobrar', text: `Marcó como pagada la venta ${codeLabel} de ${customerLabel} (${formatMoneyText(updated.total_amount)})` },
          entregada: { action: 'despachar', text: `Marcó como enviada la venta ${codeLabel} de ${customerLabel}` },
          baja: { action: 'baja', text: `Dio de baja la venta ${codeLabel} de ${customerLabel}` },
          reservada: { action: 'editar', text: `Volvió a "Falta pagar" la venta ${codeLabel} de ${customerLabel}` }
        };
        const meta = actionMap[nextStatus];
        await recordActivity(currentUser, meta.action, 'venta', updated.id, meta.text, { workflow_status: nextStatus });
        return sendJSON(res, 200, { success: true, data: updated });
      }

      const paymentMatch = pathname.match(/^\/api\/sales\/(\d+)\/payment$/);
      if (paymentMatch && method === 'PUT') {
        const saleId = parseInt(paymentMatch[1], 10);
        const body = await parseRequestBody(req);
        const updated = await db.updateSalePayment(saleId, body.payment_status, body.amount_paid, currentUser);
        if (!updated) return sendJSON(res, 404, { success: false, error: 'Venta no encontrada' });
        const codeLabel = updated.item_code || updated.invoice_code;
        await recordActivity(
          currentUser,
          body.payment_status === 'pagado' ? 'cobrar' : 'actualizar_pago',
          'venta',
          updated.id,
          body.payment_status === 'pagado'
            ? `Marcó como pagada la venta ${codeLabel} (${formatMoneyText(updated.total_amount)})`
            : `Actualizó pago de ${codeLabel}: ${updated.payment_status} (${formatMoneyText(updated.amount_paid)})`,
          { payment_status: updated.payment_status, amount_paid: Number(updated.amount_paid) }
        );
        return sendJSON(res, 200, { success: true, data: updated });
      }

      // ------------------------------------------------------------------------
      // 6. GASTOS GENERALES (Expenses - SOLO ADMINISTRADORAS)
      // ------------------------------------------------------------------------
      if (pathname === '/api/expenses' || pathname.startsWith('/api/expenses/')) {
        if (!requireAdmin(currentUser, res)) return;
      }

      if (pathname === '/api/expenses' && method === 'GET') {
        const expenses = await db.getAllExpenses();
        return sendJSON(res, 200, { success: true, data: expenses });
      }

      if (pathname === '/api/expenses' && method === 'POST') {
        const body = await parseRequestBody(req);
        const amountErr = validateNonNegativeFinite(body.amount, 'El monto');
        if (amountErr) {
          return sendJSON(res, 400, { success: false, error: amountErr });
        }
        const newExpense = await db.createExpense(body);
        await recordActivity(
          currentUser,
          'crear',
          'gasto',
          newExpense ? newExpense.id : null,
          `Registró gasto "${newExpense.description}" por ${formatMoneyText(newExpense.amount)}`,
          { category: newExpense.category }
        );
        return sendJSON(res, 201, { success: true, data: newExpense });
      }

      const expenseMatch = pathname.match(/^\/api\/expenses\/(\d+)$/);
      if (expenseMatch && method === 'DELETE') {
        const expenseId = parseInt(expenseMatch[1], 10);
        const existing = await db.getExpenseById(expenseId);
        await db.deleteExpense(expenseId);
        await recordActivity(
          currentUser,
          'eliminar',
          'gasto',
          expenseId,
          existing
            ? `Borró el gasto "${existing.description}" (${formatMoneyText(existing.amount)})`
            : `Borró el gasto #${expenseId}`
        );
        return sendJSON(res, 200, { success: true, message: 'Gasto eliminado' });
      }

      // ------------------------------------------------------------------------
      // 7. GESTIÓN DE USUARIOS Y ACTIVIDAD (SOLO ADMINISTRADORAS)
      // ------------------------------------------------------------------------
      if (pathname === '/api/users' || pathname.startsWith('/api/users/') || pathname === '/api/activity') {
        if (currentUser.role !== 'admin') {
          return sendJSON(res, 403, {
            success: false,
            error: 'Solo una administradora puede ver o gestionar esta sección.'
          });
        }

        if (pathname === '/api/users' && method === 'GET') {
          const users = await db.getAllUsers();
          return sendJSON(res, 200, { success: true, data: users });
        }

        if (pathname === '/api/users' && method === 'POST') {
          const body = await parseRequestBody(req);
          const validationError = validateNewUserFields(body, true);
          if (validationError) {
            return sendJSON(res, 400, { success: false, error: validationError });
          }

          const role = body.role === 'admin' ? 'admin' : 'vendedora';
          const newUser = await db.createUser({
            username: body.username,
            display_name: body.display_name,
            password: body.password,
            role,
            active: body.active !== false
          });
          await recordActivity(
            currentUser,
            'crear',
            'usuario',
            newUser.id,
            `Creó al usuario "${newUser.display_name}" (@${newUser.username}) con rol ${newUser.role === 'admin' ? 'Administradora' : 'Vendedora'}`
          );
          return sendJSON(res, 201, { success: true, data: newUser });
        }

        const userMatch = pathname.match(/^\/api\/users\/(\d+)$/);
        if (userMatch && method === 'PUT') {
          const targetId = parseInt(userMatch[1], 10);
          const existing = await db.getUserById(targetId);
          if (!existing) {
            return sendJSON(res, 404, { success: false, error: 'Usuario no encontrado' });
          }

          const body = await parseRequestBody(req);
          if (body.display_name !== undefined && String(body.display_name || '').trim().length < 2) {
            return sendJSON(res, 400, { success: false, error: 'El nombre visible debe tener al menos 2 caracteres.' });
          }
          if (body.password !== undefined && String(body.password).trim() !== '' && String(body.password).length < 4) {
            return sendJSON(res, 400, { success: false, error: 'La nueva contraseña debe tener al menos 4 caracteres.' });
          }

          const nextRole = body.role !== undefined ? (body.role === 'admin' ? 'admin' : 'vendedora') : existing.role;
          const nextActive = body.active !== undefined ? Boolean(body.active) : existing.active;

          if (targetId === currentUser.id && !nextActive) {
            return sendJSON(res, 400, { success: false, error: 'No podés desactivar tu propio usuario.' });
          }
          if (targetId === currentUser.id && nextRole !== 'admin') {
            return sendJSON(res, 400, { success: false, error: 'No podés quitarte el rol de administradora.' });
          }
          if (existing.role === 'admin' && existing.active && (nextRole !== 'admin' || !nextActive)) {
            const activeAdmins = await db.countActiveAdmins();
            if (activeAdmins <= 1) {
              return sendJSON(res, 400, { success: false, error: 'Debe quedar al menos una administradora activa.' });
            }
          }

          const updated = await db.updateUser(targetId, {
            display_name: body.display_name,
            role: nextRole,
            active: nextActive,
            password: body.password
          });

          const changes = [];
          if (updated.display_name !== existing.display_name) changes.push(`nombre "${updated.display_name}"`);
          if (updated.role !== existing.role) changes.push(`rol ${updated.role === 'admin' ? 'Administradora' : 'Vendedora'}`);
          if (updated.active !== existing.active) changes.push(updated.active ? 'activado' : 'desactivado');
          if (body.password && String(body.password).trim() !== '') changes.push('contraseña actualizada');
          const summarySuffix = changes.length > 0 ? ` (${changes.join(', ')})` : '';

          await recordActivity(
            currentUser,
            'editar',
            'usuario',
            updated.id,
            `Editó al usuario "${updated.display_name}" (@${updated.username})${summarySuffix}`
          );
          return sendJSON(res, 200, { success: true, data: updated });
        }

        if (userMatch && method === 'DELETE') {
          const targetId = parseInt(userMatch[1], 10);
          const existing = await db.getUserById(targetId);
          if (!existing) {
            return sendJSON(res, 404, { success: false, error: 'Usuario no encontrado' });
          }
          if (targetId === currentUser.id) {
            return sendJSON(res, 400, { success: false, error: 'No podés borrar tu propio usuario.' });
          }
          if (existing.role === 'admin' && existing.active) {
            const activeAdmins = await db.countActiveAdmins();
            if (activeAdmins <= 1) {
              return sendJSON(res, 400, { success: false, error: 'No podés borrar la única administradora activa.' });
            }
          }

          await db.deleteUser(targetId);
          await recordActivity(
            currentUser,
            'eliminar',
            'usuario',
            targetId,
            `Borró al usuario "${existing.display_name}" (@${existing.username})`
          );
          return sendJSON(res, 200, { success: true, message: 'Usuario eliminado correctamente' });
        }

        if (pathname === '/api/activity' && method === 'GET') {
          const [activityData, users] = await Promise.all([
            db.getActivityLogs(queryParams),
            db.getAllUsers()
          ]);
          return sendJSON(res, 200, {
            success: true,
            data: {
              logs: activityData.logs,
              summary: activityData.summary,
              users
            }
          });
        }
      }

      // Ruta de API no encontrada
      return sendJSON(res, 404, { success: false, error: 'Endpoint no encontrado' });

    } catch (err) {
      console.error('Error en API:', err);
      const statusCode = err && err.statusCode ? err.statusCode : 500;
      const clientMessage = statusCode < 500
        ? (err.message || 'Petición inválida.')
        : 'Ocurrió un error interno. Intentá nuevamente.';
      return sendJSON(res, statusCode, { success: false, error: clientMessage });
    }
  }

  // Si no es /api/, servir archivo estático de la carpeta public
  serveStaticFile(req, res, pathname);
}

// Servidor HTTP
const server = http.createServer(handleRequest);

// Si se ejecuta directamente en local, inicializar DB y levantar puerto
if (require.main === module) {
  ensureDbInitialized().catch(err => {
    console.error('Error inicializando base de datos:', err);
  });

  server.listen(PORT, () => {
    const hasPostgres = Boolean((process.env.DATABASE_URL || process.env.POSTGRES_URL || '').trim());
    const dbEngine = hasPostgres ? 'Neon Cloud (PostgreSQL)' : 'SQLite (Local database.sqlite)';
    console.log(`
╔════════════════════════════════════════════════════════════════════════╗
║                                                                        ║
║   🌸 CUÑADAS CHIC - SISTEMA DE FARDOS DE ROPA USADA & VINTAGE 🌸       ║
║                                                                        ║
║   Servidor iniciado con éxito en:                                      ║
║   👉  http://localhost:${PORT}                                          ║
║                                                                        ║
║   Base de Datos SQL: ${dbEngine.padEnd(50)}║
║   Deploy Cloud: Vercel Serverless + Neon PostgreSQL                    ║
║   Seguridad: Login multiusuario + Registro de actividad                ║
╚════════════════════════════════════════════════════════════════════════╝
    `);
  });
}

// Manejo de errores no capturados
process.on('uncaughtException', err => {
  console.error('Uncaught Exception:', err);
});

// Exportar handler para compatibilidad con Vercel Serverless
module.exports = handleRequest;
module.exports.server = server;
