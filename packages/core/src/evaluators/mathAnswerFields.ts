/** Versioned, opt-in field credit. Never scans reasoning for a correct number. */
export interface MathAnswerField { label: string; expected: string; weight: number; aliases?: Record<string,string>; contentLabelAliases?: string[] }
export function reviewAnswerFields(answer: string, fields: MathAnswerField[], compare: (a:string,b:string)=>number) {
  const clean=(x:string)=>x.normalize('NFKC').replace(/\*\*/g,'').replace(/\s+/g,'').replace(/[\[\]]/g,'').replace(/[，；;]/g,',');
  const text=clean(answer);
  const found=fields.map(f=>{
    const label=clean(f.label), positions:number[]=[],matches:Array<{position:number;label:string}>=[];
    for(const name of [label,...(f.contentLabelAliases??[]).map(clean)]) {
      if(text.startsWith(name))matches.push({position:0,label:name});
      let at=text.indexOf(','+name);
      while(at>=0){matches.push({position:at+1,label:name});at=text.indexOf(','+name,at+name.length+1);}
    }
    for(const match of matches)positions.push(match.position);
    return {label,positions,matches};
  });
  const starts=found.flatMap(f=>f.positions).sort((a,b)=>a-b);
  const values=found.map((f,i)=>{
    if(f.positions.length!==1)return null;
    const start=f.positions[0],valueStart=start+f.matches[0].label.length;
    const nextKnown=starts.find(x=>x>start)??text.length;
    // A malformed later field must not erase a correct earlier field. A comma
    // followed by a text label ends this numeric field even if that label is unknown.
    // Only numeric fields need the unknown-label recovery boundary. Commas
    // inside declared textual values (A,B or E,F,G) are part of the answer.
    const numericExpected=/^[+-]?(?:\d|\.\d)/.test(clean(fields[i].expected));
    const nextUnknown=numericExpected?text.slice(valueStart).search(/,[A-Za-z\u4e00-\u9fff]/):-1;
    const end=Math.min(nextKnown===text.length?text.length:nextKnown-1,nextUnknown<0?text.length:valueStart+nextUnknown);
    return text.slice(valueStart,end);
  });
  const checks=fields.map((f,i)=>{
    let value=values[i];
    if(value===null)return {label:f.label,correct:false,weight:f.weight};
    for(const [from,to] of Object.entries(f.aliases??{})) value=value.split(clean(from)).join(clean(to));
    return {label:f.label,correct:compare(f.label+value,f.label+f.expected)===100,weight:f.weight};
  });
  const total=fields.reduce((n,f)=>n+f.weight,0);
  if(!fields.length||!Number.isFinite(total)||total<=0||fields.some(f=>!Number.isFinite(f.weight)||f.weight<=0)) throw Error('Invalid reviewed math fields');
  const validShape=found.every(f=>f.positions.length===1&&f.matches[0].label===f.label)&&found[0]?.positions[0]===0
    &&found.every((f,i)=>i===0||f.positions[0]>found[i-1].positions[0]);
  return {accuracy:100*checks.reduce((n,f)=>n+(f.correct?f.weight:0),0)/total,fields:checks,validShape,completeFields:found.every(f=>f.positions.length===1)};
}
