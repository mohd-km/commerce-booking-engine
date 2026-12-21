import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertLocationResolved,
  buildOperationKey,
  calculateStoreFees,
  classifyLegStatus,
  createApprovalNotifier,
  executeProviderLeg,
  loadRegionsConfig,
  normalizeCountryCode,
  optimizeBasket,
  orchestrateCommerce,
  resolveGeography,
  selectProviders,
} from '../lib/orchestrator.js';

test('normalizes country codes and enforces pre-search destination resolution', () => {
  const config = loadRegionsConfig();
  assert.equal(normalizeCountryCode('gb'), 'UK');
  assert.equal(normalizeCountryCode('de'), 'EU');
  const uk = resolveGeography({ country: 'GB', city: 'Manchester', postalCode: 'M1 1AE' }, config);
  assert.equal(uk.country, 'UK');
  assert.equal(uk.currency, 'GBP');
  assert.equal(uk.city, 'Manchester');
  assert.equal(uk.postalCode, 'M1 1AE');
  assert.equal(resolveGeography({ country: 'GB', city: 'Manchester' }, config).postalCode, '');
  assert.equal(resolveGeography({}, config).country, 'GLOBAL');
  assert.throws(() => assertLocationResolved({ country: 'IN', city: '', postalCode: '', address: '' }), /Location gate/);
});

test('selects region-matched providers and falls back from parked MCP to zero-image browser', async () => {
  const config = loadRegionsConfig();
  const providers = selectProviders('IN', 'quick', 'auto', config);
  assert.equal(providers.length, 3);
  const localBasket = providers.find(p => p.id === 'local-basket');
  let capturedOpts = null;
  const leg = await executeProviderLeg(
    localBasket,
    'milk',
    { country: 'IN', city: 'Bengaluru', postalCode: '560001' },
    {},
    {
      async callBrowser(provider, query, location, opts) {
        capturedOpts = opts;
        return {
          locationVerified: true,
          items: [{ name: 'Toned Milk', pack: '1 L', price: 53, url: 'https://localbasket.example.in/p/milk' }],
        };
      },
    }
  );
  assert.equal(leg.routeUsed, 'browser');
  assert.equal(leg.blockMedia, true);
  assert.equal(capturedOpts.blockMedia, true);
  assert.match(leg.fallbackReason, /OAuth registration disabled/);
  assert.equal(leg.items[0].unitBase, 'L');
  assert.equal(leg.items[0].unitPrice, 53);
});

test('enforces neverLoadBrowser policy and classifies blank, login-wall, timeout, and OOS cleanly', async () => {
  const config = loadRegionsConfig();
  const kirana = selectProviders('IN', 'quick', 'kirana-express', config)[0];
  const blocked = await executeProviderLeg(
    { ...kirana, routes: ['browser'] },
    'rice',
    { country: 'IN', city: 'Bengaluru', postalCode: '560001' },
    {},
    { async callBrowser() { throw new Error('should not run'); } }
  );
  assert.equal(blocked.status, 'blocked_policy');

  assert.equal(classifyLegStatus({ items: [], blankPage: true }).status, 'blank');
  assert.equal(classifyLegStatus({ items: [] }).status, 'oos');
  assert.equal(classifyLegStatus({ loginWall: true }).status, 'login_wall');
  assert.equal(classifyLegStatus({ captcha: true }).status, 'captcha');
  assert.equal(classifyLegStatus({ error: 'timeout after 60s' }).status, 'timeout');
});

test('parallel orchestrator isolates per-leg failures and applies split-tap threshold', async () => {
  const config = loadRegionsConfig();
  const report = await orchestrateCommerce(
    { mode: 'quick', items: 'rice, milk', country: 'IN', city: 'Bengaluru', postalCode: '560001', splitTapThreshold: 15 },
    {
      config,
      async callMcp(provider, query) {
        if (provider.id === 'kirana-express') {
          return {
            items: query === 'rice'
              ? [{ name: 'Rice', pack: '1 kg', price: 64 }]
              : [{ name: 'Milk', pack: '1 L', price: 74 }],
          };
        }
        return { error: 'parked' };
      },
      async callBrowser(provider, query) {
        if (provider.id === 'pantry-lane') return { error: 'timeout after 60s' };
        return {
          items: query === 'rice'
            ? [{ name: 'Rice', pack: '1 kg', price: 92 }]
            : [{ name: 'Milk', pack: '1 L', price: 53 }],
        };
      },
    }
  );
  assert.equal(report.location.country, 'IN');
  assert.equal(report.legs.rice.find(l => l.providerId === 'pantry-lane').status, 'timeout');
  assert.equal(report.basket.bestSingle.storeId, 'local-basket');
  assert.equal(report.basket.recommendation, 'single');
  assert.equal(calculateStoreFees(350, { deliveryFee: 28, freeAbove: 300, handlingFee: 5 }).deliveryFee, 0);
});

test('deterministic operation keys and optional approval webhook notifier', async () => {
  const k1 = buildOperationKey({ site: 'Example.com', summary: 'USB-C  Cable', amount: '799', date: '2026-12-21' });
  const k2 = buildOperationKey({ site: 'example.com', summary: 'usb-c cable', amount: '799', date: '2026-12-21' });
  assert.equal(k1, k2);
  assert.match(k1, /^op_[a-f0-9]{24}$/);

  const unconfigured = createApprovalNotifier({ webhookUrl: '' });
  assert.equal(unconfigured.configured, false);
  const dry = await unconfigured.send({ action: 'stage_checkout' });
  assert.equal(dry.delivered, false);

  let posted = null;
  const notifier = createApprovalNotifier({
    webhookUrl: 'https://hooks.example.com/approve',
    async fetchImpl(url, init) {
      posted = { url, body: JSON.parse(init.body) };
      return { ok: true, status: 200 };
    },
  });
  const sent = await notifier.send({ action: 'stage_checkout', checkout_url: 'https://store.example.com/checkout' });
  assert.equal(sent.delivered, true);
  assert.equal(posted.url, 'https://hooks.example.com/approve');
  assert.equal(posted.body.action, 'stage_checkout');
});
