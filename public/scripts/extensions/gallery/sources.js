/** Merge archive entries only for this view. Keep the regular gallery's ordering for legacy files. */
export function filterGallery(items, archived, source, sort) {
    const manual = item => item.src.split('/').pop().startsWith('gallery-upload-');
    if (source === 'regular') return items.filter(item => !manual(item));
    if (source === 'manual') return items.filter(manual);
    if (source === 'all' && !archived.length) return items;

    const greetings = ['first_mes', 'alternate_greetings', 'group_only_greetings'];
    const result = source === 'all' ? items.concat(archived) : archived.filter(item =>
        source === 'archived' || item.sources.some(key => source === 'greetings' ? greetings.includes(key) : key === source));
    const direction = sort.order === 'desc' ? -1 : 1;
    return result.sort((a, b) => direction * (sort.field === 'date'
        ? a.saved - b.saved
        : a.src.split('/').pop().localeCompare(b.src.split('/').pop())));
}
