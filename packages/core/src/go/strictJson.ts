/** Shared raw JSON contract: bounded bytes/depth and no decoded duplicate members. */
export function parseGoRawJson(output:string):unknown {
  if(Buffer.byteLength(output,'utf8')>32768)throw Error('OUTPUT_BYTES_LIMIT');
  const data=JSON.parse(output);
  const tokens=output.match(/"(?:[^"\\]|\\.)*"|[{}\[\],:]|true|false|null|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g)!;
  let cursor=0;
  const visit=(depth:number):void=>{
    if(depth>32)throw Error('JSON_DEPTH_LIMIT');
    const token=tokens[cursor++];
    if(token==='{'){
      const keys=new Set<string>();
      while(tokens[cursor]!=='}'){
        const key=JSON.parse(tokens[cursor++]) as string;
        if(keys.has(key))throw Error('DUPLICATE_JSON_KEY');keys.add(key);
        cursor++;visit(depth+1);if(tokens[cursor]===',')cursor++;
      }cursor++;
    }else if(token==='['){while(tokens[cursor]!==']'){visit(depth+1);if(tokens[cursor]===',')cursor++;}cursor++;}
  };
  visit(0);return data;
}
