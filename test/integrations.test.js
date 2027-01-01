import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createBrowserBridgeHook,
  createHealthCompanionHook,
  createMemoryHubHook,
} from '../lib/integrations.js';

test('browser bridge hook builds zero-image search, staged checkout card, and booking holds', async () => {
  const hook = createBrowserBridgeHook();
  const search = hook.buildZeroImageSearchRequest({
    query: 'whole milk',
    url: 'https://shop.example.com/search?q=milk',
    location: { country: 'IN', city: 'Bengaluru', postalCode: '560001' },
  });
  assert.equal(search.blockMedia, true);
  assert.ok(search.blockedPatterns.includes('*.png'));
  assert.equal(search.target, 'agent-browser-bridge');

  const card = hook.buildStagedCheckoutCard({
    provider: 'example-grocer',
    checkoutUrl: 'https://shop.example.com/checkout/abc',
    summary: 'Milk and oats',
    totalMinor: 28400,
    currency: 'INR',
  });
  assert.equal(card.spend_minor, 0);
  assert.equal(card.auto_submit, false);
  assert.equal(card.requires_owner_review, true);

  assert.throws(() => hook.buildStagedCheckoutCard({
    provider: 'example-grocer',
    checkoutUrl: 'http://insecure.example.com/checkout',
    totalMinor: 1000,
  }), /https:\/\//);

  const hold = hook.buildBookingHoldRequest({
    kind: 'travel',
    provider: 'rail.example.com',
    summary: 'Morning express ticket',
    preferredWindow: '08:00-10:00',
    date: '2027-02-01',
    amountMinor: 120000,
    currency: 'INR',
  });
  assert.equal(hold.kind, 'travel');
  assert.equal(hold.auto_submit, false);
  assert.match(hold.operation_key, /^op_[a-f0-9]{24}$/);

  const dry = await hook.dispatch(hold);
  assert.equal(dry.delivered, false);
  assert.equal(dry.mode, 'standalone');
});

test('memory hub hook and health companion hook wire medical/lab booking holds cleanly', async () => {
  const calls = [];
  const memoryHub = createMemoryHubHook({
    endpointUrl: 'https://hub.example.com/approvals',
    async fetchImpl(url, init) {
      calls.push({ url, body: JSON.parse(init.body) });
      return { ok: true, status: 200 };
    },
  });

  const approval = await memoryHub.requestApproval({
    title: 'Approve grocery basket',
    detail: 'Single store checkout below cap',
    quotedTotalMinor: 38000,
    capMinor: 50000,
    currency: 'INR',
    checkoutUrl: 'https://shop.example.com/cart/1',
  });
  assert.equal(approval.delivered, true);
  assert.equal(approval.payload.auto_submit, false);
  assert.equal(approval.payload.requires_approval, true);
  assert.equal(calls.length, 1);

  const healthHook = createHealthCompanionHook({ memoryHub });
  const medBooking = healthHook.buildMedicalBookingHold({
    kind: 'lab',
    clinic: 'City Diagnostics',
    preferredWindow: 'Saturday 08:00',
    followUpId: 'fu-123',
    date: '2027-01-16',
    notes: 'Fasting panel',
  });
  assert.equal(medBooking.source, 'health-companion');
  assert.equal(medBooking.followUpId, 'fu-123');
  assert.equal(medBooking.hold.kind, 'lab');
  assert.equal(medBooking.hold.auto_submit, false);
  assert.equal(medBooking.approval.category, 'medical');
  assert.equal(medBooking.approval.operation_key, medBooking.hold.operation_key);
});
