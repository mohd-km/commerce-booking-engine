import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

test('each connected tool has a demo and a public source link', () => {
  const page = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
  const section = page.split('<section id="connected-tools"')[1].split('</section>')[0];
  const cards = section.match(/class="tool-actions">[\s\S]*?<\/div>/g);
  for (const card of cards) {
    assert.match(card, /https:\/\/\w+\.mohammed-km\.in">View<\/a>/);
    assert.equal((card.match(/<a /g) || []).length, 2);
    assert.match(card, /class="mkm-view"/);
    assert.match(card, /class="mkm-gh-link" href="https:\/\/github\.com\/mohd-km(?:\/[a-z-]+|\?tab=repositories&amp;type=public)" target="_blank" rel="noopener noreferrer">\s*<svg width="15" height="15"[^>]*aria-hidden="true">.*<\/svg>\s*<span>GitHub<\/span>\s*<\/a>/);
  }
  assert.equal(cards.length, 7);
});

test('the showcase and docs describe the preference repository without private wording', () => {
  const page = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
  const readme = readFileSync(new URL('./README.md', import.meta.url), 'utf8');
  assert.match(page, /id="select-prefs"/);
  assert.match(page, /seven kinds of purchase/);
  assert.match(readme, /web_state\.json/);
  assert.match(readme, /under 500 bytes/);
  const banned = /mkm-cloud|mkm-pc|agy-|#memory|#council|Dual Token Bank|Option A|shared_watch|owner_locked|Stage 2|Tier-[12]|Wispr|linkedin/i;
  assert.equal(banned.test(page) || /\bMKM\b/.test(page), false);
  assert.equal(banned.test(readme) || /\bMKM\b/.test(readme), false);
  assert.match(page, /\?v=20261227/);
  assert.equal(/\?v=2026122[0-6]/.test(page), false);
  assert.match(readme, /## Quickstart/);
  assert.match(readme, /## Configuration/);
  assert.equal(/\u2014/.test(readme) || /\u2014/.test(page), false);
  assert.equal(/!/.test(readme.replace(/!\[[^\]]*\]\([^)]+\)/g, '')), false);
  assert.equal(/markdown files/i.test(readme) || /markdown files/i.test(page), false);
  assert.equal(/job search|resume spam|cold-outreach/i.test(readme), false);
});
