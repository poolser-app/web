# Release checklist

The planned public address is `https://app.poolser.app`. Final privacy and publication are tracked in [poolser-app/.github#2](https://github.com/poolser-app/.github/issues/2) and [web#6](https://github.com/poolser-app/web/issues/6).

## Build

```bash
npm ci
npm test
npm run check:brand
npm run build
```

`dist/` is a static bundle. It contains no development fixtures (`tests/`), no credentials and no `console` logging. Serve `index.html` for the app route and the hashed files under `dist/assets/` with long-lived caching; `index.html` itself must not be cached long.

## Response headers

`vercel.json` defines the release headers. Vite reads the same policy for `npm run preview` so it can be checked locally. Vercel adds HSTS on hosted HTTPS responses.

| Header | Value and reason |
| --- | --- |
| `Content-Security-Policy` | `default-src 'self'`; scripts only from the app origin; `style-src 'self' 'unsafe-inline'` because React sets layout and colour through `style` attributes; images from the app, `blob:` (fetched token and network artwork) and `data:`; `connect-src` limited to Infura (`*.infura.io`), the public RPC hosts in `src/networks.ts` (`*.drpc.org`, MegaETH, Monad), CoinGecko, DefiLlama, GeckoTerminal and the two artwork hosts; no objects, base URI changes, form posts or framing |
| `Referrer-Policy` | `no-referrer`, matching the page metadata and artwork requests |
| `X-Content-Type-Options` | `nosniff` |
| `Permissions-Policy` | Camera, microphone, geolocation, payment and USB disabled |
| `Cross-Origin-Opener-Policy` | `same-origin` |
| `Strict-Transport-Security` | Added by Vercel over HTTPS |

Browser wallets inject their provider into the page themselves, so Collect needs no extra source. When a network, price service or artwork host is added, update `connect-src` in `vercel.json` and this table in the same change, then run the preview check below.

## Hosting

Use the `poolser-web` Vercel Hobby project for the static Vite bundle. Its Vercel project settings leave Git integration disconnected and automatic production domain assignment off. An approved release uses a manually staged deployment from a reviewed `main` commit. The host has no application credentials. Users supply any Infura key in their own browser.

- Stage a production build on its unique Vercel URL with production domain assignment skipped. Run the preview checks below, compare the live response headers and cache policy, and finish the [browser and wallet acceptance checks](ACCEPTANCE.md).
- For launch, add the `app` CNAME in Porkbun using the value shown for `app.poolser.app` in Vercel's domain settings. Once DNS and TLS are valid, promote the checked deployment and repeat the smoke checks on the final domain.
- Roll back to the previous production deployment using Vercel Instant Rollback. On Hobby, rollback is limited to the immediately preceding production release.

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
