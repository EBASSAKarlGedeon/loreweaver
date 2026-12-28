import { archive, fields, imageUrl, mapImages } from '../../card-images.js';
import { isExternalMediaAllowed } from '../../chats.js';
import { download } from '../../utils.js';

const context = () => SillyTavern.getContext();
const current = () => context().characters[context().characterId]?.avatar;
const local = file => '/api/images/archive/file/' + file;
const labels = { ...fields, css: 'CSS backgrounds' };
const settings = {
    enabled: 'Enable Image Archive', imported: 'Archive on import or creation',
    opened: 'Archive on open', edited: 'Archive on update', prefer: 'Prefer local images',
    gallery: 'Include archived images in galleries', fallback: 'Use original URL if missing',
};
let options;
let rows = [];
let panel;
let selected;
let busy = 0;
const timers = new Map();

function summary(list) {
    const files = new Map(list.filter(r => r.file).map(r => [r.file, r.size]));
    const size = [...files.values()].reduce((a, b) => a + b, 0);
    return files.size + ' archived · ' + (size / 1048576).toFixed(2) + ' MiB · ' + list.filter(r => r.error).length + ' failed';
}

function report(error) {
    toastr.error(error.message, 'Image Archive');
}

async function request(action, avatar, extra = {}) {
    busy++;
    updateStatus();
    try {
        const response = await fetch('/api/images/archive', {
            method: 'POST', headers: context().getRequestHeaders(),
            body: JSON.stringify({ action, avatar, ...extra }),
        });
        if (!response.ok) {
            if (response.status === 404) throw Error('Restart the Loreweaver server to load Image Archive.');
            throw Error((await response.text()).slice(0, 160));
        }
        if (action === 'zip' || action === 'embed') {
            download(await response.blob(), avatar.slice(0, -4) + (action === 'zip' ? '-portable.zip' : '-embedded.png'), response.headers.get('Content-Type'));
            return;
        }
        const previous = rows;
        rows = await response.json();
        if (avatar && avatar === current() && options.enabled && options.prefer) {
            const lookup = localImages(avatar);
            const oldFiles = new Map(previous.filter(r => r.avatar === avatar && r.file).map(r => [local(r.file), r.url]));
            for (const img of document.querySelectorAll('#creator_notes_spoiler img, .mes[mesid="0"] .mes_text img')) {
                const source = img.getAttribute('src');
                const original = oldFiles.get(source);
                const row = lookup.get(original ?? imageUrl(img.src));
                if (row?.file) {
                    if (source !== local(row.file)) img.src = local(row.file);
                } else if (original) {
                    if (options.fallback && isExternalMediaAllowed(avatar)) img.src = original;
                    else img.removeAttribute('src');
                }
            }
            if (action === 'scan' && options.gallery && document.querySelector('#dragGallery')) {
                const nextFiles = new Set([...lookup.values()].filter(r => r.file).map(r => local(r.file)));
                if ([...nextFiles].some(file => !oldFiles.has(file))) {
                    document.dispatchEvent(new CustomEvent('loreweaver:archive-added'));
                }
            }
        }
    } finally {
        busy--;
        updateStatus();
        if (panel?.open) draw();
    }
}

function updateStatus() {
    $('#image-archive-status').text((busy ? 'Working… ' : '') + summary(rows));
    $('#image-archive-panel .archive-status').text(busy ? 'Working…' : '');
}

function localImages(avatar) {
    return new Map(rows.filter(r => r.avatar === avatar && !r.previous).map(r => [r.url, r]));
}

function render(html, avatar) {
    if (!avatar || !options.enabled || !options.prefer || typeof html !== 'string') return html;
    const byUrl = localImages(avatar);
    return mapImages(html, url => {
        const row = byUrl.get(url);
        if (row?.file) return local(row.file);
        if (row && !options.fallback) return 'about:blank';
    });
}

function scan(avatar, extra = {}) {
    if (!options.enabled || !avatar) return;
    return request('scan', avatar, {
        disabled: Object.keys(labels).filter(key => !options[key]),
        allowed: isExternalMediaAllowed(avatar), ...extra,
    });
}

function schedule(avatar, trigger) {
    if (!avatar || !options.enabled || !options[trigger]) return;
    clearTimeout(timers.get(avatar));
    timers.set(avatar, setTimeout(() => {
        timers.delete(avatar);
        if (options[trigger]) scan(avatar)?.catch(report);
    }, 500));
}

function button(parent, text, fn) {
    return $('<button type="button" class="menu_button">').text(text).appendTo(parent).on('click', async function () {
        this.disabled = true;
        try { await fn(); } catch (error) { report(error); } finally { this.disabled = false; }
    });
}

function controls(parent) {
    return $('<div class="flex-container alignItemsCenter">').appendTo(parent);
}

function installSettings() {
    const root = $('<div id="image-archive-settings" class="extension_container"><div class="inline-drawer"><div class="inline-drawer-toggle inline-drawer-header"><b>Image Archive</b><div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div></div><div class="inline-drawer-content"></div></div></div>').appendTo('#extensions_settings2').find('.inline-drawer-content');
    function checkboxes(group, parent) {
        for (const [key, label] of Object.entries(group)) {
            options[key] ??= true;
            const line = $('<label class="checkbox_label">').appendTo(parent);
            $('<input type="checkbox">').prop('checked', options[key]).on('change', function () {
                options[key] = this.checked;
                context().saveSettingsDebounced();
                if (key === 'enabled' && this.checked) afterSettingsSave();
            }).appendTo(line);
            line.append(document.createTextNode(label));
        }
    }
    checkboxes(settings, root);
    const sources = $('<details><summary>Image sources</summary></details>').appendTo(root);
    checkboxes(labels, sources);
    root.append('<p>Only card images are scanned. Downloads follow external media permissions. Identical files share storage.</p><small id="image-archive-status"></small>');
    const tools = controls(root);
    button(tools, 'Manage archive', () => openPanel(current()));
    button(tools, 'Scan all characters', async () => {
        if (!options.enabled) return toastr.warning('Enable Image Archive first.');
        const avatars = context().characters.map(c => c.avatar);
        if (!confirm('Scan ' + avatars.length + ' cards and contact permitted image hosts?')) return;
        let failed = 0;
        for (const avatar of avatars) {
            if (!options.enabled) break;
            try { await scan(avatar, { manual: true }); } catch { failed++; }
        }
        toastr.info(summary(rows) + (failed ? ' · ' + failed + ' cards skipped' : ''), 'Image Archive');
    });
}

function openPanel(avatar) {
    selected = avatar || rows[0]?.avatar || context().characters[0]?.avatar;
    if (!panel) {
        panel = document.createElement('dialog');
        panel.id = 'image-archive-panel';
        document.body.append(panel);
    }
    draw();
    panel.showModal();
    request('list').catch(report);
}

function draw() {
    const root = $(panel).empty();
    const header = controls(root);
    header.append('<h3 class="flex1">Image Archive</h3><small class="archive-status"></small>');
    button(header, 'Close', () => panel.close());
    const select = $('<select aria-label="Character">').appendTo(root).on('change', function () {
        selected = this.value;
        draw();
    });
    const avatars = new Set(context().characters.map(c => c.avatar));
    for (const avatar of new Set([...avatars, ...rows.map(r => r.avatar)])) {
        select.append(new Option(avatar + (avatars.has(avatar) ? '' : ' (retained)'), avatar, false, avatar === selected));
    }
    const avatar = selected;
    if (!avatar) return;
    const list = rows.filter(r => r.avatar === avatar);
    const active = list.filter(r => r.fields.length);
    $('<p>').text(active.length + ' discovered · ' + summary(list)).appendTo(root);
    $('<small>').text(Object.entries(labels).flatMap(([key, label]) => {
        const used = active.filter(r => r.fields.includes(key));
        return used.length ? [label + ' ' + used.filter(r => r.file).length + '/' + used.length] : [];
    }).join(' · ')).appendTo(root);
    if (avatars.has(avatar)) {
        if (!options.enabled || !isExternalMediaAllowed(avatar)) {
            root.append('<p>Downloads paused. Enable Image Archive and allow external media for this character.</p>');
        }
        const actions = controls(root);
        button(actions, 'Archive missing', () => scan(avatar, { manual: true }));
        button(actions, 'Retry failed', () => scan(avatar, { retry: true, manual: true }));
        if (current() === avatar && $('#show_gallery_wand_button').length) {
            button(actions, 'Open gallery', () => { panel.close(); $('#show_gallery_wand_button').trigger('click'); });
        }
        button(actions, 'Portable ZIP', () => request('zip', avatar)).attr('title', 'Original PNG, available images and URL map');
        button(actions, 'Embedded PNG', () => request('embed', avatar)).attr('title', 'Offline copy using data URLs. Requires a compatible reader.');
    }
    if (list.length) button(controls(root), 'Clear local archive', () => {
        if (confirm('Remove archived copies for this character? Automatic scans can download them again.')) return request('clear', avatar);
    });
    for (const row of list) {
        const line = $('<div class="archive-row">').appendTo(root);
        if (row.file) $('<img loading="lazy" alt="">').attr('src', local(row.file)).appendTo(line);
        else line.append('<span>Missing</span>');
        const info = $('<div>').appendTo(line);
        $('<a target="_blank" rel="noopener noreferrer">').attr('href', row.url).text(row.url).appendTo(info);
        $('<small>').text(row.previous ? 'Previous version' : row.fields.map(k => labels[k]).join(', ') || 'No longer referenced or excluded').appendTo(info);
        if (row.error) $('<small>').text(row.error).appendTo(info);
        const actions = controls(info);
        button(actions, 'Copy URL', () => navigator.clipboard.writeText(row.url));
        if (row.file) {
            $('<a class="menu_button">Download</a>').attr({ download: row.file, href: local(row.file) }).appendTo(actions);
            button(actions, 'Remove copy', () => {
                if (confirm('Remove this local file for all matching links on this card?')) return request('remove', avatar, { file: row.file });
            });
        }
        if (row.fields.length && avatars.has(avatar)) button(actions, 'Redownload', () => scan(avatar, { manual: true, refresh: row.url }));
    }
    updateStatus();
}

function afterSettingsSave() {
    const { eventSource, eventTypes } = context();
    const avatar = current();
    eventSource.once(eventTypes.SETTINGS_UPDATED, () => schedule(avatar, 'opened'));
}

export async function init() {
    const { eventSource, eventTypes: events, extensionSettings } = context();
    options = extensionSettings.imageArchive ??= {};
    installSettings();
    archive.render = render;
    archive.items = avatar => {
        if (!options.enabled || !options.gallery) return [];
        const items = new Map();
        for (const row of rows.filter(r => r.avatar === avatar && r.file)) {
            const src = local(row.file);
            const item = items.get(src) ?? { src, srct: src, title: '', sources: [], saved: row.saved ?? 0 };
            item.sources.push(...row.fields);
            items.set(src, item);
        }
        return [...items.values()];
    };
    archive.remove = (avatar, file) => request('remove', avatar, { file });
    $('#char-management-dropdown').append($('<option id="archive_card_images">Archive Images</option>'));
    eventSource.on(events.CHARACTER_MANAGEMENT_DROPDOWN, id => {
        if (id === 'archive_card_images') openPanel(current());
    });
    document.addEventListener('loreweaver:card-imported', e => schedule(e.detail, 'imported'));
    eventSource.on(events.CHAT_CHANGED, () => schedule(current(), 'opened'));
    eventSource.on(events.CHARACTER_EDITOR_OPENED, id => schedule(context().characters[id]?.avatar, 'opened'));
    eventSource.on(events.CHARACTER_EDITED, e => schedule(e.detail.character?.avatar, 'edited'));
    eventSource.on(events.CHARACTER_RENAMED, (avatar, target) => {
        clearTimeout(timers.get(avatar));
        return request('rename', avatar, { target }).catch(report);
    });
    eventSource.on(events.CHARACTER_DUPLICATED, ({ oldAvatar, newAvatar }) => request('duplicate', oldAvatar, { target: newAvatar }).catch(report));
    eventSource.on(events.CHARACTER_DELETED, ({ character }) => {
        const avatar = character.avatar;
        clearTimeout(timers.get(avatar));
        if (rows.some(r => r.avatar === avatar) && confirm('Also delete the image archive for ' + avatar + '? Cancel keeps it.')) {
            return request('clear', avatar).catch(report);
        }
    });
    $(document).on('input', '#forbid_media_override_allowed, #forbid_media_override_global, #forbid_external_media', afterSettingsSave);
    document.addEventListener('error', e => {
        const img = e.target;
        if (!(img instanceof HTMLImageElement) || !img.closest('#creator_notes_spoiler, .mes[mesid="0"] .mes_text')) return;
        const row = rows.find(r => r.avatar === current() && r.file && local(r.file) === img.getAttribute('src'));
        if (row && options.fallback && isExternalMediaAllowed(row.avatar)) img.src = row.url;
    }, true);
    await request('list').catch(report);
    schedule(current(), 'opened');
}
