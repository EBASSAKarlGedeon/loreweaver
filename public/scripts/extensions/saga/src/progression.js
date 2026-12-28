// English narrative cues only. A duration by itself can be a plan, age or deadline.
const duration = /\b(?:[1-9]\d*|a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|several|many|few|couple of|half a)?[ -]*(days?|weeks?|fortnights?|months?|seasons?|years?|decades?)\b/i;
const effort = /\b(?:train(?:ed|ing)?|practi[cs](?:e|ed|ing)|stud(?:y|ied|ying)|learn(?:ed|ing)?|teach(?:ing)?|taught|rehears(?:e|ed|ing)|research(?:ed|ing)?|develop(?:ed|ing)?|build(?:ing)?|built|work(?:ed|ing)? on|rehabilitation|recover(?:y|ing)?|prepar(?:e|ed|ing)|improv(?:e|ed|ing)|master(?:y|ing)?|progress(?:ed|ing)?|hone|honing)\b/i;
const result = /\b(?:how (?:far|much|well)|what (?:progress|results?|level|rank)|whether|see if|find out if|test (?:my|her|his|their|our)|attempt to (?:master|advance|qualify|unlock)|try to (?:master|advance|qualify|unlock))\b/i;
const milestone = /\b(?:progress(?:ed)?|improved|master(?:ed|y)?|advance(?:d|ment)?|qualify|qualified|unlock(?:ed)?|rank|level|proficiency|skills?|promotion|promoted|certification|graduate|graduated|breakthrough|learned|recovered)\b/i;

export function detectProgression(message) {
    const action = String(message || '').replace(/"[^"]*"|“[^”]*”|`[^`]*`|\(OOC:[^)]*\)/gi, ' ').trim();
    if (!action || /^(?:OOC:|\/)/i.test(action) || /\(OOC:[^)]*\b(?:success|succeed|fails?|outcome|no gm)\b/i.test(message)) return '';
    const clauses = action.split(/[.!?;\n]+/).filter(s =>
        !/\b(?:if I|would|could have|might|plan(?:ning)? to|intend to|hope to|will spend|going to spend|ago|remember|used to|imagine|wish|decide to|won't|don't|didn't|wonder|ask(?:ed)?)\b/i.test(s));
    const narrative = clauses.join('. ').trim();
    if (!narrative || /\b(?:successfully|already mastered|(?:i|we|she|he|they) (?:have |has )?(?:mastered|achieved|reached|failed|succeeded)|guaranteed success)\b/i.test(narrative)) return '';
    let jump = false;
    let extended = false;
    for (const part of clauses) {
        const span = duration.exec(part);
        if (!span) continue;
        const before = part.slice(0, span.index);
        const after = part.slice(span.index + span[0].length);
        const elapsed = /^\s+(?:later|pass(?:ed|es)?|go(?:es)? by|went by|elapse[ds]?)\b/i.test(after)
            || /\b(?:skip(?:ping)?(?: ahead)?|fast[- ]?forward(?:ing)?|time[- ]?skip|over the next|after|spend|spent|during the next|for the next|over)\s*$/i.test(before)
            || (effort.test(part) && /\bfor\s*$/i.test(before));
        if (!elapsed || /^(?:a |one |1 )?day$/i.test(span[0].trim())) continue;
        extended = true;
        if (!/^days?$/i.test(span[1]) || parseInt(span[0], 10) >= 7 || /^(?:seven|eight|nine|ten|eleven|twelve|many)\b/i.test(span[0])) jump = true;
    }
    const progression = (extended && effort.test(narrative)) || (result.test(narrative) && milestone.test(narrative));
    if (!jump && !progression) return '';
    const reason = progression ? 'Assess unresolved progression' : 'Assess consequences of elapsed time';
    return reason + ' for this action: ' + narrative.slice(0, 240);
}
