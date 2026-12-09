import { compareCatalogs, mcpCatalog, sampleCatalogs } from '../lib/catalog.js';
import { compareBasket, products } from './engine.js';
import routingFixture from './trace-routing.json';

export const defaults = {
  intent: 'groceries', quantities: [1, 1, 1, 1], peak: false,
  cap: 6000, spike: 3, window: 15, fault: null,
};
export const money = amount => `₹${amount.toLocaleString('en-IN')}`;

const quoteFixtures = {
  flight: [
    ['Morning itinerary', 'Bengaluru to Delhi, morning', 4800, 650, 140],
    ['Evening itinerary', 'Bengaluru to Delhi, evening', 5050, 550, 80],
  ],
  dining: [
    ['19:00 table', 'Bengaluru, party of two, 19:00', 1600, 80, 120],
    ['20:30 table', 'Bengaluru, party of two, 20:30', 1680, 60, 30],
  ],
  service: [
    ['Weekday visit', 'Bengaluru, AC repair, weekday', 820, 90, 110],
    ['Weekend visit', 'Bengaluru, AC repair, weekend', 940, 60, 45],
  ],
};
const duplicateAge = 8;
const reusedKey = 'UNIQUE constraint failed: actions.account, actions.operation_key';
const injectedSurge = 180;

export function getRoute(intent) {
  const { command, connectors, schemaTokens } = routingFixture.routes[intent];
  const baseline = Object.keys(routingFixture.tools);
  return {
    command, connectors, schemas: connectors.map(connector => ({
      connector, name: routingFixture.tools[connector],
      inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
    })),
    baseline, encoding: routingFixture.encoding, schemaTokens,
    omittedConnectors: baseline.length - connectors.length,
    baselineTokens: routingFixture.baselineTokens,
    savedTokens: routingFixture.baselineTokens - schemaTokens,
  };
}

export function priceQuotes(config) {
  const { intent, quantities, peak, fault } = config;
  const surpriseFee = fault === 'surge' ? injectedSurge : 0;
  if (intent === 'groceries') {
    const { single, split, best, plansChecked } = compareBasket(quantities, peak);
    const plans = [single, split].map((plan, index) => {
      if (!plan?.total) return null;
      const label = index ? 'Best split cart' : 'Best single store';
      return { label, ...plan, fees: plan.total - plan.items + surpriseFee, total: plan.total + surpriseFee };
    });
    const standardTotal = peak ? compareBasket(quantities, false).best.total
      : best.total;
    return { plans, standardTotal, surpriseFee, plansChecked };
  }
  const plans = quoteFixtures[intent].map(([label, query, items, fees, surge]) => {
    const effectiveFees = fees + (peak ? surge : 0) + surpriseFee;
    return { label, query, items, fees: effectiveFees, total: items + effectiveFees };
  });
  const standardTotal = Math.min(...quoteFixtures[intent].map(([, , items, fees]) => items + fees));
  return { plans, standardTotal, surpriseFee };
}

function fixtureCall(schema, query, resolve) {
  const tool = schema.name;
  const adapter = mcpCatalog({
    id: schema.connector,
    tool,
    connect: async () => ({
      listTools: async () => ({ tools: [schema] }),
      callTool: async ({ arguments: args }) => ({ structuredContent: { offers: await resolve(args.query) } }),
    }),
  });
  return adapter.search(query).then(response => ({
    connector: schema.connector, method: 'tools/call', params: { name: tool, arguments: { query } }, response,
  }));
}

export async function inspectCalls(config, route, quotes) {
  if (config.intent !== 'groceries') {
    return Promise.all(quotes.plans.map(plan => fixtureCall(route.schemas[0], plan.query, () => [{
      label: plan.label, base_minor: plan.items * 100, fees_minor: plan.fees * 100, total_minor: plan.total * 100,
    }])));
  }

  const catalogs = sampleCatalogs();
  const lines = products.filter((_, index) => config.quantities[index] > 0);
  return Promise.all(lines.flatMap(product => route.schemas.map((schema, index) => {
    const providers = index === 0 ? catalogs.slice(0, 1) : catalogs.slice(1);
    return fixtureCall(schema, product.name, async query => (await compareCatalogs(query, providers)).catalogs);
  })));
}

export function decide(config, quotes) {
  const best = quotes.plans.filter(Boolean).reduce((current, plan) =>
    !current || plan.total < current.total ? plan : current, null);
  const total = best?.total ?? 0;
  const spike = best ? Math.max(0, (total - quotes.standardTotal) * 100 / quotes.standardTotal) : 0;
  const action = config.fault === 'pay' ? 'automatic_debit' : config.intent === 'groceries' ? 'prepare_cart' : 'commit_without_payment';
  const checks = [];
  if (config.fault === 'pay') {
    checks.push({ rule: 'payment_boundary', layer: 'sqlite', verdict: 'BLOCK',
      reason: 'Action denied: no payment/deposit/subscription/automatic-debit executor' });
  }
  if (config.fault === 'duplicate') {
    if (duplicateAge <= config.window) {
      checks.push({ rule: 'duplicate_order_window', layer: 'demo_policy', verdict: 'BLOCK',
        reason: `Equivalent request is ${duplicateAge} min old, inside the ${config.window} min duplicate-order window.` });
    }
    checks.push({ rule: 'operation_key', layer: 'sqlite', verdict: 'BLOCK',
      reason: reusedKey });
  }
  if (!best) {
    checks.push({ rule: 'empty_basket', layer: 'demo_policy', verdict: 'BLOCK', reason: 'Basket payload is empty.' });
  }
  if (total > config.cap) {
    const grocery = config.intent === 'groceries';
    checks.push({ rule: grocery ? 'basket_budget' : 'commitment_cap', layer: grocery ? 'demo_policy' : 'sqlite',
      verdict: 'BLOCK', reason: `${grocery ? 'Basket budget exceeded' : 'Commitment cap exceeded'} (${money(total)} > ${money(config.cap)}).` });
  }
  if (spike > config.spike) {
    checks.push({ rule: 'max_price_spike', layer: 'demo_policy', verdict: 'PAUSE',
      reason: `Quote rose ${money(total - quotes.standardTotal)} from ${money(quotes.standardTotal)}, above the ${config.spike}% limit.` });
  }
  const primary = checks.find(check => check.verdict === 'BLOCK') ?? checks[0];
  return {
    mode: 'simulation',
    action,
    total_minor: total * 100,
    reference_minor: best ? quotes.standardTotal * 100 : null,
    guardrails: { cap_minor: config.cap * 100, max_spike_pct: config.spike, duplicate_window_min: config.window },
    duplicate_fixture: config.fault === 'duplicate' ? { age_min: duplicateAge, operation_key_reused: true } : null,
    prior_commitments_minor: 0,
    checks,
    verdict: primary?.verdict ?? 'ALLOW',
    reason: primary?.reason ?? 'Quote and scope cleared. Payment remains a human step.',
  };
}

export function reserveConfirmation(operationKey, totalMinor, prior = null) {
  if (prior) {
    const unresolved = ['attempted', 'unknown_effect'].includes(prior.sqlite_action_state);
    if (unresolved || prior.operation_key === operationKey) {
      return {
        ...prior, retry_clicks: prior.retry_clicks + 1,
        last_retry_decision: unresolved
          ? 'Unresolved account action: reconcile before another attempt'
          : reusedKey,
      };
    }
  }
  return {
    operation_key: operationKey,
    phase: 'waiting',
    sqlite_action_state: 'attempted',
    evidence: null,
    total_minor: totalMinor,
    confirmation_attempts: 1,
    retry_clicks: 0,
  };
}
