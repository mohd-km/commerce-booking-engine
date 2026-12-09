import { compareCatalogs } from '../lib/catalog.js';
import { compareBasket, products } from './engine.js';

const command = document.querySelector('#trace-command');
const output = document.querySelector('#trace-output');
const stages = [...document.querySelectorAll('[data-stage]')];
const next = document.querySelector('#trace-next');
const resume = document.querySelector('#trace-resume');
const key = 'commerce-agent-trace-v1';
const lastStage = stages.length - 1;
const cap = 600;
const blocked = id => id === 'duplicate' || id === 'cap';
const money = amount => `₹${amount}`;

let state = null;
let storageAvailable = true;
try {
  const saved = JSON.parse(localStorage.getItem(key));
  if (saved && [...command.options].some(option => option.value === saved.id)
    && Number.isInteger(saved.reached) && saved.reached >= 0 && saved.reached <= lastStage) {
    state = { id: saved.id, reached: saved.reached, reconciled: saved.id === 'flight'
      && saved.reached === lastStage && saved.reconciled === true };
    command.value = state.id;
  }
} catch {
  // A fresh run can still start if storage is unavailable or the sample was reset.
}

let stage = state?.reached ?? -1;
let renderId = 0;

function save() {
  try {
    localStorage.setItem(key, JSON.stringify(state));
  } catch {
    storageAvailable = false;
  }
}

function frame(title, description, body, status = '', tone = '') {
  return `<div class="trace-result-heading"><h3>${title}</h3>
    ${status ? `<span class="trace-status" data-tone="${tone}">${status}</span>` : ''}</div>
    <p>${description}</p>${body}`;
}

function facts(entries) {
  return `<dl class="trace-facts">${entries.map(([label, detail]) =>
    `<div><dt>${label}</dt><dd>${detail}</dd></div>`).join('')}</dl>`;
}

function routing(id) {
  const connectors = id === 'flight' ? ['cleartrip'] : ['swiggy-instamart', 'bigbasket'];
  return frame('Select connectors for this command',
    'MKM’s router brings matching tool schemas into the agent context on demand.',
    facts([['Source', '<code>route.py</code> (MKM)'],
      ['Request context', id === 'flight' ? 'Saved flight attempt' : 'Bengaluru groceries'],
      ['Selected', connectors.map(name => `<code>${name}</code>`).join(' ')],
      ['Commerce connectors at chat startup', '0']]));
}

function priceRow(label, plan, max) {
  const fees = plan.total - plan.items;
  return `<div class="trace-price">
    <div><strong>${label}</strong><strong>${money(plan.total)}</strong></div>
    <div class="trace-meter" aria-hidden="true">
      <span style="width:${plan.items / max * 100}%"></span>
      <span style="width:${fees / max * 100}%"></span>
    </div>
    <p>${money(plan.items)} items + ${money(fees)} fees</p>
  </div>`;
}

function basketFor(id) {
  return compareBasket(id === 'cap' ? [2, 3, 2, 3] : [1, 1, 1, 1], false);
}

async function quotes(id) {
  if (id === 'flight') {
    return frame('Reuse the last saved quote',
      'The agent starts from the saved itinerary reference and checks the prior attempt before taking another action.',
      facts([['Sample route', 'Bengaluru → Delhi'], ['Saved fare + taxes', '₹4,800 + ₹650 = ₹5,450'],
        ['New catalog search', 'Skipped on resume']]));
  }
  const offers = await Promise.all(products.map(product => compareCatalogs(product.name)));
  const searches = offers[0].catalogs.length;
  const { single, split, best } = basketFor(id);
  const max = Math.max(single.total, split.total);
  const winner = best === single ? 'Single-store' : 'Split cart';
  const difference = Math.abs(single.total - split.total);
  return frame('Compare the full basket cost',
    `${searches} sample catalogs queried in parallel. Each used store adds its own delivery and handling fees.`,
    `<div class="trace-prices">${priceRow('Best single store', single, max)}
      ${priceRow('Best split cart', split, max)}</div>
      <p class="trace-note">${difference ? `${winner} saves ${money(difference)}.` : 'Totals tie.'}
      ${id === 'cap' ? `The cheapest quote still exceeds ${money(cap)}.` : ''}</p>
      <details><summary>See store fee breakdown</summary>
      ${facts([single, split].flatMap(plan => plan.carts.map(cart => [cart.store.name,
        `${money(cart.items)} items + ${money(cart.delivery)} delivery + ${money(cart.handling)} handling = ${money(cart.total)}`])))}
      </details>`);
}

function gate(id) {
  if (id === 'flight') {
    return frame('Check the unresolved account action',
      'SQLite holds the account until destination evidence resolves the earlier attempt.',
      facts([['Recorded state', '<code>unknown_effect</code>'], ['Retry', 'Held for reconciliation']]),
      'PAUSE', 'pause');
  }
  const { best } = basketFor(id);
  if (id === 'cap') {
    return frame('Reject the commitment',
      'SQLite compares the full quote plus prior commitments with the mandate cap.',
      facts([['Complete quote', money(best.total)], ['Prior commitments', '₹0'], ['Commitment cap', money(cap)], ['Over cap', money(best.total - cap)],
        ['Reservation', 'Rejected before insertion']]), 'BLOCK', 'block');
  }
  return frame(id === 'duplicate' ? 'Reject the repeated operation' : 'Reserve the cart preparation',
    id === 'duplicate' ? 'The same account and operation key already exist, even after reconciliation.'
      : 'SQLite requires exact authorised items, a matching delta hash and evidence of the prior cart state.',
    facts([['Agent’s basket budget', `${money(best.total)} of ${money(cap)}`],
      ['Cart evidence', 'Items verified · delta hash authorised · prior-state hash supplied'],
      ['Account + operation key', id === 'duplicate' ? 'Already used' : 'Unused'],
      ['Reservation', id === 'duplicate' ? 'Rejected by unique key' : 'Recorded as attempted']]),
    id === 'duplicate' ? 'BLOCK' : 'ALLOW', id === 'duplicate' ? 'block' : 'allow');
}

function handoff(id) {
  if (blocked(id)) {
    return frame('Stop before handoff', 'The gate rejected the request. The agent has no new action to hand off.',
      '', 'SKIPPED');
  }
  const flight = id === 'flight';
  const reconciled = state.reconciled;
  const description = flight && !reconciled
    ? 'Read the existing itinerary before taking another action. The prior attempt stays on hold until there is destination evidence.'
    : 'The human completes payment at the provider. The checkpoint stores the next step and evidence reference. Zero card or PIN data is stored.';
  return frame(flight && !reconciled ? 'Restore the interrupted attempt' : 'Hand off payment to a human', description,
    facts([['Checkpoint', flight ? '<code>flight-01</code>' : '<code>grocery-01</code>'],
      ['Destination evidence', flight ? (reconciled ? 'Existing unpaid itinerary found' : 'Readback pending') : 'Sample prepared carts verified'],
      ['Attempts', flight ? '1 · no replay' : '1 reservation'],
      ['Next step', flight && !reconciled ? 'Read saved itinerary' : 'Waiting for human payment']])
      + `<p class="trace-note">${storageAvailable ? 'Reload this page to reopen the sample checkpoint.' : 'Browser storage is unavailable. This checkpoint lasts until reload.'}</p>`,
    flight && !reconciled ? 'PAUSE' : 'WAITING', 'pause');
}

async function render() {
  const id = ++renderId;
  stages.forEach((button, index) => {
    button.disabled = !state || index > state.reached;
    if (index === stage) button.setAttribute('aria-current', 'step');
    else button.removeAttribute('aria-current');
  });
  next.disabled = stage < 0 || stage === lastStage;
  resume.hidden = stage !== lastStage || state.id !== 'flight' || state.reconciled;
  if (stage < 0) return;
  const views = [routing, quotes, gate, handoff];
  const markup = await views[stage](state.id);
  if (id === renderId) output.innerHTML = markup;
}

document.querySelector('#trace-form').addEventListener('submit', event => {
  event.preventDefault();
  state = { id: command.value, reached: 0, reconciled: false };
  stage = 0;
  save();
  render();
});

next.addEventListener('click', () => {
  stage += 1;
  state.reached = Math.max(state.reached, stage);
  save();
  render();
  if (next.disabled) stages[stage].focus();
});

stages.forEach((button, index) => button.addEventListener('click', () => {
  stage = index;
  render();
}));

resume.addEventListener('click', () => {
  state.reconciled = true;
  save();
  render();
  stages[stage].focus();
});

render();
