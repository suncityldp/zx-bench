import {spawnSync} from 'node:child_process';

function parsesAsPython(program:string,python:string){
  const result=spawnSync(python,['-I','-B','-X','utf8','-c',
    'import ast,sys\ntry: ast.parse(sys.stdin.buffer.read())\nexcept (SyntaxError,ValueError): sys.exit(1)'],
    {input:program,encoding:'utf8',windowsHide:true});
  if(result.error)throw result.error;
  if(result.status!==0&&result.status!==1)throw Error('Python parser unavailable');
  return result.status===0;
}

/** A generated manual can itself contain Markdown fences inside Python string literals. */
export function officeFileProgram(answer:string,python:string) {
  const lines=answer.split(/\r?\n/);
  const first=lines.findIndex(l=>/^ {0,3}(`{3,}|~{3,})/.test(l));
  if(first===-1||parsesAsPython(answer,python))return answer;
  const outer=/^ {0,3}(`{3,}|~{3,})(?:python|py)\s*$/i.exec(lines[first]);
  if(outer&&new RegExp('^ {0,3}'+outer[1][0]+'{'+outer[1].length+',}[ \\t]*$').test(lines.at(-1)!)){
    const program=lines.slice(first+1,-1).join('\n');
    if(parsesAsPython(program,python))return program;
  }
  const programs:string[]=[];
  for(let i=0;i<lines.length;i++){
    const opening=/^ {0,3}(`{3,}|~{3,})([^\r\n]*)$/.exec(lines[i]);
    if(!opening)continue;
    const marker=opening[1],language=opening[2].trim().toLowerCase();
    const close=new RegExp('^ {0,3}'+marker[0]+'{'+marker.length+',}[ \\t]*$');
    const start=i+1;
    while(++i<lines.length&&!close.test(lines[i])){}
    if(i===lines.length)break;
    if(language==='python'||language==='py'||(!language&&start===1&&i===lines.length-1))
      programs.push(lines.slice(start,i).join('\n'));
  }
  return programs.length===1?programs[0]:answer;
}
