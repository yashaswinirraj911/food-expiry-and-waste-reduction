/**
 * InventoryService
 * Hybrid Cloud + Offline-Cache Repository:
 * - Primary source of truth: Backend REST API (/api/inventory, /api/products, /api/settings),
 *   which connects server-side to Supabase PostgreSQL (or local server store in dev).
 * - Local cache: IndexedDB (SmartFoodExpiryDB) so the PWA remains responsive and readable offline.
 * - Zero database credentials are ever stored in frontend code.
 */
(function (global) {
  'use strict';

  const AppNamespace = (global.SmartFoodApp = global.SmartFoodApp || {});

  const DB_NAME = 'SmartFoodExpiryDB';
  const DB_VERSION = 1;
  const STORES = {
    PRODUCTS: 'products',
    EVENTS: 'events',
    SETTINGS: 'settings'
  };

  const FALLBACK_KEYS = {
    PRODUCTS: 'smart_food_db_products_v2',
    EVENTS: 'smart_food_db_events_v2',
    SETTINGS: 'smart_food_db_settings_v2'
  };

  const DEFAULT_SETTINGS = {
    key: 'preferences',
    nearExpiryDays: 3,
    currency: '$'
  };

  const memoryCache = {
    initialized: false,
    db: null,
    products: [],
    events: [],
    settings: { ...DEFAULT_SETTINGS },
    cloudConnected: false,
    cloudMode: 'offline',
    lastSyncedAt: null,
    syncListener: null
  };

  function getApiBase() {
    const base = AppNamespace.Config?.API_BASE_URL || '';
    return String(base).replace(/\/+$/, '');
  }

  function isHttpOrigin() {
    return global.location?.protocol === 'http:' || global.location?.protocol === 'https:';
  }

  function notifySyncListener() {
    if (typeof memoryCache.syncListener === 'function') {
      memoryCache.syncListener(getStorageInfo());
    }
  }

  function getTodayMidnight() {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  }

  function parseLocalDate(dateStr) {
    if (!dateStr || typeof dateStr !== 'string') return getTodayMidnight();
    const parts = dateStr.split('-').map(Number);
    if (parts.length !== 3 || parts.some(Number.isNaN)) return getTodayMidnight();
    return new Date(parts[0], parts[1] - 1, parts[2]);
  }

  function calculateRemainingDays(expiryDateStr) {
    const today = getTodayMidnight();
    const expiry = parseLocalDate(expiryDateStr);
    const msPerDay = 1000 * 60 * 60 * 24;
    return Math.round((expiry.getTime() - today.getTime()) / msPerDay);
  }

  function calculateTotalShelfLifeDays(purchaseDateStr, expiryDateStr) {
    const purchase = parseLocalDate(purchaseDateStr);
    const expiry = parseLocalDate(expiryDateStr);
    const msPerDay = 1000 * 60 * 60 * 24;
    return Math.max(1, Math.round((expiry.getTime() - purchase.getTime()) / msPerDay));
  }

  function computeStatus(remainingDays, nearExpiryDays) {
    if (remainingDays < 0) return 'expired';
    if (remainingDays <= nearExpiryDays) return 'expiring-soon';
    return 'fresh';
  }

  /* --------------------------------------------------------------------------
     IndexedDB Local Cache Helpers
     -------------------------------------------------------------------------- */
  function openDatabase() {
    return new Promise((resolve, reject) => {
      if (!global.indexedDB) {
        reject(new Error('IndexedDB is unavailable'));
        return;
      }
      const req = global.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (event) => {
        const db = event.target.result;
        if (!db.objectStoreNames.contains(STORES.PRODUCTS)) {
          db.createObjectStore(STORES.PRODUCTS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORES.EVENTS)) {
          db.createObjectStore(STORES.EVENTS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORES.SETTINGS)) {
          db.createObjectStore(STORES.SETTINGS, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
    });
  }

  function readAllFromStore(db, storeName) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  function putRecord(storeName, record) {
    if (!memoryCache.db) {
      persistFallback();
      return;
    }
    const tx = memoryCache.db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(record);
  }

  function deleteRecord(storeName, key) {
    if (!memoryCache.db) {
      persistFallback();
      return;
    }
    const tx = memoryCache.db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(key);
  }

  function clearStore(storeName) {
    if (!memoryCache.db) {
      persistFallback();
      return;
    }
    const tx = memoryCache.db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).clear();
  }

  function replaceLocalCacheFromState(products, events, settings) {
    if (!memoryCache.db) {
      persistFallback();
      return;
    }
    const tx = memoryCache.db.transaction([STORES.PRODUCTS, STORES.EVENTS, STORES.SETTINGS], 'readwrite');
    const pStore = tx.objectStore(STORES.PRODUCTS);
    const eStore = tx.objectStore(STORES.EVENTS);
    const sStore = tx.objectStore(STORES.SETTINGS);

    pStore.clear();
    products.forEach((item) => pStore.put(item));
    eStore.clear();
    events.forEach((evt) => eStore.put(evt));
    sStore.put(settings);
  }

  function persistFallback() {
    try {
      global.localStorage.setItem(FALLBACK_KEYS.PRODUCTS, JSON.stringify(memoryCache.products));
      global.localStorage.setItem(FALLBACK_KEYS.EVENTS, JSON.stringify(memoryCache.events));
      global.localStorage.setItem(FALLBACK_KEYS.SETTINGS, JSON.stringify(memoryCache.settings));
    } catch {
      // Ignore storage quota errors
    }
  }

  function loadFallback() {
    try {
      const pRaw = global.localStorage.getItem(FALLBACK_KEYS.PRODUCTS);
      const eRaw = global.localStorage.getItem(FALLBACK_KEYS.EVENTS);
      const sRaw = global.localStorage.getItem(FALLBACK_KEYS.SETTINGS);
      memoryCache.products = pRaw ? JSON.parse(pRaw) : [];
      memoryCache.events = eRaw ? JSON.parse(eRaw) : [];
      memoryCache.settings = sRaw ? { ...DEFAULT_SETTINGS, ...JSON.parse(sRaw) } : { ...DEFAULT_SETTINGS };
    } catch {
      memoryCache.products = [];
      memoryCache.events = [];
      memoryCache.settings = { ...DEFAULT_SETTINGS };
    }
  }

  /* --------------------------------------------------------------------------
     Backend Cloud Sync Helpers
     -------------------------------------------------------------------------- */
  async function apiRequest(endpoint, options = {}) {
    if (!isHttpOrigin() && !getApiBase()) {
      throw new Error('Backend API unavailable on file://');
    }
    const url = `${getApiBase()}${endpoint}`;
    const res = await fetch(url, {
      method: options.method || 'GET',
      headers: {
        Accept: 'application/json',
        ...(options.body ? { 'Content-Type': 'application/json' } : {})
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
      cache: 'no-store'
    });
    if (!res.ok) {
      throw new Error(`API HTTP ${res.status}`);
    }
    return res.json();
  }

  async function syncFromCloud() {
    try {
      const data = await apiRequest('/api/inventory');
      memoryCache.products = (data.products || []).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      memoryCache.events = (data.events || []).slice(0, 100);
      memoryCache.settings = { ...DEFAULT_SETTINGS, ...(data.settings || {}) };
      memoryCache.cloudConnected = true;
      memoryCache.cloudMode = data.databaseMode || 'cloud-api';
      memoryCache.lastSyncedAt = new Date().toISOString();

      replaceLocalCacheFromState(memoryCache.products, memoryCache.events, memoryCache.settings);
      notifySyncListener();
      return { ok: true, mode: memoryCache.cloudMode };
    } catch {
      memoryCache.cloudConnected = false;
      memoryCache.cloudMode = 'offline-local-cache';
      notifySyncListener();
      return { ok: false, mode: memoryCache.cloudMode };
    }
  }

  function pushMutation(endpoint, method, body) {
    apiRequest(endpoint, { method, body })
      .then((res) => {
        memoryCache.cloudConnected = true;
        memoryCache.cloudMode = res?.databaseMode || memoryCache.cloudMode;
        memoryCache.lastSyncedAt = new Date().toISOString();
        notifySyncListener();
      })
      .catch(() => {
        memoryCache.cloudConnected = false;
        memoryCache.cloudMode = 'offline-local-cache';
        notifySyncListener();
      });
  }

  async function init() {
    if (memoryCache.initialized) return getStorageInfo();
    try {
      const db = await openDatabase();
      memoryCache.db = db;
      const [products, events, settingsList] = await Promise.all([
        readAllFromStore(db, STORES.PRODUCTS),
        readAllFromStore(db, STORES.EVENTS),
        readAllFromStore(db, STORES.SETTINGS)
      ]);

      memoryCache.products = products.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      memoryCache.events = events.sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp))).slice(0, 100);
      const savedPrefs = settingsList.find((s) => s.key === 'preferences');
      memoryCache.settings = savedPrefs ? { ...DEFAULT_SETTINGS, ...savedPrefs } : { ...DEFAULT_SETTINGS };
    } catch {
      memoryCache.db = null;
      loadFallback();
    }

    memoryCache.initialized = true;
    await syncFromCloud();
    return getStorageInfo();
  }

  function getStorageInfo() {
    let engineKey = memoryCache.db ? 'db_engine_indexeddb' : 'db_engine_fallback';
    let engineLabel = memoryCache.db ? 'IndexedDB Local Cache' : 'localStorage Fallback';
    if (memoryCache.cloudConnected) {
      engineKey = memoryCache.cloudMode === 'supabase' ? 'db_engine_supabase' : 'db_engine_server';
      engineLabel = memoryCache.cloudMode === 'supabase'
        ? 'Supabase Cloud PostgreSQL (Synced)'
        : 'Backend Server Database (Synced)';
    }
    return {
      engine: AppNamespace.I18nService ? AppNamespace.I18nService.t(engineKey) : engineLabel,
      engineKey,
      cloudConnected: memoryCache.cloudConnected,
      cloudMode: memoryCache.cloudMode,
      lastSyncedAt: memoryCache.lastSyncedAt,
      count: memoryCache.products.length
    };
  }

  function onSyncChange(listener) {
    memoryCache.syncListener = listener;
  }

  /* --------------------------------------------------------------------------
     Settings, Products & Events Operations
     -------------------------------------------------------------------------- */
  function loadSettings() {
    return { ...memoryCache.settings };
  }

  function saveSettings(settings) {
    memoryCache.settings = {
      key: 'preferences',
      nearExpiryDays: Math.max(1, Math.min(30, Number(settings.nearExpiryDays) || 3)),
      currency: settings.currency || '$'
    };
    putRecord(STORES.SETTINGS, memoryCache.settings);
    pushMutation('/api/settings', 'PUT', memoryCache.settings);
    return loadSettings();
  }

  function loadEvents() {
    return [...memoryCache.events];
  }

  function recordEventLocal(type, item, valueSavedOrLost) {
    const evt = {
      id: `evt-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      type,
      productName: item.name,
      category: item.category,
      quantity: item.quantity,
      unit: item.unit,
      amount: Number(valueSavedOrLost.toFixed(2)),
      timestamp: new Date().toISOString()
    };
    memoryCache.events.unshift(evt);
    memoryCache.events = memoryCache.events.slice(0, 100);
    putRecord(STORES.EVENTS, evt);
  }

  function enrichItem(item, settings) {
    const remainingDays = calculateRemainingDays(item.expiryDate);
    const totalShelfDays = calculateTotalShelfLifeDays(item.purchaseDate, item.expiryDate);
    const status = computeStatus(remainingDays, settings.nearExpiryDays);
    const quantity = Number(item.quantity) || 0;
    const unitPrice = Number(item.unitPrice) || 0;
    const threshold = Number(item.lowStockThreshold ?? 2);
    const totalValue = quantity * unitPrice;
    const isLowStock = quantity <= threshold;

    let shelfLifePercent = 0;
    if (remainingDays <= 0) {
      shelfLifePercent = remainingDays < 0 ? 100 : 92;
    } else {
      const elapsed = Math.max(0, totalShelfDays - remainingDays);
      shelfLifePercent = Math.min(95, Math.max(8, Math.round((elapsed / totalShelfDays) * 100)));
    }

    return {
      ...item,
      quantity,
      unitPrice,
      lowStockThreshold: threshold,
      totalValue,
      remainingDays,
      totalShelfDays,
      shelfLifePercent,
      status,
      isLowStock
    };
  }

  function getAllProducts() {
    const settings = loadSettings();
    return memoryCache.products.map((item) => enrichItem(item, settings));
  }

  function getProductById(id) {
    return getAllProducts().find((item) => item.id === id) || null;
  }

  function addProduct(payload) {
    const newItem = {
      id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: String(payload.name || '').trim(),
      brand: String(payload.brand || '').trim(),
      barcode: String(payload.barcode || '').trim(),
      category: payload.category || 'Pantry',
      quantity: Math.max(0.1, Number(payload.quantity) || 1),
      unit: String(payload.unit || 'pcs').trim(),
      purchaseDate: payload.purchaseDate,
      expiryDate: payload.expiryDate,
      storageLocation: payload.storageLocation || 'Refrigerator',
      unitPrice: Math.max(0, Number(payload.unitPrice) || 0),
      lowStockThreshold: Math.max(0, Number(payload.lowStockThreshold ?? 2)),
      imageUrl: String(payload.imageUrl || '').trim(),
      ingredients: String(payload.ingredients || '').trim(),
      packaging: String(payload.packaging || '').trim(),
      sourceApi: payload.sourceApi || 'Manual',
      createdAt: Date.now()
    };
    memoryCache.products.unshift(newItem);
    putRecord(STORES.PRODUCTS, newItem);
    pushMutation('/api/products', 'POST', newItem);
    return enrichItem(newItem, loadSettings());
  }

  function updateProduct(id, payload) {
    const idx = memoryCache.products.findIndex((item) => item.id === id);
    if (idx === -1) return null;

    const existing = memoryCache.products[idx];
    const updated = {
      ...existing,
      name: String(payload.name || '').trim(),
      brand: String(payload.brand ?? existing.brand ?? '').trim(),
      barcode: String(payload.barcode ?? existing.barcode ?? '').trim(),
      category: payload.category || existing.category,
      quantity: Math.max(0.1, Number(payload.quantity) || 1),
      unit: String(payload.unit || 'pcs').trim(),
      purchaseDate: payload.purchaseDate,
      expiryDate: payload.expiryDate,
      storageLocation: payload.storageLocation || existing.storageLocation,
      unitPrice: Math.max(0, Number(payload.unitPrice) || 0),
      lowStockThreshold: Math.max(0, Number(payload.lowStockThreshold ?? 2)),
      imageUrl: String(payload.imageUrl ?? existing.imageUrl ?? '').trim(),
      ingredients: String(payload.ingredients ?? existing.ingredients ?? '').trim(),
      packaging: String(payload.packaging ?? existing.packaging ?? '').trim()
    };
    memoryCache.products[idx] = updated;
    putRecord(STORES.PRODUCTS, updated);
    pushMutation(`/api/products/${encodeURIComponent(id)}`, 'PUT', updated);
    return enrichItem(updated, loadSettings());
  }

  function deleteProduct(id) {
    const target = memoryCache.products.find((item) => item.id === id) || null;
    memoryCache.products = memoryCache.products.filter((item) => item.id !== id);
    deleteRecord(STORES.PRODUCTS, id);
    pushMutation(`/api/products/${encodeURIComponent(id)}`, 'DELETE');
    return target;
  }

  function consumeProduct(id) {
    const settings = loadSettings();
    const idx = memoryCache.products.findIndex((item) => item.id === id);
    if (idx === -1) return null;

    const item = enrichItem(memoryCache.products[idx], settings);
    const step = item.quantity >= 2 ? 1 : item.quantity;
    const savedValue = step * item.unitPrice;
    const eventType = item.status === 'expired' ? 'disposed' : 'consumed';
    recordEventLocal(eventType, item, savedValue);
    pushMutation(`/api/products/${encodeURIComponent(id)}/consume`, 'POST', { eventType });

    if (item.quantity - step <= 0.05) {
      memoryCache.products.splice(idx, 1);
      deleteRecord(STORES.PRODUCTS, id);
      return { removed: true, item, step };
    }

    memoryCache.products[idx].quantity = Number((item.quantity - step).toFixed(2));
    putRecord(STORES.PRODUCTS, memoryCache.products[idx]);
    return { removed: false, item: enrichItem(memoryCache.products[idx], settings), step };
  }

  function clearAllData() {
    memoryCache.products = [];
    memoryCache.events = [];
    clearStore(STORES.PRODUCTS);
    clearStore(STORES.EVENTS);
    pushMutation('/api/inventory', 'DELETE');
    return [];
  }

  function getDashboardStats(products) {
    const totalItems = products.length;
    const totalValue = products.reduce((sum, p) => sum + p.totalValue, 0);
    const lowStockCount = products.filter((p) => p.isLowStock).length;
    const nearExpiryCount = products.filter((p) => p.status === 'expiring-soon').length;
    const expiredCount = products.filter((p) => p.status === 'expired').length;
    const freshCount = products.filter((p) => p.status === 'fresh').length;

    return {
      totalItems,
      totalValue,
      lowStockCount,
      nearExpiryCount,
      expiredCount,
      freshCount
    };
  }

  function getFefoRecommendations(products, limit = 3) {
    const consumable = products
      .filter((p) => p.remainingDays >= 0)
      .sort((a, b) => a.remainingDays - b.remainingDays || b.totalValue - a.totalValue);

    const atRiskValue = consumable
      .filter((p) => p.status === 'expiring-soon')
      .reduce((sum, p) => sum + p.totalValue, 0);

    return {
      recommendations: consumable.slice(0, limit),
      atRiskValue
    };
  }

  function formatRemainingDaysText(remainingDays) {
    const i18n = AppNamespace.I18nService;
    if (remainingDays < 0) {
      const absDays = Math.abs(remainingDays);
      if (i18n) {
        return absDays === 1
          ? i18n.t('days_expired_one')
          : i18n.t('days_expired_many', { days: absDays });
      }
      return `Expired ${absDays} ${absDays === 1 ? 'day' : 'days'} ago`;
    }
    if (remainingDays === 0) return i18n ? i18n.t('days_today') : 'Expires today';
    if (remainingDays === 1) return i18n ? i18n.t('days_one_left') : '1 day left';
    return i18n ? i18n.t('days_many_left', { days: remainingDays }) : `${remainingDays} days left`;
  }

  function formatCurrency(amount, currencySymbol) {
    const symbol = currencySymbol || loadSettings().currency || '$';
    if (AppNamespace.I18nService) {
      return AppNamespace.I18nService.formatCurrency(amount, symbol);
    }
    return `${symbol}${Number(amount || 0).toFixed(2)}`;
  }

  AppNamespace.InventoryService = {
    init,
    syncFromCloud,
    onSyncChange,
    getStorageInfo,
    getAllProducts,
    getProductById,
    addProduct,
    updateProduct,
    deleteProduct,
    consumeProduct,
    clearAllData,
    getDashboardStats,
    getFefoRecommendations,
    loadSettings,
    saveSettings,
    loadEvents,
    formatRemainingDaysText,
    formatCurrency
  };
})(window);
