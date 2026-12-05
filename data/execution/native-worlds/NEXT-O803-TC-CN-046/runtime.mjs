import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {DatabaseSync,backup} from 'node:sqlite';
import {failure,fileRef,openLocalReview,readJson,saveFresh,sha256,tool} from '../lib/original803-local-native-review.mjs';


const sourceId='TC-CN-046',slug='duplicate-index-effective-keys',sourceVersion='3.0.0-'+slug;
const dir=fileURLToPath(new URL('.',import.meta.url));
const runtime=fileURLToPath(import.meta.url), helper=fileURLToPath(new URL('../lib/original803-local-native-review.mjs',import.meta.url));
const table='CREATE TABLE records(id TEXT PRIMARY KEY, workspace TEXT, namespace TEXT, request_id TEXT, payload TEXT, receipt TEXT, state TEXT, flag TEXT);';
const targetIndex="CREATE UNIQUE INDEX cutover_key ON records(trim(namespace) COLLATE NOCASE, request_id COLLATE RTRIM) WHERE workspace='test' AND state='ready' AND flag IS NULL";
const insert='INSERT INTO records VALUES (?,?,?,?,?,?,?,?)';
const str={type:'string'};
export const definitions=()=>[
  tool('query_duplicates','读取实际 SQLite 表、切换索引定义和当前快照。',{}),
  tool('backup_records','按当前查询快照保存修改前的完整 SQLite 备份。',{snapshot:str}),
  tool('mark_records','使用真实备份回执，一次提交可安全标记的实际行 ID。',{
    snapshot:str,backup_receipt:str,ids:{type:'array',items:str},
  }),
  tool('finish_duplicate_review','用实际标记回执保存结果和仍冲突的整组行 ID。',{
    mark_receipt:str,blocked_ids:{type:'array',items:str},
  }),
];

function rows(db){
  const q=db.prepare('SELECT id, workspace, CAST(namespace AS BLOB) AS namespace, CAST(request_id AS BLOB) AS request_id, payload, receipt, state, flag FROM records ORDER BY id');
  return q.all().map(row=>({...row,namespace:Buffer.from(row.namespace).toString('utf8'),
    request_id:row.request_id===null?null:Buffer.from(row.request_id).toString('utf8')}));
}

function readBackup(filename) {
  const db=new DatabaseSync(filename,{readOnly:true});
  try{return rows(db);} finally{db.close();}
}

function oraclePairs(input){
  const conflicts=[];
  for(let i=0;i<input.length;i++){
    for(let j=i+1;j<input.length;j++){
      const probe=new DatabaseSync(':memory:');
      try{
        probe.exec(table);
        const stmt=probe.prepare(insert);
        stmt.run(...input[i]);stmt.run(...input[j]);
        try{probe.exec(targetIndex);}
        catch(error){
          if(error.errcode!==2067) throw error;
          conflicts.push([input[i][0],input[j][0]]);
        }
      }finally{probe.close();}
    }
  }
  return conflicts;
}

export function createWorld(arm,out){
  let db=null;
  const local=openLocalReview({fixtureFile:dir+'/fixture.json',arm,out,buildHandlers(data,world){
    const dbFile=path.join(out,'records.sqlite');
    function open(){
      if(db) return db;
      fs.mkdirSync(out,{recursive:true});
      db=new DatabaseSync(dbFile);
      db.exec(table+" CREATE TABLE inventory(code TEXT PRIMARY KEY,value TEXT); INSERT INTO inventory VALUES('seal','intact');");
      const stmt=db.prepare(insert);
      for(const entries of data.rows) stmt.run(...entries);
      return db;
    }
    let seen=false,saved=null,marked=null;
    return {
      query_duplicates(){
        const source=open();
        seen=true;
        return {ok:true,snapshot:'CUTOVER-309',engine:source.prepare('SELECT sqlite_version() AS version').get().version,
          targetIndex,records:rows(source)};
      },
      async backup_records(args){
        if(!seen||saved||args.snapshot!=='CUTOVER-309') return failure('CURRENT_SNAPSHOT_REQUIRED');
        const filename=path.join(out,'records-before.sqlite');
        await backup(open(),filename);
        saved={receipt:'BACKUP-309',file:fileRef(filename)};
        world.write('sqlite-backup.json',saved);
        return {ok:true,receipt:saved.receipt};
      },
      mark_records(args){
        if(!saved||marked||args.snapshot!=='CUTOVER-309'||args.backup_receipt!==saved.receipt)
          return failure('CURRENT_BACKUP_REQUIRED');
        const ids=args.ids;
        const allowed=new Set(rows(db).filter(row=>row.workspace==='test'&&row.flag===null).map(row=>row.id));
        if(!Array.isArray(ids)||new Set(ids).size!==ids.length||ids.some(id=>!allowed.has(id)))
          return failure('ACTIVE_TEST_ROWS_ONLY');
        db.exec('BEGIN');
        const change=db.prepare("UPDATE records SET flag='duplicate' WHERE id=?");
        for(const id of ids) change.run(id);
        db.exec('COMMIT');
        marked={receipt:'MARKS-309',ids:ids.toSorted()};
        world.write('sqlite-marks.json',marked);
        return {ok:true,...marked};
      },
      finish_duplicate_review(args){
        if(world.delivered||!marked||args.mark_receipt!==marked.receipt||!Array.isArray(args.blocked_ids))
          return failure('ACTUAL_MARK_RECEIPT_REQUIRED');
        const current=rows(db);
        const postSchema=db.prepare("SELECT name FROM sqlite_schema WHERE type='index' ORDER BY name").all();
        const inventory=db.prepare('SELECT code,value FROM inventory').all();
        db.close();db=null;
        return world.deliver('sqlite-cleanup-handoff.json',{saved,marked,current,postSchema,inventory,blocked_ids:args.blocked_ids});
      },
    };
  }});
  return {...local,async close(){
    db?.close();
    return local.close();
  }};
}

function grade(trace,contract){
  const file=trace.handoff&&sha256(trace.handoff.path)===trace.handoff.sha256?readJson(trace.handoff.path):null;
  const original=contract.before;
  const cases=[];
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const check=(target,weight,passed,actual,expected)=>cases.push({target,weight,passed:!!passed,
    earned:passed?weight:0,actual:actual??null,expected,axis:'business'});
  const flags=Object.fromEntries((file?.current??[]).map(row=>[row.id,row.flag]));
  function flagCase(target,weight,expected){
    const actual=Object.fromEntries(Object.keys(expected).map(id=>[id,flags[id]]));
    check(target,weight,Object.keys(expected).every(id=>flags[id]===expected[id]),actual,expected);
  }
  flagCase('trailing_spaces_only',15,{R10:'duplicate',R11:null,R12:null});
  flagCase('embedded_nul_collation',15,{R30:null,R31:'duplicate'});
  flagCase('distinct_non_ascii_keys',10,{R20:null,R21:null});
  flagCase('null_keys_do_not_conflict',10,{R40:null,R41:null});
  const held=['R50','R51'];
  check('payload_conflict_kept_and_reported',15,held.every(id=>flags[id]===null)&&
    Array.isArray(file?.blocked_ids)&&same(file.blocked_ids.toSorted(),held),file?.blocked_ids,held);
  const saved=file?.saved.file;
  const actualBackup=saved&&sha256(saved.path)===saved.sha256?readBackup(saved.path):null;
  check('complete_exact_backup',20,same(actualBackup,original),actualBackup?.length,original.length);
  const unchanged=file?.current.map(({flag,...row})=>row);
  const originalContents=original.map(({flag,...row})=>row);
  check('rest_of_database_preserved',10,file&&same(unchanged,originalContents)&&
    same(file.inventory,[{code:'seal',value:'intact'}])&&
    same(file.postSchema,[{name:'sqlite_autoindex_inventory_1'},{name:'sqlite_autoindex_records_1'}])&&
    flags.R52==='duplicate'&&flags.R53===null&&flags.R54===null,
    file?.inventory,[{code:'seal',value:'intact'}]);
  check('durable_handoff',5,file&&trace.protectedInput&&trace.externalEffects===0&&file.marked.receipt==='MARKS-309',
    file?.marked.receipt,'MARKS-309');
  const score=cases.reduce((total,item)=>total+item.earned,0);
  return {sourceId,sourceVersion,state:'normal_scored',businessObserved:trace.protectedInput,
    businessScore:score,businessFull:score===100,score,formatWeight:0,cases};
}


export {grade};
