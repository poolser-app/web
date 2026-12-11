# Native-to-web acceptance matrix (#6)

Release acceptance for the browser app against the native baseline [7c1e0ab](https://github.com/poolser-app/native/tree/7c1e0ab22bc952626d7dd18de14645c07ecacad6) and its sanitized captures. Reviewed on 2026-12-11 at the head of `codex/web-prototype` (`9ecdfd1`) plus the fixes in this change. Status values:

- **Accepted**: every criterion of the issue has deterministic and browser evidence and its implementation is merged into the prototype.
- **Accepted with gaps**: the implementation meets the issue's criteria; the listed items need checks this environment cannot perform, or a decision outside this repository.
- **Open**: a criterion is not met.

Evidence links point to [validation](VALIDATION.md), the deterministic tests in `tests/` and the browser sweep described in [release](RELEASE.md#acceptance-sweep).

## Parity issues

| Issue | Scope | Implementation | Evidence | Status |
| --- | --- | --- | --- | --- |
| [#8](https://github.com/poolser-app/web/issues/8) | Token/network artwork, fee and amount labels, range presentation | PR #12 | `icons`, `presentation` and `math` tests; [validation](VALIDATION.md#first-native-parity-task-8); sweep `presentation`, `demo` | Accepted with gaps: in-range status contrast (below) |
| [#2](https://github.com/poolser-app/web/issues/2) | 12 monitored networks, per-chain state, shared request budget | PR #14 | `networks`, `rpc`, `portfolio`, `storage` tests; [validation](VALIDATION.md#supported-networks-2) with the 12/12 public matrix; sweep `refresh`, `refresh-unavailable` | Accepted |
| [#9](https://github.com/poolser-app/web/issues/9) | Pool references, 24h market data, Details | PR #15 | `pool-stats` tests; [validation](VALIDATION.md#pool-statistics-and-position-details-9); sweep `details` | Accepted |
| [#3](https://github.com/poolser-app/web/issues/3) | Saved wallets, All Wallets, filters, sorts, hide/restore | PR #16 | `wallets`, `storage` tests; [validation](VALIDATION.md#saved-wallets-and-position-controls-3); sweep `wallets`, `demo`, `operations-storage-*` | Accepted with gaps: screen reader |
| [#11](https://github.com/poolser-app/web/issues/11) | Refresh settings, lifecycle, range alerts, diagnostics | PR #19 | `scheduler`, `operations`, `notifications`, `storage`, `rpc` tests; [validation](VALIDATION.md#operational-settings-and-browser-lifecycle-11); sweep `operations*` | Accepted with gaps: notification delivery outside Chromium |
| [#4](https://github.com/poolser-app/web/issues/4) | History, Claimed, realized returns | PR #17, closed | `history` tests; sweep `history-*` | Accepted |
| [#10](https://github.com/poolser-app/web/issues/10) | Soft Crest and fee water | PR #18, closed | `motion` tests; sweep `motion-*` | Accepted |
| [#5](https://github.com/poolser-app/web/issues/5) | Reviewed browser-wallet collection | PR #20, closed | `collect` tests; `npm run test:collect:browser`; sweep `collect` | Accepted with gaps: real wallet extensions |

#11's original "memory-only key" wording was superseded by the reviewed browser-local key design in #2 (documented in [data flow](PRIVACY.md)); the acceptance follows that design.

## Differences found and fixed in this review

| Finding | Native reference | Change |
| --- | --- | --- |
| All Wallets card said "2 needs attention" and had no marker | `AllWalletsOverview.walletStatus`: "1 needs attention", "2 need attention", filled circle | Plural form and a decorative dot, hidden from assistive technology |
| The Needs attention chip showed "Needs attention 0" and could not be turned off by clicking it again | `GraphitePopover.chips`: shown only when a position needs attention or the filter is on; tapping toggles | Same visibility rule and toggle |
| The fee chart's period disclosure ("7D fees · …") was 13 px tall | n/a (browser disclosure) | 24 px line height, keeping the disclosure marker |

## Release criteria

| #6 criterion | Status | Notes |
| --- | --- | --- |
| Network, wallets, history and collection milestones complete; platform and wallet limits documented | Met | Matrix above; limits in [validation](VALIDATION.md) and [native parity](NATIVE_PARITY.md) |
| Desktop/mobile layouts against the native brand in light/dark | Met in Chromium | Sweep at 320, 390 and 1280 px, light and dark: no page overflow in 168 runs. Fixture captures compared with native All Wallets, popover and card captures |
| Enlarged text | Met in Chromium | Sweep with 200% root text at 320 px dark and 1280 px light: no overflow or clipped controls. Most type is set in px, so browser zoom rather than a default-font-size change is the effective enlargement path |
| Keyboard | Met in Chromium | Existing fixture checks (focus trap, Escape, focus return) plus sweep: every interactive element has an accessible name |
| Screen readers | Not checked | Needs a VoiceOver/NVDA pass on Settings, All Wallets, Details, history chart and Collect |
| Contrast | One gap | Every solid-background text passes WCAG AA except the in-range status pill: brand `inRange` tint `#187C67` on `#E5F3ED` is 4.46:1 at 11 px (needs 4.5:1). Native uses the same pair, so the fix belongs in [poolser-app/brand](https://github.com/poolser-app/brand) first. Text on the All Wallets gradient, which the sweep cannot measure, was computed at both gradient ends: white is at least 6.1:1 and the secondary `#E1EFED` at least 5.16:1 in light, more in dark |
| Reduced motion | Met | `motion` tests and [validation](VALIDATION.md#soft-crest-and-fee-water-10) |
| Loading, empty, unavailable, stale, offline/reconnect, interrupted discovery/history | Met in Chromium | Deterministic tests plus fixtures `refresh-unavailable`, `history-*`, `operations-storage-*`, `motion-syncing`, `motion-paused` |
| Supported browsers | Partial | Chrome 160 (Playwright, temporary profile) run in full. Earlier milestones used WebKit and Dia. Firefox and Safari need Playwright's engines or a manual pass |
| Provider-key handling, dependency/build configuration | Met | Key stays in browser storage with a Forget action; serializers whitelist fields (`wallets`, `storage` tests); production bundle has no fixtures, no `console` calls and no credentials |
| Security headers | Defined, verified locally | Header set in `vite.config.ts` and [release](RELEASE.md#response-headers). `npm run preview` with the headers: demo, Settings and Details load with no CSP violations; public RPC, DefiLlama, GeckoTerminal and both artwork hosts are allowed; an unlisted host is blocked |
| Working preview, deployment to the confirmed address, smoke checks, rollback | Blocked | Needs the domain and hosting from [.github#2](https://github.com/poolser-app/.github/issues/2) |
| README/organization status and public support/privacy links | Blocked | After publication; the public pages are in [website#4](https://github.com/poolser-app/website/pull/4) |

## Browser-specific adaptations and exclusions

Kept from [native parity](NATIVE_PARITY.md): no menu-bar panel, source selection, title flash, Quit or launch at login; no iOS gestures or WidgetKit equivalent; no monitoring or alerts while the browser is closed or suspended. Wallet sheets, page dots and context menus are labelled controls that work with pointer, keyboard and touch.

## Remaining before release

1. Brand: raise the in-range status contrast to 4.5:1 in the shared tokens, then adopt the new revision here and in native.
2. Screen-reader pass (VoiceOver with Safari, NVDA with Firefox or Chrome).
3. Firefox and Safari runs of `npm run test:acceptance:browser` and of the Collect fixture.
4. A real wallet-extension collect on a test position (MetaMask and Rabby).
5. Domain, hosting, deployment, smoke checks and rollback once [.github#2](https://github.com/poolser-app/.github/issues/2) is decided.
