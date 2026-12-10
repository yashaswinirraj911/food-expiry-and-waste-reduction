/**
 * Shared Application Constants & Date Helpers
 * Note: No hardcoded product catalogs or sample food inventories are used.
 * All products are registered via live Open Food Facts API scans or manual entry.
 */
(function (global) {
  'use strict';

  const AppNamespace = (global.SmartFoodApp = global.SmartFoodApp || {});

  function todayIsoDate() {
    const d = new Date();
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  function formatOffsetDate(offsetDays) {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() + offsetDays);
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  const CATEGORIES = [
    'Dairy',
    'Fruits',
    'Vegetables',
    'Bakery',
    'Poultry & Meat',
    'Eggs & Protein',
    'Beverages',
    'Snacks & Confectionery',
    'Frozen',
    'Pantry'
  ];

  const STORAGE_LOCATIONS = [
    'Refrigerator',
    'Crisper Drawer',
    'Freezer',
    'Pantry',
    'Countertop'
  ];

  AppNamespace.Data = {
    todayIsoDate,
    formatOffsetDate,
    CATEGORIES,
    STORAGE_LOCATIONS
  };
})(window);
