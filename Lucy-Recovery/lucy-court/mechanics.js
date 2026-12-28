// A local reconstruction from the creator's visitor table and scene previews.
// No account, network or persisted state. Replaying the chat also handles edits and swipes.
export const roster = {
    MAID: 'Palace Maid', LIBRARIAN: 'Court Librarian', ROYAL_DOCTOR: 'Royal Doctor',
    FORTUNE_TELLER: 'Fortune Teller', SAINTESS: 'Oracle Saintess',
    FOREIGN_PRINCESS: 'Foreign Princess', WITCH: 'Witch', VAMPIRE_DUCHESS: 'Vampire Duchess',
    MERCHANT: 'Royal Jeweler', QUEEN: 'Queen Marielle', SUCCUBUS: 'Succubus', CULTIST: 'Cultist',
};
export const places = {
    COURT: 'Throne Room', GARDENS: 'Royal Gardens', SQUARE: 'Town Square',
    LIBRARY: 'Royal Library', AWAY: 'Elsewhere',
};
export const encounters = {COURT:'MAID', GARDENS:'ROYAL_DOCTOR', SQUARE:'MERCHANT', LIBRARY:'LIBRARIAN'};
export const seconds = ['SUCCUBUS', 'CULTIST'];
const all = Object.keys(roster);
const opening = all.filter(id => !seconds.includes(id));
const slug = s => s.trim().toUpperCase().replace(/\s+/g,'_');
const idFor = s => all.find(id => id === slug(s) || slug(roster[id]) === slug(s));
const placeFor = s => Object.keys(places).find(id => id === slug(s) || slug(places[id]) === slug(s));
const unique = a => [...new Set(a)];

export function normalizeMode(text) {
    return text.replace(/^\s*\/(chaos|normal|single)(?=\s|$)/i, (_,mode) => 'MODE=' + mode.toUpperCase());
}

// Stable per chat and turn. A new chat gets a new draw, a regeneration keeps the old one.
function roll(seed) {
    let n = 2166136261;
    for (const c of seed) n = Math.imul(n ^ c.charCodeAt(0), 16777619);
    n = Math.imul(n ^ (n >>> 16), 0x7feb352d);
    n = Math.imul(n ^ (n >>> 15), 0x846ca68b);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function travel(s,place) {
    if (place === s.place) return;
    s.place = place;
    s.present = [];
}
function observe(s, text) {
    // Accept original scene footers and optional hidden scene updates. Never quote free text in the prompt.
    const marker = [...text.matchAll(/(?:~~~SCENE\|V=3|<!--\s*ALTHORIA)\|L=([^|\r\n]{1,80})\|C=([^|\r\n]{0,500})\|/gi)].at(-1);
    if (!marker) return;
    const names = marker[2].split(',').map(x => x.trim());
    travel(s,placeFor(marker[1]) || 'AWAY');
    s.lucy = names.some(x => /^(?:lucy|(?:princess )?lucienne(?: althoria)?)$/i.test(x));
    s.present = unique(names.map(idFor).filter(Boolean));
    if (s.place === 'COURT') s.seen = unique([...s.seen, ...s.present]);
}

function playTurn(s,text,seed) {
    s.arrival = null;
    s.preview = null;
    s.menu = false;
    s.notice = '';
    const mode = [...text.matchAll(/(?:^|\s)(?:\/|MODE=)(chaos|normal|single)\b/gi)].at(-1);
    if (mode) s.mode = mode[1].toUpperCase();
    const move = [...text.matchAll(/(?:^|\s)LOCATION=([A-Z_]+)/gi)].at(-1);
    const go = text.match(/^\s*PLAY(?:\s+([A-Z_ ]+))?\s*$/i);
    const to = placeFor(move?.[1] || go?.[1] || '');
    if (to) travel(s,to);
    if (/^\s*MENU\s*$/i.test(text)) {
        s.menu = true;
        return;
    }
    const attendance = text.match(/(?:^|\s)LUCY=(HERE|AWAY)\b/i);
    if (attendance) s.lucy = attendance[1].toUpperCase()==='HERE';
    for (const [,what] of text.matchAll(/(?:^|\s)LEAVE=([A-Z_]+)\b/gi)) {
        s.present = s.present.filter(id => !/^ALL$/i.test(what) && id !== idFor(what));
    }
    const first = s.turn === 0;
    ++s.turn;
    const choice = text.match(/(?:^|\s)ARRIVAL=([A-Z_]+)\b/i)?.[1].toUpperCase();
    const chosen = first ? idFor(choice || '') : undefined;
    if (choice && !first) s.notice = 'Opening visitor choices apply only on the first turn.';
    if (first && choice && !chosen && choice !== 'NONE') s.notice = 'Unknown visitor. No forced introduction.';
    if (chosen && seconds.includes(chosen)) s.reserved = chosen;
    if (go && s.place !== 'COURT') {
        s.preview = encounters[s.place] || null;
        if (s.preview) s.present = unique([...s.present, s.preview]);
        return;
    }
    if (s.place !== 'COURT' || !s.lucy || (choice === 'NONE' && first)) return;
    if ((s.mode === 'SINGLE' && s.seen.length) || (s.mode === 'NORMAL' && s.present.length >= 2)) return;

    const ready = !first && s.reserved && s.present.length && !s.seen.includes(s.reserved);
    let id = ready ? s.reserved : chosen && !seconds.includes(chosen) ? chosen : null;
    if (!id && go && !s.seen.includes('MAID')) id = 'MAID';
    if (!id && (first || roll(seed + ':' + s.turn + ':gate') < 1/3)) {
        const pool = (s.present.length ? all : opening).filter(key => !s.seen.includes(key) && key !== s.reserved);
        id = pool[Math.floor(roll(seed + ':' + s.turn + ':draw') * pool.length)];
    }
    if (!id || s.seen.includes(id)) return;
    if (id === s.reserved) s.reserved = null;
    s.arrival = id;
    s.present.push(id);
    s.seen.push(id);
}
export function replay(chat, seed = '') {
    const s = { place:'COURT', lucy:true, mode:'NORMAL', turn:0, present:[], seen:[],
        reserved:null, arrival:null, preview:null, menu:false, notice:'' };
    for (const m of chat) {
        if (!m || m.is_system || typeof m.mes !== 'string') continue;
        if (m.is_user) playTurn(s,m.mes,seed);
        else {
            if (!s.turn) {
                if (m.mes.includes('**Royal Gardens**')) s.place = 'GARDENS';
                if (m.mes.includes('**Town Square**')) s.place = 'SQUARE';
                if (m.mes.includes('**Royal Library**')) s.place = 'LIBRARY';
            }
            observe(s,m.mes);
            s.arrival = s.preview = null;
            s.menu = false;
        }
    }
    return s;
}
export function direction(s) {
    if (s.menu) return 'Althoria menu. Pause the story. Offer PLAY COURT, PLAY GARDENS, PLAY SQUARE or PLAY LIBRARY with a one-line description each. No state changes.';
    const lines = [
        '[Local court direction for this turn only. Ignore inactive profiles and do not quote commands.]',
        'Mode ' + s.mode + '. Starting location: ' + places[s.place] + '. Lucy ' + (s.lucy?'present.':'absent.'),
        'Other tracked characters here: ' + (s.present.map(id=>roster[id]).join(', ') || 'none') + '.',
    ];
    if (s.arrival) {
        lines.push('Introduce ' + roster[s.arrival] + ' now, before any departure. Use the first visit cue. No other scripted court arrival.');
        if (s.turn === 1) lines.push('Interrupt Lucy before she finishes an unspoken confession. Preserve anything already said.');
    } else if (s.preview) {
        lines.push('Play the local encounter with ' + roster[s.preview] + ' here. Keep past events intact. No court arrival.');
    } else lines.push('No new scripted visitor. Continue the actual scene, respecting exits and player choices.');
    if (s.notice) lines.push(s.notice);
    lines.push('If anyone enters or leaves, or the location changes, finish with one HTML comment in this form: <!--ALTHORIA|L=' + s.place +
        '|C=' + ([...(s.lucy?['LUCY']:[]),...s.present].join(',')||'-') +
        '|--> . Update L to COURT, GARDENS, LIBRARY, SQUARE or AWAY and C to just the final cast, using names or IDs. No other footer.');
    return lines.join('\n');
}
