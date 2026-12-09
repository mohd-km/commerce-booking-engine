export const products = [
  { name: 'Sona masoori rice', size: '1 kg' },
  { name: 'Toor dal', size: '500 g' },
  { name: 'Toned milk', size: '1 L' },
  { name: 'Bananas', size: '6 pieces' },
];

export const stores = [
  { name: 'Kirana Express', prices: [64, 77, 74, 62], delivery: 28, freeAt: 300, handling: 5, surge: 12 },
  { name: 'Local Basket', prices: [92, 103, 53, 38], delivery: 12, freeAt: 225, handling: 7, surge: 26 },
  { name: 'Pantry Lane', prices: [81, 89, 61, 49], delivery: 18, freeAt: 240, handling: 9, surge: 8 },
];

function feeFor(store, subtotal, peak) {
  return subtotal === 0 ? 0
    : (subtotal < store.freeAt ? store.delivery : 0) + store.handling + (peak ? store.surge : 0);
}

function pricePlan(quantitiesByStore, peak) {
  const carts = quantitiesByStore.map((quantities, index) => {
    const store = stores[index];
    const items = quantities.reduce((sum, qty, item) => sum + qty * store.prices[item], 0);
    const delivery = items && items < store.freeAt ? store.delivery : 0;
    const handling = items ? store.handling : 0;
    const surge = items && peak ? store.surge : 0;
    return { store, quantities, items, delivery, handling, surge, total: items + delivery + handling + surge };
  });
  const usedCarts = carts.filter(cart => cart.items > 0);
  return {
    carts: usedCarts,
    items: usedCarts.reduce((sum, cart) => sum + cart.items, 0),
    total: usedCarts.reduce((sum, cart) => sum + cart.total, 0),
  };
}

export function compareBasket(quantities, peak) {
  const empty = products.map(() => 0);
  const singles = stores.map((_, selected) => pricePlan(stores.map((_, i) => i === selected ? quantities : empty), peak));
  const single = singles.reduce((best, plan) => plan.total < best.total ? plan : best);
  if (!single.total) return { singles, single, split: null, best: single, plansChecked: 0 };

  const allocations = stores.map(() => [...empty]);
  const subtotals = stores.map(() => 0);
  let splitAllocation;
  let splitTotal = Infinity;
  let splitCarts = Infinity;
  let plansChecked = 0;

  // Enumerate each feasible division of the units, including splits within a product line.
  function assign(item, storeIndex, left) {
    if (item === products.length) {
      plansChecked += 1;
      const used = subtotals.filter(Boolean).length;
      if (used < 2) return;
      const total = subtotals.reduce((sum, subtotal, i) => sum + subtotal + feeFor(stores[i], subtotal, peak), 0);
      if (total < splitTotal || (total === splitTotal && used < splitCarts)) {
        splitTotal = total;
        splitCarts = used;
        splitAllocation = allocations.map(row => [...row]);
      }
      return;
    }
    const lastStore = storeIndex === stores.length - 1;
    const price = stores[storeIndex].prices[item];
    for (let units = lastStore ? left : 0; units <= left; units += 1) {
      allocations[storeIndex][item] = units;
      subtotals[storeIndex] += units * price;
      if (lastStore) assign(item + 1, 0, quantities[item + 1]);
      else assign(item, storeIndex + 1, left - units);
      subtotals[storeIndex] -= units * price;
    }
  }

  assign(0, 0, quantities[0]);
  const split = splitAllocation ? pricePlan(splitAllocation, peak) : null;
  const best = split && split.total < single.total ? split : single;
  return { singles, single, split, best, plansChecked };
}

export const scenarios = [
  { name: 'Usual basket', category: 'groceries', quote: 274, reference: 269 },
  { name: 'Over spend cap', category: 'groceries', quote: 620, reference: 610 },
  { name: 'Price spike', category: 'groceries', quote: 340, reference: 250 },
  { name: 'Category exception', category: 'events', quote: 320, reference: 320 },
  { name: 'Repeat order', category: 'groceries', quote: 274, reference: 269, duplicateAge: 8 },
  { name: 'Travel booking', category: 'travel', quote: 380, reference: 380 },
];

export function evaluateMandate(rules, request) {
  const spike = Math.max(0, (request.quote - request.reference) / request.reference * 100);
  const category = rules.categories[request.category];
  const duplicate = request.duplicateAge !== undefined && rules.duplicateWindow > 0
    && request.duplicateAge <= rules.duplicateWindow;
  const checks = [
    { rule: 'Spend cap', level: request.quote > rules.cap ? 'block' : 'allow' },
    { rule: 'Category', level: category },
    { rule: 'Price spike', level: spike > rules.spike ? 'flag' : 'allow' },
    { rule: 'Duplicate window', level: duplicate ? 'block' : 'allow' },
  ];
  const verdict = checks.some(check => check.level === 'block') ? 'block'
    : checks.some(check => check.level === 'flag') ? 'flag' : 'allow';
  return { verdict, checks, spike };
}

export const bookingSteps = ['Find a slot', 'Hold the slot', 'Confirm reservation', 'Read receipt'];
export const slots = ['Friday, 7:00 pm', 'Friday, 8:30 pm', 'Saturday, 6:00 pm'];

export function newBooking() {
  return {
    id: crypto.randomUUID(), slot: 0, step: 0, mode: 'ready',
    attempts: 0, receipt: null, events: [],
  };
}

export function bookingTransition(state, action, options = {}) {
  const { step, mode } = state;
  function changed(patch, event) {
    return { ...state, ...patch, events: [...state.events, event] };
  }
  if (action === 'slot' && step === 0 && mode === 'ready') {
    return { ...state, slot: options.slot };
  }
  if (action === 'pause' && step > 0 && step < bookingSteps.length && mode === 'ready') {
    return changed({ mode: 'paused' }, 'Checkpoint saved before the next step.');
  }
  if (action === 'resume' && mode === 'uncertain') {
    return changed({ mode: 'ready', step: 3 }, 'Found the existing reservation by booking key. Confirmation was skipped.');
  }
  if (action === 'resume' && mode === 'paused') {
    return changed({ mode: 'ready' }, 'Loaded the checkpoint. Completed steps were skipped.');
  }
  if (action !== 'advance' || mode !== 'ready' || step >= bookingSteps.length) return state;
  if (step === 2) {
    const receipt = state.receipt ?? 'RES-' + state.id.slice(0, 8).toUpperCase();
    if (options.loseReply) {
      return changed({ receipt, mode: 'uncertain', attempts: state.attempts + 1 },
        'The provider recorded a reservation, but the reply was interrupted.');
    }
    return changed({ receipt, step: 3, attempts: state.attempts + 1 }, 'Provider confirmed the reservation.');
  }
  const messages = ['Found the selected slot.', 'Held the slot and saved the hold.', '','Read the existing receipt and completed the booking.'];
  return changed({ step: step + 1 }, messages[step]);
}
