import { addCondition, setFacts, turnOf } from '../world.js';

export function renderWorld(panel, world, chat) {
    const list = panel.querySelector('#saga-world-list');
    if (!list) return;
    const turn = turnOf(chat);
    list.replaceChildren();
    function section(title, items, describe, readOnly = false) {
        const heading = document.createElement('h4');
        heading.textContent = title + ' (' + items.length + ')';
        list.append(heading);
        for (const item of items) {
            const row = document.createElement('p');
            row.textContent = describe(item);
            const actions = item.pending ? ['Activate', 'Retire'] : item.until ? ['Keep', 'Retire'] : ['Retire'];
            for (const action of readOnly ? [] : actions) {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'menu_button';
                button.dataset.worldId = item.id;
                button.textContent = action;
                row.append(button);
            }
            list.append(row);
        }
    }
    section('Active rulings', world.rulings.filter(r => !r.closed && (!r.until || turn <= r.until)), r =>
        r.issue + ' · ' + (r.until ? 'through turn ' + r.until : 'enduring') + ' — ' + r.text);
    section('Conditions', world.conditions.filter(c => !c.closed || c.closed === 'failed'), c =>
        (c.pending ? 'Proposed · ' : c.closed ? 'Failed · ' : '') + (c.consult ? 'GM' : 'Local') + ' · ' +
        (c.due ? 'turn ' + c.due : c.kind + ' ' + c.value) + ' — ' + c.issue);
    section('Facts', world.facts.filter(f => !f.until || turn <= f.until), f =>
        f.key + ' = ' + f.value + (f.until ? ' · through turn ' + f.until : ''));
    section('Recent decisions', world.history.slice(-10).reverse(), h =>
        'Turn ' + h.turn + ' · ' + h.status + (h.stale ? ' (stale)' : '') + ' · ' + h.issue, true);
}

export function changeWorld(panel, button, gm, chat) {
    const world = gm.world;
    const id = button.dataset.worldId;
    const turn = turnOf(chat);
    if (id) {
        const item = [...world.rulings, ...world.conditions, ...world.facts].find(x => x.id === id);
        if (!item) return;
        if (button.textContent === 'Keep') {
            item.until = 0;
            item.pinned = true;
        } else if (button.textContent === 'Activate') {
            item.pending = false;
            item.turn = turn;
            if (item.kind === 'after') item.due = turn + Number(item.value);
        } else {
            item.closed = 'retired';
            item.pending = false;
            world.facts = world.facts.filter(x => x !== item);
            for (const row of world.history) if (row.turn === turn) row.output = '';
        }
    } else {
        const kind = panel.querySelector('#saga-world-kind').value;
        const input = panel.querySelector('#saga-world-value');
        const content = panel.querySelector('#saga-world-issue');
        const consult = panel.querySelector('#saga-world-consult');
        const value = input.value.trim();
        const issue = content.value.trim();
        if (kind === 'manual' && issue) gm.request(issue);
        else if (kind === 'set' && /^[^=]+=.+$/.test(value)) {
            const split = value.indexOf('=');
            setFacts(world, [{ key: value.slice(0, split), value: value.slice(split + 1) }], chat.length - 1);
        } else if (!addCondition(world, { kind, value, issue, consult: consult.checked }, turn)) {
            return 'Check the condition and question, or remove a duplicate.';
        }
        input.value = content.value = '';
        consult.checked = false;
    }
    gm.save();
    return '';
}
