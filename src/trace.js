import { products } from './engine.js';
import { decide, defaults, getRoute, inspectCalls, money, priceQuotes, reserveConfirmation } from './trace-model.js';

const byId = id => document.getElementById(`trace-${id}`);
const form = byId('form');
const controls = {
  intent: byId('intent'), fees: byId('fees'), cap: byId('cap'), spike: byId('spike'), window: byId('window'),
};
const stageNames = ['routing', 'quotes', 'gate', 'handoff'];
const stages = stageNames.map(name => byId(`${name}-stage`));
const faults = [...byId('faults').querySelectorAll('[data-fault]')];
const storageKey = 'commerce-agent-trace-v2';
const lastStage = stages.length - 1;
let config = structuredClone(defaults);
let reached = -1;
let checkpoint = null;
let timer = null;
let quoteRevision = 0;
let canStore = true;

byId('items').innerHTML = products.map(({ name, size }, index) => `
  <label class="trace-item" for="trace-item-${index}">
    <span>${name} <small>${size}</small></span>
    <select id="trace-item-${index}">
      <option value="0">Off</option>
      <option value="1">1</option><option value="2">2</option><option value="3">3</option><option value="4">4</option>
    </select>
  </label>
`).join('');
const quantities = products.map((_, index) => byId(`item-${index}`));

try {
  const saved = JSON.parse(sessionStorage.getItem(storageKey));
  if (saved?.checkpoint && typeof saved.checkpoint.operation_key === 'string'
    && ['waiting', 'interrupted', 'resumed', 'paid'].includes(saved.checkpoint.phase)
    && saved.checkpoint.confirmation_attempts === 1) {
    config = saved.config;
    checkpoint = saved.checkpoint;
    reached = lastStage;
  }
} catch {
  // A stale or inaccessible checkpoint leaves the trace ready for a new run.
}

function save() {
  try {
    if (checkpoint) sessionStorage.setItem(storageKey, JSON.stringify({ config, checkpoint }));
    else sessionStorage.removeItem(storageKey);
    return true;
  } catch {
    canStore = false;
    return false;
  }
}

function syncControls() {
  controls.intent.value = config.intent;
  controls.fees.value = config.peak ? 'peak' : 'standard';
  for (const field of ['cap', 'spike', 'window']) controls[field].value = config[field];
  quantities.forEach((select, index) => { select.value = config.quantities[index]; });
}

function setStage(index, status, description, data, tone = '') {
  const stage = stages[index];
  const badge = stage.querySelector('summary span');
  badge.className = 'trace-status';
  badge.dataset.tone = tone;
  badge.textContent = status;
  stage.querySelector('p').textContent = description;
  const json = stage.querySelector('pre');
  json.hidden = data === undefined;
  json.textContent = data === undefined ? '' : JSON.stringify(data, null, 2);
}

function showQuotes(quotes) {
  const max = Math.max(1, ...quotes.plans.map(plan => plan?.total ?? 0));
  const groceries = config.intent === 'groceries';
  const labels = groceries ? ['Best single store', 'Best split cart'] : quotes.plans.map(plan => plan.label);
  byId('quotes').innerHTML = `
    <div class="trace-prices">${quotes.plans.map((plan, index) => `
      <div class="trace-price">
        <div><strong>${labels[index]}</strong><strong>${plan ? money(plan.total) : '—'}</strong></div>
        ${plan ? `<div class="trace-meter" aria-hidden="true">
          <span style="width:${plan.items / max * 100}%"></span>
          <span style="width:${plan.fees / max * 100}%"></span>
        </div><p>${money(plan.items)} ${groceries ? 'items' : 'base'} + ${money(plan.fees)} fees</p>`
        : `<p>${index ? 'Needs at least two units.' : 'Enable an item to compare.'}</p>`}
      </div>`).join('')}</div>
    ${quoteNote(quotes, groceries)}
  `;
}

function quoteNote(quotes, groceries) {
  const [first, second] = quotes.plans;
  if (!first) return '';
  const difference = second ? first.total - second.total : 0;
  const saving = difference ? `${difference > 0 ? second.label : first.label} saves ${money(Math.abs(difference))}.`
    : second ? 'Totals tie.' : '';
  const injected = quotes.surpriseFee ? ` ${money(quotes.surpriseFee)} injected once per plan.` : '';
  const scope = groceries ? '' : ' One booking per quote.';
  return `<p class="trace-note">${saving}${injected}${scope}</p>`;
}

function renderRecovery(gate) {
  const card = byId('recovery');
  card.hidden = !checkpoint;
  if (!checkpoint) {
    if (reached === lastStage) setStage(3, 'SKIPPED', gate.reason, {
      status: 'SKIPPED', gate_verdict: gate.verdict, confirmation_attempts: 0,
    });
    return;
  }
  const { phase, retry_clicks: retryClicks, confirmation_attempts: attempts } = checkpoint;
  const paid = phase === 'paid';
  const interrupted = phase === 'interrupted';
  const descriptions = {
    waiting: 'Checkpoint saved. Waiting for the human to pay.',
    interrupted: 'Reloaded the saved checkpoint. Resume to read back the sample provider outcome.',
    resumed: 'Existing unpaid confirmation read back. The operation key was reused.',
    paid: 'Sample payment receipt recorded from human evidence.',
  };
  const description = descriptions[phase];
  setStage(3, paid ? 'PAID' : 'WAITING', description, {
    ...checkpoint, status: paid ? 'PAID' : 'WAITING',
    storage: 'sessionStorage (SQLite checkpoint simulation)',
  }, paid ? 'allow' : 'pause');
  const retryNote = checkpoint.last_retry_decision ? ' Last retry held at the gate.' : '';
  byId('recovery-status').textContent = canStore
    ? description + retryNote : `${description} Browser storage is unavailable.`;
  byId('retry-count').textContent = retryClicks;
  byId('attempt-count').textContent = attempts;
  byId('crash').disabled = paid || interrupted || !canStore;
  byId('retry').disabled = paid;
  byId('resume').disabled = paid || phase === 'resumed';
  byId('paid').disabled = paid || interrupted;
}

let route;
let quotes;
let gate;
let callResults;

function refreshModel() {
  route = getRoute(config.intent);
  quotes = priceQuotes(config);
  gate = decide(config, quotes);
  callResults = null;
  quoteRevision += 1;
  byId('command').textContent = route.command;
  byId('basket').hidden = config.intent !== 'groceries';
  byId('cap-value').textContent = money(config.cap);
  controls.cap.setAttribute('aria-valuetext', money(config.cap));
  faults.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.fault === config.fault)));
  showQuotes(quotes);
  const [badge, reason] = byId('verdict').children;
  badge.textContent = gate.verdict;
  badge.dataset.tone = gate.verdict.toLowerCase();
  reason.textContent = gate.reason;
}

function render() {
  const running = timer !== null;
  byId('run').disabled = running || reached === lastStage;
  byId('step').disabled = running || reached === lastStage;
  byId('progress').textContent = `${running ? 'Running' : reached < 0 ? 'Ready' : 'Trace'} · ${reached + 1} of 4 stages`;
  stages.forEach((stage, index) => {
    const current = index === reached;
    if (current) stage.querySelector('summary').setAttribute('aria-current', 'step');
    else stage.querySelector('summary').removeAttribute('aria-current');
    if (index > reached) setStage(index, 'Queued', 'Advance the trace to inspect this stage.');
  });

  if (reached >= 0) setStage(0, 'Loaded',
    `${route.connectors.length}/${route.baseline.length} fixture connectors loaded · ${route.omittedConnectors} skipped · ${route.savedTokens} schema tokens saved (${route.encoding}).`, route, 'allow');
  if (reached >= 1) {
    setStage(1, 'Compared', callResults?.summary ?? 'Running read-only fixture calls in parallel.', callResults?.data, 'allow');
  }
  if (reached >= 2) setStage(2, gate.verdict, gate.reason, gate, gate.verdict.toLowerCase());
  renderRecovery(gate);
}

function loadCalls() {
  const revision = quoteRevision;
  if (reached < 1 || callResults) return;
  inspectCalls(config, route, quotes).then(calls => {
    if (revision !== quoteRevision) return;
    callResults = {
      summary: calls.length ? `${calls.length} fixture tool calls completed in parallel.` : 'Empty basket. No catalog calls needed.',
      data: { mode: 'fixture', calls, totals_inr: quotes.plans, allocations_checked: quotes.plansChecked },
    };
    render();
  });
}

function stop() {
  clearTimeout(timer);
  timer = null;
}

function advance() {
  reached += 1;
  if (reached === lastStage && gate.verdict === 'ALLOW') {
    checkpoint = reserveConfirmation(`sample-${crypto.randomUUID()}`, gate.total_minor);
    save();
  }
  render();
  loadCalls();
}

function runNext() {
  timer = reached + 1 < lastStage ? setTimeout(runNext, 420) : null;
  advance();
}

function revise(nextConfig, inspectGate = false) {
  stop();
  config = nextConfig;
  checkpoint = null;
  save();
  reached = inspectGate ? 2 : Math.min(reached, 2);
  refreshModel();
  render();
  loadCalls();
}

function onEdit(event) {
  const { target } = event;
  const index = quantities.indexOf(target);
  if (index >= 0) {
    const next = [...config.quantities];
    next[index] = Number(target.value);
    revise({ ...config, quantities: next });
    return;
  }
  const field = Object.keys(controls).find(key => controls[key] === target);
  if (field === 'intent') revise({ ...config, intent: target.value });
  if (field === 'fees') revise({ ...config, peak: target.value === 'peak' });
  if (['cap', 'spike', 'window'].includes(field) && target.validity.valid && target.value !== '') {
    revise({ ...config, [field]: target.valueAsNumber });
  }
}

form.addEventListener('input', onEdit);
for (const field of ['spike', 'window']) {
  controls[field].addEventListener('input', onEdit);
  controls[field].addEventListener('blur', () => { controls[field].value = config[field]; });
}

form.addEventListener('submit', event => {
  event.preventDefault();
  if (reached < lastStage && timer === null) {
    reached = -1;
    runNext();
  }
});
byId('step').addEventListener('click', advance);
byId('reset').addEventListener('click', () => {
  reached = -1;
  stages.forEach(stage => { stage.open = false; });
  revise(structuredClone(defaults));
  syncControls();
});
faults.forEach(button => button.addEventListener('click', () => {
  const fault = button.dataset.fault;
  revise({ ...config, fault: config.fault === fault ? null : fault }, true);
}));

byId('crash').addEventListener('click', () => {
  const previous = checkpoint;
  checkpoint = { ...checkpoint, phase: 'interrupted', sqlite_action_state: 'unknown_effect', evidence: null };
  if (save()) location.reload();
  else {
    checkpoint = previous;
    render();
  }
});
byId('retry').addEventListener('click', () => {
  checkpoint = reserveConfirmation(checkpoint.operation_key, gate.total_minor, checkpoint);
  save();
  render();
});
byId('resume').addEventListener('click', () => {
  checkpoint = { ...checkpoint, phase: 'resumed', sqlite_action_state: 'verified', evidence: 'sample-unpaid-confirmation' };
  save();
  render();
});
byId('paid').addEventListener('click', () => {
  checkpoint = { ...checkpoint, phase: 'paid', sqlite_action_state: 'verified', evidence: 'sample-human-payment-receipt' };
  save();
  render();
});

syncControls();
refreshModel();
render();
loadCalls();
