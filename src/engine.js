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

export const traceRegions = [
  {
    code: 'IN', name: 'India', city: 'Bengaluru', postalCode: '560001', currency: 'INR', symbol: '₹',
    providers: {
      quick: [
        { id: 'kirana-express', name: 'Kirana Express', routes: ['mcp'], neverLoadBrowser: true, price: 274, eta: '15 min', url: 'https://kirana.example.in/cart' },
        { id: 'local-basket', name: 'Local Basket', routes: ['mcp', 'browser'], mcpParked: true, price: 268, eta: '12 min', url: 'https://localbasket.example.in/cart' },
        { id: 'pantry-lane', name: 'Pantry Lane', routes: ['browser'], price: 289, eta: '20 min', url: 'https://pantrylane.example.in/cart' },
      ],
      shop: [
        { id: 'market-india', name: 'Market India', routes: ['browser'], price: 799, eta: 'Tomorrow', url: 'https://market.example.in/dp/item-1' },
        { id: 'direct-kart', name: 'Direct Kart', routes: ['browser'], price: 829, eta: '2 days', url: 'https://directkart.example.in/p/item-1' },
      ],
      book: [
        { id: 'sky-compare-in', name: 'Sky Compare', routes: ['mcp', 'browser'], price: 4850, eta: '08:15 non-stop', url: 'https://skycompare.example.in/itinerary' },
        { id: 'rail-portal-in', name: 'Rail Portal', routes: ['browser'], price: 1120, eta: '06:30 express', url: 'https://rail.example.in/booking' },
      ],
      food: [
        { id: 'kitchen-run', name: 'Kitchen Run', routes: ['mcp'], neverLoadBrowser: true, price: 340, eta: '30 min', url: 'https://kitchenrun.example.in/checkout' },
        { id: 'city-bites', name: 'City Bites', routes: ['mcp', 'browser'], price: 355, eta: '28 min', url: 'https://citybites.example.in/checkout' },
      ],
    },
  },
  {
    code: 'US', name: 'United States', city: 'New York', postalCode: '10001', currency: 'USD', symbol: '$',
    providers: {
      quick: [
        { id: 'metro-cart-us', name: 'Metro Cart', routes: ['mcp', 'browser'], price: 24, eta: '35 min', url: 'https://metrocart.example.com/cart' },
        { id: 'fresh-dash-us', name: 'Fresh Dash', routes: ['browser'], price: 26, eta: '25 min', url: 'https://freshdash.example.com/cart' },
      ],
      shop: [
        { id: 'prime-shelf-us', name: 'Prime Shelf', routes: ['browser'], price: 39, eta: 'Tomorrow', url: 'https://primeshelf.example.com/dp/item-1' },
      ],
      book: [
        { id: 'fare-grid-us', name: 'Fare Grid', routes: ['mcp', 'browser'], price: 218, eta: '09:40 non-stop', url: 'https://faregrid.example.com/itinerary' },
      ],
      food: [
        { id: 'neighborhood-eats-us', name: 'Neighborhood Eats', routes: ['browser'], price: 29, eta: '32 min', url: 'https://eats.example.com/checkout' },
      ],
    },
  },
  {
    code: 'UK', name: 'United Kingdom', city: 'London', postalCode: 'SW1A 1AA', currency: 'GBP', symbol: '£',
    providers: {
      quick: [
        { id: 'highstreet-grocer-uk', name: 'High Street Grocer', routes: ['mcp', 'browser'], price: 19, eta: '25 min', url: 'https://grocer.example.co.uk/cart' },
        { id: 'corner-drop-uk', name: 'Corner Drop', routes: ['browser'], price: 21, eta: '18 min', url: 'https://cornerdrop.example.co.uk/cart' },
      ],
      shop: [
        { id: 'brit-direct-uk', name: 'Brit Direct', routes: ['browser'], price: 32, eta: 'Tomorrow', url: 'https://britdirect.example.co.uk/dp/item-1' },
      ],
      book: [
        { id: 'rail-air-uk', name: 'Rail & Air UK', routes: ['browser'], price: 78, eta: '10:05 direct', url: 'https://travel.example.co.uk/booking' },
      ],
      food: [
        { id: 'supper-dispatch-uk', name: 'Supper Dispatch', routes: ['browser'], price: 22, eta: '30 min', url: 'https://supper.example.co.uk/checkout' },
      ],
    },
  },
  {
    code: 'AE', name: 'UAE', city: 'Dubai', postalCode: '00000', currency: 'AED', symbol: 'AED ',
    providers: {
      quick: [
        { id: 'oasis-minutes-ae', name: 'Oasis Minutes', routes: ['mcp', 'browser'], price: 68, eta: '18 min', url: 'https://oasis.example.ae/cart' },
        { id: 'marina-mart-ae', name: 'Marina Mart', routes: ['browser'], price: 72, eta: '22 min', url: 'https://marinamart.example.ae/cart' },
      ],
      shop: [
        { id: 'gulf-catalog-ae', name: 'Gulf Catalog', routes: ['browser'], price: 145, eta: 'Tomorrow', url: 'https://gulfcatalog.example.ae/p/item-1' },
      ],
      book: [
        { id: 'gulf-fares-ae', name: 'Gulf Fares', routes: ['mcp', 'browser'], price: 890, eta: '11:20 non-stop', url: 'https://gulffares.example.ae/itinerary' },
      ],
      food: [
        { id: 'crescent-kitchen-ae', name: 'Crescent Kitchen', routes: ['browser'], price: 64, eta: '28 min', url: 'https://crescent.example.ae/checkout' },
      ],
    },
  },
  {
    code: 'EU', name: 'Europe', city: 'Berlin', postalCode: '10115', currency: 'EUR', symbol: '€',
    providers: {
      quick: [
        { id: 'stadt-market-eu', name: 'Stadt Market', routes: ['mcp', 'browser'], price: 21, eta: '20 min', url: 'https://stadtmarket.example.eu/cart' },
        { id: 'velo-pantry-eu', name: 'Velo Pantry', routes: ['browser'], price: 23, eta: '22 min', url: 'https://velopantry.example.eu/cart' },
      ],
      shop: [
        { id: 'euro-warehouse-eu', name: 'Euro Warehouse', routes: ['browser'], price: 36, eta: 'Tomorrow', url: 'https://warehouse.example.eu/dp/item-1' },
      ],
      book: [
        { id: 'rail-eu', name: 'Euro Rail & Air', routes: ['browser'], price: 89, eta: '09:15 ICE', url: 'https://travel.example.eu/booking' },
      ],
      food: [
        { id: 'bistro-courier-eu', name: 'Bistro Courier', routes: ['browser'], price: 24, eta: '30 min', url: 'https://bistro.example.eu/checkout' },
      ],
    },
  },
];

export const traceModes = [
  { id: 'quick', label: 'Quick commerce' },
  { id: 'shop', label: 'Online shopping' },
  { id: 'book', label: 'Travel & bookings' },
  { id: 'food', label: 'Food delivery' },
];

export function simulateParallelTrace({
  regionCode = 'IN',
  mode = 'quick',
  parkPrimaryMcp = false,
  simulateLoginWall = false,
  simulateTimeout = false,
} = {}) {
  const region = traceRegions.find(r => r.code === regionCode) || traceRegions[0];
  const providers = region.providers[mode] || region.providers.quick;
  let loginApplied = false;
  let timeoutApplied = false;

  const legs = providers.map((provider, index) => {
    const prefersMcp = provider.routes[0] === 'mcp';
    const parked = provider.mcpParked || (parkPrimaryMcp && prefersMcp && index === 0);
    if (prefersMcp && !parked) {
      return {
        id: provider.id,
        name: provider.name,
        route: 'MCP (on-demand)',
        mediaBlocked: false,
        status: 'ready',
        detail: `${region.symbol}${provider.price} · ${provider.eta}`,
        price: provider.price,
        url: provider.url,
      };
    }
    if (parked && provider.neverLoadBrowser) {
      return {
        id: provider.id,
        name: provider.name,
        route: 'MCP only',
        mediaBlocked: false,
        status: 'blocked',
        detail: 'MCP parked · browser load blocked by policy',
        price: null,
        url: provider.url,
      };
    }
    if (simulateLoginWall && !loginApplied) {
      loginApplied = true;
      return {
        id: provider.id,
        name: provider.name,
        route: parked ? 'Fallback → Zero-image browser' : 'Zero-image browser',
        mediaBlocked: true,
        status: 'login_wall',
        detail: 'Sign-in wall · handed to operator ladder (other legs continue)',
        price: null,
        url: provider.url,
      };
    }
    if (simulateTimeout && !timeoutApplied && index === providers.length - 1) {
      timeoutApplied = true;
      return {
        id: provider.id,
        name: provider.name,
        route: 'Zero-image browser',
        mediaBlocked: true,
        status: 'timeout',
        detail: 'Stopped at 60s cap · not mislabeled as out of stock',
        price: null,
        url: provider.url,
      };
    }
    return {
      id: provider.id,
      name: provider.name,
      route: parked ? 'Fallback → Zero-image browser' : 'Zero-image browser',
      mediaBlocked: true,
      status: 'ready',
      detail: `${region.symbol}${provider.price} · ${provider.eta} · images/fonts blocked`,
      price: provider.price,
      url: provider.url,
    };
  });

  const ready = legs.filter(l => l.status === 'ready').sort((a, b) => a.price - b.price);
  const winner = ready[0] || null;
  return {
    location: `${region.city} ${region.postalCode}, ${region.name} (${region.currency})`,
    symbol: region.symbol,
    mode,
    legs,
    winner,
    handoff: winner
      ? `Stage ${winner.name} checkout link (${region.symbol}${winner.price}) for owner confirmation; never auto-submit COD or payment.`
      : 'No quote ready — surface gated or timed-out legs honestly without retrying blindly.',
  };
}
