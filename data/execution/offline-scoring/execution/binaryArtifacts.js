import { mkdirSync, writeFileSync, readFileSync, lstatSync, readdirSync } from 'node:fs';
import { resolve, join, dirname, isAbsolute, relative, sep } from 'node:path';
import { createHash } from 'node:crypto';
export function artifactPath(path) {
    if (!path || isAbsolute(path) || /[\\:<>"|?*\x00-\x1f]/.test(path) || path.split('/').some(p => !p || p === '.' || p === '..' || /[ .]$/.test(p) || /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?$/i.test(p)))
        throw Error('Invalid binary artifact path');
    return path;
}
const hash = (data) => createHash('sha256').update(data).digest('hex');
const mime = { xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', pdf: 'application/pdf' };
function noLinks(path) {
    for (let p = resolve(path);; p = dirname(p)) {
        try {
            if (lstatSync(p).isSymbolicLink())
                throw Error('Linked artifact destination');
        }
        catch (e) {
            if (e.code !== 'ENOENT')
                throw e;
        }
        if (dirname(p) === p)
            break;
    }
}
function unlinkedRegularFile(path) {
    noLinks(path);
    const stat = lstatSync(path);
    if (!stat.isFile())
        throw Error('Nonregular binary evidence file');
    if (stat.nlink !== 1)
        throw Error('Linked binary evidence file');
}
export function freezeBinaryRecords(records, paths, directory, imageId, maxFileBytes = 16_777_216, maxTotalBytes = 67_108_864, derivedFrom) {
    paths.forEach(artifactPath);
    if (!paths.length || new Set(paths.map(p => p.toLowerCase())).size !== paths.length || records.length !== paths.length)
        throw Error('Invalid binary artifact selection');
    let total = 0;
    const decoded = records.map((r, i) => {
        if (r.relativePath !== paths[i] || !Number.isSafeInteger(r.sizeBytes) || r.sizeBytes < 0 || r.sizeBytes > maxFileBytes || typeof r.base64 !== 'string')
            throw Error('Invalid binary record');
        const bytes = Buffer.from(r.base64, 'base64');
        total += bytes.length;
        if (bytes.toString('base64') !== r.base64 || bytes.length !== r.sizeBytes || hash(bytes) !== r.sha256 || total > maxTotalBytes)
            throw Error('Binary record integrity/size mismatch');
        return { bytes, entry: { relativePath: r.relativePath, sizeBytes: r.sizeBytes, sha256: r.sha256, mime: mime[r.relativePath.split('.').at(-1).toLowerCase()] ?? 'application/octet-stream', mimeEvidence: 'extension_hint_only_not_content_validation' } };
    });
    directory = resolve(directory);
    noLinks(directory);
    let provenance = { kind: 'docker_workspace_copy', imageId };
    if (derivedFrom) {
        verifyBinaryBundle(derivedFrom.parent);
        const parentDirectory = resolve(derivedFrom.parent.directory);
        const inside = (a, b) => { const p = relative(a, b); return p === '' || (!isAbsolute(p) && p !== '..' && !p.startsWith('..' + sep)); };
        if (inside(parentDirectory, directory) || inside(directory, parentDirectory))
            throw Error('Original and derived bundles must be disjoint');
        artifactPath(derivedFrom.relativePath);
        const parentArtifact = derivedFrom.parent.artifacts.find(a => a.relativePath === derivedFrom.relativePath), tool = derivedFrom.tool;
        if (!parentArtifact || !['name', 'version', 'operation'].every(k => typeof tool[k] === 'string' && tool[k].trim()))
            throw Error('Verified parent and named/versioned operation required');
        provenance = { kind: 'derived_copy', parentManifestSha256: derivedFrom.parent.manifestSha256, parentArtifactSha256: parentArtifact.sha256, parentRelativePath: parentArtifact.relativePath, tool: { ...tool } };
    }
    mkdirSync(dirname(directory), { recursive: true });
    mkdirSync(directory); // exclusive; prior bundles survive
    for (const { bytes, entry } of decoded) {
        const path = join(directory, 'artifacts', entry.relativePath);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, bytes, { flag: 'wx' });
    }
    const manifest = { version: 1, purpose: 'binary_transport_evidence', createdAt: new Date().toISOString(), provenance, contentAcceptance: 'not_evaluated', artifacts: decoded.map(r => r.entry) };
    const serialized = Buffer.from(JSON.stringify(manifest, null, 2) + '\n');
    writeFileSync(join(directory, 'manifest.json'), serialized, { flag: 'wx' });
    const receipt = { directory, manifestSha256: hash(serialized), artifacts: manifest.artifacts, contentAcceptance: 'not_evaluated', provenance };
    verifyBinaryBundle(receipt);
    return receipt;
}
export function verifyBinaryBundle(receipt) {
    if (receipt.contentAcceptance !== 'not_evaluated')
        throw Error('Invalid binary receipt content acceptance');
    noLinks(receipt.directory);
    const manifestPath = join(receipt.directory, 'manifest.json');
    unlinkedRegularFile(manifestPath);
    const serialized = readFileSync(manifestPath);
    if (hash(serialized) !== receipt.manifestSha256)
        throw Error('Binary manifest changed');
    const manifest = JSON.parse(serialized.toString('utf8'));
    if (manifest.version !== 1 || manifest.purpose !== 'binary_transport_evidence' || manifest.contentAcceptance !== 'not_evaluated' || JSON.stringify(manifest.artifacts) !== JSON.stringify(receipt.artifacts))
        throw Error('Invalid binary manifest');
    if (receipt.provenance && JSON.stringify(manifest.provenance) !== JSON.stringify(receipt.provenance))
        throw Error('Binary receipt provenance mismatch');
    const names = [];
    function walk(base, prefix = '') { for (const d of readdirSync(base, { withFileTypes: true })) {
        const rel = prefix + d.name;
        artifactPath(rel);
        noLinks(join(base, d.name));
        if (d.isDirectory())
            walk(join(base, d.name), rel + '/');
        else if (d.isFile())
            names.push(rel);
        else
            throw Error('Nonregular binary artifact');
    } }
    walk(join(receipt.directory, 'artifacts'));
    if (names.sort().join('\n') !== receipt.artifacts.map(a => a.relativePath).sort().join('\n'))
        throw Error('Unlisted/missing binary artifacts');
    for (const a of receipt.artifacts) {
        artifactPath(a.relativePath);
        const p = join(receipt.directory, 'artifacts', a.relativePath);
        unlinkedRegularFile(p);
        const bytes = readFileSync(p);
        if (bytes.length !== a.sizeBytes || hash(bytes) !== a.sha256)
            throw Error('Binary artifact changed');
    }
}
//# sourceMappingURL=binaryArtifacts.js.map