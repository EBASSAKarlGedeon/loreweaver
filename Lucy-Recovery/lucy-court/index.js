import {direction, normalizeMode, places, replay, roster, seconds} from './mechanics.js';

const context = () => globalThis.SillyTavern.getContext();
const key = 'lucy_court_althoria';
const active = c => !c.groupId && c.characters[c.characterId]?.data?.extensions?.lucy_court === 'althoria-1';
const seed = c => String(c.chat?.[0]?.send_date || c.chatId || '');
const input = () => document.getElementById('send_textarea');
const panelId = 'lucy-althoria-controls';
function clear(c) {
    if (c.extensionPrompts?.[key]) c.setExtensionPrompt(key, '', -1, 0, false);
}
function write(inputBox, value) {
    inputBox.value = value;
    inputBox.dispatchEvent(new Event('input', { bubbles: true }));
}
function onStart(type, options, dryRun) {
    const c = context();
    if (!dryRun) clear(c);
    if (dryRun || !active(c) || options?.automatic_trigger || (type && type !== 'normal')) return;
    const box = input();
    if (!box) return;
    // Leading slashes would otherwise be interpreted as host commands.
    const next = normalizeMode(box.value);
    if (next !== box.value) write(box, next);
}

globalThis.lucyCourtAlthoriaTurn = function (chat, _limit, _abort, type) {
    const c = context();
    clear(c);
    if (!active(c) || ['quiet','impersonate'].includes(type)) return;
    // This interceptor runs after the user's message, before World Info. Use the unabridged
    // local chat for replay, excluding the discarded reply on swipe.
    const history = type === 'swipe' ? c.chat.slice(0,-1) : c.chat;
    const state = replay(history,seed(c));
    if (type === 'continue') state.arrival = state.preview = null;
    const chatId = c.chatId;
    const lines = [direction(state)];
    const card = c.characters[c.characterId].data;
    // If the user imported just the PNG and skipped the World Info prompt, supply its entries locally.
    if (c.getWorldInfoNames && !c.getWorldInfoNames().includes(card.extensions.world)) {
        const entries = card.character_book?.entries || [];
        for (const e of entries) {
            const meta = e.extensions?.lucy_court;
            if (e.enabled && (e.constant || state.present.includes(meta?.visitor) || meta?.place === state.place)) {
                lines.push(e.content);
            }
        }
    }
    // IN_CHAT at depth zero with WI scan enabled. No chat messages or settings are written.
    c.setExtensionPrompt(key, lines.join('\n\n'), 1, 0, true, 0, () => {
        const current = context();
        return active(current) && current.chatId === chatId;
    });
};

function control(root,label,choices,verb) {
    const select = document.createElement('select');
    select.setAttribute('aria-label',label);
    select.append(new Option(label,''));
    for (const [id,title] of Object.entries(choices)) select.append(new Option(title,id));
    select.addEventListener('change', () => {
        const box = input();
        if (!active(context()) || !box || !select.value) return;
        let text = box.value;
        const command = verb + select.value;
        if (verb === 'PLAY ') {
            // Keep existing drafts intact. With a draft, provide an explicit location instead.
            text = !text.trim() || /^PLAY \w+$/i.test(text.trim()) ? command : 'LOCATION=' + select.value + ' ' + text;
        } else {
            const pattern = new RegExp('(^|\\s)' + verb + '[A-Z_]+\\b','i');
            if (verb === 'MODE=') text = normalizeMode(text);
            text = pattern.test(text) ? text.replace(pattern,'$1' + command) : (text.trimEnd() + ' ' + command).trimStart();
        }
        write(box,text);
        select.value = '';
        box.focus();
    });
    root.append(select);
}
function render() {
    const c = context();
    const existing = document.getElementById(panelId);
    const form = document.getElementById('send_form');
    if (!active(c) || !form) {
        existing?.remove();
        return;
    }
    const panel = existing || document.createElement('details');
    panel.id = panelId;
    const state = replay(c.chat,seed(c));
    const summary = document.createElement('summary');
    summary.textContent = ['Althoria',places[state.place],state.mode.toLowerCase(),
        ...state.present.map(id=>roster[id]),state.reserved ? 'Reserved · '+roster[state.reserved] : ''].filter(Boolean).join('  ·  ');
    const row = document.createElement('div');
    if (!state.turn && state.place === 'COURT') {
        const guests = Object.fromEntries(Object.entries(roster).map(([id,n])=>[id,n+(seconds.includes(id)?' (second)':'')]));
        control(row,'Choose your visitor',{...guests,NONE:'Private opening'},'ARRIVAL=');
    }
    control(row,'Visitor mode',{NORMAL:'Normal · up to two',SINGLE:'Single · one total',CHAOS:'Chaos · no cap'},'MODE=');
    const {AWAY, ...destinations} = places;
    control(row,'Play a scene',destinations,'PLAY ');
    control(row,'Set location',places,'LOCATION=');
    control(row,'Lucy',state.lucy ? {AWAY:'Lucy leaves'} : {HERE:'Lucy returns'},'LUCY=');
    if (state.present.length) control(row,'Departures',Object.fromEntries(state.present.map(id=>[id,roster[id]])),'LEAVE=');
    const note = document.createElement('small');
    note.textContent = 'Choices fill your draft. Send when ready. Use an empty draft to play a scene.';
    panel.replaceChildren(summary,row,note);
    if (!existing) form.before(panel);
}
const {eventSource: events, eventTypes: types} = context();
events.on(types.GENERATION_STARTED,onStart);
events.on(types.CHAT_CHANGED,() => { clear(context()); render(); });
for (const type of ['MESSAGE_SENT','MESSAGE_RECEIVED','MESSAGE_SWIPED','MESSAGE_EDITED','MESSAGE_DELETED','CHARACTER_FIRST_MESSAGE_SELECTED','GENERATION_ENDED','APP_READY']) {
    if (types[type]) events.on(types[type],render);
}
render();
