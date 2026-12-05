import fs from 'node:fs';
const [contractFile,answerFile,outputFile]=process.argv.slice(2),contract=JSON.parse(fs.readFileSync(contractFile,'utf8'));
let text=fs.readFileSync(answerFile,'utf8').replace(/^\uFEFF/,'').trim(),data,parseError=null;
const fence=text.match(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i);if(fence)text=fence[1];
try{data=JSON.parse(text);}catch(error){parseError=error.message;}
const object=x=>x&&typeof x==='object'&&!Array.isArray(x),keys=(x,list)=>object(x)&&Object.keys(x).length===list.length&&list.every(k=>Object.hasOwn(x,k));
const setEqual=(a,b)=>Array.isArray(a)&&a.every(x=>typeof x==='string')&&JSON.stringify([...new Set(a)].sort())===JSON.stringify([...b].sort());
const observed=!parseError&&object(data)&&Array.isArray(data.requests),cases=[];
let format=!!observed&&keys(data,['case','requests','final']);
function fields(prefix,value,target){
 let valid=keys(value,Object.keys(target));
 for(const [field,expected] of Object.entries(target)){
  const actual=value?.[field],array=Array.isArray(expected),passed=array?setEqual(actual,expected):actual===expected;
  cases.push({id:prefix+'.'+field,passed,actual:actual??null});
  if(array)valid&&=Array.isArray(actual)&&actual.every(x=>typeof x==='string')&&new Set(actual).size===actual.length&&JSON.stringify(actual)===JSON.stringify([...actual].sort());
  else if(expected===null)valid&&=actual===null||(field.endsWith('_revision')?Number.isInteger(actual):typeof actual==='string');
  else valid&&=typeof actual===typeof expected&&(typeof expected!=='number'||Number.isInteger(actual));
 }
 return valid;
}
if(observed){
 format&&=data.requests.length===contract.expected.requests.length;
 format=fields('case',data.case,contract.expected.case)&&format;
 for(const [i,target] of contract.expected.requests.entries()){
  const matches=data.requests.filter(x=>x?.request===target.request),value=matches.length===1?matches[0]:null;
  format=fields(target.request,value,target)&&format;format&&=data.requests[i]===value;
 }
 format=fields('final',data.final,contract.expected.final)&&format;
}
const passed=cases.filter(x=>x.passed).length,businessScore=observed?100*passed/contract.totalBusinessChecks:null,score=observed?contract.businessPoints*businessScore/100+(format?contract.formatPoints:0):null;
fs.writeFileSync(outputFile,JSON.stringify({state:observed?'normal_scored':'unknown_unparseable_answer',score,businessScore,businessFull:observed?passed===contract.totalBusinessChecks:null,businessObserved:!!observed,
 parseSucceeded:!!observed,formatOnlyNonFull:observed&&businessScore===100&&score<100,formatValid:format,parseError,cases,totalBusinessChecks:contract.totalBusinessChecks,
 legacyResult:{formatParseSuccess:!!observed},measurement:'New41-check complaint/customer/commit-bound compensation extraction, business90/carrier10. Old qualified PostgreSQL packets reused read-only; new source fields and projection measured separately. Actual client statements, own writes, observed notices and final ledger not conflated; no repair-essay or old score transfer.',
 newModelCalls:0,oldAnswersReplayedOrRegraded:0,APIJudge:0},null,2)+'\n',{flag:'wx'});
