#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import state from '../lib/state.cjs';
import { compareCatalogs } from '../lib/catalog.js';
import { buildOperationKey, orchestrateCommerce } from '../lib/orchestrator.js';
import { compareBasket } from '../src/engine.js';
import { CATEGORIES, buildReviewCard, dryRunAll, promptSlice, removePreference, resolvePreferences, SAMPLE_ITEMS, setPreference } from '../lib/preferences.js';
import { loadRepository, saveRepository } from '../lib/preference-store.js';

const { CommerceState } = state;
const [command = 'help', ...args] = process.argv.slice(2);
const dbFile = process.env.COMMERCE_DB || resolve('data', 'commerce.sqlite');

function demo(store) {
  const runId = randomUUID();
  const identity = { owner: 'demo-operator', account: runId, place: 'demo-area', currency: (process.env.COMMERCE_DEMO_CURRENCY || 'USD').toUpperCase() };
  const time = Date.now();
  const run = store.createRun({ ...identity, id: runId, need: 'Hold a sample dinner slot', done_when: 'Receipt verified' });
  const mandate = store.grant({
    ...identity, id: randomUUID(), run_id: run.id, cap_minor: 50000, message_cost_cap_minor: 0,
    owner_evidence_ref: 'demo-owner-approval', expires_at: new Date(time + 600000).toISOString(),
    actions: ['stage_checkout', 'commit_without_payment'], audiences: ['demo-venue'], terms_hashes: ['demo-terms'],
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

function parseOrchestrateFlags(argv) {
  const opts = { mode: 'quick', dryRun: true };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === '--mode') opts.mode = argv[++i];
    else if (flag === '--items') opts.items = argv[++i];
    else if (flag === '--query') opts.query = argv[++i];
    else if (flag === '--country') opts.country = argv[++i];
    else if (flag === '--city') opts.city = argv[++i];
    else if (flag === '--postal' || flag === '--pin') opts.postalCode = argv[++i];
    else if (flag === '--address') opts.address = argv[++i];
    else if (flag === '--stores') opts.stores = argv[++i];
    else if (flag === '--config') opts.configPath = argv[++i];
    else if (flag === '--parallel') opts.parallel = Number(argv[++i]);
    else if (flag === '--split-threshold') opts.splitTapThreshold = Number(argv[++i]);
    else if (flag === '--dry-run') opts.dryRun = true;
  }
  return opts;
}

function prefs(argv) {
  const [action, ...rest] = argv;
  const repo = loadRepository();
  const override = list => Object.fromEntries(list.filter(item => item.includes('=')).map(item => [item.slice(0, item.indexOf('=')), item.slice(item.indexOf('=') + 1)]));
  if (action === 'set') {
    const [scope, key, ...value] = rest;
    if (!scope || !key || !value.length) throw Error('Usage: commerce prefs set <category|global> <key> <value>');
    const file = saveRepository(setPreference(repo, scope === 'global' ? null : scope, key, value.join(' ')));
    return { saved: file, category: scope, key };
  }
  if (action === 'unset') {
    const [scope, key] = rest;
    if (!scope || !key) throw Error('Usage: commerce prefs unset <category|global> <key>');
    return { saved: saveRepository(removePreference(repo, scope === 'global' ? null : scope, key)), category: scope, key };
  }
  if (action === 'get') return { category: rest[0], preferences: resolvePreferences(repo, rest[0], override(rest.slice(1))) };
  if (action === 'slice') return promptSlice(repo, rest[0], override(rest.slice(1)));
  if (action === 'review') {
    const category = rest[0];
    return buildReviewCard({ repo, category, items: SAMPLE_ITEMS[category], request: override(rest.slice(1)) });
  }
  if (action === 'verify') return dryRunAll(repo);
  throw Error(`Usage: commerce prefs set|unset|get|slice|review|verify (categories: ${CATEGORIES.join(', ')})`);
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
  if (command === 'help' || command === '--help' || command === '-h') {
    console.log('commerce setup | status | demo | compare <query> | basket [qty,qty,qty,qty] [--peak]\n'
      + 'commerce orchestrate --mode <quick|shop|book|food> --items "milk, rice" [--country IN|US|UK|AE|EU] [--city ...] [--postal ...] [--config regions.json] [--dry-run]\n'
      + 'commerce prefs set <category|global> <key> <value> | unset | get <category> | slice <category> | review <category> | verify\n'
      + 'commerce op-key <site> <summary> [amount] [date]\n'
      + 'commerce create-run | record-mandate | revoke | reserve | reconcile <request.json>\n'
      + 'Env: COMMERCE_DB (SQLite path), COMMERCE_WEB_STATE (preference file), COMMERCE_CONFIG (regions JSON), COMMERCE_APPROVAL_WEBHOOK (https:// endpoint).');
  } else {
    let result;
    if (command === 'compare') result = await compareCatalogs(args.join(' '));
    else if (command === 'prefs') result = prefs(args);
    else if (command === 'orchestrate') result = await orchestrateCommerce(parseOrchestrateFlags(args));
    else if (command === 'op-key') {
      const [site, summary, amount = '', date = ''] = args;
      if (!site || !summary) throw Error('Usage: commerce op-key <site> <summary> [amount] [date]');
      result = { operation_key: buildOperationKey({ site, summary, amount, date }) };
    } else if (command === 'basket') {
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
