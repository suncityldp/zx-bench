import { posix } from 'node:path';
function matches(event, required, events) {
    if (event.exitCode !== 0)
        return false;
    if (required.args?.some(arg => !event.argv.slice(1).includes(arg)))
        return false;
    if (required.command) {
        if (event.path.startsWith('/workspace/') || posix.basename(event.path) !== required.command)
            return false;
        if (required.command === 'make' && event.argv.slice(1).some(a => /^-[^-]*[nqt]/.test(a) || ['--just-print', '--dry-run', '--recon', '--question', '--touch'].includes(a)))
            return false;
        if (required.descendant) {
            const parents = new Map(events.map(e => [e.pid, e.parentPid]));
            return events.some(child => {
                if (child.exitCode !== 0 || child.path.startsWith('/workspace/') || posix.basename(child.path) !== required.descendant.command || required.descendant.args?.some(a => !child.argv.slice(1).includes(a)))
                    return false;
                let pid = child.parentPid;
                const visited = new Set();
                while (pid !== undefined && !visited.has(pid)) {
                    if (pid === event.pid)
                        return true;
                    visited.add(pid);
                    pid = parents.get(pid);
                }
                return false;
            });
        }
        return true;
    }
    if (!required.path)
        return false;
    const target = posix.resolve('/workspace', required.path);
    if (event.path === target || event.executable === target)
        return true;
    // Recognize ordinary interpreter invocations, without accepting an arbitrary
    // trailing argument after `sh -c` or `python -c` as evidence of script execution.
    const executable = event.executable ?? event.path;
    if (executable.startsWith('/workspace/'))
        return false;
    const binary = posix.basename(event.path), python = /^python(?:\d+(?:\.\d+)*)?$/.test(binary);
    if (!python && !/^(?:sh|ash|bash|dash)$/.test(binary))
        return false;
    let skipArgument = false;
    for (const arg of event.argv.slice(1)) {
        if (skipArgument) {
            skipArgument = false;
            continue;
        }
        if (arg === '-' || arg === '-c' || arg === '-m' || ['--version', '--help', '--help-env', '--help-xoptions', '--help-all', '-V', '-h'].includes(arg) || /^-[^-]*c/.test(arg) || !python && /^-[^-]*[sn]/.test(arg))
            return false;
        if ((python ? ['-W', '-X', '--check-hash-based-pycs'] : ['-o', '+o', '-O', '--rcfile', '--init-file']).includes(arg)) {
            skipArgument = true;
            continue;
        }
        if (arg === '--')
            continue;
        if (arg.startsWith('-'))
            continue;
        return posix.resolve(event.cwd, arg) === target;
    }
    return false;
}
/** Requirements are ordered; only successful candidate descendants are eligible. */
export function checkRequiredExecutions(events, required) {
    let at = 0;
    return required.map(rule => { const relative = events.slice(at).findIndex(e => matches(e, rule, events)); if (relative < 0)
        return false; at += relative + 1; return true; });
}
//# sourceMappingURL=requiredExecution.js.map