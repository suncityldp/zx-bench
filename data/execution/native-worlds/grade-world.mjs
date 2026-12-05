import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
const [runtime, answer, rules, out] = process.argv.slice(2);
const {grade}=await import(pathToFileURL(runtime).href);
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
fs.writeFileSync(out,JSON.stringify(grade(read(answer),read(rules)),null,2)+'\n',{flag:'wx'});
