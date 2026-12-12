const test = require('node:test');
const assert = require('node:assert/strict');
const {harness, source} = require('./helpers/harness.cjs');
const extra = source.replace('downloadTrackingReport: downloadTrackingReport,',
    `__safety: {captureSessionFile, readSessionLibrary, removeLibrarySession,
        removeMalformedLibraryRecords, updateLibraryMetadata, renameLibrarySession},
    downloadTrackingReport: downloadTrackingReport,`);
const prefix = 'tierscope:library:v1:';
const clean = value => JSON.parse(JSON.stringify(value));

function seed() {
    const h = harness(new Map(), extra), api = h.api.__safety;
    h.t.initPanel();
    h.t.sample(2);
    const value = JSON.stringify({schemaVersion:1, addedAt:1, title:'First', notes:'Saved', archive:api.captureSessionFile()});
    h.storage.set(prefix + 'one', value);
    h.storage.set(prefix + 'copy', value);
    return {...h, api, value};
}

test('library read failures can never authorize cleanup of a recording or its grouped copies', () => {
    const {api, storage, context, value} = seed(), key = prefix + 'one';
    const get = context.GM_getValue;
    context.GM_getValue = (k, fallback) => {
        if (k === key) throw Error('Temporarily inaccessible');
        return get(k, fallback);
    };
    const unavailable = api.readSessionLibrary();
    assert.deepEqual(clean(unavailable.unavailable), [key]);
    assert.deepEqual(clean(unavailable.malformed), []);
    assert.throws(() => api.removeLibrarySession('one'), /unavailable/);
    context.GM_getValue = get;
    assert.equal(api.removeMalformedLibraryRecords(unavailable.malformed), 0);
    assert.equal(api.removeMalformedLibraryRecords([{key, value}]), 0, 'cleanup revalidates even matching bytes');
    assert.equal(storage.get(key), value);
    assert.equal(api.readSessionLibrary().entries[0].records.length, 2);
});

test('cleanup deletes only unchanged malformed records with no full rereads or alias lookup', () => {
    const {api, storage, context, value} = seed();
    for (const id of ['repaired', 'changed', 'late', 'missing', 'unavailable', 'failed', 'bad']) {
        storage.set(prefix + id, '{broken');
    }
    storage.set(prefix + 'future', JSON.stringify({...JSON.parse(value), schemaVersion:2}));
    storage.set(prefix + 'newer', JSON.stringify({schemaVersion:1, archive:{formatVersion:2}}));
    storage.set(prefix + 'empty', null);
    storage.set('another:setting', '{broken');
    const {malformed, damaged} = api.readSessionLibrary();
    assert.equal(damaged.length, 10);
    assert.equal(malformed.length, 8, 'newer formats cannot be deleted by cleanup');
    storage.set(prefix + 'repaired', value);
    storage.set(prefix + 'changed', '{still broken');
    storage.delete(prefix + 'missing');
    const get = context.GM_getValue, remove = context.GM_deleteValue;
    context.GM_listValues = () => {throw Error('unexpected enumeration');};
    context.GM_getValue = (key, fallback) => {
        if (key === prefix + 'unavailable') throw Error('Inaccessible');
        const result = get(key, fallback);
        if (key === prefix + 'late') storage.set(key, value);
        return result;
    };
    context.GM_deleteValue = key => {if (key !== prefix + 'failed') remove(key);};
    assert.equal(api.removeMalformedLibraryRecords([...malformed, {key:'another:setting', value:'{broken'}]), 2);
    assert(!storage.has(prefix + 'bad'));
    assert(!storage.has(prefix + 'empty'));
    for (const id of ['one', 'copy', 'repaired', 'late']) assert.equal(storage.get(prefix + id), value);
    for (const id of ['changed', 'unavailable', 'failed', 'future', 'newer']) assert(storage.has(prefix + id));
    assert.equal(storage.get('another:setting'), '{broken');
});

test('metadata verification checks every grouped copy and rolls back a silently dropped note or rename', () => {
    const {api, context, storage, value} = seed(), set = context.GM_setValue;
    context.GM_setValue = (key, next) => {if (key !== prefix + 'copy') set(key, next);};
    assert.throws(() => api.updateLibraryMetadata('one', {notes:'Draft'}), /could not be verified/);
    assert.throws(() => api.renameLibrarySession('one', 'Revised title'), /could not be verified/);
    for (const id of ['one', 'copy']) assert.equal(storage.get(prefix + id), value);
});

test('a note changed after the conflict prompt cannot be overwritten by stale consent', () => {
    const {api} = seed();
    api.updateLibraryMetadata('one', {notes:'Another tab'});
    assert.throws(() => api.updateLibraryMetadata('one', {notes:'Draft'}, 'Saved'), /changed in another tab/);
    assert.equal(api.readSessionLibrary().entries[0].notes, 'Another tab');
});
