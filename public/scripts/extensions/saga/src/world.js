import { normalizeText, safeStr, tokenize, uid } from './util.js';

export const GM_FORMAT = ` Return NONE or JSON only: {"ruling":"brief constraints","scope":"event","turns":1,"keywords":["specific subject"],"facts":[],"conditions":[]}.
Use event for a single outcome (1 turn). Use encounter only for continuing constraints (2–10 player turns including this one). Never use zero. Only the player can make a ruling enduring.
Record only confirmed public changes as {"key":"name","value":"value"}. Do not record transient outcomes as permanent facts.
Optionally schedule up to three one-time conditions with {"kind":"after|phrase|fact|clock","value":"positive player turn count, exact phrase, key=value, Day 2 14:00 or YYYY-MM-DD HH:mm","issue":"future consequence or question","consult":false}. Use consult true only when a fresh ruling is essential. Never schedule recurring checks.`;

function boundedRuling(r) {
    // Legacy zero meant permanent even for a single parry. Only a user pin can opt in.
    if (r.pinned === true) return { ...r, until: 0 };
    const until = Number.isInteger(r.until) && r.until >= r.turn ? Math.min(r.until, r.turn + 9) : r.turn;
    return { ...r, until };
}

export function worldState(raw = {}) {
    const list = key => Array.isArray(raw?.[key]) ? raw[key].filter(x => x && typeof x.id === 'string') : [];
    return {
        rulings: list('rulings').filter(r => safeStr(r.text) && safeStr(r.issue) && Array.isArray(r.keywords)
            && Number.isInteger(r.turn) && r.turn > 0).map(boundedRuling),
        conditions: list('conditions').filter(c => safeStr(c.issue) && safeStr(c.value)),
        facts: list('facts').filter(f => safeStr(f.key) && safeStr(f.value)),
        history: list('history').slice(-100),
    };
}

export function turnOf(chat) {
    return chat.filter(m => m.is_user && !m.is_system).length;
}

export function storyClock(header) {
    const line = String(header || '').split('\n', 1)[0];
    const iso = line.match(/\b\d{4}-\d\d-\d\d[ T](?:[01]\d|2[0-3]):[0-5]\d\b/);
    if (iso) return iso[0].replace('T', ' ');
    const day = line.match(/\bDay\s*#?(\d+)\b/i);
    const time = line.match(/\b([01]?\d|2[0-3]):([0-5]\d)\s*(AM|PM)?\b/i);
    if (!day || !time) return '';
    const hour = time[3] ? Number(time[1]) % 12 + (/pm/i.test(time[3]) ? 12 : 0) : Number(time[1]);
    return 'Day ' + day[1].padStart(8, '0') + ' ' + String(hour).padStart(2, '0') + ':' + time[2];
}

export function addCondition(world, input, turn, index = -1) {
    const kind = input?.kind;
    const issue = safeStr(input?.issue).slice(0, 300);
    const value = String(input?.value ?? '').trim().slice(0, 150);
    if (!issue || !value || !['after','phrase','fact','clock'].includes(kind)) return false;
    if (kind === 'after' && (!/^\d+$/.test(value) || +value < 1 || +value > 10000)) return false;
    if (kind === 'clock' && !storyClock(value)) return false;
    if (kind === 'fact' && !parseComparison(value)) return false;
    if (kind === 'phrase' && !normalizeText(value)) return false;
    const due = kind === 'after' ? turn + Number(value) : null;
    if (world.conditions.some(c => !c.closed && c.kind === kind && c.value === value && c.issue === issue)) return false;
    world.conditions.push({ id: uid('watch'), kind, value, issue, consult: input.consult === true, due, turn, index });
    return true;
}

export function setFacts(world, facts, index = -1, until = 0) {
    if (!Array.isArray(facts)) return;
    for (const f of facts.slice(0, 12)) {
        const key = safeStr(f?.key).slice(0, 80);
        const value = safeStr(f?.value).slice(0, 200);
        if (!key || !value) continue;
        const old = world.facts.find(x => normalizeText(x.key) === normalizeText(key));
        if (old?.pinned && until) continue;
        if (old && index >= 0 && old.index > index) continue;
        if (old) Object.assign(old, { value, index, until });
        else world.facts.push({ id: uid('fact'), key, value, index, until });
    }
}

function parseComparison(value) {
    return value.match(/^([^<>=!]+?)\s*(>=|<=|!=|==|=|<|>)\s*([^<>=!]+)$/);
}

function matchesFact(facts, value) {
    const parts = parseComparison(value);
    if (!parts) return false;
    const [, key, op, target] = parts;
    const fact = facts.find(f => normalizeText(f.key) === normalizeText(key));
    if (!fact) return false;
    const same = fact.value.toLowerCase() === target.trim().toLowerCase();
    if (op === '=' || op === '==') return same;
    if (op === '!=') return !same;
    const a = Number(fact.value);
    const b = Number(target);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
    return { '>': a > b, '<': a < b, '>=': a >= b, '<=': a <= b }[op];
}

export function dueConditions(world, chat, turn) {
    const pair = chat.slice(-2).map(m => m.mes || '');
    let time = '';
    if (world.conditions.some(c => !c.closed && c.kind === 'clock')) {
        for (let i = chat.length - 1; i >= 0 && !time; i--) {
            if (!chat[i].is_user && !chat[i].is_system) time = storyClock(chat[i].mes);
        }
    }
    return world.conditions.filter(c => {
        if (c.pending || c.closed || turn <= c.turn) return false;
        if (c.ready || c.kind === 'after' && turn >= c.due) return true;
        if (c.kind === 'clock') {
            const target = storyClock(c.value);
            return !!target && time.startsWith('Day ') === target.startsWith('Day ') && time >= target;
        }
        if (c.kind === 'phrase') return pair.some(text => (' ' + normalizeText(text) + ' ').includes(' ' + normalizeText(c.value) + ' '));
        return c.kind === 'fact' && matchesFact(world.facts.filter(f => !f.until || f.until >= turn), c.value);
    });
}

export function recall(world, chat, issue, turn) {
    const query = normalizeText(chat.slice(-3).map(m => m.mes).join(' ') + ' ' + issue);
    const words = new Set(tokenize(query));
    const active = world.rulings.filter(r => !r.closed && turn >= r.turn && (!r.until || turn <= r.until)).reverse();
    const exact = issue && active.find(r => normalizeText(r.issue) === normalizeText(issue));
    const relevant = active.filter(r => r !== exact && (r.turn === turn || (r.until && !r.keywords.length) || r.keywords.some(k => safeStr(k) && (' ' + query + ' ').includes(' ' + normalizeText(k) + ' ')) ||
        new Set(tokenize(r.issue).filter(w => words.has(w))).size >= 2));
    return { exact, selected: (exact ? [exact, ...relevant] : relevant).slice(0, 4) };
}

export function acceptRuling(world, reply, issue, turn, index) {
    if (/^NONE\.?$/i.test(reply)) return '';
    const raw = reply.replace(/^```(?:json)?\s*|\s*```$/gi, '');
    let data;
    try {
        data = raw.startsWith('{') ? JSON.parse(raw) : { ruling: raw };
    } catch (error) {
        // Gemma sometimes emits a final empty conditions array without the closing key quote or colon.
        const repaired = raw.replace(/,\s*"conditions"?\s*\[\s*\]\s*}\s*$/, ',"conditions":[]}');
        if (repaired === raw) throw error;
        data = JSON.parse(repaired);
    }
    const text = safeStr(data.ruling).slice(0, 1800);
    if (!text) throw new Error('Empty Game Master ruling.');
    const turns = data.scope !== 'event' && Number.isInteger(data.turns) && data.turns > 1 ? Math.min(data.turns, 10) : 1;
    const keywords = Array.isArray(data.keywords) ? data.keywords.filter(k => typeof k === 'string').slice(0, 8) : [];
    for (const old of world.rulings) if (normalizeText(old.issue) === normalizeText(issue)) old.closed = 'superseded';
    const until = turn + turns - 1;
    world.rulings.push({ id: uid('ruling'), text, issue, index, turn, keywords, until });
    setFacts(world, data.facts, index, until);
    if (Array.isArray(data.conditions)) for (const c of data.conditions.slice(0, 3)) {
        if (addCondition(world, c, turn, index) && c.consult) world.conditions.at(-1).pending = true;
    }
    return text;
}

export function invalidateWorld(world, index) {
    for (const item of [...world.rulings, ...world.conditions]) {
        if (item.index >= index) item.closed = 'stale';
    }
    world.facts = world.facts.filter(f => f.index < index);
    for (const h of world.history) if (h.index >= index) h.stale = true;
}
