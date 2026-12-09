# Agentic Commerce & Booking Engine

A local SQLite mandate gate and multi-store catalog comparator adapted from the commerce workflow I run for myself. The public edition uses sample catalogs and runs without accounts, hosted services or payment credentials. [Try the interactive showcase](https://commerce.mohammed-km.in/).

## Run it

Requires Node.js 22.13 or newer. The CLI uses Node’s SQLite module.

```sh
git clone https://github.com/mohd-km/commerce-booking-engine.git
cd commerce-booking-engine
npm ci
npm test
npm run demo
node bin/commerce.js compare milk
node bin/commerce.js basket 1,1,1,1 --peak
node bin/commerce.js status
```

The demo writes a fictional reservation attempt to `data/commerce.sqlite`, marks its outcome unknown, then reconciles it using a sample receipt. Set `COMMERCE_DB` to choose another file. `npm run setup` opens or creates the local database. Use `npm run dev` for the browser trace or `npm run build` for the static site.

To install just the CLI and the library from this checkout, run `npm install --global .`. Then use `commerce help` or `commerce compare rice`.

## How the parts fit

```mermaid
flowchart LR
    A["Request"] --> B["Selected catalog searches"]
    B --> C["Normalized offers and basket totals"]
    C --> D["Scoped mandate and fresh quote"]
    D --> E["SQLite reservation by account and operation key"]
    E --> F["Destination readback"]
    F --> G["Verified, no effect, or still unknown"]
```

| Part | What it does |
| --- | --- |
| [SQLite gate](lib/state.cjs) | Stores runs, mandates, attempts and events. Checks owner, account, location, currency, scope, expiry, fresh evidence, approved terms and cumulative caps in one transaction. |
| [Catalog adapters](lib/catalog.js) | Searches selected catalogs in parallel and compares like units. A provider failure leaves the other results usable. The browser and CLI basket views use the same fixture optimizer. |
| [MCP adapter](lib/catalog.js) | Accepts a caller-owned client factory and a configured search tool. Discovers that tool on demand, calls only that tool and closes the client. The caller supplies the transport, arguments and response mapping. |
| [CLI](bin/commerce.js) | Accepts JSON inputs for `create-run`, `record-mandate`, `revoke`, `reserve` and `reconcile`. `compare` and `basket` work with the included fixtures. |

The public trace uses sample data. It runs the fixture catalog and basket helpers in the browser, and models routing, permission checks and the human handoff. In my setup, MKM’s `route.py` selects commerce connectors on demand and Waiting tracks the human step. The website stores its example checkpoint in browser storage. The CLI and library use SQLite. An unresolved SQLite attempt holds the account until destination evidence proves the effect or its absence. An operation key cannot be reused even after an attempt is resolved.

The gate records permission and attempt state. An integrating adapter must authenticate the operator, verify the provider account and evidence, and call the gate before any external effect. This edition includes no provider execution or payment transport. Money fields ending in `_minor` use integer minor units, such as paise, and timestamps include a timezone.

## License

[MIT](LICENSE)
