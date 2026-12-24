// Keep the raw command line as the profile's only source of truth. Offsets let us
// change one option without re-quoting paths or rewriting third-party arguments.
type Token = { start: number; end: number; value: string };

export function tokenizeArgs(source: string): Token[] | null {
    const tokens: Token[] = [];
    let i = 0;
    while (i < source.length) {
        if (/\s/.test(source[i])) {
            i++;
            continue;
        }
        const start = i;
        let value = '';
        let quote = '';
        // ComfyGrid launches with Python shlex.split (POSIX, even on Windows).
        while (i < source.length && (quote || !/\s/.test(source[i]))) {
            const char = source[i++];
            if (char === quote) {
                quote = '';
            } else if (!quote && (char === '"' || char === "'")) {
                quote = char;
            } else if (char === '\\' && quote !== "'") {
                if (i === source.length) return null;
                if (quote && source[i] !== '"' && source[i] !== '\\') value += '\\';
                value += source[i++];
            } else {
                value += char;
            }
        }
        if (quote) return null;
        tokens.push({ start, end: i, value });
    }
    return tokens;
}

export type LaunchField = {
    id: string;
    flags: string[];
    type: 'switch' | 'mode' | 'value' | 'text' | 'number';
    values?: string[];
    min?: number;
    step?: number | 'any';
    placeholder?: string;
};

export function readField(tokens: Token[], field: LaunchField) {
    const matches = [];
    for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i];
        if (token.value === '--') break;
        const [flag, ...rest] = token.value.split('=');
        if (!field.flags.includes(flag)) continue;
        let end = token.end;
        let value = rest.join('=');
        const multi = flag === '--cache-ram';
        const takesValue = field.type !== 'switch' && field.type !== 'mode';
        if (!rest.length && (takesValue || multi || flag === '--cache-lru' || flag === '--async-offload')) {
            while (tokens[i + 1] && !tokens[i + 1].value.startsWith('--')) {
                const next = tokens[++i];
                end = next.end;
                value ||= next.value;
                if (!multi) break;
            }
        }
        matches.push({ flag, value, start: token.start, end });
    }
    return matches;
}

function quoteArg(value: string) {
    if (!/[\s'"\\]/.test(value)) return value;
    // Single quotes preserve Windows paths, including a trailing backslash.
    if (!value.includes("'")) return "'" + value + "'";
    return '"' + value.replace(/["\\]/g, '\\$&') + '"';
}

export function setField(source: string, field: LaunchField, input: string) {
    const tokens = tokenizeArgs(source);
    if (!tokens) return source;
    const matches = readField(tokens, field);
    let replacement = '';
    if (input) {
        if (field.type === 'switch' || field.type === 'mode') {
            replacement = input === '--cache-lru' ? '--cache-lru 1' : input;
        } else {
            replacement = field.flags[0] + ' ' + quoteArg(input);
        }
    }
    if (!matches.length) {
        const at = tokens.find((t) => t.value === '--')?.start ?? source.length;
        return [source.slice(0, at).trimEnd(), replacement, source.slice(at)].filter(Boolean).join(' ');
    }
    for (const { start, end } of matches.reverse()) {
        const before = source.slice(0, start);
        const after = source.slice(end);
        source = replacement ? before + replacement + after : before.trimEnd() + (before.trim() ? after : after.trimStart());
        replacement = '';
    }
    return source;
}
