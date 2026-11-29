import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

import { createCampaign } from '../../public/scripts/extensions/wayfarer/src/schema.js';
import { ensureEntity } from '../../public/scripts/extensions/wayfarer/src/entities.js';
import { addFact, retireFact } from '../../public/scripts/extensions/wayfarer/src/facts.js';
import { saveTrackerDefinition } from '../../public/scripts/extensions/wayfarer/src/trackers.js';
import { attachSnapshot, snapshotEntries } from '../../public/scripts/extensions/wayfarer/src/timeline.js';
import { headerHtml } from '../../public/scripts/extensions/wayfarer/src/ui/header.js';
import { panelHtml, presentNames } from '../../public/scripts/extensions/wayfarer/src/ui/panels.js';
import { dockHtml, scrimHtml, TABS } from '../../public/scripts/extensions/wayfarer/src/ui/dock.js';
import { echoHtml } from '../../public/scripts/extensions/wayfarer/src/ui/components.js';

function dom(html) {
    return new JSDOM(html).window.document;
}

function campaign() {
    return createCampaign({ heroName: 'Ashrith', title: 'The Ashen Crown', worldName: 'ReVardanis' });
}

test('dock exposes eight panels and starts dormant on Start', () => {
    const state = createCampaign({ heroName: 'Ashrith' });
    state.active = false;
    assert.equal(TABS.length, 8);
    assert.deepEqual(TABS.map(t => t.id), ['hero', 'map', 'threads', 'memory', 'cast', 'journal', 'settings', 'start']);
    const doc = dom(dockHtml(state, {}));
    assert.equal(doc.querySelectorAll('.wf-tab').length, 8);
    assert.equal(doc.querySelector('.wf-tab.is-active').dataset.tab, 'start');
    assert.match(doc.querySelector('.wf-dock-body').textContent, /Start a campaign/);
    assert.match(doc.querySelector('.wf-foot-text').textContent, /Dormant/);
});

test('active dock defaults to Hero and marks the selected tab', () => {
    const state = campaign();
    const doc = dom(dockHtml(state, { tab: 'memory' }));
    assert.equal(doc.querySelector('.wf-tab.is-active').dataset.tab, 'memory');
    assert.match(doc.querySelector('[data-wf-form="memory"] textarea').getAttribute('placeholder'), /Record something the hero witnessed/);
    assert.match(doc.querySelector('.wf-foot-count').textContent, /0 turns/);
    assert.match(doc.querySelector('.wf-dock-head').textContent, /The Ashen Crown/);
});

test('the Start tab is reachable while a campaign is active', () => {
    const state = campaign();
    const doc = dom(dockHtml(state, { tab: 'start' }));
    assert.equal(doc.querySelector('.wf-tab.is-active').dataset.tab, 'start');
    assert.match(doc.querySelector('.wf-dock-body').textContent, /Start a new campaign/);
    assert.match(doc.querySelector('.wf-dock-body').textContent, /replaces the current Wayfarer state/);
    assert.match(doc.querySelector('[data-wf-form="start"] button[type="submit"]').textContent, /Start new campaign/);
});

test('dormant header offers the campaign entry point', () => {
    const state = createCampaign({ heroName: 'Ashrith' });
    state.active = false;
    const doc = dom(headerHtml(state));
    assert.match(doc.querySelector('.wf-dormant-copy').textContent, /dormant/);
    assert.equal(doc.querySelector('[data-wf-action="start"]').textContent.trim(), 'Start campaign');
});

test('active header shows hero vitals, scene and quick actions', () => {
    const state = campaign();
    state.scene = { location: 'Broken Shrine', time: 'dusk', weather: 'ashfall', day: 3 };
    state.hero.resources.hp.cur = 64;
    const doc = dom(headerHtml(state, { busy: true, tab: 'hero' }));
    assert.match(doc.querySelector('.wf-hero-name').textContent, /Ashrith/);
    assert.match(doc.querySelector('.wf-hero-sub').textContent, /Common/);
    assert.match(doc.querySelector('.wf-bar-num').textContent, /64\/100/);
    assert.match(doc.querySelector('.wf-scene-loc').textContent, /Broken Shrine/);
    assert.match(doc.querySelector('.wf-scene-sub').textContent, /dusk · ashfall/);
    assert.equal(doc.querySelectorAll('.wf-hud-actions .wf-icon-btn').length, 5);
    assert.ok(doc.querySelector('.wf-spinner'));
    assert.match(doc.querySelector('.wf-hud-status').getAttribute('title'), /Director is reading/);
});

test('hero panel renders the sheet and its edit form', () => {
    const state = campaign();
    state.hero.aliases = ['Ash'];
    state.hero.titles = ['the Unbroken'];
    state.hero.notes = 'A quiet survivor.';
    const doc = dom(panelHtml('hero', state));
    assert.match(doc.querySelector('h2').textContent, /Ashrith/);
    assert.match(doc.querySelector('.wf-aka').textContent, /Ash/);
    assert.match(doc.querySelector('.wf-aka').textContent, /the Unbroken/);
    assert.ok(doc.querySelector('[data-wf-form="hero"]'));
    assert.equal(doc.querySelector('[name="designation"]').value, 'the protagonist');
    assert.equal(doc.querySelector('[name="res_cur"]'), null);
    assert.ok(doc.querySelector('[name="res_hp"]'));
});

test('map, threads, memory, cast, journal and settings panels expose their controls', () => {
    const state = campaign();
    state.lore.entries = [{ id: 'l1', title: 'The Ashen Gate', text: 'It opens at dusk.', keys: ['ashen gate'], constant: false, source: 'ReVardanis' }];
    const pins = dom(panelHtml('map', state));
    assert.ok(pins.querySelector('[data-wf-form="pin"]'));
    assert.ok(pins.querySelector('[data-wf-action="refresh-lore"]'));
    assert.match(pins.body.textContent, /The Ashen Gate/);
    assert.match(pins.body.textContent, /It opens at dusk/);
    const threads = dom(panelHtml('threads', state));
    assert.ok(threads.querySelector('[data-wf-form="thread"]'));
    state.memory.push({ id: 'm1', text: 'The bell rang once.', kind: 'fact', seq: 1, witnesses: [state.hero.id], pinned: true, triggers: ['bell'], manual: true, archived: false });
    const memory = dom(panelHtml('memory', state));
    assert.ok(memory.querySelector('[data-wf-form="memory"]'));
    assert.ok(memory.querySelector('[data-wf-action="chronicle-now"]'));
    assert.ok(memory.querySelector('[data-wf-action="pin-memory"]'));
    assert.ok(memory.querySelector('[data-wf-action="delete-memory"]'));
    assert.ok(memory.querySelector('[data-wf-form="memory-edit"]'));
    const cast = dom(panelHtml('cast', state));
    assert.ok(cast.querySelector('[data-wf-form="cast"]'));
    assert.ok(cast.querySelector('[data-wf-form="merge"]'));
    const journal = dom(panelHtml('journal', state));
    assert.ok(journal.querySelector('[data-wf-action="adopt"]'));
    assert.ok(journal.querySelector('[data-wf-action="export"]'));
    assert.ok(journal.querySelector('[data-wf-action="retry-director"]'));
    const settings = dom(panelHtml('settings', state, { settings: { directorProfileId: 'p1', continuityProfileId: 'p1', autoDirector: true, budget: 700, maxOps: 14, maxMemoryPerTurn: 5, maxFactsPerTurn: 2 }, profiles: [{ id: 'p1', name: 'Nemotron', model: 'nvidia/nemotron-3.5-lightning:free' }] }));
    assert.ok(settings.querySelector('[data-wf-form="settings"]'));
    assert.equal(settings.querySelector('[name="directorProfileId"]').value, 'p1');
    assert.equal(settings.querySelector('[name="autoDirector"]').checked, true);
    assert.equal(settings.querySelector('[name="budget"]').value, '700');
    assert.equal(settings.querySelector('[name="maxFactsPerTurn"]')?.value, '2');
    assert.ok(settings.querySelector('[name="chroniclerProfileId"]'));
    assert.equal(settings.querySelector('[name="continuityProfileId"]')?.value, 'p1');
    assert.ok(settings.querySelector('[name="autoLore"]'));
    assert.ok(settings.querySelector('[name="loreLimit"]'));
    assert.equal(settings.querySelector('[name="autoChronicler"]').checked, true);
    assert.equal(settings.querySelector('[name="chronicleEvery"]').value, '6');
    assert.ok(settings.querySelector('.wf-context'));
});

test('chronicle scenes and chapters render as escaped story cards', () => {
    const state = campaign();
    state.chronicle.scenes = [{ id: 's1', title: '<The Bell>', summary: 'A bell answers & the floor opens.', location: 'Broken Shrine', participants: [{ id: 'npc', name: 'Corvin' }], closedSeq: 6 }];
    state.chronicle.chapters = [{ id: 'c1', title: 'Ash and Iron', summary: 'The shrine yields its bell.', fromSeq: 1, toSeq: 6, sceneIds: ['s1'] }];
    const doc = dom(panelHtml('memory', state, { busy: true }));
    assert.match(doc.querySelector('.wf-chapter').textContent, /Ash and Iron/);
    assert.match(doc.querySelector('.wf-scene').textContent, /A bell answers & the floor opens/);
    assert.match(doc.querySelector('.wf-scene').textContent, /Broken Shrine · Corvin/);
    assert.equal(doc.querySelector('.wf-scene b').innerHTML, '&lt;The Bell&gt;');
    assert.equal(doc.querySelector('[data-wf-action="chronicle-now"]').disabled, true);
});

test('durable facts render with pin, retire and manual-add controls', () => {
    const state = campaign();
    const active = addFact(state, { text: 'Corvin owes a debt.', type: 'relationship', importance: 4, evidence: 'A debt.' }, { seq: 3 }).fact;
    const retired = addFact(state, { text: 'The old road is closed.', type: 'place', evidence: 'Closed.' }, { seq: 3 }).fact;
    retireFact(state, retired.id, { seq: 5, reason: 'The road reopened.' });
    const doc = dom(panelHtml('memory', state, {}));
    assert.match(doc.querySelector('.wf-fact').textContent, /Corvin owes a debt/);
    assert.equal(doc.querySelector('[data-wf-action="pin-fact"]').dataset.id, active.id);
    assert.equal(doc.querySelector('[data-wf-action="retire-fact"]').dataset.id, active.id);
    assert.ok(doc.querySelector('[data-wf-form="fact"]'));
    assert.equal(Array.from(doc.querySelectorAll('details')).some(item => /Retired facts/.test(item.textContent)), true);
});

test('continuity findings render with evidence and severity', () => {
    const state = campaign();
    state.continuity = {
        reviewedSeq: 7,
        at: '2026-01-01T00:00:00.000Z',
        error: '',
        findings: [{ id: 'f1', kind: 'knowledge', severity: 'high', summary: 'Ashrith knows the bell before he hears it.', evidence: 'The bell is below.', suggestion: 'Let him discover it.', verified: true }],
    };
    const doc = dom(panelHtml('memory', state, {}));
    assert.match(doc.querySelector('.wf-continuity-card').textContent, /knows the bell/);
    assert.match(doc.querySelector('.wf-continuity-card').textContent, /The bell is below/);
    assert.match(doc.querySelector('.wf-continuity-card').textContent, /quote found/);
    assert.ok(doc.querySelector('[data-wf-action="continuity-review"]'));
    const continuity = Array.from(doc.querySelectorAll('.wf-section')).find(section => /Continuity/.test(section.querySelector('h3')?.textContent || ''));
    assert.match(continuity.textContent, /1 high/);
});

test('the Memory Atlas filters events and gates secrets', () => {
    const state = campaign();
    state.chronicle.scenes = [{ id: 's1', title: 'The Bell', summary: 'The floor opens.', closedSeq: 6, sourceTo: 18 }];
    addFact(state, { type: 'secret', text: 'Corvin is the bell-thief.', evidence: 'He flinched.' }, { seq: 6 });
    const filtered = dom(panelHtml('memory', state, { atlasFilter: 'scene', snapshots: [{ index: 18, seq: 6 }] }));
    assert.equal(filtered.querySelectorAll('.wf-atlas-row').length, 1);
    assert.match(filtered.querySelector('.wf-atlas-row').textContent, /The Bell/);
    assert.equal(filtered.querySelector('.wf-atlas-row [data-wf-action="jump-source"]').dataset.index, '18');
    assert.match(filtered.querySelector('.wf-secret-gate').textContent, /1 secret/);
    assert.equal(filtered.querySelector('.wf-fact'), null);
    const revealed = dom(panelHtml('memory', state, { atlasReveal: true }));
    assert.equal(revealed.querySelector('.wf-secret-gate'), null);
    assert.match(revealed.body.textContent, /bell-thief/);
});

test('settings excludes paid and GLM profiles', () => {
    const state = campaign();
    const doc = dom(panelHtml('settings', state, {
        settings: { directorProfileId: 'paid' },
        profiles: [
            { id: 'paid', name: 'Paid', model: 'openai/gpt-5' },
            { id: 'glm', name: 'GLM', model: 'z-ai/glm-4.6' },
            { id: 'free', name: 'Nemotron', model: 'nvidia/nemotron-3.5-lightning:free' },
        ],
    }));
    const options = Array.from(doc.querySelectorAll('[name="directorProfileId"] option'));
    assert.equal(options.length, 1);
    assert.equal(options[0].value, 'free');
});

test('start panel is rendered for every tab while dormant', () => {
    const state = campaign();
    state.active = false;
    for (const tab of TABS.map(t => t.id)) {
        const doc = dom(panelHtml(tab, state));
        assert.match(doc.body.textContent, /Start a campaign/);
    }
});

test('adoption review is rendered from the journal view', () => {
    const state = campaign();
    const doc = dom(panelHtml('journal', state, {
        adoption: { label: 'Adopt: ReVardanis', summary: 'A shrine and a warden.', counts: [{ label: 'cast', value: 1 }, { label: 'memories', value: 2 }] },
    }));
    const card = doc.querySelector('.wf-adoption');
    assert.match(card.textContent, /Adopt: ReVardanis/);
    assert.match(card.textContent, /1 cast/);
    assert.ok(card.querySelector('[data-wf-action="apply-adoption"]'));
});

test('settings exposes world tracker definitions and per-tracker controls', () => {
    const state = campaign();
    saveTrackerDefinition(state, { key: 'focus', label: 'Focus', scope: 'hero', start: 5, max: 5, cap: 2, locked: true });
    const doc = dom(panelHtml('settings', state));
    const forms = doc.querySelectorAll('[data-wf-form="tracker-def"]');
    assert.ok(forms.length >= 3);
    assert.ok(doc.querySelector('[data-wf-action="remove-tracker-def"][data-key="focus"]'));
    assert.ok(doc.querySelector('[data-wf-form="tracker-def"] input[name="visible"]'));
    assert.ok(doc.querySelector('[data-wf-form="tracker-def"] input[name="unlimited"]'));
});

test('hero and cast editors expose tracker and stat rows plus add controls', () => {
    const state = campaign();
    const npc = ensureEntity(state, { designation: 'the warden', name: 'Corvin Vale', seq: 1 });
    npc.stats.wits = 12;
    npc.bio = 'A warden who keeps the old road.';
    npc.goal = 'Find the missing page.';
    npc.color = '#c9a227';
    npc.beats = [{ id: 'b1', text: 'Corvin rides for the archive.', seq: 4, day: 2, time: 'dusk', location: 'The shrine road' }];
    state.memory.push({ id: 'm1', text: 'Corvin remembers the bell.', kind: 'note', witnesses: [npc.id], ownerId: npc.id, seq: 4 });
    state.present.push(npc.id);
    const hero = dom(panelHtml('hero', state));
    assert.ok(hero.querySelector('[data-wf-form="hero"] [name="res_hp"]'));
    assert.ok(hero.querySelector('[data-wf-form="hero"] [name="xp"]'));
    assert.ok(hero.querySelector('[data-wf-form="tracker-add"]'));
    assert.ok(hero.querySelector('[data-wf-form="stat-add"]'));
    const cast = dom(panelHtml('cast', state));
    assert.ok(cast.querySelector('[data-wf-form="cast-sheet"] [name="res_hp"]'));
    assert.ok(cast.querySelector('[data-wf-action="remove-npc-resource"]'));
    assert.ok(cast.querySelector('[data-wf-action="remove-npc-stat"][data-key="wits"]'));
    assert.match(cast.querySelector('.wf-cast-body').textContent, /100\/100/);
    assert.match(cast.querySelector('.wf-cast-body').textContent, /Find the missing page/);
    assert.match(cast.querySelector('.wf-cast-body').textContent, /Corvin rides for the archive/);
    assert.match(cast.querySelector('.wf-cast-body').textContent, /Corvin remembers the bell/);
    assert.ok(cast.querySelector('[data-wf-form="cast-sheet"] [name="bio"]'));
    assert.ok(cast.querySelector('[data-wf-form="cast-sheet"] [name="color"]'));
});

test('journal timeline lists snapshots and opens a turn tracker editor', () => {
    const state = campaign();
    state.seq = 1;
    const chat = [{}];
    attachSnapshot(chat[0], state, 0);
    const snapshots = snapshotEntries(chat);
    const doc = dom(panelHtml('journal', state, { snapshots, snapshotIndex: 0 }));
    assert.match(doc.body.textContent, /Turn 1/);
    assert.ok(doc.querySelector('[data-wf-action="rewind"][data-index="0"]'));
    assert.ok(doc.querySelector('[data-wf-form="snapshot"] [data-snap-kind="resource"]'));
    assert.ok(doc.querySelector('[data-wf-form="snapshot"] button[type="submit"]'));
});

test('timeline expands from the latest twelve turns to the full history', () => {
    const state = campaign();
    state.seq = 12;
    const chat = Array.from({ length: 13 }, () => ({}));
    chat.forEach((message, index) => attachSnapshot(message, state, index));
    const snapshots = snapshotEntries(chat);
    const compact = dom(panelHtml('journal', state, { snapshots }));
    assert.equal(compact.querySelectorAll('[data-wf-action="rewind"]').length, 12);
    assert.match(compact.body.textContent, /Show all 13 turns/);
    const full = dom(panelHtml('journal', state, { snapshots, timelineAll: true }));
    assert.equal(full.querySelectorAll('[data-wf-action="rewind"]').length, 13);
    assert.match(full.body.textContent, /Show latest 12/);
});

test('untrusted state is escaped before it reaches the DOM', () => {
    const state = campaign();
    state.hero.name = '<img src=x onerror=window.pwned=1>';
    state.hero.notes = '<script>window.pwned=1</script>';
    const doc = dom(panelHtml('hero', state));
    assert.equal(doc.querySelector('script'), null);
    assert.equal(doc.querySelector('img[src="x"]'), null);
    assert.match(doc.querySelector('h2').textContent, /<img/);
    assert.equal(doc.defaultView.pwned, undefined);
});

test('presentNames follows presence and skips stale entities', () => {
    const state = campaign();
    const npc = ensureEntity(state, { designation: 'the warden', name: 'Corvin Vale', seq: 1 });
    state.present = [npc.id, 'missing', state.hero.id];
    assert.deepEqual(presentNames(state), ['Corvin Vale', 'Ashrith']);
});

test('echo renders tracker values and signed deltas outside the prose', () => {
    const doc = dom(echoHtml({ seq: 7, chips: [
        { kind: 'resource', label: 'STAMINA 22/26', delta: -4 },
        { kind: 'resource', label: 'HP 15/15', delta: 5 },
    ] }));
    assert.equal(doc.querySelectorAll('.wf-chip--resource').length, 2);
    assert.equal(doc.querySelector('.wf-chip--resource .wf-chip-label').textContent, 'STAMINA 22/26');
    assert.equal(doc.querySelector('.wf-chip-delta--down').textContent, '−4');
    assert.equal(doc.querySelector('.wf-chip-delta--up').textContent, '+5');
});

test('echo collapses duplicate chips from the same turn', () => {
    const doc = dom(echoHtml({ seq: 8, chips: [
        { kind: 'scene', label: 'Burnt abbey', detail: 'late afternoon' },
        { kind: 'scene', label: 'Burnt abbey', detail: 'late afternoon' },
        { kind: 'memory', label: 'Memory recorded' },
    ] }));
    assert.equal(doc.querySelectorAll('.wf-chip').length, 2);
});

test('scrim is a single close target', () => {
    const doc = dom(scrimHtml());
    assert.equal(doc.querySelectorAll('.wf-scrim').length, 1);
    assert.equal(doc.querySelector('.wf-scrim').dataset.wfAction, 'close');
});
