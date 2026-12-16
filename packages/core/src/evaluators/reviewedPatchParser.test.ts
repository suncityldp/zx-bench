import {it,expect} from 'vitest';
import {parseFileBlocks} from './patchParser.js';
const reviewed=(text:string)=>parseFileBlocks(text,{commonMarkFences:true});
it('extracts equivalent tilde and long backtick fences without treating them as file bytes',()=>{
 const code='export const value = 1;';
 expect(reviewed('### file: src/value.ts\n~~~typescript\n'+code+'\n~~~')).toEqual({'src/value.ts':code});
 expect(reviewed('### file: src/value.ts\n````ts\n'+code+'\n````')).toEqual({'src/value.ts':code});
 expect(parseFileBlocks('### file: src/value.ts\n~~~ts\n'+code+'\n~~~')['src/value.ts']).toContain('~~~');
});
it('retains nested Markdown fences and apparent file headings as literal file content',()=>{
 const body='# Usage\n```ts\n### file: not-a-real-file.ts\nconst text = "~~~";\n```';
 expect(reviewed('### file: README.md\n````markdown\n'+body+'\n````\n### file: src/a.ts\n~~~ts\nexport {};\n~~~')).toEqual({'README.md':body,'src/a.ts':'export {};'});
});
it('retains unfenced explicit files and comment-labelled blocks under the reviewed parser',()=>{
 expect(reviewed('### file: src/a.py\nvalue = 1\n# Ordinary comment')).toEqual({'src/a.py':'value = 1\n# Ordinary comment'});
 expect(reviewed('~~~python\n# scheduler.py\nvalue = 1\n~~~')).toEqual({'scheduler.py':'value = 1'});
});
