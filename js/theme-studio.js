/* ==========================================================================
   StrictAI Ambient Glass Theme Studio (v3.7.0)
   Zero-dependency, zero-emoji UMD module shared across /, /ios, and /app/.
   WCAG AA Auto-Contrast Engine + 60fps Conic Color Wheel + Cross-Tab Sync.
   ========================================================================== */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.StrictThemeStudio = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var STORAGE_KEY = 'strictai_theme_studio';
  var WHEEL_SIZE = 184;
  var WHEEL_RADIUS = 88;
  var MIN_WCAG_RATIO = 4.6;
  var TELEMETRY_THROTTLE_MS = 650;

  var PRESETS = {
    graphite: {
      id: 'graphite',
      label: 'Базовий Graphite',
      hue: 220,
      sat: 0,
      intensity: 0,
      swatch: '#52525B'
    },
    aurora: {
      id: 'aurora',
      label: 'Aurora Glass',
      hue: 196,
      sat: 78,
      intensity: 68,
      swatch: '#0EA5E9'
    },
    indigo: {
      id: 'indigo',
      label: 'Cyber Indigo',
      hue: 246,
      sat: 82,
      intensity: 74,
      swatch: '#6366F1'
    },
    emerald: {
      id: 'emerald',
      label: 'Soft Emerald',
      hue: 158,
      sat: 70,
      intensity: 64,
      swatch: '#10B981'
    }
  };

  var PRESET_ORDER = ['graphite', 'aurora', 'indigo', 'emerald'];

  var DEFAULT_STATE = {
    preset: 'graphite',
    hue: 220,
    sat: 10,
    intensity: 0
  };

  var state = {
    preset: DEFAULT_STATE.preset,
    hue: DEFAULT_STATE.hue,
    sat: DEFAULT_STATE.sat,
    intensity: DEFAULT_STATE.intensity
  };

  var ui = {
    mounted: false,
    open: false,
    rootEl: null,
    fabEl: null,
    panelEl: null,
    canvasEl: null,
    wheelBaseCanvas: null,
    intensityEl: null,
    intensityValEl: null,
    wheelMetaEl: null,
    contrastBadgeEl: null,
    contrastDotEl: null,
    contrastTextEl: null,
    presetBtns: {},
    resetBtnEl: null,
    closeBtnEl: null,
    rafId: 0,
    dragging: false,
    telemetryTimer: 0,
    lastTelemetryAt: 0,
    themeObserver: null
  };

  /* ========================================================================
     Color Math & WCAG AA Auto-Contrast Engine
     ======================================================================== */
  function clamp(val, min, max) {
    var n = Number(val);
    if (!Number.isFinite(n)) return min;
    return Math.max(min, Math.min(max, n));
  }

  function normalizeHue(h) {
    var n = Number(h);
    if (!Number.isFinite(n)) return 0;
    return ((n % 360) + 360) % 360;
  }

  function hslToRgb(h, s, l) {
    var hue = normalizeHue(h);
    var sat = clamp(s, 0, 100) / 100;
    var lit = clamp(l, 0, 100) / 100;
    var c = (1 - Math.abs(2 * lit - 1)) * sat;
    var x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
    var m = lit - c / 2;
    var r = 0;
    var g = 0;
    var b = 0;

    if (hue < 60) {
      r = c; g = x;
    } else if (hue < 120) {
      r = x; g = c;
    } else if (hue < 180) {
      g = c; b = x;
    } else if (hue < 240) {
      g = x; b = c;
    } else if (hue < 300) {
      r = x; b = c;
    } else {
      r = c; b = x;
    }

    return [
      Math.round((r + m) * 255),
      Math.round((g + m) * 255),
      Math.round((b + m) * 255)
    ];
  }

  function channelToLinear(c255) {
    var srgb = clamp(c255, 0, 255) / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
  }

  function relativeLuminance(r, g, b) {
    return (
      0.2126 * channelToLinear(r) +
      0.7152 * channelToLinear(g) +
      0.0722 * channelToLinear(b)
    );
  }

  function contrastRatio(lum1, lum2) {
    var lighter = Math.max(lum1, lum2);
    var darker = Math.min(lum1, lum2);
    return (lighter + 0.05) / (darker + 0.05);
  }

  var LUM_WHITE = relativeLuminance(255, 255, 255);
  var LUM_DARK_INK = relativeLuminance(9, 9, 11);
  var LUM_DARK_SURFACE_BTN = relativeLuminance(250, 250, 250);

  function rgbToHex(rgb) {
    var hex = '#';
    for (var i = 0; i < 3; i++) {
      var part = clamp(rgb[i], 0, 255).toString(16).toUpperCase();
      hex += part.length === 1 ? '0' + part : part;
    }
    return hex;
  }

  function computeAccessibleAccent(hue, sat, isDark) {
    var h = normalizeHue(hue);
    var s = clamp(sat, 0, 100);
    var l = isDark ? 66 : 34;

    var rgb = hslToRgb(h, s, l);
    var lum = relativeLuminance(rgb[0], rgb[1], rgb[2]);
    var cWhite = contrastRatio(lum, LUM_WHITE);
    var cDark = contrastRatio(lum, LUM_DARK_INK);

    var fg = cWhite >= cDark ? '#FFFFFF' : '#09090B';
    var fgLum = fg === '#FFFFFF' ? LUM_WHITE : LUM_DARK_INK;
    var ratio = fg === '#FFFFFF' ? cWhite : cDark;
    var step = fg === '#FFFFFF' ? -0.5 : 0.5;

    while (ratio < MIN_WCAG_RATIO && l > 0 && l < 100) {
      l = clamp(l + step, 0, 100);
      rgb = hslToRgb(h, s, l);
      lum = relativeLuminance(rgb[0], rgb[1], rgb[2]);
      ratio = contrastRatio(lum, fgLum);
    }

    var hoverDir = fg === '#FFFFFF' ? -1 : 1;
    var hoverL = clamp(l + hoverDir * 4, 0, 100);
    var hoverRgb = hslToRgb(h, s, hoverL);
    var hoverLum = relativeLuminance(hoverRgb[0], hoverRgb[1], hoverRgb[2]);
    var hoverRatio = contrastRatio(hoverLum, fgLum);
    if (hoverRatio < MIN_WCAG_RATIO) {
      hoverL = clamp(l - hoverDir * 4, 0, 100);
      hoverRgb = hslToRgb(h, s, hoverL);
      hoverLum = relativeLuminance(hoverRgb[0], hoverRgb[1], hoverRgb[2]);
      hoverRatio = contrastRatio(hoverLum, fgLum);
      while (hoverRatio < MIN_WCAG_RATIO && hoverL > 0 && hoverL < 100) {
        hoverL = clamp(hoverL + step, 0, 100);
        hoverRgb = hslToRgb(h, s, hoverL);
        hoverLum = relativeLuminance(hoverRgb[0], hoverRgb[1], hoverRgb[2]);
        hoverRatio = contrastRatio(hoverLum, fgLum);
      }
    }

    var hex = rgbToHex(rgb);
    var hoverHex = rgbToHex(hoverRgb);
    return {
      accent: hex,
      hex: hex,
      hover: hoverHex,
      hoverHex: hoverHex,
      hoverRatio: hoverRatio,
      fg: fg,
      contrastRatio: ratio,
      ratio: ratio,
      hue: h,
      sat: s,
      lightness: l,
      hoverLightness: hoverL,
      lum: lum
    };
  }

  /* ========================================================================
     State Persistence & Telemetry
     ======================================================================== */
  function isBrowser() {
    return typeof window !== 'undefined' && typeof document !== 'undefined';
  }

  function getCurrentHtmlTheme() {
    if (!isBrowser() || !document.documentElement) return 'light';
    return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
  }

  function sanitizeState(raw) {
    if (!raw || typeof raw !== 'object') {
      return {
        preset: DEFAULT_STATE.preset,
        hue: DEFAULT_STATE.hue,
        sat: DEFAULT_STATE.sat,
        intensity: DEFAULT_STATE.intensity
      };
    }
    var presetId = typeof raw.preset === 'string' && (PRESETS[raw.preset] || raw.preset === 'custom')
      ? raw.preset
      : 'custom';
    var hue = Math.round(normalizeHue(raw.hue !== undefined ? raw.hue : DEFAULT_STATE.hue));
    var sat = Math.round(clamp(raw.sat !== undefined ? raw.sat : DEFAULT_STATE.sat, 0, 100));
    var intensity = Math.round(clamp(raw.intensity !== undefined ? raw.intensity : DEFAULT_STATE.intensity, 0, 100));

    if (presetId === 'graphite') {
      intensity = 0;
    }

    return {
      preset: presetId,
      hue: hue,
      sat: sat,
      intensity: intensity
    };
  }

  function loadStoredState() {
    if (!isBrowser()) return sanitizeState(DEFAULT_STATE);
    try {
      var raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return sanitizeState(DEFAULT_STATE);
      return sanitizeState(JSON.parse(raw));
    } catch (_err) {
      return sanitizeState(DEFAULT_STATE);
    }
  }

  function saveStoredState(nextState) {
    if (!isBrowser()) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
        preset: nextState.preset,
        hue: nextState.hue,
        sat: nextState.sat,
        intensity: nextState.intensity
      }));
    } catch (_err) {
      /* Ignore storage quota or restricted context errors */
    }
  }

  function dispatchTelemetryNow(currentState, contrastVal) {
    if (!isBrowser()) return;
    var payload = {
      preset: String(currentState.preset || 'graphite'),
      hue: Math.round(currentState.hue),
      sat: Math.round(currentState.sat),
      intensity: Math.round(currentState.intensity),
      theme: getCurrentHtmlTheme(),
      contrast: Number(contrastVal.toFixed(2))
    };
    try {
      if (window.StrictTelemetry && typeof window.StrictTelemetry.track === 'function') {
        window.StrictTelemetry.track('theme_studio_changed', payload);
      } else if (window.StrictAppTelemetry && typeof window.StrictAppTelemetry.track === 'function') {
        window.StrictAppTelemetry.track('theme_studio_changed', payload);
      }
    } catch (_err) {
      /* Never let telemetry errors break UI */
    }
  }

  function emitThrottledTelemetry(currentState, contrastVal) {
    if (!isBrowser()) return;
    var now = Date.now();
    var elapsed = now - ui.lastTelemetryAt;
    if (ui.telemetryTimer) {
      window.clearTimeout(ui.telemetryTimer);
      ui.telemetryTimer = 0;
    }
    if (elapsed >= TELEMETRY_THROTTLE_MS) {
      ui.lastTelemetryAt = now;
      dispatchTelemetryNow(currentState, contrastVal);
      return;
    }
    ui.telemetryTimer = window.setTimeout(function () {
      ui.telemetryTimer = 0;
      ui.lastTelemetryAt = Date.now();
      dispatchTelemetryNow(state, contrastVal);
    }, TELEMETRY_THROTTLE_MS - elapsed);
  }

  /* ========================================================================
     Apply CSS Variables & Ambient Class
     ======================================================================== */
  function applyState(nextRaw, opts) {
    var options = opts || {};
    state = sanitizeState(nextRaw);

    if (!isBrowser() || !document.documentElement) {
      return getState();
    }

    var rootEl = document.documentElement;
    var rootStyle = rootEl.style;
    var isDark = getCurrentHtmlTheme() === 'dark';
    var isActive = state.preset !== 'graphite' && state.intensity > 0;
    var t = state.intensity / 100;
    var h = Math.round(state.hue);
    var s = Math.round(state.sat);

    var acc = computeAccessibleAccent(h, s, isDark);
    var baseRatio = isDark
      ? contrastRatio(LUM_DARK_SURFACE_BTN, LUM_DARK_INK)
      : contrastRatio(LUM_WHITE, LUM_DARK_INK);
    var activeRatio = isActive ? acc.ratio : baseRatio;

    rootStyle.setProperty('--amb-hue', String(h));
    rootStyle.setProperty('--amb-sat', s + '%');
    rootStyle.setProperty('--amb-intensity', String(state.intensity));
    rootStyle.setProperty('--amb-t', t.toFixed(3));

    if (isActive) {
      var borderL = isDark ? 64 : 40;
      var borderAlpha = (0.18 + 0.24 * t).toFixed(3);
      var glowL = isDark ? 56 : 46;
      var glowAlpha = (0.12 + 0.18 * t).toFixed(3);
      var auraAlpha = (0.18 + 0.26 * t).toFixed(3);
      var glassAlpha = isDark
        ? (0.90 - 0.22 * t).toFixed(3)
        : (0.92 - 0.20 * t).toFixed(3);
      var highlightAlpha = isDark ? '0.06' : '0.48';

      rootStyle.setProperty('--amb-accent', acc.hex);
      rootStyle.setProperty('--amb-accent-hover', acc.hoverHex);
      rootStyle.setProperty('--amb-accent-fg', acc.fg);
      rootStyle.setProperty('--amb-border', 'hsla(' + h + ', ' + Math.max(24, s) + '%, ' + borderL + '%, ' + borderAlpha + ')');
      rootStyle.setProperty(
        '--amb-glow',
        '0 10px 30px -8px hsla(' + h + ', ' + Math.max(28, s) + '%, ' + glowL + '%, ' + glowAlpha + '), inset 0 1px 0 rgba(255, 255, 255, ' + highlightAlpha + ')'
      );
      rootStyle.setProperty(
        '--amb-glass-bg',
        isDark
          ? 'rgba(18, 18, 21, ' + glassAlpha + ')'
          : 'rgba(255, 255, 255, ' + glassAlpha + ')'
      );
      rootStyle.setProperty('--amb-aura-color', 'hsla(' + h + ', ' + Math.max(30, s) + '%, ' + (isDark ? 60 : 48) + '%, ' + auraAlpha + ')');
      rootStyle.setProperty('--amb-blur', (4 + 14 * t).toFixed(1) + 'px');
      rootStyle.setProperty('--amb-sat-filter', Math.round(100 + 40 * t) + '%');
      rootStyle.setProperty('--amb-sphere-opacity', (0.16 + 0.34 * t).toFixed(3));
      rootStyle.setProperty('--amb-sphere-1', 'hsla(' + h + ', ' + Math.max(36, s) + '%, ' + (isDark ? 54 : 62) + '%, 0.72)');
      rootStyle.setProperty('--amb-sphere-2', 'hsla(' + ((h + 38) % 360) + ', ' + Math.max(36, s) + '%, ' + (isDark ? 50 : 64) + '%, 0.62)');
      rootStyle.setProperty('--amb-sphere-3', 'hsla(' + ((h + 320) % 360) + ', ' + Math.max(30, s) + '%, ' + (isDark ? 48 : 66) + '%, 0.56)');
    } else {
      rootStyle.setProperty('--amb-accent', isDark ? '#FAFAFA' : '#09090B');
      rootStyle.setProperty('--amb-accent-hover', isDark ? '#E4E4E7' : '#27272A');
      rootStyle.setProperty('--amb-accent-fg', isDark ? '#09090B' : '#FFFFFF');
      rootStyle.setProperty('--amb-border', isDark ? '#27272A' : '#E4E4E7');
      rootStyle.setProperty('--amb-glow', 'none');
      rootStyle.setProperty('--amb-glass-bg', isDark ? '#121215' : '#FFFFFF');
      rootStyle.setProperty('--amb-aura-color', 'transparent');
      rootStyle.setProperty('--amb-blur', '0px');
      rootStyle.setProperty('--amb-sat-filter', '100%');
      rootStyle.setProperty('--amb-sphere-opacity', '0');
    }

    rootEl.classList.toggle('sa-ambient-active', isActive);

    if (ui.mounted) {
      syncUI(isActive ? acc.hex : (isDark ? '#FAFAFA' : '#09090B'), activeRatio);
    }

    if (!options.skipSave) {
      saveStoredState(state);
    }
    if (!options.skipTelemetry) {
      emitThrottledTelemetry(state, activeRatio);
    }

    return getState();
  }

  /* ========================================================================
     60fps Conic Color Wheel Renderer & Pointer/Keyboard Interaction
     ======================================================================== */
  function buildWheelBaseCanvas() {
    var offscreen = document.createElement('canvas');
    offscreen.width = WHEEL_SIZE;
    offscreen.height = WHEEL_SIZE;
    var ctx = offscreen.getContext('2d');
    if (!ctx) return offscreen;

    var img = ctx.createImageData(WHEEL_SIZE, WHEEL_SIZE);
    var data = img.data;
    var cx = WHEEL_SIZE / 2;
    var cy = WHEEL_SIZE / 2;
    var rMax = WHEEL_RADIUS;

    for (var y = 0; y < WHEEL_SIZE; y++) {
      for (var x = 0; x < WHEEL_SIZE; x++) {
        var dx = x - cx;
        var dy = y - cy;
        var dist = Math.sqrt(dx * dx + dy * dy);
        var idx = (y * WHEEL_SIZE + x) * 4;

        if (dist > rMax + 1) {
          data[idx + 3] = 0;
          continue;
        }

        var angleRad = Math.atan2(dy, dx);
        var hueDeg = ((angleRad * 180) / Math.PI + 360) % 360;
        var satPct = Math.min(100, (dist / rMax) * 100);
        var rgb = hslToRgb(hueDeg, satPct, 52);

        var alpha = 255;
        if (dist > rMax - 1) {
          alpha = Math.round(clamp(rMax + 1 - dist, 0, 1) * 255);
        }

        data[idx] = rgb[0];
        data[idx + 1] = rgb[1];
        data[idx + 2] = rgb[2];
        data[idx + 3] = alpha;
      }
    }

    ctx.putImageData(img, 0, 0);
    return offscreen;
  }

  function renderColorWheel() {
    if (!ui.canvasEl) return;
    var ctx = ui.canvasEl.getContext('2d');
    if (!ctx) return;

    if (!ui.wheelBaseCanvas) {
      ui.wheelBaseCanvas = buildWheelBaseCanvas();
    }

    ctx.clearRect(0, 0, WHEEL_SIZE, WHEEL_SIZE);
    ctx.drawImage(ui.wheelBaseCanvas, 0, 0);

    var cx = WHEEL_SIZE / 2;
    var cy = WHEEL_SIZE / 2;
    var rad = (normalizeHue(state.hue) * Math.PI) / 180;
    var r = (clamp(state.sat, 0, 100) / 100) * WHEEL_RADIUS;
    var rx = cx + Math.cos(rad) * r;
    var ry = cy + Math.sin(rad) * r;

    var previewRgb = hslToRgb(state.hue, state.sat, 52);

    ctx.save();
    ctx.beginPath();
    ctx.arc(rx, ry, 8, 0, Math.PI * 2);
    ctx.fillStyle = rgbToHex(previewRgb);
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#FFFFFF';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(rx, ry, 9.5, 0, Math.PI * 2);
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(9, 9, 11, 0.55)';
    ctx.stroke();
    ctx.restore();
  }

  function scheduleWheelRender() {
    if (!isBrowser() || ui.rafId) return;
    ui.rafId = window.requestAnimationFrame(function () {
      ui.rafId = 0;
      renderColorWheel();
    });
  }

  function updateFromWheelCoords(clientX, clientY) {
    if (!ui.canvasEl) return;
    var rect = ui.canvasEl.getBoundingClientRect();
    var scaleX = rect.width > 0 ? WHEEL_SIZE / rect.width : 1;
    var scaleY = rect.height > 0 ? WHEEL_SIZE / rect.height : 1;
    var x = (clientX - rect.left) * scaleX - WHEEL_SIZE / 2;
    var y = (clientY - rect.top) * scaleY - WHEEL_SIZE / 2;
    var dist = Math.sqrt(x * x + y * y);
    var nextHue = Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360);
    var nextSat = Math.round(clamp((dist / WHEEL_RADIUS) * 100, 0, 100));
    var nextIntensity = state.intensity === 0 ? 60 : state.intensity;

    applyState({
      preset: 'custom',
      hue: nextHue,
      sat: nextSat,
      intensity: nextIntensity
    });
  }

  function handleWheelKeyDown(e) {
    var step = e.shiftKey ? 15 : 5;
    var handled = true;
    var nextHue = state.hue;
    var nextSat = state.sat;

    if (e.key === 'ArrowRight') {
      nextHue = normalizeHue(nextHue + step);
    } else if (e.key === 'ArrowLeft') {
      nextHue = normalizeHue(nextHue - step);
    } else if (e.key === 'ArrowUp') {
      nextSat = clamp(nextSat + step, 0, 100);
    } else if (e.key === 'ArrowDown') {
      nextSat = clamp(nextSat - step, 0, 100);
    } else if (e.key === 'Home') {
      nextSat = 0;
    } else if (e.key === 'End') {
      nextSat = 100;
    } else {
      handled = false;
    }

    if (!handled) return;
    e.preventDefault();

    var nextIntensity = state.intensity === 0 ? 60 : state.intensity;
    applyState({
      preset: 'custom',
      hue: nextHue,
      sat: nextSat,
      intensity: nextIntensity
    });
  }

  /* ========================================================================
     DOM Injection & SVG Icons (Zero Emojis)
     ======================================================================== */
  function createSvgIcon(kind) {
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.8');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');

    if (kind === 'palette') {
      svg.setAttribute('width', '16');
      svg.setAttribute('height', '16');
      var p1 = document.createElementNS(ns, 'path');
      p1.setAttribute('d', 'M12 21a9 9 0 1 1 8.9-10.4c.2 1.4-.9 2.4-2.3 2.4h-2.1a1.9 1.9 0 0 0-1.9 1.9c0 .5.2 1 .5 1.4.4.5.6 1 .5 1.7A3 3 0 0 1 12 21z');
      svg.appendChild(p1);
      var dots = [
        ['7.5', '10.5'],
        ['10.5', '7.5'],
        ['15.5', '8.5']
      ];
      for (var i = 0; i < dots.length; i++) {
        var c = document.createElementNS(ns, 'circle');
        c.setAttribute('cx', dots[i][0]);
        c.setAttribute('cy', dots[i][1]);
        c.setAttribute('r', '1');
        c.setAttribute('fill', 'currentColor');
        svg.appendChild(c);
      }
    } else if (kind === 'check') {
      svg.setAttribute('width', '13');
      svg.setAttribute('height', '13');
      var pCheck = document.createElementNS(ns, 'path');
      pCheck.setAttribute('d', 'M5 12.5l4.2 4.2L19 7');
      svg.appendChild(pCheck);
    } else if (kind === 'reset') {
      svg.setAttribute('width', '14');
      svg.setAttribute('height', '14');
      var pReset1 = document.createElementNS(ns, 'path');
      pReset1.setAttribute('d', 'M3 12a9 9 0 1 0 3-6.7L3 8');
      var pReset2 = document.createElementNS(ns, 'path');
      pReset2.setAttribute('d', 'M3 3v5h5');
      svg.appendChild(pReset1);
      svg.appendChild(pReset2);
    } else if (kind === 'close') {
      svg.setAttribute('width', '14');
      svg.setAttribute('height', '14');
      var pClose = document.createElementNS(ns, 'path');
      pClose.setAttribute('d', 'M18 6L6 18M6 6l12 12');
      svg.appendChild(pClose);
    }

    return svg;
  }

  function setOpen(nextOpen) {
    ui.open = Boolean(nextOpen);
    if (!ui.panelEl || !ui.fabEl) return;
    ui.panelEl.classList.toggle('is-open', ui.open);
    ui.panelEl.setAttribute('aria-hidden', ui.open ? 'false' : 'true');
    ui.fabEl.setAttribute('aria-expanded', ui.open ? 'true' : 'false');
    if (ui.open) {
      scheduleWheelRender();
    }
  }

  function syncUI(swatchHex, contrastVal) {
    if (!ui.mounted) return;

    if (ui.intensityEl) {
      ui.intensityEl.value = String(state.intensity);
      ui.intensityEl.setAttribute('aria-valuenow', String(state.intensity));
    }
    if (ui.intensityValEl) {
      ui.intensityValEl.textContent = state.intensity + '%';
    }
    if (ui.wheelMetaEl) {
      ui.wheelMetaEl.textContent = 'H ' + state.hue + ' deg  |  S ' + state.sat + '%';
    }
    if (ui.canvasEl) {
      ui.canvasEl.setAttribute('aria-valuenow', String(state.hue));
      ui.canvasEl.setAttribute('aria-valuetext', 'Відтінок ' + state.hue + ' градусів, насиченість ' + state.sat + '%');
    }
    if (ui.contrastDotEl) {
      ui.contrastDotEl.style.backgroundColor = swatchHex;
    }
    if (ui.contrastTextEl) {
      ui.contrastTextEl.textContent = 'AA ' + contrastVal.toFixed(1) + ':1';
    }

    for (var i = 0; i < PRESET_ORDER.length; i++) {
      var pid = PRESET_ORDER[i];
      var btn = ui.presetBtns[pid];
      if (!btn) continue;
      var active = state.preset === pid;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }

    scheduleWheelRender();
  }

  function buildUI() {
    if (!isBrowser() || !document.body) return;
    if (document.getElementById('sa-theme-studio-root')) {
      ui.rootEl = document.getElementById('sa-theme-studio-root');
      ui.mounted = true;
      return;
    }

    var rootEl = document.createElement('div');
    rootEl.id = 'sa-theme-studio-root';

    /* Ambient Mesh with 3 soft light spheres */
    var mesh = document.createElement('div');
    mesh.className = 'sa-ambient-mesh';
    mesh.setAttribute('aria-hidden', 'true');
    for (var i = 1; i <= 3; i++) {
      var sphere = document.createElement('span');
      sphere.className = 'sa-ambient-sphere is-' + i;
      mesh.appendChild(sphere);
    }
    rootEl.appendChild(mesh);

    /* Floating Glassmorphic Palette FAB */
    var fab = document.createElement('button');
    fab.type = 'button';
    fab.id = 'sa-theme-studio-fab';
    fab.setAttribute('aria-label', 'Відкрити студію атмосфери та палітри');
    fab.setAttribute('aria-expanded', 'false');
    fab.setAttribute('aria-controls', 'sa-theme-studio-panel');

    var fabSwatch = document.createElement('span');
    fabSwatch.className = 'sa-fab-swatch';
    fabSwatch.setAttribute('aria-hidden', 'true');

    var fabLabel = document.createElement('span');
    fabLabel.className = 'sa-fab-label';
    fabLabel.textContent = 'Атмосфера';

    fab.appendChild(createSvgIcon('palette'));
    fab.appendChild(fabSwatch);
    fab.appendChild(fabLabel);
    rootEl.appendChild(fab);

    /* Compact Glassmorphic Control Panel */
    var panel = document.createElement('section');
    panel.id = 'sa-theme-studio-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-labelledby', 'sa-ts-heading');
    panel.setAttribute('aria-hidden', 'true');

    var head = document.createElement('div');
    head.className = 'sa-ts-head';

    var titleGroup = document.createElement('div');
    titleGroup.className = 'sa-ts-title-group';
    var heading = document.createElement('h3');
    heading.id = 'sa-ts-heading';
    heading.className = 'sa-ts-title';
    heading.textContent = 'Атмосфера та палітра';
    titleGroup.appendChild(heading);

    var headActions = document.createElement('div');
    headActions.className = 'sa-ts-head-actions';

    var contrastBadge = document.createElement('span');
    contrastBadge.id = 'sa-theme-contrast-badge';
    contrastBadge.setAttribute('title', 'Автоматичний контраст WCAG AA');
    var contrastDot = document.createElement('span');
    contrastDot.className = 'sa-ts-contrast-dot';
    contrastDot.setAttribute('aria-hidden', 'true');
    var contrastText = document.createElement('span');
    contrastText.textContent = 'AA 19.5:1';
    contrastBadge.appendChild(contrastDot);
    contrastBadge.appendChild(contrastText);

    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'sa-ts-close-btn';
    closeBtn.setAttribute('aria-label', 'Закрити панель палітри');
    closeBtn.appendChild(createSvgIcon('close'));

    headActions.appendChild(contrastBadge);
    headActions.appendChild(closeBtn);
    head.appendChild(titleGroup);
    head.appendChild(headActions);
    panel.appendChild(head);

    /* Interactive Conic Color Wheel */
    var wheelWrap = document.createElement('div');
    wheelWrap.className = 'sa-ts-wheel-wrap';

    var canvas = document.createElement('canvas');
    canvas.id = 'sa-color-wheel-canvas';
    canvas.width = WHEEL_SIZE;
    canvas.height = WHEEL_SIZE;
    canvas.tabIndex = 0;
    canvas.setAttribute('role', 'slider');
    canvas.setAttribute('aria-label', 'Колірне коло атмосфери');
    canvas.setAttribute('aria-valuemin', '0');
    canvas.setAttribute('aria-valuemax', '360');
    canvas.setAttribute('aria-valuenow', String(state.hue));

    var wheelMeta = document.createElement('div');
    wheelMeta.className = 'sa-ts-wheel-meta';
    wheelMeta.textContent = 'H ' + state.hue + ' deg  |  S ' + state.sat + '%';

    wheelWrap.appendChild(canvas);
    wheelWrap.appendChild(wheelMeta);
    panel.appendChild(wheelWrap);

    /* Intensity Slider */
    var sliderBlock = document.createElement('div');
    sliderBlock.className = 'sa-ts-slider-block';

    var sliderRow = document.createElement('div');
    sliderRow.className = 'sa-ts-slider-row';
    var sliderLabel = document.createElement('label');
    sliderLabel.setAttribute('for', 'sa-theme-intensity');
    sliderLabel.textContent = 'Інтенсивність скла';
    var sliderVal = document.createElement('span');
    sliderVal.className = 'sa-ts-slider-val';
    sliderVal.textContent = state.intensity + '%';
    sliderRow.appendChild(sliderLabel);
    sliderRow.appendChild(sliderVal);

    var slider = document.createElement('input');
    slider.type = 'range';
    slider.id = 'sa-theme-intensity';
    slider.min = '0';
    slider.max = '100';
    slider.step = '1';
    slider.value = String(state.intensity);
    slider.setAttribute('aria-label', 'Інтенсивність атмосферного скла');

    sliderBlock.appendChild(sliderRow);
    sliderBlock.appendChild(slider);
    panel.appendChild(sliderBlock);

    /* 4 Quick Presets */
    var presetsGrid = document.createElement('div');
    presetsGrid.className = 'sa-ts-presets';
    presetsGrid.setAttribute('role', 'group');
    presetsGrid.setAttribute('aria-label', 'Швидкі пресети атмосфери');

    for (var pIdx = 0; pIdx < PRESET_ORDER.length; pIdx++) {
      var pKey = PRESET_ORDER[pIdx];
      var preset = PRESETS[pKey];
      var pBtn = document.createElement('button');
      pBtn.type = 'button';
      pBtn.className = 'sa-ts-preset-btn';
      pBtn.setAttribute('data-theme-preset', preset.id);
      pBtn.setAttribute('aria-pressed', 'false');

      var pLeft = document.createElement('span');
      pLeft.className = 'sa-ts-preset-left';
      var pDot = document.createElement('span');
      pDot.className = 'sa-ts-preset-dot';
      pDot.style.backgroundColor = preset.swatch;
      pDot.setAttribute('aria-hidden', 'true');
      var pName = document.createElement('span');
      pName.className = 'sa-ts-preset-name';
      pName.textContent = preset.label;
      pLeft.appendChild(pDot);
      pLeft.appendChild(pName);

      var pCheck = document.createElement('span');
      pCheck.className = 'sa-ts-preset-check';
      pCheck.setAttribute('aria-hidden', 'true');
      pCheck.appendChild(createSvgIcon('check'));

      pBtn.appendChild(pLeft);
      pBtn.appendChild(pCheck);
      presetsGrid.appendChild(pBtn);
      ui.presetBtns[preset.id] = pBtn;
    }
    panel.appendChild(presetsGrid);

    /* Reset Button */
    var resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.id = 'sa-theme-reset-btn';
    resetBtn.appendChild(createSvgIcon('reset'));
    var resetSpan = document.createElement('span');
    resetSpan.textContent = 'Скинути до базової';
    resetBtn.appendChild(resetSpan);
    panel.appendChild(resetBtn);

    rootEl.appendChild(panel);
    document.body.appendChild(rootEl);

    ui.rootEl = rootEl;
    ui.fabEl = fab;
    ui.panelEl = panel;
    ui.canvasEl = canvas;
    ui.intensityEl = slider;
    ui.intensityValEl = sliderVal;
    ui.wheelMetaEl = wheelMeta;
    ui.contrastBadgeEl = contrastBadge;
    ui.contrastDotEl = contrastDot;
    ui.contrastTextEl = contrastText;
    ui.resetBtnEl = resetBtn;
    ui.closeBtnEl = closeBtn;
    ui.mounted = true;

    bindEvents();
    applyState(state, { skipSave: true, skipTelemetry: true });
  }

  function bindEvents() {
    if (!ui.mounted) return;

    ui.fabEl.addEventListener('click', function () {
      setOpen(!ui.open);
    });

    ui.closeBtnEl.addEventListener('click', function () {
      setOpen(false);
      ui.fabEl.focus();
    });

    document.addEventListener('click', function (e) {
      if (!ui.open || !ui.rootEl) return;
      if (!ui.rootEl.contains(e.target)) {
        setOpen(false);
      }
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && ui.open) {
        setOpen(false);
        if (ui.fabEl) ui.fabEl.focus();
      }
    });

    ui.canvasEl.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      ui.dragging = true;
      if (typeof ui.canvasEl.setPointerCapture === 'function') {
        try {
          ui.canvasEl.setPointerCapture(e.pointerId);
        } catch (_err) {
          /* Ignore capture errors */
        }
      }
      updateFromWheelCoords(e.clientX, e.clientY);
    });

    ui.canvasEl.addEventListener('pointermove', function (e) {
      if (!ui.dragging) return;
      updateFromWheelCoords(e.clientX, e.clientY);
    });

    function endDrag(e) {
      if (!ui.dragging) return;
      ui.dragging = false;
      if (typeof ui.canvasEl.releasePointerCapture === 'function') {
        try {
          ui.canvasEl.releasePointerCapture(e.pointerId);
        } catch (_err) {
          /* Ignore release errors */
        }
      }
    }

    ui.canvasEl.addEventListener('pointerup', endDrag);
    ui.canvasEl.addEventListener('pointercancel', endDrag);
    ui.canvasEl.addEventListener('keydown', handleWheelKeyDown);

    ui.intensityEl.addEventListener('input', function () {
      var val = Math.round(clamp(ui.intensityEl.value, 0, 100));
      var nextPreset = val === 0 && state.preset === 'graphite'
        ? 'graphite'
        : (state.preset === 'graphite' && val > 0 ? 'custom' : state.preset);
      applyState({
        preset: nextPreset,
        hue: state.hue,
        sat: state.sat,
        intensity: val
      });
    });

    for (var i = 0; i < PRESET_ORDER.length; i++) {
      (function (presetId) {
        var btn = ui.presetBtns[presetId];
        if (!btn) return;
        btn.addEventListener('click', function () {
          var p = PRESETS[presetId];
          applyState({
            preset: p.id,
            hue: p.hue,
            sat: p.sat,
            intensity: p.intensity
          });
        });
      })(PRESET_ORDER[i]);
    }

    ui.resetBtnEl.addEventListener('click', function () {
      reset();
    });
  }

  function setupSyncObservers() {
    if (!isBrowser()) return;

    window.addEventListener('storage', function (e) {
      if (e.key !== STORAGE_KEY) return;
      var synced = loadStoredState();
      applyState(synced, { skipSave: true, skipTelemetry: true });
    });

    if (typeof MutationObserver === 'function' && document.documentElement && !ui.themeObserver) {
      ui.themeObserver = new MutationObserver(function (mutations) {
        for (var i = 0; i < mutations.length; i++) {
          if (mutations[i].attributeName === 'data-theme') {
            applyState(state, { skipSave: true, skipTelemetry: true });
            break;
          }
        }
      });
      ui.themeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-theme']
      });
    }
  }

  function init() {
    if (!isBrowser()) return;
    state = loadStoredState();
    applyState(state, { skipSave: true, skipTelemetry: true });
    setupSyncObservers();

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', buildUI, { once: true });
    } else {
      buildUI();
    }
  }

  function getState() {
    return {
      theme: getCurrentHtmlTheme(),
      preset: state.preset,
      hue: state.hue,
      sat: state.sat,
      intensity: state.intensity
    };
  }

  function setState(partial, opts) {
    return applyState({
      preset: partial && partial.preset !== undefined ? partial.preset : state.preset,
      hue: partial && partial.hue !== undefined ? partial.hue : state.hue,
      sat: partial && partial.sat !== undefined ? partial.sat : state.sat,
      intensity: partial && partial.intensity !== undefined ? partial.intensity : state.intensity
    }, opts);
  }

  function reset() {
    var g = PRESETS.graphite;
    return applyState({ preset: g.id, hue: g.hue, sat: g.sat, intensity: g.intensity });
  }

  if (isBrowser()) {
    init();
  }

  return {
    PRESETS: PRESETS,
    DEFAULT_STATE: DEFAULT_STATE,
    hslToRgb: hslToRgb,
    relativeLuminance: relativeLuminance,
    contrastRatio: contrastRatio,
    computeAccessibleAccent: computeAccessibleAccent,
    getState: getState,
    setState: setState,
    reset: reset,
    open: function () { setOpen(true); },
    close: function () { setOpen(false); }
  };
});
