// Loreweaver sync: decides when the browser must re-fetch and re-apply
// settings because sync replaced settings.json on disk.
//
// Only sync's own writes count. The file's hash is not a signal: the browser
// rewrites settings.json on every save, so a hash comparison fired on the
// page's own saves and re-ran the whole boot loader (red API pill, preset
// re-selection, regex-preset toast) without any reason (PITFALLS #58). The
// server therefore reports a marker describing the bytes sync last applied
// (src/sync/settings-applied.js), and this module turns it into a decision.

/**
 * @typedef {{hash: string, at: number}|null} AppliedSettings Marker reported by /api/sync-status
 */

/**
 * Decide whether the page should re-apply settings now, later, or not at all.
 * @param {{applied: AppliedSettings, appliedHash: string|null, pageLoadedAt: number, reloading: boolean, generating: boolean}} input
 * @returns {'apply'|'later'|'no'} 'later' = a generation is running; ask again on the next poll
 */
export function decideSettingsReapply({ applied, appliedHash, pageLoadedAt, reloading, generating }) {
    if (!applied || typeof applied.hash !== 'string') {
        // Sync is off here, or it never wrote settings on this device.
        return 'no';
    }
    if (reloading) {
        // A reload is already in flight; it owns the baseline.
        return 'no';
    }
    const changed = applied.hash !== appliedHash;
    if (generating) {
        // Never re-apply in the middle of a generation. Deliberately keep the
        // old baseline so the retry still sees the change.
        return changed ? 'later' : 'no';
    }
    if (appliedHash === null) {
        // First status response of this page load: the settings the page
        // loaded are current unless sync wrote them after the page started.
        return Number(applied.at) > pageLoadedAt ? 'apply' : 'no';
    }
    return changed ? 'apply' : 'no';
}
