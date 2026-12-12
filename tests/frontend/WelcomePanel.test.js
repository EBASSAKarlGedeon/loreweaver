import { describe, test, expect } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Handlebars from 'handlebars';

import { getRecentChatFromElement } from '../../public/scripts/recent-chat-rows.js';

const templatePath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../public/scripts/templates/welcomePanel.html');
const template = Handlebars.compile(fs.readFileSync(templatePath, 'utf8'));

const chatWithLeadingSpace = {
    chat_name: ' The 100 Girlfriends - 2026-09-11@21h53m27s950ms',
    file_name: ' The 100 Girlfriends - 2026-09-11@21h53m27s950ms.jsonl',
    avatar: 'The 100 Girlfriends - Updated.png',
    group: '',
    is_group: false,
    hidden: false,
    pinned: false,
    char_name: 'The 100 Girlfriends',
    file_size: '2.63KB',
    chat_items: 1,
    mes: 'A message',
    date_short: '12/11/2026',
    date_long: 'December 11, 2026',
};

describe('welcome panel recent chat rows', () => {
    test('store only the row index, never the chat file name', () => {
        const html = template({ chats: [chatWithLeadingSpace], empty: false, version: 'test', more: false });

        expect(html).toContain('data-chat-index="0"');
        expect(html).not.toContain('data-file=');
        expect(html).not.toContain('data-avatar=');
        expect(html).not.toContain('data-group=');
    });

    test('resolve the exact chat, preserving leading whitespace, from the row index', () => {
        const element = { getAttribute: (name) => (name === 'data-chat-index' ? '0' : null) };

        const resolved = getRecentChatFromElement([chatWithLeadingSpace], element);

        expect(resolved).toBe(chatWithLeadingSpace);
        expect(resolved.chat_name).toBe(' The 100 Girlfriends - 2026-09-11@21h53m27s950ms');
    });

    test('ignore rows without a valid index', () => {
        const chats = [chatWithLeadingSpace];

        expect(getRecentChatFromElement(chats, { getAttribute: () => null })).toBeUndefined();
        expect(getRecentChatFromElement(chats, { getAttribute: () => '-1' })).toBeUndefined();
        expect(getRecentChatFromElement(chats, { getAttribute: () => 'not-a-number' })).toBeUndefined();
        expect(getRecentChatFromElement([], { getAttribute: () => '0' })).toBeUndefined();
    });
});
