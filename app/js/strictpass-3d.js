/* ==========================================================================
   StrictPass 18-SKU Catalog & Spring-Interpolated 3D Tilt Physics
   Zero emojis. Framework-agnostic UMD module.
   Exposes window.StrictPassCatalog & CommonJS module.exports.
   ========================================================================== */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.StrictPassCatalog = factory();
  }
  if (typeof window !== 'undefined' && !window.StrictPassCatalog) {
    window.StrictPassCatalog = root.StrictPassCatalog || factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var SEATS = {
    individual: {
      id: 'individual',
      label: 'Individual',
      labelUk: 'Individual (1 користувач)',
      shortLabel: 'Individual (1)',
      fileSegment: 'Single',
      seatCount: 1,
      minSeats: 1,
      maxSeats: 1,
      description: '1 користувач'
    },
    family: {
      id: 'family',
      label: 'Family',
      labelUk: 'Family (2–4 користувачі)',
      shortLabel: 'Family (2–4)',
      fileSegment: 'Family',
      seatCount: 4,
      minSeats: 2,
      maxSeats: 4,
      description: '2–4 користувачі'
    }
  };

  var CYCLES = {
    monthly: {
      id: 'monthly',
      label: 'Monthly',
      labelUk: 'Monthly',
      fileSegment: 'Monthly',
      months: 1
    },
    season: {
      id: 'season',
      label: 'Season (3 міс.)',
      labelUk: 'Season (3 міс.)',
      fileSegment: 'Season',
      months: 3
    },
    annual: {
      id: 'annual',
      label: 'Annual (12 міс.)',
      labelUk: 'Annual (12 міс.)',
      fileSegment: 'Annual',
      months: 12
    }
  };

  var TIERS = {
    basic: {
      id: 'basic',
      name: 'StrictPass',
      badge: null,
      filePrefix: 'StrictPass',
      tagline: 'Базовий доступ до ШІ-репетитора та батьківського контролю',
      features: [
        'ШІ-репетитор крок за кроком',
        'Перевірка ДЗ по фото',
        'Тести після кожної теми',
        'Батьківський центр контролю'
      ]
    },
    pro: {
      id: 'pro',
      name: 'StrictPass Pro',
      badge: 'ПОПУЛЯРНИЙ',
      filePrefix: 'StrictPass_Pro',
      tagline: 'Підготовка до НМТ, безліміт сканів зошитів та карта прогалин',
      features: [
        'Усе зі StrictPass',
        'Підготовка до НМТ та ДПА',
        'Безліміт сканів зошитів',
        'Аудіо-практика мов',
        'Карта прогалин і звіти'
      ]
    },
    max: {
      id: 'max',
      name: 'StrictPass MAX',
      badge: 'МАКСИМУМ ДОСВІДУ',
      filePrefix: 'StrictPass_MAX',
      tagline: 'Відеовиклик із 2D-аватаром Панди, жива дошка та скіни',
      features: [
        'Усе зі StrictPass Pro',
        'Відеовиклик із 2D-аватаром Панди',
        'Жива інтерактивна дошка',
        'Режим «Поясни своїми словами»',
        'Унікальні скіни та голоси'
      ]
    }
  };

  var PRICING = {
    individual: {
      basic: { monthly: 749, season: 1699, annual: 5999 },
      pro: { monthly: 1099, season: 2399, annual: 8799 },
      max: { monthly: 1599, season: 3599, annual: 13299 }
    },
    family: {
      basic: { monthly: 1399, season: 3199, annual: 11299 },
      pro: { monthly: 2049, season: 4499, annual: 16499 },
      max: { monthly: 2999, season: 6799, annual: 24999 }
    }
  };

  var FAMILY_POOL_MULTIPLIER = 3;
  var DEMO_GATEWAY_DAILY_CAP = 25;

  var TIER_QUOTAS = {
    demo: 8,
    basic: 60,
    pro: 150,
    max: 350
  };

  var FAMILY_BENEFITS_BAR =
    'FAMILY (2–4): вигідніше вже від 2 дітей • Спільний пул лімітів • Спільні сімейні цілі та батли знань • Вигідніші тарифи Season і Annual';

  function resolveSeatKey(raw) {
    var s = String(raw === undefined || raw === null ? '' : raw)
      .trim()
      .toLowerCase();
    if (s === 'individual' || s === 'single') return 'individual';
    if (s === 'family' || s === 'duo') return 'family';
    return null;
  }

  function resolveCycleKey(raw) {
    var c = String(raw === undefined || raw === null ? '' : raw)
      .trim()
      .toLowerCase();
    if (c === 'monthly' || c === 'season' || c === 'annual') return c;
    return null;
  }

  function resolveTierKey(raw) {
    var t = String(raw === undefined || raw === null ? '' : raw)
      .trim()
      .toLowerCase();
    if (t === 'basic' || t === 'strictpass' || t === 'strictpass basic') return 'basic';
    if (t === 'pro' || t === 'strictpass pro' || t === 'strictpass_pro') return 'pro';
    if (t === 'max' || t === 'strictpass max' || t === 'strictpass_max') return 'max';
    return null;
  }

  function normalizeSeatKey(raw) {
    return resolveSeatKey(raw) || 'individual';
  }

  function normalizeCycleKey(raw) {
    return resolveCycleKey(raw) || 'monthly';
  }

  function normalizeTierKey(raw) {
    return resolveTierKey(raw) || 'pro';
  }

  function getExpectedAmountUah(tier, seatType, billingCycle) {
    var t = resolveTierKey(tier);
    var s = resolveSeatKey(seatType);
    var c = resolveCycleKey(billingCycle);
    if (!t || !s || !c) return null;
    var row = PRICING[s] && PRICING[s][t];
    if (!row || typeof row[c] !== 'number') return null;
    return row[c];
  }

  function getTierQuota(tier, seatType) {
    var rawTier = String(tier === undefined || tier === null ? 'demo' : tier)
      .trim()
      .toLowerCase();
    if (!rawTier || rawTier === 'demo') {
      return TIER_QUOTAS.demo;
    }
    var t = resolveTierKey(rawTier);
    if (!t) {
      return TIER_QUOTAS.demo;
    }
    var baseQuota = TIER_QUOTAS[t] || TIER_QUOTAS.demo;
    var s = resolveSeatKey(seatType);
    if (s === 'family') {
      return baseQuota * FAMILY_POOL_MULTIPLIER;
    }
    return baseQuota;
  }

  function buildSKU(seatsKey, cycleKey, tierKey) {
    var seatMeta = SEATS[seatsKey];
    var cycleMeta = CYCLES[cycleKey];
    var tierMeta = TIERS[tierKey];

    if (!seatMeta || !cycleMeta || !tierMeta) {
      return null;
    }

    var priceUah = PRICING[seatsKey][tierKey][cycleKey];
    var monthlyBasePrice = PRICING[seatsKey][tierKey].monthly;
    var baselineTotal = monthlyBasePrice * cycleMeta.months;
    var savingsUah = cycleKey === 'monthly' ? 0 : Math.max(0, baselineTotal - priceUah);
    var savingsPercent =
      baselineTotal > 0 && savingsUah > 0 ? Math.round((savingsUah / baselineTotal) * 100) : 0;

    var monthlyEquivalentUah = Math.round(priceUah / cycleMeta.months);
    var perStudentTotalUah = Math.round(priceUah / seatMeta.seatCount);
    var perStudentMonthlyUah = Math.round(priceUah / cycleMeta.months / seatMeta.seatCount);

    var counterpartSeat = seatsKey === 'individual' ? 'family' : 'individual';
    var counterpartPriceUah = PRICING[counterpartSeat][tierKey][cycleKey];
    var counterpartMonthlyUah = Math.round(counterpartPriceUah / cycleMeta.months);
    var familyCrossPriceMonthly = Math.round(PRICING.family[tierKey][cycleKey] / cycleMeta.months);
    var individualCrossPriceMonthly = Math.round(
      PRICING.individual[tierKey][cycleKey] / cycleMeta.months
    );

    var imageFilename =
      tierMeta.filePrefix + '_' + seatMeta.fileSegment + '_' + cycleMeta.fileSegment + '.webp';

    return {
      skuId: tierKey + '-' + seatsKey + '-' + cycleKey,
      seats: seatsKey,
      seatType: seatsKey,
      seatLabel: seatMeta.label,
      seatLabelUk: seatMeta.labelUk,
      seatShortLabel: seatMeta.shortLabel,
      seatCount: seatMeta.seatCount,
      cycle: cycleKey,
      billingCycle: cycleKey,
      cycleLabel: cycleMeta.label,
      months: cycleMeta.months,
      tier: tierKey,
      tierName: tierMeta.name,
      badge: tierMeta.badge,
      tagline: tierMeta.tagline,
      priceUah: priceUah,
      amountUah: priceUah,
      monthlyEquivalentUah: monthlyEquivalentUah,
      perStudentTotalUah: perStudentTotalUah,
      perStudentMonthlyUah: perStudentMonthlyUah,
      counterpartSeat: counterpartSeat,
      counterpartPriceUah: counterpartPriceUah,
      counterpartMonthlyUah: counterpartMonthlyUah,
      familyCrossPriceMonthly: familyCrossPriceMonthly,
      individualCrossPriceMonthly: individualCrossPriceMonthly,
      savingsUah: savingsUah,
      savingsPercent: savingsPercent,
      dailyQuota: getTierQuota(tierKey, seatsKey),
      image: 'assets/strictpass/' + imageFilename,
      imageFilename: imageFilename,
      features: tierMeta.features.slice()
    };
  }

  var SKUS = {};
  var SKU_LIST = [];

  var seatKeys = ['individual', 'family'];
  var cycleKeys = ['monthly', 'season', 'annual'];
  var tierKeys = ['basic', 'pro', 'max'];

  for (var sIdx = 0; sIdx < seatKeys.length; sIdx++) {
    for (var cIdx = 0; cIdx < cycleKeys.length; cIdx++) {
      for (var tIdx = 0; tIdx < tierKeys.length; tIdx++) {
        var sku = buildSKU(seatKeys[sIdx], cycleKeys[cIdx], tierKeys[tIdx]);
        if (sku) {
          SKUS[sku.skuId] = sku;
          SKU_LIST.push(sku);
        }
      }
    }
  }

  function getSKU(seats, cycle, tier) {
    var s = normalizeSeatKey(seats);
    var c = normalizeCycleKey(cycle);
    var t = normalizeTierKey(tier);
    return SKUS[t + '-' + s + '-' + c] || null;
  }

  function listSKUs(filter) {
    if (!filter) return SKU_LIST.slice();
    var fSeats = filter.seats ? normalizeSeatKey(filter.seats) : null;
    var fCycle = filter.cycle ? normalizeCycleKey(filter.cycle) : null;
    var fTier = filter.tier ? normalizeTierKey(filter.tier) : null;
    return SKU_LIST.filter(function (item) {
      if (fSeats && item.seats !== fSeats) return false;
      if (fCycle && item.cycle !== fCycle) return false;
      if (fTier && item.tier !== fTier) return false;
      return true;
    });
  }

  function formatNumber(amount) {
    var num = Math.round(Number(amount));
    if (!isFinite(num)) return '0';
    return num.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  }

  function formatGrn(amount) {
    return formatNumber(amount) + ' грн';
  }

  function formatUah(amount) {
    return formatNumber(amount) + ' UAH';
  }

  function prefersReducedMotion() {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function clamp(val, min, max) {
    return val < min ? min : val > max ? max : val;
  }

  /**
   * Attaches spring-interpolated 3D tilt physics + specular glare to a StrictPass card element.
   *
   * @param {HTMLElement} element - Card element (typically `.sa-pass-3d-card`).
   * @param {Object} [options]
   * @param {number} [options.stiffness=0.14] - Spring stiffness factor.
   * @param {number} [options.damping=0.76] - Velocity damping factor per frame.
   * @param {number} [options.maxRotateX=14] - Maximum X-axis tilt in degrees.
   * @param {number} [options.maxRotateY=16] - Maximum Y-axis tilt in degrees.
   * @param {number} [options.scale=1.02] - Hover/active scale3d factor.
   * @param {number} [options.perspective=1000] - CSS perspective distance in px.
   * @param {HTMLElement|null} [options.glareEl] - Optional explicit glare overlay element.
   * @returns {Function} Cleanup/detach function (also has `.detach` and `.destroy` methods).
   */
  function attach3DTilt(element, options) {
    var noop = function () {};
    noop.detach = noop;
    noop.destroy = noop;

    if (!element || typeof window === 'undefined') {
      return noop;
    }

    if (typeof element._saTiltCleanup === 'function') {
      element._saTiltCleanup();
    }

    var opts = options || {};
    var stiffness = typeof opts.stiffness === 'number' ? opts.stiffness : 0.14;
    var damping = typeof opts.damping === 'number' ? opts.damping : 0.76;
    var maxRotateX = typeof opts.maxRotateX === 'number' ? opts.maxRotateX : 14;
    var maxRotateY = typeof opts.maxRotateY === 'number' ? opts.maxRotateY : 16;
    var hoverScale = typeof opts.scale === 'number' ? opts.scale : 1.02;
    var perspective = typeof opts.perspective === 'number' ? opts.perspective : 1000;

    var glareEl = opts.glareEl || element.querySelector('.sa-pass-glare');

    var state = {
      rx: 0,
      ry: 0,
      scale: 1,
      glareX: 50,
      glareY: 50,
      glareOpacity: 0,
      vx: 0,
      vy: 0,
      vs: 0,
      vgx: 0,
      vgy: 0,
      vgo: 0
    };

    var target = {
      rx: 0,
      ry: 0,
      scale: 1,
      glareX: 50,
      glareY: 50,
      glareOpacity: 0
    };

    var rafId = null;
    var destroyed = false;
    var motionReduced = prefersReducedMotion();

    var mql =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;

    function applyStyles() {
      if (motionReduced) {
        element.style.transform = '';
        element.style.setProperty('--glare-opacity', '0');
        element.style.setProperty('--tilt-shadow-x', '0px');
        element.style.setProperty('--tilt-shadow-y', '16px');
        element.style.setProperty('--tilt-shadow-blur', '28px');
        if (glareEl) {
          glareEl.style.opacity = '0';
        }
        return;
      }

      var rxStr = state.rx.toFixed(3);
      var ryStr = state.ry.toFixed(3);
      var scStr = state.scale.toFixed(4);

      element.style.transform =
        'perspective(' +
        perspective +
        'px) rotateX(' +
        rxStr +
        'deg) rotateY(' +
        ryStr +
        'deg) scale3d(' +
        scStr +
        ', ' +
        scStr +
        ', ' +
        scStr +
        ')';

      var shadowX = (-state.ry * 1.15).toFixed(2) + 'px';
      var shadowY = (18 + state.rx * 0.95).toFixed(2) + 'px';
      var shadowBlur = (28 + (state.scale - 1) * 450).toFixed(2) + 'px';

      element.style.setProperty('--glare-x', state.glareX.toFixed(2) + '%');
      element.style.setProperty('--glare-y', state.glareY.toFixed(2) + '%');
      element.style.setProperty('--glare-opacity', state.glareOpacity.toFixed(3));
      element.style.setProperty('--tilt-shadow-x', shadowX);
      element.style.setProperty('--tilt-shadow-y', shadowY);
      element.style.setProperty('--tilt-shadow-blur', shadowBlur);

      if (glareEl) {
        glareEl.style.opacity = state.glareOpacity.toFixed(3);
        glareEl.style.background =
          'radial-gradient(circle 260px at ' +
          state.glareX.toFixed(2) +
          '% ' +
          state.glareY.toFixed(2) +
          '%, var(--glare-highlight, rgba(255,255,255,0.36)) 0%, var(--glare-edge, rgba(255,255,255,0)) 72%)';
      }
    }

    function step() {
      if (destroyed || motionReduced) {
        rafId = null;
        return;
      }

      state.vx = (state.vx + (target.rx - state.rx) * stiffness) * damping;
      state.vy = (state.vy + (target.ry - state.ry) * stiffness) * damping;
      state.vs = (state.vs + (target.scale - state.scale) * stiffness) * damping;
      state.vgx = (state.vgx + (target.glareX - state.glareX) * stiffness) * damping;
      state.vgy = (state.vgy + (target.glareY - state.glareY) * stiffness) * damping;
      state.vgo = (state.vgo + (target.glareOpacity - state.glareOpacity) * stiffness) * damping;

      state.rx += state.vx;
      state.ry += state.vy;
      state.scale += state.vs;
      state.glareX += state.vgx;
      state.glareY += state.vgy;
      state.glareOpacity += state.vgo;

      applyStyles();

      var settled =
        Math.abs(target.rx - state.rx) < 0.005 &&
        Math.abs(target.ry - state.ry) < 0.005 &&
        Math.abs(target.scale - state.scale) < 0.0005 &&
        Math.abs(target.glareOpacity - state.glareOpacity) < 0.002 &&
        Math.abs(state.vx) < 0.005 &&
        Math.abs(state.vy) < 0.005 &&
        Math.abs(state.vs) < 0.0005;

      if (settled) {
        state.rx = target.rx;
        state.ry = target.ry;
        state.scale = target.scale;
        state.glareX = target.glareX;
        state.glareY = target.glareY;
        state.glareOpacity = target.glareOpacity;
        state.vx = 0;
        state.vy = 0;
        state.vs = 0;
        state.vgx = 0;
        state.vgy = 0;
        state.vgo = 0;
        applyStyles();
        rafId = null;
        return;
      }

      rafId = window.requestAnimationFrame(step);
    }

    function ensureLoop() {
      if (destroyed || motionReduced) return;
      if (rafId === null) {
        rafId = window.requestAnimationFrame(step);
      }
    }

    function updateFromClientXY(clientX, clientY) {
      if (motionReduced) return;
      var rect = element.getBoundingClientRect();
      if (!rect.width || !rect.height) return;

      var px = clamp((clientX - rect.left) / rect.width, 0, 1);
      var py = clamp((clientY - rect.top) / rect.height, 0, 1);

      var nx = (px - 0.5) * 2;
      var ny = (py - 0.5) * 2;

      target.rx = -ny * maxRotateX;
      target.ry = nx * maxRotateY;
      target.scale = hoverScale;
      target.glareX = px * 100;
      target.glareY = py * 100;
      target.glareOpacity = 1;

      ensureLoop();
    }

    function resetTarget() {
      target.rx = 0;
      target.ry = 0;
      target.scale = 1;
      target.glareX = 50;
      target.glareY = 50;
      target.glareOpacity = 0;
      ensureLoop();
    }

    function onPointerEnter(e) {
      updateFromClientXY(e.clientX, e.clientY);
    }

    function onPointerMove(e) {
      updateFromClientXY(e.clientX, e.clientY);
    }

    function onPointerLeave() {
      resetTarget();
    }

    function onTouchStart(e) {
      if (e.touches && e.touches.length > 0) {
        updateFromClientXY(e.touches[0].clientX, e.touches[0].clientY);
      }
    }

    function onTouchMove(e) {
      if (e.touches && e.touches.length > 0) {
        updateFromClientXY(e.touches[0].clientX, e.touches[0].clientY);
      }
    }

    function onTouchEnd() {
      resetTarget();
    }

    function onMotionChange(e) {
      motionReduced = !!e.matches;
      if (motionReduced) {
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
        state.rx = 0;
        state.ry = 0;
        state.scale = 1;
        state.glareOpacity = 0;
        applyStyles();
      }
    }

    element.addEventListener('pointerenter', onPointerEnter);
    element.addEventListener('pointermove', onPointerMove);
    element.addEventListener('pointerleave', onPointerLeave);
    element.addEventListener('pointercancel', onPointerLeave);
    element.addEventListener('touchstart', onTouchStart, { passive: true });
    element.addEventListener('touchmove', onTouchMove, { passive: true });
    element.addEventListener('touchend', onTouchEnd);
    element.addEventListener('touchcancel', onTouchEnd);

    if (mql && typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', onMotionChange);
    }

    function detach() {
      if (destroyed) return;
      destroyed = true;
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      element.removeEventListener('pointerenter', onPointerEnter);
      element.removeEventListener('pointermove', onPointerMove);
      element.removeEventListener('pointerleave', onPointerLeave);
      element.removeEventListener('pointercancel', onPointerLeave);
      element.removeEventListener('touchstart', onTouchStart);
      element.removeEventListener('touchmove', onTouchMove);
      element.removeEventListener('touchend', onTouchEnd);
      element.removeEventListener('touchcancel', onTouchEnd);
      if (mql && typeof mql.removeEventListener === 'function') {
        mql.removeEventListener('change', onMotionChange);
      }
      element.style.transform = '';
      element.style.removeProperty('--glare-x');
      element.style.removeProperty('--glare-y');
      element.style.removeProperty('--glare-opacity');
      element.style.removeProperty('--tilt-shadow-x');
      element.style.removeProperty('--tilt-shadow-y');
      element.style.removeProperty('--tilt-shadow-blur');
      if (element._saTiltCleanup === detach) {
        delete element._saTiltCleanup;
      }
    }

    detach.detach = detach;
    detach.destroy = detach;
    element._saTiltCleanup = detach;

    return detach;
  }

  return {
    SEATS: SEATS,
    CYCLES: CYCLES,
    TIERS: TIERS,
    PRICING: PRICING,
    TIER_QUOTAS: TIER_QUOTAS,
    FAMILY_POOL_MULTIPLIER: FAMILY_POOL_MULTIPLIER,
    DEMO_GATEWAY_DAILY_CAP: DEMO_GATEWAY_DAILY_CAP,
    FAMILY_BENEFITS_BAR: FAMILY_BENEFITS_BAR,
    SKUS: SKUS,
    SKU_LIST: SKU_LIST,
    getSKU: getSKU,
    get: getSKU,
    listSKUs: listSKUs,
    getExpectedAmountUah: getExpectedAmountUah,
    getTierQuota: getTierQuota,
    resolveSeatKey: resolveSeatKey,
    resolveCycleKey: resolveCycleKey,
    resolveTierKey: resolveTierKey,
    normalizeSeatKey: normalizeSeatKey,
    normalizeCycleKey: normalizeCycleKey,
    normalizeTierKey: normalizeTierKey,
    formatNumber: formatNumber,
    formatGrn: formatGrn,
    formatUah: formatUah,
    attach3DTilt: attach3DTilt
  };
});
