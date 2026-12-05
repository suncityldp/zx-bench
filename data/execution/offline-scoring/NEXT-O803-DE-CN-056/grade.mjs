import fs from 'node:fs';
const [contractFile,answerFile,outputFile]=process.argv.slice(2),contract=JSON.parse(fs.readFileSync(contractFile,'utf8'));
let text=fs.readFileSync(answerFile,'utf8').replace(/^\uFEFF/,'').trim(),data,parseError=null;
const fence=text.match(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i);if(fence)text=fence[1];
try{data=JSON.parse(text);}catch(error){parseError=error.message;}
const observed=!parseError&&data&&typeof data==='object'&&!Array.isArray(data)&&Array.isArray(data.deliveries),cases=[];
const sameSet=(a,b)=>Array.isArray(a)&&a.every(x=>typeof x==='string')&&JSON.stringify([...new Set(a)].sort())===JSON.stringify([...b].sort());
const keys=(x,expected)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===expected.length&&expected.every(k=>Object.hasOwn(x,k));
let format=!!observed&&keys(data,['deliveries'])&&data.deliveries.length===contract.requests.length;
if(observed)for(const [i,target] of contract.expected.deliveries.entries()){
 const matches=data.deliveries.filter(x=>x?.request===target.request),row=matches.length===1?matches[0]:null;
 const sourceIdsCorrect=sameSet(row?.sourceIds,target.sourceIds);
 cases.push({id:target.request+'.sourceIds',passed:sourceIdsCorrect,observed:row?.sourceIds??null});
 let rowFormat=keys(row,['request','sourceIds','rows'])&&data.deliveries[i]===row&&Array.isArray(row?.sourceIds)&&row.sourceIds.every(x=>typeof x==='string')&&new Set(row.sourceIds).size===row.sourceIds.length&&JSON.stringify(row.sourceIds)===JSON.stringify([...row.sourceIds].sort())&&Array.isArray(row.rows)&&row.rows.length===contract.ticketIds.length;
 for(const [j,ticket] of target.rows.entries()){
  const candidates=Array.isArray(row?.rows)?row.rows.filter(x=>x?.ticket_id===ticket.ticket_id):[],value=candidates.length===1?candidates[0]:null;
  for(const field of contract.fields)cases.push({id:target.request+'.'+ticket.ticket_id+'.'+field,passed:!!value&&value[field]===ticket[field],observed:value?.[field]??null});
  rowFormat&&=keys(value,contract.fields)&&row.rows[j]===value&&['ticket_id','customer','issue'].every(k=>typeof value[k]==='string')&&['severity','status','source_id'].every(k=>value[k]===null||typeof value[k]==='string');
 }
 format&&=rowFormat;
}
const passed=cases.filter(x=>x.passed).length,businessScore=observed?100*passed/contract.totalBusinessChecks:null,score=observed?contract.businessPoints*businessScore/100+(format?contract.formatPoints:0):null;
fs.writeFileSync(outputFile,JSON.stringify({state:observed?'normal_scored':'unknown_unparseable_answer',score,businessScore,businessFull:observed?passed===contract.totalBusinessChecks:null,businessObserved:!!observed,
 parseSucceeded:!!observed,formatOnlyNonFull:observed&&businessScore===100&&score<100,formatValid:format,parseError,cases,totalBusinessChecks:contract.totalBusinessChecks,
 legacyResult:{formatParseSuccess:!!observed},measurement:'New coherent six-endpoint trusted-ticket extraction: actual source-id sets plus original ticket/customer/issue/severity/status and source binding. Old qualified SQL/native facts reused without execution, new endpoint projection/customer fields measured independently, business90/carrier10. No old score transfer or proof gate.',
 newModelCalls:0,oldAnswersReplayedOrRegraded:0,APIJudge:0},null,2)+'\n',{flag:'wx'});
