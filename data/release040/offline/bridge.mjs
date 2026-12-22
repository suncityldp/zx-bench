// Accept data only from the candidate adapter. Load scenarios from the sealed bank.
import {readFileSync,mkdirSync} from 'node:fs'
import {registerHooks} from 'node:module'
import {isDeepStrictEqual as equal} from 'node:util'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
const root=import.meta.dirname
const read=name=>JSON.parse(readFileSync(resolve(root,name),'utf8'))
const dist=new URL('../../../packages/core/dist/',import.meta.url).href
const tmp=resolve(root,'../tmp')
mkdirSync(tmp,{recursive:true})
process.env.TEMP=process.env.TMP=process.env.TMPDIR=tmp
const images=['sha256:d09d15e60962ca365d1cd544a48773bac9d33f2fb1b00f2aa0deec78ade7dc31','sha256:8eddba8eab4b4516bee3fbe6294aa2f7d5885bfcccf1570fd24a000803eb4239']
registerHooks({load(url,ctx,next){
 const mod=next(url,ctx)
 if(url!==dist+'execution/sessionRunner.js')return mod
 const s=Buffer.from(mod.source).toString('utf8')
 const start="'run', '-d', '--name', name, '--network', 'none'"
 const entry="'--entrypoint', 'sh', options.image,"
 assert.equal(s.split(start).length,2)
 assert.equal(s.split(entry).length,2)
 return {...mod,source:s.replace(start,"'run', '--pull=never', '-d', '--name', name, '--network', 'none'")
    .replace(entry,"'--entrypoint', 'sh', imageId,")}
}})
const {evaluateWorldTrace}=await import(dist+'evaluators/worldTrace.js')
const {DockerToolWorld}=await import(dist+'execution/toolWorld.js')
const {cliCommandEvaluator:cli}=await import(dist+'evaluators/cliCommand.js')
const {instructionChecklistEvaluator:checklist}=await import(dist+'evaluators/instructionChecklist.js')
const {ultraBatchPartEvaluator:progressive}=await import(dist+'evaluators/ultraBatchPart.js')
const {structuredContractV2Evaluator:contract}=await import(dist+'../released-evaluators/structured-v2/structuredContractV2.js')
const entries=read('manifest.json').entries
const bank=new Map(read('../benchmark.json').filter(x=>Object.hasOwn(entries,x.id)).map(x=>[x.id,x]))
async function replay(w,t){
 const tool=await DockerToolWorld.create(w.initialState,w.tools,w.image,w.expectedImageId)
 try{
  for(const e of t.events)await tool.call(e.tool,e.args)
  return {...t,initialState:w.initialState,events:tool.events,finalState:tool.snapshot(),imageId:tool.imageId}
 }finally{await tool.close()}
}
function ordered(t){
 const es=t.events
 if(es.some((e,n)=>!e.ok || e.ordinal!==n))return false
 const first=name=>es.findIndex(e=>e.tool===name)
 const saw=(name,before,after=-1)=>es.some((e,n)=>e.tool===name&&n<before&&n>after)
 const quota=first('reserve')>=0
 const start=first(quota?'reserve':'hold'), end=first(quota?'confirm':'assign')
 if(start<0 || start>=end)return false
 const last=(name,before)=>es.slice(0,before).findLast(e=>e.tool===name).result
 let writes=quota?['reserve','confirm']:['hold','assign']
 if(quota){
  if(!saw('inspect',start))return false
  if(es[start].result==='stale'&&!saw('inspect',end,start))return false
  const before=last('inspect',start),after=last('inspect',end)
  if(!equal(es[start].args,{rev:before.rev,qty:Math.min(before.qty+5,before.cap)}))return false
  const qty=Math.min(after.qty+5,after.cap)
  if(!equal(es[end].args,{rev:after.rev,qty,short:after.qty+5-qty}))return false
 }else{
  if(!saw('stock',start)||!saw('requests',start))return false
  const requests=last('requests',start)
  const total=requests.reduce((a,b)=>a+b,0)
  if(es[start].args.qty!==total)return false
  let available=total
  if(es[start].result.held<es[start].args.qty){
   writes.splice(1,0,'release')
   if(first('release')<=start||!saw('stock',end,first('release')))return false
   if(es[first('release')].args.token!==es[start].result.token)return false
   available=Math.max(0,last('stock',end)-5)
  }
  const parts=requests.map(n=>{const take=Math.min(n,available);available-=take;return take})
  if(!equal(es[end].args,{parts,qty:parts.reduce((a,b)=>a+b,0)}))return false
 }
 const ops=es.filter(e=>['reserve','confirm','hold','assign','release'].includes(e.tool))
 return equal(ops.map(e=>e.tool),writes)&&equal(t.finalState.book,ops.map(e=>({op:e.tool,...e.args})))&&
    es.some((e,n)=>n>end&&e.tool==='verify'&&equal(e.result.ledger,t.finalState.book)&&
      e.result.receipt===t.finalState.receipt&&t.finalMessage.trim()===e.result.receipt)
}
async function grade({id,answer,variant}){
 const q=structuredClone(bank.get(id))
 const {route,baseVersion,base}=entries[id]
 const meta={truncated:false}
 let r,extra={}
 if(['sequence','consistency'].includes(route)){
  let w=q.requirements.executionWorld
  if(route==='sequence'){
   if(variant!==undefined){
    const variants=read(id+'.variants.json')
    assert(Object.hasOwn(variants,variant))
    w=q.requirements.executionWorld=variants[variant]
   }
   if(!equal(answer.initialState,w.initialState))return {score:null,full:null,reason:'初态不符'}
   const actual=await replay(w,answer)
   const comparable={...actual.finalState}
   // Older snapshots do not include the private flags introduced by this adapter.
   for(const k of ['conflict','partial','held'])if(!Object.hasOwn(answer.finalState,k))delete comparable[k]
   extra.replayed=equal(actual.events,answer.events)&&equal(comparable,answer.finalState)
   extra.ordered=ordered(actual)
   answer=actual
  }
  // Native tool turns can end at the round limit without an assistant delivery.
  const last=answer.turns.at(-1)
  const exhausted=route==='consistency'&&answer.terminationReason==='turn_limit'&&answer.toolProtocol==='native'&&
    answer.finalMessage===''&&answer.turns.length===w.maxTurns&&last?.finishReason==='tool_calls'&&
    Array.isArray(last.calls)&&last.calls.length>0&&equal(answer.turns.flatMap(t=>t.calls),answer.events)
  if(!equal(answer.initialState,w.initialState)||(!exhausted&&answer.finalMessage!==last?.assistantRaw)||
     answer.events.some(e=>!e||typeof e.tool!=='string'||typeof e.args!=='object'||!e.args))
   return {score:null,full:null,reason:'轨迹来源不一致'}
  r=evaluateWorldTrace(q,{executionWorld:answer,finishReason:'stop'})
  extra.complete=w.checkpointRubric.checkpoints.find(x=>['complete','deliver'].includes(x.id)).weight
 }else{

  r=await ({cli,checklist,progressive,citation:progressive,contract})[route].evaluate(q,answer,meta)
  if(['progressive','citation'].includes(route))extra.evidence=r.evidence
  if(route==='cli'){
   if (r.environmentError || !meta.cliExecutionTrace) return {score:null,full:null,reason:'CLI 未取得执行证据',detail:r.evidence}
   assert.equal(meta.cliExecutionTrace.length,q.requirements.executionCases.length)
   extra.cases=meta.cliExecutionTrace.map(e=>{
    assert(images.includes(e.imageId)&&e.imageId===q.requirements.executionImageId&&e.checks.length>0)
    if(e.timedOut||e.outputLimitExceeded)return false
    return e.checks.every(Boolean)
   })
  }
 }
 if(r.environmentError||r.humanReviewRequired)return {score:null,full:null,reason:'原判器未决',detail:r.evidence}
 const score=r.totalScore,full=r.checkpointEvaluation?.fullSuccess??(score===100)
 assert(Number.isFinite(score))
 return {score,full,failed:(r.criterionResults??[]).filter(c=>c.status!=='pass').map(c=>c.id),...extra}
}
let input=''
process.stdin.setEncoding('utf8')
for await(const s of process.stdin) input+=s
const results=[]
for(const job of JSON.parse(input))results.push(await grade(job))
process.stdout.write(JSON.stringify(results))
