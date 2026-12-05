const R=fileURLToPath(new URL('.',import.meta.url)),read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';


export function score(text) {
 const p=spawnSync('python',['-B','-X','utf8',R+'/score-ledger.py'],{input:text,encoding:'utf8',windowsHide:true,timeout:120000});assert.equal(p.status,0,p.stderr);return JSON.parse(p.stdout);
}

