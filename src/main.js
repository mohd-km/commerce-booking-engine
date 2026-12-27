import './section-nav.js';
import { CATEGORIES, SAMPLE_ITEMS, buildReviewCard, createRepository, dryRunAll, promptSlice, resolvePreferences, setPreference } from '../lib/preferences.js';
import './topbar.css';
import './styles.css';
import { stores, products, compareBasket, evaluateMandate, scenarios, bookingSteps, slots, newBooking, bookingTransition, traceRegions, traceModes, simulateParallelTrace } from './engine.js';

const byId = id => document.getElementById(id);
const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const money = value => currency.format(value);
const catalog = byId('catalog');
const comparison = byId('comparison');
const peakToggle = byId('peak');
const quantities = products.map(() => 1);
const feeBreakdown = cart => `Delivery ${money(cart.delivery)} · Handling ${money(cart.handling)} · Surge ${money(cart.surge)}`;

catalog.innerHTML = `
  <table class="catalog-table" aria-label="Sample prices per pack and basket quantities">
    <thead><tr><th scope="col">Item</th>${stores.map(store => `<th scope="col" aria-label="${store.name}"><span class="store-full">${store.name}</span><span class="store-short" aria-hidden="true">${store.name.split(' ')[0]}</span></th>`).join('')}<th scope="col">Qty</th></tr></thead>
    <tbody>${products.map((item, index) => `<tr>
      <th scope="row">${item.name}<small>${item.size}</small></th>
      ${stores.map(store => `<td>${money(store.prices[index])}</td>`).join('')}
      <td><div class="qty">
        <button type="button" data-item="${index}" data-change="-1" aria-label="Remove one ${item.name}">−</button>
        <output aria-label="${item.name} quantity">1</output>
        <button type="button" data-item="${index}" data-change="1" aria-label="Add one ${item.name}">+</button>
      </div></td>
    </tr>`).join('')}</tbody>
  </table>`;

function renderBasket() {
  const { singles, single, split, best } = compareBasket(quantities, peakToggle.checked);
  for (const [index, row] of [...catalog.querySelectorAll('tbody tr')].entries()) {
    row.querySelector('output').value = quantities[index];
    row.querySelector('[data-change="-1"]').disabled = quantities[index] === 0;
    row.querySelector('[data-change="1"]').disabled = quantities[index] === 4;
  }
  if (!best.total) {
    comparison.innerHTML = '<p class="finding">Add an item to compare totals.</p>';
    return;
  }
  const max = Math.max(...singles.map(plan => plan.total), split?.total ?? 0);
  const rows = [...singles.map(plan => ({ name: plan.carts[0].store.name, plan })), { name: 'Best split cart', plan: split }];
  const savings = split ? single.total - split.total : 0;
  let finding = 'A split needs at least two units.';
  if (split) {
    if (savings > 0) finding = `Save ${money(savings)} by using ${split.carts.length} stores.`;
    else if (savings < 0) finding = `One cart saves ${money(-savings)} over the best split.`;
    else finding = 'Both plans cost the same. One cart needs fewer checkouts.';
  }
  comparison.innerHTML = `
    <div class="price-key" aria-hidden="true"><span><span class="swatch"></span>Items</span><span><span class="swatch fees"></span>Fees</span></div>
    ${rows.map(({ name, plan }) => plan ? `<div class="price-row">
      <span>${name}${plan === single ? ' · best single' : ''}</span><strong>${money(plan.total)}</strong>
      <div class="meter" aria-hidden="true"><span class="meter-items" style="width:${plan.items / max * 100}%"></span><span class="meter-fees" style="width:${(plan.total - plan.items) / max * 100}%"></span></div>
      <small>${plan === split ? `Items ${money(plan.items)} · Fees ${money(plan.total - plan.items)}` : feeBreakdown(plan.carts[0])}</small>
    </div>` : `<div class="price-row"><span>${name}</span><strong>Unavailable</strong></div>`).join('')}
    <p class="finding" data-savings="${savings}">${finding}</p>
    <h4>Cheapest plan · ${money(best.total)}</h4>
    <ul class="ledger">${best.carts.map(cart => `<li>
      <div class="ledger-heading"><strong>${cart.store.name}</strong><strong>${money(cart.total)}</strong></div>
      <p>${cart.quantities.flatMap((qty, index) => qty ? [`${qty} × ${products[index].name}`] : []).join(' · ')}</p>
      <p>${feeBreakdown(cart)}</p>
    </li>`).join('')}</ul>
    ${split && split !== best ? `<details><summary>See the best split’s stores and fees</summary>
      <ul class="ledger">${split.carts.map(cart => `<li><div class="ledger-heading"><strong>${cart.store.name}</strong><strong>${money(cart.total)}</strong></div>
        <p>${cart.quantities.flatMap((qty, index) => qty ? [`${qty} × ${products[index].name}`] : []).join(' · ')}</p>
        <p>${feeBreakdown(cart)}</p></li>`).join('')}</ul></details>` : ''}`;
}

catalog.addEventListener('click', event => {
  const button = event.target.closest('button[data-item]');
  if (!button) return;
  quantities[Number(button.dataset.item)] += Number(button.dataset.change);
  renderBasket();
});
peakToggle.addEventListener('change', renderBasket);
renderBasket();

const rulesForm = byId('rules');
const scenarioPicker = byId('scenario');
const decision = byId('decision');
const categories = { groceries: 'allow', travel: 'flag', events: 'block' };
const verdictLabels = { allow: 'Allow', flag: 'Flag', block: 'Block' };
byId('categories').innerHTML = Object.entries(categories).map(([name, initial]) => `<label class="category">${name}
  <select name="${name}">${Object.entries(verdictLabels).map(([value, label]) => `<option value="${value}" ${value === initial ? 'selected' : ''}>${label}</option>`).join('')}</select>
</label>`).join('');
scenarioPicker.innerHTML = scenarios.map((scenario, i) => `<option value="${i}">${scenario.name}</option>`).join('');

function showRequest() {
  const request = scenarios[Number(scenarioPicker.value)];
  decision.innerHTML = `<p class="note">Quote ${money(request.quote)} · Reference ${money(request.reference)} · ${request.category}${request.duplicateAge === undefined ? '' : ` · Previous order ${request.duplicateAge} min ago`}</p>`;
}

function runGate() {
  showRequest();
  const values = new FormData(rulesForm);
  const cap = Number(values.get('cap'));
  const spikeLimit = Number(values.get('spike'));
  const duplicateWindow = Number(values.get('duplicateWindow'));
  const categoryRules = Object.fromEntries(Object.keys(categories).map(name => [name, values.get(name)]));
  const request = scenarios[Number(scenarioPicker.value)];
  const { verdict, checks, spike } = evaluateMandate(
    { cap, spike: spikeLimit, duplicateWindow, categories: categoryRules }, request);
  const observations = [
    `${money(request.quote)} / ${money(cap)} cap`,
    `${request.category} · ${verdictLabels[categoryRules[request.category]]}`,
    `+${Math.round(spike)}% observed / ${spikeLimit}% limit`,
    request.duplicateAge === undefined ? 'No matching order' : `${request.duplicateAge} min ago / ${duplicateWindow ? `${duplicateWindow} min window` : 'disabled'}`,
  ];
  const descriptions = { allow: 'Within mandate', flag: 'Needs approval', block: 'Execution stopped' };
  decision.insertAdjacentHTML('beforeend', `
    <p class="decision-summary finding" data-verdict="${verdict}"><strong>${verdictLabels[verdict]}</strong> · ${descriptions[verdict]}</p>
    <dl class="trace">${checks.map(({ rule, level }, i) => `<div><dt>${rule} · ${verdictLabels[level]}</dt><dd>${observations[i]}</dd></div>`).join('')}</dl>`);
}

rulesForm.addEventListener('submit', event => {
  event.preventDefault();
  runGate();
});
rulesForm.addEventListener('input', showRequest);
scenarioPicker.addEventListener('change', showRequest);
runGate();

const storageKey = 'commerce-booking-checkpoint-v1';
const slotPicker = byId('slot');
const advance = byId('advance');
const pause = byId('pause');
const loseReply = byId('lose-reply');
const storageNote = byId('storage-note');
slotPicker.innerHTML = slots.map((slot, i) => `<option value="${i}">${slot}</option>`).join('');
let state = newBooking();
let localOnly = false;
let busy = false;

function loadCheckpoint() {
  const saved = JSON.parse(localStorage.getItem(storageKey) || 'null');
  if (saved && /^[a-f0-9-]{36}$/.test(saved.id) && Number.isInteger(saved.step)
      && saved.step >= 0 && saved.step <= bookingSteps.length && Number.isInteger(saved.slot)
      && saved.slot >= 0 && saved.slot < slots.length && ['ready', 'paused', 'uncertain'].includes(saved.mode)
      && Number.isInteger(saved.attempts) && Array.isArray(saved.events)
      && saved.events.every(event => typeof event === 'string')
      && (saved.receipt === null || /^RES-[0-9A-F]{8}$/.test(saved.receipt))) return saved;
  return null;
}

function readCheckpoint() {
  try {
    return loadCheckpoint();
  } catch {
    return null;
  }
}

function renderBooking() {
  const { id, slot, step, mode, attempts, receipt, events } = state;
  const done = step === bookingSteps.length;
  const labels = ['Find slot', 'Hold slot', 'Confirm', 'Read receipt'];
  const modeName = done ? 'Complete' : { ready: step ? 'In progress' : 'Ready', paused: 'Paused', uncertain: 'Reply lost' }[mode];
  slotPicker.value = slot;
  slotPicker.disabled = step > 0 || busy;
  pause.disabled = busy || mode !== 'ready' || step === 0 || done;
  advance.disabled = busy || done;
  advance.textContent = done ? 'Complete' : mode === 'ready' ? labels[step] : 'Resume';
  loseReply.disabled = busy || step > 2 || mode !== 'ready';
  byId('reset').disabled = busy || (step === 0 && slot === 0);
  byId('steps').innerHTML = bookingSteps.map((label, index) => {
    const status = index < step ? 'done' : index === step ? 'next' : 'waiting';
    const text = status === 'next' && mode === 'uncertain' ? 'Check existing reservation'
      : { done: 'Complete', next: 'Next', waiting: 'Pending' }[status];
    return `<li data-state="${status}" ${status === 'next' ? 'aria-current="step"' : ''}>${label}<small>${text}</small></li>`;
  }).join('');
  byId('checkpoint').innerHTML = `
    <p class="finding" data-booking-mode="${modeName}"><strong>${modeName}</strong> · ${step} of ${bookingSteps.length} steps recorded</p>
    <dl class="checkpoint-list">
      <div><dt>Booking key</dt><dd>${id.slice(0, 8).toUpperCase()}</dd></div>
      <div><dt>Remaining steps</dt><dd>${done ? 'None' : bookingSteps.slice(step).join(' → ')}</dd></div>
      <div><dt>Confirmation attempts</dt><dd data-attempts="${attempts}">${attempts}</dd></div>
      <div><dt>Reservation receipt</dt><dd>${mode === 'uncertain' ? 'Awaiting lookup' : receipt ?? 'Pending'}</dd></div>
    </dl>`;
  const activity = events.length ? events : ['Workflow ready.'];
  byId('booking-log').replaceChildren(...activity.map(event => {
    const entry = document.createElement('li');
    entry.textContent = event;
    return entry;
  }));
  storageNote.textContent = localOnly ? 'Storage is unavailable. This checkpoint lasts until the page closes.' : 'The checkpoint survives a reload in this browser.';
}

state = readCheckpoint() ?? state;
renderBooking();

async function changeBooking(action, options = {}) {
  if (busy) return;
  const displayed = state;
  busy = true;
  renderBooking();
  try {
    function apply() {
      const current = localOnly ? displayed : readCheckpoint() ?? displayed;
      const isStale = JSON.stringify(current) !== JSON.stringify(displayed);
      const next = isStale ? current : action === 'reset' ? newBooking() : bookingTransition(current, action, options);
      try {
        localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        localOnly = true;
      }
      state = next;
    }
    if (navigator.locks) await navigator.locks.request(storageKey, apply);
    else apply();
  } finally {
    busy = false;
    renderBooking();
  }
}

advance.addEventListener('click', () => changeBooking(state.mode === 'ready' ? 'advance' : 'resume', { loseReply: loseReply.checked }));
pause.addEventListener('click', () => changeBooking('pause'));
byId('reset').addEventListener('click', () => {
  loseReply.checked = false;
  changeBooking('reset');
});
slotPicker.addEventListener('change', () => changeBooking('slot', { slot: Number(slotPicker.value) }));
window.addEventListener('storage', event => {
  if (event.key === storageKey && !localOnly) {
    state = readCheckpoint() ?? newBooking();
    renderBooking();
  }
});

const traceRegion = byId('trace-region');
const traceMode = byId('trace-mode');
const faultParkMcp = byId('fault-park-mcp');
const faultLogin = byId('fault-login');
const faultTimeout = byId('fault-timeout');
const traceOutput = byId('trace-output');

traceRegion.innerHTML = traceRegions.map(r => `<option value="${r.code}">${r.name} (${r.city} · ${r.currency})</option>`).join('');
traceMode.innerHTML = traceModes.map(m => `<option value="${m.id}">${m.label}</option>`).join('');

function renderTrace() {
  const result = simulateParallelTrace({
    regionCode: traceRegion.value,
    mode: traceMode.value,
    parkPrimaryMcp: faultParkMcp.checked,
    simulateLoginWall: faultLogin.checked,
    simulateTimeout: faultTimeout.checked,
  });
  const statusLabels = {
    ready: 'Ready',
    blocked: 'Policy blocked',
    login_wall: 'Login wall',
    timeout: 'Timed out',
  };
  traceOutput.innerHTML = `
    <p class="note">Destination verified: <strong>${result.location}</strong></p>
    <dl class="trace">${result.legs.map(leg => `<div>
      <dt>${leg.name} · ${statusLabels[leg.status] || leg.status}</dt>
      <dd>${leg.route} · ${leg.detail}</dd>
    </div>`).join('')}</dl>
    <p class="finding">${result.handoff}</p>`;
}

for (const el of [traceRegion, traceMode, faultParkMcp, faultLogin, faultTimeout]) {
  el.addEventListener('change', renderTrace);
}
renderTrace();

const tabs = [...document.querySelectorAll('.prototype-tabs [role="tab"]')];

function selectDemo(tab, remember = false) {
  for (const candidate of tabs) {
    const active = candidate === tab;
    candidate.setAttribute('aria-selected', String(active));
    candidate.tabIndex = active ? 0 : -1;
    byId(candidate.getAttribute('aria-controls')).hidden = !active;
  }
  if (remember) history.replaceState(null, '', '#' + tab.getAttribute('aria-controls'));
}

for (const [index, tab] of tabs.entries()) {
  tab.addEventListener('click', () => selectDemo(tab, true));
  tab.addEventListener('keydown', event => {
    const offsets = { ArrowLeft: -1, ArrowRight: 1 };
    const next = event.key === 'Home' ? tabs[0] : event.key === 'End' ? tabs.at(-1)
      : offsets[event.key] ? tabs[(index + offsets[event.key] + tabs.length) % tabs.length] : null;
    if (!next) return;
    event.preventDefault();
    selectDemo(next, true);
    next.focus();
  });
}

function syncDemoHash() {
  const match = tabs.find(tab => tab.getAttribute('aria-controls') === location.hash.slice(1));
  if (match) {
    selectDemo(match);
    requestAnimationFrame(() => byId(match.getAttribute('aria-controls')).scrollIntoView());
  }
}
window.addEventListener('hashchange', syncDemoHash);
syncDemoHash();

const copy = byId('copy-quickstart');
if (navigator.clipboard) {
  copy.hidden = false;
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(byId('quickstart').textContent);
      byId('copy-status').textContent = 'Commands copied.';
    } catch {
      byId('copy-status').textContent = 'Select the commands to copy them.';
    }
  });
}

// Preferences: saved per category, with this-order overrides, a short agent note and a zero-spend review card.
const prefCategory = byId('prefs-category');
const prefKey = byId('prefs-key');
const prefValue = byId('prefs-value');
const prefKeys = ['delivery', 'budget_style', 'brand', 'diet', 'seat', 'party_size', 'language'];
const prefLabels = { delivery: 'Delivery window', budget_style: 'Budget style', brand: 'Preferred brand', diet: 'Diet', seat: 'Seat or table', party_size: 'Party size', language: 'Language' };
let prefRepo = setPreference(setPreference(setPreference(createRepository(), null, 'language', 'English'), 'groceries', 'delivery', 'Morning'), 'dining', 'diet', 'Vegetarian');
let prefRequest = {};
const tierLabels = { request: 'This order', category: 'Category', global: 'Everything' };
const escapeHtml = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
prefCategory.innerHTML = CATEGORIES.map(c => `<option value="${c}">${c[0].toUpperCase() + c.slice(1)}</option>`).join('');
prefKey.innerHTML = prefKeys.map(k => `<option value="${k}">${prefLabels[k]}</option>`).join('');

function renderPrefs() {
  const category = prefCategory.value;
  const request = prefRequest[category] || {};
  const resolved = resolvePreferences(prefRepo, category, request);
  const rows = Object.entries(resolved);
  byId('prefs-table').innerHTML = rows.length
    ? `<table class="catalog-table" aria-label="Saved preferences"><thead><tr><th>Preference</th><th>Value</th><th>Saved at</th></tr></thead><tbody>${rows.map(([key, entry]) => `<tr><td>${escapeHtml(prefLabels[key] || key)}</td><td>${escapeHtml(entry.value)}</td><td><span class="tier tier-${entry.tier}">${tierLabels[entry.tier]}</span></td></tr>`).join('')}</tbody></table>`
    : '<p class="note">Nothing saved for this category yet.</p>';
  const { slice, bytes } = promptSlice(prefRepo, category, request);
  byId('prefs-slice').textContent = slice;
  byId('prefs-bytes').textContent = `${bytes} bytes, under the 500 byte limit.`;
  const card = buildReviewCard({ repo: prefRepo, category, items: SAMPLE_ITEMS[category], request });
  const formatter = value => money(value / 100);
  byId('prefs-card').innerHTML = `<div class="review-card ${card.status === 'review_required' ? 'is-review' : 'is-blocked'}">
    <div class="review-head"><strong>${card.status === 'review_required' ? 'Ready for your review' : 'Stopped: over the spending cap'}</strong><span>${formatter(card.total_minor)} of ${formatter(card.cap_minor)} cap</span></div>
    <ul class="review-lines">${card.lines.map(l => `<li><span>${escapeHtml(l.name)} x ${l.qty}</span><span>${formatter(l.line_minor)}</span></li>`).join('')}</ul>
    <ul class="review-gates">${card.gates.map(g => `<li>${g.pass ? 'Passed' : 'Needs you'}: ${escapeHtml(g.name)}${g.note ? ` (${escapeHtml(g.note)})` : ''}</li>`).join('')}</ul>
    <p class="note">Spent so far: ${formatter(card.spend_minor)}. Checkout opens as a link and never submits on its own.</p></div>`;
}

function savePref(scope) {
  const value = prefValue.value.trim();
  if (!value) { prefValue.focus(); return; }
  const category = prefCategory.value;
  if (scope === 'request') prefRequest = { ...prefRequest, [category]: { ...(prefRequest[category] || {}), [prefKey.value]: value } };
  else prefRepo = setPreference(prefRepo, scope === 'global' ? null : category, prefKey.value, value);
  prefValue.value = '';
  renderPrefs();
}

prefCategory.addEventListener('change', renderPrefs);
byId('prefs-save-category').addEventListener('click', () => savePref('category'));
byId('prefs-save-global').addEventListener('click', () => savePref('global'));
byId('prefs-save-request').addEventListener('click', () => savePref('request'));
prefValue.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); savePref('category'); } });
byId('prefs-verify').addEventListener('click', () => {
  const result = dryRunAll(prefRepo, { request: prefRequest });
  byId('prefs-verify-output').innerHTML = `<p class="note">${result.ok ? 'All seven categories passed' : 'A category failed'}. Total spent: ${money(result.spent_minor / 100)}.</p>
    <table class="catalog-table" aria-label="Zero-spend check results"><thead><tr><th>Category</th><th>Review card</th><th>Spent</th><th>Agent note</th><th>Result</th></tr></thead><tbody>${result.rows.map(r => `<tr><td>${escapeHtml(r.category)}</td><td>${r.status === 'review_required' ? 'Ready' : 'Over cap'}</td><td>${money(r.spend_minor / 100)}</td><td>${r.slice_bytes} B</td><td>${r.ok ? 'Pass' : 'Fail'}</td></tr>`).join('')}</tbody></table>`;
});
renderPrefs();
