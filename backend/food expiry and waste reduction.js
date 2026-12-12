/**
 * Cloud / Local Database Adapter for FreshGuard AI Backend
 * - Uses Supabase PostgreSQL (via PostgREST API with server-side SUPABASE_SERVICE_ROLE_KEY)
 *   whenever SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are set in environment variables.
 * - Falls back cleanly to a local server JSON file (data/server-db.json) during local
 *   development before Supabase credentials are configured.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const LOCAL_DB_PATH = path.join(DATA_DIR, 'server-db.json');

const DEFAULT_SETTINGS = {
    key: 'preferences',
    nearExpiryDays: 3,
    currency: '$'
};

function getSupabaseConfig() {
    const url = String(process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
    const key = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    if (!url || !key) return null;
    if (!/^https?:\/\/[^/\s]+/i.test(url)) return null;
    return { url, key };
}

function getConfigWarning() {
    const rawUrl = String(process.env.SUPABASE_URL || '').trim();
    const rawKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    if (rawUrl && !/^https?:\/\/[^/\s]+/i.test(rawUrl)) {
        return 'SUPABASE_URL in .env is not a valid https:// project URL (looks like an API key was pasted instead).';
    }
    if ((rawUrl && !rawKey) || (!rawUrl && rawKey)) {
        return 'Both SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in .env.';
    }
    return null;
}

function getDatabaseMode() {
    return getSupabaseConfig() ? 'supabase' : 'local-server-store';
}

/* --------------------------------------------------------------------------
   Field Mapping (camelCase App Model <-> snake_case PostgreSQL Columns)
   -------------------------------------------------------------------------- */
function toDbProduct(p) {
    return {
        id: p.id,
        name: p.name,
        brand: p.brand || '',
        barcode: p.barcode || '',
        category: p.category || 'Pantry',
        quantity: Number(p.quantity) || 1,
        unit: p.unit || 'pcs',
        purchase_date: p.purchaseDate,
        expiry_date: p.expiryDate,
        storage_location: p.storageLocation || 'Refrigerator',
        unit_price: Number(p.unitPrice) || 0,
        low_stock_threshold: Number(p.lowStockThreshold ?? 2),
        image_url: p.imageUrl || '',
        ingredients: p.ingredients || '',
        packaging: p.packaging || '',
        source_api: p.sourceApi || 'Manual',
        created_at: Number(p.createdAt) || Date.now()
    };
}

function fromDbProduct(row) {
    return {
        id: row.id,
        name: row.name,
        brand: row.brand || '',
        barcode: row.barcode || '',
        category: row.category || 'Pantry',
        quantity: Number(row.quantity) || 0,
        unit: row.unit || 'pcs',
        purchaseDate: row.purchase_date,
        expiryDate: row.expiry_date,
        storageLocation: row.storage_location || 'Refrigerator',
        unitPrice: Number(row.unit_price) || 0,
        lowStockThreshold: Number(row.low_stock_threshold ?? 2),
        imageUrl: row.image_url || '',
        ingredients: row.ingredients || '',
        packaging: row.packaging || '',
        sourceApi: row.source_api || 'Manual',
        createdAt: Number(row.created_at) || Date.now()
    };
}

function toDbEvent(evt) {
    return {
        id: evt.id,
        type: evt.type,
        product_name: evt.productName,
        category: evt.category,
        quantity: Number(evt.quantity) || 1,
        unit: evt.unit || 'pcs',
        amount: Number(evt.amount) || 0,
        timestamp: evt.timestamp || new Date().toISOString()
    };
}

function fromDbEvent(row) {
    return {
        id: row.id,
        type: row.type,
        productName: row.product_name,
        category: row.category,
        quantity: Number(row.quantity) || 0,
        unit: row.unit || 'pcs',
        amount: Number(row.amount) || 0,
        timestamp: row.timestamp
    };
}

/* --------------------------------------------------------------------------
   Supabase REST Helpers (Server-Side Only)
   -------------------------------------------------------------------------- */
async function supabaseRequest(tablePath, options = {}) {
    const cfg = getSupabaseConfig();
    if (!cfg) throw new Error('Supabase is not configured');

    const isLegacyJwt = cfg.key.startsWith('eyJ');
    const headers = {
        apikey: cfg.key,
        'Content-Type': 'application/json',
        ...(isLegacyJwt ? { Authorization: `Bearer ${cfg.key}` } : {}),
        ...(options.prefer ? { Prefer: options.prefer } : {})
    };

    const res = await fetch(`${cfg.url}/rest/v1/${tablePath}`, {
        method: options.method || 'GET',
        headers,
        body: options.body ? JSON.stringify(options.body) : undefined
    });

    if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(`Supabase HTTP ${res.status}: ${errText}`);
    }

    const text = await res.text();
    return text ? JSON.parse(text) : null;
}

/* --------------------------------------------------------------------------
   Local JSON File Store (Fallback when Supabase env vars are not set)
   -------------------------------------------------------------------------- */
function readLocalStore() {
    try {
        if (!fs.existsSync(LOCAL_DB_PATH)) {
            return { products: [], events: [], settings: { ...DEFAULT_SETTINGS } };
        }
        const parsed = JSON.parse(fs.readFileSync(LOCAL_DB_PATH, 'utf8'));
        return {
            products: Array.isArray(parsed.products) ? parsed.products : [],
            events: Array.isArray(parsed.events) ? parsed.events : [],
            settings: { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) }
        };
    } catch {
        return { products: [], events: [], settings: { ...DEFAULT_SETTINGS } };
    }
}

function writeLocalStore(data) {
    if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(LOCAL_DB_PATH, JSON.stringify(data, null, 2), 'utf8');
}

/* --------------------------------------------------------------------------
   Unified Repository Operations
   -------------------------------------------------------------------------- */
async function getState() {
    if (getSupabaseConfig()) {
        const [prodRows, evtRows, settingsRows] = await Promise.all([
            supabaseRequest('products?select=*&order=created_at.desc'),
            supabaseRequest('consumption_events?select=*&order=timestamp.desc&limit=100'),
            supabaseRequest('app_settings?select=*&key=eq.preferences')
        ]);

        const sRow = Array.isArray(settingsRows) && settingsRows[0];
        const settings = sRow
            ? {
                key: 'preferences',
                nearExpiryDays: Number(sRow.near_expiry_days) || 3,
                currency: sRow.currency || '$'
            }
            : { ...DEFAULT_SETTINGS };

        return {
            databaseMode: 'supabase',
            products: (prodRows || []).map(fromDbProduct),
            events: (evtRows || []).map(fromDbEvent),
            settings
        };
    }

    const local = readLocalStore();
    return {
        databaseMode: 'local-server-store',
        ...local
    };
}

async function upsertProduct(product) {
    const normalized = {
        id: String(product.id || `item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`),
        name: String(product.name || '').trim(),
        brand: String(product.brand || '').trim(),
        barcode: String(product.barcode || '').trim(),
        category: product.category || 'Pantry',
        quantity: Math.max(0.1, Number(product.quantity) || 1),
        unit: String(product.unit || 'pcs').trim(),
        purchaseDate: product.purchaseDate,
        expiryDate: product.expiryDate,
        storageLocation: product.storageLocation || 'Refrigerator',
        unitPrice: Math.max(0, Number(product.unitPrice) || 0),
        lowStockThreshold: Math.max(0, Number(product.lowStockThreshold ?? 2)),
        imageUrl: String(product.imageUrl || '').trim(),
        ingredients: String(product.ingredients || '').trim(),
        packaging: String(product.packaging || '').trim(),
        sourceApi: product.sourceApi || 'Manual',
        createdAt: Number(product.createdAt) || Date.now()
    };

    if (getSupabaseConfig()) {
        const rows = await supabaseRequest('products?on_conflict=id', {
            method: 'POST',
            prefer: 'resolution=merge-duplicates,return=representation',
            body: toDbProduct(normalized)
        });
        return Array.isArray(rows) && rows[0] ? fromDbProduct(rows[0]) : normalized;
    }

    const local = readLocalStore();
    const idx = local.products.findIndex((p) => p.id === normalized.id);
    if (idx === -1) local.products.unshift(normalized);
    else local.products[idx] = normalized;
    writeLocalStore(local);
    return normalized;
}

async function deleteProduct(id) {
    if (getSupabaseConfig()) {
        await supabaseRequest(`products?id=eq.${encodeURIComponent(id)}`, {
            method: 'DELETE'
        });
        return true;
    }

    const local = readLocalStore();
    local.products = local.products.filter((p) => p.id !== id);
    writeLocalStore(local);
    return true;
}

async function addEvent(evt) {
    const normalized = {
        id: evt.id || `evt-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        type: evt.type === 'disposed' ? 'disposed' : 'consumed',
        productName: String(evt.productName || ''),
        category: String(evt.category || 'Pantry'),
        quantity: Number(evt.quantity) || 1,
        unit: String(evt.unit || 'pcs'),
        amount: Number(evt.amount) || 0,
        timestamp: evt.timestamp || new Date().toISOString()
    };

    if (getSupabaseConfig()) {
        await supabaseRequest('consumption_events', {
            method: 'POST',
            prefer: 'return=minimal',
            body: toDbEvent(normalized)
        });
        return normalized;
    }

    const local = readLocalStore();
    local.events.unshift(normalized);
    local.events = local.events.slice(0, 100);
    writeLocalStore(local);
    return normalized;
}

async function saveSettings(settings) {
    const normalized = {
        key: 'preferences',
        nearExpiryDays: Math.max(1, Math.min(30, Number(settings.nearExpiryDays) || 3)),
        currency: settings.currency || '$'
    };

    if (getSupabaseConfig()) {
        await supabaseRequest('app_settings?on_conflict=key', {
            method: 'POST',
            prefer: 'resolution=merge-duplicates,return=minimal',
            body: {
                key: 'preferences',
                near_expiry_days: normalized.nearExpiryDays,
                currency: normalized.currency
            }
        });
        return normalized;
    }

    const local = readLocalStore();
    local.settings = normalized;
    writeLocalStore(local);
    return normalized;
}

async function clearInventory() {
    if (getSupabaseConfig()) {
        await Promise.all([
            supabaseRequest('products?id=neq.__none__', { method: 'DELETE' }),
            supabaseRequest('consumption_events?id=neq.__none__', { method: 'DELETE' })
        ]);
        return true;
    }

    const local = readLocalStore();
    local.products = [];
    local.events = [];
    writeLocalStore(local);
    return true;
}

module.exports = {
    getDatabaseMode,
    getConfigWarning,
    getState,
    upsertProduct,
    deleteProduct,
    addEvent,
    saveSettings,
    clearInventory
};
