import type {FastifyInstance} from 'fastify';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
export async function registerGoCounterfactualRoutes(app:FastifyInstance,root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../../..')){
 for(const suffix of ['', '/list', '/export'])app.get('/api/go/additional-capture'+suffix,async(_req,reply)=>{
  try{const m=await import(pathToFileURL(path.join(root,'scripts/go-additional-delivery-view-v27.mjs')).href),data=await m.readAdditionalDelivery(root);if(suffix==='/export')reply.header('Content-Disposition','attachment; filename="go-additional-pilot-v27.json"');return {success:true,data};}
  catch{return reply.code(503).send({success:false,error:'GO_ADDITIONAL_NOT_VERIFIED'});}
 });
 for(const suffix of ['', '/list', '/export'])app.get('/api/go/assisted-planning'+suffix,async(_req,reply)=>{
  try{const m=await import(pathToFileURL(path.join(root,'scripts/go-assisted-delivery-view-v26.mjs')).href),data=await m.readAssistedDelivery(root);if(suffix==='/export')reply.header('Content-Disposition','attachment; filename="go-assisted-budget-v26.json"');return {success:true,data};}
  catch{return reply.code(503).send({success:false,error:'GO_ASSISTED_NOT_VERIFIED'});}
 });
 for(const suffix of ['', '/export'])app.get('/api/go/transition-patch'+suffix,async(_req,reply)=>{
  try{const m=await import(pathToFileURL(path.join(root,'scripts/go-transition-patch-public-view-v22.mjs')).href),data=await m.readPatchView(root);if(suffix)reply.header('Content-Disposition','attachment; filename="go-transition-patch-v22.json"');return {success:true,data};}
  catch{return reply.code(503).send({success:false,error:'GO_PATCH_NOT_VERIFIED'});}
 });
 for(const suffix of ['', '/export'])app.get('/api/go/transition-diagnostic'+suffix,async(_req,reply)=>{
  try{const m=await import(pathToFileURL(path.join(root,'scripts/go-transition-public-view-v21.mjs')).href),data=await m.readTransitionView(root);if(suffix)reply.header('Content-Disposition','attachment; filename="go-transition-v21.json"');return {success:true,data};}
  catch{return reply.code(503).send({success:false,error:'GO_TRANSITION_NOT_VERIFIED'});}
 });
 for(const [endpoint,version] of [['counterfactual','v17'],['counterfactual-schema','v18']]){
 const view=async()=>{const m=await import(pathToFileURL(path.join(root,`scripts/go-counterfactual-public-view-${version}.mjs`)).href);return m.readCounterfactualView(root);};
 for(const suffix of ['', '/export'])app.get('/api/go/'+endpoint+suffix,async(_req,reply)=>{
  try{const data=await view();if(suffix)reply.header('Content-Disposition',`attachment; filename="go-counterfactual-${version}.json"`);return {success:true,data};}
  catch{return reply.code(503).send({success:false,error:'GO_COUNTERFACTUAL_NOT_VERIFIED'});}
 });
 }
 for(const suffix of ['', '/export'])app.get('/api/go/depth-diagnostic'+suffix,async(_req,reply)=>{
  try{const m=await import(pathToFileURL(path.join(root,'scripts/go-depth-public-view-v19.mjs')).href),data=await m.readDepthView(root);if(suffix)reply.header('Content-Disposition','attachment; filename="go-depth-v19.json"');return {success:true,data};}
  catch{return reply.code(503).send({success:false,error:'GO_DEPTH_NOT_VERIFIED'});}
 });
 for(const suffix of ['', '/export'])app.get('/api/go/depth-aligned'+suffix,async(_req,reply)=>{
  try{const m=await import(pathToFileURL(path.join(root,'scripts/go-depth-public-view-v20.mjs')).href),data=await m.readDepthView(root);if(suffix)reply.header('Content-Disposition','attachment; filename="go-depth-v20.json"');return {success:true,data};}
  catch{return reply.code(503).send({success:false,error:'GO_DEPTH_ALIGNED_NOT_VERIFIED'});}
 });
}
