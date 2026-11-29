import test from 'node:test';
import assert from 'node:assert/strict';

import { createCampaign, normalizeState } from '../../public/scripts/extensions/wayfarer/src/schema.js';
import {
    applyContinuity,
    buildContinuityMessages,
    continuitySummary,
    markContinuityError,
    normalizeContinuity,
    runContinuity,
} from '../../public/scripts/extensions/wayfarer/src/continuity.js';
import { recentTranscript } from '../../public/scripts/extensions/wayfarer/src/director.js';

function chat() {
    return [
        { is_user: true, mes: 'I open the shrine door.' },
        { is_user: false, name: 'Narrator', mes: 'The bell is below. Corvin flinches at the sound.' },
        { is_user: true, mes: 'I ask Corvin what he heard.' },
    ];
}

test('normalizeContinuity keeps bounded, typed findings', () => {
    const result = normalizeContinuity({
        reviewedSeq: 8,
        findings: [
            { kind: 'knowledge', severity: 'high', summary: 'Ashrith names a fact he never learned.', evidence: 'The bell is below.', suggestion: 'Let him discover it.' },
            { kind: 'made-up', severity: 'urgent', summary: 'A style preference.' },
            { summary: '' },
        ],
    });
    assert.equal(result.findings.length, 2);
    assert.equal(result.findings[0].kind, 'knowledge');
    assert.equal(result.findings[1].kind, 'continuity');
    assert.equal(result.findings[1].severity, 'medium');
    assert.equal(result.reviewedSeq, 8);
});

test('buildContinuityMessages carries canonical state and the recent prose', () => {
    const state = createCampaign({ heroName: 'Ashrith', title: 'The Ashen Crown' });
    state.hero.tier = 'Tier 2';
    const messages = buildContinuityMessages(state, chat(), 2);
    assert.equal(messages[0].role, 'system');
    assert.match(messages[0].content, /continuity reviewer/);
    assert.match(messages[0].content, /every finding must quote/i);
    assert.match(messages[1].content, /The Ashen Crown/);
    assert.match(messages[1].content, /The bell is below/);
    assert.match(messages[1].content, /CANONICAL STATE/);
});

test('runContinuity parses findings through an injectable transport', async () => {
    const state = createCampaign({ heroName: 'Ashrith' });
    const calls = [];
    const result = await runContinuity({
        state,
        chat: chat(),
        messageIndex: 2,
        profileId: 'profile-1',
        transport: async (id, messages, maxTokens) => {
            calls.push({ id, messages, maxTokens });
            return { content: '```json\n{"findings":[{"kind":"name","severity":"low","summary":"Corvin is called Corvin Vale later.","evidence":"Corvin flinches","suggestion":"Pick one name."}]}\n```' };
        },
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].id, 'profile-1');
    assert.equal(result.findings.length, 1);
    assert.equal(result.findings[0].kind, 'name');
});

test('runContinuity refuses missing transport and profile', async () => {
    const state = createCampaign({ heroName: 'Ashrith' });
    await assert.rejects(runContinuity({ state, chat: chat(), profileId: 'p' }), /transport/);
    await assert.rejects(runContinuity({ state, chat: chat(), transport: async () => '{}' }), /profile/);
});

test('applyContinuity verifies quotes against the transcript', () => {
    const state = createCampaign({ heroName: 'Ashrith' });
    const transcript = recentTranscript(chat(), 2, 12);
    applyContinuity(state, [
        { kind: 'knowledge', severity: 'high', summary: 'A fact appears too early.', evidence: 'The bell is below.' },
        { kind: 'timeline', severity: 'low', summary: 'A day is out of order.', evidence: 'not in the prose' },
    ], { seq: 7, transcript });
    assert.equal(state.continuity.reviewedSeq, 7);
    assert.equal(state.continuity.findings.length, 2);
    assert.equal(state.continuity.findings[0].verified, true);
    assert.equal(state.continuity.findings[1].verified, false);
    assert.equal(continuitySummary(state).high, 1);
    assert.equal(continuitySummary(state).unverified, 1);
});

test('markContinuityError keeps earlier findings and records the failure', () => {
    const state = createCampaign({ heroName: 'Ashrith' });
    applyContinuity(state, [{ summary: 'One issue', evidence: 'x' }], { seq: 3, transcript: 'x' });
    markContinuityError(state, 'transport timed out');
    assert.equal(state.continuity.findings.length, 1);
    assert.match(state.continuity.error, /timed out/);
});

test('normalizeState migrates a campaign without a continuity record', () => {
    const state = createCampaign({ heroName: 'Ashrith' });
    delete state.continuity;
    const loaded = normalizeState(state);
    assert.deepEqual(loaded.continuity.findings, []);
    assert.equal(loaded.continuity.reviewedSeq, 0);
});
