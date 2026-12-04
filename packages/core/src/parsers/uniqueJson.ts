/** Strict JSON syntax plus decoded-key uniqueness, including escaped aliases. */
export function parseUniqueJson(text:string):unknown {
 const value:unknown=JSON.parse(text);
 const stack:{object:boolean;key:boolean;keys:Set<string>}[]=[];
 for(const match of text.matchAll(/"(?:\\.|[^"\\])*"|[{}\[\],]/g)){
  const token=match[0],top=stack.at(-1);
  if(token==='{'||token==='[')stack.push({object:token==='{',key:true,keys:new Set()});
  else if(token==='}'||token===']')stack.pop();
  else if(token===','){if(top)top.key=true;}
  else if(top?.object&&top.key){const key=JSON.parse(token) as string;if(top.keys.has(key))throw Error('Duplicate JSON key');top.keys.add(key);top.key=false;}
 }
 return value;
}
