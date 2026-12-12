/**
 * I18nService
 * Centralized multi-language translation manager supporting:
 * English (en), Kannada (kn), Hindi (hi), Telugu (te), Tamil (ta), Malayalam (ml).
 * Loads separate JSON dictionaries from ./locales/*.json, persists preference in
 * localStorage, and translates UI text dynamically without modifying DB records.
 */
(function (global) {
  'use strict';

  const AppNamespace = (global.SmartFoodApp = global.SmartFoodApp || {});

  const STORAGE_KEY = 'freshguard_language_v1';

  const SUPPORTED_LANGUAGES = [
    { code: 'en', label: 'English', intlLocale: 'en-US' },
    { code: 'kn', label: 'ಕನ್ನಡ', intlLocale: 'kn-IN' },
    { code: 'hi', label: 'हिन्दी', intlLocale: 'hi-IN' },
    { code: 'te', label: 'తెలుగు', intlLocale: 'te-IN' },
    { code: 'ta', label: 'தமிழ்', intlLocale: 'ta-IN' },
    { code: 'ml', label: 'മലയാളം', intlLocale: 'ml-IN' }
  ];

  const dictionaries = {};
  let currentLanguage = 'en';

  function isSupported(code) {
    return SUPPORTED_LANGUAGES.some((l) => l.code === code);
  }

  function getSavedLanguage() {
    try {
      const saved = global.localStorage?.getItem(STORAGE_KEY);
      return isSupported(saved) ? saved : 'en';
    } catch {
      return 'en';
    }
  }

  function saveLanguage(code) {
    try {
      global.localStorage?.setItem(STORAGE_KEY, code);
    } catch {
      // Ignore storage restrictions
    }
  }

  async function loadDictionary(code) {
    if (dictionaries[code]) return dictionaries[code];
    try {
      const res = await fetch(`./locales/${encodeURIComponent(code)}.json`, { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      dictionaries[code] = json;
      return json;
    } catch {
      return dictionaries[code] || null;
    }
  }

  function interpolate(template, params = {}) {
    return String(template).replace(/\{(\w+)\}/g, (match, key) => {
      if (Object.prototype.hasOwnProperty.call(params, key)) {
        return String(params[key] ?? '');
      }
      return match;
    });
  }

  function t(key, params = {}) {
    const activeDict = dictionaries[currentLanguage] || {};
    const fallbackDict = dictionaries.en || {};
    const raw = activeDict[key] ?? fallbackDict[key];
    if (raw === undefined) return key;
    return interpolate(raw, params);
  }

  function getLanguage() {
    return currentLanguage;
  }

  function getLanguageMeta(code = currentLanguage) {
    return SUPPORTED_LANGUAGES.find((l) => l.code === code) || SUPPORTED_LANGUAGES[0];
  }

  function getIntlLocale() {
    return getLanguageMeta().intlLocale;
  }

  function applyStaticTranslations(root = document) {
    if (!root || !dictionaries[currentLanguage]) return;

    document.documentElement.lang = currentLanguage;
    document.title = t('app_title');

    root.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      if (key) el.textContent = t(key);
    });

    root.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
      const key = el.getAttribute('data-i18n-placeholder');
      if (key) el.setAttribute('placeholder', t(key));
    });

    root.querySelectorAll('[data-i18n-aria-label]').forEach((el) => {
      const key = el.getAttribute('data-i18n-aria-label');
      if (key) el.setAttribute('aria-label', t(key));
    });

    root.querySelectorAll('[data-i18n-title]').forEach((el) => {
      const key = el.getAttribute('data-i18n-title');
      if (key) el.setAttribute('title', t(key));
    });
  }

  async function init() {
    const saved = getSavedLanguage();
    await loadDictionary('en');
    if (saved !== 'en') {
      const loaded = await loadDictionary(saved);
      currentLanguage = loaded ? saved : 'en';
    } else {
      currentLanguage = 'en';
    }
    applyStaticTranslations();
    return currentLanguage;
  }

  async function setLanguage(code) {
    const target = isSupported(code) ? code : 'en';
    await loadDictionary('en');
    if (target !== 'en') {
      const loaded = await loadDictionary(target);
      if (!loaded) return currentLanguage;
    }
    currentLanguage = target;
    saveLanguage(target);
    applyStaticTranslations();
    return currentLanguage;
  }

  function translateCategory(category) {
    if (!category) return '';
    const key = `cat_${category}`;
    const translated = t(key);
    return translated === key ? category : translated;
  }

  function translateStorage(location) {
    if (!location) return '';
    const key = `loc_${location}`;
    const translated = t(key);
    return translated === key ? location : translated;
  }

  function translateStatus(status) {
    if (status === 'fresh') return t('status_fresh');
    if (status === 'expiring-soon') return t('status_expiring_soon');
    return t('status_expired');
  }

  function translateRiskTier(tier) {
    if (tier === 'High') return t('risk_high');
    if (tier === 'Medium') return t('risk_medium');
    return t('risk_low');
  }

  function formatDate(dateStr) {
    if (!dateStr) return '—';
    const parts = String(dateStr).split('-').map(Number);
    if (parts.length !== 3 || parts.some(Number.isNaN)) return dateStr;
    const d = new Date(parts[0], parts[1] - 1, parts[2]);
    return d.toLocaleDateString(getIntlLocale(), {
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    });
  }

  function formatNumber(num, options) {
    const n = Number(num);
    if (Number.isNaN(n)) return String(num ?? '');
    return new Intl.NumberFormat(getIntlLocale(), options).format(n);
  }

  function formatCurrency(amount, symbol) {
    const formatted = formatNumber(Number(amount || 0), {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
    return `${symbol || '$'}${formatted}`;
  }

  AppNamespace.I18nService = {
    SUPPORTED_LANGUAGES,
    init,
    setLanguage,
    getLanguage,
    getLanguageMeta,
    getIntlLocale,
    t,
    applyStaticTranslations,
    translateCategory,
    translateStorage,
    translateStatus,
    translateRiskTier,
    formatDate,
    formatNumber,
    formatCurrency
  };
})(window);
