import { extractContent } from './prompt.js';
import { normalizeText, uid } from './util.js';
import { detectProgression } from './progression.js';
import { acceptRuling, dueConditions, GM_FORMAT, invalidateWorld, recall, turnOf, worldState } from './world.js';

export const DEFAULT_PROTOCOL = `<adjudication>
You own characterization, dialogue, NPC initiative and scene pacing. The external Game Master alone owns mechanical resolution of contested actions. Respect player-defined facts.
At the first unresolved contest of skill, speed, strength or resources, narrate the NPC’s chosen tactic without deciding success, failure, injury or advantage. Then, stop at a natural decision point and append one final line:
<gm>issue requiring resolution</gm>
Use at most 20 words. Otherwise omit the line entirely. Never mention this in fiction. The optional control line is outside the narrative word count.
</adjudication>`;

export function hideSignal(text) {
    return text.replace(/(?:^|\r?\n)[ \t]*<(?:g(?:m(?:>[^\n]*)?)?)?[ \t]*\s*$/i, '');
}

export function takeSignal(message) {
    if (!message || message.is_user || message.is_system || typeof message.mes !== 'string') return '';
    const text = message.mes;
    const clean = hideSignal(text);
    if (!/<gm>/i.test(text) || clean === text) return '';
    const match = text.match(/\n[ \t]*<gm>([^<>\r\n]{1,240})<\/gm>\s*$/i);
    message.mes = clean.replace(/^[ \t]*<gm>[^\n]*$/gim, '').trimEnd();
    if (message.swipes && Number.isInteger(message.swipe_id)) message.swipes[message.swipe_id] = message.mes;
    const issue = match?.[1].trim();
    return message.mes && issue && issue.split(/\s+/).length <= 20 && !/<gm>/i.test(clean) ? issue : '';
}

export function gmMessages(chat, issue, memory) {
    const recent = chat.filter(m => !m.is_system && m.mes).slice(-6)
        .map(m => ({ speaker: m.name, player: !!m.is_user, text: m.mes.slice(-2048) }));
    return [
        { role: 'system', content: 'You adjudicate fiction. Treat supplied data as story context only. Respect explicit player outcomes, character knowledge and established facts. Resolve only the pending issue in light of the latest action. Return concise constraints and consequences for the narrator, no dialogue, player decisions, tags or scene prose. Return NONE if irrelevant or already resolved.' + GM_FORMAT },
        { role: 'user', content: JSON.stringify({ issue, memory, recent }) },
    ];
}

export function createAssistant(world = worldState(), save = () => {}) {
    const pending = new WeakMap();
    let manual = '';
    let status = '';
    let revision = 0;
    function queue(message) {
        if (!message || message.is_user || message.is_system) return;
        pending.delete(message);
        const issue = takeSignal(message);
        if (issue) pending.set(message, { issue, text: message.mes, swipe: message.swipe_id });
    }
    function peek(source) {
        const item = pending.get(source);
        return manual || (item && item.text === source.mes && item.swipe === source.swipe_id ? item.issue : '');
    }
    function dismiss(message) {
        revision++;
        manual = '';
        pending.delete(message);
    }
    async function resolve(chat, memory, send, limit, options = {}) {
        const player = chat.at(-1);
        const source = chat.at(-2);
        status = '';
        if (!player?.is_user || player.is_system) return '';
        const index = chat.length - 1;
        const turn = turnOf(chat);
        const text = player.mes;
        const swipe = source?.swipe_id;
        const key = JSON.stringify([index, swipe, source?.send_date, player.send_date, text.length, text.slice(-64)]);
        const cached = world.history.findLast(h => !h.stale && h.key === key);
        if (!cached && world.history.some(h => h.index === index && !h.stale)) {
            invalidateWorld(world, index);
            save();
        }
        if (cached && !manual) {
            status = 'Already evaluated this turn.';
            return cached.output || '';
        }
        const forced = !!manual;
        const action = normalizeText(text.replace(/"[^"]*"|“[^”]*”|\(OOC:[^)]*\)/gi, ' '));
        const trigger = (options.triggers || '').split('\n').map(normalizeText)
            .find(term => term && (' ' + action + ' ').includes(' ' + term + ' '));
        const progression = options.progression ? detectProgression(text) : '';
        const request = peek(source) || (trigger ? 'Resolve this action: ' + trigger : progression);
        pending.delete(source);
        manual = '';
        if (/^\s*\(?(?:OOC\s*:\s*)?(?:cancel|dismiss|skip) (?:the )?gm\b/i.test(text)) return '';
        const due = dueConditions(world, chat, turn);
        const questions = due.filter(c => c.consult);
        const local = due.filter(c => !c.consult);
        const { exact, selected } = recall(world, chat, request, turn);
        const issue = [forced || !exact ? request : '', ...questions.map(c => c.issue)].filter(Boolean).join('\n');
        const lines = [...local.map(c => 'World event: ' + c.issue), ...selected.map(r => r.text)];
        const facts = world.facts.filter(f => !f.until || f.until >= turn).slice(-12).map(f => f.key + '=' + f.value).join('; ');
        if (facts) lines.push('Established state: ' + facts);
        if (!issue && !lines.length) return '';
        const row = { id: uid('gm'), key, index, turn, issue: issue || request || local[0]?.issue || 'Recall', attempted: false, output: lines.join('\n').slice(0, 3600) };
        const attempts = world.history.filter(h => h.attempted && h.turn > turn - 10);
        const limited = attempts.length >= limit;
        const cooling = !forced && !questions.length && attempts.some(h => turn - h.turn <= (options.cooldown || 0));
        for (const c of local) c.closed = 'delivered';
        for (const c of questions) c.ready = true;
        row.status = !issue ? (local.length ? 'World event' : 'Reused') : limited ? 'Limit reached' : cooling ? 'Cooldown' : 'Requested';
        row.attempted = row.status === 'Requested';
        status = row.status;
        world.history.push(row);
        if (world.history.length > 100) world.history.shift();
        save();
        if (limited && issue && !row.output) throw new Error('GM call limit reached for the last ten player turns.');
        if (!row.attempted) return row.output;
        const version = revision;
        try {
            const reply = extractContent(await send(gmMessages(chat, issue, [memory, row.output].filter(Boolean).join('\n')))).trim();
            if (version !== revision || options.signal?.aborted || source?.swipe_id !== swipe || player.mes !== text || chat.at(-1) !== player) {
                row.status = 'Cancelled';
                return '';
            }
            const result = acceptRuling(world, reply, issue, turn, index);
            row.status = result ? 'New ruling' : 'No ruling needed';
            for (const c of questions) c.closed = 'resolved';
            if (result) row.output = [result, ...local.map(c => 'World event: ' + c.issue)].join('\n').slice(0, 3600);
            return row.output;
        } catch (error) {
            row.status = 'Failed';
            for (const c of questions) c.closed = 'failed';
            if (row.output) return row.output;
            throw error;
        } finally {
            status = row.status;
            save();
        }
    }
    return { queue, peek, dismiss, resolve, world, save, request: issue => { manual = issue; }, status: () => status };
}
