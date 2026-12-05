import fs from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(new URL('../../../../packages/core/package.json',import.meta.url));
const Ajv2020=require('ajv/dist/2020').default,addFormats=require('ajv-formats').default;
const [contractFile,answerFile,outputFile]=process.argv.slice(2);
const contract=JSON.parse(fs.readFileSync(contractFile,'utf8'));
let text=fs.readFileSync(answerFile,'utf8').replace(/^\uFEFF/,'').trim();
const fence=text.match(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i);if(fence)text=fence[1];
let schema,parseError=null,compileError=null,validate;
try{schema=JSON.parse(text);}catch(error){parseError=error.message;}
if(!parseError){
 try{const ajv=new Ajv2020({strict:false,allErrors:true,validateFormats:true,allowUnionTypes:false});addFormats(ajv);validate=ajv.compile(schema);}
 catch(error){compileError=error.message;}
}
const facts=[];
if(validate){
 const metadata=schema!==null&&typeof schema==='object'&&!Array.isArray(schema)&&contract.metadataRequired.every(k=>Object.hasOwn(schema,k))&&schema.$schema==='https://json-schema.org/draft/2020-12/schema'&&['$id','title','description'].every(k=>typeof schema[k]==='string'&&schema[k].length>0)&&schema.$defs&&Object.hasOwn(schema.$defs,'User');
 facts.push({id:'resource_metadata',kind:'format',passed:!!metadata,description:'声明所需资源元数据和User定义，不固定说明文本'});
 // Reference names are public requirements, while schema layout and key order are not.
 const hasUserRef=value=>value!==null&&typeof value==='object'&&(value.$ref==='#/$defs/User'||Object.values(value).some(hasUserRef));
 facts.push({id:'user_reuse',kind:'format',passed:hasUserRef(schema),description:'使用$defs/User复用对象定义'});
 for(const group of contract.groups){
  const observations=group.observations.map(({instance,expected})=>{const actual=!!validate(instance);return {expected,actual,passed:actual===expected,errors:actual===expected?[]:structuredClone(validate.errors??[])};});
  facts.push({id:group.id,kind:'business',passed:observations.every(x=>x.passed),description:group.description,observations});
 }
}
const business=facts.filter(x=>x.kind==='business'),observed=!!validate;
const businessScore=observed?100*business.filter(x=>x.passed).length/business.length:null;
const score=observed?100*facts.filter(x=>x.passed).length/facts.length:null;
const result={state:observed?'normal_scored':'unknown_invalid_schema',score,businessScore,businessFull:observed?business.every(x=>x.passed):null,
 businessObserved:observed,parseSucceeded:!parseError,formatOnlyNonFull:observed&&business.every(x=>x.passed)&&score<100,
 facts,parseError,compileError,measurement:'Finite public Ticket/User contract observations on submitted draft2020-12 schema; no schema-text equality.',
 legacyResult:{formatParseSuccess:!parseError},newModelCalls:0,APIJudge:0};
fs.writeFileSync(outputFile,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
