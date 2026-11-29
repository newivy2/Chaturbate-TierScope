# Independent Library appearance — 3.31.0

Install the [official userscript](https://raw.githubusercontent.com/newivy2/TierScope/main/tierscope.user.js), replacing your beta if installed, then refresh room tabs. Keep only one enabled TierScope copy.

- Drag Library’s pink upper-left grip left to enlarge it or right to shrink it. Fonts, charts, controls and spacing scale together, independently of Scope.
- Click the percentage button beside Close to restore Library to 100%. With the grip focused, arrow keys adjust the scale; Home restores 100%.
- Use the transparency slider fixed at the bottom of Library to adjust its background. Text and charts retain their contrast. Scope’s slider affects Scope and its tier rows independently.

Library remembers its own scale and opacity across reopenings, rooms and page reloads. The initial settings are 100% scale and 95% background opacity. Dark/bright mode remains shared with Scope. If saving fails, Library explains that the temporary appearance applies while it is open; adjusting again retries the save.

**Since 3.31.1:** Library’s grip uses the same resize cursor as Scope’s grip. Scope’s percentage button now shows its current scale while dragging and after reload, just like Library’s. Click either panel’s percentage to restore that panel to 100%; their size settings remain independent.

Narrow windows temporarily fit Library to the available space without overwriting the preferred scale. Widening the window restores that scale. Existing docking, sheet layout and Scope’s priority above an overlapping Library remain in place. Appearance changes preserve live tracking, replay, chart selections and recordings.


## Chart-only comparison view

Open a comparison in **Saved sessions**, **Live models** or **Saved timeline**, then select **Chart only** in Library’s header. In the 3.33.0 beta, it opens at the chart. Scroll up to choose sessions or models, show or hide lines, or reach the tier, range, and zoom controls. Select **Expand** to return to the full Library.

Use the same tier icons to change the displayed metric. Live models and Saved timeline retain their range presets. Saved sessions retains its X axis and Match shared length controls. Changes carry back to the full Library because these are the original controls. The chart fills the main scroll viewport by default and is at least as tall as the regular chart at the same scale. Entering Chart only or choosing a different comparison mode brings its chart into view. Background updates preserve where you have scrolled. Short windows can scroll through the chart as well, with the transparency footer kept on screen.

The pink upper-left grip, percentage reset and bottom transparency slider remain available. Chart-only view remembers its own scale and opacity separately from the full Library. Library opens in its full view next time; chart-only appearance choices remain saved.

Switching views keeps the same chart, selected sessions, metric, hidden lines, zoom, pinned cursor and Freeze state. Status text and notices remain visible. Keyboard chart inspection remains available to screen readers. If the comparison becomes empty, the selection and mode controls stay available in Chart only.
