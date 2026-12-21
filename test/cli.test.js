import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('the CLI opens an isolated SQLite file, resumes a sample attempt, and reports persisted state', t => {
  const dir = mkdtempSync(join(tmpdir(), 'commerce-cli-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const env = {...process.env, COMMERCE_DB:join(dir,'commerce.sqlite')};
  const run = (...args) => JSON.parse(execFileSync(process.execPath,['bin/commerce.js',...args],{env,stdio:['ignore','pipe','pipe']}));
  assert.equal(run('setup').runs,0);
  assert.deepEqual(run('demo').transitions,['attempted','unknown_effect','verified']);
  assert.deepEqual(run('status'),{database:env.COMMERCE_DB,runs:1,mandates:1,actions:1,unresolved:0});
  assert.equal(run('compare','milk').bestByUnit.L.catalog, 'Local Basket');
  assert.equal(run('basket','1,1,1,1').best.total,284);
  const orch = run('orchestrate', '--mode', 'quick', '--items', 'milk, rice', '--country', 'US', '--dry-run');
  assert.equal(orch.location.country, 'US');
  assert.equal(orch.location.currency, 'USD');
  assert.equal(orch.legs.milk.length, 2);
  const op = run('op-key', 'example.com', 'milk basket', '284', '2026-12-21');
  assert.match(op.operation_key, /^op_[a-f0-9]{24}$/);
});
