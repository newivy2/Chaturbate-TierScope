# Building TierScope

TierScope is developed as ES modules in `src/`. The repository-root `tierscope.user.js` is the generated, installable artifact. Tampermonkey still installs one script at the same path; there are no runtime module imports or extra installation steps. The pinned omggif encoder is bundled into that file; the installed script loads no encoder from a CDN. Its MIT notice ships in the generated script and in `THIRD_PARTY_LICENSES.txt`.

## Build and test

Use Node.js 22:

```sh
npm ci
npm run build
npm run typecheck
npx playwright install chromium firefox
npm test
```

Edit `src/`, run `npm run build`, and commit both the source and generated script. The build uses pinned esbuild, preserves readable function names, and does not minify the output. It produces no timestamps or machine-specific paths, so identical inputs produce identical output.

`npm run build:check` rebuilds in memory and fails if the committed script differs. `npm test` runs this check before the unit and browser suites, including on GitHub. It never silently repairs a stale script. A source edit must therefore be built before its tests can pass.

Set the release version in `package.json` and update `package-lock.json` with `npm install --package-lock-only`. The build supplies that version to both the Tampermonkey metadata and internal session/report version. Edit matches and permissions only in `src/userscript-header.txt`. Encoder and build dependencies are pinned in `package.json` and verified by the integrity hashes in `package-lock.json` during `npm ci`.

## Source map

| File | Responsibility |
| --- | --- |
| `main.js` | Start one private tracker; panel controls stay inside the userscript sandbox. |
| `runtime.js`, `bootstrap.js` | Leaf compatibility object; separate defaults, preferences, owner bindings and startup effects. |
| `live-session.js` | Owned live data and coordinated sample/lifecycle operations; no effects. See [state ownership](STATE_OWNERSHIP.md). |
| `playback-state.js`, `playback-data.js` | Owned replay controls/clock and immutable recording snapshots; frame calculations. |
| `acquisition-state.js`, `acquisition-context.js` | Owned request generations, deadlines, retry state, fallback cadence and injected timer resources; current-page context adapter. |
| `scanning.js`, `request-policy.js` | API/DOM acquisition and sample-commit coordination; request-policy persistence. |
| `analysis-preferences.js`, `analysis-preference-data.js` | Owned remembered analysis choices; pure typed validation shared by backup code. |
| `panel-preferences.js` | Owned theme, highs mode, chart window, collapsed rows, scale/geometry, compact view and trend choices. |
| `dom.js`, `dom-health.js`, `room-context.js` | Site selectors/fallback parsing, health coordination; pure supported-room route parser. |
| `storage.js`, `record-validation.js` | Session validation/migration, record outcomes, tab records and room generations; shared validation primitives. |
| `session-persistence.js` | Coordinate session capture/save/restore, playback cleanup and save feedback. |
| `session-capture.js`, `session-file-format.js` | Capture an exportable recording; independently validate its file format. |
| `history.js`, `history-data.js` | Append adapter and gap policy; chart-time axes and gap inference. |
| `highs-store.js`, `high-selectors.js`, `highs.js`, `high-pulses.js`, `high-feedback.js` | ATH records, high display values, explicit actions, independent pulse decoration and action feedback. |
| `lifecycle.js` | Timers, pause/resume, Stop, absence checks, Reset and scan scheduling. |
| `files.js`, `session-replay.js`, `replay.js` | File picker/download and chart-window controls; validated file replay; replay transitions and controls. |
| `display-model.js`, `presentation-data.js`, `display-values.js` | Immutable panel/trend models, pure live-count calculations and supplied high labels. |
| `sample-presentation.js`, `presentation-health.js` | Repaint committed samples, retain session-specific drawing warnings and retry without recording or saving again. |
| `presentation.js`, `presentation-status.js` | Coordinate display model selection, painting and explicit control callbacks. |
| `panel-view.js`, `compact-view.js`, `trend-view.js`, `status-view.js` | Render supplied values without reading live/playback state or storage. |
| `chart-view.js`, `charts.js` | Plot/draw/inspect supplied chart data; select live/replay history and coordinate row layout. |
| `panel.js`, `layout.js`, `row-layout.js`, `trends.js` | Panel markup/events, collapsing/geometry/drag/resize, trend settings and escalation. |
| `theme.js`, `theme-values.js`, `format.js` | Theme actions, color preferences and compact number formatting. |
| `session-health.js`, `status-model.js` | Per-room save results; data for source/freshness/save-failure display. |
| `session-library.js`, `backup.js` | Recording persistence, compatible updates/deduplication, limits; validated ATH/library/preferences backup and rollback. |
| `analysis-selection.js` | Independent Summary and Compare choices, selection continuity and chart visibility. |
| `session-analysis.js`, `session-tools.js` | Pure typed statistics; library/summary/compare/restore coordination and explicit recording actions. |
| `library-dock.js`, `library-shell.js` | Nonmodal library positioning, matching theme and responsive shell; no live/session/replay dependencies. |
| `recording-export-data.js`, `recording-exports.js` | Pure archive TXT/CSV builders and validated selected-record downloads. |
| `reports.js`, `gif.js`, `data-io.js` | TXT/CSV/GIF exports and bounded JSON reading/download helpers. |
| `startup.js`, `utils.js`, `diagnostics.js` | Initialization/navigation, shared formatting helpers and non-throwing logging. |
| `immutable-data.js` | Deep-freeze freshly copied recording/display data. |

Feature modules import dependencies explicitly. Live-session, playback, acquisition and panel-preference owners expose getter-only compatibility reads; playback recordings and panel models are deeply frozen. Storage metadata and transient DOM/layout coordination still use shared runtime fields. [STATE_OWNERSHIP.md](STATE_OWNERSHIP.md) describes the boundaries and their limits.

The complete application import graph is acyclic. `dependency-boundaries.test.cjs` rejects any cycle and enforces the protected view/storage layers. Bootstrap wires the explicit scan and presentation callbacks that cross controller boundaries; there is no generic event bus or service locator. Modules must not read runtime values or start effects at module load. `initializeRuntime()` in `bootstrap.js` preserves original preference/default/effect order and then binds owners and explicit presentation callbacks before navigation polling.

## Migration safeguards

The existing tests still execute the generated userscript. `tests/helpers/instrument.cjs` adapts their test-only hooks to shared/owned state and bundler formatting in memory; the assertions are unchanged, and no test API is included in the installed script. The helper also exposes the private tracker only inside the test copy; the installed script does not publish `window.ViewerTracker` or request `unsafeWindow`.

`tests/modular-build.test.cjs` compares all 196 extracted function syntax trees and the initialization sequence with fingerprints of 3.4.0 in `tests/fixtures/3.4.0-structure.json`. Only state access, declaration placement, and the release version are normalized. The original baseline is unchanged. Release 3.5.0 introduced five explicit function exceptions, each with behavior coverage: `performScanThenReturn` and `log` for commit/logging safety, `acquireDOMSnapshot` for tab restoration, `generateGifFromHistory` for its bundled encoder, and `updateHighControls` for the retention tooltip. Release 3.6.0 additionally changes `saveSession`, `updateAcquisitionStatus`, `updateMiniFreshness`, `bindPanelOptions` and `updatePanelOptions` for save feedback and the tools entry, plus `createPanel` for the direct replay Keep in library button. Those changes have unit/browser coverage. Release 3.6.1 additionally changes `acquireRoomSnapshot` and `validateDOMHealth` for safe diagnostics, `getModelNameFromUrl` and `isBroadcastRoom` for consistent room routes, and `resetAllTracking`, `resetTrackingData` and `updateStopControls` for non-room Reset guards. `maintenance-regressions.test.cjs` and the ATH browser fixture cover these paths. Release 3.7.0 introduced session ownership. Release 3.8.0 adds playback operations, display models/views and record-store separation, with initialization coverage for the playback and presentation bindings. Release 3.9.0 updates already-reviewed panel, file-control and GIF functions for the attached Library and selected-record exports; library-book and updated file/ATH/browser fixtures cover the new flow. Release 3.10.0 adds reviewed ownership adapters, controller callback wiring and the chart rendering cache. The full set of 196 original functions is still checked, with explicit exceptions in `modular-build.test.cjs`; the original fingerprints have not been regenerated. The original defaults/effect order remains locked. New feature modules and helpers have behavior/boundary tests rather than original-function fingerprints. Metadata checks permit only removal of `unsafeWindow` and the external `@require`; the raw bundle is tested for absence of a page control API. The baseline commit is recorded in the fixture.

These fingerprints guard the unchanged parts of the migration. A later feature change must explicitly update or retire the relevant migration checks in its reviewed change, alongside behavior tests; do not regenerate the fingerprints merely to make a failure disappear.

The browser suite covers both engines, all 4,096 row-collapse combinations, themes, playback, files, ATH, pulses, acquisition, and downloads. Follow the actual-room release check in [TESTING.md](TESTING.md) before publishing a release.

## Session tools development

The nonmodal Library is attached beside the panel by `library-dock.js`; it owns temporary position adjustments, DOM observers and their cleanup. `library-shell.js` uses the panel theme variables. The tools coordinator validates selected archives before downloads or replay. Export builders receive complete recordings and never read live/playback state. These new view/data modules are included in dependency boundary checks.

The new tools keep their own state instead of adding fields to the shared runtime. Analysis functions take an archive and return statistics without touching DOM, storage, tracking or replay. Their JSDoc types are checked with TypeScript (`npm run typecheck`), and their tests import the ES modules directly. `src/package.json` declares the source modules explicitly; existing CommonJS test helpers are unchanged.

Model history keeps the same boundary: `model-history.js` derives compact statistics from supplied archives, while `model-history-view.js` renders those values and requests explicit actions through callbacks. The typed analysis reader caches only summaries of immutable archives in a per-opening WeakMap; it adds no stored index or history data. Folder browsing does not calculate model statistics. The coordinator owns refresh, selected recording/range and observer cleanup. New modules are covered by the existing pure-data/view dependency guards.

The Library's page-model shortcut counts stored recordings until history is opened. History comparisons use the selected session and all earlier session IDs from that model’s complete history, independently of the chart’s latest-10/30 window. Model-card Compare uses the pure latestModelSessionIds selector for all stored sessions. These selectors generate IDs lazily without calculating hidden recordings’ statistics. Comparison count limits are removed in 3.30.0; storage capacity remains independently validated. Views receive IDs and callbacks and cannot access session owners or storage.

Library keys use `tierscope:library:v1:<id>`, independent of temporary sessions and ATH. Keep is explicit; no Stop hook or automatic expiry is installed. Model folders are a view of archive room names and require no migration. Updates match room/session start and verify shared samples, retained extent and highs before choosing a fuller copy. New immutable snapshots are written before obsolete ones are removed; concurrent compatible versions read as one entry, selecting the fuller copy. Titles and initial addition times survive updates. Capacity checks include temporary snapshot bytes, and a failed operation removes only its own new entry. Backup restore validates everything and preflights capacity before writing. It retains original library and ATH snapshots until the complete restore succeeds; rollback compares values before undoing its own writes. If rollback also fails, the user sees an incomplete-restore warning.

Statistics hold each sample until the next accepted sample, exclude marked gaps and zero-duration intervals, and assign no duration after the last sample. Comparison alignment starts at the first retained sample, not an estimated earlier session start. Shared-duration mode clips weighted intervals at the shorter recording's span. Full-session highs stay separate from peaks within that range.

All console access goes through `diagnostics.js`; a structural check prevents new direct calls elsewhere. Logging failures must never alter acquisition, request restrictions or persistence. `room-context.js` recognizes only complete `/<room>/`, `/b/<room>/` and `/<room>/cam/` routes (with optional trailing slash), excluding reserved directories and invalid room names. File archives use their independently validated room field, so directory-page replay retains its own ATH actions.

## Connection recovery (3.27.0)

The 3.28.0 beta adds `request-coordination.js`, a leaf adapter for same-origin request slots and cooldown timestamps. It has no owner, panel or record-store dependencies. Acquisition checks session validity, Pause, connectivity and restrictions again before a queued request starts. A deferred request adds no failure and does not invoke DOM fallback. Cooldown publication preserves the greatest deadline; successful scans and Reset do not delete active coordination records. The existing GM retry policy remains authoritative for its own access blocks and retry counters. See [API pacing](docs/api-pacing.md).

Beta.3 limits the origin lock to synchronous reservation and cleanup operations. Waiting foreground scans renew short, bounded queue leases and receive slots before background requests, in arrival order. The acquisition owner exposes read-only `isWaitingForRequest`; guarded operations change it only for the current acquisition. The panel distinguishes queueing from the actual request without changing countdown geometry or sample timing.

The 3.29.0 beta adds `live-model-sources.js`, an adapter that publishes metadata pointing to an exact tab record, room epoch and session identity. Successful session saves bind the serialized record timestamp explicitly; post-write completion times are not used as record timestamps. Heartbeats do not copy histories. The adapter validates selected archives and has no path to acquisition, Library keeping or panel controls. Discovery and archive caches are separate.

`live-model-comparison.js` owns the open Library view's selection, immutable displayed snapshots, freeze state and resource cleanup. It supplies pure real-time projections from `live-model-chart-data.js` to the existing chart view. Duplicate model tabs use the greatest sample count, with a stable tie; different publisher histories are never concatenated. Explicit session changes retain the previous snapshot until a new source is selected. The source metadata decoder, color allocation and chart projection remain independent of runtime owners and storage. See the [live comparison guide](docs/live-models-comparison.md).

Connection recovery in 3.27.0 uses `connection-status.js` for the browser's connectivity hint and typed `request-policy-data.js` for pure retry calculations. Acquisition ownership includes the observed offline state and a tab-local recovery deadline. The lifecycle coordinator registers one offline/online listener pair and also checks transitions on the existing display tick; it schedules recovery through the owned countdown clock, without adding a separate recovery timer or resuming manual Pause/Stop. Offline invalidates the current acquisition epoch and marks a live recording gap.

Shared retry records retain independent connection counters/deadlines and response deadlines. Reconnection locally bypasses only the transport deadline; it never writes or deletes the shared record. Every attempt rereads response backoff, `Retry-After` and access restrictions. A valid API scan clears only matching local and observed-storage revisions; an unavailable or changed storage revision prevents clearing. This also protects newer restrictions after a failed write leaves a tab using an unsaved local policy. Unsaved restrictions merge conservatively with stored restrictions. Legacy unclassified deadlines remain protected. No extra storage keys or key enumeration are added.

## Recovery maintenance (3.11.0)

Valid acquisitions commit before any drawing or persistence effect. `recovery.test.cjs` and the pulse/browser fixtures verify sample retention, independent save failures, automatic redraw, stale-session protection and Replay isolation. The library reader can isolate individual read failures; a partial backup requires explicit opt-in, declares omissions and leaves originals intact. Raw recovery exports are deliberately separate from importable backups. Remembered analysis choices use `tierscope:ui:analysis:v1`; their validation is shared with backup code without a store-to-controller dependency. Existing import-cycle and ownership gates continue to apply.

## Library performance (3.12.0)

`createLibraryReader()` in `session-library.js` owns a cache for one open Library. Every read enumerates current keys and retrieves raw values; only identical strings can reuse validated data and UTF-8 byte counts. Changed/deleted/unavailable values invalidate their entries, and a failed key listing clears the cache. Cache admission remains bounded independently of the configured storage allowance, at 500 raw records and 25 MiB of raw data; an oversized or over-count library is still fully reported. The cache stores frozen, validated aggregate snapshots and returns new grouping containers. Arrays contain validated primitives and are frozen before recursively freezing enclosing objects, avoiding another per-sample walk.

The tools coordinator clears the reader and source-label choices on close. Source labels are reused while the selected snapshot and library view are unchanged. Storage mutations and backup creation continue to use fresh reads and validation. UTF-8 sizing uses TextEncoder instead of constructing temporary Blobs; Unicode and lone-surrogate tests verify identical size accounting. `library-cache.test.cjs` covers reuse, bounds, invalidation, immutable snapshots, growing sessions and restore. Browser fixtures use a second tab to verify refresh after title changes and corruption.

`npm run test:library-performance` measures small, 500-record and long-recording libraries. It supports the same source and CPU-throttle environment settings as the replay benchmark. Results, methodology and limitations are in [PERFORMANCE.md](PERFORMANCE.md). No benchmark hooks ship in the installed script.

## Library organization and chart interaction (3.14.0)

`library-query.js` is a typed pure helper for local calendar dates, filtering and sorting. `library-browser-view.js` and `tools-view-helpers.js` render supplied entries and request operations via callbacks. The coordinator owns transient filters, recording selections and file-request invalidation. `library-models.js` owns one favorite choice per normalized model, separately from recordings, and migrates beta 1's recording stars without overriding explicit model choices. Notes belong to library entries. `library-transfer.js` validates complete import batches and reuses backup restore's preflight/rollback path with ATH/preferences disabled; selected exports read fresh records. Optional notes and root-level `favoriteModels` extend backup format 1 without changing session files. Existing versions can read the aggregate recordings but do not manage the new metadata.

`analysis-chart-data.js` provides typed binary-search inspection, bounded zoom and pixel-column plot reduction that retains first/last points, extrema and gap boundaries. The chart view receives elapsed series plus original timestamps; it never reads live state, playback or storage. A cached bitmap avoids rescanning history on cursor movement. Zoom, theme, viewport or line visibility rebuild the bitmap. The coordinator disconnects observers and disposes the bitmap on view changes and close. Summary totals are independent of presentation zoom/visibility. Source guards include every new module and still reject application import cycles.



## Library continuity (3.15.0)

`library-drafts.js` owns temporary plain-text drafts independently of Library DOM lifetimes. It receives entries and returns copies, with no storage/DOM/runtime dependencies. The coordinator keeps one owner for the tab, saves only on an explicit action, checks freshly read notes for conflicts, and clears a draft only after successful persistence or explicit discard. Reconciliation follows IDs and explicit redundant-record aliases; unavailable recordings retain recoverable drafts. A beforeunload handler exists only while drafts remain. Closing Library releases its readers, charts and observers while keeping draft text/metadata for reopening.

Analysis controls and result rendering now have separate update paths. Metric changes update the existing chart and statistics; thresholds rebuild only statistics. Source selectors remain attached. The chart view owns zoom/cursor/visibility and exposes a copied interaction snapshot. The coordinator retains one snapshot per Summary/Compare tab for the current Library opening, restoring only when recording IDs and archive identities still match; a new selection or changed archive starts fresh. Shared-length changes clamp the existing window. Reduced plots are cached for one series/window/width combination and reused for visibility/theme redraws, then cleared on disposal. Checkbox and bulk-selection actions update selection controls without recreating recording rows.


## Model Library and confirmed automatic keeping (3.16.0)

`library-models.js` reads an optional `autoKeep` boolean from the existing per-model schema. Missing consent is false, including legacy stars and imports. `favorite-controls.js` coordinates confirmation and persistence; `favorite-view.js` paints supplied star state without storage/controller dependencies. `automatic-library.js` owns one checkpoint identity/signature/phase and one bounded Library reader. `saveSession` requests checkpoints independently of short-lived session persistence; failures cannot roll back a committed live sample. Capture uses `captureLiveSessionFile(room)`, validates the active owner and room epoch, and never selects playback data. Navigation flushes before changing the old room identity. No network access, new permissions or background timer is added for keeping.

Checkpoints read fresh consent and the room epoch before writing. The first sample, lifecycle transitions and explicit flushes are immediate; routine updates and failed-checkpoint retries are coalesced to one minute. Existing safe Library writes and capacity preflight/verification are reused with cached validation; raw values are reread. Source snapshots are checked before and after a replacement write so an observed concurrent metadata edit aborts the replacement. GM storage has no cross-tab transaction or compare-and-swap: it still cannot guarantee an atomic multi-key commit. Failed writes preserve prior/foreign values and expose pending feedback.

An internal `lineage` ID is generated for a Library record and retained only through proven compatible updates. It is not accepted from imported session/bundle metadata. It lets note drafts follow automatic replacements while deleted/reimported or conflicting sessions remain separate. Older stored records use their existing ID as lineage. Names, notes, session-file formats and ATH formats remain compatible.

`room-total-series.js` derives registered plus anonymous samples for the new panel row, caching only frozen snapshots. Stored history series and GIF rows are unchanged. SH/ATH highlights and pulses include Room Total; the initial Female/Trans collapse does not override a saved row preference. All 4,096 row combinations are checked in both browser engines and both inherited line heights. The original 3.4.0 fingerprint fixture is unchanged: the new row and unload flush are explicitly asserted before normalizing those two initialization edits.

`favorite-sessions.test.cjs` and `model-library-browser.cjs` cover consent/migration/imports, update coalescing, lifecycle and delayed responses, notes, failed/full/silently dropped writes, concurrent edits, UI placement, themes and live/replay isolation. `TIERSCOPE_BENCH_AUTOMATIC=1 npm run test:library-performance` measures cold/cached checkpoints and skipped unchanged saves with the same synthetic fixtures and storage limitations as other Library benchmarks.


## Live-session Library controls (3.17.0)

The live card’s Auto checkbox reflects `readModelFavorite` and uses the same confirmation operation as the star; it does not introduce an independent setting. Active automatic keeping locks the checkbox, while unstarring remains the operation that stops keeping. Comparison stores a separate captured live archive within the open Library, so playback changes and new scans cannot replace its source. `previousModelSessionIds` is a pure, typed model-history selector using session starts (or the first retained timestamp for legacy records), excluding copies of the current start and selecting at most twenty-nine earlier recordings. Explicit Refresh live snapshot replaces only that temporary analysis source. The normal current/replayed source remains available independently. File/import/refresh controls follow the paginated list; exports remain in stored-record and replay actions.


## Configurable Library capacity — 3.18.0

`library-capacity-data.js` owns validated defaults/ranges, transfer bounds and capacity notices; it is type checked. `library-capacity.js` owns the single `tierscope:library-limits:v1` preference. `library-capacity-view.js` receives usage/limits as data and invokes a save callback; it never reads storage or live state. Dependency guards include all three modules.

Keep, automatic checkpoints, import, restore and metadata writes read fresh limits and verify capacity after writing. Unknown limits block writes, without blocking reads/export. Defaults are 1,000 sessions / 50 MiB; supported local choices are 1–10,000 sessions and 1–250 MiB. No lowered allowance evicts recordings. The old snapshot remains until a replacement is verified, and temporary replacement bytes still count. Settings writes verify their stored value and roll back only their own value after failure. GM storage still has no cross-tab transaction/CAS.

Transfer validation has independent limits of 10,000 sessions and 300 MiB, including an increased 10,000-room ATH bound, so backups remain accessible on a fresh browser or after reducing local limits. Restoring never changes this browser's Library limits and preflights the selected Library additions before any write. Current file downloads already use compact JSON. Cache admission stays at 500 records / 25 MiB rather than expanding with the user's allowance. Automatic checkpoint feedback refreshes only the usage/notice nodes and preserves pending settings inputs.

## Follow live analysis (3.21.0)

`analysis-follow.js` owns per-view frozen/following snapshots and expiry without storage, DOM or runtime dependencies. `session-tools.js` binds eligible sources by room, session start and live reset epoch, validates their initial compatibility, and captures one frozen live archive per accepted revision. Existing presentation notifications drive updates; no polling, acquisition or persistence hooks are added. Only verified Library lineage carries selections through Auto replacements. Views receive derived values: the analysis chart updates in place, and model history preserves controls and table paging while replacing statistics. Dependency gates and the analysis type check include the new owner.

## Library chart controls (3.22.0)

`analysis-metric-view.js` receives ordered metric descriptors and a change callback from the tools coordinator. The coordinator obtains icons and colors from the existing panel row definitions; the view owns radio selection/focus only and cannot read live data, preferences or storage. Dependency guards include this module. Summary/Compare keep their existing chart instance on metric changes; Model History restores radio focus through its existing redraw path. The chart view exposes a settings slot below its legend for the shared-length control.

`library-dock.js` applies the shared theme with independent Library opacity and whole-panel scaling, without reading the preference owner or applying element opacity. The coordinator supplies validated appearance preferences and a save callback; the dock maintains independent full/compact profiles. Text and controls retain their own alpha and the existing Scope stacking rules. A Library size container lets the twelve-icon strip wrap to six columns at narrow widths relative to the chosen font scale.

Analysis reports have separate replaceable overview/results sections around a persistent threshold-control node. Live and threshold updates replace only report values, preserving input focus, caret and incomplete edits beside the results.


## Time-of-day comparison (3.23.0)

`analysis-clock-data.js` projects immutable analysis series onto local clock coordinates. It splits covered intervals and gaps at local midnight and UTC-offset changes, retaining original sample indices/timestamps separately from synthetic held-value boundaries. Each projected segment has its own drawing path; repeated clock positions can return multiple dated inspection values. Plot reduction and binary-search inspection reuse the existing typed analysis helpers. This data module has no runtime, storage or DOM dependencies.

The tools coordinator guards the 24-hour recording extent before projection and requests full-recording statistics in clock mode. The chart view owns axis-specific zoom/cursor state and receives projected series. Axis switching resets coordinates without changing hidden lines, source archives or persisted preferences. Clearing an unavailable clock chart disposes its bitmap and observer while leaving selectors, threshold inputs and live reports active. The browser fixture checks recovery to elapsed mode after an overlong live recording.

`createModelCardReader()` in `library-query.js` calculates First/Latest dates and sums covered intervals from filtered sessions. Its per-opening WeakMap reuses durations only for immutable histories; new live snapshots and mutable data are recalculated. The calculation follows analysis timestamp normalization and gap rules without allocating metric arrays. The coordinator supplies card summaries and duration formatting to the view. Session wording changes preserve identifiers, stored keys and schemas.

## Comparison background layer (3.26.0 beta)

`analysis-chart-data.js` owns pure comparison labels and opacity rules; `analysis-chart-view.js` orders the supplied snapshots by session start time. In 3.32.0, the newest 30 sessions retain their colors, with historical lines fading individually. Historical lines ranked 31 and older are painted at full alpha into a separate canvas and composited once at 12% onto the cached chart bitmap, preventing overlap from raising background opacity. Historical lines are dashed, including the newest saved session; ongoing tracking stays colored, solid and opaque regardless of age, including paused sessions and temporary retry or offline waits. Cursor moves reuse the bitmap; visibility, theme, metric and range changes redraw it. Disposal releases both offscreen canvases. All selected sessions still use full-resolution cursor data and independent gap-aware statistics.

Release 3.30.0 removes fixed comparison-count limits independently of storage-capacity validation. `recent-comparison-data.js` selects all Library entries with actual samples in a rolling day, independent of UI filters; `recent-comparison.js` owns immutable snapshots, rolling-window/freeze state and view resources. Entry identity keeps conflicting sibling recordings separate. Raw record tokens avoid recopying unchanged large archives. New `timeline` chart alignment shares absolute dates while retaining saved-session fading. Large comparisons page only controls/reports, never the plotted selection. History shortcuts generate earlier-session ID lists lazily rather than storing every prefix of large histories. See [expanded comparisons](docs/expanded-comparisons.md).


## Library appearance and chart-only view (3.31.0)

`library-appearance.js` validates and persists full/compact scale and opacity independently of Scope. Legacy appearance records acquire compact defaults without writes. `library-chart-only-view.js` keeps original chart and control nodes, marks their visible ancestor paths, and preserves scroll position across updates. Its content ResizeObserver sizes the canvas from the viewport, with a 200px minimum, without measuring scrollHeight. Explicit entry or source shortcuts scroll to the chart; ordinary updates restore the user’s scroll position. Cleanup releases observers, events and animation frames. The renderer uses the actual canvas height and Library scale for sharp output.
