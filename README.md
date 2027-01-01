# Agentic Commerce and Booking Engine

A geography-adaptive, parallel multi-provider commerce and booking engine with zero-image browser search fallback, a structured preference repository, a local SQLite mandate gate, review-gated checkout, and crash-safe booking reconciliation. Runs completely standalone with zero external dependencies and sample catalogues, or connects to your own MCP connectors, browser agents, approval hub, health companion, and SQLite ledger. [Try the interactive showcase](https://commerce.mohammed-km.in/).

![Desktop showcase with the basket comparator](docs/screenshot-desktop.png)

## Quickstart

Requires Node.js 22.13 or newer (uses Node's built-in `node:sqlite`).

```sh
git clone https://github.com/mohd-km/commerce-booking-engine.git
cd commerce-booking-engine
npm ci
npm test
npm run demo
node bin/commerce.js --help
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
    B --> C["Normalised Unit Prices & Split-Cart Optimiser"]
    C --> D["SQLite Mandate & Spend-Cap Gate"]
    D --> E["Staged Checkout Card or Booking Hold"]
    E --> F["Destination Readback & Reconciliation"]
```

| Part | What it does |
| --- | --- |
| [Parallel orchestrator](lib/orchestrator.js) | Resolves destination country, city, postal code, and currency before any search (`assertLocationResolved`). Fans out eligible providers in parallel with MCP-first routing, automatic zero-image browser fallback, per-leg timeouts, fault classification (`ok`, `oos`, `blank`, `login_wall`, `captcha`, `timeout`), and split-vs-single basket optimisation with a configurable inconvenience threshold. |
| [SQLite mandate gate](lib/state.cjs) | Stores runs, scoped mandates, actions, and audit events in one local SQLite transaction. Enforces owner, account, location, currency, expiry, fresh quote evidence, cumulative spend caps, payment/auto-debit fail-closed boundaries, `stage_checkout` link handoff (`auto_submit: false`), and single-writer account locks under deterministic operation keys. |
| [Catalogue and browser adapters](lib/catalog.js) | Compares normalised unit prices (`ml`/`L`, `g`/`kg`, `piece`) across sample fixtures, caller-supplied on-demand MCP clients (`mcpCatalog`), and caller-supplied zero-image browser runners (`browserCatalog` with `blockMedia: true` and `neverLoadBrowser` enforcement). |
| [Interconnectivity hooks](lib/integrations.js) | Exposes clean hooks for `agent-browser-bridge` (zero-image search fallback, staged checkout cards, and doctor/lab/travel/commerce/dining booking holds), `memory-hub` (spend/approval gate), and `health-companion` (medical and lab appointment booking handoffs). |
| [Preference repository](lib/preferences.js) | Keeps what you prefer in one `web_state.json` file (version 3) with 7 categories: groceries, dining, flights, stays, rides, shopping, and services. Three tiers decide each value: this order, then the category, then your global default. It builds a compact slice for an agent prompt that is always under 500 bytes, and a structured checkout review card. Spending stays in the separate SQLite ledger. |
| [CLI](bin/commerce.js) | Runs `orchestrate`, `compare`, `basket`, `op-key`, `setup`, `status`, `demo`, `prefs`, `create-run`, `record-mandate`, `revoke`, `reserve`, and `reconcile`. |

## Preferences and checkout review

Save a preference for one category or for everything, then read back the short note an agent would see:

```sh
commerce prefs set global language English
commerce prefs set dining diet vegetarian
commerce prefs get dining party_size=4      # party_size is "this order" only
commerce prefs slice dining party_size=4    # compact JSON, under 500 bytes
commerce prefs review dining                # review card: lines, applied preferences, gates
commerce prefs verify                       # zero-spend dry run across all 7 categories
```

The file lives at `data/web_state.json` (set `COMMERCE_WEB_STATE` to move it). Older version 1 and 2 files upgrade on load, and any spending fields found in them are dropped from the preference file. A review card always reports `spend_minor: 0` and `auto_submit: false`: checkout opens as a link and waits for you.

## Configuration

Copy `.env.example` to `.env` and configure only what you need:

- **`COMMERCE_CONFIG`:** Path to your regions and providers JSON file (defaults to `config/regions.sample.json`).
- **`COMMERCE_DB`:** Path to the local SQLite mandate and reconciliation ledger (defaults to `./data/commerce.sqlite`).
- **`COMMERCE_WEB_STATE`:** Path to the preference repository JSON file (defaults to `./data/web_state.json`).
- **`COMMERCE_APPROVAL_WEBHOOK`:** Optional `https://` webhook URL for approval notifications and staged checkout links.
- **`COMMERCE_DEMO_CURRENCY`:** Default ISO currency code used by `npm run demo` (defaults to `USD`).
- **`BROWSER_BRIDGE_URL`:** Optional `https://` endpoint for [Agent Browser Bridge](https://github.com/mohd-km/agent-browser-bridge) (or any existing browser agent) for zero-image browser search fallback, staged checkout cards, and doctor/lab/travel/commerce booking holds.
- **`MEMORY_HUB_URL`:** Optional `https://` endpoint for [Memory Hub](https://github.com/mohd-km/memory-hub) spend and approval gates.
- **`HEALTH_COMPANION_URL`:** Optional `https://` endpoint for [Health Companion](https://github.com/mohd-km/health-companion) medical and lab appointment booking handoffs.

This open-source edition ships with fictional sample catalogues and zero bundled credentials, personal addresses, or hosted services. An unresolved SQLite attempt holds the account until destination evidence proves the effect or confirms no effect. Money fields ending in `_minor` use integer minor units, and timestamps require an explicit timezone offset.

## Connected open-source tools

This engine runs standalone on a single machine and connects cleanly with sibling open-source tools or your own existing agents:

| Tool | Role in a connected setup | Demo | Code |
| --- | --- | --- | --- |
| Agent Browser Bridge | Routes zero-image browser search fallback, staged checkout cards, and doctor/travel/commerce booking holds | [Demo](https://browser.mohammed-km.in/) | [agent-browser-bridge](https://github.com/mohd-km/agent-browser-bridge) |
| Health Companion | Sends medical and lab follow-up booking requests into zero-auto-submit booking holds | [Demo](https://fitness.mohammed-km.in/) | [health-companion](https://github.com/mohd-km/health-companion) |
| MCP Connector Hub | Discovers store and travel MCP connectors offline, starts them on demand, and unloads idle sessions | [Demo](https://mcp.mohammed-km.in/) | [mcp-connector-hub](https://github.com/mohd-km/mcp-connector-hub) |
| Memory Hub | Surfaces flagged spend approvals, staged checkout links, and unresolved booking holds in one queue | [Demo](https://hub.mohammed-km.in/) | [memory-hub](https://github.com/mohd-km/memory-hub) |
| Multi-Node Agent Engine | Runs parallel commerce legs and booking workflows across accounts and hosts with quota-aware failover | [Demo](https://engine.mohammed-km.in/) | [agent-engine](https://github.com/mohd-km/agent-engine) |
| Personal Finance Tracker | Reconciles verified order receipts and travel invoices into categorised local spend history | [Demo](https://finance.mohammed-km.in/) | [finance-tracker](https://github.com/mohd-km/finance-tracker) |

## License

[MIT](LICENSE)
