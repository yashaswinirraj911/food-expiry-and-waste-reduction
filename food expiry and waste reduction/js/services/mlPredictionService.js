/**
 * MLPredictionService (Future AI/ML Module Hook)
 * Computes a prototype Spoilage & Waste Risk Score (0-100) using domain features:
 * remaining shelf life, category perishability weight, storage environment factor,
 * and stock quantity relative to shelf-life window.
 * Designed to be replaced by a backend Python/Scikit-learn or TensorFlow API endpoint.
 */
(function (global) {
  'use strict';

  const AppNamespace = (global.SmartFoodApp = global.SmartFoodApp || {});

  const CATEGORY_PERISHABILITY = {
    'Poultry & Meat': 0.92,
    'Dairy': 0.85,
    'Bakery': 0.80,
    'Vegetables': 0.72,
    'Fruits': 0.65,
    'Eggs & Protein': 0.45,
    'Beverages': 0.35,
    'Pantry': 0.20
  };

  const STORAGE_RISK_MODIFIER = {
    'Countertop': 1.20,
    'Pantry': 1.00,
    'Crisper Drawer': 0.90,
    'Refrigerator': 0.82,
    'Freezer': 0.45
  };

  function predictWasteRisk(item) {
    if (item.remainingDays < 0) {
      return {
        score: 100,
        tier: 'High',
        recommendationKey: 'ml_rec_discard',
        recommendation: 'Discard safely & log waste pattern'
      };
    }

    const perishability = CATEGORY_PERISHABILITY[item.category] ?? 0.55;
    const storageMod = STORAGE_RISK_MODIFIER[item.storageLocation] ?? 1.0;

    // Time urgency decays exponentially as remainingDays approaches 0
    const timeUrgency = Math.max(0, 1 - item.remainingDays / 14);
    const quantityLoad = Math.min(1, item.quantity / 8) * 0.18;

    const rawScore = (timeUrgency * 0.62 + perishability * 0.25 + quantityLoad) * storageMod * 100;
    const score = Math.min(99, Math.max(5, Math.round(rawScore)));

    let tier = 'Low';
    let recommendationKey = 'ml_rec_low';
    let recommendation = 'Optimal shelf condition';
    if (score >= 70) {
      tier = 'High';
      recommendationKey = 'ml_rec_high';
      recommendation = 'Prioritize in FEFO meal prep within 24–48h';
    } else if (score >= 42) {
      tier = 'Medium';
      recommendationKey = 'ml_rec_medium';
      recommendation = 'Schedule consumption soon; monitor storage';
    }

    return { score, tier, recommendationKey, recommendation };
  }

  function getWastePatternInsights(products, events) {
    const scored = products
      .map((item) => ({
        item,
        prediction: predictWasteRisk(item)
      }))
      .sort((a, b) => b.prediction.score - a.prediction.score);

    const consumedTotal = events
      .filter((e) => e.type === 'consumed')
      .reduce((sum, e) => sum + (e.amount || 0), 0);

    const disposedTotal = events
      .filter((e) => e.type === 'disposed')
      .reduce((sum, e) => sum + (e.amount || 0), 0);

    return {
      scoredProducts: scored,
      consumedValueSaved: consumedTotal,
      disposedValueLost: disposedTotal
    };
  }

  AppNamespace.MLPredictionService = {
    predictWasteRisk,
    getWastePatternInsights
  };
})(window);
