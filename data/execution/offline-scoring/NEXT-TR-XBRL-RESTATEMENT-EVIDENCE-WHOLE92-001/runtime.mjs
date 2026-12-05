import {fileURLToPath} from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
export const R=path.dirname(fileURLToPath(import.meta.url));
export const worlds=path.resolve('logs/registered-cases/original092/worlds');
export const read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
export const sha=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex');
export class ChoiceWorld{
 static create(id){assert(/^[a-zA-Z0-9_-]+$/.test(id));const out=worlds+'/'+id;assert(!fs.existsSync(out),'NO_WORLD_REPLAY');fs.mkdirSync(out,{recursive:true});fs.writeFileSync(out+'/state.json',JSON.stringify({protectedBindings:Object.fromEntries([R+'/public/task.json',R+'/public/evaluation.json',R+'/public/documents.json',...read(R+'/public/documents.json').documents.map(d=>d.text.path)].map(p=>[p,sha(p)])),answer:null,answerArtifact:null,revision:0})+'\n',{flag:'wx'});fs.writeFileSync(out+'/events.jsonl','',{flag:'wx'});return new ChoiceWorld(id);}
 constructor(id){assert(/^[a-zA-Z0-9_-]+$/.test(id));this.id=id;this.out=worlds+'/'+id;}
 captureAnswer(text,source){assert(!fs.existsSync(this.out+'/closed.json'),'WORLD_CLOSED');assert(typeof text==='string'&&text.trim(),'NONEMPTY_ANSWER_REQUIRED');const s=read(this.out+'/state.json');s.answer=text;s.revision++;fs.writeFileSync(this.out+'/answer.txt',text);s.answerArtifact={path:this.out+'/answer.txt',sha256:sha(this.out+'/answer.txt')};s.answerSource=source;fs.writeFileSync(this.out+'/state.json',JSON.stringify(s,null,2)+'\n');fs.appendFileSync(this.out+'/events.jsonl',JSON.stringify({revision:s.revision,answer:s.answerArtifact,source})+'\n');return s.answerArtifact;}
 close(){assert(!fs.existsSync(this.out+'/closed.json'),'ALREADY_CLOSED');const s=read(this.out+'/state.json');fs.writeFileSync(this.out+'/closed.json',JSON.stringify({closed:true,revision:s.revision,protectedInput:Object.entries(s.protectedBindings).every(([p,h])=>sha(p)===h)})+'\n',{flag:'wx'});}
}

