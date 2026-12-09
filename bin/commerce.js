#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import state from '../lib/state.cjs';
import { compareCatalogs } from '../lib/catalog.js';
import { compareBasket } from '../src/engine.js';

const { CommerceState } = state;
const [command = 'help', ...args] = process.argv.slice(2);
const dbFile = process.env.COMMERCE_DB || resolve('data', 'commerce.sqlite');

function demo(store) {
  const runId = randomUUID();
  const identity = { owner: 'demo-operator', account: runId, place: 'demo-area', currency: 'INR' };
  const time = Date.now();
  const run = store.createRun({ ...identity, id: runId, need: 'Hold a sample dinner slot', done_when: 'Receipt verified' });
  const mandate = store.grant({
    ...identity, id: randomUUID(), run_id: run.id, cap_minor: 50000, message_cost_cap_minor: 0,
    owner_evidence_ref: 'demo-owner-approval', expires_at: new Date(time + 600000).toISOString(),
    actions: ['commit_without_payment'], audiences: ['demo-venue'], terms_hashes: ['demo-terms'],
  });
  const attempt = store.reserve({
    ...identity, run_id: run.id, mandate_id: mandate.id, audience: 'demo-venue', kind: 'commit_without_payment',
    operation_key: 'demo-confirm', evidence_ref: 'demo-quote', observed_at: new Date(time).toISOString(),
    initiates_payment: false, automatic_debit: false, message_cost_minor: 0,
    total_minor: 38000, complete_terms: true, terms_hash: 'demo-terms',
  });
  store.reconcile(attempt.id, 'unknown_effect', 'demo-interrupted-response');
  const resolved = store.reconcile(attempt.id, 'verified', 'demo-existing-receipt');
  return { simulated: true, run: run.id, action: attempt.id, transitions: ['attempted', 'unknown_effect', resolved.state] };
}

function withStore() {
  const store = new CommerceState(dbFile);
  try {
    if (command === 'demo') return demo(store);
    if (command === 'status' || command === 'setup') return { database: dbFile, ...store.status() };
    if (args.length !== 1) throw Error('Supply one JSON input file');
    const input = JSON.parse(readFileSync(args[0], 'utf8'));
    switch (command) {
      case 'create-run': return store.createRun(input);
      case 'record-mandate': return store.grant(input);
      case 'revoke': store.revoke(input.id); return { revoked: input.id };
      case 'reserve': return store.reserve(input);
      case 'reconcile': return store.reconcile(input.id, input.state, input.evidence_ref);
      default: throw Error('Unknown command. Run commerce help.');
    }
  } finally { store.close(); }
}

try {
  if (command === 'help') {
    console.log('commerce setup | status | demo | compare <query> | basket [qty,qty,qty,qty] [--peak]\n'
      + 'commerce create-run | record-mandate | revoke | reserve | reconcile <request.json>\n'
      + 'Set COMMERCE_DB to choose the SQLite file. The default is ./data/commerce.sqlite.');
  } else {
    let result;
    if (command === 'compare') result = await compareCatalogs(args.join(' '));
    else if (command === 'basket') {
      const peak = args.includes('--peak');
      const basket = args.find(arg => arg !== '--peak') ?? '1,1,1,1';
      if (!/^[0-4](,[0-4]){3}$/.test(basket)) throw Error('Use four comma-separated quantities from 0 to 4');
      result = compareBasket(basket.split(',').map(Number), peak);
    } else result = withStore();
    console.log(JSON.stringify(result, null, 2));
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
