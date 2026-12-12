/**
 * OcrService
 * Loads Tesseract.js on-demand to extract printed expiry dates ("EXP", "Best Before", "Use By")
 * from a camera frame or uploaded package photo.
 */
(function (global) {
  'use strict';

  const AppNamespace = (global.SmartFoodApp = global.SmartFoodApp || {});

  const TESSERACT_CDN = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
  let loadPromise = null;

  const MONTHS = {
    jan: 1, january: 1,
    feb: 2, february: 2,
    mar: 3, march: 3,
    apr: 4, april: 4,
    may: 5,
    jun: 6, june: 6,
    jul: 7, july: 7,
    aug: 8, august: 8,
    sep: 9, sept: 9, september: 9,
    oct: 10, october: 10,
    nov: 11, november: 11,
    dec: 12, december: 12
  };

  function ensureTesseractLoaded() {
    if (global.Tesseract) return Promise.resolve(global.Tesseract);
    if (!loadPromise) {
      loadPromise = new Promise((resolve, reject) => {
        if (global.navigator && global.navigator.onLine === false) {
          reject(new Error('Internet connection is required to load the OCR engine.'));
          return;
        }
        const script = document.createElement('script');
        script.src = TESSERACT_CDN;
        script.async = true;
        script.addEventListener('load', () => {
          if (global.Tesseract) resolve(global.Tesseract);
          else reject(new Error('OCR library loaded without Tesseract global.'));
        }, { once: true });
        script.addEventListener('error', () => {
          loadPromise = null;
          reject(new Error('Could not download OCR engine (Tesseract.js).'));
        }, { once: true });
        document.head.appendChild(script);
      });
    }
    return loadPromise;
  }

  function toIsoDate(year, month, day) {
    const y = Number(year);
    const m = Number(month);
    const d = Number(day);
    if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
    const probe = new Date(y, m - 1, d);
    if (probe.getFullYear() !== y || probe.getMonth() !== m - 1 || probe.getDate() !== d) return null;
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }

  function lastDayOfMonth(year, month) {
    const y = Number(year);
    const m = Number(month);
    if (y < 2000 || y > 2100 || m < 1 || m > 12) return null;
    const d = new Date(y, m, 0).getDate();
    return toIsoDate(y, m, d);
  }

  function normalizeYear(rawYear) {
    const num = Number(rawYear);
    if (String(rawYear).length === 2) return 2000 + num;
    return num;
  }

  /**
   * Parses common printed food packaging date strings into YYYY-MM-DD.
   */
  function extractExpiryDateFromText(rawText) {
    const text = String(rawText || '').replace(/\r/g, '\n');
    if (!text.trim()) return null;

    const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
    const candidates = [];

    const expiryKeywordRe = /\b(exp|exp\.|expiry|best\s*before|bb|use\s*by|use\s*before|valid\s*thru)\b/i;

    const scanString = (str, basePriority) => {
      // 1. YYYY-MM-DD / YYYY/MM/DD / YYYY.MM.DD
      for (const m of str.matchAll(/\b(20\d{2})[\/\-.](\d{1,2})[\/\-.](\d{1,2})\b/g)) {
        const iso = toIsoDate(m[1], m[2], m[3]);
        if (iso) candidates.push({ iso, match: m[0], score: basePriority + 5 });
      }

      // 2. DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY (or MM/DD/YYYY if first > 12 impossible, handle both)
      for (const m of str.matchAll(/\b(\d{1,2})[\/\-.](\d{1,2})[\/\-.](20\d{2}|\d{2})\b/g)) {
        const a = Number(m[1]);
        const b = Number(m[2]);
        const y = normalizeYear(m[3]);
        let iso = null;
        if (a > 12) {
          iso = toIsoDate(y, b, a); // DD/MM/YYYY
        } else if (b > 12) {
          iso = toIsoDate(y, a, b); // MM/DD/YYYY
        } else {
          iso = toIsoDate(y, b, a); // Default DD/MM/YYYY (standard international food packaging)
        }
        if (iso) candidates.push({ iso, match: m[0], score: basePriority + 4 });
      }

      // 3. DD MMM YYYY or DD MMM YY (e.g., 15 JAN 2027)
      for (const m of str.matchAll(/\b(\d{1,2})[\s\-/.]+([A-Za-z]{3,9})[\s\-/.]+(20\d{2}|\d{2})\b/g)) {
        const monthNum = MONTHS[m[2].toLowerCase()];
        if (monthNum) {
          const iso = toIsoDate(normalizeYear(m[3]), monthNum, m[1]);
          if (iso) candidates.push({ iso, match: m[0], score: basePriority + 5 });
        }
      }

      // 4. MMM YYYY (e.g., DEC 2026) -> end of month
      for (const m of str.matchAll(/\b([A-Za-z]{3,9})[\s\-/.]+(20\d{2})\b/g)) {
        const monthNum = MONTHS[m[1].toLowerCase()];
        if (monthNum) {
          const iso = lastDayOfMonth(m[2], monthNum);
          if (iso) candidates.push({ iso, match: m[0], score: basePriority + 2 });
        }
      }

      // 5. MM/YYYY -> end of month
      for (const m of str.matchAll(/\b(\d{1,2})[\/\-.](20\d{2})\b/g)) {
        const iso = lastDayOfMonth(m[2], m[1]);
        if (iso) candidates.push({ iso, match: m[0], score: basePriority + 1 });
      }
    };

    lines.forEach((line) => {
      const priority = expiryKeywordRe.test(line) ? 20 : 0;
      scanString(line, priority);
    });

    if (candidates.length === 0) {
      scanString(text, 0);
    }

    if (candidates.length === 0) return null;
    candidates.sort((a, b) => b.score - a.score);
    return candidates[0];
  }

  async function recognizeExpiryFromImage(imageSource, onProgress) {
    try {
      const Tesseract = await ensureTesseractLoaded();
      const result = await Tesseract.recognize(imageSource, 'eng', {
        logger: (info) => {
          if (info?.status === 'recognizing text' && typeof onProgress === 'function') {
            onProgress(Math.round((info.progress || 0) * 100));
          }
        }
      });

      const rawText = (result?.data?.text || '').trim();
      const parsed = extractExpiryDateFromText(rawText);

      if (!parsed) {
        return {
          ok: false,
          rawText,
          message: 'No clear date could be read from the image. Please enter the printed expiry date manually.'
        };
      }

      return {
        ok: true,
        expiryDate: parsed.iso,
        matchedText: parsed.match,
        rawText
      };
    } catch (err) {
      return {
        ok: false,
        rawText: '',
        message: err?.message || 'OCR recognition failed. Please enter the expiry date manually.'
      };
    }
  }

  AppNamespace.OcrService = {
    extractExpiryDateFromText,
    recognizeExpiryFromImage
  };
})(window);
