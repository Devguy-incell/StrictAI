/* ==========================================================================
   StrictAI Mobile Application — Module 3: Shared UI Primitives & Store
   Exposes window.StrictUI and window.StrictMobileStore.
   Zero JSX, zero useReducer, zero CSS custom props in inline styles, zero emojis.
   ========================================================================== */
(function (globalScope) {
  'use strict';

  var STORAGE_KEY_STATE = 'strictai_mobile_state_v1';
  var STORAGE_KEY_DEVICE = 'strictai_device_id_v1';
  var STORAGE_KEY_OFFLINE_QUEUE = 'strictai_offline_sync_queue_v1';
  var MAX_OFFLINE_QUEUE_SIZE = 50;
  var MAX_BLITZ_XP_PER_RUN = 150;
  var LEGAL_CONSENT_VERSION = '2026-12-v1';
  var DEMO_AI_LIMIT = 8;
  var DEMO_PHOTO_LIMIT = 2;
  var PHOTO_QUOTA_LIMITS = {
    demo: 2,
    basic: 15,
    pro: 60,
    max: 120
  };
  var QUEST_REWARDS = {
    quest_focus_sprint: 30,
    quest_tutor_topic: 40,
    quest_exam_run: 50
  };
  var SAFE_STANDARD_IDS = [
    'auto',
    'ua_nmt_nush',
    'sg_math_cpa',
    'cefr_a1_c2',
    'ib_diploma',
    'us_ap_sat_cc',
    'uk_gcse_alevel',
    'de_abitur_goethe',
    'pl_matura_cke',
    'fi_fncc',
    'fr_bac_delf',
    'es_ebau_dele',
    'cn_gaokao_hsk',
    'jp_mext',
    'kr_csat',
    'ca_ossd',
    'ch_matura',
    'nl_vwo',
    'it_esame',
    'ee_riigieksamid',
    'cambridge_igcse'
  ];

  function normalizePreferredStandardId(rawId) {
    var clean = String(rawId || '').trim().toLowerCase();
    if (SAFE_STANDARD_IDS.indexOf(clean) !== -1) {
      return clean;
    }
    return 'auto';
  }

  function normalizePreferredMethodId(rawId) {
    var clean = String(rawId || '').trim().toLowerCase();
    if (!clean || clean === 'auto' || clean === 'none') {
      return null;
    }
    return /^[a-z0-9_-]{2,80}$/.test(clean) ? clean : null;
  }

  /* ------------------------------------------------------------------ */
  /* StrictUI Primitives (Strict React.createElement only)              */
  /* ------------------------------------------------------------------ */

  function getH() {
    if (typeof window !== 'undefined' && window.React && window.React.createElement) {
      return window.React.createElement;
    }
    if (globalScope.React && globalScope.React.createElement) {
      return globalScope.React.createElement;
    }
    return null;
  }

  function Icon(props) {
    var h = getH();
    if (!h) return null;
    var p = props || {};
    var name = p.name || 'spark';
    var size = p.size || 18;
    var className = p.className || '';
    var svgHtml = '';
    var iconsApi = (typeof window !== 'undefined' && window.StrictIcons) || globalScope.StrictIcons;
    if (iconsApi && typeof iconsApi.svg === 'function') {
      svgHtml = iconsApi.svg(name, size, className);
    }
    return h('span', {
      className: className ? 'sa-icon-wrap ' + className : 'sa-icon-wrap',
      dangerouslySetInnerHTML: { __html: svgHtml }
    });
  }

  function Sheet(props) {
    var h = getH();
    if (!h) return null;
    var p = props || {};
    if (!p.open) return null;

    var onClose = typeof p.onClose === 'function' ? p.onClose : null;

    return h(
      'div',
      {
        className: 'sa-sheet-backdrop',
        role: 'dialog',
        'aria-modal': 'true',
        onClick: function (e) {
          if (onClose && e && e.target === e.currentTarget) {
            onClose();
          }
        }
      },
      h(
        'div',
        { className: 'sa-sheet-panel' },
        h('div', { className: 'sa-sheet-handle' }),
        h(
          'div',
          {
            className: 'sa-row-between',
            style: { marginBottom: '12px', alignItems: 'flex-start' }
          },
          h(
            'div',
            { className: 'sa-stack-sm', style: { gap: '2px', minWidth: '0px', flex: '1 1 auto' } },
            p.title ? h('h3', { className: 'sa-section-title' }, p.title) : null,
            p.subtitle ? h('p', { className: 'sa-muted' }, p.subtitle) : null
          ),
          onClose
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'sa-icon-btn',
                  'aria-label': 'Закрити',
                  onClick: onClose
                },
                h(Icon, { name: 'x', size: 18 })
              )
            : null
        ),
        h('div', { className: 'sa-stack' }, p.children)
      )
    );
  }

  function Modal(props) {
    var h = getH();
    if (!h) return null;
    var p = props || {};
    if (!p.open) return null;

    var onClose = typeof p.onClose === 'function' ? p.onClose : null;

    return h(
      'div',
      {
        className: 'sa-sheet-backdrop is-center',
        role: 'dialog',
        'aria-modal': 'true',
        onClick: function (e) {
          if (onClose && e && e.target === e.currentTarget) {
            onClose();
          }
        }
      },
      h(
        'div',
        { className: 'sa-modal-panel' },
        h(
          'div',
          {
            className: 'sa-row-between',
            style: { marginBottom: '12px' }
          },
          p.title ? h('h3', { className: 'sa-section-title' }, p.title) : h('span', null),
          onClose
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'sa-icon-btn',
                  'aria-label': 'Закрити',
                  onClick: onClose
                },
                h(Icon, { name: 'x', size: 18 })
              )
            : null
        ),
        h('div', { className: 'sa-stack' }, p.children)
      )
    );
  }

  function formatUah(amount) {
    var num = Number(amount);
    if (!isFinite(num)) {
      num = 0;
    }
    var rounded = Math.round(num);
    var sign = rounded < 0 ? '-' : '';
    var absStr = String(Math.abs(rounded));
    var spaced = absStr.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    return sign + spaced + ' \u20B4';
  }

  function resolveLegalUrl(path) {
    var cleanPath = String(path || '/offer');
    if (typeof window !== 'undefined' && window.Capacitor) {
      return 'https://strictai.onrender.com' + cleanPath;
    }
    return cleanPath;
  }

  function LegalConsentCheckbox(props) {
    var h = getH();
    if (!h) return null;
    var p = props || {};
    var inputId = p.id || 'sa-legal-consent-checkbox';
    var checked = Boolean(p.checked);
    var onChange = typeof p.onChange === 'function' ? p.onChange : function () {};
    var linkStyle = {
      color: 'var(--ink-primary)',
      textDecoration: 'underline',
      fontWeight: 600
    };

    return h(
      'div',
      {
        className: 'sa-row',
        style: {
          alignItems: 'flex-start',
          gap: '10px',
          padding: '10px 12px',
          borderRadius: 'var(--radius-sm)',
          border: '1px solid var(--border-hairline)',
          backgroundColor: 'var(--bg-subtle)'
        }
      },
      h('input', {
        id: inputId,
        type: 'checkbox',
        checked: checked,
        onChange: function (e) {
          onChange(Boolean(e && e.target && e.target.checked));
        },
        style: {
          width: '18px',
          height: '18px',
          marginTop: '1px',
          accentColor: 'var(--accent-ink)',
          cursor: 'pointer',
          flexShrink: 0
        }
      }),
      h(
        'div',
        {
          style: {
            fontSize: '12px',
            lineHeight: 1.45,
            color: 'var(--ink-secondary)',
            flex: '1 1 auto'
          }
        },
        h('label', { htmlFor: inputId, style: { cursor: 'pointer' } }, 'Погоджуюся з '),
        h(
          'a',
          {
            href: resolveLegalUrl('/offer'),
            target: '_blank',
            rel: 'noopener noreferrer',
            style: linkStyle
          },
          'Публічною офертою'
        ),
        h('label', { htmlFor: inputId, style: { cursor: 'pointer' } }, ' та '),
        h(
          'a',
          {
            href: resolveLegalUrl('/privacy'),
            target: '_blank',
            rel: 'noopener noreferrer',
            style: linkStyle
          },
          'Політикою конфіденційності'
        ),
        h(
          'label',
          { htmlFor: inputId, style: { cursor: 'pointer', color: 'var(--ink-muted)' } },
          ' (' + LEGAL_CONSENT_VERSION + ')'
        )
      )
    );
  }

  var StrictUI = {
    Icon: Icon,
    Sheet: Sheet,
    Modal: Modal,
    formatUah: formatUah,
    resolveLegalUrl: resolveLegalUrl,
    LegalConsentCheckbox: LegalConsentCheckbox,
    LEGAL_CONSENT_VERSION: LEGAL_CONSENT_VERSION
  };

  /* ------------------------------------------------------------------ */
  /* Store Utilities                                                    */
  /* ------------------------------------------------------------------ */

  var memoryFallback = {};

  function safeStorageGet(key) {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        return window.localStorage.getItem(key);
      }
    } catch (_err) {
      /* ignore */
    }
    return Object.prototype.hasOwnProperty.call(memoryFallback, key) ? memoryFallback[key] : null;
  }

  function safeStorageSet(key, val) {
    var str = String(val);
    memoryFallback[key] = str;
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(key, str);
      }
    } catch (_err) {
      /* ignore */
    }
  }

  function safeStorageRemove(key) {
    delete memoryFallback[key];
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.removeItem(key);
      }
    } catch (_err) {
      /* ignore */
    }
  }

  function getTelemetryApi() {
    return (
      (typeof window !== 'undefined' && window.StrictAppTelemetry) ||
      globalScope.StrictAppTelemetry ||
      null
    );
  }

  function emitTelemetry(eventName, props) {
    var api = getTelemetryApi();
    if (api && typeof api.track === 'function') {
      try {
        api.track(eventName, props || {});
      } catch (_err) {
        /* isolate telemetry errors */
      }
    }
  }

  function clone(val) {
    if (val === null || val === undefined) return val;
    return JSON.parse(JSON.stringify(val));
  }

  function nowIso() {
    return new Date().toISOString();
  }

  function randomTag(prefix) {
    return (
      prefix +
      '_' +
      Date.now().toString(36) +
      '_' +
      Math.floor(Math.random() * 1679616).toString(36)
    );
  }

  function getAuthApi() {
    return (typeof window !== 'undefined' && window.StrictAuth) || globalScope.StrictAuth || null;
  }

  function getCatalogApi() {
    return (
      (typeof window !== 'undefined' && window.StrictPassCatalog) ||
      globalScope.StrictPassCatalog ||
      null
    );
  }

  function getTodayDateKey() {
    var d = new Date();
    var yyyy = d.getFullYear();
    var mm = String(d.getMonth() + 1).padStart(2, '0');
    var dd = String(d.getDate()).padStart(2, '0');
    return yyyy + '-' + mm + '-' + dd;
  }

  function normalizePlanSeat(raw) {
    var cat = getCatalogApi();
    if (cat && typeof cat.normalizeSeatKey === 'function') {
      return cat.normalizeSeatKey(raw);
    }
    var val = String(raw || '').trim().toLowerCase();
    return val === 'family' || val === 'duo' ? 'family' : 'individual';
  }

  function normalizePlanCycle(raw) {
    var cat = getCatalogApi();
    if (cat && typeof cat.normalizeCycleKey === 'function') {
      return cat.normalizeCycleKey(raw);
    }
    var val = String(raw || '').trim().toLowerCase();
    if (val === 'season' || val === 'annual') return val;
    return 'monthly';
  }

  function normalizePlanTier(raw) {
    var cat = getCatalogApi();
    if (cat && typeof cat.normalizeTierKey === 'function') {
      return cat.normalizeTierKey(raw);
    }
    var val = String(raw || '').trim().toLowerCase();
    if (val.indexOf('max') !== -1) return 'max';
    if (val.indexOf('pro') !== -1) return 'pro';
    if (val === 'basic' || val.indexOf('strictpass') !== -1) return 'basic';
    return 'pro';
  }

  function resolveSkuDetails(seats, cycle, tier) {
    var s = normalizePlanSeat(seats || 'individual');
    var c = normalizePlanCycle(cycle || 'monthly');
    var t = normalizePlanTier(tier || 'pro');
    var cat = getCatalogApi();
    if (cat && typeof cat.getSKU === 'function') {
      var sku = cat.getSKU(s, c, t);
      if (sku) {
        return {
          seats: sku.seats,
          cycle: sku.cycle,
          tier: sku.tier,
          skuId: sku.skuId,
          priceUah: sku.priceUah,
          tierName: sku.tierName,
          imageFilename: sku.imageFilename
        };
      }
    }
    var fallbackPricing = {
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
    var price =
      (fallbackPricing[s] && fallbackPricing[s][t] && fallbackPricing[s][t][c]) || 1099;
    var filePrefix = t === 'max' ? 'StrictPass_MAX' : t === 'pro' ? 'StrictPass_Pro' : 'StrictPass';
    var fileSeat = s === 'family' ? 'Family' : 'Single';
    var fileCycle = c === 'annual' ? 'Annual' : c === 'season' ? 'Season' : 'Monthly';
    return {
      seats: s,
      cycle: c,
      tier: t,
      skuId: t + '-' + s + '-' + c,
      priceUah: price,
      tierName: t === 'max' ? 'StrictPass MAX' : t === 'pro' ? 'StrictPass Pro' : 'StrictPass',
      imageFilename: filePrefix + '_' + fileSeat + '_' + fileCycle + '.webp'
    };
  }

  function resolveActiveEntitlement(st) {
    var src = st || {};
    var auth = src.auth || {};
    var activePass = auth.activePass || null;
    var family = auth.family || null;
    var user = auth.user || null;
    var familyId = (family && family.familyId) || (user && user.familyId) || null;

    if (activePass && activePass.status === 'active') {
      var passTier = normalizePlanTier(activePass.tier || 'basic');
      var passSeat = normalizePlanSeat(activePass.seatType || activePass.seats || 'individual');
      var rawMemberCount =
        family && Array.isArray(family.memberUids) && family.memberUids.length
          ? family.memberUids.length
          : (Array.isArray(src.children) && src.children.length ? src.children.length : 1);
      var memberCount = passSeat === 'family' ? Math.max(2, Math.min(4, rawMemberCount)) : 1;
      return {
        tier: passTier,
        seatType: passSeat,
        familyId: familyId,
        memberCount: memberCount,
        isPaid: true
      };
    }

    return {
      tier: 'demo',
      seatType: 'individual',
      familyId: familyId,
      memberCount: 1,
      isPaid: false
    };
  }

  function computeTutorQuotaStatus(st) {
    var src = st || {};
    var ent = resolveActiveEntitlement(src);
    var cat = getCatalogApi();
    var dailyLimit = DEMO_AI_LIMIT;
    if (cat && typeof cat.getTierQuota === 'function') {
      dailyLimit = cat.getTierQuota(ent.tier, ent.seatType, ent.memberCount);
    } else {
      var quotaTable = { demo: 8, basic: 60, pro: 150, max: 350 };
      var base = quotaTable[ent.tier] || DEMO_AI_LIMIT;
      dailyLimit = ent.seatType === 'family' && ent.tier !== 'demo' ? base * 3 : base;
    }

    var today = getTodayDateKey();
    var usedToday = 0;
    var remaining = dailyLimit;
    if (ent.tier === 'demo') {
      remaining = typeof src.demoAiRemaining === 'number'
        ? Math.max(0, Math.min(dailyLimit, Math.round(src.demoAiRemaining)))
        : dailyLimit;
      usedToday = Math.max(0, dailyLimit - remaining);
    } else {
      var quotaObj = src.aiQuota || {};
      usedToday = quotaObj.dateKey === today ? Math.max(0, Math.round(Number(quotaObj.usedToday) || 0)) : 0;
      remaining = Math.max(0, dailyLimit - usedToday);
    }

    return {
      tier: ent.tier,
      seatType: ent.seatType,
      familyId: ent.familyId,
      memberCount: ent.memberCount,
      isFamilyPool: ent.seatType === 'family' && ent.tier !== 'demo',
      dailyLimit: dailyLimit,
      usedToday: usedToday,
      remaining: remaining
    };
  }

  function computePhotoQuotaStatus(st) {
    var src = st || {};
    var ent = resolveActiveEntitlement(src);
    var tier = ent.tier || 'demo';
    var dailyLimit = PHOTO_QUOTA_LIMITS[tier] || DEMO_PHOTO_LIMIT;
    var today = getTodayDateKey();
    var usedToday = 0;
    var remaining = dailyLimit;

    if (tier === 'demo') {
      var isSameDay = !src.photoScansDateKey || src.photoScansDateKey === today;
      remaining = isSameDay && typeof src.demoPhotoRemaining === 'number'
        ? Math.max(0, Math.min(dailyLimit, Math.round(src.demoPhotoRemaining)))
        : dailyLimit;
      usedToday = Math.max(0, dailyLimit - remaining);
    } else {
      usedToday = src.photoScansDateKey === today
        ? Math.max(0, Math.round(Number(src.photoScansToday) || 0))
        : 0;
      remaining = Math.max(0, dailyLimit - usedToday);
    }

    var isUnlimitedDisplay = tier === 'pro' || tier === 'max';
    var displayLabel = isUnlimitedDisplay
      ? 'Безліміт (fair-use)'
      : (remaining + '/' + dailyLimit);
    var pillLabel = isUnlimitedDisplay
      ? 'Фото ДЗ: Безліміт'
      : ('Фото ДЗ: ' + remaining + '/' + dailyLimit);

    return {
      tier: tier,
      seatType: ent.seatType,
      familyId: ent.familyId,
      dailyLimit: dailyLimit,
      usedToday: usedToday,
      remaining: remaining,
      isUnlimitedDisplay: isUnlimitedDisplay,
      displayLabel: displayLabel,
      pillLabel: pillLabel
    };
  }

  function resolveGatewayEndpoint(pathSuffix) {
    var suffix = String(pathSuffix || '/api/tutor');
    if (suffix.charAt(0) !== '/') suffix = '/' + suffix;
    var gw = '';
    if (typeof window !== 'undefined' && typeof window.STRICT_AI_GATEWAY_URL === 'string') {
      gw = window.STRICT_AI_GATEWAY_URL.trim();
    } else if (globalScope && typeof globalScope.STRICT_AI_GATEWAY_URL === 'string') {
      gw = globalScope.STRICT_AI_GATEWAY_URL.trim();
    }
    if (gw) {
      if (gw.indexOf('/api/tutor') !== -1) {
        return gw.replace(/\/api\/tutor.*$/, suffix);
      }
      return gw.replace(/\/+$/, '') + suffix;
    }
    if (typeof window !== 'undefined' && window.Capacitor) {
      return 'https://strictai.onrender.com' + suffix;
    }
    return suffix;
  }

  function applyThemeToDom(theme) {
    var t = theme === 'dark' ? 'dark' : 'light';
    if (typeof document !== 'undefined') {
      if (document.documentElement) {
        document.documentElement.setAttribute('data-theme', t);
      }
      var meta = document.getElementById('strict-meta-theme');
      if (meta) {
        meta.setAttribute('content', t === 'dark' ? '#09090B' : '#F6F6F7');
      }
    }
    return t;
  }

  function normalizeSubjectKey(rawSubject) {
    var s = String(rawSubject || '').toLowerCase();
    if (s.indexOf('укр') !== -1 || s === 'ukrainian') return 'ukrainian';
    if (s.indexOf('іст') !== -1 || s === 'history') return 'history';
    if (s.indexOf('анг') !== -1 || s === 'english') return 'english';
    if (s.indexOf('нім') !== -1 || s === 'german') return 'german';
    if (s.indexOf('ісп') !== -1 || s === 'spanish') return 'spanish';
    if (s.indexOf('фр') !== -1 || s === 'french') return 'french';
    if (s.indexOf('пол') !== -1 || s === 'polish') return 'polish';
    if (s.indexOf('фіз') !== -1 || s === 'physics') return 'physics';
    return 'math';
  }

  function buildDefaultQuests() {
    return [
      {
        id: 'quest_focus_sprint',
        title: 'Завершити фокус-спринт без перемикань',
        xpReward: QUEST_REWARDS.quest_focus_sprint,
        targetTab: 'focus',
        icon: 'clock',
        completed: false,
        verifiedAt: null,
        proofType: null,
        proofMeta: null
      },
      {
        id: 'quest_tutor_topic',
        title: 'Розібрати тему з Репетитором',
        xpReward: QUEST_REWARDS.quest_tutor_topic,
        targetTab: 'tutor',
        icon: 'messageSquare',
        completed: false,
        verifiedAt: null,
        proofType: null,
        proofMeta: null
      },
      {
        id: 'quest_exam_run',
        title: 'Скласти міні-іспит або CAT без порушень',
        xpReward: QUEST_REWARDS.quest_exam_run,
        targetTab: 'exams',
        icon: 'radar',
        completed: false,
        verifiedAt: null,
        proofType: null,
        proofMeta: null
      }
    ];
  }

  function getOrCreateDeviceId() {
    var existing = safeStorageGet(STORAGE_KEY_DEVICE);
    if (existing && existing.length >= 6) {
      return existing;
    }
    var created = randomTag('dev');
    safeStorageSet(STORAGE_KEY_DEVICE, created);
    return created;
  }

  var DEFAULT_PREP_PLAN = {
    targetScore: 175,
    examDate: '2027-05-20',
    subjects: ['math', 'ukrainian', 'history'],
    dailyMinutes: 20,
    completedChecklistDate: null,
    completedChecklistIds: [],
    updatedAt: null
  };

  function getActiveChildIdFromState(s) {
    if (s && s.selectedChildId) return String(s.selectedChildId);
    if (s && s.activeChildId) return String(s.activeChildId);
    if (s && Array.isArray(s.children) && s.children[0] && s.children[0].id) {
      return String(s.children[0].id);
    }
    return 'child_1';
  }

  function getPrimaryChildIdFromState(s) {
    if (s && Array.isArray(s.children) && s.children[0] && s.children[0].id) {
      return String(s.children[0].id);
    }
    return 'child_1';
  }

  function isErrorItemForChild(item, childId, primaryChildId) {
    if (!item || typeof item !== 'object') return false;
    if (!childId) return true;
    if (!item.childId) return childId === primaryChildId;
    return String(item.childId) === String(childId);
  }

  function normalizePrepPlan(raw, fallback) {
    var base = fallback && typeof fallback === 'object' ? fallback : DEFAULT_PREP_PLAN;
    var src = raw && typeof raw === 'object' ? raw : {};

    var targetRaw = src.targetScore !== undefined ? src.targetScore : base.targetScore;
    var targetScore = Math.round(Number(targetRaw));
    if (!isFinite(targetScore)) targetScore = 175;
    targetScore = Math.max(100, Math.min(200, targetScore));

    var examDate = String(src.examDate !== undefined ? src.examDate : (base.examDate || '2027-05-20')).trim().slice(0, 20);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(examDate)) {
      examDate = base.examDate && /^\d{4}-\d{2}-\d{2}$/.test(base.examDate) ? base.examDate : '2027-05-20';
    }

    var rawSubj = Array.isArray(src.subjects)
      ? src.subjects
      : (Array.isArray(base.subjects) ? base.subjects : ['math', 'ukrainian', 'history']);
    var subjects = [];
    for (var si = 0; si < rawSubj.length && subjects.length < 6; si++) {
      var sid = String(rawSubj[si] || '').trim().slice(0, 40);
      if (sid && subjects.indexOf(sid) === -1) {
        subjects.push(sid);
      }
    }
    if (!subjects.length) {
      subjects = ['math'];
    }

    var minsRaw = src.dailyMinutes !== undefined ? src.dailyMinutes : base.dailyMinutes;
    var dailyMinutes = Math.round(Number(minsRaw));
    if (!isFinite(dailyMinutes)) dailyMinutes = 20;
    dailyMinutes = Math.max(10, Math.min(180, dailyMinutes));

    var todayKey = getTodayDateKey();
    var rawDate = src.completedChecklistDate !== undefined
      ? src.completedChecklistDate
      : base.completedChecklistDate;
    var checklistDate = /^\d{4}-\d{2}-\d{2}$/.test(String(rawDate || '').trim())
      ? String(rawDate).trim()
      : todayKey;

    var rawChecks = [];
    if (checklistDate === todayKey) {
      rawChecks = Array.isArray(src.completedChecklistIds)
        ? src.completedChecklistIds
        : (Array.isArray(base.completedChecklistIds) ? base.completedChecklistIds : []);
    }
    var completedChecklistIds = [];
    for (var ci = 0; ci < rawChecks.length && completedChecklistIds.length < 30; ci++) {
      var cid = String(rawChecks[ci] || '').trim().slice(0, 64);
      if (cid && completedChecklistIds.indexOf(cid) === -1) {
        completedChecklistIds.push(cid);
      }
    }

    var updatedAt = src.updatedAt !== undefined ? src.updatedAt : (base.updatedAt || null);
    if (updatedAt !== null) {
      updatedAt = String(updatedAt).trim().slice(0, 40) || null;
    }

    return {
      targetScore: targetScore,
      examDate: examDate,
      subjects: subjects,
      dailyMinutes: dailyMinutes,
      completedChecklistDate: todayKey,
      completedChecklistIds: completedChecklistIds,
      updatedAt: updatedAt
    };
  }

  function normalizeErrorNotebookItem(raw) {
    var src = raw && typeof raw === 'object' ? raw : {};
    var rawQid = String(src.questionId || src.id || randomTag('q')).trim().slice(0, 80) || randomTag('q');
    var questionId = rawQid.replace(/_v\d+$/, '') || rawQid;
    var childId = src.childId ? String(src.childId).trim().slice(0, 80) : null;
    var cleanId = String(src.id || ('err_' + questionId)).trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80) || randomTag('err');
    var subjectId = String(src.subjectId || src.subject || 'math').trim().slice(0, 40) || 'math';
    var topicTitle = String(src.topicTitle || src.topic || 'Повторення теми').trim().slice(0, 160) || 'Повторення теми';
    var promptText = String(src.promptText || src.prompt || src.questionText || 'Завдання для повторення').trim().slice(0, 600) || 'Завдання для повторення';

    var rawOpts = Array.isArray(src.options) ? src.options : [];
    var options = [];
    for (var oi = 0; oi < rawOpts.length && options.length < 6; oi++) {
      var optStr = String(rawOpts[oi] === undefined || rawOpts[oi] === null ? '' : rawOpts[oi]).trim().slice(0, 300);
      if (optStr) options.push(optStr);
    }
    if (!options.length) {
      options = ['Варіант А', 'Варіант Б'];
    }

    var maxIdx = Math.min(5, options.length - 1);
    var correctIndex = Math.round(Number(src.correctIndex));
    if (!isFinite(correctIndex) || correctIndex < 0) correctIndex = 0;
    if (correctIndex > maxIdx) correctIndex = maxIdx;

    var userWrongIndex = Math.round(Number(src.userWrongIndex));
    if (!isFinite(userWrongIndex) || userWrongIndex < 0 || userWrongIndex > maxIdx) {
      userWrongIndex = options.length > 1 ? (correctIndex + 1) % options.length : 0;
    }

    var explanation = src.explanation !== undefined && src.explanation !== null
      ? String(src.explanation).slice(0, 800)
      : '';

    var consecutiveCorrect = Math.round(Number(src.consecutiveCorrect));
    if (!isFinite(consecutiveCorrect) || consecutiveCorrect < 0) consecutiveCorrect = 0;
    if (consecutiveCorrect > 10) consecutiveCorrect = 10;

    var mastered = consecutiveCorrect >= 2;
    var ts = nowIso();

    return {
      id: cleanId,
      questionId: questionId,
      childId: childId,
      subjectId: subjectId,
      topicTitle: topicTitle,
      promptText: promptText,
      options: options,
      correctIndex: correctIndex,
      userWrongIndex: userWrongIndex,
      explanation: explanation,
      consecutiveCorrect: consecutiveCorrect,
      mastered: mastered,
      lastReviewedAt: src.lastReviewedAt ? String(src.lastReviewedAt).slice(0, 40) : null,
      createdAt: src.createdAt ? String(src.createdAt).slice(0, 40) : ts,
      updatedAt: src.updatedAt ? String(src.updatedAt).slice(0, 40) : ts
    };
  }

  function detectNavigatorOnline() {
    if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') {
      return navigator.onLine !== false;
    }
    return true;
  }

  function normalizeBlitzStats(raw) {
    var src = raw && typeof raw === 'object' ? raw : {};
    return {
      bestScore: Math.max(0, Math.round(Number(src.bestScore) || 0)),
      bestCombo: Math.max(0, Math.round(Number(src.bestCombo) || 0)),
      totalRuns: Math.max(0, Math.round(Number(src.totalRuns) || 0)),
      lastXp: Math.max(0, Math.min(MAX_BLITZ_XP_PER_RUN, Math.round(Number(src.lastXp) || 0)))
    };
  }

  function normalizeOfflineSyncItem(raw, defaultUid) {
    var src = raw && typeof raw === 'object' ? raw : {};
    var cleanType = String(src.type || 'study_event').trim().slice(0, 64) || 'study_event';
    var cleanId = String(src.id || randomTag('sync')).trim().slice(0, 80) || randomTag('sync');
    var cleanUid = String(src.uid || defaultUid || 'guest').trim().slice(0, 128) || 'guest';
    var cleanPayload = src.payload && typeof src.payload === 'object' ? clone(src.payload) : {};
    return {
      id: cleanId,
      uid: cleanUid,
      type: cleanType,
      payload: cleanPayload,
      createdAt: src.createdAt ? String(src.createdAt).slice(0, 40) : nowIso()
    };
  }

  function loadOfflineSyncQueue() {
    var rawStr = safeStorageGet(STORAGE_KEY_OFFLINE_QUEUE);
    if (!rawStr) return [];
    try {
      var parsed = JSON.parse(rawStr);
      if (!Array.isArray(parsed)) return [];
      return parsed.slice(-MAX_OFFLINE_QUEUE_SIZE).map(normalizeOfflineSyncItem);
    } catch (_err) {
      return [];
    }
  }

  function persistOfflineSyncQueue(queue) {
    var trimmed = Array.isArray(queue)
      ? queue.slice(-MAX_OFFLINE_QUEUE_SIZE).map(normalizeOfflineSyncItem)
      : [];
    safeStorageSet(STORAGE_KEY_OFFLINE_QUEUE, JSON.stringify(trimmed));
    return trimmed;
  }

  function sanitizeHandoffSourceUrl(rawUrl) {
    if (!rawUrl) return null;
    var s = String(rawUrl).trim();
    if (!s) return null;
    try {
      var u = new URL(s, 'https://strictai.local');
      if (u.searchParams && (u.searchParams.has('ht') || u.searchParams.has('token'))) {
        u.searchParams.delete('ht');
        u.searchParams.delete('token');
      }
      var cleanSearch = u.searchParams ? u.searchParams.toString() : '';
      return u.pathname + (cleanSearch ? '?' + cleanSearch : '');
    } catch (_err) {
      return null;
    }
  }

  function createDefaultState() {
    var defaultPlan = resolveSkuDetails('individual', 'monthly', 'pro');
    return {
      initialized: false,
      theme: 'light',
      deviceMode: 'mobile',
      activeTab: 'today',
      controlSubTab: 'wallet',
      onboardingStep: 0,
      onboardingCompleted: false,
      demoMode: false,
      demoAiRemaining: DEMO_AI_LIMIT,
      demoPhotoRemaining: DEMO_PHOTO_LIMIT,
      photoScansToday: 0,
      photoScansDateKey: getTodayDateKey(),
      aiQuota: {
        dateKey: getTodayDateKey(),
        usedToday: 0
      },
      paymentStatus: null,
      demoNmtAvailable: true,
      preferredStandardId: 'auto',
      preferredMethodId: null,
      deviceId: getOrCreateDeviceId(),
      toast: null,
      isOnline: detectNavigatorOnline(),
      isSyncing: false,
      lastSyncedAt: null,
      offlineSyncQueue: loadOfflineSyncQueue(),
      blitzStats: normalizeBlitzStats(null),

      legalConsent: {
        accepted: false,
        version: LEGAL_CONSENT_VERSION,
        acceptedAt: null
      },

      auth: {
        mode: 'vault',
        projectId: 'strictai-local-vault',
        online: true,
        hasCustomConfig: false,
        user: null,
        family: null,
        latestDiagnostic: null,
        activePass: null
      },

      handoffStatus: {
        imported: false,
        sid: null,
        importedAt: null,
        sourceUrl: null,
        error: null
      },

      goals: {
        targetUniId: 'knu',
        targetUniName: 'КНУ імені Тараса Шевченка',
        targetScore: 188,
        dailyScheduleTime: '17:00',
        dailyMinutesTarget: 45,
        gradeBand: 'nmt-200',
        primarySubject: 'math'
      },

      telemetry: {
        predictedScore: 158,
        cefrLevel: 'B1',
        trustScore: 98,
        xp: 240,
        streakDays: 5,
        focusMinutesToday: 0,
        totalFocusMinutes: 135,
        totalExamsCompleted: 2,
        totalTutorSessions: 3,
        weakTopics: [
          'Логарифмічні нерівності та ОДЗ',
          'Тригонометричні рівняння на проміжку',
          'Складнопідрядні речення з кількома підрядними'
        ],
        masteryNodes: [
          { id: 'km-m-log', subjectId: 'math', title: 'Логарифми, ОДЗ та похідна', mastery: 54, status: 'weak' },
          { id: 'km-m-param', subjectId: 'math', title: 'Параметри та теорія чисел', mastery: 44, status: 'weak' },
          { id: 'km-u-synt', subjectId: 'ukrainian', title: 'Звороти та складне речення', mastery: 68, status: 'review' },
          { id: 'km-en-uoe', subjectId: 'english', title: 'Use of English і Conditionals', mastery: 79, status: 'solid' }
        ],
        recentSessions: [],
        tutorNotes: []
      },

      antiCheat: {
        blurCount: 0,
        microChecksPassed: 4,
        microChecksTotal: 4
      },

      quests: buildDefaultQuests(),

      errorNotebook: [],

      prepPlan: normalizePrepPlan(DEFAULT_PREP_PLAN),
      prepPlanByChild: {},

      missedLesson: {
        simulated: false,
        isOverdue: false,
        resolvedToday: false,
        scheduledTime: '17:00',
        lastAlertAt: null
      },

      tutorDraft: {
        mode: 'school',
        subjectId: 'math',
        languageId: 'english',
        gradeBand: 'nmt-200',
        cefrLevel: 'B1',
        personaId: 'socratic',
        preferredStandardId: 'auto',
        preferredMethodId: null,
        topicTitle: 'Логарифмічні та показникові рівняння (ОДЗ)',
        promptText: '',
        notes: '',
        errorContext: null,
        lectureId: null,
        requestNonce: 0,
        messages: [],
        sessionStartedAt: null
      },

      children: [
        {
          id: 'child_oleksandr',
          name: 'Олександр',
          gradeLabel: '11 клас',
          gradeBand: 'nmt-200',
          inviteCode: 'SA-DEMO11',
          predictedScore: 158,
          cefrLevel: 'B1',
          trustScore: 98,
          tabBlurCount: 0,
          microChecksPassed: '4/4',
          streakDays: 5,
          focusMinutesToday: 0,
          weakTopics: [
            'Логарифмічні нерівності та ОДЗ',
            'Тригонометричні рівняння на проміжку',
            'Складнопідрядні речення з кількома підрядними'
          ],
          lastActivityAt: null
        }
      ],
      selectedChildId: 'child_oleksandr',
      activeChildId: 'child_oleksandr',

      assignedLectures: [
        {
          id: 'lec_default_1',
          childId: 'child_oleksandr',
          title: 'Розбір помилок: Логарифмічні нерівності (ОДЗ)',
          subjectId: 'math',
          topic: 'Логарифмічні нерівності та ОДЗ',
          notes: 'Пройти покроковий Сократівський розбір без підказок і зафіксувати правило знаку основи.',
          status: 'pending',
          assignedAt: '2026-11-24T09:00:00.000Z',
          completedAt: null,
          verifiedSessionId: null
        }
      ],

      contract: {
        lockStrictPersona: false,
        dailyMinutesTarget: 45,
        missedAlertTime: '17:00',
        rewardText: 'Вільний вихідний після досягнення цільового балу'
      },

      parentAuth: {
        unlocked: false,
        unlockedAt: null,
        hasPin: false,
        lastError: null
      },

      planSelection: {
        seats: defaultPlan.seats,
        cycle: defaultPlan.cycle,
        tier: defaultPlan.tier,
        skuId: defaultPlan.skuId,
        priceUah: defaultPlan.priceUah
      },

      sponsorLink: {
        url: null,
        sku: null,
        createdAt: null
      }
    };
  }

  function mergePersistedState(raw) {
    var base = createDefaultState();
    if (!raw || typeof raw !== 'object') {
      return base;
    }

    base.theme = raw.theme === 'dark' ? 'dark' : 'light';
    base.deviceMode = raw.deviceMode === 'tablet' ? 'tablet' : 'mobile';
    base.activeTab = raw.activeTab === 'control' ? 'pass' : (raw.activeTab || 'today');
    base.controlSubTab = raw.controlSubTab === 'parent' ? 'parent' : 'wallet';
    base.onboardingStep = typeof raw.onboardingStep === 'number' ? raw.onboardingStep : 0;
    base.onboardingCompleted = Boolean(raw.onboardingCompleted);
    base.demoMode = Boolean(raw.demoMode);
    base.demoAiRemaining = typeof raw.demoAiRemaining === 'number'
      ? Math.max(0, Math.min(DEMO_AI_LIMIT, Math.round(raw.demoAiRemaining)))
      : DEMO_AI_LIMIT;
    var todayKey = getTodayDateKey();
    var samePhotoDay = !raw.photoScansDateKey || raw.photoScansDateKey === todayKey;
    base.photoScansDateKey = todayKey;
    base.photoScansToday = samePhotoDay && typeof raw.photoScansToday === 'number'
      ? Math.max(0, Math.round(raw.photoScansToday))
      : 0;
    base.demoPhotoRemaining = samePhotoDay && typeof raw.demoPhotoRemaining === 'number'
      ? Math.max(0, Math.min(DEMO_PHOTO_LIMIT, Math.round(raw.demoPhotoRemaining)))
      : DEMO_PHOTO_LIMIT;
    if (raw.aiQuota && typeof raw.aiQuota === 'object' && raw.aiQuota.dateKey === todayKey) {
      base.aiQuota = {
        dateKey: raw.aiQuota.dateKey,
        usedToday: Math.max(0, Math.round(Number(raw.aiQuota.usedToday) || 0))
      };
    }
    base.demoNmtAvailable = raw.demoNmtAvailable !== undefined ? Boolean(raw.demoNmtAvailable) : true;
    base.preferredStandardId = normalizePreferredStandardId(
      raw.preferredStandardId || (raw.tutorDraft && raw.tutorDraft.preferredStandardId)
    );
    base.preferredMethodId = normalizePreferredMethodId(
      raw.preferredMethodId || (raw.tutorDraft && raw.tutorDraft.preferredMethodId)
    );
    base.deviceId = raw.deviceId ? String(raw.deviceId) : getOrCreateDeviceId();

    if (raw.legalConsent && typeof raw.legalConsent === 'object') {
      var sameConsentVer = raw.legalConsent.version === LEGAL_CONSENT_VERSION;
      base.legalConsent = {
        accepted: sameConsentVer && Boolean(raw.legalConsent.accepted),
        version: LEGAL_CONSENT_VERSION,
        acceptedAt: sameConsentVer ? (raw.legalConsent.acceptedAt || null) : null
      };
    }

    if (raw.handoffStatus && typeof raw.handoffStatus === 'object') {
      base.handoffStatus = Object.assign({}, base.handoffStatus, raw.handoffStatus, {
        sourceUrl: sanitizeHandoffSourceUrl(raw.handoffStatus.sourceUrl)
      });
    }
    if (raw.blitzStats && typeof raw.blitzStats === 'object') {
      base.blitzStats = normalizeBlitzStats(raw.blitzStats);
    }
    if (raw.lastSyncedAt) {
      base.lastSyncedAt = String(raw.lastSyncedAt).slice(0, 40) || null;
    }
    if (raw.goals && typeof raw.goals === 'object') {
      base.goals = Object.assign({}, base.goals, raw.goals);
      if (base.goals.gradeBand === 'NMT 200') base.goals.gradeBand = 'nmt-200';
      if (base.goals.targetUniId === 'knu_cyber') base.goals.targetUniId = 'knu';
    }
    if (raw.antiCheat && typeof raw.antiCheat === 'object') {
      base.antiCheat = Object.assign({}, base.antiCheat, raw.antiCheat);
    }
    if (raw.telemetry && typeof raw.telemetry === 'object') {
      base.telemetry = Object.assign({}, base.telemetry, raw.telemetry);
      if (!Array.isArray(base.telemetry.weakTopics)) {
        base.telemetry.weakTopics = createDefaultState().telemetry.weakTopics;
      }
      if (!Array.isArray(base.telemetry.masteryNodes)) {
        base.telemetry.masteryNodes = createDefaultState().telemetry.masteryNodes;
      }
      if (!Array.isArray(base.telemetry.recentSessions)) {
        base.telemetry.recentSessions = [];
      }
      if (!Array.isArray(base.telemetry.tutorNotes)) {
        base.telemetry.tutorNotes = [];
      }
    }

    if (Array.isArray(raw.quests) && raw.quests.length === 3) {
      base.quests = base.quests.map(function (defaultQ) {
        var found = raw.quests.filter(function (q) {
          return q && q.id === defaultQ.id;
        })[0];
        if (!found) return defaultQ;
        return Object.assign({}, defaultQ, {
          completed: Boolean(found.completed),
          verifiedAt: found.verifiedAt || null,
          proofType: found.proofType || null,
          proofMeta: found.proofMeta || null
        });
      });
    }

    if (Array.isArray(raw.errorNotebook)) {
      base.errorNotebook = raw.errorNotebook.map(normalizeErrorNotebookItem).slice(0, 100);
    }
    if (raw.prepPlanByChild && typeof raw.prepPlanByChild === 'object') {
      var cleanMap = {};
      Object.keys(raw.prepPlanByChild).forEach(function (cid) {
        if (raw.prepPlanByChild[cid] && typeof raw.prepPlanByChild[cid] === 'object') {
          cleanMap[cid] = normalizePrepPlan(raw.prepPlanByChild[cid], DEFAULT_PREP_PLAN);
        }
      });
      base.prepPlanByChild = cleanMap;
    }
    if (raw.prepPlan && typeof raw.prepPlan === 'object') {
      base.prepPlan = normalizePrepPlan(raw.prepPlan, base.prepPlan);
    }

    if (raw.missedLesson && typeof raw.missedLesson === 'object') {
      base.missedLesson = Object.assign({}, base.missedLesson, raw.missedLesson);
    }
    if (raw.tutorDraft && typeof raw.tutorDraft === 'object') {
      base.tutorDraft = Object.assign({}, base.tutorDraft, raw.tutorDraft);
    }
    base.tutorDraft.preferredStandardId = base.preferredStandardId;
    base.tutorDraft.preferredMethodId = base.preferredMethodId;
    if (Array.isArray(raw.children) && raw.children.length > 0) {
      base.children = raw.children;
    }
    if (raw.selectedChildId || raw.activeChildId) {
      base.selectedChildId = raw.selectedChildId || raw.activeChildId;
    }
    base.activeChildId = base.selectedChildId;
    var resolvedChildId = getActiveChildIdFromState(base);
    if (base.prepPlanByChild && base.prepPlanByChild[resolvedChildId]) {
      base.prepPlan = normalizePrepPlan(base.prepPlanByChild[resolvedChildId], base.prepPlan);
    } else if (resolvedChildId) {
      base.prepPlanByChild[resolvedChildId] = normalizePrepPlan(base.prepPlan, DEFAULT_PREP_PLAN);
    }
    if (Array.isArray(raw.assignedLectures)) {
      base.assignedLectures = raw.assignedLectures;
    }
    if (raw.contract && typeof raw.contract === 'object') {
      base.contract = Object.assign({}, base.contract, raw.contract);
    }
    if (base.contract.lockStrictPersona) {
      base.tutorDraft.personaId = 'strict';
    }
    if (raw.planSelection && typeof raw.planSelection === 'object') {
      var sku = resolveSkuDetails(
        raw.planSelection.seats,
        raw.planSelection.cycle,
        raw.planSelection.tier
      );
      base.planSelection = {
        seats: sku.seats,
        cycle: sku.cycle,
        tier: sku.tier,
        skuId: sku.skuId,
        priceUah: sku.priceUah
      };
    }
    if (raw.sponsorLink && typeof raw.sponsorLink === 'object') {
      base.sponsorLink = Object.assign({}, base.sponsorLink, raw.sponsorLink);
    }

    // Security invariant: Parent PIN gate always starts locked after cold reload
    base.parentAuth.unlocked = false;
    base.parentAuth.unlockedAt = null;
    base.parentAuth.lastError = null;
    base.toast = null;

    return base;
  }

  /* ------------------------------------------------------------------ */
  /* StrictMobileStore Implementation                                   */
  /* ------------------------------------------------------------------ */

  function createMobileStore() {
    var state = loadInitialState();
    var listeners = [];
    var toastTimerId = null;
    var initPromise = null;
    var authUnsub = null;
    var lastHydratedErrorUid = null;
    var networkListenersBound = false;
    var flushInFlightPromise = null;

    function loadInitialState() {
      var rawStr = safeStorageGet(STORAGE_KEY_STATE);
      if (rawStr) {
        try {
          var parsed = JSON.parse(rawStr);
          return mergePersistedState(parsed);
        } catch (_err) {
          /* fall back to defaults */
        }
      }
      return createDefaultState();
    }

    function persistState(nextState) {
      var toSave = {
        theme: nextState.theme,
        deviceMode: nextState.deviceMode,
        activeTab: nextState.activeTab,
        controlSubTab: nextState.controlSubTab,
        onboardingStep: nextState.onboardingStep,
        onboardingCompleted: nextState.onboardingCompleted,
        demoMode: Boolean(nextState.demoMode),
        demoAiRemaining: typeof nextState.demoAiRemaining === 'number' ? nextState.demoAiRemaining : DEMO_AI_LIMIT,
        demoPhotoRemaining: typeof nextState.demoPhotoRemaining === 'number' ? nextState.demoPhotoRemaining : DEMO_PHOTO_LIMIT,
        photoScansToday: typeof nextState.photoScansToday === 'number' ? nextState.photoScansToday : 0,
        photoScansDateKey: nextState.photoScansDateKey || getTodayDateKey(),
        aiQuota: nextState.aiQuota || { dateKey: getTodayDateKey(), usedToday: 0 },
        demoNmtAvailable: nextState.demoNmtAvailable !== false,
        preferredStandardId: normalizePreferredStandardId(nextState.preferredStandardId),
        preferredMethodId: normalizePreferredMethodId(nextState.preferredMethodId),
        deviceId: nextState.deviceId || getOrCreateDeviceId(),
        legalConsent: nextState.legalConsent || {
          accepted: false,
          version: LEGAL_CONSENT_VERSION,
          acceptedAt: null
        },
        handoffStatus: Object.assign({}, nextState.handoffStatus || {}, {
          sourceUrl: sanitizeHandoffSourceUrl(nextState.handoffStatus && nextState.handoffStatus.sourceUrl)
        }),
        blitzStats: normalizeBlitzStats(nextState.blitzStats),
        lastSyncedAt: nextState.lastSyncedAt || null,
        goals: nextState.goals,
        telemetry: nextState.telemetry,
        antiCheat: nextState.antiCheat,
        quests: nextState.quests,
        errorNotebook: Array.isArray(nextState.errorNotebook) ? nextState.errorNotebook : [],
        prepPlan: normalizePrepPlan(nextState.prepPlan, DEFAULT_PREP_PLAN),
        prepPlanByChild: nextState.prepPlanByChild || {},
        missedLesson: nextState.missedLesson,
        tutorDraft: nextState.tutorDraft,
        children: nextState.children,
        selectedChildId: nextState.selectedChildId,
        activeChildId: nextState.selectedChildId,
        assignedLectures: nextState.assignedLectures,
        contract: nextState.contract,
        planSelection: nextState.planSelection,
        sponsorLink: nextState.sponsorLink
      };
      safeStorageSet(STORAGE_KEY_STATE, JSON.stringify(toSave));
    }

    function syncSelectedChildWithTelemetry(draft) {
      var children = draft.children.slice();
      var primaryIdx = -1;
      for (var i = 0; i < children.length; i++) {
        if (children[i].id === draft.selectedChildId) {
          primaryIdx = i;
          break;
        }
      }
      if (primaryIdx === -1 && children.length > 0) {
        primaryIdx = 0;
        draft.selectedChildId = children[0].id;
      }
      draft.activeChildId = draft.selectedChildId;
      if (primaryIdx === 0) {
        var childName = children[0].name;
        if (draft.auth && draft.auth.user && draft.auth.user.role === 'student' && draft.auth.user.displayName) {
          childName = draft.auth.user.displayName.split(' ')[0];
        }
        children[0] = Object.assign({}, children[0], {
          name: childName,
          gradeBand: draft.goals.gradeBand,
          inviteCode:
            (draft.auth && draft.auth.family && draft.auth.family.inviteCode) ||
            (draft.auth && draft.auth.user && draft.auth.user.inviteCode) ||
            children[0].inviteCode,
          predictedScore: draft.telemetry.predictedScore,
          cefrLevel: draft.telemetry.cefrLevel,
          trustScore: draft.telemetry.trustScore,
          tabBlurCount: (draft.antiCheat && draft.antiCheat.blurCount) || 0,
          microChecksPassed: draft.antiCheat
            ? draft.antiCheat.microChecksPassed + '/' + draft.antiCheat.microChecksTotal
            : (children[0].microChecksPassed || '4/4'),
          streakDays: draft.telemetry.streakDays,
          focusMinutesToday: draft.telemetry.focusMinutesToday,
          totalFocusMinutes: draft.telemetry.totalFocusMinutes,
          weakTopics: draft.telemetry.weakTopics.slice()
        });
      }
      draft.children = children;
      return draft;
    }

    function commit(updater, options) {
      var opts = options || {};
      var draft = clone(state);
      var updated = typeof updater === 'function' ? updater(draft) : Object.assign(draft, updater);
      if (!updated) updated = draft;
      if (updated.contract && updated.contract.lockStrictPersona && updated.tutorDraft) {
        updated.tutorDraft.personaId = 'strict';
      }
      syncSelectedChildWithTelemetry(updated);
      state = updated;
      if (!opts.skipPersist) {
        persistState(state);
      }
      for (var i = 0; i < listeners.length; i++) {
        try {
          listeners[i](state);
        } catch (_err) {
          /* isolate subscriber errors */
        }
      }
      return state;
    }

    function getState() {
      return state;
    }

    function subscribe(listener) {
      if (typeof listener !== 'function') {
        throw new TypeError('StrictMobileStore.subscribe expects a function');
      }
      listeners.push(listener);
      return function unsubscribe() {
        listeners = listeners.filter(function (fn) {
          return fn !== listener;
        });
      };
    }

    function useStrictMobileStore() {
      var ReactApi = (typeof window !== 'undefined' && window.React) || globalScope.React;
      var pair = ReactApi.useState(function () {
        return getState();
      });
      var snap = pair[0];
      var setSnap = pair[1];

      ReactApi.useEffect(function () {
        setSnap(getState());
        return subscribe(function (nextState) {
          setSnap(nextState);
        });
      }, []);

      return snap;
    }

    function showToast(message, tone) {
      if (toastTimerId) {
        clearTimeout(toastTimerId);
        toastTimerId = null;
      }
      var toastObj = {
        id: randomTag('toast'),
        message: String(message || ''),
        tone: tone || 'info',
        createdAt: nowIso()
      };
      commit(
        function (draft) {
          draft.toast = toastObj;
          return draft;
        },
        { skipPersist: true }
      );
      if (typeof setTimeout === 'function') {
        toastTimerId = setTimeout(function () {
          toastTimerId = null;
          commit(
            function (draft) {
              if (draft.toast && draft.toast.id === toastObj.id) {
                draft.toast = null;
              }
              return draft;
            },
            { skipPersist: true }
          );
        }, 3800);
      }
    }

    function buildAuthSnapshot() {
      var authApi = getAuthApi();
      if (!authApi) {
        return clone(state.auth);
      }
      var snap = authApi.getState();
      var fbStatus = typeof authApi.getFirebaseStatus === 'function' ? authApi.getFirebaseStatus() : {};
      return {
        mode: snap.mode || 'vault',
        projectId: snap.projectId || 'strictai-local-vault',
        online: fbStatus.online !== undefined ? fbStatus.online : true,
        hasCustomConfig: Boolean(fbStatus.hasCustomConfig),
        user: snap.user || null,
        family: snap.family || null,
        latestDiagnostic: snap.latestDiagnostic || null,
        activePass: snap.activePass || null
      };
    }

    function applyDiagnosticHydration(draft, diag, sourceMeta) {
      if (diag && typeof diag === 'object') {
        if (typeof diag.predictedScore === 'number' && diag.predictedScore > 0) {
          draft.telemetry.predictedScore = diag.predictedScore;
        }
        if (diag.cefrLevel) {
          draft.telemetry.cefrLevel = diag.cefrLevel;
          draft.tutorDraft.cefrLevel = diag.cefrLevel;
        }
        if (typeof diag.trustScore === 'number') {
          draft.telemetry.trustScore = diag.trustScore;
        }
        if (Array.isArray(diag.weakTopics) && diag.weakTopics.length > 0) {
          draft.telemetry.weakTopics = diag.weakTopics.slice();
          draft.tutorDraft.topicTitle = diag.weakTopics[0];
        }
        if (diag.subject) {
          var subjKey = normalizeSubjectKey(diag.subject);
          draft.goals.primarySubject = subjKey;
          draft.tutorDraft.subjectId = subjKey;
        }
        if (diag.targetUni) {
          draft.goals.targetUniName = diag.targetUni;
        }
      }

      if (sourceMeta) {
        draft.handoffStatus = {
          imported: true,
          sid: sourceMeta.sid || (diag && diag.sid) || null,
          importedAt: sourceMeta.importedAt || nowIso(),
          sourceUrl: sanitizeHandoffSourceUrl(sourceMeta.sourceUrl),
          error: null
        };
      }

      if (draft.onboardingStep < 2) {
        draft.onboardingStep = 2;
      }
    }

    function hydrateErrorNotebookForUid(uid) {
      if (!uid || lastHydratedErrorUid === uid) return;
      var authApi = getAuthApi();
      if (!authApi || typeof authApi.loadErrorNotebook !== 'function') return;
      lastHydratedErrorUid = uid;
      authApi.loadErrorNotebook().then(function (remoteList) {
        if (!Array.isArray(remoteList) || remoteList.length === 0) return;
        commit(function (draft) {
          var existing = Array.isArray(draft.errorNotebook) ? draft.errorNotebook.slice() : [];
          var primaryCid = getPrimaryChildIdFromState(draft);
          var byId = {};
          for (var i = 0; i < existing.length; i++) {
            var normLocal = normalizeErrorNotebookItem(existing[i]);
            if (!normLocal.childId) normLocal.childId = primaryCid;
            existing[i] = normLocal;
            byId[normLocal.id] = normLocal;
          }
          for (var j = 0; j < remoteList.length; j++) {
            var r = normalizeErrorNotebookItem(remoteList[j]);
            if (!r.childId) r.childId = primaryCid;
            var localItem = byId[r.id];
            if (!localItem) {
              existing.push(r);
              byId[r.id] = r;
            } else {
              var remoteTs = Date.parse(r.updatedAt || r.lastReviewedAt || r.createdAt || '') || 0;
              var localTs = Date.parse(localItem.updatedAt || localItem.lastReviewedAt || localItem.createdAt || '') || 0;
              if (remoteTs > localTs) {
                var idx = existing.indexOf(localItem);
                if (idx !== -1) existing[idx] = r;
                byId[r.id] = r;
              }
            }
          }
          draft.errorNotebook = existing.slice(0, 100);
          return draft;
        });
      }).catch(function () {});
    }

    function syncFromAuthEngine(authSnap) {
      var snap = authSnap || buildAuthSnapshot();
      commit(function (draft) {
        draft.auth = snap;
        if (snap.user) {
          draft.demoMode = false;
          if (snap.user.legalConsentVersion === LEGAL_CONSENT_VERSION && snap.user.legalConsentAcceptedAt) {
            draft.legalConsent = {
              accepted: true,
              version: LEGAL_CONSENT_VERSION,
              acceptedAt: snap.user.legalConsentAcceptedAt
            };
          }
        }
        draft.parentAuth.hasPin = Boolean(snap.family && snap.family.hasPin);
        if (snap.user && snap.user.role === 'parent') {
          draft.parentAuth.unlocked = true;
        }
        if (snap.family && snap.family.dailyScheduleTime) {
          draft.goals.dailyScheduleTime = snap.family.dailyScheduleTime;
          draft.contract.missedAlertTime = snap.family.dailyScheduleTime;
          draft.missedLesson.scheduledTime = snap.family.dailyScheduleTime;
        }
        if (snap.family && snap.family.contractTerms) {
          draft.contract = Object.assign({}, draft.contract, snap.family.contractTerms);
        }
        if (snap.user && snap.user.prepPlan) {
          var existingChecklist = (draft.prepPlan && Array.isArray(draft.prepPlan.completedChecklistIds))
            ? draft.prepPlan.completedChecklistIds
            : [];
          var existingCheckDate = (draft.prepPlan && draft.prepPlan.completedChecklistDate) || getTodayDateKey();
          var mergedPlan = normalizePrepPlan(
            Object.assign(
              {},
              snap.user.prepPlan,
              Array.isArray(snap.user.prepPlan.completedChecklistIds)
                ? {}
                : { completedChecklistIds: existingChecklist, completedChecklistDate: existingCheckDate }
            ),
            draft.prepPlan
          );
          var primaryCid = getPrimaryChildIdFromState(draft);
          if (!draft.prepPlanByChild || typeof draft.prepPlanByChild !== 'object') {
            draft.prepPlanByChild = {};
          }
          draft.prepPlanByChild[primaryCid] = mergedPlan;
          if (getActiveChildIdFromState(draft) === primaryCid) {
            draft.prepPlan = mergedPlan;
          }
        }
        if (snap.latestDiagnostic && !draft.handoffStatus.imported) {
          if (typeof snap.latestDiagnostic.predictedScore === 'number' && snap.latestDiagnostic.predictedScore > 0) {
            draft.telemetry.predictedScore = snap.latestDiagnostic.predictedScore;
          }
          if (snap.latestDiagnostic.cefrLevel) {
            draft.telemetry.cefrLevel = snap.latestDiagnostic.cefrLevel;
          }
          if (Array.isArray(snap.latestDiagnostic.weakTopics) && snap.latestDiagnostic.weakTopics.length > 0) {
            draft.telemetry.weakTopics = snap.latestDiagnostic.weakTopics.slice();
          }
        }
        return draft;
      });
      if (snap.user && snap.user.uid) {
        hydrateErrorNotebookForUid(snap.user.uid);
        if (state.isOnline && Array.isArray(state.offlineSyncQueue) && state.offlineSyncQueue.length > 0) {
          flushOfflineSyncQueue().catch(function () {});
        }
      } else {
        lastHydratedErrorUid = null;
      }
    }

    function setOnlineStatus(online) {
      var nextOnline = Boolean(online);
      commit(function (draft) {
        draft.isOnline = nextOnline;
        if (draft.auth && typeof draft.auth === 'object') {
          draft.auth.online = nextOnline;
        }
        return draft;
      }, { skipPersist: true });
      return nextOnline;
    }

    function enqueueOfflineSync(type, payload) {
      var ownerUid = (state.auth && state.auth.user && state.auth.user.uid) || 'guest';
      var item = normalizeOfflineSyncItem({
        id: randomTag('sync'),
        uid: ownerUid,
        type: String(type || 'study_event'),
        payload: payload && typeof payload === 'object' ? clone(payload) : { value: payload },
        createdAt: nowIso()
      }, ownerUid);
      commit(function (draft) {
        var cur = Array.isArray(draft.offlineSyncQueue) ? draft.offlineSyncQueue.slice() : [];
        cur.push(item);
        if (cur.length > MAX_OFFLINE_QUEUE_SIZE) {
          cur = cur.slice(-MAX_OFFLINE_QUEUE_SIZE);
        }
        draft.offlineSyncQueue = cur;
        persistOfflineSyncQueue(cur);
        return draft;
      }, { skipPersist: true });
      return item;
    }

    async function flushOfflineSyncQueue(options) {
      var opts = options || {};
      var manual = Boolean(opts.manual);
      if (!state.isOnline) {
        if (manual) {
          showToast('Офлайн: дані збережено локально у черзі', 'info');
        }
        return {
          ok: false,
          offline: true,
          flushedCount: 0,
          remainingCount: Array.isArray(state.offlineSyncQueue) ? state.offlineSyncQueue.length : 0
        };
      }

      if (flushInFlightPromise) {
        return flushInFlightPromise;
      }

      flushInFlightPromise = (async function () {
        var snapshot = Array.isArray(state.offlineSyncQueue) ? state.offlineSyncQueue.slice() : [];
        commit(function (draft) {
          draft.isSyncing = true;
          return draft;
        }, { skipPersist: true });

        var flushedIds = {};
        var flushedCount = 0;

        try {
          var telemetryApi = getTelemetryApi();
          var telemetryFlushOk = true;
          if (telemetryApi && typeof telemetryApi.flush === 'function') {
            try {
              var telRes = await telemetryApi.flush(false);
              if (telRes && (telRes.requeued || telRes.offline)) {
                telemetryFlushOk = false;
              }
            } catch (_telErr) {
              telemetryFlushOk = false;
            }
          }

          var authApi = getAuthApi();
          var currentUid = (state.auth && state.auth.user && state.auth.user.uid)
            ? String(state.auth.user.uid)
            : null;
          var isSignedIn = Boolean(currentUid);
          var profileSyncedResult = null;

          for (var i = 0; i < snapshot.length; i++) {
            var item = snapshot[i];
            if (!item || !item.id) continue;
            var itemUid = item.uid ? String(item.uid) : 'guest';
            var itemOk = false;

            if (itemUid && itemUid !== 'guest') {
              if (!isSignedIn || currentUid !== itemUid) {
                itemOk = false;
              } else if (item.type === 'errorNotebook') {
                if (authApi && typeof authApi.syncErrorNotebookItem === 'function') {
                  try {
                    var errRes = await authApi.syncErrorNotebookItem(item.payload);
                    itemOk = Boolean(errRes && errRes.ok === true && !errRes.localOnly);
                  } catch (_errSync) {
                    itemOk = false;
                  }
                }
              } else if (item.type === 'prepPlan') {
                if (authApi && typeof authApi.savePrepPlan === 'function') {
                  try {
                    var prepRes = await authApi.savePrepPlan(item.payload);
                    itemOk = Boolean(prepRes && prepRes.ok === true && !prepRes.localOnly);
                  } catch (_prepSync) {
                    itemOk = false;
                  }
                }
              } else if (item.type === 'study_event' || item.type === 'blitz_sprint_completed') {
                var profileOk = false;
                if (authApi && typeof authApi.savePrepPlan === 'function' && state.prepPlan) {
                  if (profileSyncedResult === null) {
                    try {
                      var syncPlanRes = await authApi.savePrepPlan({
                        targetScore: state.prepPlan.targetScore,
                        examDate: state.prepPlan.examDate,
                        subjects: state.prepPlan.subjects,
                        dailyMinutes: state.prepPlan.dailyMinutes,
                        completedChecklistDate: state.prepPlan.completedChecklistDate,
                        completedChecklistIds: state.prepPlan.completedChecklistIds,
                        updatedAt: state.prepPlan.updatedAt || nowIso()
                      });
                      profileSyncedResult = Boolean(syncPlanRes && syncPlanRes.ok === true && !syncPlanRes.localOnly);
                    } catch (_profileSyncErr) {
                      profileSyncedResult = false;
                    }
                  }
                  profileOk = profileSyncedResult;
                }
                itemOk = Boolean(telemetryFlushOk && profileOk);
              } else {
                itemOk = false;
              }
            } else {
              // Demo Mode ('guest'): telemetry flushed above, settle cleanly when online
              itemOk = Boolean(state.isOnline);
            }

            if (itemOk) {
              flushedIds[item.id] = true;
              flushedCount += 1;
            }
          }

          var syncedAt = nowIso();
          commit(function (draft) {
            var currentQueue = Array.isArray(draft.offlineSyncQueue) ? draft.offlineSyncQueue : [];
            var remaining = currentQueue.filter(function (q) {
              return q && q.id && !flushedIds[q.id];
            });
            draft.offlineSyncQueue = remaining;
            draft.isSyncing = false;
            draft.lastSyncedAt = syncedAt;
            persistOfflineSyncQueue(remaining);
            return draft;
          });

          if (flushedCount > 0) {
            emitTelemetry('offline_queue_synced', {
              flushedCount: flushedCount,
              remainingCount: state.offlineSyncQueue.length,
              manual: manual
            });
            if (telemetryApi && typeof telemetryApi.flush === 'function') {
              telemetryApi.flush(false).catch(function () {});
            }
            showToast('Синхронізовано елементів: ' + flushedCount, 'success');
          } else if (manual) {
            showToast('Усі дані синхронізовано', 'success');
          }

          return {
            ok: true,
            flushedCount: flushedCount,
            remainingCount: state.offlineSyncQueue.length,
            lastSyncedAt: syncedAt
          };
        } catch (err) {
          commit(function (draft) {
            draft.isSyncing = false;
            return draft;
          }, { skipPersist: true });
          return {
            ok: false,
            error: (err && err.message) || 'sync_failed',
            flushedCount: flushedCount,
            remainingCount: Array.isArray(state.offlineSyncQueue) ? state.offlineSyncQueue.length : 0
          };
        } finally {
          flushInFlightPromise = null;
        }
      })();

      return flushInFlightPromise;
    }

    function bindNetworkListeners() {
      if (networkListenersBound) return;
      if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
      networkListenersBound = true;
      window.addEventListener('online', function () {
        setOnlineStatus(true);
        flushOfflineSyncQueue().catch(function () {});
      });
      window.addEventListener('offline', function () {
        setOnlineStatus(false);
      });
    }

    bindNetworkListeners();

    async function init() {
      if (initPromise) {
        return initPromise;
      }

      initPromise = (async function () {
        applyThemeToDom(state.theme);
        bindNetworkListeners();
        setOnlineStatus(detectNavigatorOnline());

        var authApi = getAuthApi();
        if (authApi && typeof authApi.init === 'function') {
          await authApi.init();
          if (!authUnsub && typeof authApi.onChange === 'function') {
            authUnsub = authApi.onChange(function (_user, snap) {
              var fbStatus = typeof authApi.getFirebaseStatus === 'function' ? authApi.getFirebaseStatus() : {};
              syncFromAuthEngine({
                mode: snap.mode || 'vault',
                projectId: snap.projectId || 'strictai-local-vault',
                online: fbStatus.online !== undefined ? fbStatus.online : true,
                hasCustomConfig: Boolean(fbStatus.hasCustomConfig),
                user: snap.user || null,
                family: snap.family || null,
                latestDiagnostic: snap.latestDiagnostic || null,
                activePass: snap.activePass || null
              });
            });
          }
        }

        var searchStr =
          typeof window !== 'undefined' && window.location ? String(window.location.search || '') : '';
        var urlParams = typeof URLSearchParams === 'function' ? new URLSearchParams(searchStr) : null;
        var tabParam = urlParams ? String(urlParams.get('tab') || '').trim().toLowerCase() : '';
        var tierParam = urlParams ? String(urlParams.get('tier') || '').trim().toLowerCase() : '';
        var seatsParam = urlParams ? String(urlParams.get('seats') || '').trim().toLowerCase() : '';
        var cycleParam = urlParams ? String(urlParams.get('cycle') || '').trim().toLowerCase() : '';
        var paymentParam = urlParams ? String(urlParams.get('payment') || '').trim().toLowerCase() : '';
        var invoiceParam = urlParams ? String(urlParams.get('invoiceId') || '').trim() : '';
        var orderIdParam = urlParams ? String(urlParams.get('orderId') || '').trim() : '';
        var standardParam = urlParams ? String(urlParams.get('standard') || '').trim().toLowerCase() : '';
        var methodParam = urlParams ? String(urlParams.get('method') || '').trim().toLowerCase() : '';

        function applyBootUrlParams(draft, userObj) {
          if (standardParam) {
            var resolvedStd = normalizePreferredStandardId(standardParam);
            draft.preferredStandardId = resolvedStd;
            if (draft.tutorDraft && typeof draft.tutorDraft === 'object') {
              draft.tutorDraft.preferredStandardId = resolvedStd;
            }
          }
          if (methodParam) {
            if (!standardParam && SAFE_STANDARD_IDS.indexOf(methodParam) !== -1) {
              draft.preferredStandardId = methodParam;
              if (draft.tutorDraft && typeof draft.tutorDraft === 'object') {
                draft.tutorDraft.preferredStandardId = methodParam;
              }
            }
            var resolvedMethod = normalizePreferredMethodId(methodParam);
            if (resolvedMethod) {
              draft.preferredMethodId = resolvedMethod;
              if (draft.tutorDraft && typeof draft.tutorDraft === 'object') {
                draft.tutorDraft.preferredMethodId = resolvedMethod;
              }
            }
          }
          if (tierParam || seatsParam || cycleParam) {
            var resolvedPlan = resolveSkuDetails(
              seatsParam || (draft.planSelection && draft.planSelection.seats) || 'individual',
              cycleParam || (draft.planSelection && draft.planSelection.cycle) || 'monthly',
              tierParam || (draft.planSelection && draft.planSelection.tier) || 'pro'
            );
            draft.planSelection = {
              seats: resolvedPlan.seats,
              cycle: resolvedPlan.cycle,
              tier: resolvedPlan.tier,
              skuId: resolvedPlan.skuId,
              priceUah: resolvedPlan.priceUah
            };
          }

          if (tabParam) {
            var mappedTab = tabParam === 'control' ? 'pass' : tabParam;
            if (['today', 'tutor', 'exams', 'focus', 'pass'].indexOf(mappedTab) !== -1) {
              draft.activeTab = mappedTab;
              if (mappedTab === 'pass') {
                draft.controlSubTab = 'wallet';
              }
              draft.onboardingCompleted = true;
              draft.onboardingStep = 4;
              if (!userObj) {
                draft.demoMode = true;
              }
            }
          }

          if (paymentParam === 'return' || paymentParam === 'success' || paymentParam === 'sandbox') {
            var selPlan = draft.planSelection || {};
            draft.activeTab = 'pass';
            draft.controlSubTab = 'wallet';
            draft.onboardingCompleted = true;
            draft.onboardingStep = 4;
            if (!userObj) {
              draft.demoMode = true;
            }
            var initialMode = paymentParam === 'sandbox' ? 'sandbox' : 'live';
            var initialStatus = paymentParam === 'sandbox'
              ? 'sandbox'
              : (orderIdParam ? 'pending_verification' : 'pending');
            draft.paymentStatus = {
              mode: initialMode,
              status: initialStatus,
              paid: false,
              orderId: orderIdParam || null,
              invoiceId: invoiceParam || null,
              tier: selPlan.tier || 'pro',
              seatType: selPlan.seats || 'individual',
              cycle: selPlan.cycle || 'monthly',
              amountUah: selPlan.priceUah || 1099,
              confirmedAt: nowIso(),
              fromRedirect: true
            };
          }
        }

        var hasHandoffParam =
          searchStr.indexOf('ht=') !== -1 || searchStr.indexOf('sid=') !== -1;
        var hasDemoParam = searchStr.indexOf('demo=1') !== -1;

        if (hasHandoffParam && authApi && typeof authApi.consumeHandoffToken === 'function') {
          try {
            var handoffRes = await authApi.consumeHandoffToken(window.location.href);
            var freshAuth = buildAuthSnapshot();
            commit(function (draft) {
              draft.auth = freshAuth;
              draft.parentAuth.hasPin = Boolean(freshAuth.family && freshAuth.family.hasPin);
              applyDiagnosticHydration(draft, handoffRes.diagnostic, {
                sid: handoffRes.sid,
                importedAt: handoffRes.importedAt,
                sourceUrl: sanitizeHandoffSourceUrl(window.location.href)
              });
              applyBootUrlParams(draft, freshAuth.user);
              return draft;
            });
            showToast('Діагностику та профіль успішно перенесено', 'success');
          } catch (err) {
            commit(function (draft) {
              draft.handoffStatus = {
                imported: false,
                sid: null,
                importedAt: null,
                sourceUrl: sanitizeHandoffSourceUrl(searchStr),
                error: err && err.message ? err.message : 'Не вдалося імпортувати токен'
              };
              applyBootUrlParams(draft, draft.auth && draft.auth.user);
              return draft;
            });
            showToast(
              err && err.message ? err.message : 'Помилка імпорту Handoff-токена',
              'warn'
            );
          }
        } else {
          var currentSnap = buildAuthSnapshot();
          commit(function (draft) {
            draft.initialized = true;
            draft.auth = currentSnap;
            draft.parentAuth.hasPin = Boolean(currentSnap.family && currentSnap.family.hasPin);
            if (hasDemoParam && !currentSnap.user) {
              draft.onboardingCompleted = true;
              draft.onboardingStep = 4;
              draft.demoMode = true;
              if (typeof draft.demoAiRemaining !== 'number') {
                draft.demoAiRemaining = DEMO_AI_LIMIT;
              }
              if (typeof draft.demoPhotoRemaining !== 'number') {
                draft.demoPhotoRemaining = DEMO_PHOTO_LIMIT;
              }
            }
            applyBootUrlParams(draft, currentSnap.user);
            return draft;
          });
          if ((paymentParam === 'return' || paymentParam === 'success' || paymentParam === 'sandbox') && orderIdParam) {
            checkOrderStatus(orderIdParam).then(function (statusRes) {
              if (statusRes && statusRes.ok && (statusRes.paid || statusRes.mode === 'sandbox')) {
                showToast(
                  statusRes.mode === 'sandbox'
                    ? 'Тестова оплата (Sandbox) підтверджена'
                    : 'Оплату через Monobank підтверджено',
                  'success'
                );
              } else {
                showToast('Очікуємо підтвердження оплати від Monobank...', 'info');
              }
            }).catch(function () {});
          } else if (paymentParam === 'sandbox') {
            showToast('Тестова оплата (Sandbox) підтверджена', 'success');
          } else if (paymentParam === 'return' || paymentParam === 'success') {
            showToast('Очікуємо підтвердження оплати від Monobank...', 'info');
          }
          emitTelemetry('app_boot', {
            hasHandoff: false,
            demoParam: Boolean(hasDemoParam),
            tabParam: tabParam || null,
            paymentParam: paymentParam || null
          });
          var telemetryApiNoHt = getTelemetryApi();
          if (telemetryApiNoHt && typeof telemetryApiNoHt.warmupHealth === 'function') {
            telemetryApiNoHt.warmupHealth().catch(function () {});
          }
          if (state.isOnline && Array.isArray(state.offlineSyncQueue) && state.offlineSyncQueue.length > 0) {
            flushOfflineSyncQueue().catch(function () {});
          }
          return getState();
        }

        commit(function (draft) {
          draft.initialized = true;
          return draft;
        });

        if ((paymentParam === 'return' || paymentParam === 'success' || paymentParam === 'sandbox') && orderIdParam) {
          checkOrderStatus(orderIdParam).then(function (statusRes) {
            if (statusRes && statusRes.ok && (statusRes.paid || statusRes.mode === 'sandbox')) {
              showToast(
                statusRes.mode === 'sandbox'
                  ? 'Тестова оплата (Sandbox) підтверджена'
                  : 'Оплату через Monobank підтверджено',
                'success'
              );
            } else {
              showToast('Очікуємо підтвердження оплати від Monobank...', 'info');
            }
          }).catch(function () {});
        } else if (paymentParam === 'sandbox') {
          showToast('Тестова оплата (Sandbox) підтверджена', 'success');
        } else if (paymentParam === 'return' || paymentParam === 'success') {
          showToast('Очікуємо підтвердження оплати від Monobank...', 'info');
        }

        emitTelemetry('app_boot', {
          hasHandoff: Boolean(hasHandoffParam),
          demoParam: Boolean(hasDemoParam)
        });
        var telemetryApi = getTelemetryApi();
        if (telemetryApi && typeof telemetryApi.warmupHealth === 'function') {
          telemetryApi.warmupHealth().catch(function () {});
        }
        if (state.isOnline && Array.isArray(state.offlineSyncQueue) && state.offlineSyncQueue.length > 0) {
          flushOfflineSyncQueue().catch(function () {});
        }
        return getState();
      })();

      return initPromise;
    }

    /* ---------------- UI & Navigation Actions ---------------- */

    function setTheme(theme) {
      var nextTheme = applyThemeToDom(theme);
      commit(function (draft) {
        draft.theme = nextTheme;
        return draft;
      });
      return nextTheme;
    }

    function toggleTheme() {
      return setTheme(state.theme === 'dark' ? 'light' : 'dark');
    }

    function setDeviceMode(mode) {
      var nextMode = mode === 'tablet' ? 'tablet' : 'mobile';
      commit(function (draft) {
        draft.deviceMode = nextMode;
        return draft;
      });
      return nextMode;
    }

    function setActiveTab(tab) {
      var raw = String(tab || 'today');
      var nextTab = raw === 'control' ? 'pass' : raw;
      commit(function (draft) {
        draft.activeTab = nextTab;
        return draft;
      });
      return nextTab;
    }

    function setPreferredStandardId(id) {
      var nextStd = normalizePreferredStandardId(id);
      commit(function (draft) {
        draft.preferredStandardId = nextStd;
        draft.preferredMethodId = null;
        if (draft.tutorDraft && typeof draft.tutorDraft === 'object') {
          draft.tutorDraft.preferredStandardId = nextStd;
          draft.tutorDraft.preferredMethodId = null;
        }
        return draft;
      });
      return nextStd;
    }

    function setControlSubTab(sub) {
      var nextSub = sub === 'parent' ? 'parent' : 'wallet';
      commit(function (draft) {
        draft.controlSubTab = nextSub;
        return draft;
      });
      return nextSub;
    }

    function setOnboardingStep(step) {
      var num = Number(step);
      if (isNaN(num) || num < 0) num = 0;
      var wasCompleted = Boolean(state.onboardingCompleted);
      commit(function (draft) {
        draft.onboardingStep = num;
        draft.onboardingCompleted = num >= 4;
        return draft;
      });
      if (!wasCompleted && num >= 4) {
        emitTelemetry('onboarding_complete', { mode: 'standard' });
      }
      return num;
    }

    function enterDemoMode() {
      var wasCompleted = Boolean(state.onboardingCompleted);
      commit(function (draft) {
        draft.onboardingStep = 4;
        draft.onboardingCompleted = true;
        if (!draft.auth || !draft.auth.user) {
          draft.demoMode = true;
          if (typeof draft.demoAiRemaining !== 'number') {
            draft.demoAiRemaining = DEMO_AI_LIMIT;
          }
        }
        return draft;
      });
      if (!wasCompleted) {
        emitTelemetry('onboarding_complete', { mode: 'demo' });
      }
      showToast('Демо-режим активовано: 8 запитів ШІ та 1 міні-тест НМТ', 'info');
      return getState();
    }

    function getTutorQuotaStatus() {
      return computeTutorQuotaStatus(getState());
    }

    function getPhotoQuotaStatus() {
      return computePhotoQuotaStatus(getState());
    }

    function consumePhotoScan() {
      var today = getTodayDateKey();
      commit(function (draft) {
        var ent = resolveActiveEntitlement(draft);
        var sameDay = draft.photoScansDateKey === today;
        var prevScans = sameDay ? Math.max(0, Math.round(Number(draft.photoScansToday) || 0)) : 0;
        draft.photoScansDateKey = today;
        draft.photoScansToday = prevScans + 1;
        if (ent.tier === 'demo') {
          var curDemoPhoto = sameDay && typeof draft.demoPhotoRemaining === 'number'
            ? draft.demoPhotoRemaining
            : DEMO_PHOTO_LIMIT;
          draft.demoPhotoRemaining = Math.max(0, curDemoPhoto - 1);
        }
        return draft;
      });
      return getPhotoQuotaStatus();
    }

    function getTutorRequestContext() {
      var current = getState();
      var ent = resolveActiveEntitlement(current);
      var preferredStandardId = normalizePreferredStandardId(
        current.preferredStandardId || (current.tutorDraft && current.tutorDraft.preferredStandardId)
      );
      var preferredMethodId = normalizePreferredMethodId(
        current.preferredMethodId || (current.tutorDraft && current.tutorDraft.preferredMethodId)
      );
      return {
        tier: ent.tier,
        seatType: ent.seatType,
        familyId: ent.familyId,
        preferredStandardId: preferredStandardId,
        preferredMethodId: preferredMethodId
      };
    }

    function consumeAiTurn() {
      var today = getTodayDateKey();
      commit(function (draft) {
        var ent = resolveActiveEntitlement(draft);
        if (ent.tier === 'demo') {
          if (draft.demoMode && (!draft.auth || !draft.auth.user)) {
            var curDemo = typeof draft.demoAiRemaining === 'number' ? draft.demoAiRemaining : DEMO_AI_LIMIT;
            draft.demoAiRemaining = Math.max(0, curDemo - 1);
          }
        } else {
          var prevQuota = draft.aiQuota && draft.aiQuota.dateKey === today
            ? Math.max(0, Math.round(Number(draft.aiQuota.usedToday) || 0))
            : 0;
          draft.aiQuota = {
            dateKey: today,
            usedToday: prevQuota + 1
          };
        }
        return draft;
      });
      return getTutorQuotaStatus();
    }

    async function requestTutorReply(params) {
      var curriculum =
        (typeof window !== 'undefined' && window.StrictCurriculum) ||
        globalScope.StrictCurriculum ||
        null;
      if (!curriculum || typeof curriculum.generateTutorReplyAsync !== 'function') {
        return null;
      }
      var quota = getTutorQuotaStatus();
      var ctx = getTutorRequestContext();
      var reqParams = Object.assign({}, params || {}, {
        tier: ctx.tier,
        seatType: ctx.seatType,
        familyId: ctx.familyId,
        preferredStandardId: (params && params.preferredStandardId) || ctx.preferredStandardId,
        preferredMethodId: (params && params.preferredMethodId) || ctx.preferredMethodId,
        quotaRemaining: quota.remaining,
        quotaDailyLimit: quota.dailyLimit
      });
      var reply = await curriculum.generateTutorReplyAsync(reqParams);
      if (reply && reply.source === 'cloud-ai') {
        consumeAiTurn();
      }
      return reply;
    }

    function consumeDemoAiTurn() {
      var remaining = state.demoAiRemaining;
      commit(function (draft) {
        if (draft.demoMode && (!draft.auth || !draft.auth.user)) {
          var cur = typeof draft.demoAiRemaining === 'number' ? draft.demoAiRemaining : DEMO_AI_LIMIT;
          draft.demoAiRemaining = Math.max(0, cur - 1);
          remaining = draft.demoAiRemaining;
        }
        return draft;
      });
      return remaining;
    }

    function consumeDemoNmtRun() {
      commit(function (draft) {
        if (draft.demoMode && (!draft.auth || !draft.auth.user)) {
          draft.demoNmtAvailable = false;
        }
        return draft;
      });
      return false;
    }

    /* ---------------- Auth, Legal Consent & Account Deletion ---------------- */

    function acceptLegalConsent(options) {
      var opts = options || {};
      var acceptedAt = opts.acceptedAt || nowIso();
      var version = opts.version || LEGAL_CONSENT_VERSION;
      commit(function (draft) {
        draft.legalConsent = {
          accepted: true,
          version: version,
          acceptedAt: acceptedAt
        };
        return draft;
      });
      var authApi = getAuthApi();
      if (authApi && typeof authApi.recordLegalConsent === 'function') {
        authApi.recordLegalConsent({ version: version, acceptedAt: acceptedAt }).catch(function () {});
      }
      emitTelemetry('legal_consent_accepted', { version: version });
      return getState().legalConsent;
    }

    function applyConsentOptions(opts) {
      var out = clone(opts || {});
      var currentConsent = state.legalConsent || {};
      if (out.legalConsentAccepted || currentConsent.accepted) {
        var acceptedAt = out.legalConsentAcceptedAt || currentConsent.acceptedAt || nowIso();
        out.legalConsentAccepted = true;
        out.legalConsentVersion = out.legalConsentVersion || LEGAL_CONSENT_VERSION;
        out.legalConsentAcceptedAt = acceptedAt;
      }
      return out;
    }

    async function signInWithProvider(provider, roleOrOpts) {
      var authApi = getAuthApi();
      if (!authApi) {
        return { ok: false, error: 'StrictAuth не завантажено' };
      }
      var rawOpts =
        roleOrOpts && typeof roleOrOpts === 'object'
          ? clone(roleOrOpts)
          : { role: roleOrOpts || 'student' };
      var opts = applyConsentOptions(rawOpts);

      try {
        var res = await authApi.signInWithProvider(provider, opts);
        var snap = buildAuthSnapshot();
        commit(function (draft) {
          draft.auth = snap;
          draft.demoMode = false;
          if (opts.legalConsentAccepted) {
            draft.legalConsent = {
              accepted: true,
              version: opts.legalConsentVersion || LEGAL_CONSENT_VERSION,
              acceptedAt: opts.legalConsentAcceptedAt || nowIso()
            };
          }
          draft.parentAuth.hasPin = Boolean(snap.family && snap.family.hasPin);
          if (draft.onboardingStep === 1) {
            draft.onboardingStep = 2;
          }
          return draft;
        });
        showToast('Вхід виконано: ' + ((res.user && res.user.displayName) || provider), 'success');
        return { ok: true, result: res };
      } catch (err) {
        var msg = err && err.message ? err.message : 'Помилка входу';
        if (err && err.code === 'auth/popup-closed-by-user') {
          return { ok: false, cancelled: true, error: msg };
        }
        showToast(msg, 'danger');
        return { ok: false, error: msg };
      }
    }

    async function registerWithEmail(params) {
      var authApi = getAuthApi();
      if (!authApi) return { ok: false, error: 'StrictAuth не завантажено' };
      var opts = applyConsentOptions(params);
      try {
        var res = await authApi.registerWithEmail(opts);
        var snap = buildAuthSnapshot();
        commit(function (draft) {
          draft.auth = snap;
          draft.demoMode = false;
          if (opts.legalConsentAccepted) {
            draft.legalConsent = {
              accepted: true,
              version: opts.legalConsentVersion || LEGAL_CONSENT_VERSION,
              acceptedAt: opts.legalConsentAcceptedAt || nowIso()
            };
          }
          draft.parentAuth.hasPin = Boolean(snap.family && snap.family.hasPin);
          if (draft.onboardingStep === 1) {
            draft.onboardingStep = 2;
          }
          return draft;
        });
        showToast('Профіль створено', 'success');
        return { ok: true, result: res };
      } catch (err) {
        var msg = err && err.message ? err.message : 'Помилка реєстрації';
        showToast(msg, 'danger');
        return { ok: false, error: msg };
      }
    }

    async function signInWithEmail(params) {
      var authApi = getAuthApi();
      if (!authApi) return { ok: false, error: 'StrictAuth не завантажено' };
      var opts = applyConsentOptions(params);
      try {
        var res = await authApi.signInWithEmail(opts);
        if (opts.legalConsentAccepted && typeof authApi.recordLegalConsent === 'function') {
          await authApi.recordLegalConsent({
            version: opts.legalConsentVersion || LEGAL_CONSENT_VERSION,
            acceptedAt: opts.legalConsentAcceptedAt
          }).catch(function () {});
        }
        var snap = buildAuthSnapshot();
        commit(function (draft) {
          draft.auth = snap;
          draft.demoMode = false;
          if (opts.legalConsentAccepted) {
            draft.legalConsent = {
              accepted: true,
              version: opts.legalConsentVersion || LEGAL_CONSENT_VERSION,
              acceptedAt: opts.legalConsentAcceptedAt || nowIso()
            };
          }
          draft.parentAuth.hasPin = Boolean(snap.family && snap.family.hasPin);
          if (draft.onboardingStep === 1) {
            draft.onboardingStep = 2;
          }
          return draft;
        });
        showToast('Вхід виконано', 'success');
        return { ok: true, result: res };
      } catch (err) {
        var msg = err && err.message ? err.message : 'Невірна пошта або пароль';
        showToast(msg, 'danger');
        return { ok: false, error: msg };
      }
    }

    async function joinFamilyByCode(code) {
      var authApi = getAuthApi();
      if (!authApi) return { ok: false, error: 'StrictAuth не завантажено' };
      try {
        if (!authApi.getCurrentUser()) {
          showToast('Спочатку увійдіть у профіль учня, щоб приєднатися за кодом', 'warn');
          return { ok: false, error: 'Потрібен вхід у профіль' };
        }
        var res = await authApi.joinFamilyByCode(code);
        var snap = buildAuthSnapshot();
        commit(function (draft) {
          draft.auth = snap;
          draft.parentAuth.hasPin = Boolean(snap.family && snap.family.hasPin);
          return draft;
        });
        showToast('Сімейний доступ підключено', 'success');
        return { ok: true, result: res };
      } catch (err) {
        var msg = err && err.message ? err.message : 'Не вдалося приєднатися до сім\'ї';
        showToast(msg, 'danger');
        return { ok: false, error: msg };
      }
    }

    async function signOut() {
      var authApi = getAuthApi();
      if (authApi && typeof authApi.signOut === 'function') {
        await authApi.signOut();
      }
      var snap = buildAuthSnapshot();
      commit(function (draft) {
        draft.auth = snap;
        draft.parentAuth = {
          unlocked: false,
          unlockedAt: null,
          hasPin: false,
          lastError: null
        };
        return draft;
      });
      showToast('Ви вийшли з профілю', 'info');
      return { ok: true };
    }

    async function requestAccountDeletion() {
      var authApi = getAuthApi();
      if (authApi && typeof authApi.requestAccountDeletion === 'function') {
        try {
          await authApi.requestAccountDeletion();
        } catch (_err) {
          /* continue with local wipe */
        }
      }
      safeStorageRemove(STORAGE_KEY_STATE);
      safeStorageRemove(STORAGE_KEY_OFFLINE_QUEUE);
      var prevTheme = state.theme;
      var prevDeviceMode = state.deviceMode;
      commit(
        function () {
          var fresh = createDefaultState();
          fresh.initialized = true;
          fresh.theme = prevTheme === 'dark' ? 'dark' : 'light';
          fresh.deviceMode = prevDeviceMode === 'tablet' ? 'tablet' : 'mobile';
          fresh.onboardingStep = 0;
          fresh.onboardingCompleted = false;
          return fresh;
        },
        { skipPersist: true }
      );
      safeStorageRemove(STORAGE_KEY_STATE);
      safeStorageRemove(STORAGE_KEY_OFFLINE_QUEUE);
      showToast('Акаунт та локальні дані видалено', 'success');
      return { ok: true, deleted: true };
    }

    async function configureFirebase(jsonStr) {
      var authApi = getAuthApi();
      if (!authApi) return { ok: false, error: 'StrictAuth не завантажено' };
      try {
        var res = await authApi.configureFirebase(jsonStr);
        var snap = buildAuthSnapshot();
        commit(function (draft) {
          draft.auth = snap;
          return draft;
        });
        showToast(
          res.connected
            ? 'Хмарну синхронізацію Firebase підключено'
            : 'Конфігурацію збережено (режим Verified Vault)',
          'success'
        );
        return { ok: true, result: res };
      } catch (err) {
        var msg = err && err.message ? err.message : 'Некоректний JSON конфігурації Firebase';
        showToast(msg, 'danger');
        return { ok: false, error: msg };
      }
    }

    function clearFirebaseConfig() {
      var authApi = getAuthApi();
      if (authApi && typeof authApi.clearFirebaseConfig === 'function') {
        authApi.clearFirebaseConfig();
      }
      var snap = buildAuthSnapshot();
      commit(function (draft) {
        draft.auth = snap;
        return draft;
      });
      showToast('Хмарну конфігурацію очищено (локальний Verified Vault)', 'info');
      return { ok: true };
    }

    /* ---------------- Goals, Handoff & Missed Lesson Guard ---------------- */

    function updateGoals(patch) {
      var p = patch || {};
      commit(function (draft) {
        if (p.targetUniId !== undefined) draft.goals.targetUniId = p.targetUniId;
        if (p.targetUniName !== undefined) draft.goals.targetUniName = p.targetUniName;
        if (p.targetScore !== undefined) draft.goals.targetScore = Number(p.targetScore) || 185;
        if (p.dailyScheduleTime !== undefined) {
          draft.goals.dailyScheduleTime = String(p.dailyScheduleTime);
          draft.contract.missedAlertTime = String(p.dailyScheduleTime);
          draft.missedLesson.scheduledTime = String(p.dailyScheduleTime);
        }
        if (p.dailyMinutesTarget !== undefined) {
          var mins = Math.max(15, Number(p.dailyMinutesTarget) || 45);
          draft.goals.dailyMinutesTarget = mins;
          draft.contract.dailyMinutesTarget = mins;
        }
        if (p.gradeBand !== undefined) {
          draft.goals.gradeBand = String(p.gradeBand);
          draft.tutorDraft.gradeBand = String(p.gradeBand);
        }
        if (p.primarySubject !== undefined) {
          draft.goals.primarySubject = String(p.primarySubject);
          draft.tutorDraft.subjectId = String(p.primarySubject);
        }
        return draft;
      });

      var authApi = getAuthApi();
      if (authApi && authApi.getCurrentUser() && authApi.getFamily()) {
        authApi
          .createOrUpdateFamily({
            dailyScheduleTime: state.goals.dailyScheduleTime,
            contractTerms: state.contract
          })
          .catch(function () {});
      }
      return getState().goals;
    }

    async function triggerTestHandoff() {
      var authApi = getAuthApi();
      if (!authApi) {
        return { ok: false, error: 'StrictAuth не завантажено' };
      }
      try {
        var existingDiag = authApi.getLatestDiagnostic();
        if (!existingDiag) {
          await authApi.saveDiagnosticDraft({
            predictedScore: state.telemetry.predictedScore || 162,
            cefrLevel: state.telemetry.cefrLevel || 'B1',
            subject: state.goals.primarySubject === 'ukrainian' ? 'Українська мова' : 'Математика',
            targetUni: state.goals.targetUniName || 'КНУ ім. Шевченка',
            weakTopics: state.telemetry.weakTopics.slice(0, 3),
            trustScore: state.telemetry.trustScore || 98
          });
        }

        var targetPath =
          typeof window !== 'undefined' && window.location && window.location.pathname
            ? window.location.pathname
            : (typeof window !== 'undefined' && window.Capacitor ? '/' : '/app/');
        var tokenRes = await authApi.createHandoffToken({ targetUrl: targetPath });
        var consumed = await authApi.consumeHandoffToken(tokenRes.url);
        var freshAuth = buildAuthSnapshot();

        commit(function (draft) {
          draft.auth = freshAuth;
          draft.parentAuth.hasPin = Boolean(freshAuth.family && freshAuth.family.hasPin);
          applyDiagnosticHydration(draft, consumed.diagnostic, {
            sid: consumed.sid,
            importedAt: consumed.importedAt,
            sourceUrl: sanitizeHandoffSourceUrl(tokenRes.url)
          });
          return draft;
        });

        showToast('Тестовий Handoff (?ht=) імпортовано: бал ' + state.telemetry.predictedScore, 'success');
        return { ok: true, url: tokenRes.url, token: tokenRes.token, consumed: consumed };
      } catch (err) {
        var msg = err && err.message ? err.message : 'Помилка тестового Handoff';
        showToast(msg, 'danger');
        return { ok: false, error: msg };
      }
    }

    async function importHandoffToken(urlOrToken) {
      var authApi = getAuthApi();
      if (!authApi) {
        return { ok: false, error: 'StrictAuth не завантажено' };
      }
      try {
        var consumed = await authApi.consumeHandoffToken(urlOrToken);
        var freshAuth = buildAuthSnapshot();
        commit(function (draft) {
          draft.auth = freshAuth;
          draft.parentAuth.hasPin = Boolean(freshAuth.family && freshAuth.family.hasPin);
          applyDiagnosticHydration(draft, consumed.diagnostic, {
            sid: consumed.sid,
            importedAt: consumed.importedAt,
            sourceUrl: sanitizeHandoffSourceUrl(String(urlOrToken))
          });
          return draft;
        });
        showToast('Handoff-токен успішно застосовано', 'success');
        return { ok: true, consumed: consumed };
      } catch (err) {
        var msg = err && err.message ? err.message : 'Некоректний Handoff-токен';
        commit(function (draft) {
          draft.handoffStatus = Object.assign({}, draft.handoffStatus, { error: msg });
          return draft;
        });
        showToast(msg, 'danger');
        return { ok: false, error: msg };
      }
    }

    function simulateMissedLesson() {
      var alertTime = state.contract.missedAlertTime || state.goals.dailyScheduleTime || '17:00';
      commit(function (draft) {
        draft.missedLesson = {
          simulated: true,
          isOverdue: true,
          resolvedToday: false,
          scheduledTime: alertTime,
          lastAlertAt: nowIso()
        };
        return draft;
      });
      showToast(
        'Пропуск заняття (' + alertTime + '): щоденну ціль ще не виконано. Запустіть спринт або розбір теми.',
        'danger'
      );
      return getState().missedLesson;
    }

    /* ---------------- Tutor & Anti-Cheat Verified Quests ---------------- */

    function resolveMissedLesson() {
      commit(function (draft) {
        draft.missedLesson.isOverdue = false;
        draft.missedLesson.simulated = false;
        draft.missedLesson.resolvedToday = true;
        return draft;
      });
      return getState().missedLesson;
    }

    function saveTutorNote(note) {
      var n = note || {};
      var entry = {
        id: n.id || randomTag('note'),
        subjectId: n.subjectId || n.subject || 'math',
        topic: n.topic || 'Конспект уроку',
        text: String(n.text || ''),
        steps: Array.isArray(n.steps) ? n.steps.slice() : [],
        savedAt: nowIso()
      };
      commit(function (draft) {
        if (!Array.isArray(draft.telemetry.tutorNotes)) {
          draft.telemetry.tutorNotes = [];
        }
        draft.telemetry.tutorNotes.unshift(entry);
        draft.telemetry.tutorNotes = draft.telemetry.tutorNotes.slice(0, 30);
        return draft;
      });
      return entry;
    }

    function openTutorWithTopic(params) {
      var p = params || {};
      commit(function (draft) {
        var locked = Boolean(draft.contract && draft.contract.lockStrictPersona);
        var nextPersona = locked ? 'strict' : (p.personaId || draft.tutorDraft.personaId || 'socratic');
        var nextTopic = p.topicTitle !== undefined
          ? p.topicTitle
          : (p.topic !== undefined ? p.topic : draft.tutorDraft.topicTitle);
        var nextSubj = p.subjectId || p.subject || draft.tutorDraft.subjectId || draft.goals.primarySubject || 'math';
        var nextMode = p.mode === 'language' ? 'language' : (p.mode ? 'school' : (draft.tutorDraft.mode === 'language' ? 'language' : 'school'));
        var nextGrade = p.gradeBand || draft.tutorDraft.gradeBand || draft.goals.gradeBand || 'nmt-200';
        if (nextGrade === 'NMT 200' || nextGrade === 'nmt') nextGrade = 'nmt-200';
        if (nextGrade === '5-7') nextGrade = 'grade-5-7';
        if (nextGrade === '8-9') nextGrade = 'grade-8-9';

        draft.tutorDraft = Object.assign({}, draft.tutorDraft, {
          mode: nextMode,
          subjectId: nextSubj,
          languageId: p.languageId || (nextMode === 'language' ? nextSubj : draft.tutorDraft.languageId) || 'english',
          gradeBand: nextGrade,
          cefrLevel: p.cefrLevel || p.cefr || draft.tutorDraft.cefrLevel || draft.telemetry.cefrLevel || 'B1',
          personaId: nextPersona,
          topicTitle: nextTopic,
          promptText: p.promptText !== undefined ? p.promptText : (p.prompt !== undefined ? p.prompt : ''),
          notes: p.notes !== undefined ? p.notes : '',
          errorContext: p.errorContext || null,
          lectureId: p.lectureId !== undefined ? p.lectureId : (p.activeLectureId !== undefined ? p.activeLectureId : null),
          requestNonce: Date.now(),
          messages: p.resetMessages ? [] : (draft.tutorDraft.messages || []),
          sessionStartedAt: nowIso()
        });
        if (p.fromMissedGuard) {
          draft.missedLesson.isOverdue = false;
          draft.missedLesson.simulated = false;
          draft.missedLesson.resolvedToday = true;
        }
        draft.activeTab = 'tutor';
        if (draft.onboardingStep < 4) {
          draft.onboardingStep = 4;
          draft.onboardingCompleted = true;
        }
        return draft;
      });
      return getState().tutorDraft;
    }

    function updateTutorState(patch) {
      var p = patch || {};
      var forcedStrict = false;
      commit(function (draft) {
        var merged = Object.assign({}, draft.tutorDraft, p);
        if (draft.contract && draft.contract.lockStrictPersona) {
          if (p.personaId && p.personaId !== 'strict') {
            forcedStrict = true;
          }
          merged.personaId = 'strict';
        }
        draft.tutorDraft = merged;
        return draft;
      });
      if (forcedStrict) {
        showToast('Активовано батьківський контракт: персона заблокована у Суворому режимі', 'warn');
      }
      return getState().tutorDraft;
    }

    function completeFocusSprint(params) {
      var p = params || {};
      var subjectId = p.subjectId || state.goals.primarySubject || 'math';
      var durationMinutes = Math.max(1, Number(p.durationMinutes || 15));
      var switches = Math.max(0, Number(p.backgroundSwitches || 0));
      var cleanRun = switches === 0;
      var sessionId = randomTag('foc');
      var awardedXp = 0;

      commit(function (draft) {
        var activeCid = getActiveChildIdFromState(draft);
        var primaryCid = getPrimaryChildIdFromState(draft);
        if (activeCid === primaryCid) {
          draft.telemetry.focusMinutesToday += durationMinutes;
          draft.telemetry.totalFocusMinutes += durationMinutes;
        } else if (Array.isArray(draft.children)) {
          for (var ci = 0; ci < draft.children.length; ci++) {
            if (draft.children[ci] && draft.children[ci].id === activeCid) {
              draft.children[ci].focusMinutesToday = (Number(draft.children[ci].focusMinutesToday) || 0) + durationMinutes;
              draft.children[ci].totalFocusMinutes = (Number(draft.children[ci].totalFocusMinutes) || 0) + durationMinutes;
              break;
            }
          }
        }

        if (cleanRun) {
          draft.telemetry.trustScore = Math.min(100, draft.telemetry.trustScore + 1);
          for (var i = 0; i < draft.quests.length; i++) {
            if (draft.quests[i].id === 'quest_focus_sprint') {
              if (!draft.quests[i].completed) {
                awardedXp = draft.quests[i].xpReward;
                draft.telemetry.xp += awardedXp;
              }
              draft.quests[i].completed = true;
              draft.quests[i].verifiedAt = nowIso();
              draft.quests[i].proofType = 'focus_sprint_clean';
              draft.quests[i].proofMeta = {
                sessionId: sessionId,
                subjectId: subjectId,
                durationMinutes: durationMinutes,
                backgroundSwitches: 0
              };
            }
          }
        } else {
          draft.telemetry.trustScore = Math.max(40, draft.telemetry.trustScore - switches * 4);
        }

        draft.missedLesson.isOverdue = false;
        draft.missedLesson.simulated = false;
        draft.missedLesson.resolvedToday = true;

        draft.telemetry.recentSessions.unshift({
          id: sessionId,
          type: 'focus',
          title: 'Фокус-спринт (' + durationMinutes + ' хв)',
          subjectId: subjectId,
          trustScore: draft.telemetry.trustScore,
          durationSec: durationMinutes * 60,
          clean: cleanRun,
          createdAt: nowIso()
        });
        draft.telemetry.recentSessions = draft.telemetry.recentSessions.slice(0, 20);
        return draft;
      });

      if (cleanRun) {
        showToast(
          awardedXp > 0
            ? 'Фокус-спринт верифіковано без перемикань (+' + awardedXp + ' XP)'
            : 'Фокус-спринт зараховано (' + durationMinutes + ' хв)',
          'success'
        );
      } else {
        showToast(
          'Зафіксовано виходів з фокусу: ' + switches + '. Квест не зараховано.',
          'warn'
        );
      }

      if (!state.isOnline) {
        enqueueOfflineSync('study_event', {
          kind: 'focus',
          sessionId: sessionId,
          subjectId: subjectId,
          durationMinutes: durationMinutes,
          clean: cleanRun,
          awardedXp: awardedXp
        });
      }

      return { ok: true, clean: cleanRun, sessionId: sessionId, awardedXp: awardedXp };
    }

    function completeTutorTopic(params) {
      var p = params || {};
      var subjectId = p.subjectId || p.subject || state.tutorDraft.subjectId || 'math';
      var topicTitle = p.topicTitle || p.topic || state.tutorDraft.topicTitle || 'Сократівський розбір';
      var messagesCount = Math.max(1, Number(p.messagesCount || p.turns || 2));
      var durationSec = Math.max(10, Number(p.durationSec || 120));
      var targetLectureId = p.lectureId || p.activeLectureId || state.tutorDraft.lectureId || null;
      var sessionId = randomTag('tut');
      var awardedXp = 0;
      var completedLecturesCount = 0;

      commit(function (draft) {
        draft.telemetry.totalTutorSessions += 1;

        for (var i = 0; i < draft.quests.length; i++) {
          if (draft.quests[i].id === 'quest_tutor_topic') {
            if (!draft.quests[i].completed) {
              awardedXp = draft.quests[i].xpReward;
              draft.telemetry.xp += awardedXp;
            }
            draft.quests[i].completed = true;
            draft.quests[i].verifiedAt = nowIso();
            draft.quests[i].proofType = 'tutor_dialogue_verified';
            draft.quests[i].proofMeta = {
              verifiedSessionId: sessionId,
              subjectId: subjectId,
              topicTitle: topicTitle,
              messagesCount: messagesCount,
              durationSec: durationSec
            };
          }
        }

        // Automatically mark matching parent-assigned lecture(s) as completed with verifiedSessionId
        var topicLower = String(topicTitle || '').toLowerCase();
        var activeChildId = draft.selectedChildId;
        var matchedOne = false;
        draft.assignedLectures = draft.assignedLectures.map(function (lec) {
          if (lec.status === 'completed') return lec;
          var isDirectMatch = targetLectureId && lec.id === targetLectureId;
          var lecTopicLower = String(lec.topic || lec.title || '').toLowerCase();
          var isTopicMatch =
            !targetLectureId &&
            lec.childId === activeChildId &&
            !matchedOne &&
            lec.subjectId === subjectId &&
            (lecTopicLower === topicLower ||
              topicLower.indexOf(lecTopicLower) !== -1 ||
              lecTopicLower.indexOf(topicLower) !== -1 ||
              !lec.topic);

          if (isDirectMatch || isTopicMatch) {
            matchedOne = true;
            completedLecturesCount += 1;
            return Object.assign({}, lec, {
              status: 'completed',
              completedAt: nowIso(),
              verifiedSessionId: sessionId
            });
          }
          return lec;
        });

        // Improve mastery node if matched
        var nodeUpdated = false;
        draft.telemetry.masteryNodes = draft.telemetry.masteryNodes.map(function (node) {
          if (!nodeUpdated && node.subjectId === subjectId) {
            var nextVal = Math.min(100, node.mastery + 6);
            nodeUpdated = true;
            return Object.assign({}, node, {
              mastery: nextVal,
              status: nextVal >= 75 ? 'solid' : nextVal >= 60 ? 'review' : 'weak'
            });
          }
          return node;
        });

        draft.missedLesson.isOverdue = false;
        draft.missedLesson.simulated = false;
        draft.missedLesson.resolvedToday = true;

        draft.telemetry.recentSessions.unshift({
          id: sessionId,
          type: 'tutor',
          title: topicTitle,
          subjectId: subjectId,
          messagesCount: messagesCount,
          durationSec: durationSec,
          createdAt: nowIso()
        });
        draft.telemetry.recentSessions = draft.telemetry.recentSessions.slice(0, 20);
        return draft;
      });

      var msg =
        awardedXp > 0
          ? 'Тему розібрано та верифіковано (+' + awardedXp + ' XP)'
          : 'Розбір теми збережено у журнал';
      if (completedLecturesCount > 0) {
        msg += ' · Домашнє завдання від батьків виконано';
      }
      showToast(msg, 'success');

      if (!state.isOnline) {
        enqueueOfflineSync('study_event', {
          kind: 'tutor',
          sessionId: sessionId,
          subjectId: subjectId,
          awardedXp: awardedXp
        });
      }

      return {
        ok: true,
        verifiedSessionId: sessionId,
        awardedXp: awardedXp,
        completedLecturesCount: completedLecturesCount
      };
    }

    function completeExamRun(params) {
      var p = params || {};
      var examMode = p.examMode || p.mode || 'cat';
      var subjectId = p.subjectId || p.subject || state.goals.primarySubject || 'math';
      var totalCount = Math.max(1, Number(p.totalCount || 5));
      var correctCount = Math.max(0, Math.min(totalCount, Number(p.correctCount || 0)));
      var scoreRaw = p.score100To200 !== undefined ? p.score100To200 : p.score;
      var score =
        scoreRaw !== undefined
          ? Math.max(100, Math.min(200, Math.round(Number(scoreRaw))))
          : Math.round(100 + (correctCount / totalCount) * 100);
      var antiCheat = p.antiCheatSummary || {};
      var blurCount = Number(
        p.tabBlurCount !== undefined
          ? p.tabBlurCount
          : (antiCheat.tabBlurCount !== undefined ? antiCheat.tabBlurCount : (antiCheat.blurCount || antiCheat.violations || 0))
      );
      var flagged = Boolean(antiCheat.flagged || antiCheat.automationFlag || antiCheat.extensionDetected) || blurCount >= 2;
      var microVerified = p.microVerified !== undefined ? p.microVerified !== false : p.microCheckPassed !== false;
      var cleanExam = !flagged && blurCount === 0 && microVerified;
      var sessionId = randomTag('exm');
      var awardedXp = 0;

      commit(function (draft) {
        draft.telemetry.totalExamsCompleted += 1;
        if (draft.demoMode && (!draft.auth || !draft.auth.user)) {
          draft.demoNmtAvailable = false;
        }

        var blended = Math.round(draft.telemetry.predictedScore * 0.4 + score * 0.6);
        draft.telemetry.predictedScore = Math.max(100, Math.min(200, blended));

        var incomingTrust = p.trustScore !== undefined ? p.trustScore : antiCheat.trustScore;
        if (typeof incomingTrust === 'number') {
          draft.telemetry.trustScore = Math.max(0, Math.min(100, Math.round(incomingTrust)));
        } else if (flagged) {
          draft.telemetry.trustScore = Math.max(30, draft.telemetry.trustScore - 15);
        } else if (blurCount > 0) {
          draft.telemetry.trustScore = Math.max(40, draft.telemetry.trustScore - blurCount * 5);
        } else {
          draft.telemetry.trustScore = Math.min(100, draft.telemetry.trustScore + 1);
        }

        if (!draft.antiCheat) {
          draft.antiCheat = { blurCount: 0, microChecksPassed: 4, microChecksTotal: 4 };
        }
        draft.antiCheat.blurCount += blurCount;
        if (p.microCheckStatus && p.microCheckStatus !== 'pending') {
          draft.antiCheat.microChecksTotal += 1;
          if (p.microCheckStatus === 'passed') {
            draft.antiCheat.microChecksPassed += 1;
          }
        }

        if (Array.isArray(p.weakTopics) && p.weakTopics.length > 0) {
          draft.telemetry.weakTopics = p.weakTopics.slice(0, 5);
        }

        if (cleanExam) {
          for (var i = 0; i < draft.quests.length; i++) {
            if (draft.quests[i].id === 'quest_exam_run') {
              if (!draft.quests[i].completed) {
                awardedXp = draft.quests[i].xpReward;
                draft.telemetry.xp += awardedXp;
              }
              draft.quests[i].completed = true;
              draft.quests[i].verifiedAt = nowIso();
              draft.quests[i].proofType = 'exam_anticheat_verified';
              draft.quests[i].proofMeta = {
                sessionId: sessionId,
                examMode: examMode,
                subjectId: subjectId,
                score100To200: score,
                correctCount: correctCount,
                totalCount: totalCount,
                microVerified: microVerified
              };
            }
          }
        }

        draft.missedLesson.isOverdue = false;
        draft.missedLesson.simulated = false;
        draft.missedLesson.resolvedToday = true;

        draft.telemetry.recentSessions.unshift({
          id: sessionId,
          type: 'exam',
          title: 'Іспит (' + examMode.toUpperCase() + '): ' + score + ' / 200',
          subjectId: subjectId,
          score100To200: score,
          correctCount: correctCount,
          totalCount: totalCount,
          trustScore: draft.telemetry.trustScore,
          clean: cleanExam,
          errors: Array.isArray(p.errors) ? clone(p.errors) : [],
          createdAt: nowIso()
        });
        draft.telemetry.recentSessions = draft.telemetry.recentSessions.slice(0, 20);
        return draft;
      });

      if (!p._skipExamTelemetry) {
        emitTelemetry('nmt_exam_finished', {
          examMode: examMode,
          subjectId: subjectId,
          score: score,
          correctCount: correctCount,
          totalCount: totalCount,
          clean: cleanExam,
          trustScore: state.telemetry.trustScore,
          tabBlurCount: blurCount
        });
      }

      if (cleanExam) {
        showToast(
          'Іспит складено (' + score + ' б.). Індекс чесності: ' + state.telemetry.trustScore + '%',
          'success'
        );
      } else {
        showToast(
          'Іспит завершено (' + score + ' б.), але виявлено порушення античиту. Квест не зараховано.',
          'warn'
        );
      }

      if (!state.isOnline) {
        enqueueOfflineSync('study_event', {
          kind: 'exam',
          sessionId: sessionId,
          examMode: examMode,
          subjectId: subjectId,
          score100To200: score,
          clean: cleanExam,
          awardedXp: awardedXp
        });
      }

      return {
        ok: true,
        clean: cleanExam,
        sessionId: sessionId,
        score100To200: score,
        awardedXp: awardedXp
      };
    }

    function completeBlitzSprint(params) {
      var p = params || {};
      var totalAnswered = Math.max(0, Math.round(Number(p.totalAnswered) || 0));
      var correctCount = Math.max(0, Math.round(Number(p.correctCount) || 0));
      if (totalAnswered > 0 && correctCount > totalAnswered) {
        correctCount = totalAnswered;
      }
      var maxCombo = Math.max(0, Math.round(Number(p.maxCombo) || 0));
      var score = Math.max(0, Math.round(Number(p.score) || 0));
      var rawXp = p.xpEarned !== undefined
        ? Number(p.xpEarned)
        : (correctCount * 10 + Math.min(30, maxCombo * 3));
      var awardedXp = Math.max(0, Math.min(MAX_BLITZ_XP_PER_RUN, Math.round(isFinite(rawXp) ? rawXp : 0)));
      var sessionId = randomTag('blz');

      commit(function (draft) {
        draft.telemetry.xp = (Number(draft.telemetry.xp) || 0) + awardedXp;
        var prev = normalizeBlitzStats(draft.blitzStats);
        draft.blitzStats = {
          bestScore: Math.max(prev.bestScore, score),
          bestCombo: Math.max(prev.bestCombo, maxCombo),
          totalRuns: prev.totalRuns + 1,
          lastXp: awardedXp
        };
        draft.telemetry.recentSessions.unshift({
          id: sessionId,
          type: 'blitz',
          title: '60-секундний Бліц-спринт: ' + score + ' очок (' + correctCount + '/' + totalAnswered + ')',
          subjectId: 'mixed',
          score: score,
          correctCount: correctCount,
          totalAnswered: totalAnswered,
          maxCombo: maxCombo,
          xpEarned: awardedXp,
          createdAt: nowIso()
        });
        draft.telemetry.recentSessions = draft.telemetry.recentSessions.slice(0, 20);
        return draft;
      });

      if (!state.isOnline) {
        enqueueOfflineSync('blitz_sprint_completed', {
          sessionId: sessionId,
          correctCount: correctCount,
          totalAnswered: totalAnswered,
          maxCombo: maxCombo,
          score: score,
          xpEarned: awardedXp
        });
      }

      emitTelemetry('blitz_sprint_completed', {
        sessionId: sessionId,
        correctCount: correctCount,
        totalAnswered: totalAnswered,
        maxCombo: maxCombo,
        score: score,
        xpEarned: awardedXp
      });

      showToast('Бліц завершено: +' + awardedXp + ' XP', 'success');

      return {
        ok: true,
        sessionId: sessionId,
        xpEarned: awardedXp,
        blitzStats: clone(state.blitzStats)
      };
    }

    /* ---------------- Error Notebook & Personal Prep Plan ---------------- */

    function recordErrorNotebookItem(item) {
      var rawObj = item && typeof item === 'object' ? item : {};
      var activeCid = String(rawObj.childId || getActiveChildIdFromState(state) || 'child_1').trim();
      var primaryCid = getPrimaryChildIdFromState(state);
      var rawQuestionId = String(rawObj.questionId || rawObj.id || randomTag('q')).trim().slice(0, 80) || randomTag('q');
      var baseQuestionId = rawQuestionId.replace(/_v\d+$/, '') || rawQuestionId;
      var scopedId = activeCid === primaryCid
        ? ('err_' + baseQuestionId)
        : ('err_' + activeCid + '_' + baseQuestionId);
      var normalized = normalizeErrorNotebookItem(Object.assign({}, rawObj, {
        id: rawObj.id || scopedId,
        questionId: baseQuestionId,
        childId: activeCid
      }));
      var savedItem = null;
      var ts = nowIso();

      commit(function (draft) {
        if (!Array.isArray(draft.errorNotebook)) {
          draft.errorNotebook = [];
        }
        var draftPrimaryCid = getPrimaryChildIdFromState(draft);
        var existingIdx = -1;
        for (var i = 0; i < draft.errorNotebook.length; i++) {
          var cur = draft.errorNotebook[i];
          if (
            cur &&
            (cur.id === normalized.id ||
              (cur.questionId &&
                cur.questionId.replace(/_v\d+$/, '') === normalized.questionId &&
                isErrorItemForChild(cur, activeCid, draftPrimaryCid)))
          ) {
            existingIdx = i;
            break;
          }
        }
        if (existingIdx !== -1) {
          var prev = draft.errorNotebook[existingIdx];
          savedItem = Object.assign({}, prev, {
            questionId: normalized.questionId,
            childId: activeCid,
            subjectId: normalized.subjectId,
            topicTitle: normalized.topicTitle,
            promptText: normalized.promptText,
            options: normalized.options,
            correctIndex: normalized.correctIndex,
            userWrongIndex: normalized.userWrongIndex,
            explanation: normalized.explanation,
            consecutiveCorrect: 0,
            mastered: false,
            lastReviewedAt: ts,
            updatedAt: ts
          });
          draft.errorNotebook.splice(existingIdx, 1);
          draft.errorNotebook.unshift(savedItem);
        } else {
          savedItem = Object.assign({}, normalized, {
            childId: activeCid,
            consecutiveCorrect: 0,
            mastered: false,
            lastReviewedAt: null,
            createdAt: normalized.createdAt || ts,
            updatedAt: ts
          });
          draft.errorNotebook.unshift(savedItem);
        }
        draft.errorNotebook = draft.errorNotebook.slice(0, 100);
        return draft;
      });

      if (!state.isOnline && savedItem) {
        enqueueOfflineSync('errorNotebook', savedItem);
      }
      var authApi = getAuthApi();
      if (authApi && typeof authApi.syncErrorNotebookItem === 'function' && savedItem) {
        authApi.syncErrorNotebookItem(savedItem).catch(function () {});
      }

      return savedItem;
    }

    function recordErrorDrillAttempt(errorId, isCorrect) {
      var targetId = String(errorId || '').trim();
      var updatedItem = null;
      var justMastered = false;
      var ts = nowIso();

      commit(function (draft) {
        if (!Array.isArray(draft.errorNotebook)) {
          draft.errorNotebook = [];
        }
        for (var i = 0; i < draft.errorNotebook.length; i++) {
          var item = draft.errorNotebook[i];
          if (item && (item.id === targetId || item.questionId === targetId)) {
            var prevStreak = Math.max(0, Number(item.consecutiveCorrect) || 0);
            var nextStreak = isCorrect ? Math.min(10, prevStreak + 1) : 0;
            var nextMastered = nextStreak >= 2;
            justMastered = nextMastered && !item.mastered;
            if (justMastered) {
              draft.telemetry.xp = (Number(draft.telemetry.xp) || 0) + 15;
            }
            updatedItem = Object.assign({}, item, {
              consecutiveCorrect: nextStreak,
              mastered: nextMastered,
              lastReviewedAt: ts,
              updatedAt: ts
            });
            draft.errorNotebook[i] = updatedItem;
            break;
          }
        }
        return draft;
      });

      if (!updatedItem) {
        return { ok: false, error: 'not_found' };
      }

      emitTelemetry('error_notebook_drill', {
        errorId: updatedItem.id,
        questionId: updatedItem.questionId,
        subjectId: updatedItem.subjectId,
        isCorrect: Boolean(isCorrect),
        consecutiveCorrect: updatedItem.consecutiveCorrect,
        mastered: updatedItem.mastered
      });

      if (!state.isOnline && updatedItem) {
        enqueueOfflineSync('errorNotebook', updatedItem);
      }
      var authApi = getAuthApi();
      if (authApi && typeof authApi.syncErrorNotebookItem === 'function') {
        authApi.syncErrorNotebookItem(updatedItem).catch(function () {});
      }

      if (justMastered) {
        showToast('Закрито! Помилку з теми «' + updatedItem.topicTitle + '» закріплено (2/2, +15 XP).', 'success');
      } else if (isCorrect) {
        showToast('Серія 1/2 — дайте ще 1 правильну відповідь, щоб закрити помилку.', 'info');
      } else {
        showToast('Серію скинуто (0/2). Повернемося до цього завдання ще раз.', 'warn');
      }

      return {
        ok: true,
        item: updatedItem,
        mastered: updatedItem.mastered,
        consecutiveCorrect: updatedItem.consecutiveCorrect
      };
    }

    function updatePrepPlan(patch) {
      var p = patch || {};
      var ts = nowIso();
      commit(function (draft) {
        var activeCid = getActiveChildIdFromState(draft);
        var currentPlan = (draft.prepPlanByChild && draft.prepPlanByChild[activeCid]) || draft.prepPlan || DEFAULT_PREP_PLAN;
        var merged = normalizePrepPlan(
          Object.assign({}, currentPlan, p, { updatedAt: ts }),
          currentPlan
        );
        draft.prepPlan = merged;
        if (!draft.prepPlanByChild || typeof draft.prepPlanByChild !== 'object') {
          draft.prepPlanByChild = {};
        }
        draft.prepPlanByChild[activeCid] = merged;
        return draft;
      });

      var nextPlan = getState().prepPlan;
      emitTelemetry('prep_plan_updated', {
        targetScore: nextPlan.targetScore,
        examDate: nextPlan.examDate,
        subjectsCount: nextPlan.subjects.length,
        dailyMinutes: nextPlan.dailyMinutes
      });

      var planPayload = {
        targetScore: nextPlan.targetScore,
        examDate: nextPlan.examDate,
        subjects: nextPlan.subjects,
        dailyMinutes: nextPlan.dailyMinutes,
        completedChecklistDate: nextPlan.completedChecklistDate,
        completedChecklistIds: nextPlan.completedChecklistIds,
        updatedAt: nextPlan.updatedAt
      };
      if (!state.isOnline) {
        enqueueOfflineSync('prepPlan', planPayload);
      }
      var authApi = getAuthApi();
      if (authApi && typeof authApi.savePrepPlan === 'function') {
        authApi.savePrepPlan(planPayload).catch(function () {});
      }

      return nextPlan;
    }

    function togglePrepChecklistItem(itemId) {
      var cleanId = String(itemId || '').trim();
      if (!cleanId) return getState().prepPlan;
      var ts = nowIso();
      var added = false;

      commit(function (draft) {
        var activeCid = getActiveChildIdFromState(draft);
        var currentPlan = (draft.prepPlanByChild && draft.prepPlanByChild[activeCid]) || draft.prepPlan || DEFAULT_PREP_PLAN;
        var cur = normalizePrepPlan(currentPlan, DEFAULT_PREP_PLAN);
        var list = cur.completedChecklistIds.slice();
        var idx = list.indexOf(cleanId);
        if (idx === -1) {
          list.push(cleanId);
          added = true;
        } else {
          list.splice(idx, 1);
        }
        cur.completedChecklistDate = getTodayDateKey();
        cur.completedChecklistIds = list;
        cur.updatedAt = ts;
        draft.prepPlan = cur;
        if (!draft.prepPlanByChild || typeof draft.prepPlanByChild !== 'object') {
          draft.prepPlanByChild = {};
        }
        draft.prepPlanByChild[activeCid] = cur;
        return draft;
      });

      var nextPlan = getState().prepPlan;
      emitTelemetry('prep_plan_updated', {
        action: added ? 'check_item' : 'uncheck_item',
        itemId: cleanId,
        completedCount: nextPlan.completedChecklistIds.length
      });

      var toggledPayload = {
        targetScore: nextPlan.targetScore,
        examDate: nextPlan.examDate,
        subjects: nextPlan.subjects,
        dailyMinutes: nextPlan.dailyMinutes,
        completedChecklistDate: nextPlan.completedChecklistDate,
        completedChecklistIds: nextPlan.completedChecklistIds,
        updatedAt: nextPlan.updatedAt
      };
      if (!state.isOnline) {
        enqueueOfflineSync('prepPlan', toggledPayload);
      }
      var authApi = getAuthApi();
      if (authApi && typeof authApi.savePrepPlan === 'function') {
        authApi.savePrepPlan(toggledPayload).catch(function () {});
      }

      return nextPlan;
    }

    /* ---------------- Multi-Child & Parent Governance ---------------- */

    function selectChild(childId) {
      var found = false;
      commit(function (draft) {
        var prevCid = getActiveChildIdFromState(draft);
        if (!draft.prepPlanByChild || typeof draft.prepPlanByChild !== 'object') {
          draft.prepPlanByChild = {};
        }
        if (prevCid && draft.prepPlan) {
          draft.prepPlanByChild[prevCid] = normalizePrepPlan(draft.prepPlan, DEFAULT_PREP_PLAN);
        }
        for (var i = 0; i < draft.children.length; i++) {
          if (draft.children[i].id === childId) {
            draft.selectedChildId = childId;
            draft.activeChildId = childId;
            found = true;
            break;
          }
        }
        if (found) {
          draft.prepPlan = draft.prepPlanByChild[childId]
            ? normalizePrepPlan(draft.prepPlanByChild[childId], DEFAULT_PREP_PLAN)
            : normalizePrepPlan(DEFAULT_PREP_PLAN);
          draft.prepPlanByChild[childId] = draft.prepPlan;
        }
        return draft;
      });
      return found;
    }

    function addChildByCode(name, code, gradeLabel) {
      var cleanName = String(name || '').trim();
      if (!cleanName) {
        showToast('Введіть ім\'я учня', 'warn');
        return { ok: false, error: 'Не вказано ім\'я учня' };
      }
      var rawCode = String(code || '').trim().toUpperCase().replace(/\s+/g, '');
      if (!rawCode) {
        rawCode = 'SA-' + Math.random().toString(36).substring(2, 8).toUpperCase();
      } else if (rawCode.indexOf('SA-') !== 0 && rawCode.length === 6) {
        rawCode = 'SA-' + rawCode;
      }

      var newChild = {
        id: randomTag('child'),
        name: cleanName,
        gradeLabel: String(gradeLabel || '9 клас').trim() || '9 клас',
        gradeBand: String(gradeLabel || '').indexOf('11') !== -1 ? 'NMT 200' : '8-9',
        inviteCode: rawCode,
        predictedScore: 148,
        cefrLevel: 'B1',
        trustScore: 96,
        streakDays: 1,
        focusMinutesToday: 0,
        totalFocusMinutes: 0,
        weakTopics: ['Початкова діагностика по ключових темах'],
        lastActivityAt: nowIso()
      };

      commit(function (draft) {
        var prevCid = getActiveChildIdFromState(draft);
        if (!draft.prepPlanByChild || typeof draft.prepPlanByChild !== 'object') {
          draft.prepPlanByChild = {};
        }
        if (prevCid && draft.prepPlan) {
          draft.prepPlanByChild[prevCid] = normalizePrepPlan(draft.prepPlan, DEFAULT_PREP_PLAN);
        }
        draft.children.push(newChild);
        draft.selectedChildId = newChild.id;
        draft.activeChildId = newChild.id;
        var freshPlan = normalizePrepPlan(DEFAULT_PREP_PLAN);
        draft.prepPlan = freshPlan;
        draft.prepPlanByChild[newChild.id] = freshPlan;
        return draft;
      });
      showToast('Додано учня: ' + cleanName + ' (' + rawCode + ')', 'success');
      return { ok: true, child: newChild };
    }

    function assignLecture(payload) {
      var p = payload || {};
      var title = String(p.title || p.topic || '').trim();
      if (!title) {
        showToast('Вкажіть назву або тему заняття', 'warn');
        return { ok: false, error: 'Порожня назва завдання' };
      }
      var lecture = {
        id: randomTag('lec'),
        childId: p.childId || state.selectedChildId || 'child_oleksandr',
        title: title,
        subjectId: p.subjectId || 'math',
        topic: String(p.topic || title),
        notes: String(p.notes || '').trim(),
        status: 'pending',
        assignedAt: nowIso(),
        completedAt: null,
        verifiedSessionId: null
      };

      commit(function (draft) {
        draft.assignedLectures.unshift(lecture);
        return draft;
      });
      showToast('Завдання призначено учню', 'success');
      return { ok: true, lecture: lecture };
    }

    function deleteLecture(lectureId) {
      commit(function (draft) {
        draft.assignedLectures = draft.assignedLectures.filter(function (lec) {
          return lec.id !== lectureId;
        });
        return draft;
      });
      showToast('Завдання видалено', 'info');
      return { ok: true };
    }

    function updateContract(patch) {
      var p = patch || {};
      var lockedTriggered = false;
      commit(function (draft) {
        var nextContract = Object.assign({}, draft.contract, p);
        if (p.dailyMinutesTarget !== undefined) {
          nextContract.dailyMinutesTarget = Math.max(15, Number(p.dailyMinutesTarget) || 45);
          draft.goals.dailyMinutesTarget = nextContract.dailyMinutesTarget;
        }
        if (p.missedAlertTime !== undefined) {
          nextContract.missedAlertTime = String(p.missedAlertTime || '17:00');
          draft.goals.dailyScheduleTime = nextContract.missedAlertTime;
          draft.missedLesson.scheduledTime = nextContract.missedAlertTime;
        }
        if (nextContract.lockStrictPersona) {
          lockedTriggered = !draft.contract.lockStrictPersona;
          draft.tutorDraft.personaId = 'strict';
        }
        draft.contract = nextContract;
        return draft;
      });

      var authApi = getAuthApi();
      if (authApi && authApi.getCurrentUser() && authApi.getFamily()) {
        authApi
          .createOrUpdateFamily({
            dailyScheduleTime: state.contract.missedAlertTime,
            contractTerms: state.contract
          })
          .catch(function () {});
      }

      if (lockedTriggered) {
        showToast('Сувору персону Репетитора зафіксовано умовами контракту', 'info');
      } else {
        showToast('Умови батьківського контракту оновлено', 'success');
      }
      return getState().contract;
    }

    async function createOrVerifyParentPin(params) {
      var p = params || {};
      var mode = p.mode || 'verify';
      var pinStr = String(p.pin === undefined || p.pin === null ? '' : p.pin).trim();
      var oldPinStr = String(p.oldPin === undefined || p.oldPin === null ? '' : p.oldPin).trim();
      var authApi = getAuthApi();

      if (!authApi) {
        return { ok: false, error: 'StrictAuth не завантажено' };
      }

      if (!/^\d{4,8}$/.test(pinStr)) {
        var fmtErr = 'PIN має містити від 4 до 8 цифр';
        commit(function (draft) {
          draft.parentAuth.lastError = fmtErr;
          return draft;
        });
        return { ok: false, error: fmtErr };
      }

      try {
        if (mode === 'create') {
          if (!authApi.getCurrentUser()) {
            await authApi.signInWithProvider('google', {
              role: 'parent',
              instant: true,
              forceVault: true,
              displayName: 'Батьківський кабінет',
              email: 'parent.vault@strictai.local'
            });
          }
          await authApi.createOrUpdateFamily({
            newPin: pinStr,
            dailyScheduleTime: state.contract.missedAlertTime,
            contractTerms: state.contract
          });
          var createdSnap = buildAuthSnapshot();
          commit(function (draft) {
            draft.auth = createdSnap;
            draft.parentAuth = {
              unlocked: true,
              unlockedAt: nowIso(),
              hasPin: true,
              lastError: null
            };
            return draft;
          });
          showToast('Батьківський PIN збережено (Salted SHA-256)', 'success');
          return { ok: true, mode: 'create' };
        }

        if (mode === 'verify') {
          var valid = await authApi.verifyParentPin(pinStr);
          if (!valid) {
            commit(function (draft) {
              draft.parentAuth = Object.assign({}, draft.parentAuth, {
                unlocked: false,
                lastError: 'Невірний PIN-код'
              });
              return draft;
            });
            return { ok: false, error: 'Невірний PIN-код' };
          }
          commit(function (draft) {
            draft.parentAuth = {
              unlocked: true,
              unlockedAt: nowIso(),
              hasPin: true,
              lastError: null
            };
            return draft;
          });
          showToast('Батьківський кабінет розблоковано', 'success');
          return { ok: true, mode: 'verify' };
        }

        if (mode === 'change') {
          var oldOk = await authApi.verifyParentPin(oldPinStr);
          if (!oldOk) {
            commit(function (draft) {
              draft.parentAuth = Object.assign({}, draft.parentAuth, {
                lastError: 'Невірний поточний PIN-код'
              });
              return draft;
            });
            return { ok: false, error: 'Невірний поточний PIN-код' };
          }
          await authApi.createOrUpdateFamily({ newPin: pinStr });
          var changedSnap = buildAuthSnapshot();
          commit(function (draft) {
            draft.auth = changedSnap;
            draft.parentAuth = {
              unlocked: true,
              unlockedAt: nowIso(),
              hasPin: true,
              lastError: null
            };
            return draft;
          });
          showToast('PIN-код батьків оновлено', 'success');
          return { ok: true, mode: 'change' };
        }

        return { ok: false, error: 'Невідомий режим PIN' };
      } catch (err) {
        var msg = err && err.message ? err.message : 'Помилка обробки PIN-коду';
        commit(function (draft) {
          draft.parentAuth = Object.assign({}, draft.parentAuth, { lastError: msg });
          return draft;
        });
        showToast(msg, 'danger');
        return { ok: false, error: msg };
      }
    }

    function lockParentPanel() {
      commit(function (draft) {
        draft.parentAuth = Object.assign({}, draft.parentAuth, {
          unlocked: false,
          unlockedAt: null,
          lastError: null
        });
        return draft;
      });
      showToast('Батьківський кабінет заблоковано', 'info');
      return true;
    }

    /* ---------------- StrictPass Wallet & Sponsor Invoice ---------------- */

    function selectPlanSku(patch) {
      var p = patch || {};
      var seats = p.seats || state.planSelection.seats || 'individual';
      var cycle = p.cycle || state.planSelection.cycle || 'monthly';
      var tier = p.tier || state.planSelection.tier || 'pro';
      var resolved = resolveSkuDetails(seats, cycle, tier);

      commit(function (draft) {
        draft.planSelection = {
          seats: resolved.seats,
          cycle: resolved.cycle,
          tier: resolved.tier,
          skuId: resolved.skuId,
          priceUah: resolved.priceUah
        };
        return draft;
      });
      return getState().planSelection;
    }

    async function createMonobankInvoice(params) {
      var p = params || {};
      var sel = state.planSelection || {};
      var resolved = resolveSkuDetails(
        p.seatType || p.seats || sel.seats || 'individual',
        p.billingCycle || p.cycle || sel.cycle || 'monthly',
        p.tier || sel.tier || 'pro'
      );
      var authApi = getAuthApi();
      var userObj = state.auth && state.auth.user ? state.auth.user : null;
      var uid = p.uid || (userObj && userObj.uid) || null;
      var invoiceUrl = resolveGatewayEndpoint('/api/payments/create-invoice');

      var headers = { 'Content-Type': 'application/json' };
      if (authApi && typeof authApi.getIdToken === 'function') {
        try {
          var idToken = await authApi.getIdToken();
          if (idToken) {
            headers.Authorization = 'Bearer ' + idToken;
          }
        } catch (_tokErr) {
          /* continue without bearer header */
        }
      }

      var payload = {
        tier: resolved.tier,
        seatType: resolved.seats,
        billingCycle: resolved.cycle,
        uid: uid,
        legalConsentVersion: LEGAL_CONSENT_VERSION
      };

      if (typeof fetch !== 'function') {
        return {
          ok: false,
          status: 0,
          error: 'fetch_unavailable',
          message: 'Немає зʼєднання з платіжним сервером.'
        };
      }

      var res;
      var data = null;
      try {
        res = await fetch(invoiceUrl, {
          method: 'POST',
          headers: headers,
          body: JSON.stringify(payload)
        });
        try {
          data = await res.json();
        } catch (_parseErr) {
          data = null;
        }
      } catch (_fetchErr) {
        var netMsg = 'Не вдалося звʼязатися із сервером оплати. Перевірте інтернет-зʼєднання.';
        commit(function (draft) {
          draft.paymentStatus = {
            mode: 'error',
            status: 'error',
            paid: false,
            error: 'network_error',
            message: netMsg,
            tier: resolved.tier,
            seatType: resolved.seats,
            cycle: resolved.cycle,
            amountUah: resolved.priceUah,
            serverReachable: false,
            confirmedAt: nowIso(),
            fromRedirect: false
          };
          return draft;
        });
        return {
          ok: false,
          status: 0,
          error: 'network_error',
          message: netMsg
        };
      }

      if (!res.ok || !data || data.ok === false) {
        var errCode = (data && data.error) || 'invoice_error';
        var errMsg = (data && data.message) || (
          errCode === 'auth_required' || errCode === 'invalid_auth_token'
            ? 'Увійдіть у профіль StrictAI, щоб оформити рахунок Monobank.'
            : 'Помилка створення рахунку (' + (res.status || 500) + '). Спробуйте ще раз.'
        );
        commit(function (draft) {
          draft.paymentStatus = {
            mode: 'error',
            status: 'error',
            paid: false,
            error: errCode,
            message: errMsg,
            tier: resolved.tier,
            seatType: resolved.seats,
            cycle: resolved.cycle,
            amountUah: resolved.priceUah,
            serverReachable: true,
            confirmedAt: nowIso(),
            fromRedirect: false
          };
          return draft;
        });
        return {
          ok: false,
          status: res.status || 0,
          error: errCode,
          message: errMsg
        };
      }

      var pageUrl = data.pageUrl || data.url || null;
      var invoiceId = data.invoiceId || data.id || null;
      var orderId = data.orderId || null;
      var resultMode = data.mode === 'sandbox' ? 'sandbox' : 'live';
      var isSandboxActivated = resultMode === 'sandbox';

      var statusRecord = {
        mode: resultMode,
        status: isSandboxActivated ? 'sandbox' : 'pending_payment',
        paid: isSandboxActivated,
        orderId: orderId,
        invoiceId: invoiceId,
        pageUrl: pageUrl,
        tier: resolved.tier,
        seatType: resolved.seats,
        cycle: resolved.cycle,
        amountUah: resolved.priceUah,
        serverReachable: true,
        confirmedAt: nowIso(),
        fromRedirect: false
      };

      commit(function (draft) {
        draft.paymentStatus = statusRecord;
        return draft;
      });

      emitTelemetry('monobank_invoice_created', {
        mode: resultMode,
        skuId: resolved.skuId,
        tier: resolved.tier,
        seatType: resolved.seats,
        cycle: resolved.cycle,
        amountUah: resolved.priceUah,
        serverReachable: true
      });

      return {
        ok: true,
        mode: resultMode,
        activated: isSandboxActivated,
        orderId: orderId,
        invoiceId: invoiceId,
        pageUrl: pageUrl,
        serverReachable: true,
        sku: resolved
      };
    }

    async function checkOrderStatus(orderId) {
      var cleanOrderId = typeof orderId === 'string' ? orderId.trim() : '';
      if (!cleanOrderId || typeof fetch !== 'function') {
        return { ok: false, error: 'missing_order_id' };
      }

      var authApi = getAuthApi();
      var statusUrl = resolveGatewayEndpoint(
        '/api/payments/order-status?orderId=' + encodeURIComponent(cleanOrderId)
      );
      var headers = {};
      if (authApi && typeof authApi.getIdToken === 'function') {
        try {
          var idToken = await authApi.getIdToken();
          if (idToken) {
            headers.Authorization = 'Bearer ' + idToken;
          }
        } catch (_tokErr) {
          /* continue without bearer header */
        }
      }

      try {
        var res = await fetch(statusUrl, {
          method: 'GET',
          headers: headers
        });
        var data = null;
        try {
          data = await res.json();
        } catch (_parseErr) {
          data = null;
        }
        if (!res.ok || !data || !data.ok) {
          return {
            ok: false,
            status: res.status || 0,
            error: (data && data.error) || 'order_status_error'
          };
        }

        var isPaid = data.paid === true || data.status === 'paid';
        var mode = data.mode === 'sandbox' ? 'sandbox' : 'live';
        var resolved = resolveSkuDetails(
          data.seatType || 'individual',
          data.billingCycle || 'monthly',
          data.tier || 'pro'
        );

        commit(function (draft) {
          draft.planSelection = {
            seats: resolved.seats,
            cycle: resolved.cycle,
            tier: resolved.tier,
            skuId: resolved.skuId,
            priceUah: resolved.priceUah
          };
          draft.paymentStatus = {
            mode: mode,
            status: isPaid ? 'paid' : (mode === 'sandbox' ? 'sandbox' : (data.status || 'pending')),
            paid: isPaid,
            orderId: data.orderId || cleanOrderId,
            invoiceId: data.invoiceId || null,
            tier: resolved.tier,
            seatType: resolved.seats,
            cycle: resolved.cycle,
            amountUah: data.amountUah || resolved.priceUah,
            serverReachable: true,
            confirmedAt: nowIso(),
            fromRedirect: true
          };
          return draft;
        });

        if (isPaid && authApi && typeof authApi.activateStrictPass === 'function') {
          var existingPass = state.auth && state.auth.activePass;
          var alreadyMatches = Boolean(
            existingPass &&
            existingPass.status === 'active' &&
            existingPass.orderId === (data.orderId || cleanOrderId)
          );
          if (!alreadyMatches) {
            await authApi.activateStrictPass({
              tier: resolved.tier,
              seatType: resolved.seats,
              cycle: resolved.cycle,
              priceUah: data.amountUah || resolved.priceUah
            }).catch(function () {});
            var freshSnap = buildAuthSnapshot();
            commit(function (draft) {
              draft.auth = freshSnap;
              return draft;
            });
          }
        }

        return {
          ok: true,
          paid: isPaid,
          mode: mode,
          status: data.status,
          orderId: data.orderId || cleanOrderId,
          data: data
        };
      } catch (_err) {
        return { ok: false, status: 0, error: 'network_error' };
      }
    }

    function clearPaymentStatus() {
      commit(function (draft) {
        draft.paymentStatus = null;
        return draft;
      });
    }

    async function activateSelectedPass() {
      var authApi = getAuthApi();
      if (!authApi) {
        return { ok: false, error: 'StrictAuth не завантажено' };
      }
      var sel = state.planSelection;
      var resolved = resolveSkuDetails(sel.seats, sel.cycle, sel.tier);
      try {
        var res = await authApi.activateStrictPass({
          tier: resolved.tier,
          seatType: resolved.seats,
          cycle: resolved.cycle,
          priceUah: resolved.priceUah
        });
        var snap = buildAuthSnapshot();
        commit(function (draft) {
          draft.auth = snap;
          return draft;
        });
        emitTelemetry('strictpass_order_created', {
          skuId: resolved.skuId,
          tier: resolved.tier,
          seatType: resolved.seats,
          cycle: resolved.cycle,
          priceUah: resolved.priceUah
        });
        showToast(
          resolved.tierName + ' активовано (' + formatUah(resolved.priceUah) + ')',
          'success'
        );
        return { ok: true, result: res };
      } catch (err) {
        var msg = err && err.message ? err.message : 'Помилка активації StrictPass';
        showToast(msg, 'danger');
        return { ok: false, error: msg };
      }
    }

    async function generateParentInvoiceLink() {
      var authApi = getAuthApi();
      if (!authApi) {
        return { ok: false, error: 'StrictAuth не завантажено' };
      }
      var sel = state.planSelection;
      var resolved = resolveSkuDetails(sel.seats, sel.cycle, sel.tier);
      var skuCode = resolved.imageFilename.replace('.webp', '');
      var activeChild = state.children.filter(function (c) {
        return c.id === state.selectedChildId;
      })[0];

      try {
        var res = await authApi.createSponsorLink({
          sku: skuCode,
          studentName: activeChild ? activeChild.name : undefined
        });
        commit(function (draft) {
          draft.sponsorLink = {
            url: res.url,
            sku: res.sku,
            createdAt: nowIso()
          };
          return draft;
        });
        showToast('Посилання на оплату для батьків створено', 'success');
        return { ok: true, url: res.url, token: res.token, sku: res.sku };
      } catch (err) {
        var msg = err && err.message ? err.message : 'Не вдалося згенерувати посилання';
        showToast(msg, 'danger');
        return { ok: false, error: msg };
      }
    }

    function trackEvent(eventName, props) {
      emitTelemetry(eventName, props);
    }

    function trackExamStarted(meta) {
      emitTelemetry('nmt_exam_started', meta || {});
    }

    function trackExamFinished(meta) {
      emitTelemetry('nmt_exam_finished', meta || {});
    }

    function trackAntiCheatViolation(meta) {
      emitTelemetry('anticheat_violation', meta || {});
    }

    function trackStrictPassViewed(meta) {
      emitTelemetry('strictpass_viewed', meta || {});
    }

    return {
      init: init,
      getState: getState,
      subscribe: subscribe,
      useStrictMobileStore: useStrictMobileStore,
      setTheme: setTheme,
      toggleTheme: toggleTheme,
      setDeviceMode: setDeviceMode,
      setActiveTab: setActiveTab,
      setPreferredStandardId: setPreferredStandardId,
      setControlSubTab: setControlSubTab,
      setOnboardingStep: setOnboardingStep,
      enterDemoMode: enterDemoMode,
      acceptLegalConsent: acceptLegalConsent,
      requestAccountDeletion: requestAccountDeletion,
      trackEvent: trackEvent,
      trackExamStarted: trackExamStarted,
      trackExamFinished: trackExamFinished,
      trackAntiCheatViolation: trackAntiCheatViolation,
      trackStrictPassViewed: trackStrictPassViewed,
      getTutorQuotaStatus: getTutorQuotaStatus,
      getPhotoQuotaStatus: getPhotoQuotaStatus,
      consumePhotoScan: consumePhotoScan,
      resolveGatewayEndpoint: resolveGatewayEndpoint,
      getTutorRequestContext: getTutorRequestContext,
      consumeAiTurn: consumeAiTurn,
      requestTutorReply: requestTutorReply,
      consumeDemoAiTurn: consumeDemoAiTurn,
      consumeDemoNmtRun: consumeDemoNmtRun,
      showToast: showToast,
      signInWithProvider: signInWithProvider,
      registerWithEmail: registerWithEmail,
      signInWithEmail: signInWithEmail,
      joinFamilyByCode: joinFamilyByCode,
      signOut: signOut,
      configureFirebase: configureFirebase,
      clearFirebaseConfig: clearFirebaseConfig,
      updateGoals: updateGoals,
      triggerTestHandoff: triggerTestHandoff,
      importHandoffToken: importHandoffToken,
      simulateMissedLesson: simulateMissedLesson,
      resolveMissedLesson: resolveMissedLesson,
      saveTutorNote: saveTutorNote,
      openTutorWithTopic: openTutorWithTopic,
      updateTutorState: updateTutorState,
      completeFocusSprint: completeFocusSprint,
      completeTutorTopic: completeTutorTopic,
      completeExamRun: completeExamRun,
      completeBlitzSprint: completeBlitzSprint,
      setOnlineStatus: setOnlineStatus,
      enqueueOfflineSync: enqueueOfflineSync,
      flushOfflineSyncQueue: flushOfflineSyncQueue,
      recordErrorNotebookItem: recordErrorNotebookItem,
      recordErrorDrillAttempt: recordErrorDrillAttempt,
      updatePrepPlan: updatePrepPlan,
      togglePrepChecklistItem: togglePrepChecklistItem,
      selectChild: selectChild,
      addChildByCode: addChildByCode,
      assignLecture: assignLecture,
      deleteLecture: deleteLecture,
      updateContract: updateContract,
      createOrVerifyParentPin: createOrVerifyParentPin,
      lockParentPanel: lockParentPanel,
      selectPlanSku: selectPlanSku,
      createMonobankInvoice: createMonobankInvoice,
      checkOrderStatus: checkOrderStatus,
      clearPaymentStatus: clearPaymentStatus,
      activateSelectedPass: activateSelectedPass,
      generateParentInvoiceLink: generateParentInvoiceLink
    };
  }

  var StrictMobileStore = createMobileStore();

  globalScope.StrictUI = StrictUI;
  globalScope.StrictMobileStore = StrictMobileStore;

  if (typeof window !== 'undefined') {
    window.StrictUI = StrictUI;
    window.StrictMobileStore = StrictMobileStore;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      StrictUI: StrictUI,
      StrictMobileStore: StrictMobileStore
    };
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
