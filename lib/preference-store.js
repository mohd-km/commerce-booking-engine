// Reads and writes web_state.json. Kept apart from the SQLite expense ledger on purpose.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createRepository, migrateRepository } from './preferences.js';

export const DEFAULT_WEB_STATE_PATH = () => process.env.COMMERCE_WEB_STATE || resolve('data', 'web_state.json');

export function loadRepository(file = DEFAULT_WEB_STATE_PATH()) {
  if (!existsSync(file)) return createRepository();
  return migrateRepository(JSON.parse(readFileSync(file, 'utf8'))).repo;
}

export function saveRepository(repo, file = DEFAULT_WEB_STATE_PATH()) {
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.tmp`;
  writeFileSync(temp, `${JSON.stringify(repo, null, 2)}\n`);
  renameSync(temp, file);
  return file;
}
