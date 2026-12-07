/**
 * StrictAI Pure-JS Knowledge Base RAG Core
 *
 * Zero node:* dependencies, zero Unicode emojis. Compatible with both Cloudflare Workers and Node.js.
 * Exposes createKbEngineFromData({ standards, methods }) with:
 * - Unicode-aware (Cyrillic + Latin) BM25 inverted index
 * - Prompt-injection safe retrieveMethodologyContext() (<= 600 chars promptContext)
 * - Math & chemistry operator preservation (>=, <=, <->, ->)
 * - Public safe catalog APIs (listCatalog, getMethodById, getStats) omitting raw directives
 */

export const STANDARD_ID_RE = /^[a-z0-9_]{2,40}$/;
export const METHOD_ID_RE = /^[a-z0-9_-]{2,80}$/;
const MAX_PROMPT_CONTEXT_CHARS = 600;
const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
const EMOJI_RE = /[\p{Emoji_Presentation}\p{Extended_Pictographic}]/gu;

const SUBJECT_ALIASES = Object.freeze({
  math: ['math'],
  ukrainian: ['ukrainian'],
  'ukr-lang': ['ukrainian'],
  ua: ['ukrainian'],
  history: ['history'],
  physics: ['physics'],
  biology: ['biology'],
  chemistry: ['chemistry'],
  'bio-phys': ['biology', 'physics'],
  bio_physics: ['biology', 'physics'],
  english: ['english'],
  'eng-nmt': ['english'],
  en: ['english'],
  deutsch: ['german'],
  de: ['german'],
  german: ['german'],
  espanol: ['spanish'],
  es: ['spanish'],
  spanish: ['spanish'],
  polski: ['polish'],
  pl: ['polish'],
  polish: ['polish'],
  french: ['french'],
  fr: ['french'],
  chinese: ['chinese'],
  zh: ['chinese'],
  general: ['general']
});

const LEVEL_ALIASES = Object.freeze({
  'grade-5-7': '5-7',
  '5-7': '5-7',
  'grade-8-9': '8-9',
  '8-9': '8-9',
  'grade-10-11': '10-11',
  '10-11': '10-11',
  'nmt-200': 'nmt',
  nmt: 'nmt',
  olympiad: 'olympiad',
  a1: 'A1',
  a2: 'A2',
  b1: 'B1',
  b2: 'B2',
  c1: 'C1',
  c2: 'C2'
});

const UKR_SUFFIXES = [
  'увати', 'ювати', 'ання', 'ення', 'іння', 'ість',
  'ості', 'нями', 'ами', 'ями', 'ові', 'еві', 'ого',
  'ому', 'ими', 'іми', 'ити', 'іти', 'тися', 'ться',
  'ічн', 'ичн', 'ої', 'ою', 'ею', 'ий', 'ій', 'их',
  'іх', 'ів', 'ах', 'ях', 'им', 'ім', 'ти', 'ся', 'ть',
  'а', 'я', 'у', 'ю', 'о', 'е', 'и', 'і'
];

const ENG_SUFFIXES = [
  'ation', 'ment', 'ness', 'ings', 'ing', 'ies', 'ied', 'es', 'ed', 'ly', 's'
];

function isNonEmptyString(val) {
  return typeof val === 'string' && val.trim().length > 0;
}

function isNonEmptyStringArray(arr) {
  return Array.isArray(arr) && arr.length > 0 && arr.every(isNonEmptyString);
}

/**
 * Sanitizes KB directive/prompt strings: converts ASCII math/chem operators
 * to Unicode BEFORE stripping actual XML/HTML/ChatML tags, preserving standalone < and >.
 */
export function sanitizePromptText(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .normalize('NFKC')
    .replace(EMOJI_RE, '')
    .replace(/<->/g, '\u2194')
    .replace(/>=/g, '≥')
    .replace(/<=/g, '≤')
    .replace(/->/g, '→')
    .replace(/<\|[^|>]*\|>/g, ' ')
    .replace(/<\/?[a-zA-Z_!][^<>]*>/g, ' ')
    .replace(CONTROL_CHARS_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stemToken(token) {
  if (token.length < 5) return token;
  const isCyrillic = /[\u0400-\u04FF]/.test(token);
  const suffixes = isCyrillic ? UKR_SUFFIXES : ENG_SUFFIXES;
  for (const suffix of suffixes) {
    if (token.endsWith(suffix) && token.length - suffix.length >= 3) {
      return token.slice(0, token.length - suffix.length);
    }
  }
  return token;
}

function tokenize(text) {
  if (typeof text !== 'string' || !text.trim()) return [];
  const matches = text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu);
  if (!matches) return [];
  const tokens = [];
  for (const raw of matches) {
    if (raw.length < 2) continue;
    tokens.push(stemToken(raw));
  }
  return tokens;
}

function resolveCanonicalSubjects(rawSubject) {
  if (typeof rawSubject !== 'string') return [];
  const norm = rawSubject.trim().toLowerCase();
  if (!norm || norm === 'all') return [];
  return SUBJECT_ALIASES[norm] || [norm];
}

function resolveCanonicalLevel(rawLevel) {
  if (typeof rawLevel !== 'string') return '';
  const norm = rawLevel.trim().toLowerCase();
  return LEVEL_ALIASES[norm] || '';
}

function normalizeMode(rawMode) {
  if (typeof rawMode !== 'string') return 'school';
  const norm = rawMode.trim().toLowerCase();
  return norm === 'language' || norm === 'languages' || norm === 'lang' ? 'language' : 'school';
}

function validateAndFreezeKbData(rawStandards, rawMethods) {
  if (!Array.isArray(rawStandards) || rawStandards.length < 20) {
    throw new Error(
      `Invalid KB standards: expected >= 20 entries, got ${Array.isArray(rawStandards) ? rawStandards.length : 'non-array'}`
    );
  }
  if (!Array.isArray(rawMethods)) {
    throw new Error('Invalid KB methods: expected array');
  }

  const standards = [];
  const standardsById = new Map();

  for (const std of rawStandards) {
    if (!std || typeof std !== 'object' || Array.isArray(std)) {
      throw new Error('Invalid KB standard entry: must be object');
    }
    if (!isNonEmptyString(std.id) || !STANDARD_ID_RE.test(std.id)) {
      throw new Error(`Invalid KB standard id: ${String(std.id)}`);
    }
    if (standardsById.has(std.id)) {
      throw new Error(`Duplicate KB standard id: ${std.id}`);
    }
    if (
      !isNonEmptyString(std.country) ||
      !isNonEmptyString(std.examSystem) ||
      !isNonEmptyStringArray(std.subjects) ||
      !isNonEmptyStringArray(std.corePrinciples) ||
      !isNonEmptyString(std.gradingRubric) ||
      !isNonEmptyString(std.pedagogicalStrength)
    ) {
      throw new Error(`Missing required fields in KB standard: ${std.id}`);
    }

    const frozenStd = Object.freeze({
      id: std.id,
      country: std.country.trim(),
      examSystem: std.examSystem.trim(),
      subjects: Object.freeze(std.subjects.map((s) => s.trim())),
      corePrinciples: Object.freeze(std.corePrinciples.map((p) => p.trim())),
      gradingRubric: std.gradingRubric.trim(),
      pedagogicalStrength: std.pedagogicalStrength.trim()
    });
    standards.push(frozenStd);
    standardsById.set(frozenStd.id, frozenStd);
  }

  const methods = [];
  const methodsById = new Map();

  for (const m of rawMethods) {
    if (!m || typeof m !== 'object' || Array.isArray(m)) {
      throw new Error('Invalid method entry: must be object');
    }
    if (!isNonEmptyString(m.id) || !METHOD_ID_RE.test(m.id)) {
      throw new Error(`Invalid KB method id: ${String(m.id)}`);
    }
    if (methodsById.has(m.id)) {
      throw new Error(`Duplicate KB method id: ${m.id}`);
    }
    if (!isNonEmptyStringArray(m.standardIds)) {
      throw new Error(`Missing standardIds in KB method: ${m.id}`);
    }
    for (const sid of m.standardIds) {
      if (!standardsById.has(sid)) {
        throw new Error(`KB method ${m.id} references unknown standardId: ${sid}`);
      }
    }
    if (
      !isNonEmptyString(m.title) ||
      !isNonEmptyString(m.domain) ||
      !isNonEmptyString(m.subjectId) ||
      !isNonEmptyString(m.socraticPromptDirective) ||
      !isNonEmptyStringArray(m.stepFramework) ||
      !isNonEmptyStringArray(m.commonMistakes) ||
      !isNonEmptyString(m.diagnosticMicroCheck) ||
      !isNonEmptyStringArray(m.levels)
    ) {
      throw new Error(`Missing required fields in KB method: ${m.id}`);
    }

    const frozenMethod = Object.freeze({
      id: m.id,
      title: m.title.trim(),
      domain: m.domain.trim(),
      subjectId: m.subjectId.trim(),
      standardIds: Object.freeze(m.standardIds.slice()),
      levels: Object.freeze(m.levels.map((l) => l.trim())),
      socraticPromptDirective: m.socraticPromptDirective.trim(),
      stepFramework: Object.freeze(m.stepFramework.map((s) => s.trim())),
      commonMistakes: Object.freeze(m.commonMistakes.map((c) => c.trim())),
      diagnosticMicroCheck: m.diagnosticMicroCheck.trim()
    });
    methods.push(frozenMethod);
    methodsById.set(frozenMethod.id, frozenMethod);
  }

  if (methods.length < 100) {
    throw new Error(`Invalid KB methods: expected >= 100 entries, got ${methods.length}`);
  }

  return { standards, standardsById, methods, methodsById };
}

function buildBm25Index(methods, standardsById) {
  const docCount = methods.length;
  const invertedIndex = new Map();
  const docLengths = new Array(docCount).fill(0);
  let totalTokens = 0;

  for (let idx = 0; idx < docCount; idx++) {
    const m = methods[idx];
    const linkedStdText = m.standardIds
      .map((sid) => {
        const s = standardsById.get(sid);
        return s ? `${s.country} ${s.examSystem}` : '';
      })
      .join(' ');

    // Repeat title twice so title keywords carry higher term frequency in BM25
    const combined = [
      m.title,
      m.title,
      m.subjectId,
      m.domain,
      m.levels.join(' '),
      m.stepFramework.join(' '),
      m.commonMistakes.join(' '),
      m.diagnosticMicroCheck,
      linkedStdText
    ].join(' ');

    const tokens = tokenize(combined);
    docLengths[idx] = tokens.length;
    totalTokens += tokens.length;

    for (const term of tokens) {
      let postings = invertedIndex.get(term);
      if (!postings) {
        postings = new Map();
        invertedIndex.set(term, postings);
      }
      postings.set(idx, (postings.get(idx) || 0) + 1);
    }
  }

  const avgDocLength = docCount > 0 ? totalTokens / docCount : 1;

  function scoreQuery(queryText) {
    const scores = new Float64Array(docCount);
    const queryTokens = tokenize(queryText);
    if (queryTokens.length === 0 || docCount === 0) return scores;

    const k1 = 1.5;
    const b = 0.75;
    const uniqueQueryTerms = Array.from(new Set(queryTokens));

    for (const term of uniqueQueryTerms) {
      const postings = invertedIndex.get(term);
      if (!postings) continue;
      const df = postings.size;
      const idf = Math.log(1 + (docCount - df + 0.5) / (df + 0.5));
      for (const [docIdx, tf] of postings.entries()) {
        const dl = docLengths[docIdx];
        const denom = tf + k1 * (1 - b + b * (dl / avgDocLength));
        scores[docIdx] += idf * ((tf * (k1 + 1)) / denom);
      }
    }
    return scores;
  }

  return { scoreQuery };
}

function toSafeMethodView(method, standardsById) {
  const standards = method.standardIds
    .map((sid) => standardsById.get(sid))
    .filter(Boolean)
    .map((s) => ({
      id: s.id,
      country: s.country,
      examSystem: s.examSystem
    }));

  // Explicitly omit raw socraticPromptDirective from public views
  return {
    id: method.id,
    title: method.title,
    domain: method.domain,
    subjectId: method.subjectId,
    standardIds: method.standardIds.slice(),
    standards,
    levels: method.levels.slice(),
    stepFramework: method.stepFramework.slice(),
    commonMistakes: method.commonMistakes.slice(),
    diagnosticMicroCheck: method.diagnosticMicroCheck
  };
}

function formatPromptContext(primary, secondary, primaryStd) {
  const header = 'Серверна методична директива StrictAI KB:';
  const dir1 = sanitizePromptText(primary.socraticPromptDirective);
  const steps1 = primary.stepFramework
    .slice(0, 2)
    .map(sanitizePromptText)
    .filter(Boolean)
    .join('; ');
  const check1 = sanitizePromptText(primary.diagnosticMicroCheck);
  const stdLabel = sanitizePromptText(primaryStd ? primaryStd.examSystem : primary.standardIds[0]);

  let text = `${header} [${primary.id} | ${stdLabel}] ${dir1}`;
  if (steps1) {
    text += ` Кроки: ${steps1}.`;
  }
  if (check1 && text.length + check1.length + 12 <= MAX_PROMPT_CONTEXT_CHARS) {
    text += ` Мікрочек: ${check1}`;
  }

  if (secondary && text.length + 90 < MAX_PROMPT_CONTEXT_CHARS) {
    const dir2 = sanitizePromptText(secondary.socraticPromptDirective);
    const addition = ` | Додатково [${secondary.id}]: ${dir2}`;
    if (text.length + addition.length <= MAX_PROMPT_CONTEXT_CHARS) {
      text += addition;
    }
  }

  if (text.length > MAX_PROMPT_CONTEXT_CHARS) {
    text = text.slice(0, MAX_PROMPT_CONTEXT_CHARS - 3).trimEnd() + '...';
  }
  return text;
}

/**
 * Constructs a pure-JS Knowledge Base RAG engine from validated in-memory standards and methods arrays.
 */
export function createKbEngineFromData({ standards: rawStandards, methods: rawMethods } = {}) {
  const { standards, standardsById, methods, methodsById } = validateAndFreezeKbData(
    rawStandards,
    rawMethods
  );
  const bm25 = buildBm25Index(methods, standardsById);

  function validatePreferredStandardId(rawId) {
    if (typeof rawId !== 'string') return null;
    const trimmed = rawId.trim();
    if (!trimmed || trimmed === 'auto') return null;
    if (!STANDARD_ID_RE.test(trimmed)) return null;
    return standardsById.has(trimmed) ? trimmed : null;
  }

  function validatePreferredMethodId(rawId) {
    if (typeof rawId !== 'string') return null;
    const trimmed = rawId.trim();
    if (!trimmed || trimmed === 'auto' || trimmed === 'none') return null;
    if (!METHOD_ID_RE.test(trimmed)) return null;
    return methodsById.has(trimmed) ? trimmed : null;
  }

  function resolveChosenStandardId(method, validPreferredStandardId, canonLevel) {
    if (validPreferredStandardId && method.standardIds.includes(validPreferredStandardId)) {
      return validPreferredStandardId;
    }
    if (canonLevel === 'nmt' && method.standardIds.includes('ua_nmt_nush')) {
      return 'ua_nmt_nush';
    }
    return method.standardIds[0];
  }

  function retrieveMethodologyContext({
    mode,
    subjectId,
    level,
    topicTitle,
    userMessage,
    preferredStandardId,
    preferredMethodId
  } = {}) {
    const validStdId = validatePreferredStandardId(preferredStandardId);
    const validMethodId = validatePreferredMethodId(preferredMethodId);
    const normMode = normalizeMode(mode);
    const targetSubjects = new Set(resolveCanonicalSubjects(subjectId));
    const canonLevel = resolveCanonicalLevel(level);

    const safeTopic = typeof topicTitle === 'string' ? topicTitle.slice(0, 240) : '';
    const safeMsg = typeof userMessage === 'string' ? userMessage.slice(0, 500) : '';
    const bm25Scores = bm25.scoreQuery(`${safeTopic} ${safeMsg}`);

    const ranked = new Array(methods.length);
    for (let i = 0; i < methods.length; i++) {
      const m = methods[i];
      const sim = bm25Scores[i];
      let score = sim;

      if (targetSubjects.size > 0) {
        if (targetSubjects.has(m.subjectId)) {
          score += 8.0;
        } else if (m.subjectId === 'general') {
          score += 1.0;
        } else {
          score -= 6.0;
        }
      }

      if ((normMode === 'language' && m.domain === 'language') || (normMode === 'school' && m.domain === 'school')) {
        score += 3.0;
      } else if (m.domain === 'meta') {
        score += 0.5;
      }

      if (canonLevel && m.levels.includes(canonLevel)) {
        score += 2.5;
      }

      if (validStdId && m.standardIds.includes(validStdId)) {
        score += 6.0;
      }

      ranked[i] = { method: m, score, bm25: sim };
    }

    ranked.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.bm25 !== a.bm25) return b.bm25 - a.bm25;
      return a.method.id.localeCompare(b.method.id);
    });

    let primary = ranked[0].method;
    let secondary = ranked[1] ? ranked[1].method : null;

    if (validMethodId) {
      const preferredMethod = methodsById.get(validMethodId);
      if (preferredMethod) {
        primary = preferredMethod;
        const bestAlt = ranked.find((item) => item.method.id !== preferredMethod.id);
        secondary = bestAlt ? bestAlt.method : null;
      }
    }

    const selectedMethods = secondary ? [primary, secondary] : [primary];
    const primaryStdId = resolveChosenStandardId(primary, validStdId, canonLevel);
    const primaryStd = standardsById.get(primaryStdId);
    const promptContext = formatPromptContext(primary, secondary, primaryStd);

    return {
      promptContext,
      primaryMethod: {
        id: primary.id,
        title: primary.title,
        standard: `${primaryStd.examSystem} (${primaryStd.country})`,
        standardId: primaryStd.id
      },
      methods: selectedMethods.map((method) => {
        const stdId = resolveChosenStandardId(method, validStdId, canonLevel);
        const stdObj = standardsById.get(stdId);
        return {
          id: method.id,
          title: method.title,
          domain: method.domain,
          subjectId: method.subjectId,
          standardId: stdId,
          standard: `${stdObj.examSystem} (${stdObj.country})`
        };
      })
    };
  }

  function listCatalog({ subject, country, domain, standard, q } = {}) {
    const subjTargets = new Set(resolveCanonicalSubjects(subject));
    const domainFilter = typeof domain === 'string' ? domain.trim().toLowerCase() : '';
    const activeDomain = domainFilter && domainFilter !== 'all' ? domainFilter : '';
    const countryFilter = typeof country === 'string' ? sanitizePromptText(country).toLowerCase() : '';
    const standardFilter = typeof standard === 'string' ? sanitizePromptText(standard).toLowerCase() : '';
    const queryStr = typeof q === 'string' ? sanitizePromptText(q).slice(0, 160) : '';

    const filteredStandards = standards.filter((s) => {
      if (countryFilter && !s.country.toLowerCase().includes(countryFilter)) return false;
      if (
        standardFilter &&
        standardFilter !== 'all' &&
        s.id.toLowerCase() !== standardFilter &&
        !s.examSystem.toLowerCase().includes(standardFilter)
      ) {
        return false;
      }
      if (subjTargets.size > 0) {
        const hasSubject = s.subjects.some((sub) => subjTargets.has(sub));
        if (!hasSubject) return false;
      }
      return true;
    });

    const allowedStdIds = (countryFilter || (standardFilter && standardFilter !== 'all'))
      ? new Set(filteredStandards.map((s) => s.id))
      : null;

    const qLower = queryStr.toLowerCase();
    const qBm25 = queryStr ? bm25.scoreQuery(queryStr) : null;

    const matched = [];
    for (let i = 0; i < methods.length; i++) {
      const m = methods[i];
      if (subjTargets.size > 0 && !subjTargets.has(m.subjectId)) continue;
      if (activeDomain && m.domain.toLowerCase() !== activeDomain) continue;
      if (allowedStdIds && !m.standardIds.some((sid) => allowedStdIds.has(sid))) continue;

      let relevance = 0;
      if (queryStr) {
        const bmScore = qBm25[i];
        const haystack = [
          m.id,
          m.title,
          m.subjectId,
          m.domain,
          m.stepFramework.join(' '),
          m.commonMistakes.join(' '),
          m.diagnosticMicroCheck
        ]
          .join(' ')
          .toLowerCase();
        const hasSubstring = haystack.includes(qLower);
        if (bmScore <= 0 && !hasSubstring) continue;
        relevance = bmScore + (hasSubstring ? 2.0 : 0);
      }

      matched.push({ method: m, relevance });
    }

    if (queryStr) {
      matched.sort((a, b) => {
        if (b.relevance !== a.relevance) return b.relevance - a.relevance;
        return a.method.id.localeCompare(b.method.id);
      });
    }

    const safeStandards = filteredStandards.map((s) => ({
      id: s.id,
      country: s.country,
      examSystem: s.examSystem,
      subjects: s.subjects.slice(),
      corePrinciples: s.corePrinciples.slice(),
      gradingRubric: s.gradingRubric,
      pedagogicalStrength: s.pedagogicalStrength
    }));
    const safeMethods = matched.map(({ method }) => toSafeMethodView(method, standardsById));

    return {
      standards: safeStandards,
      methods: safeMethods,
      totalStandards: safeStandards.length,
      totalMethods: safeMethods.length
    };
  }

  function getMethodById(rawId) {
    if (typeof rawId !== 'string') return null;
    const trimmed = rawId.trim();
    if (!METHOD_ID_RE.test(trimmed)) return null;
    const method = methodsById.get(trimmed);
    if (!method) return null;
    return toSafeMethodView(method, standardsById);
  }

  function getStats() {
    return {
      standardsCount: standards.length,
      methodsCount: methods.length
    };
  }

  return {
    validatePreferredStandardId,
    validatePreferredMethodId,
    retrieveMethodologyContext,
    listCatalog,
    getMethodById,
    getStats
  };
}
