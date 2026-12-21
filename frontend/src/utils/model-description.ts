import { marked } from 'marked';

const tableRow = /^\|.*\|$/;
const listItem = /^(?:[-+*]|\d+[.)])\s+/;
const fence = /^```[\w+-]*$/;
const heading = /^#{1,6}\s+/;

// Civitai sometimes wraps every Markdown line in a separate HTML paragraph.
// Only group adjacent lines of the same block, preserving surrounding HTML.
function nextParagraph(p: Element): Element | null {
    let next = p.nextSibling;
    while (next?.nodeType === Node.TEXT_NODE && !next.textContent?.trim()) next = next.nextSibling;
    return next instanceof Element && next.matches('p:not([class]):not([style])') ? next : null;
}

// The caller sanitizes the entire result after Markdown expansion.
export function renderMixedDescription(source: string, markdown: boolean): string {
    if (markdown) source = marked.parse(source, { async: false });
    if (!/<p\b/i.test(source)) return source;
    const template = document.createElement('template');
    template.innerHTML = source;
    for (const p of template.content.querySelectorAll('p')) {
        if (!p.parentNode || p.closest('pre, code, script, style')) continue;
        let line = p.innerHTML.trim();
        if (!line) continue;
        // A leading preview image can share the first heading's paragraph.
        const prefix = line.match(/^(?:<img\b[^>]*>\s*)+(?=#{1,6}\s)/i)?.[0] ?? '';
        line = line.slice(prefix.length);
        const code = fence.test(line);
        const rows = tableRow.test(line);
        const list = listItem.test(line);
        if (!code && !rows && !list && !heading.test(line) && !/^(?:---+|\*\*\*+)$/.test(line)) {
            if (!p.querySelector('code, pre') && /\*\*|__|~~|`|\]\(/.test(p.textContent ?? '')) {
                p.innerHTML = marked.parseInline(line, { async: false });
            }
            continue;
        }
        const lines = [line];
        const consumed: Element[] = [];
        for (let next = nextParagraph(p); next; next = nextParagraph(next)) {
            const value = code ? (next.textContent ?? '') : next.innerHTML.trim();
            if (!code && !(rows && tableRow.test(value)) && !(list && listItem.test(value))) break;
            consumed.push(next);
            lines.push(value);
            if (code && value.trim() === '```') break;
        }
        if (code && (!consumed.length || lines.at(-1)?.trim() !== '```')) continue;
        if (rows && !/^\|\s*:?-+:?\s*\|/.test(lines[1] ?? '')) continue;
        p.outerHTML = prefix + marked.parse(lines.join('\n'), { async: false });
        for (const item of consumed) item.remove();
    }
    return template.innerHTML;
}
