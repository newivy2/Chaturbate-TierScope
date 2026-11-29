# Expanded comparisons — 3.30.0

This release added an all-model saved comparison and removed the separate session/model count limits from saved and live comparisons. On this beta, the former **Last 24h** view is called **Saved timeline** and opens at **Full range**. It still installs as one userscript.

## Open comparisons

Install the [official 3.30.0 userscript](https://raw.githubusercontent.com/newivy2/TierScope/main/tierscope.user.js), then refresh your room tabs. Keep only one enabled TierScope copy.

On this beta, open **Library → Compare** and choose **Saved sessions**, **Live models**, or **Saved timeline**. The **Current Live Session** card provides **Compare all live sessions** and **Compare saved timeline** shortcuts beside the existing comparison actions. The Sessions tab and model-history actions also provide **Saved timeline · all models** shortcuts. Live models and Saved timeline start at **Full range** in each new Library opening.

## Saved timeline — all saved models

This view always reads the complete saved Library. Model, search, favorite and date filters from other views do not restrict it.

- The beta starts at **Full range**, including all saved recordings with accepted samples through now and fitting visible sample endpoints, including history older than a day. **Range** also offers **15 minutes**, **1 hour**, **4 hours**, **12 hours** and **24 hours**. Each finite preset includes sessions with actual samples in that range and displays that portion of their histories, including both endpoints.
- A session is included when it has at least one recorded sample inside that window. A session that started earlier is included if it contains recent samples.
- Empty sessions, future samples and old sessions without a sample inside the window are excluded. A gap crossing the window by itself does not qualify a session.
- All qualifying sessions appear, including separate sessions from the same model. Their audiences and histories are never added together.
- The chart uses actual dated timestamps, including midnight crossings. It shows the selected rolling range, with recording gaps preserved and no line extended past its final sample.

Solid lines identify ongoing TierScope sessions; this room’s matching current session stays opaque pink, even if it began before newer recordings. Other ongoing sessions stay solid and opaque. Older sessions of the same model remain dashed, as do other saved, stopped, closed and stale sessions. In 3.32.0, the newest **30 sessions by start time** keep their colors, with historical lines fading progressively. Historical lines ranked **31** and older form the faint gray background. Ongoing sessions stay colored, solid and opaque regardless of age.

Tracking indicators come from existing tab announcements, without reading more session histories or sending API requests. Paused tabs and temporary connection/retry waits still count as ongoing sessions. This indicates TierScope tracking, not confirmed broadcasting status on Chaturbate. A duplicate model uses the ongoing session with the most samples. Records with an unknown start are not guessed to be current. If tracking metadata is unavailable, an explanation appears and unmatched sessions use historical styling.

The metric strip changes the displayed tier or total. **Freeze comparison** holds the session snapshots and end time; **Resume comparison** catches up. Tracking indicators still update while frozen. Presets remain available while frozen, using the captured saved recordings without another storage read, including expansion to Full range. The refresh button reads saved sessions again. Saved updates are checked every ten seconds while this view is open, and the rolling window advances periodically.

Unchecked sessions and a selected time range stay as chosen when the view updates. Compatible automatic Library replacements inherit the same visibility choice; conflicting recordings remain separate. A manually zoomed range is clamped only if it moves outside the selected window. Choosing a different preset opens its full range while retaining unchecked lines. The preset stays selected across metric changes and tab navigation while Library is open; the explicit **Compare saved timeline** shortcuts return to **Full range**.

Saved timeline uses sessions already kept in the Library. It does not automatically keep unsaved recordings or scan additional rooms. Live models remains the view for currently open tracking tabs.

## Larger saved comparisons

Saved comparisons no longer impose a thirty-session or twelve-model comparison limit. Select as many stored sessions as needed in the Sessions Book, use **Compare all matching saved sessions** in the saved comparison chooser, or use a model's Compare shortcut. **Compare with previous** includes all available earlier sessions for that model.

Fresh analysis preferences leave **Match shared length** off, so elapsed comparisons show each session’s full span. Existing explicitly saved choices are preserved. Enable it to limit elapsed comparisons to the shortest selected session.

In 3.32.0, the newest **30 sessions by start time** keep their colors, with historical lines fading progressively from the newest to the oldest. Historical lines ranked **31** and older contribute to a faint gray background; that background is composited once so many overlapping old lines do not build into a dark mass. All historical lines are dashed, including the newest saved recording. Ongoing tracked sessions stay colored, solid and opaque regardless of age, including paused sessions and temporary retry or offline waits. Each session remains separately inspectable and can be hidden. Reordering or hiding lines does not promote older sessions or reassign their styles.

With more than thirty selected sessions, the selected-session list and statistics use pages of 25. The chart still draws every selected line. Statistics paging does not change the comparison range, threshold calculations or chart selection. The original **Elapsed time** and **24h time of day** alignment options remain available for Saved sessions; the latter is separate from the dated **Saved timeline** view.

## More live models

Live models has no separate twelve-model selection or two-hundred-publisher discovery cutoff. Use **Select all**, **Clear**, model search and **Show more models** to manage the chooser. Latest-sample reports use pages of fifty.

One line is shown per selected model. If it is tracked in multiple tabs, the session with the most samples supplies that line; ties keep the current source. This room’s selected model uses pink. Other colors remain stable for models that stay selected, and additional models receive additional colors; a model joining as the current room takes the pink slot. Existing pause, stale-source, Reset and Freeze/Resume behavior is preserved.

In 3.32.0, ongoing sessions stay solid and opaque, including paused sessions and temporary retry or offline waits. Retained stopped and stale sessions use dashed lines and fade by session start time: the newest 30 sessions retain their model colors, while older inactive sessions become faint gray. Range changes and Freeze/Resume keep selected models, hidden lines and model colors.

## Inspect large charts

For more than thirty lines, legends and sample-inspection rows have searchable pages. Search and paging locate controls; they do not remove lines from the chart. Hide a line explicitly with its checkbox. Zoom, the pinned inspection cursor and hidden-line choices survive incoming updates and metric changes for the same selection.

Available recordings remain subject to the Library's configured storage capacity and the browser's resources. Larger selections require more rendering work, but do not cause additional Chaturbate API requests. Closing the view releases its timers, listeners and chart resources. Saved recordings, ATH and tracking state are unchanged by viewing comparisons.
