// Local commerce state and permission gate. No browser, messaging or payment executor.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const KINDS = new Set(['enquire', 'counter', 'prepare_cart', 'stage_checkout', 'commit_without_payment']);
function requireText(value, label) {
  if (typeof value !== 'string' || !value.trim() || value.length > 2000) throw Error(`Invalid ${label}`);
  return value;
}
function minor(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) throw Error(`Invalid ${label}: use nonnegative integer minor units`);
}
function instant(value, label) {
  if (typeof value !== 'string' || !/(Z|[+-]\d\d:\d\d)$/.test(value) || !Number.isFinite(Date.parse(value))) throw Error(`Invalid ${label}: zoned ISO timestamp required`);
  return Date.parse(value);
}
class CommerceState {
  constructor(file, now = () => Date.now()) {
    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    this.now = now;
    this.db = new DatabaseSync(file);
    this.db.exec(`PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS mandates (id TEXT PRIMARY KEY, run_id TEXT NOT NULL, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS actions (id TEXT PRIMARY KEY, run_id TEXT NOT NULL, account TEXT NOT NULL,
        operation_key TEXT NOT NULL, state TEXT NOT NULL, data TEXT NOT NULL,
        UNIQUE(account,operation_key));
      CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, at TEXT NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL);`);
  }
  close() { this.db.close(); }
  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); this.db.exec('COMMIT'); return result; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  event(kind, data) {
    this.db.prepare('INSERT INTO events VALUES (?,?,?,?)').run(crypto.randomUUID(), new Date(this.now()).toISOString(), kind, JSON.stringify(data));
  }
  status() {
    const count = table => this.db.prepare(`SELECT count(*) AS total FROM ${table}`).get().total;
    return { runs: count('runs'), mandates: count('mandates'), actions: count('actions'),
      unresolved: this.db.prepare("SELECT count(*) AS total FROM actions WHERE state IN ('attempted','unknown_effect')").get().total };
  }
  run(id) {
    const row = this.db.prepare('SELECT data FROM runs WHERE id=?').get(id);
    if (!row) throw Error('Unknown run');
    return JSON.parse(row.data);
  }
  createRun(input) {
    const run = {};
    for (const key of ['id', 'owner', 'account', 'place', 'currency', 'need', 'done_when']) run[key] = requireText(input[key], key);
    if (!/^[A-Z]{3}$/.test(run.currency)) throw Error('Invalid currency');
    return this.transaction(() => {
      this.db.prepare('INSERT INTO runs VALUES (?,?)').run(run.id, JSON.stringify(run));
      this.event('run-created', { run_id: run.id }); return run;
    });
  }
  grant(input) {
    const run = this.run(input.run_id);
    for (const key of ['id', 'run_id', 'owner_evidence_ref']) requireText(input[key], key);
    if (input.account !== run.account || input.owner !== run.owner || input.currency !== run.currency) throw Error('Mandate identity mismatch');
    minor(input.cap_minor, 'cap'); minor(input.message_cost_cap_minor, 'message cost cap');
    if (instant(input.expires_at, 'expiry') <= this.now()) throw Error('Expired mandate');
    if (!Array.isArray(input.actions) || !input.actions.length || input.actions.some(a => !KINDS.has(a))) throw Error('Unsupported mandate action');
    if (!Array.isArray(input.audiences) || !input.audiences.length) throw Error('Explicit audiences required');
    input.audiences.forEach(a => requireText(a, 'audience'));
    const mandate = Object.fromEntries(['id','run_id','owner','account','currency','owner_evidence_ref','cap_minor','message_cost_cap_minor','expires_at','actions','audiences'].map(k => [k,input[k]]));
    mandate.revoked = false;
    for (const [kind,key] of [['prepare_cart','cart_delta_hashes'],['commit_without_payment','terms_hashes']]) {
      if (input.actions.includes(kind) && (!Array.isArray(input[key]) || !input[key].length)) throw Error(`Explicit ${key} required`);
      mandate[key] = input[key] || [];
      mandate[key].forEach(value => requireText(value, key));
    }
    return this.transaction(() => {
      this.db.prepare('INSERT INTO mandates VALUES (?,?,?)').run(mandate.id, mandate.run_id, JSON.stringify(mandate));
      this.event('mandate-recorded', { run_id: run.id, mandate_id: mandate.id }); return mandate;
    });
  }
  revoke(id) {
    return this.transaction(() => {
      const row = this.db.prepare('SELECT data FROM mandates WHERE id=?').get(id);
      if (!row) throw Error('Unknown mandate');
      const m = JSON.parse(row.data); m.revoked = true;
      this.db.prepare('UPDATE mandates SET data=? WHERE id=?').run(JSON.stringify(m), id);
      this.event('mandate-revoked', { mandate_id: id });
    });
  }
  reserve(input) {
    return this.transaction(() => {
      const run = this.run(input.run_id);
      if (!KINDS.has(input.kind)) throw Error('Action denied: no payment/deposit/subscription/automatic-debit executor');
      if (input.initiates_payment !== false || input.automatic_debit !== false) throw Error('Payment boundary not proven');
      if (input.owner !== run.owner || input.account !== run.account || input.currency !== run.currency || input.place !== run.place) throw Error('Action identity/location mismatch');
      const row = this.db.prepare('SELECT data FROM mandates WHERE id=? AND run_id=?').get(input.mandate_id, run.id);
      if (!row) throw Error('Missing mandate');
      const m = JSON.parse(row.data);
      if (m.revoked || instant(m.expires_at, 'expiry') <= this.now()) throw Error('Mandate revoked or expired');
      if (!m.actions.includes(input.kind) || !m.audiences.includes(input.audience)) throw Error('Outside mandate scope');
      requireText(input.operation_key, 'operation key'); requireText(input.evidence_ref, 'evidence');
      const observed = instant(input.observed_at, 'observation time');
      if (observed > this.now() || this.now() - observed > 600000) throw Error('Observation stale or in future');
      minor(input.message_cost_minor, 'message cost');
      const previous = this.db.prepare('SELECT data FROM actions WHERE run_id=?').all(run.id).map(r => JSON.parse(r.data));
      const spentMessages = previous.filter(a => a.mandate_id === m.id && a.state !== 'no_effect').reduce((n,a) => n+a.message_cost_minor,0);
      if (!Number.isSafeInteger(spentMessages+input.message_cost_minor) || spentMessages+input.message_cost_minor > m.message_cost_cap_minor) throw Error('Message cost cap exceeded');
      if (input.kind === 'prepare_cart' && (input.exact_items_verified !== true || !input.expected_before_hash || !m.cart_delta_hashes.includes(input.delta_hash))) throw Error('Exact authorised cart/precondition evidence required');
      if (input.kind === 'stage_checkout') {
        if (typeof input.checkout_url !== 'string' || !/^https:\/\//i.test(input.checkout_url)) throw Error('Valid https:// checkout_url required to stage checkout handoff');
        if (input.auto_submit !== false) throw Error('Checkout handoff cannot auto-submit; operator must confirm');
      }
      if (input.kind === 'commit_without_payment') {
        minor(input.total_minor, 'complete total');
        if (input.complete_terms !== true) throw Error('Complete terms required');
        if (!m.terms_hashes.includes(input.terms_hash)) throw Error('Terms outside mandate');
        const committed = previous.filter(a => a.mandate_id === m.id && a.kind === 'commit_without_payment' && a.state !== 'no_effect').reduce((n,a)=>n+a.total_minor,0);
        if (!Number.isSafeInteger(committed+input.total_minor) || committed+input.total_minor > m.cap_minor) throw Error('Commitment cap exceeded');
      }
      if (this.db.prepare("SELECT id FROM actions WHERE account=? AND state IN ('attempted','unknown_effect')").get(run.account)) throw Error('Unresolved account action: reconcile before another attempt');
      const fields = ['run_id', 'mandate_id', 'owner', 'account', 'place', 'currency', 'audience', 'kind',
        'operation_key', 'evidence_ref', 'observed_at', 'message_cost_minor', 'initiates_payment',
        'automatic_debit'];
      if (input.kind === 'prepare_cart') {
        requireText(input.expected_before_hash, 'cart precondition hash');
        fields.push('exact_items_verified', 'expected_before_hash', 'delta_hash');
      }
      if (input.kind === 'stage_checkout') fields.push('checkout_url', 'auto_submit');
      if (input.kind === 'commit_without_payment') fields.push('total_minor', 'complete_terms', 'terms_hash');
      const action = Object.fromEntries(fields.map(key => [key, input[key]]));
      Object.assign(action, { id: crypto.randomUUID(), state: 'attempted', attempted_at: new Date(this.now()).toISOString() });
      this.db.prepare('INSERT INTO actions VALUES (?,?,?,?,?,?)').run(action.id,run.id,run.account,input.operation_key,action.state,JSON.stringify(action));
      this.event('action-reserved', { action_id: action.id, run_id: run.id });
      return { ...action, warning: 'Reservation only; no external operation executed. All adapter paths must call this gate.' };
    });
  }
  reconcile(id, state, evidence) {
    if (!['verified','no_effect','unknown_effect'].includes(state)) throw Error('Invalid reconciliation state');
    requireText(evidence, 'destination evidence');
    return this.transaction(() => {
      const row = this.db.prepare('SELECT data,state FROM actions WHERE id=?').get(id);
      if (!row || !['attempted','unknown_effect'].includes(row.state)) throw Error('Action missing or already resolved');
      const action = JSON.parse(row.data); action.state = state; action.destination_evidence_ref = evidence;
      this.db.prepare('UPDATE actions SET state=?,data=? WHERE id=?').run(state,JSON.stringify(action),id);
      this.event('action-reconciled', { action_id:id,state,evidence }); return action;
    });
  }
}
module.exports = { CommerceState };
