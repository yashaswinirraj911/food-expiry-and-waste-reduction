/**
 * Smart Food Expiry Prediction & Waste Minimization System
 * Interactive Dashboard Controller
 */
(function (global) {
  'use strict';

  const {
    Data,
    Illustrations,
    InventoryService,
    MLPredictionService,
    ProductLookupService,
    OcrService,
    ScannerService,
    I18nService
  } = global.SmartFoodApp;

  const t = (key, params) => (I18nService ? I18nService.t(key, params) : key);

  const state = {
    activeView: 'dashboard',
    searchQuery: '',
    statusFilter: 'all',
    locationFilter: 'all',
    sortBy: 'fefo',
    pendingDeleteId: null,
    currentIdentifiedProduct: null,
    pendingOcrTarget: null,
    deferredInstallPrompt: null
  };

  /* --------------------------------------------------------------------------
     Utilities: Safe HTML Escaping, Date Formatting & Toast Notifications
     -------------------------------------------------------------------------- */
  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatDisplayDate(dateStr) {
    if (I18nService?.formatDate) {
      return I18nService.formatDate(dateStr);
    }
    if (!dateStr) return '—';
    const parts = dateStr.split('-').map(Number);
    if (parts.length !== 3) return dateStr;
    const d = new Date(parts[0], parts[1] - 1, parts[2]);
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function showToast(message) {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
      toast.remove();
    }, 3400);
  }

  function statusLabelText(status) {
    if (I18nService?.translateStatus) {
      return I18nService.translateStatus(status);
    }
    if (status === 'fresh') return 'Fresh';
    if (status === 'expiring-soon') return 'Expiring Soon';
    return 'Expired';
  }

  /* --------------------------------------------------------------------------
     ARIA & Validation Sync (follows modern-web-guidance validate-input-after-interaction)
     -------------------------------------------------------------------------- */
  function initFormValidationAccessibility() {
    const linkError = (el, shown) => {
      const errorId = el.dataset.error;
      if (!errorId) return;
      const ids = (el.getAttribute('aria-describedby') || '')
        .split(/\s+/)
        .filter((id) => id && id !== errorId);
      if (shown) ids.push(errorId);
      if (ids.length) el.setAttribute('aria-describedby', ids.join(' '));
      else el.removeAttribute('aria-describedby');
    };

    const supportsUserInvalid = global.CSS?.supports?.('selector(:user-invalid)') ?? true;

    const syncField = (el) => {
      if (!el?.matches?.('input, select, textarea')) return;
      const isInvalid = supportsUserInvalid
        ? el.matches(':user-invalid')
        : el.classList.contains('user-invalid-fallback');
      el.setAttribute('aria-invalid', isInvalid ? 'true' : 'false');
      linkError(el, isInvalid);
    };

    document.querySelectorAll('input, select, textarea').forEach((el) => {
      if (!el.hasAttribute('aria-invalid')) el.setAttribute('aria-invalid', 'false');
    });

    document.addEventListener('blur', (e) => {
      const el = e.target;
      if (!supportsUserInvalid && el?.checkValidity) {
        const invalid = !el.validity.valid;
        el.classList.toggle('user-invalid-fallback', invalid);
        el.classList.toggle('user-valid-fallback', !invalid);
      }
      syncField(el);
    }, true);

    document.addEventListener('input', (e) => {
      const el = e.target;
      if (!supportsUserInvalid && el?.checkValidity && el.classList.contains('user-invalid-fallback')) {
        const invalid = !el.validity.valid;
        el.classList.toggle('user-invalid-fallback', invalid);
        el.classList.toggle('user-valid-fallback', !invalid);
      }
      if (el?.hasAttribute?.('aria-invalid')) syncField(el);
    });

    document.addEventListener('change', (e) => syncField(e.target), true);

    document.addEventListener('invalid', (e) => {
      const el = e.target;
      if (!supportsUserInvalid && el?.classList) {
        el.classList.add('user-invalid-fallback');
      }
      syncField(el);
    }, true);

    document.addEventListener('reset', (e) => {
      const form = e.target;
      setTimeout(() => {
        [...(form.elements || [])].forEach((el) => {
          el.classList?.remove('user-invalid-fallback', 'user-valid-fallback');
          if (el.matches?.('input, select, textarea')) {
            el.setAttribute('aria-invalid', 'false');
            linkError(el, false);
          }
        });
      });
    }, true);
  }

  /* --------------------------------------------------------------------------
     Dialog Light-Dismiss Fallback (for browsers without <dialog closedby="any">)
     -------------------------------------------------------------------------- */
  function initDialogLightDismissFallback() {
    if ('closedBy' in HTMLDialogElement.prototype) return;
    const isOutside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    document.querySelectorAll('dialog[closedby="any"]').forEach((dialog) => {
      let pressedOutside = false;
      dialog.addEventListener('pointerdown', (e) => {
        pressedOutside = isOutside(e, dialog);
      });
      dialog.addEventListener('pointerup', (e) => {
        if (pressedOutside && isOutside(e, dialog)) dialog.close();
      });
    });
  }

  /* --------------------------------------------------------------------------
     Filtering & Sorting Logic
     -------------------------------------------------------------------------- */
  function getFilteredAndSortedProducts(products) {
    const q = state.searchQuery.trim().toLowerCase();

    const filtered = products.filter((item) => {
      const matchesQuery =
        !q ||
        item.name.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.storageLocation.toLowerCase().includes(q);

      let matchesStatus = true;
      if (state.statusFilter === 'low-stock') {
        matchesStatus = item.isLowStock;
      } else if (state.statusFilter !== 'all') {
        matchesStatus = item.status === state.statusFilter;
      }

      const matchesLocation =
        state.locationFilter === 'all' || item.storageLocation === state.locationFilter;

      return matchesQuery && matchesStatus && matchesLocation;
    });

    filtered.sort((a, b) => {
      if (state.sortBy === 'fefo') {
        return a.remainingDays - b.remainingDays || a.name.localeCompare(b.name);
      }
      if (state.sortBy === 'name') {
        return a.name.localeCompare(b.name);
      }
      if (state.sortBy === 'value-desc') {
        return b.totalValue - a.totalValue;
      }
      if (state.sortBy === 'newest') {
        return (b.createdAt || 0) - (a.createdAt || 0);
      }
      return 0;
    });

    return filtered;
  }

  /* --------------------------------------------------------------------------
     Rendering Functions
     -------------------------------------------------------------------------- */
  function renderHeaderAndBadges(products) {
    const stats = InventoryService.getDashboardStats(products);
    const alertCount = stats.nearExpiryCount + stats.expiredCount;

    const todayLabel = document.getElementById('today-date-label');
    if (todayLabel) {
      const intlLocale = I18nService?.getIntlLocale ? I18nService.getIntlLocale() : undefined;
      todayLabel.textContent = new Date().toLocaleDateString(intlLocale, {
        weekday: 'short',
        month: 'short',
        day: 'numeric'
      });
    }

    const sidebarBadge = document.getElementById('sidebar-alert-count');
    const bellBadge = document.getElementById('topbar-alert-count');
    if (sidebarBadge) {
      sidebarBadge.textContent = String(alertCount);
      sidebarBadge.dataset.count = String(alertCount);
    }
    if (bellBadge) {
      bellBadge.textContent = String(alertCount);
      bellBadge.dataset.count = String(alertCount);
    }
  }

  function renderDashboardOverview(products) {
    const settings = InventoryService.loadSettings();
    const stats = InventoryService.getDashboardStats(products);

    document.getElementById('kpi-total-items').textContent = I18nService.formatNumber(stats.totalItems);
    document.getElementById('kpi-total-meta').textContent = t('kpi_total_meta', {
      fresh: I18nService.formatNumber(stats.freshCount),
      expired: I18nService.formatNumber(stats.expiredCount)
    });

    document.getElementById('kpi-total-value').textContent = InventoryService.formatCurrency(stats.totalValue, settings.currency);
    document.getElementById('kpi-value-meta').textContent = t('kpi_value_meta', {
      count: I18nService.formatNumber(stats.totalItems)
    });

    document.getElementById('kpi-low-stock').textContent = I18nService.formatNumber(stats.lowStockCount);
    document.getElementById('kpi-low-meta').textContent =
      stats.lowStockCount === 0 ? t('kpi_low_healthy') : t('kpi_low_restock');

    document.getElementById('kpi-near-expiry').textContent = I18nService.formatNumber(stats.nearExpiryCount);
    document.getElementById('kpi-expiry-meta').textContent = t('kpi_expiry_meta', {
      days: I18nService.formatNumber(settings.nearExpiryDays)
    });

    // Expiry Alert Banner
    const banner = document.getElementById('expiry-alert-banner');
    const bannerTitle = document.getElementById('alert-banner-title');
    const bannerDesc = document.getElementById('alert-banner-desc');

    if (stats.nearExpiryCount > 0 || stats.expiredCount > 0) {
      const expiringNames = products
        .filter((p) => p.status === 'expiring-soon')
        .slice(0, 3)
        .map((p) => p.name);

      banner.hidden = false;
      bannerTitle.textContent = t('banner_title', {
        near: I18nService.formatNumber(stats.nearExpiryCount),
        expired: I18nService.formatNumber(stats.expiredCount)
      });
      bannerDesc.textContent = expiringNames.length
        ? t('banner_desc_names', { names: expiringNames.join(', ') })
        : t('banner_desc_expired');
    } else {
      banner.hidden = true;
    }
  }

  function renderProductVisual(item) {
    const svg = Illustrations.getIllustrationSvg(item);
    if (item.imageUrl) {
      return `<img src="${escapeHtml(item.imageUrl)}" alt="${escapeHtml(item.name)}" loading="lazy" onerror="this.style.display='none';this.nextElementSibling.style.display='block';"><span style="display:none;width:100%;height:100%;">${svg}</span>`;
    }
    return svg;
  }

  function renderFefoSection(products) {
    const settings = InventoryService.loadSettings();
    const { recommendations, atRiskValue } = InventoryService.getFefoRecommendations(products, 3);
    const container = document.getElementById('fefo-recommendations-list');
    const atRiskFormatted = InventoryService.formatCurrency(atRiskValue, settings.currency);
    const fefoSubEl = document.getElementById('fefo-subtitle-text') || document.querySelector('[data-i18n="fefo_subtitle"]');
    if (fefoSubEl) {
      fefoSubEl.innerHTML = escapeHtml(t('fefo_subtitle', { value: '___VAL___' }))
        .replace('___VAL___', `<strong id="fefo-at-risk-value">${escapeHtml(atRiskFormatted)}</strong>`);
    } else {
      const atRiskEl = document.getElementById('fefo-at-risk-value');
      if (atRiskEl) atRiskEl.textContent = atRiskFormatted;
    }

    if (!recommendations.length) {
      container.innerHTML = `<p class="card-subtitle">${escapeHtml(t('fefo_empty'))}</p>`;
      return;
    }

    container.innerHTML = recommendations
      .map((item, idx) => {
        const urgentClass = item.remainingDays <= settings.nearExpiryDays ? 'rank-urgent' : '';
        const daysText = InventoryService.formatRemainingDaysText(item.remainingDays);
        const localizedStorage = I18nService.translateStorage(item.storageLocation);
        return `
          <div class="fefo-card">
            <span class="fefo-rank ${urgentClass}" aria-label="#${idx + 1}">#${idx + 1}</span>
            <div class="fefo-thumb">${renderProductVisual(item)}</div>
            <div class="fefo-info">
              <p class="fefo-name">${escapeHtml(item.name)}</p>
              <p class="fefo-meta">${escapeHtml(daysText)} &bull; ${escapeHtml(localizedStorage)}</p>
            </div>
            <div class="fefo-action-col">
              <span class="status-badge ${item.status}">${escapeHtml(statusLabelText(item.status))}</span>
              <button type="button" class="card-action-btn consume-btn" data-action="consume" data-id="${escapeHtml(item.id)}">
                ${escapeHtml(t('fefo_use_one'))}
              </button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function renderProductCards(products) {
    const settings = InventoryService.loadSettings();
    const filtered = getFilteredAndSortedProducts(products);
    const grid = document.getElementById('product-cards-grid');
    const emptyState = document.getElementById('dashboard-empty-state');
    const emptyTitle = document.getElementById('empty-state-title');
    const emptyDesc = document.getElementById('empty-state-desc');
    const resetBtn = document.getElementById('reset-filters-btn');
    const countLabel = document.getElementById('inventory-showing-count');

    countLabel.textContent = t('showing_count', {
      shown: I18nService.formatNumber(filtered.length),
      total: I18nService.formatNumber(products.length)
    });

    if (!filtered.length) {
      grid.innerHTML = '';
      emptyState.hidden = false;
      const hasFilters = Boolean(state.searchQuery.trim() || state.statusFilter !== 'all' || state.locationFilter !== 'all');
      if (products.length === 0) {
        emptyTitle.textContent = t('empty_title_none');
        emptyDesc.textContent = t('empty_desc_none');
        resetBtn.hidden = true;
      } else {
        emptyTitle.textContent = t('empty_title_filtered');
        emptyDesc.textContent = hasFilters ? t('empty_desc_filtered') : t('empty_desc_add');
        resetBtn.hidden = !hasFilters;
      }
      return;
    }

    emptyState.hidden = true;
    grid.innerHTML = filtered
      .map((item) => {
        const remainingText = InventoryService.formatRemainingDaysText(item.remainingDays);
        const valueFormatted = InventoryService.formatCurrency(item.totalValue, settings.currency);
        const localizedCategory = I18nService.translateCategory(item.category);
        const localizedStorage = I18nService.translateStorage(item.storageLocation);
        const actionLabel = item.status === 'expired' ? t('btn_discard') : t('btn_consume');
        const editLabel = t('btn_edit');
        const deleteLabel = t('btn_delete');
        return `
          <article class="product-card status-${item.status}">
            <div class="product-card-top">
              <div class="product-illustration">${renderProductVisual(item)}</div>
              <div class="product-title-block">
                <div class="product-category-row">
                  <span class="category-tag">${escapeHtml(localizedCategory)}</span>
                  <span class="detail-label">${escapeHtml(valueFormatted)}</span>
                </div>
                <h4 class="product-name" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</h4>
                ${item.brand ? `<p class="hint" style="margin-bottom:0.25rem;">${escapeHtml(item.brand)}</p>` : ''}
                <div class="badge-row">
                  <span class="status-badge ${item.status}">${escapeHtml(statusLabelText(item.status))}</span>
                  ${item.isLowStock ? `<span class="low-stock-tag">${escapeHtml(t('status_low_stock'))}</span>` : ''}
                </div>
              </div>
            </div>

            <div class="product-details-grid">
              <div class="detail-item">
                <span class="detail-label">${escapeHtml(t('card_available_qty'))}</span>
                <span class="detail-value">${escapeHtml(I18nService.formatNumber(item.quantity))} ${escapeHtml(item.unit)}</span>
              </div>
              <div class="detail-item">
                <span class="detail-label">${escapeHtml(t('card_storage_location'))}</span>
                <span class="detail-value">${escapeHtml(localizedStorage)}</span>
              </div>
              <div class="detail-item">
                <span class="detail-label">${escapeHtml(t('card_purchase_date'))}</span>
                <span class="detail-value">${escapeHtml(formatDisplayDate(item.purchaseDate))}</span>
              </div>
              <div class="detail-item">
                <span class="detail-label">${escapeHtml(t('card_expiry_date'))}</span>
                <span class="detail-value">${escapeHtml(formatDisplayDate(item.expiryDate))}</span>
              </div>
              <div class="detail-item">
                <span class="detail-label">${escapeHtml(t('card_remaining_time'))}</span>
                <span class="days-pill ${item.status}">${escapeHtml(remainingText)}</span>
              </div>
              <div class="detail-item">
                <span class="detail-label">${escapeHtml(t('card_product_status'))}</span>
                <span class="detail-value">${escapeHtml(statusLabelText(item.status))}</span>
              </div>
            </div>

            <div class="shelf-progress-wrap" aria-hidden="true">
              <div class="shelf-progress-track">
                <div class="shelf-progress-fill ${item.status}" style="width: ${item.shelfLifePercent}%"></div>
              </div>
            </div>

            <div class="product-card-actions">
              <button type="button" class="card-action-btn consume-btn" data-action="consume" data-id="${escapeHtml(item.id)}">
                ${escapeHtml(actionLabel)}
              </button>
              <div class="action-btn-group">
                <button type="button" class="card-action-btn" data-action="edit" data-id="${escapeHtml(item.id)}" aria-label="${escapeHtml(editLabel)} ${escapeHtml(item.name)}">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
                  ${escapeHtml(editLabel)}
                </button>
                <button type="button" class="card-action-btn delete-btn" data-action="delete" data-id="${escapeHtml(item.id)}" aria-label="${escapeHtml(deleteLabel)} ${escapeHtml(item.name)}">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>
                  ${escapeHtml(deleteLabel)}
                </button>
              </div>
            </div>
          </article>
        `;
      })
      .join('');
  }

  function renderInventoryTable(products) {
    const settings = InventoryService.loadSettings();
    const tbody = document.getElementById('inventory-table-body');
    const sorted = [...products].sort((a, b) => a.remainingDays - b.remainingDays);

    if (!sorted.length) {
      tbody.innerHTML = `<tr><td colspan="10" style="text-align:center; padding:2rem; color: var(--slate-500);">${escapeHtml(t('table_empty'))}</td></tr>`;
      return;
    }

    tbody.innerHTML = sorted
      .map((item) => `
        <tr>
          <td>
            <div class="table-product-cell">
              <span class="table-thumb">${renderProductVisual(item)}</span>
              <span>${escapeHtml(item.name)}</span>
            </div>
          </td>
          <td>${escapeHtml(I18nService.translateCategory(item.category))}</td>
          <td>${escapeHtml(I18nService.formatNumber(item.quantity))} ${escapeHtml(item.unit)} ${item.isLowStock ? `<span class="low-stock-tag">${escapeHtml(t('status_low_short'))}</span>` : ''}</td>
          <td>${escapeHtml(formatDisplayDate(item.purchaseDate))}</td>
          <td>${escapeHtml(formatDisplayDate(item.expiryDate))}</td>
          <td><span class="days-pill ${item.status}">${escapeHtml(InventoryService.formatRemainingDaysText(item.remainingDays))}</span></td>
          <td>${escapeHtml(I18nService.translateStorage(item.storageLocation))}</td>
          <td><span class="status-badge ${item.status}">${escapeHtml(statusLabelText(item.status))}</span></td>
          <td>${escapeHtml(InventoryService.formatCurrency(item.totalValue, settings.currency))}</td>
          <td class="text-right">
            <div class="action-btn-group" style="justify-content:flex-end;">
              <button type="button" class="card-action-btn consume-btn" data-action="consume" data-id="${escapeHtml(item.id)}">${escapeHtml(item.status === 'expired' ? t('btn_discard') : t('btn_use'))}</button>
              <button type="button" class="card-action-btn" data-action="edit" data-id="${escapeHtml(item.id)}">${escapeHtml(t('btn_edit'))}</button>
              <button type="button" class="card-action-btn delete-btn" data-action="delete" data-id="${escapeHtml(item.id)}">${escapeHtml(t('btn_delete'))}</button>
            </div>
          </td>
        </tr>
      `)
      .join('');
  }

  function renderNotificationsView(products) {
    const container = document.getElementById('notifications-list');
    const alerts = [];

    products
      .slice()
      .sort((a, b) => a.remainingDays - b.remainingDays)
      .forEach((item) => {
        const remainingText = InventoryService.formatRemainingDaysText(item.remainingDays);
        const localizedStorage = I18nService.translateStorage(item.storageLocation);
        if (item.status === 'expired') {
          alerts.push({
            severity: 'sev-expired',
            badgeClass: 'expired',
            badgeText: t('status_expired'),
            title: t('notif_expired_title', { name: item.name, remaining: remainingText }),
            desc: t('notif_expired_desc', {
              storage: localizedStorage,
              qty: I18nService.formatNumber(item.quantity),
              unit: item.unit
            }),
            item
          });
        } else if (item.status === 'expiring-soon') {
          alerts.push({
            severity: 'sev-expiring',
            badgeClass: 'expiring-soon',
            badgeText: t('status_expiring_soon'),
            title: t('notif_expiring_title', { name: item.name, remaining: remainingText }),
            desc: t('notif_expiring_desc', {
              storage: localizedStorage,
              date: formatDisplayDate(item.expiryDate)
            }),
            item
          });
        }

        if (item.isLowStock) {
          alerts.push({
            severity: 'sev-low',
            badgeClass: 'expiring-soon',
            badgeText: t('status_low_stock'),
            title: t('notif_low_title', {
              name: item.name,
              qty: I18nService.formatNumber(item.quantity),
              unit: item.unit
            }),
            desc: t('notif_low_desc', {
              threshold: I18nService.formatNumber(item.lowStockThreshold),
              unit: item.unit
            }),
            item
          });
        }
      });

    if (!alerts.length) {
      container.innerHTML = `
        <div class="card empty-state">
          <h4>${escapeHtml(t('notifications_clear_title'))}</h4>
          <p>${escapeHtml(t('notifications_clear_desc'))}</p>
        </div>
      `;
      return;
    }

    container.innerHTML = alerts
      .map((alert) => `
        <article class="notification-card ${alert.severity}">
          <div class="notification-left">
            <div class="fefo-thumb">${renderProductVisual(alert.item)}</div>
            <div>
              <p class="notification-title">${escapeHtml(alert.title)}</p>
              <p class="notification-desc">${escapeHtml(alert.desc)}</p>
            </div>
          </div>
          <div class="action-btn-group">
            <span class="status-badge ${alert.badgeClass}">${escapeHtml(alert.badgeText)}</span>
            <button type="button" class="card-action-btn consume-btn" data-action="consume" data-id="${escapeHtml(alert.item.id)}">
              ${escapeHtml(alert.item.status === 'expired' ? t('btn_discard') : t('fefo_use_one'))}
            </button>
          </div>
        </article>
      `)
      .join('');
  }

  function renderAnalyticsView(products) {
    const settings = InventoryService.loadSettings();
    const stats = InventoryService.getDashboardStats(products);
    const events = InventoryService.loadEvents();
    const insights = MLPredictionService.getWastePatternInsights(products, events);
    const container = document.getElementById('analytics-container');

    // Category value aggregation
    const categoryMap = new Map();
    products.forEach((p) => {
      categoryMap.set(p.category, (categoryMap.get(p.category) || 0) + p.totalValue);
    });
    const categories = [...categoryMap.entries()].sort((a, b) => b[1] - a[1]);
    const maxCatVal = Math.max(1, ...categories.map((c) => c[1]));

    const totalCount = Math.max(1, stats.totalItems);
    const freshPct = Math.round((stats.freshCount / totalCount) * 100);
    const expiringPct = Math.round((stats.nearExpiryCount / totalCount) * 100);
    const expiredPct = Math.max(0, 100 - freshPct - expiringPct);

    // SVG Donut stroke dasharray (circumference ~ 2 * PI * 42 = 263.9)
    const C = 263.9;
    const freshLen = (freshPct / 100) * C;
    const expiringLen = (expiringPct / 100) * C;
    const expiredLen = (expiredPct / 100) * C;

    container.innerHTML = `
      <article class="card">
        <h3>${escapeHtml(t('analytics_freshness_title'))}</h3>
        <p class="card-subtitle">${escapeHtml(t('analytics_freshness_sub'))}</p>
        <div class="donut-wrap">
          <svg width="136" height="136" viewBox="0 0 110 110" aria-label="${escapeHtml(t('analytics_freshness_title'))}">
            <circle cx="55" cy="55" r="42" fill="none" stroke="#eff6f2" stroke-width="14"/>
            <circle cx="55" cy="55" r="42" fill="none" stroke="#16a34a" stroke-width="14"
              stroke-dasharray="${freshLen} ${C}" stroke-dashoffset="0" transform="rotate(-90 55 55)"/>
            <circle cx="55" cy="55" r="42" fill="none" stroke="#eab308" stroke-width="14"
              stroke-dasharray="${expiringLen} ${C}" stroke-dashoffset="${-freshLen}" transform="rotate(-90 55 55)"/>
            <circle cx="55" cy="55" r="42" fill="none" stroke="#dc2626" stroke-width="14"
              stroke-dasharray="${expiredLen} ${C}" stroke-dashoffset="${-(freshLen + expiringLen)}" transform="rotate(-90 55 55)"/>
            <text x="55" y="53" text-anchor="middle" font-size="16" font-weight="800" fill="#0f172a">${I18nService.formatNumber(stats.totalItems)}</text>
            <text x="55" y="68" text-anchor="middle" font-size="9" font-weight="600" fill="#64748b">${escapeHtml(t('analytics_items_unit'))}</text>
          </svg>
          <div class="donut-legend">
            <div class="donut-legend-row"><span class="legend-dot fresh"></span> ${escapeHtml(t('status_fresh'))}: ${I18nService.formatNumber(stats.freshCount)} (${freshPct}%)</div>
            <div class="donut-legend-row"><span class="legend-dot expiring"></span> ${escapeHtml(t('status_expiring_soon'))}: ${I18nService.formatNumber(stats.nearExpiryCount)} (${expiringPct}%)</div>
            <div class="donut-legend-row"><span class="legend-dot expired"></span> ${escapeHtml(t('status_expired'))}: ${I18nService.formatNumber(stats.expiredCount)} (${expiredPct}%)</div>
            <div class="donut-legend-row" style="margin-top:0.35rem; color: var(--green-800);">
              ${escapeHtml(t('analytics_waste_saved', { value: InventoryService.formatCurrency(insights.consumedValueSaved, settings.currency) }))}
            </div>
          </div>
        </div>
      </article>

      <article class="card">
        <h3>${escapeHtml(t('analytics_cat_title'))}</h3>
        <p class="card-subtitle">${escapeHtml(t('analytics_cat_sub'))}</p>
        <div class="chart-bars">
          ${categories.length
        ? categories.map(([cat, val]) => `
              <div>
                <div class="bar-row-head">
                  <span>${escapeHtml(I18nService.translateCategory(cat))}</span>
                  <span>${escapeHtml(InventoryService.formatCurrency(val, settings.currency))}</span>
                </div>
                <div class="bar-track">
                  <div class="bar-fill" style="width: ${Math.max(6, Math.round((val / maxCatVal) * 100))}%"></div>
                </div>
              </div>
            `).join('')
        : `<p class="card-subtitle">${escapeHtml(t('analytics_cat_empty'))}</p>`
      }
        </div>
      </article>

      <article class="card analytics-span-2">
        <div class="card-header">
          <div>
            <h3>${escapeHtml(t('analytics_ml_title'))}</h3>
            <p class="card-subtitle">${escapeHtml(t('analytics_ml_sub'))}</p>
          </div>
          <span class="module-status-pill">${escapeHtml(t('analytics_ml_pill'))}</span>
        </div>
        <div class="table-responsive">
          <table class="inventory-table">
            <thead>
              <tr>
                <th scope="col">${escapeHtml(t('th_product'))}</th>
                <th scope="col">${escapeHtml(t('th_storage_zone'))}</th>
                <th scope="col">${escapeHtml(t('th_remaining_shelf'))}</th>
                <th scope="col">${escapeHtml(t('th_predicted_risk'))}</th>
                <th scope="col">${escapeHtml(t('th_risk_tier'))}</th>
                <th scope="col">${escapeHtml(t('th_ai_rec'))}</th>
              </tr>
            </thead>
            <tbody>
              ${insights.scoredProducts.slice(0, 8).map(({ item, prediction }) => {
        const tierClass = prediction.tier === 'High' ? 'risk-high' : prediction.tier === 'Medium' ? 'risk-medium' : 'risk-low';
        const recText = prediction.recommendationKey ? t(prediction.recommendationKey) : prediction.recommendation;
        return `
                  <tr>
                    <td><strong>${escapeHtml(item.name)}</strong></td>
                    <td>${escapeHtml(I18nService.translateStorage(item.storageLocation))}</td>
                    <td>${escapeHtml(InventoryService.formatRemainingDaysText(item.remainingDays))}</td>
                    <td><strong>${I18nService.formatNumber(prediction.score)}%</strong></td>
                    <td><span class="risk-pill ${tierClass}">${escapeHtml(I18nService.translateRiskTier(prediction.tier))}</span></td>
                    <td>${escapeHtml(recText)}</td>
                  </tr>
                `;
      }).join('')}
            </tbody>
          </table>
        </div>
      </article>
    `;
  }

  function renderAll() {
    const products = InventoryService.getAllProducts();
    renderHeaderAndBadges(products);
    renderDashboardOverview(products);
    renderFefoSection(products);
    renderProductCards(products);
    renderInventoryTable(products);
    renderNotificationsView(products);
    renderAnalyticsView(products);
  }

  /* --------------------------------------------------------------------------
     Navigation & View Switching
     -------------------------------------------------------------------------- */
  function switchView(viewName) {
    const previousView = state.activeView;
    state.activeView = viewName;

    if (previousView === 'scanner' && viewName !== 'scanner') {
      stopScannerCamera();
    }

    document.querySelectorAll('.app-view').forEach((section) => {
      const match = section.id === `view-${viewName}`;
      section.hidden = !match;
      section.classList.toggle('is-active', match);
    });

    document.querySelectorAll('.nav-item, .bottom-nav-item').forEach((btn) => {
      const active = btn.dataset.view === viewName;
      btn.classList.toggle('is-active', active);
      if (active) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });

    if (viewName === 'add-product') {
      prefillDefaultDates('inline');
    } else if (viewName === 'scanner') {
      startScannerCamera();
    }

    closeMobileSidebar();
  }

  function openMobileSidebar() {
    const sidebar = document.getElementById('sidebar');
    const backdrop = document.getElementById('sidebar-backdrop');
    const menuBtn = document.getElementById('mobile-menu-btn');
    sidebar.classList.add('is-open');
    backdrop.hidden = false;
    menuBtn.setAttribute('aria-expanded', 'true');
  }

  function closeMobileSidebar() {
    const sidebar = document.getElementById('sidebar');
    const backdrop = document.getElementById('sidebar-backdrop');
    const menuBtn = document.getElementById('mobile-menu-btn');
    sidebar.classList.remove('is-open');
    backdrop.hidden = true;
    menuBtn.setAttribute('aria-expanded', 'false');
  }

  /* --------------------------------------------------------------------------
     Add / Edit / Delete Modal Handling
     -------------------------------------------------------------------------- */
  function prefillDefaultDates(prefix) {
    const purchaseEl = document.getElementById(`${prefix}-purchase-date`);
    if (purchaseEl && !purchaseEl.value) purchaseEl.value = Data.todayIsoDate();
  }

  function openProductModal(productToEdit = null, prefillProduct = null) {
    const dialog = document.getElementById('product-dialog');
    const form = document.getElementById('modal-product-form');
    const titleEl = document.getElementById('dialog-title');
    const submitBtn = document.getElementById('dialog-submit-btn');

    form.reset();

    if (productToEdit) {
      state.currentIdentifiedProduct = null;
      titleEl.textContent = t('dialog_edit_title', { name: productToEdit.name });
      submitBtn.textContent = t('btn_update_product');
      document.getElementById('modal-product-id').value = productToEdit.id;
      document.getElementById('modal-name').value = productToEdit.name;
      document.getElementById('modal-category').value = productToEdit.category;
      document.getElementById('modal-storage').value = productToEdit.storageLocation;
      document.getElementById('modal-quantity').value = productToEdit.quantity;
      document.getElementById('modal-unit').value = productToEdit.unit;
      document.getElementById('modal-purchase-date').value = productToEdit.purchaseDate;
      document.getElementById('modal-expiry-date').value = productToEdit.expiryDate;
      document.getElementById('modal-price').value = productToEdit.unitPrice;
      document.getElementById('modal-threshold').value = productToEdit.lowStockThreshold;
    } else if (prefillProduct) {
      titleEl.textContent = prefillProduct.name
        ? t('dialog_register_scanned', { name: prefillProduct.name })
        : t('dialog_register_manual');
      submitBtn.textContent = t('btn_save_inventory');
      document.getElementById('modal-product-id').value = '';
      document.getElementById('modal-name').value = prefillProduct.name || '';
      document.getElementById('modal-category').value = prefillProduct.category || '';
      document.getElementById('modal-storage').value = prefillProduct.suggestedStorage || prefillProduct.storageLocation || 'Refrigerator';
      document.getElementById('modal-quantity').value = prefillProduct.parsedQuantity || prefillProduct.quantity || 1;
      document.getElementById('modal-unit').value = prefillProduct.parsedUnit || prefillProduct.unit || 'pcs';
      document.getElementById('modal-purchase-date').value = prefillProduct.purchaseDate || Data.todayIsoDate();
      document.getElementById('modal-expiry-date').value = prefillProduct.expiryDate || '';
      document.getElementById('modal-price').value = prefillProduct.unitPrice ?? 0;
      document.getElementById('modal-threshold').value = 2;
    } else {
      state.currentIdentifiedProduct = null;
      titleEl.textContent = t('dialog_add_title');
      submitBtn.textContent = t('btn_save_product');
      document.getElementById('modal-product-id').value = '';
      document.getElementById('modal-purchase-date').value = Data.todayIsoDate();
      document.getElementById('modal-expiry-date').value = '';
    }

    dialog.showModal();
  }

  function openDeleteConfirmModal(id) {
    const product = InventoryService.getProductById(id);
    if (!product) return;
    state.pendingDeleteId = id;
    document.getElementById('confirm-message').textContent = t('confirm_delete_msg', {
      name: product.name,
      qty: I18nService.formatNumber(product.quantity),
      unit: product.unit
    });
    document.getElementById('confirm-dialog').showModal();
  }

  function handleProductFormSubmit(form, isModal) {
    if (!form.checkValidity()) {
      form.reportValidity();
      const firstInvalid = form.querySelector(':invalid');
      firstInvalid?.focus();
      return;
    }

    const formData = new FormData(form);
    const existingId = isModal ? formData.get('id') : '';
    const meta = !existingId && state.currentIdentifiedProduct && state.currentIdentifiedProduct.name === formData.get('name')
      ? state.currentIdentifiedProduct
      : null;
    const payload = {
      name: formData.get('name'),
      brand: meta?.brand || '',
      barcode: meta?.barcode || '',
      category: formData.get('category'),
      storageLocation: formData.get('storageLocation'),
      quantity: formData.get('quantity'),
      unit: formData.get('unit'),
      purchaseDate: formData.get('purchaseDate'),
      expiryDate: formData.get('expiryDate'),
      unitPrice: formData.get('unitPrice'),
      lowStockThreshold: formData.get('lowStockThreshold'),
      imageUrl: meta?.imageUrl || '',
      ingredients: meta?.ingredients || '',
      packaging: meta?.packaging || '',
      sourceApi: meta ? (meta.sourceApi || 'Open Food Facts') : 'Manual'
    };

    if (existingId) {
      InventoryService.updateProduct(existingId, payload);
      showToast(t('toast_updated', { name: payload.name }));
    } else {
      InventoryService.addProduct(payload);
      if (meta) {
        resetIdentifiedProductPanel();
        const resBox = document.getElementById('scanner-result-box');
        if (resBox) resBox.hidden = true;
      }
      showToast(t('toast_saved', { name: payload.name }));
    }

    if (isModal) {
      document.getElementById('product-dialog').close();
    } else {
      form.reset();
      switchView('dashboard');
    }

    renderAll();
  }

  /* --------------------------------------------------------------------------
     Live Camera, Open Food Facts API, OCR Expiry Capture, Export & Settings
     -------------------------------------------------------------------------- */
  function setScannerStatusBanner(message, tone = 'info') {
    const banner = document.getElementById('scanner-status-banner');
    if (!banner) return;
    if (!message) {
      banner.hidden = true;
      banner.textContent = '';
      banner.className = 'scanner-status-banner';
      return;
    }
    banner.hidden = false;
    banner.textContent = message;
    banner.className = 'scanner-status-banner';
    if (tone === 'error') banner.classList.add('is-error');
    if (tone === 'warning') banner.classList.add('is-warning');
  }

  function syncScannerUiState() {
    const status = ScannerService.getStatus();
    const frame = document.getElementById('scanner-frame');
    const video = document.getElementById('scanner-video');
    const overlay = document.getElementById('scanner-overlay');
    const placeholder = document.getElementById('scanner-placeholder');
    const startBtn = document.getElementById('start-camera-btn');
    const stopBtn = document.getElementById('stop-camera-btn');
    const switchBtn = document.getElementById('switch-camera-btn');
    const scanAgainBtn = document.getElementById('scan-again-btn');
    const ocrCamBtn = document.getElementById('ocr-camera-btn');
    const liveBadge = document.getElementById('scanner-live-badge');
    const enginePill = document.getElementById('scanner-engine-pill');

    if (!frame) return;

    frame.classList.toggle('is-live', status.isRunning);
    video.hidden = !status.isRunning;
    overlay.hidden = !status.isRunning;
    placeholder.hidden = status.isRunning;

    startBtn.disabled = status.isRunning;
    stopBtn.disabled = !status.isRunning;
    switchBtn.disabled = !status.isRunning;
    if (ocrCamBtn) ocrCamBtn.disabled = !status.isRunning;
    scanAgainBtn.hidden = !(status.isRunning && status.isPaused);

    if (status.isRunning) {
      const facingLabel = status.facingMode === 'user' ? t('cam_front') : t('cam_rear');
      liveBadge.textContent = status.isPaused
        ? t('cam_paused_badge', { facing: facingLabel })
        : t('cam_scanning_badge', { facing: facingLabel });
    }

    if (enginePill) {
      if (status.engine === 'native') {
        enginePill.textContent = t('scanner_pill_native');
      } else if (status.engine === 'zxing') {
        enginePill.textContent = t('scanner_pill_zxing');
      } else {
        enginePill.textContent = t('scanner_pill_default');
      }
    }
  }

  function translateScannerError(err) {
    if (!err) return '';
    switch (err.code) {
      case 'INSECURE_CONTEXT':
        return t('err_insecure_context');
      case 'UNSUPPORTED_MEDIA':
        return t('err_unsupported_media');
      case 'PERMISSION_DENIED':
        return t('err_permission_denied');
      case 'NO_CAMERA':
        return t('err_no_camera');
      case 'CAMERA_IN_USE':
        return t('err_camera_in_use');
      case 'STREAM_FAILURE':
        return t('err_stream_failure');
      case 'DETECTOR_UNSUPPORTED':
        return t('err_detector_unsupported');
      case 'INVALID_BARCODE':
        return t('err_invalid_barcode_scan');
      case 'UNSUPPORTED_FORMAT':
        return t('err_unsupported_format', { format: err.format || '?' });
      default:
        return err.message || '';
    }
  }

  function getScannerCallbacks() {
    return {
      onStreamReady: () => {
        syncScannerUiState();
      },
      onStarted: (info) => {
        syncScannerUiState();
        if (info.engine === 'native') {
          setScannerStatusBanner(t('cam_active_native'), 'info');
        } else if (info.engine === 'zxing') {
          setScannerStatusBanner(t('cam_active_zxing'), 'info');
        }
      },
      onDetected: ({ code, format }) => {
        syncScannerUiState();
        showToast(t('toast_captured', { format, code }));
        identifyProductByBarcode(code);
      },
      onError: (err) => {
        syncScannerUiState();
        const tone = err.code === 'DETECTOR_UNSUPPORTED' || err.code === 'INVALID_BARCODE' || err.code === 'UNSUPPORTED_FORMAT'
          ? 'warning'
          : 'error';
        setScannerStatusBanner(translateScannerError(err), tone);
      }
    };
  }

  async function startScannerCamera() {
    const video = document.getElementById('scanner-video');
    if (!video) return;
    setScannerStatusBanner(t('cam_requesting'), 'info');
    await ScannerService.startCamera(video, getScannerCallbacks());
    syncScannerUiState();
  }

  function stopScannerCamera() {
    ScannerService.stopCamera();
    syncScannerUiState();
  }

  async function switchScannerCamera() {
    const video = document.getElementById('scanner-video');
    if (!video) return;
    setScannerStatusBanner(t('cam_switching'), 'info');
    await ScannerService.switchCamera(video, getScannerCallbacks());
    syncScannerUiState();
  }

  async function resumeScannerCamera() {
    const resumed = await ScannerService.resumeScanning(getScannerCallbacks());
    syncScannerUiState();
    if (resumed) {
      setScannerStatusBanner(t('cam_resumed'), 'info');
    }
  }

  function renderIdentifiedProductPanel(product) {
    const idleBox = document.getElementById('scanner-idle-state');
    const panel = document.getElementById('scanner-identified-panel');
    const imgEl = document.getElementById('identified-product-img');
    const svgBox = document.getElementById('identified-fallback-svg');

    state.currentIdentifiedProduct = product;
    idleBox.hidden = true;
    panel.hidden = false;

    const localizedCat = I18nService.translateCategory(product.category);
    document.getElementById('identified-category-tag').textContent = product.rawCategory
      ? `${localizedCat} (${product.rawCategory.split(',')[0].trim()})`
      : localizedCat;
    document.getElementById('identified-barcode-tag').textContent = product.barcode;
    document.getElementById('identified-product-name').textContent = product.name;

    const brandLine = product.brand
      ? t('brand_value', { brand: product.brand })
      : t('brand_not_specified');
    const qtyLine = product.quantityText
      ? ` • ${t('pack_size', { size: product.quantityText })}`
      : '';
    document.getElementById('identified-brand').textContent = `${brandLine}${qtyLine}`;
    document.getElementById('identified-packaging').textContent = product.packaging
      ? t('packaging_value', { packaging: product.packaging })
      : t('packaging_none');

    svgBox.innerHTML = Illustrations.getIllustrationSvg(product);
    if (product.imageUrl) {
      imgEl.src = product.imageUrl;
      imgEl.alt = product.name;
      imgEl.hidden = false;
      svgBox.hidden = true;
      imgEl.onerror = () => {
        imgEl.hidden = true;
        svgBox.hidden = false;
      };
    } else {
      imgEl.hidden = true;
      imgEl.removeAttribute('src');
      svgBox.hidden = false;
    }

    const ingBox = document.getElementById('identified-ingredients-box');
    const ingText = document.getElementById('identified-ingredients-text');
    if (product.ingredients) {
      ingBox.hidden = false;
      ingText.textContent = product.ingredients;
    } else {
      ingBox.hidden = true;
      ingText.textContent = '';
    }

    // Populate editable expiry & stock form — NEVER assume expiry date from barcode!
    const qtyVal = product.parsedQuantity || product.quantity || 1;
    const unitVal = product.parsedUnit || product.unit || 'pcs';
    const storageVal = product.suggestedStorage || product.storageLocation || 'Refrigerator';
    const priceVal = product.unitPrice != null ? Number(product.unitPrice).toFixed(2) : '0.00';
    const purchaseVal = product.purchaseDate || Data.todayIsoDate();

    document.getElementById('scan-quantity').value = qtyVal;
    document.getElementById('scan-unit').value = unitVal;
    document.getElementById('scan-storage').value = storageVal;
    document.getElementById('scan-price').value = priceVal;
    document.getElementById('scan-purchase-date').value = purchaseVal;
    document.getElementById('scan-expiry-date').value = product.expiryDate || '';

    // Also auto-populate the inline Add Food Product form
    populateInlineProductForm({
      ...product,
      quantity: qtyVal,
      unit: unitVal,
      storageLocation: storageVal,
      unitPrice: priceVal,
      purchaseDate: purchaseVal
    });

    const ocrStatus = document.getElementById('scanner-ocr-status');
    ocrStatus.hidden = true;
    ocrStatus.textContent = '';
  }

  function populateInlineProductForm(product) {
    const nameEl = document.getElementById('inline-name');
    if (!nameEl) return;
    nameEl.value = product.name || '';
    document.getElementById('inline-category').value = product.category || '';
    document.getElementById('inline-storage').value = product.suggestedStorage || product.storageLocation || 'Refrigerator';
    document.getElementById('inline-quantity').value = product.parsedQuantity || product.quantity || 1;
    document.getElementById('inline-unit').value = product.parsedUnit || product.unit || 'pcs';
    document.getElementById('inline-purchase-date').value = product.purchaseDate || Data.todayIsoDate();
    document.getElementById('inline-expiry-date').value = product.expiryDate || '';
    if (product.unitPrice != null) {
      document.getElementById('inline-price').value = Number(product.unitPrice).toFixed(2);
    }
  }

  function resetIdentifiedProductPanel() {
    state.currentIdentifiedProduct = null;
    document.getElementById('scanner-idle-state').hidden = false;
    document.getElementById('scanner-identified-panel').hidden = true;
    document.getElementById('scanner-save-form').reset();
  }

  async function identifyProductByBarcode(rawCode, options = {}) {
    const { openFormModal = false } = options;
    const resultBox = document.getElementById('scanner-result-box');
    const barcodeInput = document.getElementById('barcode-input');
    const lookupBtn = document.getElementById('barcode-lookup-btn');
    const camStatus = ScannerService.getStatus();

    const cleaned = String(rawCode || '').trim();
    if (barcodeInput) barcodeInput.value = cleaned;

    if (camStatus.isRunning && !camStatus.isPaused) {
      ScannerService.pauseScanning();
      syncScannerUiState();
    }

    resultBox.hidden = false;
    resultBox.innerHTML = `<p style="font-weight:600; color: var(--green-800);">${escapeHtml(t('api_querying', { code: cleaned }))}</p>`;
    setScannerStatusBanner(t('api_fetching_banner'), 'info');
    if (lookupBtn) lookupBtn.disabled = true;

    const result = await ProductLookupService.fetchProductByBarcode(cleaned);
    if (lookupBtn) lookupBtn.disabled = false;

    const latestCamStatus = ScannerService.getStatus();
    const scanAgainBtnHtml = latestCamStatus.isRunning
      ? `<button type="button" class="btn btn-sm btn-secondary" id="result-scan-again-btn">${escapeHtml(t('btn_scan_again'))}</button>`
      : '';

    const translateApiError = (res) => {
      switch (res.errorCode) {
        case 'QR_NO_BARCODE':
          return t('api_err_qr_no_barcode');
        case 'INVALID_BARCODE':
          return t('api_err_invalid_barcode');
        case 'NO_INTERNET':
          return t('api_err_no_internet');
        case 'API_UNAVAILABLE':
          return t('api_err_unavailable');
        case 'PRODUCT_NOT_FOUND':
          return t('api_err_not_found', { code: res.barcode || cleaned });
        default:
          return res.message || t('api_err_unavailable');
      }
    };

    if (!result.found) {
      resetIdentifiedProductPanel();
      resultBox.hidden = false;
      const isErrorTone = result.errorCode === 'NO_INTERNET' || result.errorCode === 'API_UNAVAILABLE' || result.errorCode === 'INVALID_BARCODE';
      const errMsg = translateApiError(result);
      setScannerStatusBanner(errMsg, isErrorTone ? 'error' : 'warning');

      resultBox.innerHTML = `
        <p style="font-weight:700; color: var(--status-expired-text);">${escapeHtml(errMsg)}</p>
        <p class="card-subtitle" style="margin:0.35rem 0 0.7rem;">${escapeHtml(t('api_no_fallback'))}</p>
        <div class="action-btn-group">
          <button type="button" class="btn btn-sm btn-primary" id="manual-register-btn">${escapeHtml(t('btn_register_manually'))}</button>
          ${scanAgainBtnHtml}
        </div>
      `;

      document.getElementById('manual-register-btn').addEventListener('click', () => {
        openProductModal(null, {
          name: '',
          barcode: result.barcode || cleaned,
          category: '',
          storageLocation: 'Refrigerator',
          quantity: 1,
          unit: 'pcs',
          purchaseDate: Data.todayIsoDate(),
          expiryDate: '',
          sourceApi: 'Manual'
        });
      });
      document.getElementById('result-scan-again-btn')?.addEventListener('click', resumeScannerCamera);
      return;
    }

    renderIdentifiedProductPanel(result);
    resultBox.hidden = false;
    resultBox.innerHTML = `
      <p style="font-weight:700; color: var(--green-900);">${escapeHtml(t('api_identified_title', { name: result.name }))}</p>
      <p class="card-subtitle" style="margin-bottom:0.65rem;">${escapeHtml(t('api_identified_hint'))}</p>
      <div class="action-btn-group">
        <button type="button" class="btn btn-sm btn-primary" id="result-open-form-btn">${escapeHtml(t('btn_open_add_form'))}</button>
        ${scanAgainBtnHtml}
      </div>
    `;
    setScannerStatusBanner(t('api_found_banner', { name: result.name, code: result.barcode }), 'info');
    document.getElementById('result-open-form-btn')?.addEventListener('click', () => {
      openProductModal(null, {
        ...result,
        quantity: document.getElementById('scan-quantity').value,
        unit: document.getElementById('scan-unit').value,
        storageLocation: document.getElementById('scan-storage').value,
        unitPrice: document.getElementById('scan-price').value,
        purchaseDate: document.getElementById('scan-purchase-date').value,
        expiryDate: document.getElementById('scan-expiry-date').value
      });
    });
    document.getElementById('result-scan-again-btn')?.addEventListener('click', resumeScannerCamera);

    if (openFormModal) {
      openProductModal(null, {
        ...result,
        quantity: document.getElementById('scan-quantity').value,
        unit: document.getElementById('scan-unit').value,
        storageLocation: document.getElementById('scan-storage').value,
        unitPrice: document.getElementById('scan-price').value,
        purchaseDate: document.getElementById('scan-purchase-date').value,
        expiryDate: document.getElementById('scan-expiry-date').value
      });
    }
  }

  async function runOcrExpiryExtraction(imageSource, targetFormType) {
    const expiryInputId = targetFormType === 'scanner'
      ? 'scan-expiry-date'
      : targetFormType === 'inline'
        ? 'inline-expiry-date'
        : 'modal-expiry-date';
    const expiryInput = document.getElementById(expiryInputId);
    const scannerOcrStatus = document.getElementById('scanner-ocr-status');

    const updateStatus = (msg) => {
      if (targetFormType === 'scanner' && scannerOcrStatus) {
        scannerOcrStatus.hidden = false;
        scannerOcrStatus.textContent = msg;
      }
    };

    updateStatus(t('ocr_loading'));
    showToast(t('ocr_loading'));

    const res = await OcrService.recognizeExpiryFromImage(imageSource, (pct) => {
      updateStatus(t('ocr_progress', { pct: I18nService.formatNumber(pct) }));
    });

    if (!res.ok) {
      const failMsg = t('ocr_failed_msg');
      updateStatus(failMsg);
      showToast(failMsg);
      return;
    }

    if (expiryInput) {
      expiryInput.value = res.expiryDate;
      expiryInput.dispatchEvent(new Event('input', { bubbles: true }));
      expiryInput.dispatchEvent(new Event('change', { bubbles: true }));
    }
    const successMsg = t('ocr_detected_msg', {
      match: res.matchedText,
      date: formatDisplayDate(res.expiryDate)
    });
    updateStatus(successMsg);
    showToast(successMsg);
  }

  function downloadFile(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function exportInventoryCsv() {
    const products = InventoryService.getAllProducts();
    const headers = [
      'Name', 'Category', 'Quantity', 'Unit', 'Purchase Date',
      'Expiry Date', 'Remaining Days', 'Storage Location', 'Status', 'Unit Price', 'Total Value'
    ];
    const rows = products.map((p) => [
      p.name, p.category, p.quantity, p.unit, p.purchaseDate,
      p.expiryDate, p.remainingDays, p.storageLocation, statusLabelText(p.status),
      p.unitPrice.toFixed(2), p.totalValue.toFixed(2)
    ]);

    const csv = [headers, ...rows]
      .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
      .join('\n');

    downloadFile('smart-food-inventory.csv', csv, 'text/csv;charset=utf-8;');
    showToast(t('toast_csv_exported'));
  }

  /* --------------------------------------------------------------------------
     Event Wiring & Initialization
     -------------------------------------------------------------------------- */
  function bindEvents() {
    // Sidebar & Bottom Nav Routing
    document.querySelectorAll('.nav-item, .bottom-nav-item[data-view]').forEach((btn) => {
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });

    // Mobile Sidebar Drawer
    document.getElementById('mobile-menu-btn').addEventListener('click', openMobileSidebar);
    document.getElementById('sidebar-backdrop').addEventListener('click', closeMobileSidebar);

    // Topbar & Quick Add / Scan Buttons
    document.getElementById('open-add-modal-btn').addEventListener('click', () => openProductModal());
    document.getElementById('mobile-add-btn').addEventListener('click', () => openProductModal());
    document.getElementById('topbar-scan-btn')?.addEventListener('click', () => switchView('scanner'));
    document.getElementById('empty-add-btn').addEventListener('click', () => openProductModal());
    document.getElementById('empty-scan-btn').addEventListener('click', () => switchView('scanner'));
    document.getElementById('inventory-add-btn').addEventListener('click', () => openProductModal());

    // Topbar & Banner Notification Shortcuts
    document.getElementById('topbar-alert-btn').addEventListener('click', () => switchView('notifications'));
    document.getElementById('banner-view-alerts-btn').addEventListener('click', () => switchView('notifications'));
    document.getElementById('banner-filter-expiring-btn').addEventListener('click', () => {
      state.statusFilter = 'expiring-soon';
      document.getElementById('status-filter').value = 'expiring-soon';
      renderProductCards(InventoryService.getAllProducts());
      document.getElementById('time-sensitive-heading').scrollIntoView({ behavior: 'smooth' });
    });

    // FEFO Sort CTA
    document.getElementById('apply-fefo-sort-btn').addEventListener('click', () => {
      state.sortBy = 'fefo';
      state.statusFilter = 'all';
      document.getElementById('sort-select').value = 'fefo';
      document.getElementById('status-filter').value = 'all';
      renderProductCards(InventoryService.getAllProducts());
      showToast(t('toast_fefo_sorted'));
    });

    // Search & Filters
    document.getElementById('dashboard-filter-form').addEventListener('submit', (e) => e.preventDefault());
    document.getElementById('search-input').addEventListener('input', (e) => {
      state.searchQuery = e.target.value;
      renderProductCards(InventoryService.getAllProducts());
    });
    document.getElementById('status-filter').addEventListener('change', (e) => {
      state.statusFilter = e.target.value;
      renderProductCards(InventoryService.getAllProducts());
    });
    document.getElementById('location-filter').addEventListener('change', (e) => {
      state.locationFilter = e.target.value;
      renderProductCards(InventoryService.getAllProducts());
    });
    document.getElementById('sort-select').addEventListener('change', (e) => {
      state.sortBy = e.target.value;
      renderProductCards(InventoryService.getAllProducts());
    });
    document.getElementById('reset-filters-btn').addEventListener('click', () => {
      state.searchQuery = '';
      state.statusFilter = 'all';
      state.locationFilter = 'all';
      state.sortBy = 'fefo';
      document.getElementById('dashboard-filter-form').reset();
      renderProductCards(InventoryService.getAllProducts());
    });

    // Delegated Product Card / Table / FEFO / Notification Actions (Edit, Delete, Consume)
    document.getElementById('main-content').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const { action, id } = btn.dataset;
      if (!id) return;

      if (action === 'edit') {
        const product = InventoryService.getProductById(id);
        if (product) openProductModal(product);
      } else if (action === 'delete') {
        openDeleteConfirmModal(id);
      } else if (action === 'consume') {
        const res = InventoryService.consumeProduct(id);
        if (res) {
          const verb = res.item.status === 'expired' ? t('btn_discard') : t('btn_consume');
          showToast(
            res.removed
              ? t('toast_consumed_done', { verb, name: res.item.name })
              : t('toast_consumed_step', {
                  verb,
                  step: I18nService.formatNumber(res.step),
                  unit: res.item.unit,
                  name: res.item.name
                })
          );
          renderAll();
        }
      }
    });

    // Modal Dialog Controls
    const productDialog = document.getElementById('product-dialog');
    document.getElementById('dialog-close-btn').addEventListener('click', () => productDialog.close());
    document.getElementById('dialog-cancel-btn').addEventListener('click', () => productDialog.close());
    document.getElementById('modal-product-form').addEventListener('submit', (e) => {
      e.preventDefault();
      handleProductFormSubmit(e.target, true);
    });

    // Inline Add Food Product Form
    document.getElementById('inline-product-form').addEventListener('submit', (e) => {
      e.preventDefault();
      handleProductFormSubmit(e.target, false);
    });

    // Delete Confirmation Dialog
    const confirmDialog = document.getElementById('confirm-dialog');
    confirmDialog.addEventListener('close', () => {
      const decision = confirmDialog.returnValue;
      confirmDialog.returnValue = '';
      if (decision === 'delete' && state.pendingDeleteId) {
        const deleted = InventoryService.deleteProduct(state.pendingDeleteId);
        state.pendingDeleteId = null;
        if (deleted) {
          showToast(t('toast_deleted', { name: deleted.name }));
          renderAll();
        }
      } else {
        state.pendingDeleteId = null;
      }
    });

    // Barcode Scanner Camera, Live API Lookup, OCR & Save Controls
    document.getElementById('start-camera-btn').addEventListener('click', startScannerCamera);
    document.getElementById('stop-camera-btn').addEventListener('click', () => {
      stopScannerCamera();
      setScannerStatusBanner(t('cam_stopped'), 'info');
    });
    document.getElementById('switch-camera-btn').addEventListener('click', switchScannerCamera);
    document.getElementById('scan-again-btn').addEventListener('click', resumeScannerCamera);

    document.getElementById('barcode-lookup-form').addEventListener('submit', (e) => {
      e.preventDefault();
      identifyProductByBarcode(document.getElementById('barcode-input').value);
    });

    document.querySelectorAll('.demo-barcode-btn[data-demo-barcode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const code = btn.dataset.demoBarcode;
        if (!code) return;
        showToast(t('toast_captured', { format: 'EAN-13', code }));
        identifyProductByBarcode(code, { openFormModal: true });
      });
    });

    document.getElementById('scanner-save-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const form = e.target;
      if (!form.checkValidity()) {
        form.reportValidity();
        form.querySelector(':invalid')?.focus();
        return;
      }
      if (!state.currentIdentifiedProduct) return;

      const formData = new FormData(form);
      const p = state.currentIdentifiedProduct;
      InventoryService.addProduct({
        name: p.name,
        brand: p.brand,
        barcode: p.barcode,
        category: p.category,
        quantity: formData.get('quantity'),
        unit: formData.get('unit'),
        storageLocation: formData.get('storageLocation'),
        unitPrice: formData.get('unitPrice'),
        purchaseDate: formData.get('purchaseDate'),
        expiryDate: formData.get('expiryDate'),
        imageUrl: p.imageUrl,
        ingredients: p.ingredients,
        packaging: p.packaging,
        sourceApi: p.sourceApi || 'Open Food Facts'
      });

      showToast(t('toast_saved', { name: p.name }));
      resetIdentifiedProductPanel();
      document.getElementById('scanner-result-box').hidden = true;
      renderAll();
      switchView('dashboard');
    });

    document.getElementById('scan-open-full-modal-btn').addEventListener('click', () => {
      if (!state.currentIdentifiedProduct) return;
      const p = state.currentIdentifiedProduct;
      openProductModal(null, {
        ...p,
        quantity: document.getElementById('scan-quantity').value,
        unit: document.getElementById('scan-unit').value,
        storageLocation: document.getElementById('scan-storage').value,
        unitPrice: document.getElementById('scan-price').value,
        purchaseDate: document.getElementById('scan-purchase-date').value,
        expiryDate: document.getElementById('scan-expiry-date').value
      });
    });

    // OCR Expiry Date Capture (from live camera frame or photo upload)
    document.getElementById('ocr-camera-btn').addEventListener('click', () => {
      const frameDataUrl = ScannerService.captureFrameDataUrl(document.getElementById('scanner-video'));
      if (!frameDataUrl) {
        showToast(t('ocr_need_camera'));
        return;
      }
      runOcrExpiryExtraction(frameDataUrl, 'scanner');
    });

    const ocrFileInput = document.getElementById('ocr-file-input');
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('.ocr-upload-btn');
      if (!btn) return;
      state.pendingOcrTarget = btn.dataset.ocrTarget || 'scanner';
      ocrFileInput.value = '';
      ocrFileInput.click();
    });
    ocrFileInput.addEventListener('change', () => {
      const file = ocrFileInput.files?.[0];
      if (!file || !state.pendingOcrTarget) return;
      runOcrExpiryExtraction(file, state.pendingOcrTarget);
    });

    // Ensure camera tracks are stopped on page exit or background tab switch
    global.addEventListener('pagehide', stopScannerCamera);
    global.addEventListener('beforeunload', stopScannerCamera);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && state.activeView === 'scanner') {
        stopScannerCamera();
        setScannerStatusBanner(t('cam_hidden_paused'), 'info');
      }
    });

    // Export CSV & JSON
    document.getElementById('export-csv-btn').addEventListener('click', exportInventoryCsv);
    document.getElementById('export-json-btn').addEventListener('click', () => {
      const payload = {
        exportedAt: new Date().toISOString(),
        settings: InventoryService.loadSettings(),
        inventory: InventoryService.getAllProducts(),
        events: InventoryService.loadEvents()
      };
      downloadFile('smart-food-ml-dataset.json', JSON.stringify(payload, null, 2), 'application/json');
      showToast(t('toast_json_exported'));
    });

    // Settings Form & Clear Database
    const syncSettingsForm = () => {
      const settings = InventoryService.loadSettings();
      document.getElementById('setting-near-expiry-days').value = settings.nearExpiryDays;
      document.getElementById('setting-currency').value = settings.currency;
    };
    syncSettingsForm();

    document.getElementById('settings-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const updated = InventoryService.saveSettings({
        nearExpiryDays: document.getElementById('setting-near-expiry-days').value,
        currency: document.getElementById('setting-currency').value
      });
      showToast(t('toast_settings_saved', {
        days: I18nService.formatNumber(updated.nearExpiryDays),
        currency: updated.currency
      }));
      renderAll();
    });

    document.getElementById('sync-cloud-btn')?.addEventListener('click', async () => {
      const res = await InventoryService.syncFromCloud();
      syncSettingsForm();
      renderAll();
      if (res.ok) {
        showToast(t(res.mode === 'supabase' ? 'toast_synced_supabase' : 'toast_synced_server'));
      } else {
        showToast(t('toast_offline_cache'));
      }
    });

    document.getElementById('clear-inventory-btn').addEventListener('click', () => {
      InventoryService.clearAllData();
      showToast(t('toast_cleared'));
      renderAll();
    });

    document.getElementById('language-select')?.addEventListener('change', async (e) => {
      const langCode = e.target.value;
      await I18nService.setLanguage(langCode);
      const meta = I18nService.getLanguageMeta(langCode);
      renderAll();
      syncScannerUiState();
      syncPwaInstallUi();
      updateDatabaseStatusUi(InventoryService.getStorageInfo());
      if (state.currentIdentifiedProduct) {
        renderIdentifiedProductPanel(state.currentIdentifiedProduct);
      }
      showToast(t('toast_language_changed', { language: meta.label }));
    });
  }

  function updateDatabaseStatusUi(dbInfo) {
    const dbStatusEl = document.getElementById('db-engine-status');
    if (!dbStatusEl || !dbInfo) return;
    const intlLocale = I18nService?.getIntlLocale ? I18nService.getIntlLocale() : undefined;
    const syncTime = dbInfo.lastSyncedAt
      ? t('db_last_synced', { time: new Date(dbInfo.lastSyncedAt).toLocaleTimeString(intlLocale) })
      : '';
    const engineLabel = dbInfo.engineKey ? t(dbInfo.engineKey) : (dbInfo.engine || '');
    const statusText = t('db_status_text', { engine: '___ENGINE___', syncTime });
    dbStatusEl.innerHTML = escapeHtml(statusText).replace(
      '___ENGINE___',
      `<code>${escapeHtml(engineLabel)}</code>`
    );
  }

  function startCloudAutoSync() {
    const runSync = async () => {
      if (document.visibilityState !== 'visible') return;
      const res = await InventoryService.syncFromCloud();
      if (res.ok) {
        renderAll();
      }
    };

    // Keep laptop and Android phones synchronized automatically while active
    setInterval(runSync, 15000);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') runSync();
    });
    global.addEventListener('online', runSync);
  }

  /* --------------------------------------------------------------------------
     PWA Service Worker Registration & Install App Flow
     -------------------------------------------------------------------------- */
  function isStandalonePwa() {
    return (
      global.matchMedia?.('(display-mode: standalone)')?.matches ||
      global.navigator?.standalone === true
    );
  }

  function syncPwaInstallUi() {
    const topBtn = document.getElementById('install-app-btn');
    const settingsBtn = document.getElementById('settings-install-btn');
    const statusEl = document.getElementById('pwa-install-status');
    const installed = isStandalonePwa();
    const canInstall = Boolean(state.deferredInstallPrompt);

    if (topBtn) {
      topBtn.hidden = installed || !canInstall;
    }

    if (settingsBtn && statusEl) {
      if (installed) {
        settingsBtn.disabled = true;
        settingsBtn.textContent = t('pwa_btn_installed');
        statusEl.textContent = t('pwa_status_installed');
      } else if (canInstall) {
        settingsBtn.disabled = false;
        settingsBtn.textContent = t('pwa_btn_now');
        statusEl.textContent = t('pwa_status_ready');
      } else {
        settingsBtn.disabled = true;
        settingsBtn.textContent = t('pwa_btn_menu');
        statusEl.textContent = t('pwa_status_manual');
      }
    }
  }

  async function triggerPwaInstall() {
    const promptEvent = state.deferredInstallPrompt;
    if (!promptEvent) {
      showToast(t('pwa_status_manual'));
      return;
    }

    promptEvent.prompt();
    const choice = await promptEvent.userChoice;
    state.deferredInstallPrompt = null;
    syncPwaInstallUi();

    if (choice?.outcome === 'accepted') {
      showToast(t('toast_pwa_installing'));
    }
  }

  function initPwa() {
    if ('serviceWorker' in navigator && (global.location.protocol === 'https:' || global.location.protocol === 'http:')) {
      navigator.serviceWorker.register('./service-worker.js').catch(() => {
        // Non-fatal if SW cannot register on restricted origins
      });
    }

    global.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      state.deferredInstallPrompt = e;
      syncPwaInstallUi();
    });

    global.addEventListener('appinstalled', () => {
      state.deferredInstallPrompt = null;
      syncPwaInstallUi();
      showToast(t('toast_pwa_installed'));
    });

    document.getElementById('install-app-btn')?.addEventListener('click', triggerPwaInstall);
    document.getElementById('settings-install-btn')?.addEventListener('click', triggerPwaInstall);
    syncPwaInstallUi();
  }

  async function initNetworkInfoCard() {
    const laptopEl = document.getElementById('network-laptop-url');
    const androidEl = document.getElementById('network-android-url');
    const copyBtn = document.getElementById('copy-lan-url-btn');
    if (!laptopEl || !androidEl || !copyBtn) return;

    if (global.location.protocol !== 'http:' && global.location.protocol !== 'https:') {
      laptopEl.textContent = 'Run "npm start" to serve on http://localhost:8765/';
      androidEl.textContent = 'Unavailable over file://';
      return;
    }

    try {
      const apiBase = (global.SmartFoodApp.Config?.API_BASE_URL || '').replace(/\/+$/, '');
      const res = await fetch(`${apiBase}/api/network-info`, { cache: 'no-store' });
      if (!res.ok) throw new Error('No local network-info endpoint');
      const info = await res.json();
      laptopEl.textContent = info.localhostUrl || global.location.origin;

      const preferredAndroidUrl = info.primaryHttpsLanUrl || info.primaryLanUrl;
      if (preferredAndroidUrl) {
        androidEl.textContent = info.primaryHttpsLanUrl && info.primaryLanUrl !== info.primaryHttpsLanUrl
          ? `${info.primaryHttpsLanUrl} (Camera HTTPS) or ${info.primaryLanUrl}`
          : preferredAndroidUrl;
        copyBtn.disabled = false;
        copyBtn.addEventListener('click', async () => {
          try {
            await navigator.clipboard.writeText(preferredAndroidUrl);
            showToast(t('toast_copied_url', { url: preferredAndroidUrl }));
          } catch {
            showToast(t('toast_copied_url', { url: preferredAndroidUrl }));
          }
        });
      } else {
        androidEl.textContent = 'No active Wi-Fi IPv4 interface detected.';
      }
    } catch {
      laptopEl.textContent = global.location.origin;
      androidEl.textContent = `${global.location.origin} (or run "npm start" for automatic Wi-Fi IP detection)`;
    }
  }

  document.addEventListener('DOMContentLoaded', async () => {
    await I18nService.init();
    const langSelect = document.getElementById('language-select');
    if (langSelect) {
      langSelect.value = I18nService.getLanguage();
    }
    initFormValidationAccessibility();
    initDialogLightDismissFallback();
    initPwa();
    initNetworkInfoCard();
    InventoryService.onSyncChange((info) => updateDatabaseStatusUi(info));
    const dbInfo = await InventoryService.init();
    updateDatabaseStatusUi(dbInfo);
    bindEvents();
    renderAll();
    startCloudAutoSync();
  });
})(window);
