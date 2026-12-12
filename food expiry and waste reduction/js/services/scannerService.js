/**
 * ScannerService
 * Manages live camera access via MediaDevices API, rear/front camera switching,
 * real-time barcode/QR detection via native BarcodeDetector with ZXing fallback,
 * and strict MediaStream track cleanup.
 */
(function (global) {
  'use strict';

  const AppNamespace = (global.SmartFoodApp = global.SmartFoodApp || {});

  const SUPPORTED_BARCODE_FORMATS = [
    'ean_13',
    'ean_8',
    'upc_a',
    'upc_e',
    'code_128',
    'code_39',
    'qr_code',
    'itf'
  ];

  /**
   * ZXing BarcodeFormat numeric enum map (from @zxing/library BarcodeFormat).
   * Ensures numeric format codes (e.g., 7 -> EAN_13, 11 -> QR_CODE) always resolve accurately.
   */
  const ZXING_NUMERIC_FORMAT_MAP = {
    0: 'aztec',
    1: 'codabar',
    2: 'code_39',
    3: 'code_93',
    4: 'code_128',
    5: 'data_matrix',
    6: 'ean_8',
    7: 'ean_13',
    8: 'itf',
    9: 'maxicode',
    10: 'pdf_417',
    11: 'qr_code',
    12: 'rss_14',
    13: 'rss_expanded',
    14: 'upc_a',
    15: 'upc_e',
    16: 'upc_ean_extension'
  };

  const FORMAT_ALIAS_MAP = {
    ean13: 'ean_13',
    ean_13: 'ean_13',
    ean8: 'ean_8',
    ean_8: 'ean_8',
    upca: 'upc_a',
    upc_a: 'upc_a',
    upce: 'upc_e',
    upc_e: 'upc_e',
    code128: 'code_128',
    code_128: 'code_128',
    code39: 'code_39',
    code_39: 'code_39',
    qrcode: 'qr_code',
    qr_code: 'qr_code',
    itf: 'itf',
    itf14: 'itf',
    itf_14: 'itf'
  };

  const FORMAT_DISPLAY_NAMES = {
    ean_13: 'EAN-13',
    ean_8: 'EAN-8',
    upc_a: 'UPC-A',
    upc_e: 'UPC-E',
    code_128: 'CODE-128',
    code_39: 'CODE-39',
    qr_code: 'QR Code',
    itf: 'ITF'
  };

  const ZXING_LIBRARY_CDN = 'https://unpkg.com/@zxing/library@0.21.3/umd/index.min.js';
  const ZXING_BROWSER_CDN = 'https://unpkg.com/@zxing/browser@0.1.5/umd/zxing-browser.min.js';

  const scannerState = {
    stream: null,
    videoElement: null,
    facingMode: 'environment',
    isRunning: false,
    isPaused: false,
    detector: null,
    detectorEngine: null, // 'native' | 'zxing'
    zxingCanvas: null,
    rafId: null,
    lastScanTimestamp: 0,
    lastDetectedCode: '',
    lastDetectedAt: 0,
    videoDevices: [],
    currentDeviceIndex: 0
  };

  let zxingLoadPromise = null;

  function loadScriptOnce(src) {
    return new Promise((resolve, reject) => {
      const existing = document.querySelector(`script[data-scanner-lib="${src}"]`);
      if (existing) {
        if (existing.dataset.loaded === 'true') {
          resolve();
          return;
        }
        existing.addEventListener('load', () => resolve(), { once: true });
        existing.addEventListener('error', () => reject(new Error(`Failed to load ${src}`)), { once: true });
        return;
      }

      const script = document.createElement('script');
      script.src = src;
      script.async = true;
      script.dataset.scannerLib = src;
      script.addEventListener('load', () => {
        script.dataset.loaded = 'true';
        resolve();
      }, { once: true });
      script.addEventListener('error', () => {
        reject(new Error(`Could not load scanner library from ${src}`));
      }, { once: true });
      document.head.appendChild(script);
    });
  }

  async function ensureZxingLoaded() {
    if (global.ZXing && global.ZXingBrowser) {
      return true;
    }
    if (!zxingLoadPromise) {
      zxingLoadPromise = (async () => {
        await loadScriptOnce(ZXING_LIBRARY_CDN);
        await loadScriptOnce(ZXING_BROWSER_CDN);
        return Boolean(global.ZXing && global.ZXingBrowser);
      })().catch((err) => {
        zxingLoadPromise = null;
        throw err;
      });
    }
    return zxingLoadPromise;
  }

  async function createDetectorEngine() {
    if ('BarcodeDetector' in global) {
      try {
        let formatsToUse = SUPPORTED_BARCODE_FORMATS;
        if (typeof global.BarcodeDetector.getSupportedFormats === 'function') {
          const supported = await global.BarcodeDetector.getSupportedFormats();
          const filtered = SUPPORTED_BARCODE_FORMATS.filter((fmt) => supported.includes(fmt));
          if (filtered.length > 0) {
            formatsToUse = filtered;
          }
        }
        scannerState.detector = new global.BarcodeDetector({ formats: formatsToUse });
        scannerState.detectorEngine = 'native';
        return 'native';
      } catch {
        // Fall through to ZXing if native BarcodeDetector fails initialization
      }
    }

    await ensureZxingLoaded();
    const hints = new Map();
    const formats = [
      global.ZXing.BarcodeFormat.EAN_13,
      global.ZXing.BarcodeFormat.EAN_8,
      global.ZXing.BarcodeFormat.UPC_A,
      global.ZXing.BarcodeFormat.UPC_E,
      global.ZXing.BarcodeFormat.CODE_128,
      global.ZXing.BarcodeFormat.CODE_39,
      global.ZXing.BarcodeFormat.QR_CODE,
      global.ZXing.BarcodeFormat.ITF
    ].filter((fmt) => fmt !== undefined && fmt !== null);
    hints.set(global.ZXing.DecodeHintType.POSSIBLE_FORMATS, formats);
    scannerState.detector = new global.ZXingBrowser.BrowserMultiFormatReader(hints);
    scannerState.detectorEngine = 'zxing';
    return 'zxing';
  }

  function mapMediaError(error) {
    if (!global.isSecureContext) {
      return {
        code: 'INSECURE_CONTEXT',
        message: 'Camera access requires HTTPS or localhost. Please open this app via https:// or http://localhost.'
      };
    }

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      return {
        code: 'UNSUPPORTED_MEDIA',
        message: 'This browser does not support camera access via navigator.mediaDevices.getUserMedia().'
      };
    }

    const name = error?.name || '';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
      return {
        code: 'PERMISSION_DENIED',
        message: 'Camera permission was denied. Please allow camera access in your browser site settings and click Start Camera.'
      };
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') {
      return {
        code: 'NO_CAMERA',
        message: 'No compatible camera was detected on this device.'
      };
    }
    if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') {
      return {
        code: 'CAMERA_IN_USE',
        message: 'The camera is already in use by another application or tab. Close the other app and try again.'
      };
    }

    return {
      code: 'STREAM_FAILURE',
      message: error?.message || 'Unable to start the camera stream. Please verify camera connection and permissions.'
    };
  }

  function validateScannedCode(rawValue) {
    const cleaned = String(rawValue ?? '').trim();
    // Reject empty or control-character strings
    if (!cleaned || /[\x00-\x1F\x7F]/.test(cleaned) || cleaned.length > 128) {
      return { valid: false, value: cleaned };
    }
    return { valid: true, value: cleaned };
  }

  async function refreshVideoDevices() {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      scannerState.videoDevices = devices.filter((d) => d.kind === 'videoinput');
      return scannerState.videoDevices;
    } catch {
      return [];
    }
  }

  function stopDetectionLoop() {
    if (scannerState.rafId !== null) {
      global.cancelAnimationFrame(scannerState.rafId);
      scannerState.rafId = null;
    }
  }

  function stopCamera() {
    stopDetectionLoop();

    if (scannerState.stream) {
      scannerState.stream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      });
      scannerState.stream = null;
    }

    if (scannerState.videoElement) {
      scannerState.videoElement.pause();
      scannerState.videoElement.srcObject = null;
    }

    scannerState.isRunning = false;
    scannerState.isPaused = false;
  }

  function normalizeFormatName(rawFormat) {
    if (rawFormat === null || rawFormat === undefined || rawFormat === '') return '';

    let resolved = '';

    // 1. Resolve numeric identifiers (both number 7 and numeric string "7")
    if (typeof rawFormat === 'number' || /^\d+$/.test(String(rawFormat).trim())) {
      const numericCode = Number(rawFormat);
      const zxingName = global.ZXing?.BarcodeFormat?.[numericCode];
      if (typeof zxingName === 'string') {
        resolved = zxingName;
      } else if (ZXING_NUMERIC_FORMAT_MAP[numericCode]) {
        resolved = ZXING_NUMERIC_FORMAT_MAP[numericCode];
      } else {
        return String(rawFormat);
      }
    } else {
      resolved = String(rawFormat);
    }

    // 2. Canonicalize separators/casing ("QR Code", "QR_CODE", "qr-code", "EAN-13" -> "qr_code", "ean_13")
    const canonical = resolved
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/g, '_');

    return FORMAT_ALIAS_MAP[canonical] || canonical;
  }

  function formatDisplayName(normalizedFormat, rawFallback) {
    if (FORMAT_DISPLAY_NAMES[normalizedFormat]) {
      return FORMAT_DISPLAY_NAMES[normalizedFormat];
    }
    if (normalizedFormat) {
      return normalizedFormat.toUpperCase();
    }
    return String(rawFallback || 'Unknown');
  }

  function handleCandidateDetection(rawValue, rawFormat, callbacks) {
    if (!scannerState.isRunning || scannerState.isPaused) return;

    // 1. Validate decoded barcode value separately from its format
    const validation = validateScannedCode(rawValue);
    if (!validation.valid) {
      callbacks.onError?.({
        code: 'INVALID_BARCODE',
        message: 'Decoded barcode value is empty or invalid. Hold the barcode steady inside the frame and try again.'
      });
      return;
    }

    // 2. Normalize and validate barcode format (handles both strings and numeric enum IDs)
    const normalizedFormat = normalizeFormatName(rawFormat);
    if (normalizedFormat && !SUPPORTED_BARCODE_FORMATS.includes(normalizedFormat)) {
      const readableFmt = formatDisplayName(normalizedFormat, rawFormat);
      callbacks.onError?.({
        code: 'UNSUPPORTED_FORMAT',
        format: readableFmt,
        message: `Unsupported barcode format (${readableFmt}). Supported formats: EAN-13, EAN-8, UPC-A, UPC-E, CODE-128, CODE-39, ITF, and QR Code.`
      });
      return;
    }

    const now = Date.now();
    if (
      validation.value === scannerState.lastDetectedCode &&
      now - scannerState.lastDetectedAt < 4000
    ) {
      return;
    }

    scannerState.lastDetectedCode = validation.value;
    scannerState.lastDetectedAt = now;
    pauseScanning();

    callbacks.onDetected?.({
      code: validation.value,
      format: formatDisplayName(normalizedFormat, 'Barcode'),
      formatCode: normalizedFormat || 'unknown',
      engine: scannerState.detectorEngine
    });
  }

  function startNativeDetectionLoop(videoEl, callbacks) {
    const scanIntervalMs = 180;

    const tick = async (timestamp) => {
      if (!scannerState.isRunning || scannerState.isPaused) return;

      if (
        videoEl.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
        timestamp - scannerState.lastScanTimestamp >= scanIntervalMs
      ) {
        scannerState.lastScanTimestamp = timestamp;
        try {
          const results = await scannerState.detector.detect(videoEl);
          if (Array.isArray(results) && results.length > 0 && results[0]?.rawValue) {
            handleCandidateDetection(results[0].rawValue, results[0].format, callbacks);
            return;
          }
        } catch {
          // Continue scanning on transient frame decode error
        }
      }

      if (scannerState.isRunning && !scannerState.isPaused) {
        scannerState.rafId = global.requestAnimationFrame(tick);
      }
    };

    scannerState.rafId = global.requestAnimationFrame(tick);
  }

  async function startZxingDetectionLoop(videoEl, callbacks) {
    if (!scannerState.detector || typeof scannerState.detector.decodeFromCanvas !== 'function') {
      throw new Error('ZXing canvas decoder is not initialized.');
    }

    if (!scannerState.zxingCanvas) {
      scannerState.zxingCanvas = document.createElement('canvas');
    }
    const canvas = scannerState.zxingCanvas;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const scanIntervalMs = 200;

    const tick = (timestamp) => {
      if (!scannerState.isRunning || scannerState.isPaused) return;

      if (
        ctx &&
        videoEl.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
        videoEl.videoWidth > 0 &&
        videoEl.videoHeight > 0 &&
        timestamp - scannerState.lastScanTimestamp >= scanIntervalMs
      ) {
        scannerState.lastScanTimestamp = timestamp;
        if (canvas.width !== videoEl.videoWidth || canvas.height !== videoEl.videoHeight) {
          canvas.width = videoEl.videoWidth;
          canvas.height = videoEl.videoHeight;
        }
        try {
          ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
          const result = scannerState.detector.decodeFromCanvas(canvas);
          if (result && typeof result.getText === 'function') {
            const fmt = typeof result.getBarcodeFormat === 'function'
              ? result.getBarcodeFormat()
              : null;
            handleCandidateDetection(result.getText(), fmt, callbacks);
            return;
          }
        } catch (err) {
          if (err && global.ZXing && !(err instanceof global.ZXing.NotFoundException)) {
            // Ignore transient single-frame decode errors and continue scanning
          }
        }
      }

      if (scannerState.isRunning && !scannerState.isPaused) {
        scannerState.rafId = global.requestAnimationFrame(tick);
      }
    };

    scannerState.rafId = global.requestAnimationFrame(tick);
  }

  async function beginScanningLoop(callbacks) {
    if (!scannerState.isRunning || scannerState.isPaused || !scannerState.videoElement) return;
    stopDetectionLoop();

    if (scannerState.detectorEngine === 'native') {
      startNativeDetectionLoop(scannerState.videoElement, callbacks);
    } else if (scannerState.detectorEngine === 'zxing') {
      await startZxingDetectionLoop(scannerState.videoElement, callbacks);
    }
  }

  async function startCamera(videoEl, callbacks = {}, options = {}) {
    // Avoid duplicate camera permission prompts if live stream is already active
    if (
      !options.deviceId &&
      !options.facingMode &&
      scannerState.isRunning &&
      scannerState.stream &&
      scannerState.stream.active
    ) {
      scannerState.videoElement = videoEl;
      if (videoEl.srcObject !== scannerState.stream) {
        videoEl.srcObject = scannerState.stream;
      }
      videoEl.hidden = false;
      try {
        await videoEl.play();
      } catch {
        // Ignore play errors if already playing
      }
      return { ok: true, engine: scannerState.detectorEngine || 'manual', deviceCount: scannerState.videoDevices.length };
    }

    stopCamera();
    scannerState.videoElement = videoEl;

    if (!global.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      const mapped = mapMediaError(null);
      callbacks.onError?.(mapped);
      return { ok: false, error: mapped };
    }

    const requestedFacingMode = options.facingMode || scannerState.facingMode || 'environment';
    scannerState.facingMode = requestedFacingMode;

    const constraints = options.deviceId
      ? { video: { deviceId: { exact: options.deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false }
      : { video: { facingMode: { ideal: requestedFacingMode }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false };

    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia(constraints);
    } catch (err) {
      // If environment facingMode fails on desktop/webcam with OverconstrainedError, retry generic video: true
      if (err?.name === 'OverconstrainedError' && !options.deviceId) {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        } catch (retryErr) {
          const mapped = mapMediaError(retryErr);
          callbacks.onError?.(mapped);
          return { ok: false, error: mapped };
        }
      } else {
        const mapped = mapMediaError(err);
        callbacks.onError?.(mapped);
        return { ok: false, error: mapped };
      }
    }

    scannerState.stream = stream;
    scannerState.isRunning = true;
    scannerState.isPaused = false;
    scannerState.lastDetectedCode = '';

    // Reveal video before play() so mobile/desktop browsers render frames immediately
    videoEl.hidden = false;
    videoEl.srcObject = stream;
    callbacks.onStreamReady?.();
    try {
      await videoEl.play();
    } catch {
      // Autoplay attribute handles deferred metadata start
    }

    const devices = await refreshVideoDevices();
    const activeTrack = stream.getVideoTracks()[0];
    const activeDeviceId = activeTrack?.getSettings?.().deviceId;
    if (activeDeviceId && devices.length > 0) {
      const idx = devices.findIndex((d) => d.deviceId === activeDeviceId);
      if (idx !== -1) scannerState.currentDeviceIndex = idx;
    }

    try {
      const engine = await createDetectorEngine();
      await beginScanningLoop(callbacks);
      callbacks.onStarted?.({
        engine,
        facingMode: scannerState.facingMode,
        deviceCount: devices.length
      });
      return { ok: true, engine, deviceCount: devices.length };
    } catch {
      const detectorErr = {
        code: 'DETECTOR_UNSUPPORTED',
        message: 'Live camera is active, but automatic barcode detection is unavailable (BarcodeDetector unsupported and ZXing fallback could not load). Enter the barcode number manually below.'
      };
      callbacks.onStarted?.({
        engine: 'manual',
        facingMode: scannerState.facingMode,
        deviceCount: devices.length
      });
      callbacks.onError?.(detectorErr);
      return { ok: true, engine: 'manual', warning: detectorErr };
    }
  }

  function pauseScanning() {
    scannerState.isPaused = true;
    stopDetectionLoop();
  }

  async function resumeScanning(callbacks = {}) {
    if (!scannerState.isRunning || !scannerState.videoElement) return false;
    scannerState.isPaused = false;
    scannerState.lastDetectedCode = '';
    await beginScanningLoop(callbacks);
    return true;
  }

  async function switchCamera(videoEl, callbacks = {}) {
    const devices = await refreshVideoDevices();
    if (devices.length > 1) {
      scannerState.currentDeviceIndex = (scannerState.currentDeviceIndex + 1) % devices.length;
      const nextDevice = devices[scannerState.currentDeviceIndex];
      return startCamera(videoEl, callbacks, { deviceId: nextDevice.deviceId });
    }

    const nextFacing = scannerState.facingMode === 'environment' ? 'user' : 'environment';
    return startCamera(videoEl, callbacks, { facingMode: nextFacing });
  }

  function getStatus() {
    return {
      isRunning: scannerState.isRunning,
      isPaused: scannerState.isPaused,
      facingMode: scannerState.facingMode,
      engine: scannerState.detectorEngine,
      deviceCount: scannerState.videoDevices.length
    };
  }

  function captureFrameDataUrl(videoEl) {
    const target = videoEl || scannerState.videoElement;
    if (!target || target.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !target.videoWidth) {
      return null;
    }
    const canvas = document.createElement('canvas');
    canvas.width = target.videoWidth;
    canvas.height = target.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(target, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.92);
  }

  AppNamespace.ScannerService = {
    startCamera,
    stopCamera,
    pauseScanning,
    resumeScanning,
    switchCamera,
    getStatus,
    validateScannedCode,
    normalizeFormatName,
    captureFrameDataUrl
  };
})(window);
