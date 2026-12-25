const R=fileURLToPath(new URL('.',import.meta.url)),read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';


export function score(text) {
 const p=spawnSync(process.env.ZXBENCH_PYTHON,['-I','-B','-X','utf8',R+'/score-ledger.py'],{input:text,encoding:'utf8',windowsHide:true,timeout:120000});if(p.error)throw p.error;assert.equal(p.status,0,p.stderr);return JSON.parse(p.stdout);
}

