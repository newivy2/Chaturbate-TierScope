# Live models comparison — 3.30.0

Compare the audience charts from rooms being tracked in different TierScope tabs. The comparison uses their existing samples and makes no additional Chaturbate API requests. It works within the same browser profile and TierScope userscript installation.

## Start comparing live models

1. Install the complete [official userscript](https://raw.githubusercontent.com/newivy2/TierScope/main/tierscope.user.js) in place of your existing TierScope script. The installed version and panel footer should both say **3.30.0**. Tampermonkey may ask to accept the new storage-change notification permissions.
2. Refresh every room tab that should participate. Older versions do not publish live sources. Keep only one enabled TierScope copy.
3. Open **Library → Compare → Live models** in any TierScope tab, including a directory page. Rooms appear after their tabs initialize. Sources without an accepted sample show **Waiting for first sample**.

Live viewing does not require favorites or automatic keeping. Sessions enter the Library only through the existing manual or confirmed automatic-keeping actions.

## Select models

There is no separate model-count limit. Available comparisons depend on browser resources. In the 3.33.0 beta, newly discovered models join the comparison after their first accepted sample. Expand **Models being tracked** to review statuses or uncheck a model. **Clear** deselects the models already listed, including those waiting for a sample. New models can still join. Unchecked models and hidden chart lines stay as chosen while Library is open. The chooser starts folded to give the chart priority. The metric strip switches between Room audience, Registered viewers, Viewers with tokens and the existing tiers.

When one model is open in several tabs, TierScope uses the available session with the **most samples**, without adding or merging their histories. An equal sample count keeps the current source. If the selected tab closes or becomes stale, an available sibling can supply the line. This room’s selected model stays pink; other source colors remain stable as models are added or removed.

A deliberate Reset or new session in the same tab has a separate identity. Its previous selected snapshot remains marked unavailable; use the source selector in that model's card to choose the replacement session. An old tab from before a room Reset cannot publish its history as current.

## Read the chart

- All models share an axis of actual dates and clock times, including midnight crossings. The comparison does not fold different days onto a 24-hour chart.
- Choose **15 minutes**, **1 hour**, **4 hours**, **12 hours**, **24 hours**, or **Full range**. On this beta, a new Library opening starts at **Full range**, which fits visible, selected sample endpoints. A deliberately selected range stays selected across metric changes and view navigation during that opening; presets preserve model selections and hidden lines.
- In 3.32.0, ongoing tracking has solid, opaque lines, including paused sessions and temporary retry or offline waits. Retained stopped and stale sessions use dashed lines and fade by session start time. The newest 30 sessions retain their model colors; older inactive sessions form a faint gray background. Ongoing sessions stay colored and opaque regardless of age. Hide individual lines in the legend, inspect samples with the shared cursor, or zoom and pan using the existing chart controls.
- Every line ends at its last accepted sample. Recording gaps stay gaps; a previous count is never extended to the current time to suggest a fresh scan.
- The table reports each displayed snapshot's latest accepted count, timestamp and sample count. It does not total audiences across rooms.

**Freeze comparison** holds the displayed snapshots and inspection state. Source status and sample age continue to update. Change the metric or chart range while frozen. **Resume comparison** catches up with published samples and adds eligible models that arrived while frozen. Source selection is disabled while frozen.

## Status and recovery

Model cards distinguish Tracking, Paused, Stopped, Waiting for first sample, No connection, Waiting to retry, Reset, Unavailable and Stale/suspended. The age of the last accepted sample is separate from tab presence: a paused tab can be open with an old sample.

Publisher heartbeats run approximately every 30 seconds. After three minutes without a heartbeat a source is marked stale; this can mean a suspended tab, a browser delay or an unclean close. A normal close removes its announcement. **Refresh sources** also discovers tabs when change notifications are unavailable. Directory pages publish no source heartbeat.

If sharing or storage reads fail, the comparison retains previously displayed snapshots and reports the problem. It does not change acquisition, remove recordings, clear retries or initiate scans. Closing Library or leaving the live comparison releases its listeners, polling and chart resources. Browser background-tab throttling and each room's selected scan interval still determine when new samples arrive.

## Implementation

Small per-tab announcements reference the exact existing saved session record, epoch and session identity. Heartbeats update this metadata without serializing the full history. Selected archives are validated, copied, frozen and cached by revision. Discovery reconciles periodically and via optional GM change notifications; it never restores another tab's history into live state.

The feature uses `GM_addValueChangeListener` and `GM_removeValueChangeListener` for change notifications, with polling as a fallback. Only aggregate session data is shared between TierScope tabs. Browser profiles and separate script installations have independent storage.
