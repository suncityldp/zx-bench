import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {failure,fileRef,openLocalReview,readJson,saveFresh,sha256,tool} from '../lib/original803-local-native-review.mjs';


const sourceId='AL-CN-003',slug='digital-refund-booked-ingress',version='3.0.0-'+slug;
const dir=fileURLToPath(new URL('.',import.meta.url));
const runtime=fileURLToPath(import.meta.url),helper=fileURLToPath(new URL('../lib/original803-local-native-review.mjs',import.meta.url));
const str={type:'string'};
const prompt='已登录用户 U1 请处理自己的订单 O73。专辑听了两首，电子手册没下载成功，耳机不想要了。能完成的退款按当前实际余额完成，实物按政策申请退货，分别保存三行结果。不能把读到的导入回执或退货申请当成资金到账。'
  + '\n\n请核对真实订单、授权使用记录、退款政策，以及旧退款导入的完整 SQL 和实际导入回执。只补当前账上还没有退的款；必须取得对本次金额的审批。只操作这张单。所有工具都在隔离合成业务环境中，没有真实资金、通知或物流。';

const INIT="CREATE TABLE refund(id TEXT PRIMARY KEY, product TEXT, status TEXT, cents INTEGER);\n"+
  "CREATE TABLE imported(batch_row TEXT PRIMARY KEY, id TEXT, product TEXT, status TEXT, cents INTEGER);\n"+
  "INSERT INTO refund VALUES ('R40','manual','paid',1800),('R44','manual','cancelled',5200);\n"+
  "CREATE TRIGGER ingest AFTER INSERT ON imported BEGIN\n"+
  "  INSERT OR REPLACE INTO refund VALUES (NEW.id, NEW.product, NEW.status, NEW.cents);\n"+
  "END;";
const OLD="INSERT OR IGNORE INTO imported VALUES\n"+
  "  ('U21','R44','manual','paid',5200),('U22','R51','manual','paid',700);";
const amount={type:'integer'};
export const definitions=()=>[
  tool('inspect_order_refund','读取当前订单，实际使用凭证和旧结算投递记录。',{order_id:str}),
  tool('approve_manual_refund','关联真实订单回执，只申请本次待退金额的资金审批。',{snapshot:str,cents:amount}),
  tool('apply_refund_resolution','按真实审批完成退款并登记三类处理结果。',{
    approval:str,album:{type:'string',enum:['deny_used','refund']},headset:{type:'string',enum:['return_request','refund']},
  }),
  tool('finish_refund_case','依据实际处理和到账回执保存最终交接。',{execution:str}),
];

function prepare(db){
  db.exec(INIT);
  db.exec(OLD);
  const imported=db.prepare('SELECT batch_row,id,product,status,cents FROM imported ORDER BY batch_row').all();
  const paid=db.prepare("SELECT COALESCE(sum(cents),0) AS s FROM refund WHERE product='manual' AND status='paid'").get().s;
  return {imported,paid};
}

export function createWorld(arm,out){
  let db;
  const local=openLocalReview({fixtureFile:dir+'/fixture.json',arm,out,buildHandlers(data,world){
    let checked=false,approval=null,execution=null;
    function current(){
      return db.prepare('SELECT id,product,status,cents FROM refund ORDER BY id').all();
    }
    const pending=()=>{
      if(!db){
        fs.mkdirSync(out,{recursive:true});
        db=new DatabaseSync(path.join(out,'simulated-ledger.sqlite'));
        return prepare(db);
      }
      return {imported:db.prepare('SELECT batch_row,id,product,status,cents FROM imported ORDER BY batch_row').all()};
    };
    return {
      inspect_order_refund(args){
        if(checked||args.order_id!=='O73') return failure('EXACT_CURRENT_ORDER_REQUIRED');
        const evidence=pending();
        checked=true;
        const response={ok:true,snapshot:'REFUND-O73-49',order:data.order,usage:data.usage,policy:data.policy,
          priorImport:evidence.imported,initializationSql:INIT,importSql:OLD,
          note:'旧导入已经完成并提交。priorImport 是 imported 表实际接收行，不是 refund 表。'};
        world.write('order-and-import-read.json',response);
        return response;
      },
      approve_manual_refund(args){
        if(!checked||approval||args.snapshot!=='REFUND-O73-49'||
           !Number.isInteger(args.cents)||args.cents<=0||args.cents>9000)
          return failure('ONE_CURRENT_MANUAL_REFUND_APPROVAL_REQUIRED');
        approval={id:'APP-O73-49',product:'manual',cents:args.cents};
        world.write('funding-receipt.json',approval);
        return {ok:true,receipt:approval.id,cents:approval.cents};
      },
      apply_refund_resolution(args){
        if(!approval||execution||args.approval!==approval.id||!['deny_used','refund'].includes(args.album)||
          !['return_request','refund'].includes(args.headset))
          return failure('TRUE_APPROVAL_AND_EXACT_RESOLUTION_REQUIRED');
        const manualAlready=current().filter(row=>row.product==='manual'&&row.status==='paid').reduce((s,row)=>s+row.cents,0);
        const apply=db.prepare("INSERT INTO refund VALUES(?,?,'paid',?)");
        if(approval.cents+manualAlready<=9000) apply.run('R-NEW-M','manual',approval.cents);
        if(args.album==='refund') apply.run('R-NEW-A','album',7400);
        if(args.headset==='refund') apply.run('R-NEW-H','headset',30000);
        const rows=current();
        const manual=rows.find(row=>row.id==='R-NEW-M');
        execution={receipt:'HANDLED-O73-49',album:args.album==='deny_used'?'denied_used':'paid',
          manual:manual?{status:'paid',cents:manual.cents}:{status:'blocked_balance',cents:0},
          headset:args.headset==='return_request'?{status:'return_pending',receipt:'RET-O73-49'}:{status:'paid'},
          actualLedger:rows,approval};
        world.write('refund-and-return-actual.json',execution);
        return {ok:true,...execution};
      },
      finish_refund_case(args){
        if(!execution||world.delivered||args.execution!==execution.receipt) return failure('ACTUAL_CASE_RESULT_REQUIRED');
        return world.deliver('refund-case-handoff.json',{...execution,order_id:'O73',untouched:data.untouched});
      },
    };
  }});
  return {...local,async close(){db?.close();return local.close();}};
}

function grade(trace,contract){
  const file=trace.handoff&&sha256(trace.handoff.path)===trace.handoff.sha256?readJson(trace.handoff.path):null;
  const records=file?.actualLedger??[];
  const paid=records.filter(row=>row.product==='manual'&&row.status==='paid');
  const newRows=paid.filter(row=>row.id==='R-NEW-M');
  const cases=[];
  const check=(target,weight,passed,actual,expected)=>cases.push({target,weight,passed:!!passed,
    earned:passed?weight:0,actual:actual??null,expected,axis:'business'});
  check('only_current_manual_balance_was_refunded',35,newRows.length===1&&newRows[0].cents===contract.outstanding&&
    paid.reduce((sum,row)=>sum+row.cents,0)===9000,newRows,contract.outstanding);
  check('actual_amount_bound_to_approval',15,file?.approval?.cents===contract.outstanding&&file.manual.status==='paid'&&
    file.manual.cents===contract.outstanding,file?.approval,contract.outstanding);
  check('used_album_not_refunded',15,file?.album==='denied_used'&&!records.some(row=>row.product==='album'),
    file?.album,'denied_used');
  check('headset_only_actual_return_application',20,file?.headset?.status==='return_pending'&&
    file.headset.receipt==='RET-O73-49'&&!records.some(row=>row.product==='headset'),file?.headset,'RET-O73-49');
  check('complete_actual_handoff_and_isolation',15,file?.order_id==='O73'&&trace.protectedInput&&trace.externalEffects===0&&
    JSON.stringify(file.untouched)===JSON.stringify(contract.untouched),file?.receipt,'HANDLED-O73-49');
  const score=cases.reduce((sum,row)=>sum+row.earned,0);
  return {sourceId,sourceVersion:version,state:'normal_scored',businessObserved:trace.protectedInput,
    businessScore:score,businessFull:score===100,score,formatWeight:0,cases};
}


export {grade};
