/** Bind an independently reviewed W92 receipt to the frozen answer, materials and scoring world.
 * Usage from repo root: node scripts/grade-w92-receipt.mjs ANSWER REVIEW_JSON NEW_DIRECTORY
 * REVIEW_JSON is operator-owned, never sourced from the candidate. See docs/w92-review.md.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'

const dir='data/execution/offline-scoring/NEXT-TR-XBRL-RESTATEMENT-EVIDENCE-WHOLE92-001'
const pub=dir+'/public/',cat=dir+'/host/W92.catalog.json'
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'))
const hash=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex')
const save=(p,x)=>fs.writeFileSync(p,JSON.stringify(x,null,2),{flag:'wx'})
const [answer,review,out]=process.argv.slice(2).map(x=>path.resolve(x))
const documents=read(pub+'documents.json').documents
const documentTextHashes=Object.fromEntries(documents.map(d=>[d.id,hash(d.text.path)]))
for(const d of documents)assert.equal(d.text.sha256,documentTextHashes[d.id])
const j=read(review)
const bindings={answerSHA:hash(answer),catalogSHA:hash(cat),exactpublicSHA:{'task.json':hash(pub+'task.json'),'evaluation.json':hash(pub+'evaluation.json')},documentsManifestSHA:hash(pub+'documents.json'),documentTextHashes}
assert.deepEqual(j.bindings,bindings,'Review must bind this exact answer and public documents')
assert(j.reviewer?.trim())
const ids=read(cat).facts.map(f=>f.id)
assert.deepEqual(Object.keys(j.byFact).sort(),ids.sort())
for(const v of Object.values(j.byFact)){
 assert([true,false,null].includes(v.verdict) && v.evidence?.trim())
 if(v.verdict===false)assert(v.errorCategory?.trim())
}
assert(Array.isArray(j.businessErrors)&&Array.isArray(j.secondaryIssues))
fs.mkdirSync(out)
const grade=(...args)=>execFileSync(process.execPath,[dir+'/evaluate.mjs','--answer',answer,...args])
grade('--prepare','--output',out+'/capture')
const worldId=read(out+'/capture/artifact-capture-status.json').worldId
const file=out+'/review.json'
save(file,{sourceReview:{path:review,sha256:hash(review)},rows:[{...j,id:worldId}]})
const facts=Object.fromEntries(Object.entries(j.byFact).map(([k,v])=>[k,v.verdict]))
save(out+'/certificate.json',{
 worldId,caseId:'W92',reviewReceipt:{path:file,sha256:hash(file)},
 publicTaskSha256:bindings.exactpublicSHA['task.json'],publicEvaluationSha256:bindings.exactpublicSHA['evaluation.json'],
 publicDocumentsSha256:bindings.documentsManifestSHA,documentTextHashes,catalogSha256:bindings.catalogSHA,
 answerSha256:bindings.answerSHA,facts,
 errorKinds:Object.fromEntries(Object.entries(j.byFact).filter(([,v])=>v.verdict===false).map(([k,v])=>[k,v.errorCategory])),
 causeGroups:j.businessErrors,secondaryIssues:j.secondaryIssues
})
grade('--output',out+'/grade.json','--certificate',out+'/certificate.json')
console.log(JSON.stringify({worldId,score:read(out+'/grade.json').score}))
