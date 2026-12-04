export interface ObservationIdentity {id:string;familyId:string}
export interface PairedScreenObservation {
 modelId:string;sourceId:string;attempt:number;
 oldMeasured:boolean|null;newMeasured:boolean|null;oldFull:boolean|null;newFull:boolean|null;
}
/** Descriptive engineering estimands only. Never writes a difficulty profile,
 * certifies independent gold, or replaces an unsuccessful first attempt. */
export function summarizePairedFamilyScreen(models:ObservationIdentity[],sources:ObservationIdentity[],rows:PairedScreenObservation[]){
 const valid=(s:string)=>typeof s==='string'&&s.trim().length>0;
 if(!models.length||!sources.length||[models,sources].some(items=>new Set(items.map(x=>x.id)).size!==items.length||items.some(x=>!valid(x.id)||!valid(x.familyId))))throw Error('SCREEN_IDENTITIES');
 const modelMap=new Map(models.map(m=>[m.id,m])),sourceMap=new Map(sources.map(s=>[s.id,s]));
 const seen=new Set<string>();
 for(const r of rows){
  if(!modelMap.has(r.modelId)||!sourceMap.has(r.sourceId)||!Number.isInteger(r.attempt)||r.attempt<1)throw Error('SCREEN_ROW_IDENTITY');
  const key=JSON.stringify([r.modelId,r.sourceId,r.attempt]);if(seen.has(key))throw Error('SCREEN_DUPLICATE_ATTEMPT');seen.add(key);
  for(const [measured,full]of [[r.oldMeasured,r.oldFull],[r.newMeasured,r.newFull]]){
   if(![true,false,null].includes(measured)||![true,false,null].includes(full)||measured===true&&typeof full!=='boolean')throw Error('SCREEN_MEASUREMENT_STATE');
  }
 }
 const primary=rows.filter(r=>r.attempt===1),paired=primary.filter(r=>r.oldMeasured===true&&r.newMeasured===true);
 const primaryMap=new Map(paired.map(r=>[JSON.stringify([r.modelId,r.sourceId]),r]));
 const modelFamilies=[...new Set(models.map(m=>m.familyId))],sourceFamilies=[...new Set(sources.map(s=>s.familyId))];
 const cells=models.flatMap(m=>sourceFamilies.map(familyId=>{
  const members=sources.filter(s=>s.familyId===familyId);
  const found=members.map(s=>primaryMap.get(JSON.stringify([m.id,s.id])));
  const complete=found.every(Boolean);
  return{modelId:m.id,modelFamilyId:m.familyId,sourceFamilyId:familyId,sourceCount:members.length,complete,
   oldMean:complete?found.reduce((n,r)=>n+Number(r!.oldFull),0)/members.length:null,
   newMean:complete?found.reduce((n,r)=>n+Number(r!.newFull),0)/members.length:null};
 }));
 const completeGrid=paired.length===models.length*sources.length;
 const mean=(a:number[])=>a.reduce((n,v)=>n+v,0)/a.length;
 const byModelFamily=modelFamilies.map(familyId=>{
  const configs=models.filter(m=>m.familyId===familyId);
  const average=(key:'oldMean'|'newMean')=>completeGrid?mean(configs.map(m=>mean(cells.filter(c=>c.modelId===m.id).map(c=>c[key]!)))):null;
  return{familyId,configurationCount:configs.length,oldMean:average('oldMean'),newMean:average('newMean')};
 });
 return{version:1,scope:'engineering_diagnostic_not_formal_calibration' as const,
  configurationCount:models.length,declaredModelFamilies:modelFamilies.length,taskSources:sources.length,sourceFamilies:sourceFamilies.length,
  primaryExpected:models.length*sources.length,primaryRecorded:primary.length,pairedMeasured:paired.length,
  missingOrUnpaired:models.length*sources.length-paired.length,additionalAttemptsRetained:rows.length-primary.length,
  rawObservedOldRate:paired.length?mean(paired.map(r=>Number(r.oldFull))):null,
  rawObservedNewRate:paired.length?mean(paired.map(r=>Number(r.newFull))):null,
  balancedOldMean:completeGrid?mean(byModelFamily.map(f=>f.oldMean!)):null,
  balancedNewMean:completeGrid?mean(byModelFamily.map(f=>f.newMean!)):null,
  weighting:'Equal model families; equal configurations within model family; equal source families; equal sources within source family',
  balancedRequiresCompleteFrozenGrid:true,cells,byModelFamily,
  empiricalDifficulty:null,effectiveIndependentDenominator:null,formalQualified:false,
  caveats:['Declared family maps are inputs, not proof of independent training or review','Observed rates are descriptive; no population/IRT inference','Attempt 1 remains primary; later attempts cannot replace it','Independent qualification, held-out panel and full protocol remain separately required']};
}
