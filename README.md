# Agentic Commerce & Booking Engine

A geography-adaptive, parallel multi-provider commerce and booking engine with zero-image browser search fallback, a structured preference repository, a local SQLite mandate gate, review-gated checkout and crash-safe booking reconciliation. Runs completely standalone with zero external dependencies and sample catalogs, or connects to your own MCP connectors, browser runners, approval webhook, and SQLite ledger. [Try the interactive showcase](https://commerce.mohammed-km.in/).

![Desktop showcase with the basket comparator](docs/screenshot-desktop.png)

## Run it

Requires Node.js 22.13 or newer (uses Node's built-in `node:sqlite`).

```sh
git clone https://github.com/mohd-km/commerce-booking-engine.git
cd commerce-booking-engine
npm ci
npm test
npm run demo
node bin/commerce.js compare milk
node bin/commerce.js basket 1,1,1,1 --peak
node bin/commerce.js orchestrate --mode quick --items "milk, rice" --country IN --dry-run
node bin/commerce.js op-key example.com "milk basket" 284
node bin/commerce.js status
node bin/commerce.js prefs set groceries delivery morning
node bin/commerce.js prefs slice groceries
node bin/commerce.js prefs review groceries
node bin/commerce.js prefs verify
```

The demo writes a fictional reservation attempt to `data/commerce.sqlite`, marks its outcome unknown after a simulated interruption, and reconciles it using a sample receipt. Use `npm run dev` for the interactive browser prototype or `npm run build` for the static site.

To install the CLI globally from this checkout, run `npm install --global .` and call `commerce help`.

## How the parts fit

```mermaid
flowchart LR
    A["Destination & Currency Gate"] --> B["Parallel MCP + Zero-Image Browser Search"]
    B --> C["Normalized Unit Prices & Split-Cart Optimizer"]
    C --> D["SQLite Mandate & Spend-Cap Gate"]
    D --> E["Staged Checkout Link or Booking Reservation"]
    E --> F["Destination Readback & Reconciliation"]
```

| Part | What it does |
| --- | --- |
| [Parallel orchestrator](lib/orchestrator.js) | Resolves destination country, city, postal code, and currency before any search (`assertLocationResolved`). Fans out eligible providers in parallel with MCP-first routing, automatic zero-image browser fallback, per-leg timeouts, fault classification (`ok`, `oos`, `blank`, `login_wall`, `captcha`, `timeout`), and split-vs-single basket optimization with a configurable inconvenience threshold. |
| [SQLite mandate gate](lib/state.cjs) | Stores runs, scoped mandates, actions, and audit events in one local SQLite transaction. Enforces owner, account, location, currency, expiry, fresh quote evidence, cumulative spend caps, payment/auto-debit fail-closed boundaries, `stage_checkout` link handoff (`auto_submit: false`), and single-writer account locks under deterministic operation keys. |
| [Catalog & browser adapters](lib/catalog.js) | Compares normalized unit prices (`ml`/`L`, `g`/`kg`, `piece`) across sample fixtures, caller-supplied on-demand MCP clients (`mcpCatalog`), and caller-supplied zero-image browser runners (`browserCatalog` with `blockMedia: true` and `neverLoadBrowser` enforcement). |
| [Preference repository](lib/preferences.js) | Keeps what you prefer in one `web_state.json` file (version 3) with seven categories: groceries, dining, flights, stays, rides, shopping and services. Three tiers decide each value: this order, then the category, then your global default. It builds a compact slice for an agent prompt that is always under 500 bytes, and a structured checkout review card. The file never stores spending, which stays in the separate SQLite ledger. |
| [CLI](bin/commerce.js) | Runs `orchestrate`, `compare`, `basket`, `op-key`, `setup`, `status`, `demo`, `prefs`, `create-run`, `record-mandate`, `revoke`, `reserve`, and `reconcile`. |

## Preferences and checkout review

Save a preference for one category or for everything, then read back the short note an agent would see:

```sh
commerce prefs set global language English
commerce prefs set dining diet vegetarian
commerce prefs get dining party_size=4      # party_size is "this order" only
commerce prefs slice dining party_size=4    # compact JSON, under 500 bytes
commerce prefs review dining                # review card: lines, applied preferences, gates
commerce prefs verify                       # zero-spend dry run across all seven categories
```

The file lives at `data/web_state.json` (set `COMMERCE_WEB_STATE` to move it). Older version 1 and 2 files upgrade on load, and any spending fields found in them are dropped from the preference file. A review card always reports `spend_minor: 0` and `auto_submit: false`: checkout opens as a link and waits for you. `commerce prefs verify` fails if any category could spend, submit on its own, or produce a slice of 500 bytes or more.

## What you configure yourself

This open-source edition ships with fictional sample catalogs (`config/regions.sample.json`) and zero bundled credentials, personal addresses, or hosted services. To run it against real stores and booking portals, configure four things in your own environment:

1. **Provider registry & adapters (`COMMERCE_CONFIG`)**: Copy [config/regions.sample.json](config/regions.sample.json) to your own config file, add your target regions, local stores/portals, fee models, and `neverLoadBrowser` rules, and point `COMMERCE_CONFIG` (or `--config`) to it. Supply your own `callMcp` / `mcpCatalog` client factory and/or `callBrowser` / `browserCatalog` headless browser runner (which blocks images, fonts, and media on search tabs).
2. **Spend caps & policy rules**: Define per-run caps (`cap_minor` in integer minor units such as paise/cents), allowed action scopes (`enquire`, `counter`, `prepare_cart`, `stage_checkout`, `commit_without_payment`), price-spike limits, duplicate windows, and `splitTapThreshold` (minimum savings needed to justify splitting across multiple stores).
3. **Approval webhook or channel (`COMMERCE_APPROVAL_WEBHOOK`)**: Point `COMMERCE_APPROVAL_WEBHOOK` (an `https://` endpoint) or pass a custom callback to `createApprovalNotifier` so flagged actions and staged COD/checkout links route to your own approval queue or chat.
4. **Local SQLite ledger (`COMMERCE_DB`)**: Set `COMMERCE_DB` (default `./data/commerce.sqlite`) to choose where runs, mandates, action locks, and reconciliation receipts are stored.

An unresolved SQLite attempt holds the account until destination evidence proves the effect or confirms no effect. An operation key cannot be reused even after an attempt is resolved. Money fields ending in `_minor` use integer minor units, and timestamps require an explicit timezone offset.

## Connected open-source tools

This engine runs standalone on a single machine and connects cleanly with sibling open-source tools:

| Tool | Role in a connected setup | Demo | Code |
| --- | --- | --- | --- |
| Agent Browser Bridge | Routes zero-image browser search legs across PC and cloud hosts and hands off login walls or CAPTCHAs | [Demo](https://browser.mohammed-km.in/) | [agent-browser-bridge](https://github.com/mohd-km/agent-browser-bridge) |
| MCP Connector Hub | Discovers store and travel MCP connectors offline, starts them on demand, and unloads idle sessions | [Demo](https://mcp.mohammed-km.in/) | [mcp-connector-hub](https://github.com/mohd-km/mcp-connector-hub) |
| Memory Hub | Surfaces flagged spend approvals, staged checkout links, and unresolved booking holds in one queue | [Demo](https://hub.mohammed-km.in/) | [memory-hub](https://github.com/mohd-km/memory-hub) |
| Multi-Node Agent Engine | Runs parallel commerce legs and booking workflows across accounts and hosts with quota-aware failover | [Demo](https://engine.mohammed-km.in/) | [agent-engine](https://github.com/mohd-km/agent-engine) |
| Personal Finance Tracker | Reconciles verified order receipts and travel invoices into categorized local spend history | [Demo](https://finance.mohammed-km.in/) | [finance-tracker](https://github.com/mohd-km/finance-tracker) |

## License

[MIT](LICENSE)

The sample catalog defaults to fictional global listings. Set `defaultRegion` in your own catalog and provide a delivery location for real searches. The SQLite demo uses USD unless `COMMERCE_DEMO_CURRENCY` specifies another ISO currency code.
