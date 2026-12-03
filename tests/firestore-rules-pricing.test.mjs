/**
 * StrictPass 18-SKU Firestore Security Rules & Client Payload Integrity Suite
 * Directly parses `/home/desty/StrictAI/firestore.rules` and verifies:
 *   1. All 18 valid (tier, seatType, billingCycle, amountUah) combinations match
 *      `app/js/strictpass-3d.js` (`StrictPassCatalog.getExpectedAmountUah`) 100% and are ALLOWED.
 *   2. Tampered / forged / legacy orders are DENIED.
 *   3. `app/js/firebase-auth-core.js` (`prepareCloudPayload` & `activateStrictPass`)
 *      produces cloud payloads accepted by `firestore.rules`.
 *
 * Run: node tests/firestore-rules-pricing.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const require = createRequire(import.meta.url);
const StrictPassCatalog = require(path.join(ROOT_DIR, 'app/js/strictpass-3d.js'));
const StrictAuth = require(path.join(ROOT_DIR, 'app/js/firebase-auth-core.js'));

const RULES_PATH = path.join(ROOT_DIR, 'firestore.rules');
const AUTH_CORE_PATH = path.join(ROOT_DIR, 'app/js/firebase-auth-core.js');

const rulesText = fs.readFileSync(RULES_PATH, 'utf8');

function extractFunctionBlock(source, fnName) {
  const sig = `function ${fnName}(`;
  const start = source.indexOf(sig);
  assert.ok(start !== -1, `Missing function ${fnName} in firestore.rules`);
  const braceStart = source.indexOf('{', start);
  assert.ok(braceStart !== -1, `Missing opening brace for ${fnName}`);
  let depth = 0;
  for (let i = braceStart; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') {
      depth--;
      if (depth === 0) {
        return {
          signature: source.slice(start, braceStart).trim(),
          body: source.slice(braceStart + 1, i).trim()
        };
      }
    }
  }
  throw new Error(`Unbalanced braces in ${fnName}`);
}

function parseListLiteral(rawList) {
  return rawList
    .split(',')
    .map((s) => s.trim().replace(/^['"]|['"]$/g, ''))
    .filter(Boolean);
}

/**
 * Parses `expectedStrictPassAmountUah`, `isValidStrictPassOrderCreate`,
 * and `match /strictPassOrders/{orderId}` directly from `firestore.rules`.
 */
function compileStrictPassRulesEvaluator(source) {
  const expectedFnBlock = extractFunctionBlock(source, 'expectedStrictPassAmountUah');
  const expectedAmountFn = new Function('tier', 'seatType', 'billingCycle', expectedFnBlock.body);

  const createFnBlock = extractFunctionBlock(source, 'isValidStrictPassOrderCreate');
  const fnBody = createFnBlock.body;

  const onlyAllowedMatch = fnBody.match(/hasOnlyAllowedFields\(\s*\[([\s\S]*?)\]\s*\)/);
  assert.ok(onlyAllowedMatch, 'Expected hasOnlyAllowedFields([...]) in isValidStrictPassOrderCreate');
  const allowedFields = parseListLiteral(onlyAllowedMatch[1]);

  const requiredMatch = fnBody.match(/hasRequiredFields\(\s*\[([\s\S]*?)\]\s*\)/);
  assert.ok(requiredMatch, 'Expected hasRequiredFields([...]) in isValidStrictPassOrderCreate');
  const requiredFields = parseListLiteral(requiredMatch[1]);

  const uidMatch = fnBody.match(/uidUnchanged\(\s*['"]([a-zA-Z0-9_]+)['"]\s*\)/);
  assert.ok(uidMatch, 'Expected uidUnchanged(...) in isValidStrictPassOrderCreate');
  const buyerUidField = uidMatch[1];

  const tierInMatch = fnBody.match(/data\.tier\s+in\s+\[([\s\S]*?)\]/);
  assert.ok(tierInMatch, 'Expected data.tier in [...] in isValidStrictPassOrderCreate');
  const allowedTiers = parseListLiteral(tierInMatch[1]);

  const seatInMatch = fnBody.match(/data\.seatType\s+in\s+\[([\s\S]*?)\]/);
  assert.ok(seatInMatch, 'Expected data.seatType in [...] in isValidStrictPassOrderCreate');
  const allowedSeatTypes = parseListLiteral(seatInMatch[1]);

  const cycleInMatch = fnBody.match(/data\.billingCycle\s+in\s+\[([\s\S]*?)\]/);
  assert.ok(cycleInMatch, 'Expected data.billingCycle in [...] in isValidStrictPassOrderCreate');
  const allowedBillingCycles = parseListLiteral(cycleInMatch[1]);

  assert.match(fnBody, /data\.amountUah\s+is\s+int/);
  assert.match(fnBody, /data\.amountUah\s*>\s*0/);
  assert.match(
    fnBody,
    /data\.amountUah\s*==\s*expectedStrictPassAmountUah\(\s*data\.tier\s*,\s*data\.seatType\s*,\s*data\.billingCycle\s*\)/
  );

  const statusEqMatch = fnBody.match(/data\.status\s*==\s*['"]([a-zA-Z0-9_]+)['"]/);
  assert.ok(statusEqMatch, 'Expected data.status == ... in isValidStrictPassOrderCreate');
  const requiredStatus = statusEqMatch[1];

  assert.match(fnBody, /isRecentTimestamp\(\s*data\.createdAt\s*\)/);

  // Verify collection match block enforces isAuthenticated() && isValidStrictPassOrderCreate(...)
  const matchIdx = source.indexOf('match /strictPassOrders/{orderId}');
  assert.ok(matchIdx !== -1, 'Missing match /strictPassOrders/{orderId} in firestore.rules');
  const matchBlock = source.slice(matchIdx, matchIdx + 500);
  assert.match(
    matchBlock,
    /allow\s+create:\s*if\s+isAuthenticated\(\)\s*&&\s*isValidStrictPassOrderCreate\(request\.resource\.data\)/
  );

  return {
    expectedAmountFn,
    allowedFields,
    requiredFields,
    allowedTiers,
    allowedSeatTypes,
    allowedBillingCycles,
    requiredStatus,
    evaluateCreate(auth, data, nowMs = Date.now()) {
      if (!auth || typeof auth.uid !== 'string' || !auth.uid) {
        return { allowed: false, reason: 'unauthenticated' };
      }
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        return { allowed: false, reason: 'invalid_data' };
      }
      const keys = Object.keys(data);
      for (const k of keys) {
        if (!allowedFields.includes(k)) {
          return { allowed: false, reason: `disallowed_field:${k}` };
        }
      }
      for (const reqKey of requiredFields) {
        if (!Object.prototype.hasOwnProperty.call(data, reqKey)) {
          return { allowed: false, reason: `missing_field:${reqKey}` };
        }
      }
      if (typeof data[buyerUidField] !== 'string' || data[buyerUidField] !== auth.uid) {
        return { allowed: false, reason: 'uid_mismatch' };
      }
      if (!allowedTiers.includes(data.tier)) {
        return { allowed: false, reason: `invalid_tier:${data.tier}` };
      }
      if (!allowedSeatTypes.includes(data.seatType)) {
        return { allowed: false, reason: `invalid_seatType:${data.seatType}` };
      }
      if (!allowedBillingCycles.includes(data.billingCycle)) {
        return { allowed: false, reason: `invalid_billingCycle:${data.billingCycle}` };
      }
      if (typeof data.amountUah !== 'number' || !Number.isInteger(data.amountUah) || data.amountUah <= 0) {
        return { allowed: false, reason: 'invalid_amount_type_or_sign' };
      }
      const expected = expectedAmountFn(data.tier, data.seatType, data.billingCycle);
      if (data.amountUah !== expected) {
        return { allowed: false, reason: `amount_mismatch:${data.amountUah}!=${expected}` };
      }
      if (data.status !== requiredStatus) {
        return { allowed: false, reason: `invalid_status:${data.status}` };
      }
      const createdAtMs =
        data.createdAt instanceof Date
          ? data.createdAt.getTime()
          : (typeof data.createdAt?._toMillis === 'function' ? data.createdAt._toMillis() : NaN);
      if (!Number.isFinite(createdAtMs) || Math.abs(nowMs - createdAtMs) >= 5 * 60 * 1000) {
        return { allowed: false, reason: 'invalid_or_stale_timestamp' };
      }
      return { allowed: true, reason: 'ok' };
    }
  };
}

/**
 * Instantiates `firebase-auth-core.js` in an isolated VM context so we can invoke
 * its internal `prepareCloudPayload` directly alongside `StrictPassCatalog`.
 */
function loadPrepareCloudPayloadFromAuthCore() {
  const rawSource = fs.readFileSync(AUTH_CORE_PATH, 'utf8');
  const marker = '    return {\n      init: init,';
  assert.ok(rawSource.includes(marker), 'Could not locate StrictAuth return object in firebase-auth-core.js');
  const instrumented = rawSource.replace(
    marker,
    '    return {\n      _prepareCloudPayload: prepareCloudPayload,\n      init: init,'
  );
  const sandbox = {
    globalThis: null,
    StrictPassCatalog,
    console,
    setTimeout,
    clearTimeout,
    Date,
    Math,
    JSON,
    Promise,
    Error,
    Object,
    Array,
    String,
    Number,
    Boolean,
    RegExp,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    crypto: globalThis.crypto,
    module: { exports: {} }
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(instrumented, sandbox, { filename: AUTH_CORE_PATH });
  return sandbox.StrictAuth._prepareCloudPayload;
}

const evaluator = compileStrictPassRulesEvaluator(rulesText);
const prepareCloudPayload = loadPrepareCloudPayloadFromAuthCore();

const ALL_18_SKUS = [
  ['basic', 'individual', 'monthly', 749],
  ['basic', 'individual', 'season', 1699],
  ['basic', 'individual', 'annual', 5999],
  ['pro', 'individual', 'monthly', 1099],
  ['pro', 'individual', 'season', 2399],
  ['pro', 'individual', 'annual', 8799],
  ['max', 'individual', 'monthly', 1599],
  ['max', 'individual', 'season', 3599],
  ['max', 'individual', 'annual', 13299],
  ['basic', 'family', 'monthly', 1399],
  ['basic', 'family', 'season', 3199],
  ['basic', 'family', 'annual', 11299],
  ['pro', 'family', 'monthly', 2049],
  ['pro', 'family', 'season', 4499],
  ['pro', 'family', 'annual', 16499],
  ['max', 'family', 'monthly', 2999],
  ['max', 'family', 'season', 6799],
  ['max', 'family', 'annual', 24999]
];

test('1. All 18 valid StrictPass SKUs match StrictPassCatalog 100% and are ALLOWED by firestore.rules', () => {
  assert.equal(ALL_18_SKUS.length, 18);
  const now = new Date();
  const auth = { uid: 'uid_student_101' };

  for (const [tier, seatType, billingCycle, expectedPrice] of ALL_18_SKUS) {
    const catalogPrice = StrictPassCatalog.getExpectedAmountUah(tier, seatType, billingCycle);
    const rulesPrice = evaluator.expectedAmountFn(tier, seatType, billingCycle);
    assert.equal(catalogPrice, expectedPrice, `Catalog price mismatch for ${tier}/${seatType}/${billingCycle}`);
    assert.equal(rulesPrice, expectedPrice, `Rules price mismatch for ${tier}/${seatType}/${billingCycle}`);

    const orderDoc = {
      buyerUid: auth.uid,
      tier,
      seatType,
      billingCycle,
      amountUah: expectedPrice,
      status: 'pending_verification',
      createdAt: now
    };
    const res = evaluator.evaluateCreate(auth, orderDoc, now.getTime());
    assert.equal(
      res.allowed,
      true,
      `Expected valid order ${tier}/${seatType}/${billingCycle} (${expectedPrice}) to be ALLOWED, got ${res.reason}`
    );
  }
});

test('2. Tampered 1 UAH attack on pro/individual/annual is DENIED', () => {
  const now = new Date();
  const res = evaluator.evaluateCreate(
    { uid: 'uid_attacker' },
    {
      buyerUid: 'uid_attacker',
      tier: 'pro',
      seatType: 'individual',
      billingCycle: 'annual',
      amountUah: 1,
      status: 'pending_verification',
      createdAt: now
    },
    now.getTime()
  );
  assert.equal(res.allowed, false);
  assert.match(res.reason, /^amount_mismatch:1!=8799/);
});

test('3. Legacy 800 UAH stub amount is DENIED', () => {
  const now = new Date();
  const res = evaluator.evaluateCreate(
    { uid: 'uid_legacy_client' },
    {
      buyerUid: 'uid_legacy_client',
      tier: 'basic',
      seatType: 'individual',
      billingCycle: 'monthly',
      amountUah: 800,
      status: 'pending_verification',
      createdAt: now
    },
    now.getTime()
  );
  assert.equal(res.allowed, false);
  assert.match(res.reason, /^amount_mismatch:800!=749/);
});

test('4. Cross-cycle mismatch (basic/individual/annual with monthly price 749) is DENIED', () => {
  const now = new Date();
  const res = evaluator.evaluateCreate(
    { uid: 'uid_cross_cycle' },
    {
      buyerUid: 'uid_cross_cycle',
      tier: 'basic',
      seatType: 'individual',
      billingCycle: 'annual',
      amountUah: 749,
      status: 'pending_verification',
      createdAt: now
    },
    now.getTime()
  );
  assert.equal(res.allowed, false);
  assert.match(res.reason, /^amount_mismatch:749!=5999/);
});

test('5. Cross-seat mismatch (pro/family/monthly with individual price 1099) is DENIED', () => {
  const now = new Date();
  const res = evaluator.evaluateCreate(
    { uid: 'uid_cross_seat' },
    {
      buyerUid: 'uid_cross_seat',
      tier: 'pro',
      seatType: 'family',
      billingCycle: 'monthly',
      amountUah: 1099,
      status: 'pending_verification',
      createdAt: now
    },
    now.getTime()
  );
  assert.equal(res.allowed, false);
  assert.match(res.reason, /^amount_mismatch:1099!=2049/);
});

test('6. Legacy invalid seatType "duo" and invalid tier "strictpass" are DENIED', () => {
  const now = new Date();
  const resDuo = evaluator.evaluateCreate(
    { uid: 'uid_duo' },
    {
      buyerUid: 'uid_duo',
      tier: 'pro',
      seatType: 'duo',
      billingCycle: 'monthly',
      amountUah: 2049,
      status: 'pending_verification',
      createdAt: now
    },
    now.getTime()
  );
  assert.equal(resDuo.allowed, false);
  assert.equal(resDuo.reason, 'invalid_seatType:duo');

  const resLegacyTier = evaluator.evaluateCreate(
    { uid: 'uid_legacy_tier' },
    {
      buyerUid: 'uid_legacy_tier',
      tier: 'strictpass',
      seatType: 'individual',
      billingCycle: 'monthly',
      amountUah: 749,
      status: 'pending_verification',
      createdAt: now
    },
    now.getTime()
  );
  assert.equal(resLegacyTier.allowed, false);
  assert.equal(resLegacyTier.reason, 'invalid_tier:strictpass');
});

test('7. Client forging status "active" instead of "pending_verification" is DENIED', () => {
  const now = new Date();
  const res = evaluator.evaluateCreate(
    { uid: 'uid_forger' },
    {
      buyerUid: 'uid_forger',
      tier: 'max',
      seatType: 'family',
      billingCycle: 'annual',
      amountUah: 24999,
      status: 'active',
      createdAt: now
    },
    now.getTime()
  );
  assert.equal(res.allowed, false);
  assert.equal(res.reason, 'invalid_status:active');
});

test('8. Float / non-integer amountUah, extra fields, and unauthenticated creates are DENIED', () => {
  const now = new Date();
  const floatRes = evaluator.evaluateCreate(
    { uid: 'uid_float' },
    {
      buyerUid: 'uid_float',
      tier: 'basic',
      seatType: 'individual',
      billingCycle: 'monthly',
      amountUah: 749.5,
      status: 'pending_verification',
      createdAt: now
    },
    now.getTime()
  );
  assert.equal(floatRes.allowed, false);

  const extraFieldRes = evaluator.evaluateCreate(
    { uid: 'uid_extra' },
    {
      buyerUid: 'uid_extra',
      tier: 'basic',
      seatType: 'individual',
      billingCycle: 'monthly',
      amountUah: 749,
      status: 'pending_verification',
      createdAt: now,
      entitlementTier: 'max'
    },
    now.getTime()
  );
  assert.equal(extraFieldRes.allowed, false);
  assert.equal(extraFieldRes.reason, 'disallowed_field:entitlementTier');

  const unauthRes = evaluator.evaluateCreate(
    null,
    {
      buyerUid: 'uid_anon',
      tier: 'basic',
      seatType: 'individual',
      billingCycle: 'monthly',
      amountUah: 749,
      status: 'pending_verification',
      createdAt: now
    },
    now.getTime()
  );
  assert.equal(unauthRes.allowed, false);
  assert.equal(unauthRes.reason, 'unauthenticated');
});

test('9. firebase-auth-core.js activateStrictPass + prepareCloudPayload produce payloads accepted by firestore.rules across all 18 SKUs', async () => {
  StrictAuth._resetVaultForTests();
  const signedIn = await StrictAuth.signInWithProvider('google');
  const currentUid = signedIn.user.uid;
  const now = new Date();
  const mockFs = { serverTimestamp: () => now };

  for (const [tier, seatType, billingCycle, expectedPrice] of ALL_18_SKUS) {
    // Pass tampered client priceUah=1 to ensure activateStrictPass + prepareCloudPayload ignore client price spoofing
    const res = await StrictAuth.activateStrictPass({
      tier,
      seatType,
      billingCycle,
      priceUah: 1
    });

    assert.equal(res.order.tier, tier);
    assert.equal(res.order.seatType, seatType);
    assert.equal(res.order.billingCycle, billingCycle);
    assert.equal(res.order.amountUah, expectedPrice);
    assert.equal(res.order.buyerUid, currentUid);

    const cloudPayload = prepareCloudPayload('strictPassOrders', res.order, mockFs, currentUid);
    assert.equal(cloudPayload.buyerUid, currentUid);
    assert.equal(cloudPayload.tier, tier);
    assert.equal(cloudPayload.seatType, seatType);
    assert.equal(cloudPayload.billingCycle, billingCycle);
    assert.equal(cloudPayload.amountUah, expectedPrice);
    assert.equal(cloudPayload.status, 'pending_verification');
    assert.equal(cloudPayload.createdAt, now);

    const rulesDecision = evaluator.evaluateCreate({ uid: currentUid }, cloudPayload, now.getTime());
    assert.equal(
      rulesDecision.allowed,
      true,
      `Cloud payload for ${tier}/${seatType}/${billingCycle} rejected by firestore.rules: ${rulesDecision.reason}`
    );
  }

  // Also verify prepareCloudPayload neutralizes direct tampered order payload
  const tamperedPayload = prepareCloudPayload(
    'strictPassOrders',
    {
      buyerUid: currentUid,
      tier: 'pro',
      seatType: 'individual',
      billingCycle: 'annual',
      amountUah: 1,
      status: 'active'
    },
    mockFs,
    currentUid
  );
  assert.equal(tamperedPayload.amountUah, 8799);
  assert.equal(tamperedPayload.status, 'pending_verification');
  assert.equal(evaluator.evaluateCreate({ uid: currentUid }, tamperedPayload, now.getTime()).allowed, true);
});
