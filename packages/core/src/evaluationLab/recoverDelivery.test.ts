import {describe,expect,it} from 'vitest'
import {recoverDelivery,deliveryFailure} from './recoverDelivery.js'

describe('detached delivery evidence',()=>{
 it('unwraps a single complete portfolio without inventing a closing JSON brace',()=>{
  const get=(s:string)=>recoverDelivery('NEXT-O803-RM-CN-004',s,'unresolved_portfolio')
  expect(get('```json\n{"cash":"1/2"}')).toBe('{"cash":"1/2"}')
  expect(get('```json\n{"cash":1')).toBeUndefined()
  expect(get('```json\n{} {}')).toBeUndefined()
 })
 it('requires explicit matching language annotations on title literals',()=>{
  const title='https://records.example/vocab/core#title'
  const get=(v:unknown)=>recoverDelivery('NEXT-SO-LINKED-ARCHIVE-DATASET-WHOLE105-001',JSON.stringify({expanded:[{[title]:{en:v}}]}),'delivery_unknown')
  const item={'@language':'en','@value':'hello'}
  expect(JSON.parse(get(item)!).expanded[0][title]).toEqual([item])
  expect(get({...item,'@language':'fr'})).toBeUndefined()
  expect(get({...item,extra:1})).toBeUndefined()
  expect(get('hello')).toBeUndefined()
 })
 it('rejects competing submissions and recovers one fenced report',()=>{
  const reply='## 报告\n\n```json\n{"completed":[]}\n```\n说明'
  const recover=(s:string)=>recoverDelivery('NEXT-O803-IF-CN-021',s,'answer_unknown')
  expect(recover(reply)).toBe('{"completed":[]}')
  expect(recover(reply+reply)).toBeUndefined()
  expect(recover(reply+'\n{}')).toBeUndefined()
  expect(recoverDelivery('other',reply,'answer_unknown')).toBeUndefined()
 })
 it('does not infer missing data or overwrite existing fields',()=>{
  const id='NEXT-HR-DIMENSION-REDUCTION-CITATION-WHOLE59-001'
  const row={title:'a',year:2000,author:[],doi:null,venue:'b'}
  const wrap=(x:unknown)=>recoverDelivery(id,JSON.stringify({citations:[x]}),'partial_unknown')
  expect(JSON.parse(wrap(row)!).citations[0].knownFields).toEqual(row)
  expect(wrap({...row,knownFields:{}})).toBeUndefined()
  expect(wrap({title:'a'})).toBeUndefined()
 })
 it('retains only independent, unambiguous ticket values',()=>{
  const id='NEXT-O803-DE-CN-012'
  expect(recoverDelivery(id,'{"T1":{"a":1},"T2":{"a":null"}}','carrier_unknown')).toBe('{"T1":{"a":1},"T2":null}')
  expect(recoverDelivery(id,'{"T1":{"a":1},"T1":{"a":2}}','carrier_unknown')).toBeUndefined()
 })
 it('distinguishes validator errors from invalid submissions',()=>{
  const id='NEXT-O803-SO-CN-035'
  const g={state:'unknown_invalid_schema',compileError:'src-resolve.4.1: unresolved type'}
  expect(deliveryFailure(id,'',g)).toBe(true)
  expect(deliveryFailure(id,'',{...g,infrastructureError:'unavailable'})).toBe(false)
  expect(deliveryFailure(id,'',{...g,compileError:'process error'})).toBe(false)
  expect(deliveryFailure(id,'',{...g,score:42})).toBe(false)
 })
 it('keeps intact tuple pairs without guessing a missing pair',()=>{
  const id='NEXT-SO-TUPLE-COVERAGE-DIAGNOSTIC-WHOLE103-001'
  expect(recoverDelivery(id,'{"errors":[["/a","type"]}]}','delivery_unknown')).toBe('{"errors":[["/a","type"]]}')
  expect(recoverDelivery(id,'{"errors":[["/a"]}]}','delivery_unknown')).toBeUndefined()
 })
})

it('keeps complete decision rows without supplying missing values',()=>{
 const s='{F01:"pool",F02:"split"}'
 expect(recoverDelivery('NEXT-O803-RM-CN-006',s,'carrier_unknown')).toBe('{"F01":"pool","F02":"split"}')
 expect(recoverDelivery('NEXT-O803-RM-CN-006',s.replace('F02','F01'),'carrier_unknown')).toBeUndefined()
 const raw='{"original":{"observed":true}}\n理由要点：说明'
 expect(recoverDelivery('NEXT-O803-SA-CN-012',raw,'answer_unparsed')).toBe(raw.split('\n')[0])
})
