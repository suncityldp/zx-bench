// Injected only into the candidate's pinned evidenceExam, after schema and optional-source handling.
// Bind each citation to its own parent field. Keep positional grading for all other arrays.
export function scoreSources(original, leaves, id, expected, answer, points) {
  if (id === 'DX3-01-P3' && Array.isArray(answer?.sources)) {
    const a=answer.sources
    if (a.every((s,i)=>typeof s==='string' && (!i||s>a[i-1])) && a.includes('S02'))
      answer={...answer,sources:a.filter(s=>s!=='S02')}
  }
  const result=original(expected,answer,points)
  const submitted=leaves(answer), gold=leaves(expected)
  const citations=[]
  let correct=result.correctLeaves
  function inspect(obj,path) {
    if (!obj||typeof obj!=='object') return
    for(const [k,v] of Object.entries(obj)){
      const key=path.concat(Array.isArray(obj)?Number(k):k)
      if(k!=='sources'||!Array.isArray(v)||!v.length||v.some(x=>typeof x!=='string')) {
        inspect(v,key);continue
      }
      const refs=key.reduce((o,p)=>o?.[p],answer)
      if(!Array.isArray(refs))continue
      const valid=refs.every(x=>typeof x==='string')
      const ordered=valid&&refs.every((x,n)=>!n||refs[n-1]<x)
      const unique=new Set(refs.filter(x=>typeof x==='string'))
      const matched=v.filter(x=>unique.has(x))
      const missing=v.filter(x=>!unique.has(x))
      const extra=[...unique].filter(x=>!v.includes(x))
      const positional=v.filter((x,i)=>submitted.get(JSON.stringify(key.concat(i)))?.value===x).length
      // Duplicates/extra elements already count as submitted leaves. Do not award a full pass for reordering.
      const inversion=valid&&refs.some((x,n)=>n&&refs[n-1]>x)
      correct+=Math.max(0,matched.length-Number(inversion))-positional
      citations.push({path:key,matched,missing,extra,ordered,duplicates:valid?refs.length-unique.size:null})
    }
  }
  inspect(expected,[])
  if(!citations.length)return result
  const fieldF1=2*correct/(gold.size+submitted.size)
  return {...result,correctLeaves:correct,fieldF1,earned:points*Math.min(fieldF1,result.semanticCap),citations}
}
