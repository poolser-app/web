# Poolser web

A read-only browser prototype for Uniswap positions on **12 native-supported networks**. v3 + v4: Ethereum, Base, Arbitrum, Optimism, Polygon and Unichain. v3 only: Avalanche, Celo, ZKsync, BSC, MegaETH and Monad. Blast is excluded from browser monitoring. Palm, Linea and Mantle have no supported deployment and cannot be enabled. Save named public wallets to see portfolio value, unclaimed fees, token amounts and labelled price ranges, individually or together in All Wallets. No wallet connection or account is required. The optional demo uses fictional positions and makes no network requests.

## Run locally

Requires Node.js 22.18 or later and npm.

```bash
npm ci
npm run dev
```

Open the Local URL printed by Vite. Use **Add Wallet**, enter a public EVM address and optional name, then **Add**. **Edit** changes an existing address/name; **Apply** finishes that edit. Save is disabled while an edit is open, with an explicit Add/Apply/Cancel prompt; Enter in the fields applies it. Choose at least one monitored network and **Save**. Wallet management can be saved without an Infura key; refreshing then requires a valid key or the public RPC alternative. With Infura, enable each selected network in the project and allow the local browser origin if it restricts origins. Access to an individual network depends on the provider/project. For Infura, enter only the project key, not a full RPC URL or API secret. Save keeps the key in this browser’s local storage, together with provider, wallet and network preferences. Anyone with access to the same browser profile or origin can read it; **Forget API key** removes the saved key. No application server receives it.

For a key-free read, explicitly select **Use public RPC instead**. Each network lists its public RPC host. Most use dRPC; MegaETH and Monad use their public endpoints. Public services can have stricter history/rate limits or become unavailable; no key is required for development. **Use demo data** lets you inspect the interface without either provider.

During refresh, a floating status at the bottom of the viewport shows the current phase, completed-network count and Pause action. Existing figures/cards stay in place until the refresh finishes or is paused, then the accumulated per-chain results are applied together. Success status auto-hides after five seconds and has a × dismiss button. Status dismissal does not move the cards; partial/stale warnings remain in the portfolio. The logo returns focus to the portfolio without navigating or clearing settings.

The individual portfolio follows the native app: unclaimed fees first, Total value, native range cards and a compact Refresh/Settings toolbar. Use the wallet selector/page navigation to switch wallets or open **All Wallets**. Its jade-to-petrol summary shows total value and a labelled allocation bar; wallet cards show fees, counts, attention and per-wallet availability. **View N positions** expands a wallet without changing the selected page and retains its expansion on refresh. Open **Settings** to manage named wallets/provider; the setup form does not stay beside the portfolio.

Position-list controls include **In Range Only**, **All Versions/v3 Only/v4 Only**, display-chain selection, **Clear filters**, **Needs attention**, and **Value / Unclaimed Fees / Yield (24h) / Pair** sorting. Unknown numeric values sort last; unknown ranges do not pass In Range Only. Filters/sorts do not change summary totals or monitored-network Settings. **Hide Position** is an exclusion from wallet and All Wallets totals; restore it through **Settings → Hidden Positions → Show**. Copy position/pool identifiers, show only a position’s chain and **Open in Uniswap** remain explicit separate actions. Yield is an estimated pool rate from the existing market service, never realized position return. Claimed, realized APR and history-derived Pool level use eligible v3 history when Track Claimed Fees is enabled; untracked v4 returns stay unavailable.

Position details follows native Assets ordering and includes chain-aware pool Volume, TVL and estimated annual Pool yield from the last 24 hours. These optional GeckoTerminal reads happen directly in the browser when Details opens, independently of portfolio refresh. Missing/dynamic fees, unsupported APIs and failures stay unavailable; cached failures retain clearly stale pool figures. Pool TVL never supplies position value. Opened and position Pool level appear only when their v3 history is eligible.

The app uses React, TypeScript and Vite; viem provides ABI encoding/decoding and Keccak. It has no backend or indexer. Contract addresses, deploy blocks, supported versions, native assets, price IDs, artwork and Uniswap slugs follow the pinned [native network configuration](docs/NETWORKS.md). The repository is a prototype; production hosting is a separate roadmap milestone.

## Loading, pausing and unavailable data

- All contract reads for a network in a refresh use one fixed block on that network. Multicall batches are bounded, with fallback splitting for provider gas/size caps; v3 fee collection is simulated directly with the owner's address through `eth_call`.
- All enabled networks share one conservative serial RPC credit budget, with transient retries, request timeouts and cancellation. Retries use the same budget. Pause cancels the request/retry wait. The application has no transaction-sending code.
- v4 does not support ERC-721 enumeration. Discover incoming Transfer events in contiguous windows, verify candidates with `ownerOf`, and save each completed window. Smaller provider limits shrink the window without advancing across a failed request. A 24-block overlap is replayed on resume. Matching the live NFT balance at the same block proves when all current owners are accounted for, allowing discovery to finish early.
- Each refresh scans at most 120 successful windows per v4 network. **Refresh** continues discovery from saved progress, including after a reload. Saved settings restore the provider/key automatically. Restricted public providers can need many refreshes; use an Infura project with suitable historical-log access for larger portfolios. A lagging node never rewinds a saved cursor. **Clear saved v4 scan** restarts discovery for the entered wallet on every network. Enabled-network selection is validated and saved separately; an empty selection cannot be submitted.
- Each network displays its block, update time and availability. A failed/incomplete refresh retains its previous in-memory snapshot, labelled stale, while successful networks advance. Totals remain partial and explicitly include those stale values. Each wallet’s last available snapshot is saved locally and restored as stale, then refreshed directly through RPC when valid saved settings are available. Saved original chain blocks, times and unknown amounts are retained; a failed update never invents a fresh timestamp. A first unavailable read stays unknown, including when every other network is empty.
- A failed read, incomplete discovery or missing token metadata is not a zero balance. Positive tokens missing prices leave USD unavailable; totals explicitly identify partial coverage. CoinGecko has a DefiLlama fallback. Known zero fees remain zero, and dust is not rounded into a false empty balance.

## Fee history and realized returns

Each single-wallet summary has 7D/14D/30D daily bars, a single blue Today badge, recorded totals and average per recorded day. Hover, tap, focus/Enter and arrow/Home/End keys expose the same date/value. Missing days remain dashed gaps; hatched bars identify incomplete coverage. Position footers keep Claimed, APR since open and Daily fees/day count/mini bars together. Details adds a proven opening date and eligible position Pool level. All Wallets uses capital-and-time weighting across eligible positions, with explicit partial coverage and no aggregate Pool level.

Enable **Settings → Fee history → Track Claimed Fees** and Save to reconstruct v3 mint/Collect history. It is off by default, matching native. Scans keep exact raw integer totals for Collect minus withdrawn principal, contiguous forward/backward cursors and a block-hash anchor. Each pass has bounded work; after balances load, history automatically continues from persisted checkpoints against the same fixed block. The visible history status and per-position block progress show actual work; Pause stops it and Refresh resumes. Up to 50 NFTs share each claimed-log window instead of repeating it for every position. Failed/cancelled ranges do not advance, lagging nodes do not rewind, and a detected reorg rebuilds history. Daily v3 history independently reads fee growth at local midnight blocks; providers need historical state/log access. Multiple liquidity changes or a collect after a liquidity change leave an ambiguous day unavailable instead of using the native approximation. Calendar and cache rules are detailed in [history semantics](docs/HISTORY.md).

v4 uses only real fixed-block refresh observations, stored in token units and valued at current prices. The first/repeated sample creates no day. Stable observed liquidity uses exact inside-growth deltas; a collect/touch keeps only the growth after that touch. Liquidity changes, unreadable samples and gaps over three days break the interval. Observed intervals split across local days by elapsed time and are explicitly partial estimates; the browser does not claim continuous coverage or recover unobserved days. Reload alone adds no sample. Disabling a network, hiding a position or losing it in an incomplete refresh breaks its observation baseline. A temporary incomplete read preserves existing history, including after reload.

Completed v3 history without Collect events is a known zero even without prices. Nonzero raw token amounts remain readable without USD pricing. Active syncing suppresses APR and Pool level; paused or provider-blocked history is labelled explicitly and remains ineligible; realized position APR also needs priced fees, positive current value and at least one day since opening. Wallet/All Wallets APR is Σ eligible all-time fees / Σ (current value × years open), using 365.25 days/year. Unknown/untracked positions are excluded and coverage stays visible. Pool Yield (24h) remains a market estimate and pool TVL never becomes position value.

**Settings → Data & privacy → Reset local fee history · [wallet]** opens a wallet-specific confirmation before immediately cancelling work and clearing only that wallet's fee history on every network. v3 can rebuild on Refresh; v4 needs two new observations and its removed days cannot be recovered. Wallets, keys, list controls and last balances are kept. This is independent of Clear saved v4 scan, which resets ownership discovery only. Storage failures stay visible. [Privacy/data flow](docs/PRIVACY.md) explains the local token-amount caches and RPC traffic.

For Soft Crest/fee-water boundaries and lifecycle checks use `/tests/motion.html` with `level=0|.25|.5|1|1.5`, `state=complete|unknown|syncing|paused|blocked|unpriced|young`, `theme=dark` or `large`. These fixtures use the real summary and fictional eligible returns, with ordinary-refresh and unmount controls.

For fictional browser cases use `/tests/history.html` with `state=syncing|unknown|unpriced|zero|young|gaps`, `theme=dark` or `large`. The offline demo also contains clearly fictional history. These fixtures are excluded from production. `test:history:live` discovers a public sample without saving/printing owners, IDs or balances and probes real fee-growth/history reads; public-provider failures remain distinct from deterministic tests.

## Checks

```bash
npm test
npm run check:brand
npm run build
npm run preview
npm run test:live
npm run test:networks
npm run test:history:live
```

The offline tests use encoded JSON-RPC/ABI fixtures and native parity cases. The existing Ethereum live check reads public on-chain samples at runtime, exercises v3 reads and complete v4 discovery, and prints only block/count/status evidence. It stores no wallet address, key or portfolio capture. `POOLSER_RPC_URL` can select another RPC for the live check; supply credentials through your process environment, never source files or command arguments. A sample's availability/ownership or a public provider's limits can change, so the live check is separate from deterministic tests. See [validation](docs/VALIDATION.md) for actual checks and observed limits.

`npm run test:networks` checks the configured public RPCs with a fictional address and prints only sanitized per-chain block/count/status evidence. It exits nonzero if any provider is unavailable. Provider results are observations, not guaranteed availability; see [validation](docs/VALIDATION.md).

Shared identity is pinned in [docs/brand/manifest.json](docs/brand/manifest.json). Web interface adaptations are documented in [docs/BRAND.md](docs/BRAND.md), with [prototype data flow](docs/PRIVACY.md) separately from the native privacy policy. Keep adopted files local; update hashes and the reviewed brand revision together. No build fetches brand resources or fonts. Live token/network icons use the same public artwork sources as native with an in-memory cache and stable fallbacks; demo icons are pinned locally. Appearance, list preferences, active wallet/page and live/demo mode are also remembered locally. Saving settings is explicit; Cancel restores unsaved wallet/key/provider/network edits. Names are optional; addresses are validated and deduplicated without case. Wallet removal clears only its saved preferences, last-view snapshot and scan checkpoints, preserving the other wallets and the separate Infura key. Storage is versioned and validated; migration preserves the former single-wallet setup and cache, while unavailable/corrupt/quota-limited storage produces a visible notice.

For manual presentation edge cases, run the dev server and open `/tests/presentation.html` (fictional data and public artwork only; excluded from the production build). For delayed refresh, partial failure, Pause and local persistence checks, open `/tests/refresh.html` on a separate localhost port and use Reset fictional setup. It uses encoded RPC/price fixtures and a fictional key; it is excluded from the production bundle. For saved-wallet persistence, mixed failures, quota and unavailable-storage checks, open `/tests/wallets.html` on a dedicated QA origin and use Reset two fictional wallets; reset clears only Poolser keys on that origin. For pool-statistics fixtures, open `/tests/details-review.html`: its same-origin frames exercise desktop, mobile and short screens, light/dark appearance, 200% details text, inverted assets, dynamic fees, price gaps, partial/zero/unavailable data and cache expiry. `/tests/market-live.html` separately checks public Ethereum v3/v4 pools through actual browser CORS with no key or wallet. Development fixtures are excluded from the production build. See the [native parity checklist](docs/NATIVE_PARITY.md) for remaining work.

## Next milestones

Wallet collection, operational settings and production deployment have separate [roadmap issues](https://github.com/poolser-app/.github/issues/1). Native menu-bar integration and widgets remain native features.

- [native](https://github.com/poolser-app/native): implementation reference and financial fixtures.
- [brand](https://github.com/poolser-app/brand): shared guide and original artwork.
- [website](https://github.com/poolser-app/website): product presentation, downloads, support and privacy pages.

Poolser is an independent project with no affiliation, association or connection to Uniswap Labs or the Uniswap Protocol. “Uniswap” is a trademark of Uniswap Labs. MIT; see [LICENSE](LICENSE).
