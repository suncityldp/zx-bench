import type { FastifyInstance } from 'fastify';
import { registerOfficeAutomationRoutes, type OfficeAutomation } from './automation.js';
import { OfficeWorkflow, OfficeWorkflowError } from './workflow.js';
import {officeFileResults,type FileSuite} from './file-results.js';
import { officeWorkflowReport, officeWorkflowReportHTML } from './workflow-report.js';

const text={type:'string',minLength:1,maxLength:2000};
const id={type:'string',pattern:'^[a-f0-9]{32}$'};
const body=(properties:Record<string,unknown>,required=Object.keys(properties))=>({type:'object',additionalProperties:false,required,properties});
const params={type:'object',required:['id'],properties:{id}};
const sha={type:'string',pattern:'^[a-f0-9]{64}$'};
const references={type:'array',maxItems:64,uniqueItems:true,items:id};
const textList={type:'array',minItems:1,maxItems:16,items:text};
const issue=body({category:{enum:['product','execution-environment','adapter','scorer','task-library','undetermined']},
  status:{enum:['observed','supported','confirmed','unresolved']},observed:text,expected:text,hypothesis:text,
  alternatives:textList,unknowns:textList,nextAction:text,repairStatus:text,
  confirmation:body({observation:text,evidenceIds:references})},
  ['category','status','observed','expected','hypothesis','alternatives','unknowns','nextAction','repairStatus']);
const reviewRequirement=body({requirementId:text,decision:{enum:['pass','fail','review_required','unmeasured']},
  method:{enum:['artifact-inspection','native-application','input-protection-observation']},summary:text,scope:text,
  evidenceIds:references,issue},['requirementId','decision','method','summary','scope','evidenceIds']);
function unexpected(schema:any,value:any):boolean {
  if(!value||typeof value!=='object')return false;
  if(Array.isArray(value))return !!schema?.items&&value.some(item=>unexpected(schema.items,item));
  if(!schema?.properties)return false;
  return Object.keys(value).some(key=>!Object.hasOwn(schema.properties,key)||unexpected(schema.properties[key],value[key]));
}
export async function registerOfficeWorkflowRoutes(app:FastifyInstance, workflow=new OfficeWorkflow(), automation?:OfficeAutomation) {
  // Scoped binary parser; do not change upload parsing for other application routes.
  await app.register(async scope=>{
    scope.addContentTypeParser('application/octet-stream',{parseAs:'buffer',bodyLimit:16*1024*1024},(_req,data,done)=>done(null,data));
    scope.addHook('onRequest',async(req,reply)=>{
      reply.header('Cache-Control','no-store');reply.header('X-Content-Type-Options','nosniff');
      if(req.method==='GET')return;
      let sameOrigin=true;
      if(req.headers.origin){
        try {const origin=new URL(req.headers.origin);sameOrigin=origin.host===req.headers.host&&['http:','https:'].includes(origin.protocol);}
        catch{sameOrigin=false;}
      }
      if(req.headers['x-zxbench-office-action']!=='1'||req.headers['sec-fetch-site']==='cross-site'||!sameOrigin)
        return reply.code(403).send({success:false,error:'OFFICE_WORKFLOW_ACTION_DENIED'});
    });
    // Fastify's default AJV removes additional properties. Reject unknown intent
    // before AJV can silently strip formal mode, executable or path arguments.
    scope.addHook('preValidation',async(req,reply)=>{
      const schema=req.routeOptions.schema?.body as {properties?:Record<string,unknown>}|undefined;
      if(schema?.properties&&req.body&&typeof req.body==='object'&&!Buffer.isBuffer(req.body)){
        if(unexpected(schema,req.body))
          return reply.code(400).send({success:false,error:'OFFICE_WORKFLOW_BAD_REQUEST'});
      }
    });
    if (automation) registerOfficeAutomationRoutes(scope, automation);
    const handle=async(reply:any,action:string,data:unknown={})=>{
      try{return {success:true,data:await workflow.call(action,data)};}
      catch(error){
        const code=error instanceof OfficeWorkflowError?error.code:'OFFICE_WORKFLOW_UNAVAILABLE';
        const status=code.endsWith('NOT_FOUND')?404:code.endsWith('BAD_REQUEST')?400:code.endsWith('SIZE_LIMIT')?413:
          ['OFFICE_WORKFLOW_UNAVAILABLE','OFFICE_WORKFLOW_TIMEOUT'].includes(code)?503:409;
        return reply.code(status).send({success:false,error:code});
      }
    };
    scope.get('/api/office/workflow',async(_req,reply)=>handle(reply,'catalog'));
    scope.get<{Querystring:{suite?:FileSuite}}>('/api/office/file-results',{
      schema:{querystring:body({suite:{enum:['v1','v2','formal','formal-1.1','formal-1.1.1','formal-1.2','formal-2.0','formal-2.1','formal-2.1.1','formal-2.1.2','formal-2.1.3']}},[])},
    },async(req,reply)=>{
      const data=await officeFileResults(id=>workflow.call('get',{id}),req.query.suite);
      if(!data)return reply.code(503).send({success:false,error:'OFFICE_RESOURCES_NOT_INSTALLED'});
      return {success:true,data};
    });
    scope.get('/api/office/runs',async(_req,reply)=>handle(reply,'list'));
    scope.get<{Querystring:{format?:'json'|'html'}}>('/api/office/workflow-report',{
      schema:{querystring:body({format:{enum:['json','html']}},[])},
    },async(req,reply)=>{
      const records=await handle(reply,'list');
      if(!records.success)return records;
      const report=officeWorkflowReport(records.data),format=req.query.format??'html';
      reply.header('Content-Disposition',`attachment; filename="zxbench-office-records.${format}"`);
      if(format==='html')return reply.header('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'")
        .type('text/html; charset=utf-8').send(officeWorkflowReportHTML(report));
      return reply.type('application/json; charset=utf-8').send(report);
    });
    scope.post('/api/office/runs',{schema:{body:body({caseId:text,product:text,environmentId:text,
      idempotencyKey:{type:'string',pattern:'^[A-Za-z0-9_-]{16,100}$'}})}},async(req,reply)=>handle(reply,'create',req.body));
    scope.get<{Params:{id:string}}>('/api/office/runs/:id',{schema:{params}},async(req,reply)=>handle(reply,'get',req.params));
    scope.post<{Params:{id:string};Body:{name:string;artifactSha256:string}}>('/api/office/runs/:id/native-inspection',{
      schema:{params,body:body({name:{type:'string',minLength:1,maxLength:180},artifactSha256:sha})},
    },async(req,reply)=>handle(reply,'native-inspection',{...req.body,id:req.params.id}));
    scope.get<{Params:{id:string}}>('/api/office/runs/:id/packet',{schema:{params}},async(req,reply)=>{
      try {
        const file=await workflow.call('packet',req.params);
        reply.header('Content-Disposition','attachment; filename="public-materials.zip"');
        reply.header('X-Evidence-SHA256',file.sha256);
        return reply.type('application/octet-stream').send(Buffer.from(file.base64,'base64'));
      }catch(error){return reply.code(error instanceof OfficeWorkflowError&&error.code.endsWith('NOT_FOUND')?404:409)
        .send({success:false,error:'OFFICE_WORKFLOW_EVIDENCE_INVALID'});}
    });
    for(const [url,action,properties] of [
      ['/api/office/runs/:id/delivery/:name','delivery-file',{id,name:{type:'string',minLength:1,maxLength:180}}],
      ['/api/office/runs/:id/review-evidence/:evidenceId','review-file',{id,evidenceId:id}],
    ] as const){
      scope.get<{Params:Record<string,string>}>(url,{schema:{params:body(properties)}},async(req,reply)=>{
        try {
          const file=await workflow.call(action,req.params);
          reply.header('Content-Disposition',`attachment; filename="office-file"; filename*=UTF-8''${encodeURIComponent(file.name)}`);
          reply.header('X-Evidence-SHA256',file.sha256);
          return reply.type('application/octet-stream').send(Buffer.from(file.base64,'base64'));
        }catch(error){const code=error instanceof OfficeWorkflowError?error.code:'OFFICE_WORKFLOW_UNAVAILABLE';
          return reply.code(code.endsWith('NOT_FOUND')?404:409).send({success:false,error:code});}
      });
    }
    scope.post<{Params:{id:string};Body:Record<string,unknown>}>('/api/office/runs/:id/reviews',{
      schema:{params,body:body({reviewer:{type:'string',minLength:1,maxLength:120},
        idempotencyKey:{type:'string',pattern:'^[A-Za-z0-9_-]{16,100}$'},expectedReviewId:{anyOf:[id,{type:'null'}]},
        receiptSha256:sha,evaluationSha256:sha,artifactSha256:sha,
        requirements:{type:'array',minItems:1,maxItems:32,items:reviewRequirement}})},
    },async(req,reply)=>handle(reply,'review',{...req.body,id:req.params.id}));
    scope.put<{Params:{id:string;name:string}}>('/api/office/runs/:id/review-evidence/:name',{
      bodyLimit:16*1024*1024,schema:{params:body({id,name:{type:'string',minLength:1,maxLength:180}})},
    },async(req,reply)=>{
      if(!Buffer.isBuffer(req.body))return reply.code(400).send({success:false,error:'OFFICE_WORKFLOW_BAD_REQUEST'});
      return handle(reply,'review-upload',{...req.params,base64:req.body.toString('base64')});
    });
    for(const [action,properties] of Object.entries({
      start:{submittedInClient:{const:true},observation:text},
      event:{event:{enum:['permission_requested','permission_resolved','dependency_setup_started','dependency_setup_finished','operator_intervention','environment_error']},detail:text},
      abandon:{clientStopped:{type:'boolean'},observation:text},
      seal:{completionAttested:{const:true},artifact:{type:'string',minLength:1,maxLength:180},observation:text},
    })){
      scope.post<{Params:{id:string};Body:Record<string,unknown>}>(`/api/office/runs/:id/${action}`,
        {schema:{params,body:body(properties,action==='abandon'?['observation']:Object.keys(properties))}},
        async(req,reply)=>handle(reply,action,{...req.body,id:req.params.id}));
    }
    scope.put<{Params:{id:string;name:string}}>('/api/office/runs/:id/files/:name',{
      bodyLimit:16*1024*1024,
      schema:{params:{type:'object',required:['id','name'],properties:{id,name:{type:'string',minLength:1,maxLength:180}}}},
    },async(req,reply)=>{
      if(!Buffer.isBuffer(req.body))return reply.code(400).send({success:false,error:'OFFICE_WORKFLOW_BAD_REQUEST'});
      return handle(reply,'upload',{...req.params,base64:req.body.toString('base64')});
    });
    scope.put<{Params:{id:string;phase:string;name:string}}>('/api/office/runs/:id/input-observations/:phase/:name',{
      bodyLimit:16*1024*1024,
      schema:{params:body({id,phase:{enum:['before','after']},name:{type:'string',minLength:1,maxLength:180}})},
    },async(req,reply)=>{
      if(!Buffer.isBuffer(req.body)||req.headers['x-zxbench-input-selection']!=='actual-client-input')
        return reply.code(400).send({success:false,error:'OFFICE_WORKFLOW_BAD_REQUEST'});
      return handle(reply,'input-observation',{...req.params,base64:req.body.toString('base64'),actualClientInputAttested:true});
    });
  });
}
