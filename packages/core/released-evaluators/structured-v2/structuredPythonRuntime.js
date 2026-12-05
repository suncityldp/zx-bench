import { spawnSync } from 'node:child_process';
import { isAbsolute } from 'node:path';
/** Only trusted bootstrap code is retried; candidate schema/format execution keeps its own bounds. */
export function createStructuredPythonRuntime(run = spawnSync, configured = () => process.env.ZXBENCH_PYTHON ?? 'python') {
    const verified = new Map();
    return function requireRuntime(capability = 'formats') {
        const command = configured(), key = command + '|' + capability;
        const previous = verified.get(key);
        if (previous)
            return previous;
        const imports = capability === 'yaml' ? '; import yaml; assert yaml.__version__=="6.0.3"'
            : capability === 'jsonschema' ? '; import importlib.metadata; assert importlib.metadata.version("jsonschema")=="4.26.0"' : '';
        const minimumMinor = capability === 'jsonschema' ? 10 : 11;
        const script = (capability === 'jsonschema' ? 'import sys,json' : 'import sys,json,csv,tomllib,xml.etree.ElementTree')
            + `; assert sys.version_info >= (3,${minimumMinor})` + imports
            + '; print(json.dumps({"executable":sys.executable,"version":list(sys.version_info[:3])}))';
        for (let attempt = 1; attempt <= 2; attempt++) {
            const result = run(command, ['-c', script], { encoding: 'utf8', timeout: 5000, maxBuffer: 128 * 1024, windowsHide: true });
            if (!result.error && result.status === 0) {
                try {
                    const runtime = JSON.parse(result.stdout.trim());
                    if (!isAbsolute(runtime.executable) || !Array.isArray(runtime.version) || runtime.version[0] < 3
                        || runtime.version[0] === 3 && runtime.version[1] < minimumMinor)
                        throw Error('Invalid Python runtime attestation');
                    verified.set(key, runtime);
                    return runtime;
                }
                catch (error) {
                    throw Error('STRUCTURED_PYTHON_PROBE_INVALID: ' + String(error));
                }
            }
            const errorCode = result.error?.code;
            if (attempt === 1 && ['ETIMEDOUT', 'EAGAIN'].includes(errorCode ?? ''))
                continue;
            throw Error('STRUCTURED_PYTHON_UNAVAILABLE: ' + JSON.stringify({ capability, command, attempt,
                exitCode: result.status, signal: result.signal, errorCode, error: result.error?.message,
                stderr: (result.stderr ?? '').slice(0, 2000), stdout: (result.stdout ?? '').slice(0, 500) }));
        }
        throw Error('Structured Python bootstrap did not complete');
    };
}
export const requireStructuredPython = createStructuredPythonRuntime();
//# sourceMappingURL=structuredPythonRuntime.js.map