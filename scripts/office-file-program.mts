import {spawnSync} from 'node:child_process';

export function parsesAsPython(program:string,python:string){
  if(!program.trim())return false;
  const result=spawnSync(python,['-I','-B','-X','utf8','-c',
    'import ast,sys\ntry: ast.parse(sys.stdin.buffer.read())\nexcept (SyntaxError,ValueError): sys.exit(1)'],
    {input:program,encoding:'utf8',windowsHide:true});
  if(result.error)throw result.error;
  if(result.status!==0&&result.status!==1)throw Error('Python parser unavailable');
  return result.status===0;
}

function isPythonFenceTag(tag:string){
  const lower=tag.trim().toLowerCase();
  return lower===''||lower==='python'||lower==='py'||lower==='python3'||lower==='py3';
}

function hasOutputWrite(code:string){
  return /['"]\/?output(?:\/|\\|['"])|\b(?:save|write_text|write_bytes|to_excel|savefig)\s*\(|open\s*\([^)]*\/output\b/i.test(code);
}

/**
 * Extract the runnable Python deliverable from a model response.
 * Handles outer python/py/python3/py3 fences, nested Markdown fences inside Python
 * string literals, and multi-snippet explanations containing a single /output writer.
 */
export function officeFileProgram(answer:string,python:string) {
  const lines=answer.split(/\r?\n/);
  const first=lines.findIndex(l=>/^ {0,3}(`{3,}|~{3,})/.test(l));
  if(first===-1||parsesAsPython(answer,python))return answer;

  type FenceLine={index:number;char:string;len:number;tag:string;isCloseOnly:boolean};
  const fences:FenceLine[]=[];
  for(let i=0;i<lines.length;i++){
    const m=/^ {0,3}(`{3,}|~{3,})([^\r\n]*)$/.exec(lines[i]);
    if(!m)continue;
    const marker=m[1], rest=m[2];
    fences.push({index:i,char:marker[0],len:marker.length,tag:rest.trim(),isCloseOnly:/^[ \t]*$/.test(rest)});
  }

  // Try candidate (open, close) fence pairs from widest span to narrowest so nested
  // triple-backtick templates inside Python strings match the outermost valid program.
  type Candidate={start:number;end:number;span:number;tagged:boolean;code:string};
  const candidates:Candidate[]=[];
  for(let a=0;a<fences.length;a++){
    const open=fences[a];
    if(!isPythonFenceTag(open.tag))continue;
    for(let b=fences.length-1;b>a;b--){
      const close=fences[b];
      if(!close.isCloseOnly||close.char!==open.char||close.len<open.len)continue;
      candidates.push({
        start:open.index,
        end:close.index,
        span:close.index-open.index,
        tagged:open.tag!=='',
        code:lines.slice(open.index+1,close.index).join('\n'),
      });
    }
  }
  candidates.sort((x,y)=>(y.span-x.span)||(Number(y.tagged)-Number(x.tagged)));

  const matched:Candidate[]=[];
  const insideMatched=(start:number,end:number)=>matched.some(m=>start>=m.start&&end<=m.end);
  for(const cand of candidates){
    if(insideMatched(cand.start,cand.end))continue;
    if(parsesAsPython(cand.code,python))matched.push(cand);
  }
  if(!matched.length)return answer;
  if(matched.length===1)return matched[0].code;

  const outputWriters=matched.filter(m=>hasOutputWrite(m.code));
  if(outputWriters.length===1)return outputWriters[0].code;
  const pool=outputWriters.length?outputWriters:matched;
  const byLen=[...pool].sort((a,b)=>b.code.length-a.code.length);
  if(byLen[0].code.length>(byLen[1]?.code.length??0))return byLen[0].code;
  return answer;
}
