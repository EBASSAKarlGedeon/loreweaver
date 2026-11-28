import { normalizeState } from './schema.js';

// A turn snapshot is the exact Wayfarer state after that assistant message.
// It travels on the message itself, so editing, swiping, deleting, and export
// keep the ledger attached to the prose it describes.
export function snapshotState(state) {
    if (!state || typeof state !== 'object') return null;
    return JSON.parse(JSON.stringify(state));
}

export function snapshotPayload(state, index) {
    return {
        index: Number.isFinite(Number(index)) ? Number(index) : -1,
        seq: Math.max(0, Math.round(Number(state?.seq) || 0)),
        at: new Date().toISOString(),
        state: snapshotState(state),
    };
}

function messageExtra(message) {
    if (!message) return null;
    if (message.extra && typeof message.extra === 'object') return message.extra;
    if (typeof message.extra === 'string') {
        try {
            const parsed = JSON.parse(message.extra);
            message.extra = parsed && typeof parsed === 'object' ? parsed : {};
            return message.extra;
        } catch {
            message.extra = {};
            return message.extra;
        }
    }
    return null;
}

export function snapshotFromMessage(message) {
    const extra = messageExtra(message);
    const snapshot = extra?.wayfarer?.snapshot;
    return snapshot && typeof snapshot === 'object' && snapshot.state ? snapshot : null;
}

export function attachSnapshot(message, state, index) {
    if (!message || !state) return null;
    let extra = message.extra;
    if (typeof extra === 'string') {
        try {
            const parsed = JSON.parse(extra);
            extra = parsed && typeof parsed === 'object' ? parsed : {};
        } catch {
            extra = {};
        }
        message.extra = extra;
    }
    if (!extra || typeof extra !== 'object') extra = message.extra = {};
    if (!extra.wayfarer || typeof extra.wayfarer !== 'object') extra.wayfarer = {};
    extra.wayfarer.snapshot = snapshotPayload(state, index);
    return extra.wayfarer.snapshot;
}

export function snapshotEntries(chat) {
    const entries = [];
    for (const [index, message] of (Array.isArray(chat) ? chat : []).entries()) {
        const snapshot = snapshotFromMessage(message);
        if (!snapshot) continue;
        const entry = messageExtra(message)?.wayfarer || {};
        entries.push({
            index,
            seq: Math.max(0, Math.round(Number(snapshot.seq) || 0)),
            at: snapshot.at || '',
            summary: entry.summary || '',
            chips: Array.isArray(entry.chips) ? entry.chips : [],
            state: snapshot.state,
            snapshot,
            message,
        });
    }
    return entries.sort((a, b) => a.index - b.index);
}

export function findSnapshotBefore(chat, index) {
    const wanted = Number(index);
    if (!Number.isFinite(wanted)) return null;
    const entries = snapshotEntries(chat).filter(entry => entry.index < wanted);
    return entries.length ? entries[entries.length - 1] : null;
}

export function findSnapshotAtOrBefore(chat, index) {
    const wanted = Number(index);
    if (!Number.isFinite(wanted)) return null;
    const entries = snapshotEntries(chat).filter(entry => entry.index <= wanted);
    return entries.length ? entries[entries.length - 1] : null;
}

export function restoreSnapshot(snapshot) {
    if (!snapshot?.state) return null;
    const next = normalizeState(snapshot.state);
    next.lastMessageIndex = Number.isFinite(Number(snapshot.index)) ? Number(snapshot.index) : -1;
    next.timelineDirty = false;
    next.seq = Math.max(next.seq || 0, Math.round(Number(snapshot.seq) || 0));
    return next;
}

export function trimSnapshotsAfter(chat, index) {
    const wanted = Number(index);
    if (!Number.isFinite(wanted)) return 0;
    let removed = 0;
    for (const [position, message] of (Array.isArray(chat) ? chat : []).entries()) {
        if (position <= wanted) continue;
        const extra = messageExtra(message);
        if (!extra?.wayfarer) continue;
        delete extra.wayfarer;
        removed++;
    }
    return removed;
}

export function latestSnapshotIndex(chat) {
    const entries = snapshotEntries(chat);
    return entries.length ? entries[entries.length - 1].index : -1;
}
