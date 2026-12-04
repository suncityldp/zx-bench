import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { generateGoDevelopmentCorpus,goDevelopmentStateGold,summarizeGoDevelopmentCorpus,runGoCorpusAudit,
  verifyGoCorpusAudit,KataGoClient,GO_CORPUS_AUDIT_VERSION,GO_CORPUS_EXTENDED_AUDIT_VERSION } from '../packages/core/dist/index.js';
import { goEvidenceHash } from '../packages/core/dist/go/katagoProtocol.js';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const pack=contracts=>({schemaVersion:1,track:'dsr_go_experimental',purpose:'public-development',contracts});

export async function verifyGoDevelopmentBundle(directory){
  directory=path.resolve(directory);const read=async(name)=>JSON.parse(await fs.readFile(path.join(directory,name),'utf8'));
  const manifest=await read('bundle.json'),{bundleHash,...content}=manifest;
  if(manifest.schemaVersion!==1||manifest.purpose!=='go-development-candidate-bundle'||manifest.candidateAPICalls!==0
    ||manifest.referenceCalibrated!==false||goEvidenceHash(content)!==bundleHash)throw Error('Bundle identity mismatch');
  const names=manifest.files.map(f=>f.path);if(new Set(names).size!==names.length)throw Error('Duplicate bundle file');
  const actual=[];
  const scan=async(relative)=>{
    const entries=await fs.readdir(path.join(directory,relative),{withFileTypes:true});
    for(const entry of entries){if(entry.isSymbolicLink())throw Error('Invalid bundle symlink');
      const name=relative?`${relative}/${entry.name}`:entry.name;
      if(entry.isDirectory())await scan(name);else if(entry.isFile()&&entry.name.endsWith('.json')&&name!=='bundle.json')actual.push(name);
    }
  };
  await scan('');if(goEvidenceHash(actual.sort())!==goEvidenceHash([...names].sort()))throw Error('Bundle inventory disagrees with disk');
  for(const file of manifest.files){
    if(!/^(public|reference)\/[a-zA-Z0-9_./-]+\.json$/.test(file.path)||file.path.includes('..'))throw Error('Invalid bundle path');
    const target=path.join(directory,file.path),stat=await fs.lstat(target);if(!stat.isFile()||stat.isSymbolicLink())throw Error('Invalid bundle file');
    const bytes=await fs.readFile(target);if(bytes.length!==file.bytes||sha(bytes)!==file.sha256)throw Error(`Bundle file changed: ${file.path}`);
  }
  const corpus=await read('public/corpus.json'),expected=generateGoDevelopmentCorpus(corpus.seed,corpus.generatorVersion);
  if(goEvidenceHash(corpus)!==goEvidenceHash(expected)||manifest.corpusHash!==corpus.corpusHash)throw Error('Corpus cannot be reproduced');
  if(goEvidenceHash(await read('reference/state-gold.json'))!==goEvidenceHash(goDevelopmentStateGold()))throw Error('Authored state gold changed');
  const audit=verifyGoCorpusAudit(corpus,await read('reference/audit.json'));
  if(manifest.auditHash!==audit.auditHash)throw Error('Audit binding mismatch');
  const bases=corpus.entries.filter(e=>e.condition==='base'),single=bases.filter(e=>e.contract.task.kind!=='short_episode');
  if(goEvidenceHash(await read('public/candidate-single-step.pack.json'))!==goEvidenceHash(pack(single.map(e=>e.contract))))throw Error('Candidate pack changed');
  const qualified=single.filter(e=>audit.summary.eligibleMotherIds.includes(e.motherId));
  if(goEvidenceHash(await read('public/qualified-single-step.pack.json'))!==goEvidenceHash(pack(qualified.map(e=>e.contract))))throw Error('Qualified pack changed');
  for(const e of bases.filter(e=>e.contract.task.kind==='short_episode'))if(goEvidenceHash(await read(`public/episodes/${e.motherId}.contract.json`))!==e.contractHash)throw Error('Episode export changed');
  const required=['public/corpus.json','public/candidate-single-step.pack.json','public/qualified-single-step.pack.json',
    'reference/state-gold.json','reference/audit.json','reference/engine-cleanup.json',...bases.filter(e=>e.contract.task.kind==='short_episode').map(e=>`public/episodes/${e.motherId}.contract.json`)];
  if(goEvidenceHash([...names].sort())!==goEvidenceHash(required.sort()))throw Error('Incomplete bundle inventory');
  const cleanup=await read('reference/engine-cleanup.json');
  if(audit.engineIdentity&&(!cleanup.closed||cleanup.pending!==0||cleanup.inFlight!==0))throw Error('Engine lifecycle incomplete');
  return {corpus,audit,bundleHash,summary:summarizeGoDevelopmentCorpus(corpus)};
}
export async function createGoDevelopmentBundle(options){
  const directory=path.resolve(options.directory);
  try{await fs.access(directory);throw Error('Refusing to overwrite a corpus directory');}catch(error){if(error.code!=='ENOENT')throw error;}
  if(options.auditVersion!==undefined&&![GO_CORPUS_AUDIT_VERSION,GO_CORPUS_EXTENDED_AUDIT_VERSION].includes(options.auditVersion))throw Error('Unsupported audit version');
  const corpus=generateGoDevelopmentCorpus(options.seed,options.generatorVersion),files=[];let engine;
  const write=async(name,value)=>{const bytes=Buffer.from(JSON.stringify(value,null,2)+'\n');await fs.mkdir(path.dirname(path.join(directory,name)),{recursive:true});
    await fs.writeFile(path.join(directory,name),bytes,{flag:'wx'});files.push({path:name,bytes:bytes.length,sha256:sha(bytes)});};
  try {
    await fs.mkdir(path.dirname(directory),{recursive:true});await fs.mkdir(directory);
    await write('public/corpus.json',corpus);await write('reference/state-gold.json',goDevelopmentStateGold());
    const bases=corpus.entries.filter(e=>e.condition==='base'),single=bases.filter(e=>e.contract.task.kind!=='short_episode');
    await write('public/candidate-single-step.pack.json',pack(single.map(e=>e.contract)));
    for(const e of bases.filter(e=>e.contract.task.kind==='short_episode'))await write(`public/episodes/${e.motherId}.contract.json`,e.contract);
    if(options.engineConfig){const config=JSON.parse(await fs.readFile(options.engineConfig,'utf8')),base=path.dirname(path.resolve(options.engineConfig));
      for(const key of ['executable','model','config']){if(typeof config[key]!=='string')throw Error('Missing engine asset');config[key]=path.resolve(base,config[key]);}
      if(config.tuningFile!==undefined){if(typeof config.tuningFile!=='string')throw Error('Invalid tuning asset');config.tuningFile=path.resolve(base,config.tuningFile);}
      try{engine=await KataGoClient.open(config);}catch(error){if(!error.environmentError)throw error;}
    }
    const audit=await runGoCorpusAudit(corpus,engine,options.onProgress,options.auditVersion);verifyGoCorpusAudit(corpus,audit);await write('reference/audit.json',audit);
    await write('public/qualified-single-step.pack.json',pack(single.filter(e=>audit.summary.eligibleMotherIds.includes(e.motherId)).map(e=>e.contract)));
    if(engine)await engine.close();await write('reference/engine-cleanup.json',engine?engine.diagnostics():{closed:true,pending:0,inFlight:0,engineUnavailable:true});
    const content={schemaVersion:1,purpose:'go-development-candidate-bundle',corpusHash:corpus.corpusHash,auditHash:audit.auditHash,
      candidateAPICalls:0,referenceCalibrated:false,files:files.sort((a,b)=>a.path.localeCompare(b.path,'en'))};
    await fs.writeFile(path.join(directory,'bundle.json'),JSON.stringify({...content,bundleHash:goEvidenceHash(content)},null,2)+'\n',{flag:'wx'});
    return await verifyGoDevelopmentBundle(directory);
  }finally{if(engine)await engine.close();}
}
async function main(){
  const options={},args=process.argv.slice(2),keys={'--directory':'directory','--seed':'seed','--engine-config':'engineConfig','--verify-saved':'verifySaved',
    '--generator-version':'generatorVersion','--audit-version':'auditVersion'};
  while(args.length){const flag=args.shift();if(flag==='--require-all-qualified'){if(options.requireAllQualified)throw Error('Duplicate gate flag');options.requireAllQualified=true;continue;}
    const key=keys[flag];if(!key||!args.length||Object.hasOwn(options,key))throw Error('Invalid corpus option');options[key]=args.shift();}
  if(options.verifySaved&&Object.keys(options).some(k=>!['verifySaved','requireAllQualified'].includes(k)))throw Error('Offline verification cannot replace frozen inputs');
  if(!options.verifySaved&&!options.directory)throw Error('Use --directory <new-directory> [--seed <seed>] [--engine-config <local.json>] or --verify-saved <directory>');
  let last=Date.now();const onProgress=message=>{if(Date.now()-last>10000){console.log(JSON.stringify(message));last=Date.now();}};
  const result=options.verifySaved?await verifyGoDevelopmentBundle(options.verifySaved):await createGoDevelopmentBundle({...options,onProgress});
  console.log(JSON.stringify({verified:true,candidateAPICalls:0,bundleHash:result.bundleHash,corpusHash:result.corpus.corpusHash,
    generatorVersion:result.corpus.generatorVersion,auditVersion:result.audit.version,
    summary:result.summary,referenceGate:result.audit.summary.readiness,stableStrategicMothers:result.audit.summary.stableStrategicMothers,
    eligibleMothers:result.audit.summary.eligibleMotherIds.length,quarantinedMothers:result.audit.summary.quarantinedMotherIds.length,formalRankingReady:false}));
  if(options.requireAllQualified&&result.audit.summary.readiness!=='development-reference-gate-passed')process.exitCode=2;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(error=>{console.error(error.stack);process.exitCode=1;});
