// Continuity review is a diagnostic job, not an editor. It reads the recent
// transcript against canonical state and reports possible contradictions; it
// never changes a fact, a sheet, or the prose automatically.

import { extractContent, parseDirectorJson, recentTranscript } from './director.js';
import { stateDigest } from './snapshot.js';
import { asArray, safeInt, safeStr, truncate } from './util.js';

export const CONTINUITY_LIMIT = 12;
export const CONTINUITY_KINDS = ['contradiction', 'knowledge', 'timeline', 'thread', 'name', 'continuity'];
export const CONTINUITY_SEVERITIES = ['high', 'medium', 'low'];

export function defaultContinuity() {
    return { findings: [], reviewedSeq: 0, at: '', error: '' };
}

export function normalizeFinding(raw, index = 0) {
    if (!raw || typeof raw !== 'object') return null;
    const summary = safeStr(raw.summary || raw.text || raw.issue, 500);
    if (!summary) return null;
    return {
        id: safeStr(raw.id, 60) || 'finding_' + index,
        kind: CONTINUITY_KINDS.includes(raw.kind) ? raw.kind : 'continuity',
        severity: CONTINUITY_SEVERITIES.includes(raw.severity) ? raw.severity : 'medium',
        summary,
        evidence: safeStr(raw.evidence || raw.quote, 500),
        suggestion: safeStr(raw.suggestion || raw.fix, 500),
        verified: raw.verified === true,
    };
}

export function normalizeContinuity(raw) {
    if (!raw || typeof raw !== 'object') return defaultContinuity();
    const seen = new Set();
    const findings = [];
    for (const item of asArray(raw.findings)) {
        const finding = normalizeFinding(item, findings.length);
        if (!finding || seen.has(finding.id)) continue;
        seen.add(finding.id);
        findings.push(finding);
        if (findings.length >= CONTINUITY_LIMIT) break;
    }
    return {
        findings,
        reviewedSeq: Math.max(0, safeInt(raw.reviewedSeq, 0)),
        at: safeStr(raw.at, 40),
        error: safeStr(raw.error, 800),
    };
}

export function buildContinuityMessages(state, chat, messageIndex, { limit = 12 } = {}) {
    const transcript = recentTranscript(chat, messageIndex, limit);
    const scenes = (state?.chronicle?.scenes || []).slice(-3);
    const system = [
        'You are the Wayfarer continuity reviewer. You compare a roleplay transcript with its canonical campaign state.',
        'Report only real, actionable continuity problems: a contradiction, a fact used before it was learned, a timeline error, a dropped thread, or a name that drifts.',
        'Do not rewrite prose, invent events, change values, or mention the interface. Do not report style preferences.',
        'Every finding must quote the exact supporting line from the transcript in evidence. If there is no quote, omit the finding.',
        'Return one JSON object, no markdown: {"findings":[{"kind":"contradiction|knowledge|timeline|thread|name|continuity","severity":"high|medium|low","summary":"...","evidence":"...","suggestion":"..."}]}.',
        'An empty findings array is a valid answer. Keep at most ' + CONTINUITY_LIMIT + ' findings.',
    ].join(' ');
    const user = [
        'CAMPAIGN: ' + safeStr(state?.title || 'untitled', 160),
        'CANONICAL STATE:\n' + truncate(JSON.stringify(stateDigest(state)), 4000),
        scenes.length ? 'STORY SO FAR:\n' + scenes.map(scene => '- ' + scene.title + ': ' + truncate(scene.summary, 300)).join('\n') : '',
        'RECENT TRANSCRIPT:\n' + (transcript || '(no transcript)'),
        'Review it now.',
    ].filter(Boolean).join('\n\n');
    return [
        { role: 'system', content: system },
        { role: 'user', content: user },
    ];
}

export async function runContinuity({ transport, profileId, state, chat, messageIndex, maxTokens = 900 }) {
    if (typeof transport !== 'function') throw new Error('Continuity transport is missing.');
    if (!profileId) throw new Error('No continuity profile is available.');
    const response = await transport(profileId, buildContinuityMessages(state, chat, messageIndex), maxTokens);
    const parsed = parseDirectorJson(extractContent(response));
    const findings = asArray(parsed?.findings || parsed).map((item, index) => normalizeFinding(item, index)).filter(Boolean).slice(0, CONTINUITY_LIMIT);
    return { findings, raw: parsed };
}

export function applyContinuity(state, findings, { seq = 0, transcript = '' } = {}) {
    if (!state) return null;
    const haystack = String(transcript || '').toLowerCase();
    const normalized = [];
    for (const item of asArray(findings)) {
        const finding = normalizeFinding(item, normalized.length);
        if (!finding) continue;
        finding.verified = !!finding.evidence && haystack.includes(finding.evidence.toLowerCase());
        normalized.push(finding);
        if (normalized.length >= CONTINUITY_LIMIT) break;
    }
    state.continuity = {
        findings: normalized,
        reviewedSeq: Math.max(0, safeInt(seq, 0)),
        at: new Date().toISOString(),
        error: '',
    };
    return state.continuity;
}

export function markContinuityError(state, error = '') {
    if (!state) return;
    state.continuity = {
        ...(state.continuity || defaultContinuity()),
        error: safeStr(error, 800),
        at: new Date().toISOString(),
    };
}

export function continuitySummary(state) {
    const findings = state?.continuity?.findings || [];
    return {
        total: findings.length,
        high: findings.filter(finding => finding.severity === 'high').length,
        unverified: findings.filter(finding => !finding.verified).length,
        reviewedSeq: state?.continuity?.reviewedSeq || 0,
    };
}
