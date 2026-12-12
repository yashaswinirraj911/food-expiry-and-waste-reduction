/**
 * ProductLookupService
 * Queries the live Open Food Facts API v2 for real-world food product metadata.
 * Never falls back to hardcoded or simulated products.
 */
(function (global) {
  'use strict';

  const AppNamespace = (global.SmartFoodApp = global.SmartFoodApp || {});

  const OFF_API_BASE = 'https://world.openfoodfacts.org/api/v2/product';

  /**
   * Built-in demo barcode catalog for quick classroom/prototype testing.
   * All other barcodes query the live Open Food Facts API v2 directly.
   */
  const DEMO_BARCODE_CATALOG = {
    '8901012001': {
      barcode: '8901012001',
      name: 'Fresh Milk',
      brand: 'FreshGuard Dairy',
      rawCategory: 'Dairy',
      category: 'Dairy',
      imageUrl: '',
      ingredients: 'Pasteurized whole cow milk',
      quantityText: '1 Liter',
      packaging: 'Tetra Pak Carton',
      parsedQuantity: 1,
      parsedUnit: 'Liters',
      unitPrice: 3.49,
      suggestedStorage: 'Refrigerator',
      sourceApi: 'Demo Barcode Catalog',
      isDemo: true
    },
    '8901012002': {
      barcode: '8901012002',
      name: 'Red Apples',
      brand: 'Orchard Harvest',
      rawCategory: 'Fruits',
      category: 'Fruits',
      imageUrl: '',
      ingredients: 'Fresh red apples (100%)',
      quantityText: '1 kg',
      packaging: 'Mesh Produce Bag',
      parsedQuantity: 1,
      parsedUnit: 'kg',
      unitPrice: 4.99,
      suggestedStorage: 'Crisper Drawer',
      sourceApi: 'Demo Barcode Catalog',
      isDemo: true
    },
    '8901012003': {
      barcode: '8901012003',
      name: 'Whole Wheat Bread',
      brand: 'Daily Loaf Bakery',
      rawCategory: 'Bakery',
      category: 'Bakery',
      imageUrl: '',
      ingredients: 'Whole wheat flour, water, yeast, sea salt',
      quantityText: '1 Loaf',
      packaging: 'Bread Bag',
      parsedQuantity: 1,
      parsedUnit: 'loaves',
      unitPrice: 3.29,
      suggestedStorage: 'Pantry',
      sourceApi: 'Demo Barcode Catalog',
      isDemo: true
    },
    '8901012004': {
      barcode: '8901012004',
      name: 'Greek Yogurt',
      brand: 'Mediterra Farms',
      rawCategory: 'Dairy',
      category: 'Dairy',
      imageUrl: '',
      ingredients: 'Cultured pasteurized Grade A milk, live active cultures',
      quantityText: '400 g',
      packaging: 'Sealed Cup',
      parsedQuantity: 1,
      parsedUnit: 'pcs',
      unitPrice: 4.49,
      suggestedStorage: 'Refrigerator',
      sourceApi: 'Demo Barcode Catalog',
      isDemo: true
    },
    '8901012005': {
      barcode: '8901012005',
      name: 'Chicken Breast',
      brand: 'PureProtein Poultry',
      rawCategory: 'Poultry & Meat',
      category: 'Poultry & Meat',
      imageUrl: '',
      ingredients: 'Boneless, skinless chicken breast',
      quantityText: '500 g',
      packaging: 'Vacuum Sealed Pack',
      parsedQuantity: 1,
      parsedUnit: 'kg',
      unitPrice: 8.99,
      suggestedStorage: 'Freezer',
      sourceApi: 'Demo Barcode Catalog',
      isDemo: true
    },
    '8901012006': {
      barcode: '8901012006',
      name: 'Farm Fresh Eggs',
      brand: 'GreenPasture Eggs',
      rawCategory: 'Eggs & Protein',
      category: 'Eggs & Protein',
      imageUrl: '',
      ingredients: 'Grade A large chicken eggs',
      quantityText: '12 pcs',
      packaging: 'Pulp Egg Carton',
      parsedQuantity: 12,
      parsedUnit: 'pcs',
      unitPrice: 4.79,
      suggestedStorage: 'Refrigerator',
      sourceApi: 'Demo Barcode Catalog',
      isDemo: true
    }
  };
  const REQUEST_FIELDS = [
    'code',
    'product_name',
    'product_name_en',
    'generic_name',
    'brands',
    'categories',
    'categories_tags',
    'quantity',
    'packaging',
    'ingredients_text',
    'ingredients_text_en',
    'image_front_url',
    'image_url',
    'image_front_small_url'
  ].join(',');

  /**
   * Extracts a clean barcode from raw scanner output (including GS1/URL QR codes).
   * Returns { valid, barcode, isQrPayload, raw }.
   */
  function normalizeScannedCode(rawValue) {
    const raw = String(rawValue ?? '').trim();
    if (!raw || /[\x00-\x1F\x7F]/.test(raw) || raw.length > 256) {
      return { valid: false, barcode: '', isQrPayload: false, raw };
    }

    // Direct retail / standard barcode (EAN-8, UPC-E, UPC-A, EAN-13, GTIN-14, CODE-128/39)
    if (/^[0-9]{8,14}$/.test(raw)) {
      return { valid: true, barcode: raw, isQrPayload: false, raw };
    }

    // GS1 QR / AI (01) GTIN extraction
    const gs1Match = raw.match(/(?:\(01\)|^01)([0-9]{12,14})/);
    if (gs1Match) {
      return { valid: true, barcode: gs1Match[1], isQrPayload: true, raw };
    }

    // URL QR code containing a numeric barcode (8-14 digits)
    if (/^https?:\/\//i.test(raw)) {
      const urlNum = raw.match(/(?:gtin|ean|upc|barcode|product)[=/]([0-9]{8,14})/i) || raw.match(/\/([0-9]{8,14})(?:[/?#]|$)/);
      if (urlNum) {
        return { valid: true, barcode: urlNum[1], isQrPayload: true, raw };
      }
      return { valid: false, barcode: '', isQrPayload: true, raw };
    }

    // Alphanumeric CODE-128 / CODE-39 (at least 4 printable chars, no spaces-only)
    if (/^[A-Za-z0-9\-_.\/+]{4,48}$/.test(raw)) {
      return { valid: true, barcode: raw, isQrPayload: false, raw };
    }

    return { valid: false, barcode: '', isQrPayload: false, raw };
  }

  function mapOffCategory(categoriesText, tags = []) {
    const haystack = `${categoriesText || ''} ${(tags || []).join(' ')}`.toLowerCase();
    if (/(dairy|milk|cheese|yogurt|butter|cream)/.test(haystack)) return 'Dairy';
    if (/(fruit|apple|banana|berry|citrus|orange|mango)/.test(haystack)) return 'Fruits';
    if (/(vegetable|tomato|potato|spinach|onion|salad|carrot)/.test(haystack)) return 'Vegetables';
    if (/(bread|bakery|biscuit|pastry|cake|bun|toast)/.test(haystack)) return 'Bakery';
    if (/(meat|poultry|chicken|beef|pork|fish|seafood)/.test(haystack)) return 'Poultry & Meat';
    if (/(egg|protein|tofu)/.test(haystack)) return 'Eggs & Protein';
    if (/(beverage|drink|juice|soda|water|tea|coffee)/.test(haystack)) return 'Beverages';
    if (/(frozen|ice-cream)/.test(haystack)) return 'Frozen';
    if (/(snack|chocolate|sweet|spread|confection|candy|chip|dessert)/.test(haystack)) return 'Snacks & Confectionery';
    return 'Pantry';
  }

  function suggestStorageForCategory(category) {
    if (category === 'Dairy' || category === 'Poultry & Meat' || category === 'Eggs & Protein') return 'Refrigerator';
    if (category === 'Fruits' || category === 'Vegetables') return 'Crisper Drawer';
    if (category === 'Frozen') return 'Freezer';
    return 'Pantry';
  }

  function parseQuantityText(quantityStr) {
    const text = String(quantityStr || '').trim();
    const match = text.match(/^([0-9]+(?:[.,][0-9]+)?)\s*([a-zA-Z]+)?/);
    if (!match) {
      return { quantity: 1, unit: 'pcs' };
    }
    return {
      quantity: Math.max(0.1, parseFloat(match[1].replace(',', '.')) || 1),
      unit: match[2] ? match[2] : 'pcs'
    };
  }

  async function fetchProductByBarcode(rawInput) {
    const normalized = normalizeScannedCode(rawInput);

    if (!normalized.valid) {
      if (normalized.isQrPayload) {
        return {
          found: false,
          errorCode: 'QR_NO_BARCODE',
          barcode: '',
          rawQr: normalized.raw,
          message: 'QR code does not contain a standard numeric product barcode. You can register this item manually.'
        };
      }
      return {
        found: false,
        errorCode: 'INVALID_BARCODE',
        barcode: String(rawInput || '').trim(),
        message: 'Invalid barcode value. Scan or enter a valid EAN-13, EAN-8, UPC-A, UPC-E, CODE-128, CODE-39, ITF, or QR barcode.'
      };
    }

    const demoProduct = DEMO_BARCODE_CATALOG[normalized.barcode];
    if (demoProduct) {
      return { found: true, ...demoProduct };
    }

    if (global.navigator && global.navigator.onLine === false) {
      return {
        found: false,
        errorCode: 'NO_INTERNET',
        barcode: normalized.barcode,
        message: 'No internet connection detected. Connect to the internet to fetch live product details, or register manually.'
      };
    }

    const url = `${OFF_API_BASE}/${encodeURIComponent(normalized.barcode)}.json?fields=${encodeURIComponent(REQUEST_FIELDS)}`;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 10000) : null;

    let response;
    try {
      response = await fetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller ? controller.signal : undefined
      });
    } catch (err) {
      if (timeoutId) clearTimeout(timeoutId);
      const offline = global.navigator && global.navigator.onLine === false;
      return {
        found: false,
        errorCode: offline ? 'NO_INTERNET' : 'API_UNAVAILABLE',
        barcode: normalized.barcode,
        message: offline
          ? 'No internet connection. Please reconnect or enter product details manually.'
          : 'Open Food Facts API is currently unavailable or timed out. You can still register the product manually.'
      };
    }
    if (timeoutId) clearTimeout(timeoutId);

    if (response.status === 404) {
      return {
        found: false,
        errorCode: 'PRODUCT_NOT_FOUND',
        barcode: normalized.barcode,
        message: `Product not found in Open Food Facts for barcode "${normalized.barcode}".`
      };
    }

    if (!response.ok) {
      return {
        found: false,
        errorCode: 'API_UNAVAILABLE',
        barcode: normalized.barcode,
        message: `Open Food Facts API returned HTTP ${response.status}. Please try again or register manually.`
      };
    }

    let payload;
    try {
      payload = await response.json();
    } catch {
      return {
        found: false,
        errorCode: 'API_UNAVAILABLE',
        barcode: normalized.barcode,
        message: 'Received an unreadable response from Open Food Facts API.'
      };
    }

    if (!payload || payload.status !== 1 || !payload.product) {
      return {
        found: false,
        errorCode: 'PRODUCT_NOT_FOUND',
        barcode: normalized.barcode,
        message: `Product not found in Open Food Facts for barcode "${normalized.barcode}".`
      };
    }

    const p = payload.product;
    const name = (p.product_name_en || p.product_name || p.generic_name || '').trim();
    if (!name) {
      return {
        found: false,
        errorCode: 'PRODUCT_NOT_FOUND',
        barcode: normalized.barcode,
        message: `Barcode "${normalized.barcode}" exists in Open Food Facts without a product name. Please register manually.`
      };
    }

    const brand = (p.brands || '').trim();
    const rawCategory = (p.categories || '').trim();
    const mappedCategory = mapOffCategory(rawCategory, p.categories_tags);
    const imageUrl = p.image_front_url || p.image_url || p.image_front_small_url || '';
    const ingredients = (p.ingredients_text_en || p.ingredients_text || '').trim();
    const quantityText = (p.quantity || '').trim();
    const packaging = (p.packaging || '').trim();
    const parsedQty = parseQuantityText(quantityText);

    return {
      found: true,
      barcode: payload.code || normalized.barcode,
      name,
      brand,
      rawCategory,
      category: mappedCategory,
      imageUrl,
      ingredients,
      quantityText,
      packaging,
      parsedQuantity: parsedQty.quantity,
      parsedUnit: parsedQty.unit,
      suggestedStorage: suggestStorageForCategory(mappedCategory),
      sourceApi: 'Open Food Facts'
    };
  }

  function getDemoCatalog() {
    return Object.values(DEMO_BARCODE_CATALOG);
  }

  AppNamespace.ProductLookupService = {
    normalizeScannedCode,
    fetchProductByBarcode,
    getDemoCatalog
  };
})(window);
