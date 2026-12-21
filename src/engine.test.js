import test from 'node:test';
import assert from 'node:assert/strict';
import { stores, compareBasket, evaluateMandate, scenarios, newBooking, bookingTransition, simulateParallelTrace } from './engine.js';

test('quotes include every fee and peak hours reverse the opening recommendation', () => {
  const ordinary = compareBasket([1, 1, 1, 1], false);
  assert.equal(ordinary.single.total, 289);
  assert.equal(ordinary.split.total, 284);
  assert.equal(ordinary.best, ordinary.split);
  assert.equal(ordinary.plansChecked, 81);
  const peak = compareBasket([1, 1, 1, 1], true);
  assert.equal(peak.best, peak.single);
  for (const [index, plan] of peak.singles.entries()) {
    const [cart] = plan.carts;
    assert.equal(cart.total, cart.items + cart.delivery + cart.handling + cart.surge);
    assert.equal(cart.delivery, cart.items < stores[index].freeAt ? stores[index].delivery : 0);
    assert.equal(cart.surge, stores[index].surge);
  }
  assert.equal(compareBasket([0, 0, 0, 0], true).best.total, 0);
  assert.equal(compareBasket([1, 0, 0, 0], false).split, null);
  const max = compareBasket([4, 4, 4, 4], true);
  assert.equal(max.plansChecked, 15 ** 4);
  for (let item = 0; item < 4; item += 1) {
    assert.equal(max.best.carts.reduce((sum, cart) => sum + cart.quantities[item], 0), 4);
  }
});

test('policy precedence, thresholds, and the duplicate cutoff', () => {
  const rules = { cap: 500, spike: 15, duplicateWindow: 20, categories: { groceries: 'allow', travel: 'flag', events: 'block' } };
  assert.deepEqual(scenarios.map(scenario => evaluateMandate(rules, scenario).verdict), ['allow', 'block', 'flag', 'block', 'block', 'flag']);
  assert.equal(evaluateMandate({ ...rules, cap: 300 }, scenarios[2]).verdict, 'block');
  assert.equal(evaluateMandate({ ...rules, duplicateWindow: 8 }, scenarios[4]).verdict, 'block');
  assert.equal(evaluateMandate({ ...rules, duplicateWindow: 7 }, scenarios[4]).verdict, 'allow');
  assert.equal(evaluateMandate({ ...rules, duplicateWindow: 0 }, scenarios[4]).verdict, 'allow');
  assert.equal(evaluateMandate({ ...rules, cap: 340, spike: 36 }, scenarios[2]).verdict, 'allow');
});

test('a saved hold resumes and a lost reply recovers the original receipt', () => {
  let state = newBooking();
  state = bookingTransition(state, 'advance');
  state = bookingTransition(state, 'advance');
  state = bookingTransition(state, 'pause');
  assert.equal(bookingTransition(state, 'advance'), state);
  state = bookingTransition(JSON.parse(JSON.stringify(state)), 'resume');
  assert.equal(state.step, 2);
  state = bookingTransition(state, 'advance', { loseReply: true });
  assert.equal(state.attempts, 1);
  assert.equal(state.mode, 'uncertain');
  const receipt = state.receipt;
  state = bookingTransition(JSON.parse(JSON.stringify(state)), 'resume');
  assert.equal(state.step, 3);
  assert.equal(state.receipt, receipt);
  state = bookingTransition(state, 'advance');
  assert.equal(state.step, 4);
  assert.equal(state.attempts, 1);
  assert.equal(bookingTransition(state, 'advance'), state);
});

test('parallel trace enforces neverLoadBrowser, zero-image fallback, and isolates faults', () => {
  const normal = simulateParallelTrace({ regionCode: 'IN', mode: 'quick' });
  assert.equal(normal.legs.length, 3);
  assert.equal(normal.legs[0].route, 'MCP (on-demand)');
  assert.equal(normal.legs[1].route, 'Fallback → Zero-image browser');
  assert.equal(normal.winner.id, 'local-basket');

  const faulted = simulateParallelTrace({
    regionCode: 'IN', mode: 'quick', parkPrimaryMcp: true, simulateLoginWall: true, simulateTimeout: true,
  });
  assert.equal(faulted.legs[0].status, 'blocked');
  assert.equal(faulted.legs[1].status, 'login_wall');
  assert.equal(faulted.legs[2].status, 'timeout');
  assert.equal(faulted.winner, null);
});
