# Release checklist

What a reviewed build needs before it is published. Publication itself waits for the confirmed domain, hosting and privacy details in [poolser-app/.github#2](https://github.com/poolser-app/.github/issues/2); nothing here deploys the app.

## Build

```bash
npm ci
npm test
npm run check:brand
npm run build
```

`dist/` is a static bundle. It contains no development fixtures (`tests/`), no credentials and no `console` logging. Serve `index.html` for the app route and the hashed files under `dist/assets/` with long-lived caching; `index.html` itself must not be cached long.

## Response headers

`vite.config.ts` defines the headers and applies them to `npm run preview`, so the production bundle can be checked locally with them. The host must send the same set on every response:

| Header | Value and reason |
| --- | --- |
| `Content-Security-Policy` | `default-src 'self'`; scripts only from the app origin; `style-src 'self' 'unsafe-inline'` because React sets layout and colour through `style` attributes; images from the app, `blob:` (fetched token and network artwork) and `data:`; `connect-src` limited to Infura (`*.infura.io`), the public RPC hosts in `src/networks.ts` (`*.drpc.org`, MegaETH, Monad), CoinGecko, DefiLlama, GeckoTerminal and the two artwork hosts; no objects, base URI changes, form posts or framing |
| `Referrer-Policy` | `no-referrer`, matching the page metadata and artwork requests |
| `X-Content-Type-Options` | `nosniff` |
| `Permissions-Policy` | Camera, microphone, geolocation, payment and USB disabled |
| `Cross-Origin-Opener-Policy` | `same-origin` |
| `Strict-Transport-Security` | Set by the host once HTTPS is confirmed on the final domain |

Browser wallets inject their provider into the page themselves, so Collect needs no extra source. When a network, price service or artwork host is added, update `connect` in `vite.config.ts` and this table in the same change, then run the preview check below.

## Preview check

```bash
npm run build
npm run preview -- --port 4180 --strictPort
```

Open the preview, use **Use demo data**, open Settings and Details, and confirm the console shows no Content-Security-Policy violations. A public RPC read for an empty test address confirms the RPC and price hosts are allowed.

## Acceptance sweep

With `npm run dev -- --port 5195` running on a dedicated loopback origin:

```bash
npm run test:acceptance:browser
```

The sweep loads every development fixture at 320, 390 and 1280 px, in light and dark appearance and with 200% root text, and reports page overflow, controls without accessible names, images without text alternatives, duplicate IDs, text below WCAG AA contrast on solid backgrounds, console errors and failed requests. Targets smaller than 24 px are listed for review but do not fail the run. Screenshots and `report.json` go to the system temporary directory (`POOLSER_QA_ARTIFACT_DIR` overrides it). `POOLSER_BROWSER=webkit|firefox` runs another engine once Playwright's browser is installed; `POOLSER_BROWSER_CHANNEL=chrome` uses an installed Chrome. The results of each run belong in [validation](VALIDATION.md).

The sweep does not replace screen-reader, real-wallet or physical-device checks; those are listed as open items in the [acceptance matrix](ACCEPTANCE.md).
