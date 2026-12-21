import { products, stores } from '../src/engine.js';

const units = new Map([
  ...['ml', 'millilitre', 'milliliter'].map(unit => [unit, [0.001, 'L']]),
  ...['l', 'ltr', 'litre', 'liter'].map(unit => [unit, [1, 'L']]),
  ...['g', 'gm', 'gms', 'gram', 'grams'].map(unit => [unit, [0.001, 'kg']]),
  ['kg', [1, 'kg']],
  ...['pc', 'pcs', 'piece', 'pieces', 'unit', 'units'].map(unit => [unit, [1, 'piece']]),
]);

export function packSize(label) {
  const text = String(label ?? '').toLowerCase();
  const match = /(?:\b(\d+)\s*[x×]\s*)?(\d+(?:\.\d+)?)\s*([a-z]+)\b(?:\s*[x×]\s*(\d+)\b)?/.exec(text);
  // A descriptor such as “1 pack (500 ml)” contains a non-unit match first.
  if (!match || !units.has(match[3])) {
    const nested = /\(([^()]*)\)/.exec(text);
    return nested ? packSize(nested[1]) : null;
  }
  const [factor, unit] = units.get(match[3]);
  const quantity = Number(match[2]) * factor * Number(match[1] ?? match[4] ?? 1);
  return Number.isFinite(quantity) && quantity > 0 ? { quantity, unit } : null;
}

function normalize(offers) {
  if (!Array.isArray(offers)) throw Error('Expected an offers array');
  return offers.flatMap(offer => {
    if (!offer || typeof offer.name !== 'string' || typeof offer.pack !== 'string'
      || !Number.isSafeInteger(offer.priceMinor) || offer.priceMinor < 0) return [];
    const size = packSize(offer.pack);
    return [{
      name: offer.name, pack: offer.pack, priceMinor: offer.priceMinor, sponsored: offer.sponsored === true,
      unit: size?.unit ?? null, unitPriceMinor: size ? Math.round(offer.priceMinor / size.quantity) : null,
    }];
  });
}

export function sampleCatalogs() {
  return stores.map(store => ({
    id: store.name,
    async search(query) {
      return products.flatMap((product, index) => product.name.toLowerCase().includes(query.toLowerCase())
        ? [{ name: product.name, pack: product.size, priceMinor: store.prices[index] * 100 }]
        : []);
    },
  }));
}

// Supply a factory for a caller-owned MCP client and map its read-only search tool.
// The connector is created on demand. The factory can choose its own transport.
export function mcpCatalog({ id, connect, tool, argumentsFor = query => ({ query }), decode = result => result.structuredContent?.offers }) {
  if (typeof connect !== 'function' || typeof tool !== 'string' || !tool.trim()) throw Error('MCP catalog requires an explicit search tool and client factory');
  return {
    id,
    async search(query) {
      const client = await connect();
      try {
        const { tools } = await client.listTools();
        if (!Array.isArray(tools) || !tools.some(entry => entry.name === tool)) throw Error('Configured search tool was not advertised');
        const result = await client.callTool({ name: tool, arguments: argumentsFor(query) });
        if (result.isError) throw Error('Search tool returned an error');
        return decode(result);
      } finally {
        await client.close?.();
      }
    },
  };
}

// Supply a caller-owned headless browser runner (e.g. agent-browser-bridge or Playwright CDP).
// Enforces zero-image/minimal-field search (blockMedia: true) and optional neverLoadBrowser policy.
export function browserCatalog({ id, run, blockMedia = true, neverLoadBrowser = false, timeoutMs = 60_000 }) {
  if (typeof run !== 'function') throw Error('Browser catalog requires a run(query, options) function');
  return {
    id,
    async search(query) {
      if (neverLoadBrowser) throw Error('Browser loading disabled for this provider (neverLoadBrowser)');
      let timer;
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error(`Browser search timed out after ${Math.round(timeoutMs / 1000)}s`)), timeoutMs);
      });
      try {
        return await Promise.race([run(query, { blockMedia, timeoutMs }), timeout]);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

export async function compareCatalogs(query, catalogs = sampleCatalogs()) {
  const term = typeof query === 'string' ? query.trim() : '';
  if (!term || term.length > 200) throw Error('Use a search term of 1 to 200 characters');
  const results = await Promise.allSettled(catalogs.map(async catalog => normalize(await catalog.search(term))));
  const bestByUnit = {};
  const compared = results.map((result, index) => {
    const id = catalogs[index].id;
    if (result.status === 'rejected') return { id, status: 'unavailable', offers: [] };
    const offers = result.value.sort((left, right) => left.priceMinor - right.priceMinor);
    for (const offer of offers) {
      if (!offer.unit || offer.sponsored) continue;
      const best = bestByUnit[offer.unit];
      if (!best || offer.unitPriceMinor < best.unitPriceMinor) bestByUnit[offer.unit] = { ...offer, catalog: id };
    }
    return { id, status: 'ready', offers };
  });
  return { query: term, priceUnit: 'minor', catalogs: compared, bestByUnit };
}
