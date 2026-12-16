import {it,expect} from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const replay=createRequire(import.meta.url)(fileURLToPath(new URL('../../../../data/execution/native-worlds/NEXT-SO-SERIALIZER-PROPERTY-IDENTITY-REPAIR-ORIGINAL102-001/replay-files-v2.cjs',import.meta.url)));
const encoded=(text:string)=>({base64:Buffer.from(text).toString('base64')});
function workspace(run:(root:string)=>void){const parent=path.resolve(tmpdir()),root=fs.mkdtempSync(path.join(parent,'serializer-tree-'));fs.mkdirSync(root+'/project');try{run(root);}finally{if(path.dirname(root)!==parent)throw Error('Temporary root escaped');fs.rmSync(root,{recursive:true});}}
it('replays a child before its captured baseline-file deletion without losing the final child',()=>workspace(root=>{
 fs.mkdirSync(root+'/project/lib');fs.writeFileSync(root+'/project/lib/location.js','old');
 replay(root,{'project/lib/location.js/index.js':encoded('new'),'project/lib/location.js':null});
 expect(fs.readFileSync(root+'/project/lib/location.js/index.js','utf8')).toBe('new');
}));
it('replaces a baseline directory with a file regardless of parent-before-child capture order',()=>workspace(root=>{
 fs.mkdirSync(root+'/project/lib');fs.mkdirSync(root+'/project/lib/module');fs.writeFileSync(root+'/project/lib/module/old.js','old');
 replay(root,{'project/lib/module':encoded('new module'),'project/lib/module/old.js':null});
 expect(fs.readFileSync(root+'/project/lib/module','utf8')).toBe('new module');
}));
it('rejects output paths outside the project before mutating the workspace',()=>workspace(root=>{
 fs.writeFileSync(root+'/outside','untouched');expect(()=>replay(root,{'project/../outside':null})).toThrow('Unsafe output path');expect(fs.readFileSync(root+'/outside','utf8')).toBe('untouched');
}));
