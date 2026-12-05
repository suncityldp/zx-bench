/** Adapt an uploaded raw file to the existing frozen structured-contract evaluator. */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { createHash } from 'node:crypto';

const {values}=parseArgs({options:{scenario:{type:'string'},evaluator:{type:'string'},
  answer:{type:'string'},output:{type:'string'}}});
const scenario=JSON.parse(fs.readFileSync(values.scenario,'utf8').replace(/^\uFEFF/,''));
const bytes=fs.readFileSync(values.answer);
let text,decodeError;
try {text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);}
catch(error) {decodeError={class:error.name,message:error.message};}
let legacyResult=null;
if(!decodeError) {
  const {structuredContractV2Evaluator}=await import(pathToFileURL(values.evaluator).href);
  legacyResult=await structuredContractV2Evaluator.evaluate(scenario,text,{});
}
const unavailable=decodeError||legacyResult.environmentError;
const metrics=legacyResult?.structuredContractMetrics;
const diagnosticKind=decodeError?'file_decode':legacyResult.environmentError?'runtime':
  metrics?.syntaxValid===false?'format':metrics?.schemaValid===false?'schema':
  metrics?.contentValid===false?'content':null;
const result={sourceId:scenario.id,score:unavailable?null:legacyResult.totalScore,
  full:unavailable?null:legacyResult.totalScore===100,
  state:unavailable?'measurement_unknown':'normal_scored',diagnosticKind,
  answerSha256:createHash('sha256').update(bytes).digest('hex'),
  decodeError:decodeError??null,legacyResult,
  scorePolicy:'Original strict totalScore; legacy partialScore is not substituted.',
  newModelCalls:0};
fs.mkdirSync(path.dirname(values.output),{recursive:true});
fs.writeFileSync(values.output,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({score:result.score,full:result.full,diagnosticKind}));
