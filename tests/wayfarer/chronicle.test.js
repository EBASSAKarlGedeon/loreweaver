import test from 'node:test';
import assert from 'node:assert/strict';

import { createCampaign } from '../../public/scripts/extensions/wayfarer/src/schema.js';
import { buildInjection } from '../../public/scripts/extensions/wayfarer/src/snapshot.js';
import {
    applyChronicle,
    buildChroniclerMessages,
    chapterReady,
    chronicleDue,
    defaultChronicle,
    normalizeChronicle,
    proseOnly,
    runChronicler,
    sceneSlice,
} from '../../public/scripts/extensions/wayfarer/src/chronicle.js';

function campaign() {
    const state = createCampaign({ heroName: 'Ashrith', title: 'The Ashen Crown', worldName: 'ReVardanis' });
    state.scene = { location: 'Broken Shrine', region: 'ReVardanis', time: 'dusk', weather: 'ashfall', situation: 'The road is watched.', day: 3 };
    state.seq = 6;
    return state;
}

function chat() {
    return [
        { is_user: true, mes: 'We push the shrine door open.' },
        { is_user: false, name: 'Narrator', mes: 'Ash drifts through the broken roof. Corvin waits by the altar.' },
        { is_user: true, mes: 'I ask him what he heard.' },
        { is_user: false, name: 'Narrator', mes: 'He says the bell rang once, below the floor.' },
    ];
}

test('normalizeChronicle keeps valid scenes and chapters and drops noise', () => {
    const chronicle = normalizeChronicle({
        scenes: [
            { title: 'A bell below', summary: 'They hear a bell under the shrine.', location: 'Broken Shrine', participants: ['Corvin'], closedSeq: 6 },
            { title: 'Empty', summary: '' },
        ],
        chapters: [{ title: 'Ash', summary: 'The shrine opens.', sceneIds: ['scene_a', 'scene_a'] }],
        dirty: true,
        lastError: 'timeout',
    });
    assert.equal(chronicle.scenes.length, 1);
    assert.equal(chronicle.scenes[0].title, 'A bell below');
    assert.equal(chronicle.scenes[0].participants[0].name, 'Corvin');
    assert.deepEqual(chronicle.chapters[0].sceneIds, ['scene_a']);
    assert.equal(chronicle.dirty, true);
    assert.equal(chronicle.lastError, 'timeout');
    assert.deepEqual(defaultChronicle().scenes, []);
    assert.equal(proseOnly('You lose 4 HP.'), false);
    assert.equal(proseOnly('The bell rings three times.'), true);
});

test('chronicleDue opens on the third turn and then waits for the interval', () => {
    const state = campaign();
    state.seq = 2;
    assert.equal(chronicleDue(state, { every: 6 }), false);
    state.seq = 3;
    assert.equal(chronicleDue(state, { every: 6 }), true);
    state.chronicle.scenes.push({ id: 's1', title: 'First', summary: 'A scene.', location: 'Broken Shrine', closedSeq: 3 });
    state.chronicle.lastSeq = 3;
    state.seq = 8;
    assert.equal(chronicleDue(state, { every: 6 }), false);
    state.seq = 9;
    assert.equal(chronicleDue(state, { every: 6 }), true);
    state.scene.location = 'The Low Vault';
    state.seq = 11;
    state.chronicle.scenes[0].closedSeq = 9;
    assert.equal(chronicleDue(state, { every: 12 }), true);
    state.chronicle.dirty = true;
    state.scene.location = 'Broken Shrine';
    assert.equal(chronicleDue(state, { every: 12 }), true);
});

test('sceneSlice starts after the last chronicled message', () => {
    const state = campaign();
    state.chronicle.scenes.push({ id: 's1', title: 'First', summary: 'A scene.', sourceFrom: 0, sourceTo: 1, closedSeq: 1 });
    const slice = sceneSlice(state, chat(), 3);
    assert.equal(slice.from, 2);
    assert.equal(slice.to, 3);
    assert.equal(slice.lines.length, 2);
    assert.match(slice.lines[0], /Ashrith: I ask him/);
});

test('buildChroniclerMessages asks for a scene card and no mechanics', () => {
    const state = campaign();
    const messages = buildChroniclerMessages(state, chat(), 3, { chapter: true });
    assert.equal(messages.length, 2);
    assert.match(messages[0].content, /Return one JSON object/);
    assert.match(messages[0].content, /chapter/);
    assert.match(messages[1].content, /NEW TRANSCRIPT/);
    assert.match(messages[1].content, /bell rang once/);
    assert.match(messages[1].content, /Broken Shrine/);
    assert.equal(messages[0].content.includes('HP'), false);
});

test('runChronicler parses a scene and an optional chapter through transport', async () => {
    const state = campaign();
    state.chronicle.scenes = Array.from({ length: 5 }, (_, i) => ({ id: 's' + i, title: 'Scene ' + i, summary: 'Summary ' + i, closedSeq: i + 1 }));
    let seen = null;
    const response = {
        scene: { title: 'The Bell Below', summary: 'They hear a bell beneath the shrine.', location: 'Broken Shrine', participants: ['Ashrith', 'Corvin'] },
        chapter: { title: 'Ash and Iron', summary: 'The road ends at a shrine with a buried bell.' },
    };
    const result = await runChronicler({
        transport: async (profileId, messages, maxTokens) => {
            seen = { profileId, messages, maxTokens };
            return { content: JSON.stringify(response) };
        },
        profileId: 'profile-a',
        state,
        chat: chat(),
        messageIndex: 3,
        chapter: true,
    });
    assert.equal(seen.profileId, 'profile-a');
    assert.equal(seen.maxTokens, 900);
    assert.equal(result.scene.title, 'The Bell Below');
    assert.equal(result.scene.participants[1].name, 'Corvin');
    assert.equal(result.chapter.title, 'Ash and Iron');
});

test('runChronicler refuses a mechanics leak', async () => {
    const state = campaign();
    await assert.rejects(
        () => runChronicler({
            transport: async () => ({ content: '{"scene":{"title":"Bad","summary":"The blow costs 4 HP."}}' }),
            profileId: 'profile-a',
            state,
            chat: chat(),
            messageIndex: 3,
        }),
        /no scene summary/,
    );
});

test('applyChronicle closes the scene, advances the chapter, and is idempotent', () => {
    const state = campaign();
    state.chronicle.scenes = Array.from({ length: 5 }, (_, i) => ({
        id: 's' + i,
        title: 'Scene ' + i,
        summary: 'Summary ' + i,
        location: 'Broken Shrine',
        openedSeq: i + 1,
        closedSeq: i + 1,
        sourceFrom: i,
        sourceTo: i,
    }));
    assert.equal(chapterReady(state.chronicle), true);
    const result = {
        scene: { id: 'scene-new', title: 'The Bell Below', summary: 'A bell answers from below.', location: 'Broken Shrine', participants: [] },
        chapter: { id: 'chapter-new', title: 'Ash and Iron', summary: 'The shrine yields its bell.', sceneIds: [] },
    };
    const scene = applyChronicle(state, result, { seq: 6, from: 2, to: 3 });
    assert.equal(scene.openedSeq, 6);
    assert.equal(scene.closedSeq, 6);
    assert.equal(state.chronicle.scenes.length, 6);
    assert.equal(state.chronicle.chapters.length, 1);
    assert.equal(state.chronicle.chapters[0].toSeq, 6);
    assert.equal(state.chronicle.chapters[0].fromSeq, 1);
    assert.equal(state.chronicle.chapters[0].sceneIds.length, 6);
    assert.equal(state.chronicle.dirty, false);
    assert.equal(applyChronicle(state, result, { seq: 6, from: 2, to: 3 }), null);
});

test('buildInjection adds a bounded story-so-far section before narration', () => {
    const state = campaign();
    state.chronicle.scenes = [
        { id: 's1', title: 'The Road', summary: 'They walk north through ash.', location: 'North road', closedSeq: 3 },
        { id: 's2', title: 'The Bell Below', summary: 'A bell answers from under the shrine.', location: 'Broken Shrine', closedSeq: 6 },
    ];
    state.chronicle.chapters = [{ id: 'c1', title: 'Ash and Iron', summary: 'The road ends at a shrine with a buried bell.', fromSeq: 1, toSeq: 6, sceneIds: ['s1', 's2'] }];
    const built = buildInjection(state);
    assert.match(built.text, /STORY SO FAR/);
    assert.match(built.text, /CHAPTER: Ash and Iron/);
    assert.match(built.text, /The Bell Below/);
    assert.equal(built.sections.at(-1).id, 'narration');
    assert.equal(built.sections.some(section => section.id === 'chronicle'), true);
    assert.equal(built.dropped.includes('chronicle'), false);
    const tiny = buildInjection(state, { budget: 1 });
    assert.equal(tiny.dropped.includes('chronicle'), true);
    assert.ok(tiny.text.length <= 430);
});
