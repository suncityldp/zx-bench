import {parentPort,workerData} from 'node:worker_threads';
import {GoArenaArchive} from './arenaArchive.js';
import {GoChallengeArchive} from './challengeArchive.js';
import {GoInstrumentedArchive} from './instrumentedArchive.js';
import {GoFrozenCalibrationArchive} from './frozenCalibrationArchive.js';
import {GoStrengthArchive} from './strengthArchive.js';
import {GoRenewalArchive} from './renewalArchive.js';
import {GoImprovementArchive} from './improvementArchive.js';
import {GoQwenComparisonArchive} from './qwenComparisonArchive.js';
import {GoMediumComparisonArchive} from './mediumComparisonArchive.js';
import {GoTacticalCalibrationArchive} from './tacticalCalibrationArchive.js';
const root=workerData.root,readers:any={arena:new GoArenaArchive(root),challenges:new GoChallengeArchive(root),
 episodes:new GoInstrumentedArchive(root),calibrations:new GoFrozenCalibrationArchive(root),strength:new GoStrengthArchive(root),renewal:new GoRenewalArchive(root),improvements:new GoImprovementArchive(root),qwen:new GoQwenComparisonArchive(root),medium:new GoMediumComparisonArchive(root),tactical:new GoTacticalCalibrationArchive(root)};
let queue=Promise.resolve();
parentPort?.on('message',m=>{
 queue=queue.then(async()=>{
  try{
   if(!Object.hasOwn(readers,m.kind)||!Number.isSafeInteger(m.id)||m.id<=0)throw Error('GO_ARCHIVE_OPERATION_INVALID');
   const reader=readers[m.kind];let data;
   if(m.operation==='list')data=await reader.list();
   else if(m.operation==='report'&&m.kind!=='arena'&&typeof m.archiveId==='string')data=await reader.report(m.archiveId);
   else if(m.operation==='game'&&m.kind==='arena'&&typeof m.archiveId==='string'&&Number.isSafeInteger(m.game))data=await reader.game(m.archiveId,m.game);
   else if(m.operation==='export'&&m.kind==='arena'&&typeof m.archiveId==='string')data=await reader.export(m.archiveId);
   else throw Error('GO_ARCHIVE_OPERATION_INVALID');
   parentPort?.postMessage({id:m.id,ok:true,data});
  }catch(e){const raw=(e as {code?:string}).code,code=/^GO_[A-Z0-9_]+$/.test(raw??'')?raw:'GO_ARCHIVE_VERIFICATION_FAILED';parentPort?.postMessage({id:m.id,ok:false,code});}
 });
});
