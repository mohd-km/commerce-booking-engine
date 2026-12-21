import test from 'node:test';
import assert from 'node:assert/strict';
import { browserCatalog, compareCatalogs, mcpCatalog, packSize } from '../lib/catalog.js';

test('normalizes multipacks and comparable base units', () => {
  assert.deepEqual(packSize('250 ml x 2'), {quantity: .5, unit: 'L'});
  assert.deepEqual(packSize('2 × 250 g'), {quantity: .5, unit: 'kg'});
  assert.deepEqual(packSize('1 pack (500 ml)'), {quantity: .5, unit: 'L'});
  assert.equal(packSize('0 kg'), null);
});

test('fixture catalogs compare prices in minor units', async () => {
  const compared = await compareCatalogs('milk');
  assert.equal(compared.catalogs.length, 3);
  assert.equal(compared.bestByUnit.L.catalog, 'Local Basket');
  assert.equal(compared.bestByUnit.L.unitPriceMinor, 5300);
});

test('MCP discovery is lazy, calls only the selected advertised tool, and closes the client', async () => {
  const calls = [];
  const adapter = mcpCatalog({
    id: 'demo',
    tool: 'catalog_search',
    async connect() {
      calls.push('connect');
      return {
        async listTools() { calls.push('list'); return {tools: [{name:'catalog_search'}, {name:'other_action'}]}; },
        async callTool(request) {
          calls.push(request);
          return {structuredContent:{offers:[
            {name:'Sponsored rice',pack:'1 kg',priceMinor:1,sponsored:true},
            {name:'Rice',pack:'500 g',priceMinor:2500},
          ]}};
        },
        async close() { calls.push('close'); },
      };
    },
  });
  assert.deepEqual(calls, []);
  const result = await compareCatalogs('rice', [adapter, { id:'offline', async search(){throw Error('offline');} }]);
  assert.deepEqual(calls, ['connect','list',{name:'catalog_search',arguments:{query:'rice'}},'close']);
  assert.equal(result.catalogs[1].status, 'unavailable');
  assert.equal(result.bestByUnit.kg.unitPriceMinor, 5000);
});

test('a missing catalog search cannot dispatch another advertised action', async () => {
  let called = false;
  const adapter = mcpCatalog({id:'demo',tool:'search',async connect() {
    return { async listTools(){return {tools:[{name:'commit'}]};}, async callTool(){called=true;} };
  }});
  const result = await compareCatalogs('rice',[adapter]);
  assert.equal(called,false);
  assert.equal(result.catalogs[0].status,'unavailable');
});

test('browserCatalog enforces zero-image blockMedia and neverLoadBrowser policy', async () => {
  let receivedOptions = null;
  const live = browserCatalog({
    id: 'browser-store',
    async run(query, options) {
      receivedOptions = options;
      return [{ name: `${query} pack`, pack: '1 kg', priceMinor: 6100 }];
    },
  });
  const blocked = browserCatalog({
    id: 'blocked-store',
    neverLoadBrowser: true,
    async run() { throw Error('should not execute'); },
  });
  const result = await compareCatalogs('rice', [live, blocked]);
  assert.equal(receivedOptions.blockMedia, true);
  assert.equal(result.catalogs[0].status, 'ready');
  assert.equal(result.catalogs[1].status, 'unavailable');
});
