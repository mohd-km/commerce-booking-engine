// Geography-adaptive, parallel multi-provider commerce & booking orchestrator.
// Zero external dependencies. Supply your own regions.json, MCP client factory,
// browser runner (with zero-image network blocking), and approval webhook.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packSize } from './catalog.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const DEFAULT_REGIONS_PATH = path.resolve(__dirname, '..', 'config', 'regions.sample.json');
export const DEFAULT_LEG_TIMEOUT_MS = 60_000;
export const DEFAULT_SPLIT_TAP_THRESHOLD = 15;
export const BLOCKED_MEDIA_PATTERNS = [
  '*.png', '*.jpg', '*.jpeg', '*.webp', '*.gif', '*.svg', '*.ico',
  '*.woff', '*.woff2', '*.ttf', '*.otf', '*.mp4', '*.webm',
];

const EU_COUNTRIES = new Set([
  'DE', 'FR', 'ES', 'IT', 'NL', 'BE', 'AT', 'PT', 'IE', 'SE', 'DK', 'FI', 'PL',
]);

export function loadRegionsConfig(configPath = process.env.COMMERCE_CONFIG || DEFAULT_REGIONS_PATH) {
  return JSON.parse(fs.readFileSync(configPath, 'utf8'));
}

export function normalizeCountryCode(code) {
  const c = String(code ?? '').trim().toUpperCase();
  if (!c || c === 'AUTO') return 'AUTO';
  if (c === 'GB') return 'UK';
  if (EU_COUNTRIES.has(c)) return 'EU';
  return c;
}

export function assertLocationResolved(location) {
  if (!location || (!location.city && !location.postalCode && !location.address)) {
    throw new Error('Location gate: destination city, postalCode, or address is required before searching');
  }
  return true;
}

export function resolveGeography(opts = {}, config = loadRegionsConfig()) {
  const requested = normalizeCountryCode(opts.country);
  const country = requested !== 'AUTO' ? requested : normalizeCountryCode(config.defaultRegion || 'GLOBAL');
  const destination = [opts.city, opts.postalCode || opts.pin, opts.address].map(value => String(value || '').trim());
  const explicitDestination = destination.some(Boolean);
  const source = requested !== 'AUTO' || explicitDestination ? 'explicit' : 'config_default';

  const regionKey = config.regions?.[country] ? country : 'GLOBAL';
  const def = config.defaults?.[regionKey] || config.defaults?.GLOBAL || {};

  const location = {
    country: regionKey,
    city: explicitDestination ? destination[0] : String(def.city || '').trim(),
    postalCode: explicitDestination ? destination[1] : String(def.postalCode || '').trim(),
    address: explicitDestination ? destination[2] || destination[0] : String(def.address || def.city || '').trim(),
    currency: def.currency || config.regions?.[regionKey]?.currency || 'USD',
    currencySymbol: def.currencySymbol || '$',
    source,
  };
  assertLocationResolved(location);
  return location;
}

export function buildSearchUrl(template, query, city = '') {
  const safeQuery = encodeURIComponent(String(query || '').trim());
  const safeCity = encodeURIComponent(String(city || 'city').trim().toLowerCase().replace(/\s+/g, '-'));
  return String(template || '')
    .replaceAll('{query}', safeQuery)
    .replaceAll('{city}', safeCity);
}

export function selectProviders(regionKey, mode, requestedStores = 'auto', config = loadRegionsConfig()) {
  const region = config.regions?.[regionKey] || config.regions?.GLOBAL || {};
  const list = region[mode] || config.regions?.GLOBAL?.[mode] || [];
  if (!requestedStores || requestedStores === 'auto') return list;
  const wanted = new Set(
    String(requestedStores)
      .split(',')
      .map(s => s.trim().toLowerCase())
      .filter(Boolean)
  );
  return list.filter(p => wanted.has(p.id.toLowerCase()) || wanted.has(p.name.toLowerCase()));
}

export function normalizeOfferUnitPrice(item) {
  const parsed = packSize(item.pack || item.name);
  if (parsed && parsed.quantity > 0 && typeof item.price === 'number' && item.price > 0) {
    const unitPrice = Math.round((item.price / parsed.quantity) * 100) / 100;
    return {
      ...item,
      unitPrice,
      unitBase: parsed.unit,
      unitLabel: `${Math.round(unitPrice)}/${parsed.unit}`,
    };
  }
  return { ...item, unitPrice: null, unitBase: null, unitLabel: '' };
}

/**
 * Distinguishes blank pages, CAPTCHAs, login walls, parked MCPs, and timeouts
 * from verified out-of-stock responses.
 */
export function classifyLegStatus(result) {
  if (!result) return { status: 'error', reason: 'empty_result' };
  if (result.captcha) {
    return { status: 'captcha', reason: result.reason || 'human_verification_required' };
  }
  if (result.loginWall) {
    return {
      status: 'login_wall',
      reason: result.reason || 'authentication_required',
      signInLadder: ['session_cookie', 'sso_or_password_manager', 'operator_otp_handoff'],
    };
  }
  if (result.error) {
    const msg = String(result.error);
    if (/403|forbidden|unauthorized|auth|parked/i.test(msg)) {
      return { status: 'auth_or_parked', reason: msg };
    }
    if (/timeout|timed out/i.test(msg)) {
      return { status: 'timeout', reason: msg };
    }
    return { status: 'error', reason: msg };
  }
  const items = Array.isArray(result.items) ? result.items : [];
  if (items.length === 0) {
    if (result.blankPage) return { status: 'blank', reason: 'page_rendered_blank_not_oos' };
    return { status: 'oos', reason: 'verified_empty_or_out_of_stock' };
  }
  return { status: 'ok', reason: `${items.length} items` };
}

function withTimeout(promise, timeoutMs) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timeout after ${Math.round(timeoutMs / 1000)}s`)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Executes a single provider leg with MCP-first preference, automatic browser fallback,
 * location verification, zero-image media blocking, and bounded timeout.
 */
export async function executeProviderLeg(provider, query, location, opts = {}, deps = {}) {
  assertLocationResolved(location);
  const timeoutMs = Number(opts.timeoutMs || DEFAULT_LEG_TIMEOUT_MS);
  const searchUrl = buildSearchUrl(provider.searchUrl, query, location.city);

  if (opts.dryRun) {
    const routes = provider.routes || ['browser'];
    const primary = routes[0];
    const mcpParked = primary === 'mcp' && provider.mcp?.parked;
    const nextRoute = mcpParked ? (routes.find(r => r !== 'mcp') || 'none') : primary;
    const browserBlocked = nextRoute === 'browser' && provider.neverLoadBrowser;
    return {
      providerId: provider.id,
      name: provider.name,
      routeUsed: browserBlocked ? 'none' : nextRoute,
      fallbackReason: mcpParked ? `mcp_parked: ${provider.mcp.parkedReason || 'unavailable'}` : null,
      blockMedia: nextRoute === 'browser',
      status: browserBlocked ? 'blocked_policy' : 'dry_run',
      location: { country: location.country, city: location.city, postalCode: location.postalCode },
      url: searchUrl,
      feeModel: provider.feeModel || {},
      items: [],
    };
  }

  const routes = provider.routes || ['browser'];
  let lastError = null;
  let fallbackReason = null;

  for (const route of routes) {
    if (route === 'mcp') {
      if (!provider.mcp || provider.mcp.parked) {
        fallbackReason = provider.mcp?.parkedReason || 'mcp_parked';
        continue;
      }
      if (typeof deps.callMcp !== 'function') {
        fallbackReason = 'mcp_adapter_not_configured';
        continue;
      }
      let raw;
      try {
        raw = await withTimeout(deps.callMcp(provider, query, location), timeoutMs);
      } catch (err) {
        raw = { error: err.message };
      }
      const cls = classifyLegStatus(raw);
      if (cls.status === 'ok' || cls.status === 'oos') {
        const items = (raw.items || []).map(item => normalizeOfferUnitPrice({
          ...item,
          store: item.store || provider.id,
          url: item.url || searchUrl,
          source: 'mcp',
        }));
        return {
          providerId: provider.id,
          name: provider.name,
          routeUsed: 'mcp',
          fallbackReason: null,
          blockMedia: false,
          status: cls.status,
          reason: cls.reason,
          url: raw.url || searchUrl,
          feeModel: provider.feeModel || {},
          items,
        };
      }
      lastError = cls.reason;
      fallbackReason = `mcp_${cls.status}: ${cls.reason}`;
      continue;
    }

    if (route === 'browser') {
      if (provider.neverLoadBrowser) {
        return {
          providerId: provider.id,
          name: provider.name,
          routeUsed: 'none',
          fallbackReason,
          blockMedia: false,
          status: 'blocked_policy',
          reason: 'neverLoadBrowser enforced (use MCP connector)',
          url: searchUrl,
          feeModel: provider.feeModel || {},
          items: [],
        };
      }
      if (typeof deps.callBrowser !== 'function') {
        lastError = 'browser_adapter_not_configured';
        continue;
      }
      let raw;
      try {
        raw = await withTimeout(
          deps.callBrowser(provider, query, location, {
            url: searchUrl,
            timeoutMs,
            blockMedia: true,
            blockedPatterns: BLOCKED_MEDIA_PATTERNS,
          }),
          timeoutMs
        );
      } catch (err) {
        raw = { error: err.message };
      }
      const cls = classifyLegStatus(raw);
      return {
        providerId: provider.id,
        name: provider.name,
        routeUsed: 'browser',
        fallbackReason,
        blockMedia: true,
        locationVerified: raw?.locationVerified ?? null,
        status: cls.status,
        reason: cls.reason,
        signInLadder: cls.signInLadder || null,
        url: raw?.url || searchUrl,
        feeModel: provider.feeModel || {},
        items: (raw?.items || []).map(item => normalizeOfferUnitPrice({
          ...item,
          store: item.store || provider.id,
          url: item.url || searchUrl,
          source: 'browser',
        })),
      };
    }
  }

  return {
    providerId: provider.id,
    name: provider.name,
    routeUsed: 'none',
    fallbackReason,
    blockMedia: false,
    status: 'error',
    reason: lastError || 'no_route_succeeded',
    url: searchUrl,
    feeModel: provider.feeModel || {},
    items: [],
  };
}

export async function runWithConcurrency(tasks, limit = 4) {
  const results = new Array(tasks.length);
  let nextIdx = 0;
  async function worker() {
    while (nextIdx < tasks.length) {
      const idx = nextIdx++;
      try {
        results[idx] = { status: 'fulfilled', value: await tasks[idx]() };
      } catch (reason) {
        results[idx] = { status: 'rejected', reason };
      }
    }
  }
  const count = Math.max(1, Math.min(limit, tasks.length));
  await Promise.all(Array.from({ length: count }, () => worker()));
  return results;
}

export function calculateStoreFees(subtotal, feeModel = {}) {
  const deliveryFee = feeModel.freeAbove && subtotal >= feeModel.freeAbove ? 0 : Number(feeModel.deliveryFee || 0);
  const handlingFee = Number(feeModel.handlingFee || 0);
  const minOrder = Number(feeModel.minOrder || 0);
  const minOrderGap = subtotal > 0 && subtotal < minOrder ? Math.round((minOrder - subtotal) * 100) / 100 : 0;
  const totalFees = deliveryFee + handlingFee;
  return {
    deliveryFee,
    handlingFee,
    minOrder,
    minOrderGap,
    totalFees,
    landedTotal: Math.round((subtotal + totalFees) * 100) / 100,
    estimated: feeModel.estimated !== false,
    etaMinutes: Number(feeModel.etaMinutes || 0),
  };
}

/**
 * Compares best single-store landed total vs optimal split-store landed total.
 * Recommends split ONLY when net savings exceed extra fees + splitTapThreshold.
 */
export function optimizeBasket(items, legResultsByItem, opts = {}) {
  const tapThreshold = opts.splitTapThreshold ?? DEFAULT_SPLIT_TAP_THRESHOLD;
  const storeMeta = new Map();
  const itemQuotes = {};

  for (const item of items) {
    itemQuotes[item] = {};
    const legs = legResultsByItem[item] || [];
    for (const leg of legs) {
      if (!storeMeta.has(leg.providerId)) {
        storeMeta.set(leg.providerId, {
          providerId: leg.providerId,
          name: leg.name,
          url: leg.url,
          feeModel: leg.feeModel || {},
        });
      }
      if (!leg.items || leg.items.length === 0) continue;
      const sorted = [...leg.items].sort((a, b) => {
        if (a.unitPrice && b.unitPrice && a.unitBase === b.unitBase) return a.unitPrice - b.unitPrice;
        return (a.price || Infinity) - (b.price || Infinity);
      });
      itemQuotes[item][leg.providerId] = sorted[0];
    }
  }

  const singleStoreTotals = [];
  for (const [storeId, meta] of storeMeta.entries()) {
    const picked = [];
    let missing = 0;
    let subtotal = 0;
    for (const item of items) {
      const offer = itemQuotes[item]?.[storeId];
      if (!offer) { missing += 1; continue; }
      picked.push({ item, offer });
      subtotal += Number(offer.price || 0);
    }
    if (missing === 0 && picked.length > 0) {
      const fees = calculateStoreFees(subtotal, meta.feeModel);
      singleStoreTotals.push({
        storeId,
        name: meta.name,
        url: meta.url,
        subtotal: Math.round(subtotal * 100) / 100,
        ...fees,
        items: picked,
      });
    }
  }
  singleStoreTotals.sort((a, b) => a.landedTotal - b.landedTotal);
  const bestSingle = singleStoreTotals[0] || null;

  const splitByStore = new Map();
  let splitMissing = 0;
  for (const item of items) {
    const offers = Object.entries(itemQuotes[item] || {});
    if (offers.length === 0) { splitMissing += 1; continue; }
    offers.sort((a, b) => Number(a[1].price || Infinity) - Number(b[1].price || Infinity));
    const [storeId, offer] = offers[0];
    if (!splitByStore.has(storeId)) splitByStore.set(storeId, []);
    splitByStore.get(storeId).push({ item, offer });
  }

  let splitTotal = null;
  if (splitMissing === 0 && splitByStore.size > 0) {
    let subtotal = 0;
    let totalFees = 0;
    const stores = [];
    for (const [storeId, picked] of splitByStore.entries()) {
      const meta = storeMeta.get(storeId);
      const stSub = picked.reduce((acc, x) => acc + Number(x.offer.price || 0), 0);
      const fees = calculateStoreFees(stSub, meta?.feeModel);
      subtotal += stSub;
      totalFees += fees.totalFees;
      stores.push({ storeId, name: meta?.name || storeId, url: meta?.url, subtotal: stSub, ...fees, items: picked });
    }
    splitTotal = {
      storeCount: stores.length,
      subtotal: Math.round(subtotal * 100) / 100,
      totalFees: Math.round(totalFees * 100) / 100,
      landedTotal: Math.round((subtotal + totalFees) * 100) / 100,
      stores,
    };
  }

  let recommendation = 'insufficient_data';
  let netSavings = 0;
  if (bestSingle && splitTotal && splitTotal.storeCount > 1) {
    netSavings = Math.round((bestSingle.landedTotal - splitTotal.landedTotal) * 100) / 100;
    recommendation = netSavings > tapThreshold ? 'split' : 'single';
  } else if (bestSingle) {
    recommendation = 'single';
  } else if (splitTotal) {
    recommendation = 'split';
  }

  return { recommendation, netSavings, tapThreshold, bestSingle, splitTotal, singleStoreTotals };
}

export async function orchestrateCommerce(opts = {}, deps = {}) {
  const config = deps.config || loadRegionsConfig(opts.configPath);
  const mode = opts.mode || 'quick';
  const items = Array.isArray(opts.items)
    ? opts.items.map(s => String(s).trim()).filter(Boolean)
    : opts.items
      ? String(opts.items).split(',').map(s => s.trim()).filter(Boolean)
      : (opts.query ? [String(opts.query).trim()] : []);

  if (items.length === 0) {
    throw new Error('Provide at least one item or query');
  }

  const location = resolveGeography(opts, config);
  const providers = selectProviders(location.country, mode, opts.stores || 'auto', config);
  const parallel = Number(opts.parallel || 4);

  const legResultsByItem = {};
  for (const item of items) {
    const tasks = providers.map(provider => () => executeProviderLeg(provider, item, location, opts, deps));
    const settled = await runWithConcurrency(tasks, parallel);
    legResultsByItem[item] = settled.map((s, idx) =>
      s.status === 'fulfilled'
        ? s.value
        : {
            providerId: providers[idx].id,
            name: providers[idx].name,
            routeUsed: 'none',
            status: 'error',
            reason: s.reason?.message || String(s.reason),
            url: buildSearchUrl(providers[idx].searchUrl, item, location.city),
            items: [],
          }
    );
  }

  const basket = optimizeBasket(items, legResultsByItem, {
    splitTapThreshold: opts.splitTapThreshold ?? DEFAULT_SPLIT_TAP_THRESHOLD,
  });

  return {
    mode,
    items,
    location,
    providersQueried: providers.map(p => p.id),
    dryRun: Boolean(opts.dryRun),
    at: new Date().toISOString(),
    legs: legResultsByItem,
    basket,
  };
}

export function buildOperationKey({ site = '', summary = '', date = '', amount = '' } = {}) {
  const effectiveDate = String(date || new Date().toISOString().slice(0, 10)).trim();
  const payload = [
    String(site || '').trim().toLowerCase(),
    String(summary || '').trim().toLowerCase().replace(/\s+/g, ' '),
    effectiveDate,
    String(amount || '').trim().toLowerCase().replace(/\s+/g, ''),
  ].join('|');
  return `op_${crypto.createHash('sha256').update(payload).digest('hex').slice(0, 24)}`;
}

/**
 * Optional webhook notifier for flagged spend approvals or staged COD/checkout handoff links.
 * Caller supplies webhookUrl (or COMMERCE_APPROVAL_WEBHOOK). No hosted service is bundled.
 */
export function createApprovalNotifier({ webhookUrl = process.env.COMMERCE_APPROVAL_WEBHOOK || '', fetchImpl = fetch } = {}) {
  return {
    configured: Boolean(webhookUrl),
    async send(payload) {
      if (!webhookUrl) {
        return { delivered: false, reason: 'approval_webhook_not_configured', payload };
      }
      if (!/^https:\/\//i.test(webhookUrl)) {
        throw new Error('Approval webhook must use https://');
      }
      const res = await fetchImpl(webhookUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      return { delivered: res.ok, status: res.status };
    },
  };
}
