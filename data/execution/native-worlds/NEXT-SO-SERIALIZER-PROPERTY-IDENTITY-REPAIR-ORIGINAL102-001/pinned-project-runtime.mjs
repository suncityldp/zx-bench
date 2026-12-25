import {fileURLToPath} from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { sessionClass, execute } from './pinned-session.mjs';
export const R = path.dirname(fileURLToPath(import.meta.url));
export const sha = p => createHash('sha256').update(fs.readFileSync(p)).digest('hex');
export const ref = p => ({ path: p, sha256: sha(p) });
export const read = p => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
export function save(p, x) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(x, null, 2) + '\n', { flag: 'wx' }); }
export async function createWorld(out) {
  fs.mkdirSync(out + '/temp', { recursive: true });
  process.env.TEMP = out + '/temp'; process.env.TMP = out + '/temp';
  const S = await sessionClass();
  const s = await S.create({ image: 'node:22-alpine', expectedImageId: 'sha256:c610fcdfb1d5b4740dd70c284ed3cb16bb857e0f7166196e36a5501df7a3aa32', memoryMb: 512, workspaceMb: 128, timeoutMs: 3630000, maxOutputBytes: 67108864, files: [{ path: 'bundle.json', content: fs.readFileSync(R + '/bundle.json', 'utf8') }] });
  save(out + '/owned-world.json', { containerName: s.containerName, workspaceRoot: s.workspaceRoot, imageId: s.imageId, memoryMb: 512, timeoutMs: 3630000, sourceSpecific: true, goldMounted: false });
  const setup = String.raw`const fs=require('fs'),path=require('path'),b=JSON.parse(fs.readFileSync('/seed/bundle.json','utf8'));for(const[p,v]of Object.entries(b.files)){const q=path.resolve('/workspace',p);if(!q.startsWith('/workspace/'))throw Error('unsafe path');fs.mkdirSync(path.dirname(q),{recursive:true});fs.writeFileSync(q,Buffer.from(v,'base64'));}for(const l of b.links){const p='/workspace/'+l.path;fs.mkdirSync(path.dirname(p),{recursive:true});fs.symlinkSync(path.relative(path.dirname(p),'/workspace/'+l.target),p,'dir');}process.chdir('/workspace');console.log(JSON.stringify({ready:true,files:Object.keys(b.files).length,node:process.version}));`;
  const boot = await execute(s.containerName, ['node', '-e', setup], 120000);
  save(out + '/setup.json', boot);
  if (boot.exitCode !== 0) { await s.close(); save(out + '/world-closed.json', { containerName: s.containerName, closeReturned: true }); throw Error('Source setup failed before candidate calls'); }
  const start = Date.now(); let closed = false, ordinal = 0;
  return { session: s,
    async call(tool, args, remainingMs, context) {
      assert.equal(tool, 'run_js'); assert.equal(typeof args.code, 'string');
      const left = (context?.deadlineAt ?? start + 3600000) - Date.now(); assert(left > 0);
      const i = ++ordinal, name = 'tool-program-' + i + '.txt';
      fs.writeFileSync(s.workspaceRoot + '/' + name, args.code, { flag: 'wx' });
      save(out + '/tool-' + i + '.request.json', { tool, args, at: new Date().toISOString(), remainingMs: left });
      const loader = "const Module=require('module'),fs=require('fs');process.chdir('/workspace');const m=new Module('/workspace/.trusted-program.cjs');m.filename='/workspace/.trusted-program.cjs';m.paths=Module._nodeModulePaths('/workspace');m._compile(fs.readFileSync('/seed/" + name + "','utf8'),m.filename);";
      const result = await execute(s.containerName, ['node', '-e', loader], Math.min(120000, left));
      save(out + '/tool-' + i + '.result.json', result); return result;
    },
    async capture() {
      const observer = String.raw`const fs=require('fs'),path=require('path'),crypto=require('crypto'),b=JSON.parse(fs.readFileSync('/seed/bundle.json','utf8'));let protectedOk=true;const protectionErrors=[];for(const[p,h]of Object.entries(b.protectedHashes)){try{const q='/workspace/'+p;if(fs.lstatSync(q).isSymbolicLink()||crypto.createHash('sha256').update(fs.readFileSync(q)).digest('hex')!==h){protectedOk=false;protectionErrors.push({path:p,state:'changed'});}}catch(e){protectedOk=false;protectionErrors.push({path:p,state:'read_error',error:e.message});}}const mounts=new Set(b.links.map(l=>l.path));for(const l of b.links){const q='/workspace/'+l.path;try{if(!fs.lstatSync(q).isSymbolicLink()||path.resolve(path.dirname(q),fs.readlinkSync(q))!=='/workspace/'+l.target){protectedOk=false;protectionErrors.push({path:l.path,state:'dependency_link_changed'});}}catch(e){protectedOk=false;protectionErrors.push({path:l.path,state:'dependency_link_read_error',error:e.message});}}const files={},seen=new Set();function walk(d){for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=d+'/'+e.name,rel=path.relative('/workspace',p);if(mounts.has(rel))continue;if(e.isSymbolicLink())throw Error('changed symlink output unsupported/unknown');if(e.isDirectory())walk(p);else{seen.add(rel);const data=fs.readFileSync(p).toString('base64');if(b.files[rel]!==data)files[rel]={base64:data};}}}let captureError=null;try{walk('/workspace/project');for(const p of Object.keys(b.files))if(p.startsWith('project/')&&!seen.has(p))files[p]=null;}catch(e){captureError={errorClass:e.name,error:e.message};}console.log(JSON.stringify({files:captureError?null:files,protectedOk,protectionErrors,captureError}));`;
      const c = await execute(s.containerName, ['node', '-e', observer], 120000); save(out + '/artifact-capture.json', c);
      if (c.exitCode !== 0 || c.timedOut || c.outputLimitExceeded) return { available: false, parseSucceeded: false, protectedInput: null, state: 'physical_project_capture_unknown', error: c.stderr, capture: ref(out + '/artifact-capture.json') };
      let a; try { a = JSON.parse(c.stdout); } catch (error) { return { available: false, parseSucceeded: false, protectedInput: null, state: 'physical_project_capture_parse_unknown', error: { errorClass: error.name, error: error.message }, capture: ref(out + '/artifact-capture.json') }; }
      save(out + '/physical-project.json', a);
      if (a.captureError) return { available: false, parseSucceeded: false, protectedInput: a.protectedOk, state: 'physical_project_capture_unknown', error: a.captureError, capture: ref(out + '/physical-project.json') };
      return { available: true, parseSucceeded: true, protectedInput: a.protectedOk, answer: a, state: 'physical_project_captured', capture: ref(out + '/physical-project.json') };
    },
    async close() { if (closed) return; closed = true; await s.close(); save(out + '/world-closed.json', { containerName: s.containerName, closeReturned: true }); }
  };
}
export function definitions() { return [{ type: 'function', function: { name: 'run_js', description: 'Real Node.js program in /workspace. Read/search/edit/run the complete project using fs/child_process. Final physical files are captured. Whole120seconds per program,24assistant responses/40minutes trajectory; no network/install/gold.', parameters: { type: 'object', properties: { code: { type: 'string' } }, required: ['code'], additionalProperties: false } } }]; }
