import test from 'node:test';
import assert from 'node:assert/strict';

import { createCampaign } from '../../public/scripts/extensions/wayfarer/src/schema.js';
import { saveTrackerDefinition } from '../../public/scripts/extensions/wayfarer/src/trackers.js';
import {
    attachSnapshot,
    findSnapshotAtOrBefore,
    findSnapshotBefore,
    restoreSnapshot,
    snapshotEntries,
    snapshotFromMessage,
    snapshotPayload,
    trimSnapshotsAfter,
} from '../../public/scripts/extensions/wayfarer/src/timeline.js';

function campaign() {
    return createCampaign({ heroName: 'Ashrith', title: 'The Ashen Crown', worldName: 'ReVardanis' });
}

test('a snapshot is a detached copy of the turn state', () => {
    const state = campaign();
    state.seq = 2;
    const payload = snapshotPayload(state, 7);
    state.hero.name = 'Changed later';
    assert.equal(payload.index, 7);
    assert.equal(payload.state.hero.name, 'Ashrith');
});

test('an unlimited value survives snapshot serialization and restore', () => {
    const state = campaign();
    state.seq = 3;
    saveTrackerDefinition(state, { key: 'focus', label: 'Focus', scope: 'hero', start: 4, max: 4, unlimited: true });
    state.hero.resources.focus.cur = 97;
    const message = {};
    attachSnapshot(message, state, 4);
    const parsed = JSON.parse(JSON.stringify(message));
    const restored = restoreSnapshot(snapshotFromMessage(parsed));
    assert.equal(restored.hero.resources.focus.cur, 97);
    assert.equal(restored.hero.resources.focus.unlimited, true);
});

test('attachSnapshot keeps unrelated extras and round-trips through JSON', () => {
    const state = campaign();
    state.seq = 1;
    const message = { extra: { other: { keep: true } } };
    attachSnapshot(message, state, 3);
    assert.equal(message.extra.other.keep, true);
    const parsed = JSON.parse(JSON.stringify(message));
    assert.equal(snapshotFromMessage(parsed).seq, 1);
    assert.equal(snapshotFromMessage(parsed).index, 3);
    const legacy = { extra: JSON.stringify({ wayfarer: { snapshot: snapshotPayload(state, 3) } }) };
    assert.equal(trimSnapshotsAfter([{}, legacy], 0), 1);
    assert.deepEqual(legacy.extra, {});
});

test('entries, before and at-or-before follow message order', () => {
    const chat = [{}, {}, {}, {}];
    for (const index of [1, 3]) {
        const state = campaign();
        state.seq = index;
        attachSnapshot(chat[index], state, index);
    }
    assert.deepEqual(snapshotEntries(chat).map(entry => entry.index), [1, 3]);
    assert.equal(findSnapshotBefore(chat, 3).index, 1);
    assert.equal(findSnapshotAtOrBefore(chat, 3).index, 3);
    assert.equal(findSnapshotBefore(chat, 1), null);
});

test('restoreSnapshot clamps dates into live state and clears dirty rebuilds', () => {
    const state = campaign();
    state.seq = 4;
    state.timelineDirty = true;
    state.hero.resources.hp.cur = 12;
    const message = {};
    attachSnapshot(message, state, 5);
    const restored = restoreSnapshot(snapshotFromMessage(message));
    assert.equal(restored.lastMessageIndex, 5);
    assert.equal(restored.timelineDirty, false);
    assert.equal(restored.hero.resources.hp.cur, 12);
    assert.equal(restored.seq, 4);
});

test('trimSnapshotsAfter removes later receipts only', () => {
    const chat = [{}, {}, {}, {}];
    for (const index of [1, 2, 3]) {
        const state = campaign();
        state.seq = index;
        attachSnapshot(chat[index], state, index);
    }
    assert.equal(trimSnapshotsAfter(chat, 1), 2);
    assert.equal(snapshotFromMessage(chat[1]).index, 1);
    assert.equal(chat[2].extra.wayfarer, undefined);
    assert.equal(chat[3].extra.wayfarer, undefined);
});
