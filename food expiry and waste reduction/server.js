/**
 * Production & Local Development Server for Smart Food Expiry Prediction & Waste Minimization System
 * - Serves the PWA static frontend AND the /api/* backend REST API
 * - Connects to Supabase PostgreSQL when SUPABASE_URL & SUPABASE_SERVICE_ROLE_KEY are set
 *   (falls back to local data/server-db.json during local development without Supabase)
 * - Listens on 0.0.0.0:PORT (default 8765; respects Render's process.env.PORT automatically)
 */
'use strict';

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const os = require('os');
const db = require('./backend/dbAdapter');

const ROOT_DIR = __dirname;

function loadDotEnv() {
  const envPath = path.join(ROOT_DIR, '.env');
  if (!fs.existsSync(envPath)) return;
  const raw = fs.readFileSync(envPath, 'utf8').replace(/^\uFEFF/, '');
  const lines = raw.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const cleaned = line.startsWith('export ') ? line.slice(7).trim() : line;
    const eq = cleaned.indexOf('=');
    if (eq === -1) continue;
    const key = cleaned.slice(0, eq).trim();
    let val = cleaned.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (key && process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

loadDotEnv();

const HOST = process.env.HOST || '0.0.0.0';
const PORT = Number(process.env.PORT) || 8765;
const FORCE_HTTPS = process.argv.includes('--https') || process.env.HTTPS === 'true';
const HTTPS_PORT = FORCE_HTTPS ? PORT : (Number(process.env.HTTPS_PORT) || PORT + 1);
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || '*';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8'
};

const VIRTUAL_ADAPTER_RE = /(vethernet|wsl|hyper-v|virtualbox|vmware|docker|loopback|tailscale|zerotier)/i;

function getLanIpv4Addresses() {
  const interfaces = os.networkInterfaces();
  const candidates = [];

  for (const [name, entries] of Object.entries(interfaces)) {
    if (!Array.isArray(entries)) continue;
    for (const info of entries) {
      if (info.family !== 'IPv4' || info.internal) continue;
      const isWifi = /wi-?fi|wlan|wireless/i.test(name);
      const isVirtual = VIRTUAL_ADAPTER_RE.test(name);
      candidates.push({
        interfaceName: name,
        address: info.address,
        priority: isWifi ? 0 : isVirtual ? 2 : 1
      });
    }
  }

  candidates.sort((a, b) => a.priority - b.priority || a.interfaceName.localeCompare(b.interfaceName));
  return candidates;
}

function loadTlsCredentials() {
  const pfxPath = path.join(ROOT_DIR, 'certs', 'server.pfx');
  const keyPath = path.join(ROOT_DIR, 'certs', 'server.key');
  const certPath = path.join(ROOT_DIR, 'certs', 'server.crt');

  if (fs.existsSync(keyPath) && fs.existsSync(certPath)) {
    return {
      key: fs.readFileSync(keyPath),
      cert: fs.readFileSync(certPath)
    };
  }

  if (fs.existsSync(pfxPath)) {
    return {
      pfx: fs.readFileSync(pfxPath),
      passphrase: process.env.TLS_PASSPHRASE || 'freshguard'
    };
  }

  return null;
}

function getNetworkInfo(protocol, activePort, hasHttps) {
  const lanList = getLanIpv4Addresses();
  const nonVirtual = lanList.filter((c) => c.priority < 2);
  const preferred = nonVirtual.length > 0 ? nonVirtual : lanList;
  const lanUrls = preferred.map((c) => ({
    interfaceName: c.interfaceName,
    ip: c.address,
    url: `${protocol}://${c.address}:${activePort}/`,
    httpUrl: FORCE_HTTPS ? null : `http://${c.address}:${PORT}/`,
    httpsUrl: hasHttps ? `https://${c.address}:${HTTPS_PORT}/` : null
  }));

  return {
    protocol,
    host: HOST,
    port: activePort,
    httpPort: FORCE_HTTPS ? null : PORT,
    httpsPort: hasHttps ? HTTPS_PORT : null,
    localhostUrl: `${protocol}://localhost:${activePort}/`,
    primaryLanUrl: lanUrls[0]?.url || null,
    primaryHttpsLanUrl: lanUrls[0]?.httpsUrl || null,
    lanUrls,
    httpsConfigured: hasHttps
  };
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Accept'
  });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 1024) {
        reject(new Error('Request body too large'));
      }
    });
    req.on('end', () => {
      if (!raw.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

async function handleApiRequest(req, res, rawUrl, protocol, activePort, hasHttps) {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Accept'
    });
    res.end();
    return;
  }

  try {
    if (rawUrl === '/api/health' && req.method === 'GET') {
      const warning = db.getConfigWarning();
      sendJson(res, 200, {
        status: 'ok',
        databaseMode: db.getDatabaseMode(),
        ...(warning ? { configWarning: warning } : {}),
        timestamp: new Date().toISOString()
      });
      return;
    }

    if (rawUrl === '/api/network-info' && req.method === 'GET') {
      sendJson(res, 200, getNetworkInfo(protocol, activePort, hasHttps));
      return;
    }

    if (rawUrl === '/api/inventory' && req.method === 'GET') {
      const state = await db.getState();
      sendJson(res, 200, state);
      return;
    }

    if (rawUrl === '/api/inventory' && req.method === 'DELETE') {
      await db.clearInventory();
      sendJson(res, 200, { cleared: true, databaseMode: db.getDatabaseMode() });
      return;
    }

    if (rawUrl === '/api/products' && req.method === 'POST') {
      const body = await readJsonBody(req);
      if (!body.name || !body.purchaseDate || !body.expiryDate) {
        sendJson(res, 400, { error: 'name, purchaseDate, and expiryDate are required' });
        return;
      }
      const saved = await db.upsertProduct(body);
      sendJson(res, 201, { product: saved, databaseMode: db.getDatabaseMode() });
      return;
    }

    const consumeMatch = rawUrl.match(/^\/api\/products\/([^/]+)\/consume$/);
    if (consumeMatch && req.method === 'POST') {
      const id = decodeURIComponent(consumeMatch[1]);
      const body = await readJsonBody(req);
      const state = await db.getState();
      const target = state.products.find((p) => p.id === id);
      if (!target) {
        sendJson(res, 404, { error: 'Product not found' });
        return;
      }

      const step = target.quantity >= 2 ? 1 : target.quantity;
      const evt = await db.addEvent({
        type: body.eventType === 'disposed' ? 'disposed' : 'consumed',
        productName: target.name,
        category: target.category,
        quantity: target.quantity,
        unit: target.unit,
        amount: Number((step * (Number(target.unitPrice) || 0)).toFixed(2))
      });

      if (target.quantity - step <= 0.05) {
        await db.deleteProduct(id);
        sendJson(res, 200, { removed: true, step, event: evt, databaseMode: db.getDatabaseMode() });
      } else {
        const updated = await db.upsertProduct({
          ...target,
          quantity: Number((target.quantity - step).toFixed(2))
        });
        sendJson(res, 200, { removed: false, step, product: updated, event: evt, databaseMode: db.getDatabaseMode() });
      }
      return;
    }

    const productMatch = rawUrl.match(/^\/api\/products\/([^/]+)$/);
    if (productMatch) {
      const id = decodeURIComponent(productMatch[1]);
      if (req.method === 'PUT') {
        const body = await readJsonBody(req);
        const updated = await db.upsertProduct({ ...body, id });
        sendJson(res, 200, { product: updated, databaseMode: db.getDatabaseMode() });
        return;
      }
      if (req.method === 'DELETE') {
        await db.deleteProduct(id);
        sendJson(res, 200, { deleted: true, id, databaseMode: db.getDatabaseMode() });
        return;
      }
    }

    if (rawUrl === '/api/settings' && req.method === 'PUT') {
      const body = await readJsonBody(req);
      const saved = await db.saveSettings(body);
      sendJson(res, 200, { settings: saved, databaseMode: db.getDatabaseMode() });
      return;
    }

    sendJson(res, 404, { error: 'API endpoint not found' });
  } catch (err) {
    sendJson(res, 500, { error: err?.message || 'Server error' });
  }
}

function handleRequest(req, res, hasHttps) {
  const isHttps = Boolean(req.socket?.encrypted);
  const protocol = isHttps ? 'https' : 'http';
  const activePort = isHttps ? HTTPS_PORT : PORT;
  const rawUrl = (req.url || '/').split('?')[0];

  if (rawUrl.startsWith('/api/')) {
    handleApiRequest(req, res, rawUrl, protocol, activePort, hasHttps);
    return;
  }

  let decodedPath;
  try {
    decodedPath = decodeURIComponent(rawUrl);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }

  const relativePath = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');
  const resolvedPath = path.resolve(ROOT_DIR, relativePath);

  if (!resolvedPath.startsWith(ROOT_DIR + path.sep) && resolvedPath !== ROOT_DIR) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  fs.stat(resolvedPath, (statErr, stats) => {
    if (statErr || !stats.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }

    const ext = path.extname(resolvedPath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';

    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-cache'
    });

    const stream = fs.createReadStream(resolvedPath);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      }
      res.end('Internal Server Error');
    });
    stream.pipe(res);
  });
}

function printStartupBanner(hasHttps) {
  const info = getNetworkInfo(FORCE_HTTPS ? 'https' : 'http', FORCE_HTTPS ? HTTPS_PORT : PORT, hasHttps);
  console.log('');
  console.log('==================================================================');
  console.log('  SMART FOOD EXPIRY PREDICTION & WASTE MINIMIZATION SYSTEM (PWA)');
  console.log('==================================================================');
  console.log(`  Database     : ${db.getDatabaseMode()}`);
  const cfgWarning = db.getConfigWarning();
  if (cfgWarning) {
    console.warn(`  Warning      : ${cfgWarning}`);
  }
  if (!FORCE_HTTPS) {
    console.log(`  HTTP Server  : ${HOST}:${PORT}`);
    console.log(`  Laptop URL   : http://localhost:${PORT}/`);
  }
  if (hasHttps) {
    console.log(`  HTTPS Server : ${HOST}:${HTTPS_PORT}`);
    console.log(`  Laptop HTTPS : https://localhost:${HTTPS_PORT}/`);
  }
  if (info.lanUrls.length > 0) {
    info.lanUrls.forEach((entry) => {
      if (entry.httpUrl) {
        console.log(`  Android Wi-Fi (${entry.interfaceName}): ${entry.httpUrl}`);
      }
      if (entry.httpsUrl) {
        console.log(`  Android HTTPS (${entry.interfaceName}): ${entry.httpsUrl}`);
      }
    });
  }
  console.log('==================================================================');
  console.log('');
}

function start() {
  const tlsOptions = process.env.RENDER ? null : loadTlsCredentials();

  if (FORCE_HTTPS) {
    if (!tlsOptions) {
      console.error('HTTPS requested, but no certificate was found in ./certs/.');
      console.error('Run "npm run cert" first, then retry.');
      process.exit(1);
    }
    const httpsServer = https.createServer(tlsOptions, (req, res) => handleRequest(req, res, true));
    httpsServer.listen(HTTPS_PORT, HOST, () => printStartupBanner(true));
    return;
  }

  const httpServer = http.createServer((req, res) => handleRequest(req, res, Boolean(tlsOptions)));
  httpServer.listen(PORT, HOST, () => {
    if (!tlsOptions) {
      printStartupBanner(false);
      return;
    }
    const httpsServer = https.createServer(tlsOptions, (req, res) => handleRequest(req, res, true));
    httpsServer.listen(HTTPS_PORT, HOST, () => printStartupBanner(true));
  });
}

start();
