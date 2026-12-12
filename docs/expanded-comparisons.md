# Expanded comparisons

Saved and live comparisons have no separate session or model count limits. **Last 24h** opens at **24 hours**.

## Open comparisons

Install the [official userscript](https://raw.githubusercontent.com/newivy2/Chaturbate-TierScope/main/tierscope.user.js), then refresh your room tabs. Keep only one enabled TierScope copy.

Open **Library → Compare** and choose **Saved sessions**, **Live models**, or **Last 24h**. The **Current Live Session** card provides **Compare all live sessions** and **Compare last 24h sessions** shortcuts beside the existing comparison actions. The Sessions tab and model-history actions also provide **Last 24h · all models** shortcuts. Live models starts at **Full range** in each new Library opening.

## Last 24h — all saved models

This view always reads the complete saved Library. Model, search, favorite and date filters from other views do not restrict it.

- **Range** offers **15 minutes**, **1 hour**, **4 hours**, **12 hours** and **24 hours**. Each preset includes sessions with actual samples in that range and displays that portion of their histories, including both endpoints.
- A session is included when it has at least one recorded sample inside that window. A session that started earlier is included if it contains recent samples.
- Empty sessions, future samples and old sessions without a sample inside the window are excluded. A gap crossing the window by itself does not qualify a session.
- All qualifying sessions appear, including separate sessions from the same model. Their audiences and histories are never added together.
- The chart uses actual dated timestamps, including midnight crossings. It shows the selected rolling range, with recording gaps preserved and no line extended past its final sample.

Solid lines identify ongoing TierScope sessions; this room’s matching current session stays opaque pink, even if it began before newer recordings. Other ongoing sessions stay solid and opaque. Older sessions of the same model remain dashed, as do other saved, stopped, closed and stale sessions. In 3.32.0, the newest **30 sessions by start time** keep their colors, with historical lines fading progressively. Historical lines ranked **31** and older form the faint gray background. Ongoing sessions stay colored, solid and opaque regardless of age.

Tracking indicators come from existing tab announcements, without reading more session histories or sending API requests. Paused tabs and temporary connection/retry waits still count as ongoing sessions. This indicates TierScope tracking, not confirmed broadcasting status on Chaturbate. A duplicate model uses the ongoing session with the most samples. Records with an unknown start are not guessed to be current. If tracking metadata is unavailable, an explanation appears and unmatched sessions use historical styling.

The metric strip changes the displayed tier or total. **Freeze comparison** holds the session snapshots and end time; **Resume comparison** catches up. Tracking indicators still update while frozen. Presets remain available while frozen, using the captured saved recordings without another storage read, including expansion to 24 hours. The refresh button reads saved sessions again. Saved updates are checked every ten seconds while this view is open, and the rolling window advances periodically.

While following updates, TierScope checks saved values every ten seconds and reuses unchanged histories. If one record cannot be read, the chart still accepts healthy additions and removals. **Incomplete Library updates** identifies the problem and shows the time of the last complete update when available. The chart can keep the last readable version of an affected recording until it recovers or leaves the window. If the entire list is unavailable, the chart keeps its previous snapshots. **Refresh** retries immediately.

Unchecked sessions and a selected time range stay as chosen when the view updates. Compatible automatic Library replacements inherit the same visibility choice. Conflicting recordings remain separate. A manually zoomed range is clamped only if it moves outside the selected window. Choosing a different preset opens its full range while retaining unchecked lines. The preset stays selected across metric changes and tab navigation while Library is open. The explicit **Compare last 24h sessions** shortcuts return to **24 hours**.

Last 24h uses sessions already kept in the Library. It does not automatically keep unsaved recordings or scan additional rooms. Live models remains the view for currently open tracking tabs.

## Larger saved comparisons

Saved comparisons no longer impose a thirty-session or twelve-model comparison limit. Select as many stored sessions as needed in the Sessions Book, use **Compare all matching saved sessions** in the saved comparison chooser, or use a model's Compare shortcut. **Compare with previous** includes all available earlier sessions for that model.

Fresh analysis preferences leave **Match shared length** off, so elapsed comparisons show each session’s full span. Existing explicitly saved choices are preserved. Enable it to limit elapsed comparisons to the shortest selected session.

The newest **30 sessions by start time** keep their colors. In a saved-only comparison, the newest line is opaque. The other colored saved lines fade from 75% to 25% opacity. Historical lines ranked **31** and older form a single gray layer at 12% opacity. All historical lines are dashed. Ongoing tracked sessions stay colored, solid and opaque regardless of age, including paused sessions and temporary retry or offline waits. Each session remains separately inspectable and can be hidden. Reordering or hiding lines preserves their styles.

With more than thirty selected sessions, the selected-session list and statistics use pages of 25. The chart still draws every selected line. Statistics paging does not change the comparison range, threshold calculations or chart selection. The original **Elapsed time** and **24h time of day** alignment options remain available for Saved sessions; the latter is separate from the dated **Last 24h** view.

## More live models

Live models has no separate twelve-model selection or two-hundred-publisher discovery cutoff. Use **Select all**, **Clear**, model search and **Show more models** to manage the chooser. Latest-sample reports use pages of fifty.

One line is shown per selected model. If it is tracked in multiple tabs, the session with the most samples supplies that line; ties keep the current source. This room’s selected model uses pink. Other colors remain stable for models that stay selected, and additional models receive additional colors; a model joining as the current room takes the pink slot. Existing pause, stale-source, Reset and Freeze/Resume behavior is preserved.

In 3.32.0, ongoing sessions stay solid and opaque, including paused sessions and temporary retry or offline waits. Retained stopped and stale sessions use dashed lines and fade by session start time: the newest 30 sessions retain their model colors, while older inactive sessions become faint gray. Range changes and Freeze/Resume keep selected models, hidden lines and model colors.

## Inspect large charts

For more than thirty lines, legends and sample-inspection rows have searchable pages. Search and paging locate controls; they do not remove lines from the chart. Hide a line explicitly with its checkbox. Zoom, the pinned inspection cursor and hidden-line choices survive incoming updates and metric changes for the same selection.

Available recordings remain subject to the Library's configured storage capacity and the browser's resources. Larger selections require more rendering work, but do not cause additional Chaturbate API requests. Closing the view releases its timers, listeners and chart resources. Saved recordings, ATH and tracking state are unchanged by viewing comparisons.
