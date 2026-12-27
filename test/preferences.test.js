import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CATEGORIES, SLICE_LIMIT_BYTES, WEB_STATE_VERSION, buildReviewCard, createRepository, dryRunAll,
  migrateRepository, promptSlice, resolvePreferences, SAMPLE_ITEMS, setPreference,
} from '../lib/preferences.js';
import { loadRepository, saveRepository } from '../lib/preference-store.js';

test('the repository has version 3 and seven preference categories', () => {
  const repo = createRepository();
  assert.equal(repo.version, WEB_STATE_VERSION);
  assert.equal(CATEGORIES.length, 7);
  assert.deepEqual(Object.keys(repo.categories), CATEGORIES);
});

test('three tiers resolve in order: this order, then the category, then global', () => {
  let repo = createRepository();
  repo = setPreference(repo, null, 'delivery', 'evening');
  repo = setPreference(repo, null, 'brand', 'house');
  repo = setPreference(repo, 'groceries', 'delivery', 'morning');
  const resolved = resolvePreferences(repo, 'groceries', { delivery: 'tonight' });
  assert.deepEqual(resolved.delivery, { value: 'tonight', tier: 'request' });
  assert.deepEqual(resolveFor(repo, 'groceries').delivery, { value: 'morning', tier: 'category' });
  assert.deepEqual(resolveFor(repo, 'dining').delivery, { value: 'evening', tier: 'global' });
  assert.equal(resolveFor(repo, 'groceries').brand.tier, 'global');
});
const resolveFor = (repo, category) => resolvePreferences(repo, category, {});

test('spending data is refused: preferences stay apart from the expense ledger', () => {
  const repo = createRepository();
  assert.throws(() => setPreference(repo, null, 'total_spent', '5000'), /expense ledger/);
  assert.throws(() => setPreference(repo, 'groceries', 'ledger_balance', '1'), /expense ledger/);
  assert.throws(() => setPreference(repo, 'unknown', 'diet', 'veg'), /Unknown category/);
  assert.throws(() => setPreference(repo, null, 'Bad Key', 'x'), /lowercase/);
});

test('prompt slices stay under 500 bytes and keep this order overrides', () => {
  let repo = createRepository();
  for (let i = 0; i < 40; i += 1) repo = setPreference(repo, null, `global_key_${i}`, 'v'.repeat(30));
  repo = setPreference(repo, 'flights', 'seat', 'aisle');
  const { slice, bytes, dropped } = promptSlice(repo, 'flights', { cabin: 'economy' });
  assert.ok(bytes < SLICE_LIMIT_BYTES, `${bytes} bytes`);
  assert.equal(new TextEncoder().encode(slice).length, bytes);
  assert.ok(dropped > 0);
  const parsed = JSON.parse(slice);
  assert.equal(parsed.c, 'flights');
  assert.equal(parsed.p.cabin, 'economy');
  assert.equal(parsed.p.seat, 'aisle');
});

test('older files upgrade to version 3 and ledger fields move out', () => {
  const { repo, movedToLedger } = migrateRepository({ version: 2, defaults: { language: 'en', spent: '900' }, prefs: { dining: { cuisine: 'south indian' }, nonsense: { a: 'b' } } });
  assert.equal(repo.version, 3);
  assert.equal(repo.global.language, 'en');
  assert.equal(repo.categories.dining.cuisine, 'south indian');
  assert.deepEqual(movedToLedger, ['spent']);
  assert.equal(JSON.stringify(repo).includes('900'), false);
});

test('review cards list lines, applied preferences and a hard stop for the owner', () => {
  const repo = setPreference(createRepository(), 'groceries', 'delivery', 'morning');
  const card = buildReviewCard({ repo, category: 'groceries', items: SAMPLE_ITEMS.groceries, cap_minor: 100000 });
  assert.equal(card.status, 'review_required');
  assert.equal(card.total_minor, 6800 * 2 + 32500);
  assert.equal(card.auto_submit, false);
  assert.equal(card.spend_minor, 0);
  assert.deepEqual(card.preferences_applied, [{ key: 'delivery', value: 'morning', tier: 'category' }]);
  const over = buildReviewCard({ repo, category: 'flights', items: SAMPLE_ITEMS.flights, cap_minor: 100000 });
  assert.equal(over.status, 'blocked_over_cap');
  assert.equal(over.gates[0].pass, false);
});

test('the zero-spend dry run passes for all seven categories', () => {
  const result = dryRunAll(setPreference(createRepository(), null, 'language', 'en'));
  assert.equal(result.ok, true);
  assert.equal(result.spent_minor, 0);
  assert.deepEqual(result.rows.map(row => row.category), CATEGORIES);
  assert.ok(result.rows.every(row => row.spend_minor === 0 && row.slice_bytes < SLICE_LIMIT_BYTES));
});

test('web_state.json round-trips and is kept apart from the SQLite file', t => {
  const dir = mkdtempSync(join(tmpdir(), 'commerce-prefs-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'web_state.json');
  saveRepository(setPreference(createRepository(), 'stays', 'room', 'quiet'), file);
  assert.equal(loadRepository(file).categories.stays.room, 'quiet');
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).version, 3);
  writeFileSync(file, JSON.stringify({ version: 2, defaults: { tz: 'IST' } }));
  assert.equal(loadRepository(file).global.tz, 'IST');
});

test('CLI prefs commands save, slice, review and verify without touching the ledger', t => {
  const dir = mkdtempSync(join(tmpdir(), 'commerce-prefs-cli-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { ...process.env, COMMERCE_WEB_STATE: join(dir, 'web_state.json'), COMMERCE_DB: join(dir, 'ledger.sqlite') };
  const run = (...args) => JSON.parse(execFileSync(process.execPath, ['bin/commerce.js', ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] }));
  run('prefs', 'set', 'global', 'language', 'en');
  run('prefs', 'set', 'dining', 'cuisine', 'south indian');
  assert.deepEqual(run('prefs', 'get', 'dining').preferences.cuisine, { value: 'south indian', tier: 'category' });
  assert.ok(run('prefs', 'slice', 'dining', 'party=4').bytes < 500);
  assert.equal(run('prefs', 'review', 'dining').auto_submit, false);
  const verify = run('prefs', 'verify');
  assert.equal(verify.ok, true);
  assert.equal(verify.rows.length, 7);
  assert.throws(() => execFileSync(process.execPath, ['bin/commerce.js', 'prefs', 'set', 'global', 'spent', '1'], { env, stdio: 'pipe' }));
});
