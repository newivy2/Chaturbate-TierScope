// Keep only compact storage identities between Library reads. An imported copy
// gets a fresh lineage, even if its title, model and timestamps are identical.
function lineageIndex(entries) {
    const index = new Map();
    for (const {id, lineage, addedAt, archive} of entries) {
        if (!lineage) continue;
        // A conflicting pair must never redirect a selection to the first hit.
        index.set(lineage, index.has(lineage) ? null : {
            id, addedAt, room: archive.room.toLowerCase(), start: archive.session.sessionStartedAt ?? archive.session.history.timestamps[0]
        });
    }
    return index;
}

export function createAnalysisSelection() {
    const picker = () => ({id: 'current', filters: {room: '', query: '', from: '', to: ''}});
    const summary = picker();
    const compare = {...picker(), second: '', extra: [],
        select(ids) { this.id = ids[0]; this.second = ids[1] || ''; this.extra = ids.slice(2); },
        ids() { return [this.id, this.second, ...this.extra]; }};
    const selected = new Set(), updated = new Set();
    let previous = new Map();
    function reconcile(entries, verify) {
        const current = lineageIndex(entries), replacements = new Map();
        for (const {lineage, archive} of entries) {
            const before = previous.get(lineage), after = current.get(lineage);
            if (!before || !after || before.id === after.id || before.room !== after.room ||
                before.start !== after.start || before.addedAt !== after.addedAt) continue;
            if (!verify || verify(before.id, archive)) replacements.set(before.id, after.id);
        }
        previous = current;
        if (replacements.size) {
            const remap = id => replacements.get(id) || id;
            summary.id = remap(summary.id);
            compare.select(compare.ids().map(remap));
            // Preserve checkbox insertion order, which determines comparison slots.
            const ids = [...selected];
            selected.clear();
            for (const id of ids) {
                const next = remap(id);
                selected.add(next);
                if (next !== id) updated.add(next);
            }
        }
        return replacements;
    }
    function updatedCount() {
        for (const id of updated) if (!selected.has(id)) updated.delete(id);
        return updated.size;
    }
    return {summary, compare, selected, updatedCount, reconcile};
}

// Reordering the same snapshots retains inspection settings. A changed set
// starts at full range but surviving recordings keep their visibility.
export function restoreAnalysisChartState(saved, ids, archives, axisMode, axisMs) {
    if (!saved) return null;
    const positions = new Map(ids.map((id, index) => [id, index]));
    const hidden = [];
    for (const index of saved.state.hidden) {
        const id = saved.ids[index], next = positions.get(id);
        if (next === undefined) continue;
        // "current" and "live" are transient slots, not persistent recording IDs.
        if ((id === 'current' || id === 'live') && archives[next] !== saved.archives[index]) continue;
        hidden.push(next);
    }
    if (saved.state.axisMode === axisMode && ids.length === saved.ids.length &&
        saved.ids.every((id, index) => archives[positions.get(id)] === saved.archives[index])) {
        return {...saved.state, hidden};
    }
    return hidden.length ? {start: 0, end: axisMs, cursor: 0, pinned: false, axisMode, axisMs, hidden} : null;
}
