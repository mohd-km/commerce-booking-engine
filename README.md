# Agentic Commerce & Booking Engine

A browser sandbox for three problems a commerce agent has to solve before it can act. [Open the live sandbox](https://commerce.mohammed-km.in/).

- **Compare the full basket.** Change quantities and peak-hour fees across three fictional Indian quick-commerce stores. The comparator tries every unit allocation and shows merchandise, delivery, handling and surge separately for each cart.
- **Test a purchase mandate.** Set a spend cap, category rules, a price-spike threshold and a duplicate-order window. Run a sample request to see each rule and the final allow, flag or block decision.
- **Resume an interrupted booking.** Pause after holding a slot, or simulate a provider recording the booking while its reply is lost. Reload, resume and see the original receipt recovered with one confirmation attempt.

All catalogs, requests and reservations are fictional. The app runs in the browser and takes no credentials or payment details. The current mock booking and receipt share one browser storage record, which you can replace with **New booking**.

## Run locally

Requires Node.js 20 or newer.

```sh
npm ci
npm test
npm run dev
npm run build
```

The build produces a static site in `dist/`. The pure functions in `src/engine.js` handle pricing, policy evaluation and booking transitions. The browser wraps booking writes in a Web Lock where supported so two tabs can share the checkpoint.

Licensed under the [MIT License](LICENSE).
