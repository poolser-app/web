# Native → web parity checklist

Audit baseline: [native 7c1e0ab](https://github.com/poolser-app/native/tree/7c1e0ab22bc952626d7dd18de14645c07ecacad6). The initial one-wallet/Ethereum prototype is in [PR #7](https://github.com/poolser-app/web/pull/7); it is not the full native product. The complete scope/order and acceptance criteria live in the [organization roadmap](https://github.com/poolser-app/.github/issues/1) and the issues below.

| Order | Remaining capability | Issue |
| --- | --- | --- |
| 1 | Original token/network artwork, stable fallbacks/cache, native fee/price/amount presentation, accessible clamped ranges and long labels | [#8](https://github.com/poolser-app/web/issues/8) — merged into the open prototype via PR #12 |
| 2 | Every native-supported chain/version, prices/native assets, enabled networks, global request budget and isolated/stale chain state | [#2](https://github.com/poolser-app/web/issues/2) — merged into the prototype via PR #14 |
| 3 | Pool references, 24h Volume/TVL/estimated yield, Assets/Position details and responsive Open in Uniswap action; later #4 supplies real dates/returns | [#9](https://github.com/poolser-app/web/issues/9) — merged into the prototype via PR #15 |
| 4 | Named/reordered wallets, All Wallets allocation/cards/navigation, persisted snapshots, full filters/sorts, hide/restore/copy/context actions | [#3](https://github.com/poolser-app/web/issues/3) — merged into the prototype via PR #16 |
| 5 | Opening dates, v3 claimed scans, v4 observations, 7/14/30D and Today charts, daily mini bars, realized/weighted APR and eligible pool-level values | [#4](https://github.com/poolser-app/web/issues/4) — merged into the prototype via PR #17 |
| 6 | Original crest/eyes entrance/blinks, linear fee water and pouring/settling, reduced motion and visibility cancellation | [#10](https://github.com/poolser-app/web/issues/10) — implemented; review/merge pending |
| 7 | Refresh/RPC/log settings, lifecycle/offline/reconnect, claimed tracking, theme/preferences, optional range alerts and sanitized diagnostics | [#11](https://github.com/poolser-app/web/issues/11) |
| 8 | Native Collect/card/batch review, wallet/network/account validation, simulation/gas, signing, pending/receipt and partial-failure reconciliation | [#5](https://github.com/poolser-app/web/issues/5) |
| 9 | Native screenshot/wording and financial-state acceptance, desktop/mobile/enlarged text, keyboard/screen readers/contrast, browser matrix and production release | [#6](https://github.com/poolser-app/web/issues/6) |

Each implementation must preserve known zero versus unknown/partial/syncing/stale, hide exclusions versus display-only filters, native information hierarchy and original locally pinned Poolser artwork. Do not invent a different web slogan, duplicated form headings or fabricated history. Required data/actions and truthful failures matter alongside appearance.

The web adapts native sheets, pointer/keyboard/touch navigation and refresh to browser controls. macOS menu-bar integration/source/flash/Quit, launch at login and WidgetKit remain native; a closed/suspended browser is not a background monitor. No account/cloud sync/shared RPC backend, PWA install or push service is implied. Production domains, hosting/privacy and the separate landing/download website remain separately tracked in the roadmap.

PRs can stack on the open prototype branch with explicit dependencies; do not merge a predecessor implicitly. An implemented issue remains open until its implementation is merged/reviewed. Work through one reviewable task at a time.

Network implementation reference: [native 2156823](https://github.com/poolser-app/native/tree/215682391bcacc9ccb55f2e051bddd608512b42f). The [capability matrix](NETWORKS.md) preserves all 13 native deployment configurations, monitors 12 networks, and identifies the three configured networks without deployments. Blast is explicitly excluded from browser monitoring. [Validation](VALIDATION.md#supported-networks-2) separates deterministic full-matrix fixtures from actual public-provider availability. Implementation remains dependent on open prototype PR #7; the local guidance cherry-pick comes from PR #13, now merged into main. The prototype PR #7 remains open toward main; this task does not merge it or deploy the application.

PR #14 review follow-up adds a local single-wallet last-view cache, saved Infura/provider/appearance/list preferences, automatic restore/refresh, a stable refresh status slot and non-navigating logo. Multi-wallet snapshot management is owned by #3; fee history remains owned by #4. The updated [data flow](PRIVACY.md) supersedes the prototype’s earlier session-only key policy.

Pool-statistics/Details parity (#9): `PositionDetailsView`, `PositionPresentation`, `PoolStatsService`, `Models` and `ChainConfig` were compared with the native implementation and its light/dark Details captures. Assets follow the card’s inverted pair order and native amount formatting; market figures use native compact USD. Position references retain v3 addresses/full v4 hashes across validated local snapshots. Details removes repeated card metrics, keeps errors readable, and has a separate full-width chain/version Uniswap action. Browser disclosures preserve the native metric explanations with keyboard/touch access.

Native service parsing discards zero or incomplete market data. The browser deliberately preserves known zero and individual unknown fields, keeping pool/position value and freshness independent; no missing field is coerced to zero. Dynamic/unknown fees suppress only estimated yield. The #9 change initially omitted history-dependent Opened/position Pool level and realized APR; #4 below now supplies eligible values. Unsupported/unindexed/CORS/timeout states and stale cached market results are explicit. [Validation and fictional captures](VALIDATION.md#pool-statistics-and-position-details-9) record the checks and limits. No shared brand changes, account/sync, signing or deployment are included.


## Saved wallets and position controls (#3)

The native references are `SavedWallet`, `WalletListDraft`, `WalletPage`, `WalletOverview`, `AllWalletsSummaryCard`, `WalletGroup`, `PositionListOptions`, `GraphitePositionCard` and Settings → Hidden Positions. Compare the native [All Wallets light](https://github.com/poolser-app/native/blob/main/docs/screenshots/redesign/all-wallets-light.png), [dark](https://github.com/poolser-app/native/blob/main/docs/screenshots/redesign/all-wallets-dark.png) and [wallet navigation](https://github.com/poolser-app/native/blob/main/docs/screenshots/redesign/wallet-navigation-light.png) captures with fictional browser fixtures.

The browser adapts wallet sheets, page dots and context menus into labelled controls that work with pointer, keyboard and touch. Public-address validation and case-insensitive identity preserve one saved entry per address; names are optional and fall back to the native middle-shortened address. Wallet order is independent of the value ordering in All Wallets. Removal is scoped to that wallet's preferences, snapshots and discovery checkpoints; the global provider/key and other wallets remain independent.

Hidden positions are exclusions, applied before summary totals and All Wallets aggregation. The same visible-position boundary must serve future history, collection and notification consumers when those milestones exist. In Range Only, attention, version and display-chain filters and all sort choices only change the displayed list. A display-chain choice never changes Settings → monitored Networks. Numeric sorts put unknowns after known zero and keep loaded-order ties; Yield (24h) is the pool-market estimate, never realized position return.

The #3 milestone left history, collection and notifications to their owning issues; #4 below now supplies genuine history, Claimed, realized/weighted APR, opening dates and eligible position Pool level. No value, water height or return is inferred from pool TVL or estimated pool yield. No signing, deployment, server account or cloud sync is included. The acceptance evidence and remaining browser coverage belong in [validation](VALIDATION.md#saved-wallets-and-position-controls-3).


## Fee history and realized returns (#4)

Native baseline 7c1e0ab was read directly: Models/WalletFeeSummary, FeeHistoryService, DailyFeeHistory, DailyFeeLedger, FeeGrowthSnapshot, FeeHistoryChart, GraphitePositionCard, PositionPresentation and the summary/All Wallets views. No native changes are included. The local brand pin remains dc734b0.

The implementation ports exact Q128/wrapping math, Collect minus DecreaseLiquidity principal, proven opening dates, minimum one-day APR eligibility, 365.25-day years and capital × age weighting. It adds real 7/14/30D summary dates/totals/average context and Today, per-position footer mini bars, eligible Details Pool level/Opened and weighted All Wallets returns. Track Claimed Fees and a confirmed wallet-scoped reset are supplied here; broader #11 scheduling/settings/notifications stay separate.

Browser adaptations deliberately preserve missing days rather than native DailyFees.trimmed's gap-to-zero rendering, require complete prices for every nonzero token term, and leave ambiguous multi-liquidity/collect days unknown instead of using the native one-change approximation. v4 uses exact inside-growth between actual refresh observations at unchanged observed liquidity; a touched accumulator retains only growth after the touch. Day allocation is explicitly estimated by elapsed local-day time, and all observation coverage is partial. Unknown/untracked v4 claims/opening dates keep its realized returns unavailable. Hidden/disabled networks are excluded; incomplete discovery preserves old observations but interrupts their baseline.

[History semantics](HISTORY.md) records bounds, persistence and financial edge cases. [Validation](VALIDATION.md#fee-history-and-realized-returns-4) records actual deterministic, browser and provider results. This is a review-ready implementation toward the open prototype, with the issue left open pending authorized merge. No merge, signing, deployment, App Store work or #10 motion is included. Earlier milestone notes above describe their own historical scope and are superseded here for #4 fields.


## Soft Crest and fee water (#10)

Native baseline `7c1e0ab22bc952626d7dd18de14645c07ecacad6` was compared directly: `PoolBrandRibbon`, `CrestShape`/`CrestEdge`, `PoolEyes`/`PoolEyeEntrance`, `PoolWater`/`Slosh`/`Wave`, and the sanitized compact, roomy and pool-level boundary captures. Native files remain unchanged; the shared brand pin remains `dc734b0513d7a642bf2bc37f391115e942daa8c7`.

The browser ports both crest/eye sizes, the original crop/gaze and masking, satin edge, entrance timing/poses, sparse/hover blinks and bounded pouring/settling. It uses browser cubic interpolation, document visibility, viewport intersection, ResizeObserver and live reduced-motion media queries. The mounted summary owns one cancellable motion lifecycle; financial content is never delayed or transformed. Water reads the existing eligible return; no history, APR, price or pool-statistics calculation changes. All Wallets stays a separate gradient surface.

[Brand guidance](BRAND.md#soft-crest-and-fee-water-motion-10) records geometry/timing and browser adaptations. [Validation](VALIDATION.md#soft-crest-and-fee-water-10) records actual checks/captures and browser/assistive-technology limits. Issue #10 remains open until an explicitly authorized merge; this change includes no merge, deployment, Collect, notifications or native implementation.
