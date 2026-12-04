export const FILE_COMPARISON_MODES = ['exact', 'line-endings', 'csv', 'terminal-newline-optional', 'workspace-paths', 'ini-assignment-spacing'];
/** CSV cell values remain exact, including whitespace and newlines inside quotes. */
export function parseCsvRows(text) {
    const rows = [];
    let row = [], cell = '', quoted = false, closed = false, started = false;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        started = true;
        if (quoted) {
            if (ch === '"' && text[i + 1] === '"') {
                cell += '"';
                i++;
            }
            else if (ch === '"') {
                quoted = false;
                closed = true;
            }
            else
                cell += ch;
        }
        else if (ch === ',' || ch === '\r' || ch === '\n') {
            row.push(cell);
            cell = '';
            closed = false;
            if (ch !== ',') {
                rows.push(row);
                row = [];
                started = false;
                if (ch === '\r' && text[i + 1] === '\n')
                    i++;
            }
        }
        else if (ch === '"' && cell === '' && !closed)
            quoted = true;
        else {
            if (closed || ch === '"')
                throw Error('INVALID_CSV');
            cell += ch;
        }
    }
    if (quoted)
        throw Error('INVALID_CSV');
    if (started || row.length) {
        row.push(cell);
        rows.push(row);
    }
    return rows;
}
export function compareFileContent(actual, expected, mode = 'exact') {
    // Only horizontal whitespace around the first INI assignment separator.
    // Keep order, comments, line endings, key/value text and embedded '=' exact.
    if (mode === 'ini-assignment-spacing') {
        const normalize = (text) => text.replace(/^([\t ]*[A-Za-z_][A-Za-z0-9_.-]*)[\t ]*=[\t ]*/gm, '$1=');
        return normalize(actual) === normalize(expected);
    }
    if (mode === 'terminal-newline-optional')
        return actual.replace(/\r?\n$/, '') === expected.replace(/\r?\n$/, '');
    if (mode === 'workspace-paths')
        return actual.replace(/\t\/workspace\//g, '\t') === expected.replace(/\t\/workspace\//g, '\t');
    if (mode === 'line-endings')
        return actual.replace(/\r\n/g, '\n') === expected.replace(/\r\n/g, '\n');
    if (mode === 'csv') {
        try {
            return JSON.stringify(parseCsvRows(actual)) === JSON.stringify(parseCsvRows(expected));
        }
        catch {
            return false;
        }
    }
    return actual === expected;
}
//# sourceMappingURL=fileComparison.js.map