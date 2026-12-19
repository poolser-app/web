# Prototype validation

Checked on 2026-11-15 and extended on 2026-11-16 and 2026-11-28. The browser persistence review below supersedes earlier memory-only key and portfolio behaviour; older live-read evidence is retained with its original scope. Evidence below uses public chain samples and fictional demo screenshots. No personal Infura key, private wallet configuration, real portfolio screenshot or captured RPC payload is committed.

## Deterministic checks

- `npm test`: 82 passing tests, including the previous 66 original/network/storage/pool-statistics cases and the saved-wallet, shared-budget and restore regressions below. Native parity cases cover uint256 subtraction/wraparound, high fee-growth accumulators and Q128 flooring, signed v4 packed ticks, pool IDs, holdings with token decimal scaling, quote orientation, lower-inclusive/upper-exclusive range boundaries, near-edge/full-range states, zero/dust and unavailable prices/reads.
- Encoded RPC/Multicall fixtures exercise complete v3 + v4 loading at a fixed block, owner-origin v3 `collect` simulation, partial snapshots, failed fee/metadata/ownership reads, price fallback/cache, range shrinking without gaps, 120-window work bounds, saved checkpoints/reorg overlap, lagging nodes, corrupt/quota-limited storage, retries, cancellation and sanitized errors.
- Browser-global fetch receiver regression covers both RPC and price requests. The in-app WebKit browser exposed this issue during real reads; default transports now bind the global fetch function explicitly.
- `npm run check:brand`: all four vendored assets/tokens/guide match SHA-256 hashes at brand commit `dc734b0513d7a642bf2bc37f391115e942daa8c7`.
- `npm run build`: strict TypeScript check and production Vite build pass. No backend or wallet/signing dependencies are needed.

## Public live reads

`npm run test:live` resolves public sample owners from chain instead of keeping wallet addresses in the repository. It reads funded v3 positions for one reference owner and separately discovers/loads a small v4 portfolio. Availability and ownership can change; deterministic checks do not depend on these services.

Observed sanitized result:

```json
{"status":"passed","block":"26420532","v3ReferencePositions":3,"v4Positions":1,"complete":true,"positionsWithUSD":1,"priceWarnings":1}
```

The v3 reference had three funded positions with readable pool state and simulated fees. The v4 sample completed ownership discovery against the live NFT balance and returned pool state, exact fee-growth-derived fees and a USD value. The combined one-wallet v3 + v4 path is additionally covered by the encoded fixture test.

## Browser checks

The local Vite app is tested in the in-app WebKit browser. Following native UI review, the interface uses the same fees-first summary, compact toolbar, native labels, token-pair identity and blue current-price badge. Original shared artwork/tokens remain pinned. Invented slogans and the persistent setup sidebar have been removed.

The UI revision was checked at desktop, 390px and 320px widths in light/dark mode. Tests cover attention filtering, sort selection, keyboard activation of Details/explanations, Escape dismissal and Settings cancellation restoring edited fields. Wallet/Infura have one visible field heading each, with hidden accessible labels. Price badges remain inside their tracks; money values do not split across lines. No fee history, APR or water level is fabricated.

A real public dRPC browser read completed at block **26420593** with **one funded v4 position**, readable holdings, nonzero fees, USD value and labelled range. CoinGecko failed and DefiLlama supplied the fallback price; the notice remained visible. Pausing produced an explicit partial state; reload remembered the wallet and resumed saved discovery to completion. A fictional key entered without submitting a request disappeared after reload; no real credentials were used. The sample scan checkpoint was cleared after QA. These transport/math checks remain unchanged by the UI revision. After moving settings into a dialog, Save and toolbar Refresh were also checked against public RPC for an empty nonzero test address: both returned known-zero totals and No active positions found. A reverting zero-address ownership read remained partial/unavailable rather than becoming an empty portfolio.

Screenshots contain fictional demo data and blank address/credential inputs:

- [Light desktop](screenshots/demo-light.jpg)
- [Dark desktop](screenshots/demo-dark.jpg)
- [Mobile](screenshots/demo-mobile.jpg)
- [Settings](screenshots/settings.jpg)
- [Position details](screenshots/position-details.jpg)

## Provider behaviour and limits

- dRPC's public Ethereum endpoint responded to localhost CORS preflight with an allowed origin and to a JSON-RPC POST with `Access-Control-Allow-Origin: *`. Its free provider responses can reject oversized log ranges with HTTP 400 / JSON-RPC code 35. Observed effective upstream windows shrank as low as 78 blocks. The app learns the smaller window, saves contiguous progress and bounds each refresh to 120 successful windows. A large or recently funded wallet can require many resumes; a suitable Infura project is preferable for that workload.
- PublicNode answered ordinary Ethereum reads but rejected historical logs with HTTP 403 and an archive/personal-token requirement. This is classified as access unavailable rather than an empty portfolio. It is not the selected UI public provider.
- CoinGecko was restricted/unavailable in the live environment. DefiLlama supplied the sample prices. These services have independent availability, CORS, rate and coverage limits; missing prices leave USD unavailable and partial totals explicit.
- Browser contract metadata comes from ERC-20 reads through the selected RPC, avoiding a separate metadata service or token-icon dependency. A failed decimals read never guesses 18.
- Personal Infura credentials and a project's allowed-origin/archive configuration were not supplied for this run. The Infura input/path, browser-local key handling and redacted failure behaviour are implemented; a live credentialed Infura check remains a user-project configuration check before release.

This is a local read-only multichain prototype. Saved portfolio history, transaction signing/Collect, production hosting, response security headers and a release are separate roadmap milestones.

## First native-parity task (#8)

Native baseline: `7c1e0ab22bc952626d7dd18de14645c07ecacad6`, especially TokenPairAvatar, TokenIconStore, NetworkIconStore, PositionPresentation and their tests. Added cached original artwork, native glyph colours, accurate dust/unpriced labels, native price precision, explicit clamped marker accessibility and measured/wrapping price labels. Token values below the native six-decimal display precision keep an explicit <0.000001 guard. No financial loader, account or transaction behaviour changes.

`npm test` now covers 31 deterministic cases, including artwork identity/deduplication/positive and negative caches/allowed destinations, pinned demo image hashes, native labels/precision, clamped range and measured label centres. Build, pinned shared-brand hashes and documentation links are checked separately.

WebKit loaded all three real public artwork sources into decoded images through the credential-free fetch/cache path. The development-only `/tests/presentation.html` fixture includes oversized quote symbols, dust, failed reads and full range. At 320px with 200% financial text, the document width matched the viewport and both price badges stayed horizontally and vertically within their tracks. The same states were inspected in light/dark mode. Normal demo prices retained one-line labels at 320px. This fixture is not the application route and is excluded from the production bundle.

- [Enlarged text](screenshots/presentation-large-text.jpg)
- [Dark edge cases](screenshots/presentation-edge-dark.jpg)

Remaining saved wallets/list controls, full Details/pool stats, history/returns, motion, runtime controls and Collect are tracked explicitly in the [parity checklist](NATIVE_PARITY.md).


## Supported networks (#2)

Reference: native `215682391bcacc9ccb55f2e051bddd608512b42f`, including ChainConfig, both position loaders, price/native-symbol mappings, artwork and tests. See the maintained [capability/provider matrix](NETWORKS.md).

- 44 deterministic tests pass, preserving all prior 31. New cases exercise every supported chain at its own fixed block, v3-only exclusions, unsupported deployments, wrong-chain rejection before ownership/discovery, enabled-network validation/storage failure, global serial credit spacing/retries/cancellation, identical NFT IDs across wallet/chain/version, chain-isolated pause/resume cursors, stale snapshot retention/recovery, failed ownership, zero versus unknown, native-symbol/wrapper/platform mapping and ZKsync Multicall splitting/single-read fallback.
- `npm run build` passes TypeScript and production bundling. `npm run check:brand` verifies the unchanged locally pinned shared identity. The network fixture remains development-only in `/tests/presentation.html#networks` and is excluded from the production build.
- The existing `npm run test:live` public Ethereum integration check also passed after the network changes, with three funded v3 reference positions and one fully discovered v4 position:

```json
{"status":"passed","block":"26425756","v3ReferencePositions":3,"v4Positions":1,"complete":true,"positionsWithUSD":1,"priceWarnings":1}
```

- `npm run test:networks` uses configured public RPCs with a fictional nonzero address, no key and no saved wallet configuration. The initial full-native run completed fixed-block ownership reads with known-zero results on 12 chains; Blast was unavailable. The command intentionally exited nonzero for incomplete provider coverage. No wallet, credential, raw RPC response or portfolio capture is stored by this check.

Sanitized observed blocks from that run:

| Network | Block | Status |
| --- | ---: | --- |
| Ethereum | 26425711 | ready |
| Base | 58095734 | ready |
| Arbitrum | 524668404 | ready |
| Optimism | 159605372 | ready |
| Polygon | 97402703 | ready |
| Blast | unavailable | unavailable |
| Avalanche | 100453364 | ready |
| Celo | 82908765 | ready |
| ZKsync | 72967046 | ready |
| BSC | 133877446 | ready |
| MegaETH | 32012513 | ready |
| Monad | 122666015 | ready |
| Unichain | 64061165 | ready |

Blast dRPC answered `eth_chainId` (81457) but rejected `eth_blockNumber`. The official/public alternatives checked in this environment were unavailable or denied access. BSC failed transiently in the first run and passed on repeat; this is why capability and provider availability remain separate. These live checks validate connections/deployed ownership reads, not funded positions and historical-log coverage on every chain; encoded funded-position/discovery fixtures cover the complete matrix. No live Infura project was used.

Browser QA used native browser controls against the local Vite server in Dia and Chrome. Base/ZKsync completed independently at blocks 58094922/72967008. A Chrome read of Ethereum, Base, Blast and BSC preserved an explicit Blast unavailable notice and partial/unknown totals while the other chains completed. An empty network selection was rejected; unsupported deployments were disabled and labelled. Reload retained enabled networks and the fictional wallet, cleared a fictional unsubmitted key, and did not retain portfolio data. Settings Cancel/Escape restored network edits. The fictional mixed ready/stale/unavailable fixture showed the original chain block/time, partial totals and stale card captions/accessibility names. Light/dark and a 375px iPhone SE viewport with 200% financial text were inspected; stale captions wrapped without losing their labels or amounts. A broader browser/screen-reader/contrast matrix remains part of release acceptance (#6); no such full-matrix claim is made here.


### Blast scope adjustment

Blast is excluded from browser monitoring by product scope. Its native deployment configuration remains reference-only; it is absent from Settings and the live matrix, and aggregate requests reject a selection containing it before any RPC reads. Saved mixed selections drop Blast with a notice and retain valid remaining networks; a Blast-only or corrupt selection falls back visibly to Ethereum for review. The regression fixture covers migration, validation and zero requests for an excluded selection. The maintained monitoring matrix now contains 12 networks; the earlier 13-network failure evidence above is historical.

After the exclusion, `npm run test:networks` passed (exit 0) on all 12 monitored networks with the fictional address: Ethereum at block 26425970, Base 58111297, Arbitrum 524678922, Optimism 159606929, Polygon 97404778, Avalanche 100456674, Celo 82911876, ZKsync 72967872, BSC 133884371, MegaETH 32015625, Monad 122676259 and Unichain 64064277. The sanitized aggregate result was:

```json
{"complete":true,"ready":12,"unavailable":0,"walletStored":false,"credentialsUsed":false}
```

`npm test` passes all 44 cases; build and the pinned brand check pass after this scope adjustment.


## Refresh and browser persistence review (2026-11-28, PR #14)

Settings now persist only in browser localStorage: wallet, provider, key, enabled networks, appearance, sorting/filter choice and live/demo mode. The last single-wallet financial snapshot is a separate validated cache, restored as stale with original chain blocks/timestamps and unknown amounts. Valid live settings start one RPC refresh on reload. The key has its own removable entry; it is plain text accessible to same-origin scripts and anyone with browser-profile access. Forget removes the entry immediately, including when Settings is then cancelled. No application server, account, proxy, synchronization or signing dependency was added. RPC and existing price/artwork requests still go directly to their configured providers.

The interface reserves space for refresh status and the partial-total explanation. It shows the active phase, completed-network count, Pause and a progress bar. Financial values/cards remain unchanged during a refresh; accumulated chain results are committed together at completion or Pause, retaining failed chains as stale. The visible card's scroll offset is preserved even when new prices reorder the list. The logo focuses the portfolio and returns to the top without document navigation. Reduced motion disables refresh-icon rotation.

Validation:

- All 52 deterministic tests pass. Eight new storage cases cover settings/key persistence and separation, Forget, corrupt/blocked/quota-limited storage and truthful deletion errors, stale financial restore with original nulls/blocks/times, failed-refresh retention, wallet/network isolation, malformed financial caches, known-zero snapshots and offline demo restoration.
- Strict TypeScript and the production Vite build pass. The pinned shared-brand hash check passes; assets/tokens are unchanged. No new dependency was added.
- In-app WebKit checks use the maintained development-only `/tests/refresh.html` route, encoded Ethereum/Base RPC and price responses, a fictional wallet and `fictional-project-key`. These responses do not contact a real Infura project. The fixture is excluded from the production bundle.
- Reload restored the portfolio as stale before automatic fixture refresh and retained provider/key, theme and fee sorting. Logo clicks retained the portfolio and configuration. Forget followed by Cancel and reload did not restore the key or start Infura requests; selecting public RPC remained usable.
- During delayed refresh, displayed financial values stayed unchanged; updated prices appeared at completion and reordered cards. At 320px, the tracked visible card retained exactly the same vertical offset before/after that reorder. The idle and busy status container heights both measured 87.3984375 CSS pixels with the standard text size; the document had no horizontal overflow. Light/dark states were inspected.
- Pause kept existing cards and explicit stale/partial labels. With Base forced to fail, Ethereum advanced to a new fixture block while Base retained its original block/data as stale; totals stayed partial and the provider notice remained redacted.

This follow-up did not repeat the public 12-network scan or funded Ethereum integration run; their observed results above are historical. A live credentialed Infura check and the broader browser/screen-reader/contrast release matrix remain outstanding. The cache is a last view for one wallet; saved-wallet management, history, Collect and production publishing remain separate milestones.


### Dismissible refresh status

The later PR #14 UI review replaces the reserved top status with a floating bottom status outside document flow. Completed live refreshes auto-hide after five seconds; × dismisses immediately and returns focus to Refresh. Keyboard focus inside the status suspends the timer. New refreshes show progress again; partial/stale/paused status stays until dismissed, and independent read notices remain visible in the portfolio.

In-app WebKit fixture checks verified automatic hiding, keyboard dismissal, focus return, timer suspension beyond five seconds and reappearance on the next refresh. The summary stayed at exactly the same vertical offset before/after auto-hide. At 320px the status stayed inside the viewport (12px to 308px) with no horizontal overflow. A forced Base failure remained visible beyond five seconds, and dismissing its status left the redacted provider warning and stale chain data visible. Production TypeScript/build and pinned brand checks pass; no data transport or financial logic changed.


### Compact status visual review

The success status now uses one content-sized row with a check glyph and ×, instead of a card-width surface, repeated RPC explanation and reserved idle progress space. It uses the existing strong/onStrong token pair: petrol/white in light appearance and ice/petrol in dark. Foreground/background contrast computes to 11.73:1 and 10.46:1 respectively; shared tokens/artwork are unchanged.

WebKit fictional-fixture review checked light desktop and dark 320px active/completed states. Success measured approximately 223 × 58 CSS pixels; its close target stayed 44 × 44. Active mobile status fit between x=16 and x=304 without horizontal overflow, with phase, network count and Pause still available. Keyboard close and five-second auto-hide passed again, and the summary's vertical offset did not change when the status disappeared. TypeScript/production build and pinned brand checks pass. No financial/storage/transport logic changed.


## Final PR #14 review (2026-11-28)

Reviewed the complete stacked diff against prototype commit `d10fe4c6484d7e7422f73f3b652b2f7847aaac48`: native configuration/capabilities, chain-specific fixed-block loading, ownership/discovery, shared pacing/cancellation, price/native mappings, persisted settings/key/snapshot validation, UI lifecycle and the test/build/guidance changes. Rechecked 208 native configuration fields across all 16 reference networks against native `215682391bcacc9ccb55f2e051bddd608512b42f`; they match. Browser monitoring continues to exclude Blast and disable the three undeployed configurations.

Fixed two freshness/persistence presentation defects found in review:

- Aggregate `updatedAt` used the refresh-attempt clock even when all chain data stayed stale. It now follows the newest actual chain snapshot timestamp; failed/paused attempts retain the original time. With no chain snapshot, the footer shows No portfolio data available instead of a misleading new update time or epoch date. The added regression test failed before the fix and covers all-failed first loads, all-stale baselines, mixed outcomes and cancellation.
- Pause claimed progress was saved even when browser storage could reject writes. Pause now confirms only that work stopped; existing storage/scan warnings describe whether persistence succeeded.

All 53 deterministic tests, strict TypeScript/production build and pinned brand hashes pass. WebKit's fictional refresh fixture now includes Reset with unavailable RPC: all-failed initial reads showed unavailable USD dashes and no available-data timestamp; Pause kept the prior data timestamp and stale cards. No personal Infura project was accessed.

A fresh public network run returned 11 ready networks and BSC partial. BSC returned the same incomplete ownership state on an isolated repeat; a further direct probe received the sanitized RPC busy/rate-limit error after built-in retries. The matrix correctly exited nonzero, kept BSC unknown/partial and did not manufacture zero balances. This is observed public-provider availability, not evidence that funded positions or historical logs work on every chain. Earlier 12/12 observations above remain historical.


The fresh funded Ethereum check also passed with the public provider, using on-chain sample owners and memory-only discovery storage:

```json
{"status":"passed","block":"26513824","v3ReferencePositions":3,"v4Positions":1,"complete":true,"positionsWithUSD":1,"priceWarnings":1}
```

This confirms the actual v3 collect simulation and funded v4 discovery/state/fee path for that sample. It does not replace a project's own Infura/origin check or the broader release browser/accessibility matrix. That validation run did not merge or deploy anything. PR #14 was subsequently merged into the prototype; PR #7 remains open against main.

## Pool statistics and Position details (#9)

Validated 2026-11-28 against the native `PositionDetailsView`, `PositionPresentation`, `PoolStatsService`, `Models` and native network mapping, including the native light/dark Details captures. The change is scoped to the prototype after merged PR #14. PR #7 remains open against main; this work does not merge it or deploy anything.

- **64 deterministic tests pass**, including v3 address/v4 full PoolKey-hash retention and snapshot migration/validation, all native market mappings and unsupported chain/versions, known-zero/partial/malformed values, unknown/dynamic fee suppression, annualization, browser-like CORS/HTTP/timeout failures, safe errors, five-minute raw-stat cache/dedup, independent chain keys, stale fallback/original fetched time, retry cooldown, serial pacing and bounded queue/cache eviction. Existing fixed-block integer/fee/range/price/storage tests still pass.
- **`npm run build` and `npm run check:brand` pass.** No dependency was added; all four pinned brand copies match `dc734b0513d7a642bf2bc37f391115e942daa8c7`. Development fixtures are excluded from the production bundle.
- **Chrome browser QA:** the same-origin `/tests/details-review.html` viewport harness exercised desktop 1100×760, mobile 390×750 and short 320×480, light/dark and 200% details text. Desktop Details measured 360×409 CSS px. Mobile used 366px width with a 44px full-width action; at 320×480/200%, the dialog measured 296×456, body 219px with 943px scroll content, and the action remained visible (96px after wrapping). No document horizontal overflow occurred. Enlarged Assets stacked; keyboard navigation scrolled to Pool yield and opened its full explanation, growing scroll content to 1668px without hiding Done or the action. Tab/Shift-Tab wrapped inside Details; Escape returned focus to its trigger. Fresh reopening reused the same request; expiring/failing a request retained explicitly stale statistics and the original fetched timestamp. Unsupported MegaETH made no market request. Partial TVL suppressed yield, known zero volume yielded 0.0%, unread holdings stayed dashes with detailed errors, and missing USD prices preserved raw card fees and ordered Assets.
- **Actual browser CORS:** `/tests/market-live.html` returned ready GeckoTerminal responses directly from Chrome for the public Ethereum v3 USDC/WETH pool `0x88e6A0c2dDD26FEEb64F039a2c41296FcB3f5640` and the v4 ETH/USDC PoolKey hash `0x21c67e77068de97969ba93d4aab21826d33ca12bb9f565d8496e8fda8a82ca27` (fee 500, tick spacing 10, zero hooks). Both supplied volume and TVL and a finite pool-yield estimate. No wallet, provider key, account or RPC was used for these probes. This is observed access for those public pools, not guaranteed indexing/CORS/availability on every network or pool.

The final review checked all callers of the position/fee changes, legacy cached snapshots, market cache/request/failure boundaries, pool/position financial separation and dialog sizing/focus. It fixed focus return/containment, the browser’s default dialog max-width shrinking at enlarged text, unsupported version requests and duplicate stale wording. No contract arithmetic changed; market failures cannot affect portfolio completeness or snapshot timestamps.

### Fictional captures

These are cropped browser captures from the fixture data only; browser profile controls, wallets and credentials are excluded. The timestamps in cache-expiry fixtures use an artificial clock.

| State | Capture |
| --- | --- |
| Compact desktop, inverted Assets, pool estimates | [Desktop](screenshots/pool-details-desktop.jpg) |
| Roomier mobile with separate bottom action | [Mobile](screenshots/pool-details-mobile.jpg) |
| Short screen, dark, 200% text | [Enlarged](screenshots/pool-details-large.jpg), [scrolled yield explanation](screenshots/pool-details-large-help.jpg) |
| v4 dynamic fee with unknown yield | [Dynamic fee](screenshots/pool-details-dynamic.jpg) |
| Expired cache and failed/CORS read | [Stale pool data](screenshots/pool-details-stale.jpg) |
| Known volume, missing TVL/yield | [Partial market data](screenshots/pool-details-partial.jpg) |
| Native network without a market API mapping | [Unsupported API](screenshots/pool-details-unsupported.jpg) |
| Price gaps preserve raw fees and Assets | [Card](screenshots/pool-details-unpriced-card.jpg), [Details](screenshots/pool-details-unpriced.jpg) |
| Unread holdings/reference with detailed failures | [Unavailable reads](screenshots/pool-details-unread.jpg) |

Opening dates, claimed-history-derived position Pool level and realized APR remain dependent on #4 and are omitted/unavailable. Native parsing rejects zero/incomplete market results; the browser deliberately retains explicit zero and per-field unknown values instead of manufacturing missing zeros. Pool yield remains an estimate for the whole pool, including when the position is out of range. No live credentialed Infura or refreshed RPC network matrix was run for #9; the latest prior matrix observation remains 11 ready and BSC partial/busy. The broader Safari/Firefox, physical mobile, assistive-technology and release accessibility matrix remains outstanding. No merge or deployment was performed.


## Final PR #15 code review (2026-11-28)

Reviewed the full pool-statistics/Details diff against the prototype base: retained v3/v4 pool identities and legacy snapshot handling, native network mappings and fee units, pool/position financial separation, market parsing and raw-stat cache keys, deduplication/pacing/queue limits, failure/stale/privacy boundaries, and dialog focus/scrolling/disclosures. No contract arithmetic changed.

Fixed two request-boundary defects, each reproduced by a failing regression before the fix:

- The 15-second timeout started only after queue admission, allowing a newly opened pool to wait behind many earlier requests. Its deadline now includes queue waiting. Expired queued reads do not start an API request, and prior stats retain their stale status and original fetch time.
- The 1 MB guard checked `response.text()` only after buffering the complete body. Responses are now read as bounded byte streams and cancelled once the decoded-body byte count exceeds the limit. Oversized declared bodies also abort the request.

Fresh cache reopening also starts in the ready state instead of briefly announcing its current figures as stale/loading. Error text remains redacted. All 66 tests, strict TypeScript/production build and pinned brand checks pass; no new dependency was added.

WebKit follow-up used fictional fixtures on a separate localhost origin. Ready data loaded through the stream reader; reopening reused one market request with `aria-busy=false` and no stale wording. Expiry plus a failed read retained Volume/TVL/yield and the exact original fetched time. Partial TVL left both TVL/yield unavailable; dynamic v4 fees retained known Volume/TVL while suppressing yield. Escape returned focus to the Details trigger. At 320×480 with 200% text/dark appearance, the dialog measured 296×456, the body scrolled, the bottom action remained visible and there was no document horizontal overflow; opening the full yield explanation kept the action reachable.

The public v3 and v4 probe pages both returned ready GeckoTerminal Volume/TVL responses directly in WebKit after the streaming change. No wallet, Infura key or RPC request was used. This extends the earlier Chrome evidence for those same public Ethereum pools; it does not guarantee indexing/CORS on every pool or network. Full Safari/Firefox application, physical-device and assistive-technology release checks remain outstanding, alongside the separate #4 history-dependent dates/returns/position Pool level. PR #15 and #7 remain unmerged; nothing was deployed.


## Saved wallets and position controls (#3)

The native reference review covered `SavedWallet`, `WalletListDraft`, `WalletPage`, `WalletOverview`, `AllWalletsSummaryCard`, `WalletGroup`, `PositionListOptions`, position card actions and Settings → Hidden Positions. The implemented native All Wallets light/dark and wallet-navigation captures supplied the aggregate hierarchy, saved-wallet colours, labelled allocation and separate position disclosure. Shared artwork and palette remain pinned; these are browser interaction/layout adaptations.

The development-only `/tests/wallets.html` fixture provides two fictional named wallets and encoded Ethereum/Base reads, delayed refresh, a Tide/Base failure, reload/restore, corrupt wallet state, quota and unavailable-storage switches. It does not use personal credentials, real portfolios or external provider reads. Its reset action clears only Poolser keys on that dedicated QA origin. The fixture is excluded from the production build.

This milestone keeps Claimed and realized/weighted APR unavailable, and opening dates/eligible position Pool level omitted. History, collection, notifications, production deployment and a comprehensive browser/assistive-technology acceptance matrix remain separately tracked. Public-provider availability observations above retain their original date and scope; no new twelve-network availability guarantee is inferred from fictional wallet checks.


For #3, `npm test` passes 83 deterministic cases; `npm run build` passes strict TypeScript and production bundling; `npm run check:brand` passes the unchanged pinned asset/token/guide hashes. New fixtures cover case-insensitive wallet validation/deduplication, stable saved colours and names, legacy migration without embedded credentials, per-wallet original blocks/times/nulls/errors, scoped removal, malformed/versioned/unavailable/quota storage, hidden identities across wallet/chain/version/NFT, totals versus display filters, known-range positions with unread fees, unknown-last/stable numeric sorts, shared cross-wallet request/retry spacing and cancellation/resume.

Source review covers explicit pending-edit completion before Save, key-free local wallet management, wallet-scoped update timestamps, consistent attention counts, stable numeric NFT exclusions, keyboard-accessible allocation highlighting, refreshed yield-sort identities, preserved entered-address casing and cleanup after failed storage writes. Requests from superseded edits cannot commit to a removed wallet identity. Browser execution is recorded separately below; source/deterministic checks do not imply actual screen-reader coverage.


### Chromium presentation and keyboard checks

On 2026-11-28 an isolated headless Chromium run loaded the offline fictional demo on a dedicated localhost port. The desktop browser integration did not connect (unavailable/timeouts), so it was not used as browser acceptance evidence for this run. No production service, personal credential, wallet connection or real portfolio was involved; no runtime dependency was added to the repository.

The run passed light/dark appearance at a 1024px desktop viewport, a 320×480 viewport, and the same narrow viewport with the root HTML font size doubled to 200%. Both narrow checks had no document horizontal overflow. All Wallets contained no single-wallet crest. Both wallet disclosures began collapsed; opening one set its expanded state and displayed its list. Position Details opened at the enlarged narrow size, a Tab key remained inside the dialog, Escape closed it and returned focus to the original Details button. The page reported no JavaScript errors. These are viewport/keyboard checks, not a physical-device or touch-session result, and the single Tab assertion does not replace comprehensive assistive-technology testing.

Fictional demo captures were visually reviewed:

| State | Capture |
| --- | --- |
| Light desktop, initially collapsed wallets | [All Wallets light](screenshots/all-wallets-light.png) |
| Dark desktop, one expanded wallet | [All Wallets dark](screenshots/all-wallets-dark.png) |
| 320×480 dark viewport | [All Wallets mobile layout](screenshots/all-wallets-mobile.png) |
| 320×480 dark viewport, 200% root text size | [All Wallets enlarged text](screenshots/all-wallets-large.png) |

A comprehensive actual screen-reader, touch, physical-device and browser matrix remains outstanding under #6. This Chromium run does not establish Safari/Firefox coverage, continuous closed-browser monitoring or current live RPC-provider availability.

On 2026-11-29, the final Chromium rerun also verified that the enlarged All Wallets total is keyboard-focusable, retains its full accessible amount, and scrolls horizontally with arrow keys. Unavailable-only saved wallets retain original per-network errors with null chain timestamps and unknown totals after reload. Canonical decimal NFT IDs reject duplicate numeric aliases in cached data.

### Saved-wallet browser regression checks (2026-11-29)

Isolated headless Chromium checks against `/tests/wallets.html` passed:

- Known All Wallets totals, default collapsed groups and retained expansion after refresh; wallet-scoped filters survived reload, did not leak across wallet pages and left totals unchanged.
- Hide changed aggregate totals; Settings → Hidden Positions → Show restored the exact total. Pending edits disabled Save, Enter applied them, case-insensitive duplicates were rejected, and names, entered address case and reorder survived reload.
- A quota failure preserved the previous on-disk wallet list and snapshots. Retrying Save after restoring storage cleaned only the removed wallet, preserving another wallet and the separate global key. Local wallet management worked with no key; an unloaded selected wallet showed no fabricated update date.
- A Tide/Base failure retained that chain's original block/time and visible stale error while another wallet succeeded. Partial totals included the retained values. Pause kept existing totals; resume recovered ready data. Removing a wallet during refresh cancelled superseded work and left no recreated snapshot/checkpoint for that wallet.
- Full-address, Position ID and Pool ID/Address copy returned their full fictional identifiers. Open in Uniswap remained a separate correct external link. Corrupt/unavailable storage showed notices without automatic reads or key disclosure. No uncaught browser errors occurred.
- At simulated 320×480 touch input, wallet disclosure/navigation and Hide/Show worked without document overflow. This emulates touch input and is not a physical-device result.
- Restored wallets with only unavailable reads showed unknown totals/counts and no zero or epoch timestamp. Add/Edit focused the name field; Enter applied an edit and focused Save; Enter on Cancel discarded the edit. Settings retained Tab/Shift-Tab focus and closed on Escape.

The final light/dark/narrow/200% presentation rerun passed after these fixes. Browser checks use temporary profiles and fictional data, without modifying an existing browser session. No new runtime or test dependency is committed. Full screen-reader, physical-device and Safari/Firefox application coverage remains a release acceptance gap.

Allocation keyboard activation was also verified at 320×480: Enter on a legend entry focused the matching visible wallet header, retained its highlight and exposed the count/value descriptions; Enter then opened that wallet.

## Fee history and realized returns (#4)

Validated 29 November 2026 in an isolated web clone on top of prototype commit `dcf9aa4` (merged #14/#15/#16). Base remains `codex/web-prototype`; prototype #7 toward main remains open. Native baseline `7c1e0ab` was read directly, including financial math/services/views and actual compact/card screenshots. No native changes, merge or deployment are included. The local shared brand revision remains `dc734b0513d7a642bf2bc37f391115e942daa8c7`.

### Deterministic checks

106 Node tests pass, comprising the existing 83 and 23 new financial/history/RPC regressions. Strict TypeScript/production build and pinned brand hash checks pass. Cases include uint256 wrapping/high accumulators/Q128/6-and-18 decimal scaling, native one-liquidity-change math, Collect minus principal, completed no-Collect zero, price gaps/token labels, exact mint/time searches, minimum one-day age, capital × age weighting, hidden exclusions, missing-versus-zero days and real calendar/DST/non-hour-zone boundaries.

Persistence/recovery cases cover adaptive bounded/resumed scans without duplicate sums, partial APR suppression, archive failure, cancelled windows, reset rejecting late writes, schema/size/value corruption, quota/unavailable/removal failures, whitelist stripping accidental credential fields, timezone reloads, reorg/lagging-node/mid-run fork invalidation and one shared serial budget across two wallets' history reads. Two regressions exercise a cached two-position v4 history followed by missing discovery or failed-position `pool=null`, reload and recovery: prior days remain, the baseline is interrupted and the missing interval earns no invented amount. Empty incomplete ownership preserves history; proven complete empty ownership, explicit Hide and scoped Reset may clear it. Disabled networks break observation baselines. Streamed RPC bodies stop/cancel above 8 MB.

### Actual browser review

An isolated headless Google Chrome profile exercised `/tests/history.html` and the real App with fictional offline demo data. There were no page exceptions. Checked 7/14/30 calendar slots; hover/focus/tap/Enter and Arrow/Home/End date/value parity; recorded totals/average context and known-zero/unknown/partial bars; single Today output; footer day counts/mini bars and Today/best-day explanation; claimed token amounts without USD; syncing/unknown/young/zero/gap fixtures; Details Opened/eligible position Pool level, keyboard Escape and focus return; and All Wallets' eligible weighted APR/partial claims with no aggregate crest/Pool level/water.

Light/dark layouts were checked at desktop width and 320×480, including 200% root text, reachable Done and no document-width overflow. A touch-enabled context exercised period/bar activation. A controlled browser clock advanced across local midnight and verified that the new dated Today slot stayed unavailable, with no blue data bar and no invented observation. The real Settings form was checked for Track Claimed Fees Save/Cancel/reopen/reload and the two-step wallet-specific reset/Keep history flow without a key or live wallet request. Captures contain only fictional portfolios:

- [Desktop](screenshots/history-light.png), [real App](screenshots/history-app.png).
- [Mobile light](screenshots/history-light-mobile.png), [mobile dark](screenshots/history-dark-mobile.png).
- [200% light](screenshots/history-light-large.png), [200% dark](screenshots/history-dark-large.png).

The fixtures and optional public CORS probe (`/tests/history-live.html`) are excluded from the production bundle. Full screen-reader, physical-device, Safari/Firefox and final application release acceptance remain under #6. These checks do not claim full assistive-technology acceptance or all-provider availability.

### Public RPC evidence and limits

`POOLSER_RPC_URL=https://ethereum-rpc.publicnode.com npm run test:history:live` dynamically discovered a recent public v3 sample without saving/printing its owner, NFT ID, amounts or portfolio. At block **26,521,703**, actual headers and exact fee-growth fields were read and a resumable checkpoint was kept. Historical creation was **not** located, claimed status remained **syncing**, and **0** daily records were inferred: the provider returned the sanitized archive-access limitation. The checkpoint/current-read probe passed; complete live archive reconstruction did not. Deterministic encoded contract/log fixtures cover complete reconstruction and the failure/resume boundaries. No personal Infura key was requested or used.

The default dRPC attempt did not obtain a funded sample after its log-window restrictions; no complete-history result is claimed for it. Actual browser CORS through PublicNode at block **26,521,713** passed `eth_blockNumber`, the new `eth_getBlockByNumber` path and two current public pool-growth reads, with no wallet/key request. That browser probe establishes current CORS reads only, not historical archive coverage. These block/provider observations may change; they are not a 12-network availability matrix.

### Review fixes and remaining constraints

Review corrected pruning that previously treated a temporarily missing/failed position as a sale and could erase irreplaceable v4 days. It also corrected known metric screen-reader labels hiding their displayed amounts, reset/snapshot fallback interactions, disabled-network observation baselines, final-head failure suppression, finalising prior-day partial records, local-midnight label rollover, restored corrupt-history notices before refresh and bounded RPC body reading. The regression suite and browser cases were rerun after the applicable changes.

Full all-time v3 history can require many bounded passes and a provider with historical state/log access; the application never promotes a capped/failed pass to complete. It conservatively omits ambiguous liquidity/Collect days instead of native's approximate interpolation. v4 claims/opening dates remain untracked, and observed daily allocation is explicitly partial/estimated rather than continuous closed-page monitoring. Cache/storage bounds are visible and can leave additional histories unavailable. Shared brand/artwork/motion are unchanged. #10 crest/water motion, broader #11 lifecycle/settings/notifications, signing/Collect and production remain outside this change. Issue #4 stays open for authorized review/merge.


### Syncing follow-up

The first implementation capped history work per Refresh without automatically continuing, so an idle page could retain Syncing indefinitely. The follow-up publishes balances first and continues finite work at that same fixed block, in bounded passes on the existing global budget. Up to 50 NFTs share a claimed-log window; independently persisted ceilings prevent overlap from double-counting. Visible per-position percentages/block counts and the history-only phase distinguish actual work, Pause and provider-blocked Unavailable states.

113 deterministic tests pass after the follow-up. New regressions cover automatic completion beyond one work bound, a two-NFT history sharing 30 windows rather than 60, different saved ceilings without duplicate Collect sums, cancellation/reset between passes, bounded archive failure, checkpoint failure without an infinite loop, a daily queue larger than 12 positions and wallet-level history updates preserving fixed-block balances/times and v4 observation counts.

The real App was exercised through `/tests/history-sync.html` on a separate QA origin with mocked RPC and accelerated fixture pacing. Two fictional v3 positions completed claimed history and 30 daily records automatically, without another Refresh. Pause kept results/checkpoints and Refresh resumed. The blocked variant stopped with visible sanitized archive errors and Unavailable rather than idle Syncing. These fixtures contain only fictional wallets and never make an external RPC request; transport pacing remains separately tested. The user's live preview was observed advancing through actual checkpoint counts without extracting or persisting credentials or a portfolio snapshot. Historical-provider limits can still leave a position explicitly unavailable; no complete-history state is inferred from a work cap or error.

## Soft Crest and fee water (#10)

Validated 29 November 2026 in an isolated clone from `8af6b9aa2b72f0d820589541ba6e7d714baa43ec` (merged history PR #17), with base `codex/web-prototype`. Prototype #7 remains open toward main. The native reference checkout and existing history preview were untouched; QA used a separate localhost origin on port 5188. Native `PoolBrand.swift` and `GraphitePositionCard.swift` matched the audited `7c1e0ab22bc952626d7dd18de14645c07ecacad6` files byte-for-byte. Their actual compact/roomy and light/dark pool-level captures were inspected alongside the browser results. Shared brand revision remains `dc734b0513d7a642bf2bc37f391115e942daa8c7`; no shared asset, token or font adoption was needed.

### Deterministic checks

128 Node tests pass, including 15 new motion/geometry/eligibility/contrast tests. New cases cover full-height 0/25/50/100/150% fills, empty/full boundaries, tapering waves, invalid inputs, native eye phase timings/poses, damped slosh, finite frame work, ordinary refresh without replay, sparse 12–24 second waits, hover rate limiting, background/offscreen cancellation and resume, reduced motion at mount and during entrance/blink/pouring, disposal/late callbacks, history/price/error/hidden eligibility and the existing APR age floor. No financial formula or history synchronization code changed.

Strict TypeScript/production build and local pinned-brand hash checks pass. Diff/local Markdown link checks and staged/full-change secret checks pass. Existing history reconstruction, continuation/batching/checkpoints, Pause/resume and snapshot tests remain in the passing suite. These deterministic checks do not claim a fresh live RPC/archive-provider matrix.

### Actual browser review

An isolated Chromium profile exercised the real summary through `/tests/motion.html`, without external requests, keys or saved live wallets. The matrix covered 0/25/50/100/150% at 1000px and 320px viewport widths in both appearances (20 combinations). Assertions checked exact 40/62px crest and 34/52px eye sizes, full-card surface heights, truly empty/full paths, the actual labelled percentage above 100%, opaque semantic jade/blue bars, hidden decorative accessibility content and no document-width overflow. Unknown, syncing, paused, provider-blocked and missing-price fixtures had no water; the young-position case preserved the existing level/APR distinction. Light/dark 320px layouts at 200% root text kept figures and explanations usable.

A controlled browser clock captured the peek (440ms), retreat (730ms), pop (980ms) and settle (1500ms), with financial figures present from the first frame and identical metric bounding boxes throughout. The water reached its target and stopped settling after three seconds. The actual 12-second scheduled blink, brief pointer-hover blink, ordinary snapshot refresh, unmount during a blink, live Reduced Motion change during entrance/pouring, preference restoration without replay and real offscreen IntersectionObserver cancellation/resume passed. Initial reduced motion used only the 150ms eye opacity dissolve, flat immediate water and no blink over a 25-second browser-clock interval.

A separate headed Chromium run used a temporary default profile without focus emulation and switched to another tab. Actual `document.visibilityState` changed to `hidden`; the active entrance/pour settled, stayed fixed while hidden, and returned to `visible` without replay. This checks real browser visibility events, rather than substituting a synthetic visibility property. Timer disposal and late callback rejection are also covered with the deterministic scheduler.

The real StrictMode App was reviewed with offline demo data: All Wallets retained its gradient and had no crest/water/Pool level; opening a wallet mounted the signature; Refresh preserved the selected wallet, stable financial geometry and settled eyes/water; returning to All Wallets removed the decoration. Touch date/period activation, keyboard chart values, Pool level explanation/Escape/focus return and narrow layout passed. No page exceptions or external requests occurred in the final fixture/App reviews.

Full-water compositing was checked against the pinned sRGB gradient and front/back opacities, including either single layer and the combined surface. Worst secondary-text contrast is **4.67:1 light / 4.56:1 dark**; primary text exceeds 4.5:1 and opaque jade/blue data bars exceed 3:1. Actual captures were inspected to confirm that water stays behind figures, chart and crest, with no opaque strip hiding high fill.

### Fictional captures

| Case | Captures |
| --- | --- |
| Full summary, 0/25/50/100/150% | [Light](screenshots/motion-boundaries-light.png), [dark](screenshots/motion-boundaries-dark.png) |
| Desktop, half/full (>100%) | [Light half](screenshots/motion-light-desktop-half.png), [light full](screenshots/motion-light-desktop-full.png), [dark half](screenshots/motion-dark-desktop-half.png), [dark full](screenshots/motion-dark-desktop-full.png) |
| 320px mobile, half/full (>100%) | [Light half](screenshots/motion-light-mobile-half.png), [light full](screenshots/motion-light-mobile-full.png), [dark half](screenshots/motion-dark-mobile-half.png), [dark full](screenshots/motion-dark-mobile-full.png) |
| 200% text at 320px | [Light](screenshots/motion-light-large.png), [dark](screenshots/motion-dark-large.png) |
| Native entrance phases | [Peek](screenshots/motion-peek.png), [retreat](screenshots/motion-retreat.png), [pop](screenshots/motion-pop.png), [settle](screenshots/motion-settle.png) |
| Real offline App / unavailable fill | [Wallet summary](screenshots/motion-app.png), [syncing](screenshots/motion-syncing.png) |

The boundary strip arranges actual rendered fixture summaries in separate same-origin frames; it does not paint or substitute water/financial content. Fixtures expose `level`, `state`, `theme` and `large` URL options plus ordinary-refresh/unmount controls. They are excluded from the production build. Captures contain only fictional data; no personal RPC key or wallet snapshot was requested, read or persisted.

### Review fixes and limits

Browser review caught an unbound native `requestAnimationFrame` invocation; callbacks now use browser-bound wrappers. It also found that demo Refresh discarded wallet selection and remounted the overview; refreshing an already open demo now keeps its wallet/list state. The affected real-App and lifecycle checks passed after the fixes. Production history, pricing, eligibility, hidden/network exclusions and automatic bounded synchronization were not rewritten.

The browser preserves native geometry, artwork and phase targets, using cubic smoothstep interpolation between eye targets rather than claiming identical SwiftUI interpolation at every subframe. It adapts native scene activity to document visibility plus viewport intersection. Safari/Firefox, physical devices and a full screen-reader audit remain release acceptance work under #6; browser role/keyboard/touch checks here do not replace that matrix. Public RPC/archive availability was not retested for this visual change. No merge, deployment, Collect/signing, notifications, native or App Store change is included. Issue #10 remains open pending explicitly authorized review/merge. GitHub checks, when unreported, are not a CI pass.

## Operational settings and browser lifecycle (#11)

Baseline: latest prototype `089535e2e0cf3acf6bb62dec3bad2a0ffa3f958e` (merged PR #18), preserving PR #17 history/checkpoints and PR #18 motion. Native reference `7c1e0ab22bc952626d7dd18de14645c07ecacad6`; no native files, active previews, brand pin or user data changed. QA used an isolated clone and `127.0.0.1:5191`, with fresh temporary browser profiles. Each origin has separate storage; a cold QA origin is not evidence of lost user cache.

### Deterministic checks

`npm test` passes **143 tests**. Added cases cover inclusive operational limits and invalid numbers, versioned corrupt/unavailable/quota storage without silent overwrites or credential mixing, bounded allowlisted diagnostics, one cadence after complete balance/history work, no overlapping/coalesced replacement, paused/offline/visibility/disabled/unmounted transitions, shared parallel credit-clock/concurrency limits and retained allowance across reconfiguration, actual settings reaching RPC/log windows/checkpoints, fixed RPC error categories and waiting for every cancelled history worker. Notification tests cover first baseline, exact lower/upper boundaries, deduplication, reload/reset, hidden/removed/disabled/stale/partial/unreadable/demo exclusions, unsupported/denied/granted states, explicit permission requests, generic payloads and constructor failure.

Existing 128 tests continue to cover integer/history math, original blocks/times, financial eligibility, storage isolation, wallets, artwork and motion. The previous 20,000-block discovery expectations were updated to the native 10,000-block default; historical stored windows are accepted for migration and clamped on use. Claimed and daily-history requests obey the same configured log cap. No production dependency was added.

### Actual Chromium checks

The development-only `/tests/operations.html` renders the actual App with encoded fictional RPC/price data and Notification mocks. It makes no external provider/notification requests. Its request pacing deliberately reserves zero credits so browser clocks can exercise lifecycle quickly; the deterministic RequestBudget test separately verifies real credit spacing and concurrency. Tests used controlled browser time rather than shortening production intervals.

- **Settings:** invalid Save remains open with field-specific bounds; Cancel/Escape restores performance/provider/tracking drafts; Save/reload preserves values; Reset can be cancelled or saved. Appearance is immediate and persists through Cancel/reload; System follows live light/dark changes. A fictional key survived Save/reload, then Forget removed it permanently even after Cancel, preserving wallet/history state.
- **Scheduling:** one automatic interval followed completed work, with no catch-up burst. Actual browser offline mode stopped requests across two intervals; reconnect resumed once. Pause stopped intervals and survived offline/reconnect until explicit Refresh. The Refresh action remains usable to cancel/replace active work.
- **Real visibility:** a separate headed Chromium, attached to its temporary default context without focus overrides, produced real `visible → hidden → visible` events by changing tabs. No requests ran across three hidden intervals; pending transport cancelled, v4 observation baselines were removed without deleting days/checkpoints, and visibility resumed one run. Eye entrance was not replayed. This was not a synthetic visibility-event-only check and did not attach to a user profile.
- **History:** the actual App completed a two-position, 300,000-block fictional claimed backfill through automatic bounded continuation with one balance start (1,022 encoded RPC requests in the final run). Reload retained original saved snapshot times. Track Claimed Fees toggled through Save; confirmed wallet history reset worked. Pause during actual history continuation left checkpoints unchanged across two intervals; Refresh completed the remaining work without repeated manual passes.
- **Notifications:** default load/refresh never requested permission. Only the explicit Allow click did so; Cancel discarded the opt-in. Denied/unsupported/granted mocks stayed honest. Granted mock delivery had no initial alert, two actual position transitions, no repeat alerts, and return-to-range transitions. Actual Hide/Show, disabled-network Save and wallet removal excluded alerts/reads and restarted baselines. No real portfolio notification or global notification permission was changed.
- **Diagnostics/storage:** credential-bearing fictional provider failures produced fixed sanitized categories. Copy logs contained no URL, key, address or portfolio dump; Dismiss returned focus. Quota, inaccessible storage and corrupt operational settings produced truthful notices; corrupt storage was not overwritten or auto-refreshed until an explicit Save.
- **Accessibility/layout:** desktop 1100×950 and touch mobile 390×844, light/dark, ordinary and 200% root text, visible 44px controls, no horizontal page/dialog overflow, Tab/Shift-Tab containment excluding closed disclosures, Escape/touch cancellation, focus return and live reduced-motion changes. A discovered focus-trap bug involving closed Data & privacy content was corrected. No runtime errors occurred in these browser runs.

Fictional captures: [desktop light](screenshots/operations-light-desktop.png), [mobile dark](screenshots/operations-dark-mobile.png), [desktop 200% text](screenshots/operations-light-large.png), [mobile dark 200% text](screenshots/operations-dark-large-mobile.png), [sanitized Logs](screenshots/operations-logs-dark.png), [completed history](screenshots/operations-history.png). Credential fields are blank in captures.

`npm run build` passes strict TypeScript and production bundling; `npm run check:brand` verifies all four unchanged pinned copies. All 83 local documentation links pass; diff and repository secret/authorship hooks are checked before commit/push. Production output contains no development fixtures.

Limitations: Chromium QA and mocked notification permission/delivery are not Safari/Firefox, assistive-technology or OS notification-delivery certification. Browser suspension/closure cannot provide monitoring; multiple open pages have independent foreground budgets. Existing live public-provider scripts were not rerun for this operational change, and no personal provider key was used. GitHub checks are reported from the final PR separately; absence of reported checks is not a CI pass. No merge, deployment, publication, native implementation, signing, install/PWA or push/background service is included.

## Reviewed browser-wallet fee collection (#5)

Validated 30 November 2026 against prototype base `78a278c` and native audit baseline `7c1e0ab22bc952626d7dd18de14645c07ecacad6`, using an isolated checkout. The ordinary web/native checkouts were not switched or edited. These validation runs performed no deployment, real wallet signing, transaction or funds movement. PR #20 was subsequently squash merged into `codex/web-prototype` as [`6a18cdc`](https://github.com/poolser-app/web/commit/6a18cdc6217513a0cccf799588325da26694de43); issue #5 is completed and closed.

- `npm test`: 162 tests passed, including 19 collection tests with encoded ABI/RPC fixtures and an EIP-1193 wallet double. Native v3/v4 payload layout, maxima, zero-liquidity collection, distinct currency TAKEs, native currency, recipient/deadline validation, mixed-chain rejection, current ownership/liquidity/fees, simulation/gas failures, stale review/expiry/in-flight cancellation, EIP-5792 capability/fallback, partial/ambiguous sends and receipt outcomes are covered. Exact token dust and cancellation before a receipt request have dedicated checks.
- `npm run build`: TypeScript and production Vite build passed. Wallet/RPC doubles and Playwright are outside the production entry; shared brand assets remain local.
- `npm run check:brand`: four local copies verified at `dc734b0513d7a642bf2bc37f391115e942daa8c7`.
- `git diff --check` and changed-document local links passed. Required staged gitleaks hooks run before commits.

Actual isolated headless Google Chrome, using the pinned Playwright development dependency, exercised 20 maintained scenario groups via `npm run test:collect:browser`. Desktop 1280×1000 and mobile 390×844, light/dark and 200% root text, covered: one explicit connect/review action with no signing; separate review/title focus; one Confirm in wallet action; full selectable account/recipient/destinations and exact fees; Back/edit/re-simulation without a second connection prompt; account/network/disconnect and snapshot invalidation; simulation/gas failures and rejection; missing provider; invalid recipient before connection; multi-network selection before connecting; automatic receipt-driven refresh, partial rejection and remaining-version retry; declined subsequent collection with older confirmed records; failed receipts and status-only reload; delayed-receipt/new-submission race; wrong-network status retry, pending polling stopped on close and visibility suspension/resume under a document-visibility double; explicit unsupported-batch re-review; partial batch receipts/hash links; guarded cancellation for unknown submissions; closing during a signing prompt; single-card scope without a disabled checkbox; filtered/hidden semantics; enlarged/narrow layout, keyboard containment, Escape and expiry recovery. No uncaught JavaScript or console errors were observed. All transport/signing was fictional.

Current fictional screenshots: [selection](screenshots/collect-selection-desktop.png), [review](screenshots/collect-desktop.png), [mobile review](screenshots/collect-mobile-review.png), [mobile actions](screenshots/collect-mobile-actions.png), [dark 200% mobile actions](screenshots/collect-dark-large-mobile-actions.png), [pending status](screenshots/collect-status-pending.png), [partial outcome](screenshots/collect-status-partial.png). The scrollable dialog preserves all full addresses/fee terms and keyboard-reachable actions; no document/dialog horizontal overflow was observed.

Repeat locally: `npm ci`, then `npm run dev -- --port 5195`; open `/tests/collect.html?fresh` on that dedicated QA origin. Collect all → Connect wallet & review → Confirm in wallet → Successful receipt; status updates without another user step. Install the development browser with `npx playwright install chromium`, then run `npm run test:collect:browser` in another terminal. An installed Chrome can be selected with `POOLSER_BROWSER_CHANNEL=chrome`; this validation used that option. `POOLSER_QA_ORIGIN` supports only loopback hosts, and screenshots go to `POOLSER_QA_ARTIFACT_DIR` or the system temporary directory. The fixture's `multi`, `missing`, `dark` and `large` flags cover network/provider/presentation variants. The `fresh` flag clears only collection journals and removes itself so reload persistence can be checked.

Limits: Safari/WebKit, Firefox, physical mobile wallets, extension interoperability and assistive-technology announcements remain unverified. Injected EIP-1193 providers with account/network events are supported; WalletConnect/deep links/provider selection are outside this change. No live RPC/signing was exercised. Inclusion receipts are not irreversible finality, and fees/gas may change after review. Cancellation/replacement must be checked in the wallet; no duplicate transaction is retried automatically. Session journals are bounded/per-tab and can be cleared. RPC/extension constraints may still prevent simulation; failed selections stay blocked and editable. Issue #5 is completed after the PR #20 merge into `codex/web-prototype`; PR #7 remains open toward `main`. The release acceptance matrix remains under #6 and nothing was deployed.

## Release acceptance sweep (#6)

Run on 2026-12-11 with `npm run test:acceptance:browser` against the development fixtures on a dedicated loopback origin, in three engines: installed Chrome 160.0.8195.19 in a temporary profile, and Playwright's Firefox 159.0 and WebKit 27.2. There were 21 scenarios (demo, presentation, refresh, unavailable RPC, saved wallets, Details, six history states, four motion states, operations, three storage failures and Collect), each at 320×640, 390×844 and 1280×900 in light and dark, plus 200% root text at 320 px dark and 1280 px light: 168 runs per engine, 504 in all.

- **Final result: no findings in any engine.** No horizontal page overflow, no interactive element without an accessible name, no image without a text alternative, no duplicate IDs, no text below WCAG AA contrast on a solid background, no console errors and no failed requests. The fictional tokens' artwork 404s are excluded; the app caches those and shows its fallback glyph.
- **Contrast, before the brand change:** the light in-range status pill (brand `inRange` `#187C67` on `#E5F3ED`, 11 px semibold) measured 4.46:1 in all three engines. Native uses the same tokens, so the fix went to the shared brand ([poolser-app/brand#2](https://github.com/poolser-app/brand/pull/2), merged as `7895da6`, light jade `#187A66`, 4.58:1). This change adopts that revision; `npm run check:brand` verifies the four copies. The All Wallets gradient, which the sweep cannot measure, was computed separately in the [acceptance matrix](ACCEPTANCE.md).
- **WebKit only:** the wallet, Version and Display chain menus were 18 to 20 px tall, since WebKit draws the system menu and ignores `min-height`. They now use the shared `select-control` treatment and measure 44 px in all three engines. Remaining small menus are fixture harness controls.
- **Targets under 24 px (advisory):** allocation bar segments, which have 44 px legend buttons doing the same thing, plus fixture harness controls and checkboxes inside larger labels. The fee chart period disclosure was raised to 24 px in this review.
- **Also fixed during review:** the All Wallets attention label uses native's plural form and marker, and the Needs attention chip follows native visibility and toggle behaviour.
- **Locale:** dates follow the browser locale; the Playwright Firefox build (en-US) shows "Dec 5, 2026" where the other two show "5 Dec 2026".

The production bundle was also served with `npm run preview` and the [release headers](RELEASE.md#response-headers): demo, Settings and Details loaded with no Content-Security-Policy violations, public RPC, DefiLlama, GeckoTerminal and both artwork hosts were allowed, and an unlisted host was blocked.

Not covered here: shipping Safari and Firefox by hand, screen readers, physical devices and real wallet extensions. See the [acceptance matrix](ACCEPTANCE.md#remaining-before-release).
