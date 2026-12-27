// Universal web preference repository (web_state.json, version 3).
// Pure functions only, so the same code runs in Node, in the CLI and in the browser showcase.
// Preferences are kept apart from the spending ledger: this file never stores amounts spent or balances.

export const WEB_STATE_VERSION = 3;
export const CATEGORIES = ['groceries', 'dining', 'flights', 'stays', 'rides', 'shopping', 'services'];
export const TIERS = ['request', 'category', 'global'];
export const SLICE_LIMIT_BYTES = 500;
const VALUE_LIMIT = 40;
const LEDGER_KEYS = /^(spent|spend|ledger|balance|expense|expenses|paid|total_spent|amount_spent|transactions)/i;

const byteLength = text => new TextEncoder().encode(text).length;
const clean = value => String(value ?? '').trim().slice(0, VALUE_LIMIT);

export function createRepository() {
  return {
    version: WEB_STATE_VERSION,
    global: {},
    categories: Object.fromEntries(CATEGORIES.map(category => [category, {}])),
  };
}

function assertCategory(category) {
  if (!CATEGORIES.includes(category)) throw Error(`Unknown category "${category}". Use one of: ${CATEGORIES.join(', ')}.`);
}

function assertPreferenceKey(key) {
  if (!/^[a-z][a-z0-9_]{0,31}$/.test(key)) throw Error('Preference keys use lowercase letters, digits and underscores (up to 32 characters).');
  if (LEDGER_KEYS.test(key)) throw Error(`"${key}" belongs in the expense ledger, not in preferences.`);
}

// Returns a new repository with one preference saved. `category` null saves a global default.
export function setPreference(repo, category, key, value) {
  assertPreferenceKey(key);
  const next = { ...repo, global: { ...repo.global }, categories: { ...repo.categories } };
  if (category === null || category === 'global') {
    next.global[key] = clean(value);
  } else {
    assertCategory(category);
    next.categories[category] = { ...(repo.categories[category] || {}), [key]: clean(value) };
  }
  return next;
}

export function removePreference(repo, category, key) {
  const next = { ...repo, global: { ...repo.global }, categories: { ...repo.categories } };
  if (category === null || category === 'global') {
    delete next.global[key];
  } else {
    assertCategory(category);
    next.categories[category] = { ...(repo.categories[category] || {}) };
    delete next.categories[category][key];
  }
  return next;
}

// Three tiers, highest first: this order (request), the category, then global defaults.
export function resolvePreferences(repo, category, request = {}) {
  assertCategory(category);
  const merged = {};
  for (const [key, value] of Object.entries(repo.global || {})) merged[key] = { value, tier: 'global' };
  for (const [key, value] of Object.entries((repo.categories || {})[category] || {})) merged[key] = { value, tier: 'category' };
  for (const [key, value] of Object.entries(request || {})) {
    if (String(value ?? '').trim()) merged[key] = { value: clean(value), tier: 'request' };
  }
  return merged;
}

// A compact slice for an agent prompt. Always under 500 bytes: global keys are dropped first, then category keys.
// Request overrides are never dropped.
export function promptSlice(repo, category, request = {}) {
  const resolved = resolvePreferences(repo, category, request);
  const order = { global: 0, category: 1, request: 2 };
  const entries = Object.entries(resolved).sort((a, b) => order[a[1].tier] - order[b[1].tier] || a[0].localeCompare(b[0]));
  const render = list => JSON.stringify({ c: category, p: Object.fromEntries(list.sort((a, b) => a[0].localeCompare(b[0])).map(([k, v]) => [k, v.value])) });
  let kept = entries;
  while (kept.length > 0 && byteLength(render([...kept])) >= SLICE_LIMIT_BYTES) kept = kept.slice(1);
  const slice = render([...kept]);
  return { slice, bytes: byteLength(slice), dropped: entries.length - kept.length };
}

// Upgrade older files. Version 2 kept `defaults` and `prefs`; any ledger-style fields are returned separately.
export function migrateRepository(raw) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const moved = [];
  const repo = createRepository();
  const take = (target, source) => {
    for (const [key, value] of Object.entries(source || {})) {
      if (LEDGER_KEYS.test(key)) { moved.push(key); continue; }
      if (typeof value === 'object' && value !== null) continue;
      target[key] = clean(value);
    }
  };
  if (input.version === WEB_STATE_VERSION) {
    take(repo.global, input.global);
    for (const category of CATEGORIES) take(repo.categories[category], (input.categories || {})[category]);
  } else {
    take(repo.global, input.defaults);
    for (const category of CATEGORIES) take(repo.categories[category], (input.prefs || {})[category]);
  }
  return { repo, movedToLedger: moved };
}

export const SAMPLE_ITEMS = {
  groceries: [{ name: 'Milk 1 L', price_minor: 6800, qty: 2 }, { name: 'Rice 5 kg', price_minor: 32500, qty: 1 }],
  dining: [{ name: 'Table for two, 20:00', price_minor: 0, qty: 1 }, { name: 'Booking deposit', price_minor: 20000, qty: 1 }],
  flights: [{ name: 'Sample route, economy', price_minor: 485000, qty: 1 }],
  stays: [{ name: 'Two nights, city hotel', price_minor: 640000, qty: 1 }],
  rides: [{ name: 'Airport transfer', price_minor: 89000, qty: 1 }],
  shopping: [{ name: 'Desk lamp', price_minor: 129900, qty: 1 }],
  services: [{ name: 'Home cleaning, 3 hours', price_minor: 75000, qty: 1 }],
};

// A structured card the owner reviews before any checkout. Building one never spends money.
export function buildReviewCard({ repo, category, items, request = {}, currency = 'INR', cap_minor = 500000 }) {
  assertCategory(category);
  const lines = (items || []).map(item => ({
    name: String(item.name),
    qty: Number(item.qty) || 1,
    unit_minor: Number(item.price_minor) || 0,
    line_minor: (Number(item.price_minor) || 0) * (Number(item.qty) || 1),
  }));
  const total_minor = lines.reduce((sum, line) => sum + line.line_minor, 0);
  const overCap = total_minor > cap_minor;
  const resolved = resolvePreferences(repo, category, request);
  return {
    category,
    status: overCap ? 'blocked_over_cap' : 'review_required',
    currency,
    lines,
    total_minor,
    cap_minor,
    preferences_applied: Object.entries(resolved).map(([key, entry]) => ({ key, value: entry.value, tier: entry.tier })),
    gates: [
      { name: 'Spending cap', pass: !overCap },
      { name: 'Owner review', pass: false, note: 'Waiting for your approval' },
      { name: 'Automatic submit', pass: true, note: 'Off: checkout opens as a link' },
    ],
    auto_submit: false,
    spend_minor: 0,
  };
}

// Zero-spend dry run across every category. Fails if any card could spend, auto-submit or overflow the slice.
export function dryRunAll(repo, { cap_minor = 500000, request = {} } = {}) {
  const rows = CATEGORIES.map(category => {
    const card = buildReviewCard({ repo, category, items: SAMPLE_ITEMS[category], request: request[category] || {}, cap_minor });
    const slice = promptSlice(repo, category, request[category] || {});
    const ok = card.spend_minor === 0 && card.auto_submit === false && slice.bytes < SLICE_LIMIT_BYTES && card.gates.some(gate => gate.name === 'Owner review' && !gate.pass);
    return { category, status: card.status, total_minor: card.total_minor, spend_minor: card.spend_minor, slice_bytes: slice.bytes, ok };
  });
  return { ok: rows.every(row => row.ok), spent_minor: rows.reduce((sum, row) => sum + row.spend_minor, 0), rows };
}
