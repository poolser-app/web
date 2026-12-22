# Native-to-web acceptance matrix (#6)

Release acceptance for the browser app against the native baseline [7c1e0ab](https://github.com/poolser-app/native/tree/7c1e0ab22bc952626d7dd18de14645c07ecacad6) and its sanitized captures. The initial review was recorded in [PR #21](https://github.com/poolser-app/web/pull/21). The production follow-up below records the current build and outstanding checks. Status values:

- **Accepted**: every criterion of the issue has deterministic and browser evidence and its implementation is merged.
- **Accepted with gaps**: the implementation meets the issue's criteria; the listed items need checks this environment cannot perform, or a decision outside this repository.
- **Open**: a criterion is not met.

Evidence links point to [validation](VALIDATION.md), the deterministic tests in `tests/` and the browser sweep described in [release](RELEASE.md#acceptance-sweep).

## Parity issues

| Issue | Scope | Implementation | Evidence | Status |
| --- | --- | --- | --- | --- |
| [#8](https://github.com/poolser-app/web/issues/8) | Token/network artwork, fee and amount labels, range presentation | PR #12 | `icons`, `presentation` and `math` tests; [validation](VALIDATION.md#first-native-parity-task-8); sweep `presentation`, `demo` | Accepted |
| [#2](https://github.com/poolser-app/web/issues/2) | 12 monitored networks, per-chain state, shared request budget | PR #14 | `networks`, `rpc`, `portfolio`, `storage` tests; [validation](VALIDATION.md#supported-networks-2) with the 12/12 public matrix; sweep `refresh`, `refresh-unavailable` | Accepted |
| [#9](https://github.com/poolser-app/web/issues/9) | Pool references, 24h market data, Details | PR #15 | `pool-stats` tests; [validation](VALIDATION.md#pool-statistics-and-position-details-9); sweep `details` | Accepted |
| [#3](https://github.com/poolser-app/web/issues/3) | Saved wallets, All Wallets, filters, sorts, hide/restore | PR #16 | `wallets`, `storage` tests; [validation](VALIDATION.md#saved-wallets-and-position-controls-3); sweep `wallets`, `demo`, `operations-storage-*` | Accepted with gaps: screen reader |
| [#11](https://github.com/poolser-app/web/issues/11) | Refresh settings, lifecycle, range alerts, diagnostics | PR #19 | `scheduler`, `operations`, `notifications`, `storage`, `rpc` tests; [validation](VALIDATION.md#operational-settings-and-browser-lifecycle-11); sweep `operations*` | Accepted with gaps: notification delivery outside Chromium |
| [#4](https://github.com/poolser-app/web/issues/4) | History, Claimed, realized returns | PR #17, closed | `history` tests; sweep `history-*` | Accepted |
| [#10](https://github.com/poolser-app/web/issues/10) | Soft Crest and fee water | PR #18, closed | `motion` tests; sweep `motion-*` | Accepted |
| [#5](https://github.com/poolser-app/web/issues/5) | Reviewed browser-wallet collection | PR #20, closed | `collect` tests; `npm run test:collect:browser`; sweep `collect` | Accepted with gaps: Safe end-to-end passed; MetaMask and Rabby pending |

#11's original "memory-only key" wording was superseded by the reviewed browser-local key design in #2 (documented in [data flow](PRIVACY.md)); the acceptance follows that design.

## Differences found and fixed in this review

| Finding | Native reference | Change |
| --- | --- | --- |
| All Wallets card said "2 needs attention" and had no marker | `AllWalletsOverview.walletStatus`: "1 needs attention", "2 need attention", filled circle | Plural form and a decorative dot, hidden from assistive technology |
| The Needs attention chip showed "Needs attention 0" and could not be turned off by clicking it again | `GraphitePopover.chips`: shown only when a position needs attention or the filter is on; tapping toggles | Same visibility rule and toggle |
| The fee chart's period disclosure ("7D fees · …") was 13 px tall | n/a (browser disclosure) | 24 px line height, keeping the disclosure marker |
| In Safari the wallet, Version and Display chain menus took clicks only in an 18 to 20 px strip, because WebKit draws the system menu and ignores `min-height` | n/a (browser control) | The shared `select-control` treatment (custom chevron, `appearance: none`), so each menu is a 44 px target in every engine |
| The light in-range status measured 4.46:1 | Brand `inRange` tokens | Adopted [poolser-app/brand@7895da6](https://github.com/poolser-app/brand/commit/7895da6cb22015f5ab05cb8d52ccc8eacb0529c3) (light jade `#187A66`, 4.58:1 on `#E5F3ED`); `npm run check:brand` verifies the new copies |

## Release criteria

| #6 criterion | Status | Notes |
| --- | --- | --- |
| Network, wallets, history and collection milestones complete; platform and wallet limits documented | Met | Matrix above; limits in [validation](VALIDATION.md) and [native parity](NATIVE_PARITY.md) |
| Desktop/mobile layouts against the native brand in light/dark | Met | Sweep at 320, 390 and 1280 px, light and dark, in Chrome, Firefox and WebKit: no page overflow in 504 runs. Fixture captures compared with native All Wallets, popover and card captures |
| Enlarged text | Met | Sweep with 200% root text at 320 px dark and 1280 px light: no overflow or clipped controls. Most type is set in px, so browser zoom rather than a default-font-size change is the effective enlargement path |
| Keyboard | Met | Existing fixture checks (focus trap, Escape, focus return) plus sweep: every interactive element has an accessible name |
| Screen readers | Safari VoiceOver interaction checked; speech and NVDA pending | The [Safari VoiceOver check](#safari-voiceover) covers Settings, All Wallets, Details, the fee chart and simulated Collect |
| Contrast | Met | Every solid-background text passes WCAG AA in all three engines. The in-range status was 4.46:1 with brand `#187C67`; brand revision `7895da6` (light jade `#187A66`) raised it to 4.58:1 and is adopted here. The [native brand manifest](https://github.com/poolser-app/native/blob/main/docs/brand/manifest.json) now uses the same revision. Text on the All Wallets gradient, which the sweep cannot measure, was computed at both gradient ends: white is at least 6.1:1 and the secondary `#E1EFED` at least 5.16:1 in light, more in dark |
| Reduced motion | Met | `motion` tests and [validation](VALIDATION.md#soft-crest-and-fee-water-10) |
| Loading, empty, unavailable, stale, offline/reconnect, interrupted discovery/history | Met | Deterministic tests plus fixtures `refresh-unavailable`, `history-*`, `operations-storage-*`, `motion-syncing`, `motion-paused` |
| Supported browsers | Desktop checked; phone pending | The fixture sweep passed in Chrome, Playwright Firefox and Playwright WebKit. Manual checks in installed Safari 27.0.1 and Firefox 149.0.2 covered demo, Settings, simulated Collect review and public pool data. See the production follow-up for provider and device limits |
| Provider-key handling, dependency/build configuration | Met | Key stays in browser storage with a Forget action; serializers whitelist fields (`wallets`, `storage` tests); production bundle has no fixtures, no `console` calls and no credentials |
| Security headers | Verified in preview and production | The local preview loaded demo, Settings and Details with no CSP violations and blocked an unlisted host. Production serves CSP, HSTS, no-referrer, nosniff, Permissions-Policy and COOP. The app shell revalidates and hashed assets are immutable. See [release headers](RELEASE.md#response-headers) |
| Working preview, deployment to the confirmed address, smoke checks, rollback | Published | The protected deployment and offline demo were checked after launch. The timing of an original pre-cutover browser review remains unverified. See the [hosting verification](https://github.com/poolser-app/.github/issues/2#issuecomment-7918940753) and [rollback instructions](RELEASE.md#hosting) |
| README/organization status and public support/privacy links | Met | The README and [organization profile](https://github.com/poolser-app) link the published app, [Support](https://poolser.app/support/) and [Privacy](https://poolser.app/privacy/). See [website PR #7](https://github.com/poolser-app/website/pull/7) and [organization PR #5](https://github.com/poolser-app/.github/pull/5) |

## Browser-specific adaptations and exclusions

Kept from [native parity](NATIVE_PARITY.md): no menu-bar panel, source selection, title flash, Quit or launch at login; no iOS gestures or WidgetKit equivalent; no monitoring or alerts while the browser is closed or suspended. Wallet sheets, page dots and context menus are labelled controls that work with pointer, keyboard and touch.

## Production follow-up

Rechecked main at [`cc799819`](https://github.com/poolser-app/web/commit/cc799819c85eb47c27c3f03dbe6bbf315b9e9164). The local build's JS and CSS bytes matched the assets served by [app.poolser.app](https://app.poolser.app/) on the [active Vercel deployment](https://poolser-4w55xtd1m-gs-projects-081ccf35.vercel.app/). Hosting was configured in [PR #22](https://github.com/poolser-app/web/pull/22), and [PR #24](https://github.com/poolser-app/web/pull/24) links the app to the public product site.

- `npm test`: 162 passed. `npm run check:brand` and `npm run build` passed.
- `npm run test:acceptance:browser`: 504 fixture runs with zero findings. Chrome 160.0.8195.45, Playwright Firefox 159.0 and Playwright WebKit 27.2 ran 168 cases each, at 320, 390 and 1280 px in light and dark plus the enlarged-text cases.
- `npm run test:collect:browser`: 20 scenario groups passed in Chrome using the real app UI and simulated RPC and wallet responses.
- Manual checks on macOS: Safari 27.0.1 and Firefox 149.0.2 opened the offline demo, All Wallets and Settings. On the local Collect fixture, both opened Review collection with focus on its heading and dismissed it with Escape. Firefox returned focus to Collect all. Both browsers read public Ethereum v3 and v4 GeckoTerminal data from the local browser fixture.
- From the production origin, Chrome, Playwright Firefox and Playwright WebKit all read a Base block and USDC decimals, received CoinGecko and DefiLlama prices and GeckoTerminal market data, and decoded the token and network images. Ethereum dRPC returned HTTP 429 in all three engines. No credentials were used for these probes.
- `npm run test:networks`, using its synthetic address: nine networks were ready. Celo was partial because v3 ownership could not be read. Ethereum and BSC were unavailable due to RPC rate limits. `npm run test:live` and `npm run test:history:live` also encountered rate limits. Earlier successful public reads, including the original v3/v4 evidence, are recorded in [validation](VALIDATION.md#public-live-reads).

- Live Ethereum v3 Collect: incomplete public RPC data kept Collect unavailable. Refresh with Infura made Collect available. The owner connected the matching account in Ambire, then Poolser completed the simulation and gas estimation and opened Review collection. The screen showed the recipient, position manager, positive token fees, estimated gas fee and zero native value. This review stopped before requesting a signature.
- A separate live Ethereum v3 **Collect all** run through Safe passed end to end. The on-chain receipt showed successful Safe execution and four Uniswap Collect events with matching token transfers. The wallet owner confirmed that Poolser displayed **Confirmed** in Collection status and refreshed **Unclaimed fees** after inclusion.

## Safari VoiceOver

Checked Safari 27.0.1 with macOS VoiceOver enabled, against the offline demo and local history and Collect fixtures. Evidence covers VoiceOver activation commands, keyboard focus and the Safari accessibility tree. VoiceOver's spoken output and caption panel could not be captured in this session.

| Screen | Observed |
| --- | --- |
| Settings | VO-Space opened Settings from its focused button. Focus landed on Cancel, the API key field was exposed as a labelled secure field, and Escape returned focus to Settings. |
| All Wallets | The tree exposed the heading, total, wallet names and allocation percentages. VO-Space opened a wallet and focus moved to its portfolio. The chart and legend both expose allocation buttons for each wallet. Check how often VoiceOver announces the repeated labels. |
| Position details | The dialog exposed its heading, Assets and the Pool yield disclosure. Focus moved to Done. A separate keyboard check returned focus to the position's Details button after Escape. |
| Fee history chart | The focused day exposed a date and amount or Unavailable. Right Arrow, End and Home moved focus and selection to the expected days. Partial values included their coverage label. |
| Collect | Review collection and Collection status moved focus to their headings. The local wallet fixture exposed pending and Confirmed states for v3 and v4 after a simulated receipt. No real wallet connected or transaction was broadcast. |

## Remaining for final acceptance

1. Confirm spoken announcements in Safari with VoiceOver and run the NVDA pass in Firefox or Chrome. Cover Settings, All Wallets, Position details, the history chart and Collect.
2. Check a physical phone, including the Collect fixture and real provider requests. Verify desktop notification delivery outside Chromium where supported. Repeat the funded public discovery and history checks when the RPC can serve them.
3. Collect from a funded test position using MetaMask and Rabby. Confirm the network, account, position, recipient, contract destination, zero native value and network fee in the app review and wallet. The wallet owner approves the submission. Record the observed receipt and app reconciliation without publishing wallet configuration or portfolio captures.
