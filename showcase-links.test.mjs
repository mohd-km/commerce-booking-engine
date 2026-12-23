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
  assert.equal(cards.length, 6);
});
