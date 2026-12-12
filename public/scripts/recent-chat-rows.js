/**
 * Resolves a rendered recent chat row to its chat object.
 *
 * Rows store only their index in `data-chat-index`. DOMPurify (used by
 * renderTemplateAsync) trims attribute values, so storing a chat file name
 * in an attribute silently corrupts names with leading/trailing spaces and
 * makes file operations target the wrong path.
 *
 * @param {object[]} chats List of recent chats, in template order
 * @param {Element} element Rendered `.recentChat` element
 * @returns {object|undefined} The matching chat, if any
 */
export function getRecentChatFromElement(chats, element) {
    const rawIndex = element?.getAttribute('data-chat-index');
    if (typeof rawIndex !== 'string' || rawIndex.trim() === '') {
        return undefined;
    }
    const index = Number(rawIndex);
    return Number.isInteger(index) && index >= 0 ? chats[index] : undefined;
}
