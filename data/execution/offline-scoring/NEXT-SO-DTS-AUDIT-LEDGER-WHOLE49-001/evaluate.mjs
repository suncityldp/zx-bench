import fs from 'node:fs';
import {score} from './grade.mjs';
const [answer, output] = process.argv.slice(2);
const result = await score(fs.readFileSync(answer,'utf8'));
fs.writeFileSync(output, JSON.stringify(result,null,2)+'\n',{flag:'wx'});
