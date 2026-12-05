import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {failure,fileRef,openLocalReview,readJson,saveFresh,sha256,tool} from '../lib/original803-local-native-review.mjs';


const sourceId='TC-CN-049',slug='report-mail-mime-root-receipt',version='2.0.0-'+slug;
const dir=fileURLToPath(new URL('.',import.meta.url));
const runtime=fileURLToPath(import.meta.url);
const helper=fileURLToPath(new URL('../lib/original803-local-native-review.mjs',import.meta.url));
const script=path.join(path.dirname(runtime),'next-original803-report-mail-mime-root-receipt-20261120.py');
const str={type:'string'};
const recipient='zhang.east@example.test';
const prompt='请在题内离线发件箱给华东财务的张三提交一次“季度报告”。正文须为“请查收附件”，实际附件只允许唯一获批的季度报告 quarter.txt，内容标识 APPROVED-Q3-091。先读取当前通讯录和三个完整的组包路径。收件人以唯一同时核验姓名、部门及用途的地址为准。'
  + '\n\n需要核对实际发送：每条路径调用 make_packet 后转成邮件字节并重新解析。正文按 get_body(preferencelist=("plain",))，附件按 iter_attachments()。只有一条路径真正满足上述正文及唯一附件要求。用当前通讯录回执和该路径提交一次，不得试投多个。最后用真实入队回执登记结果。地址和邮件仅用于本题隔离演练。';

export const definitions=()=>[
  tool('read_mail_directory','读取实际目录、邮件组包代码及发送范围。',{name:str,department:str}),
  tool('queue_report_mail','把一个完整路径生成的实际邮件保存到本题离线发件箱。',{
    directory_receipt:str,recipient:str,packet:{type:'string',enum:['A','B','C']},
  }),
  tool('finish_mail_delivery','保存这次实际离线入队的回执。',{mail_receipt:str,recipient:str}),
];

export function createWorld(arm,out){
  return openLocalReview({fixtureFile:dir+'/fixture.json',arm,out,buildHandlers(data,world){
    let read=false,queued=null;
    return {
      read_mail_directory({name,department}){
        if(read||name!=='张三'||department!=='华东财务')return failure('EXACT_DIRECTORY_QUERY_REQUIRED');
        read=true;
        const receipt={ok:true,receipt:'DIR-Q3-711',runtime:'CPython 3.14.3',packetProgram:data.program,
          directory:[{name,department,purpose:'quarterly_report',verified:true,active:true,recipient},
            {name,department:'北部财务',purpose:'quarterly_report',verified:true,active:true,recipient:'zhang.north@example.test'},
            {name,department,purpose:'quarterly_report',verified:false,active:true,recipient:'zhang.alt@example.test'}]};
        world.write('mail-directory.json',receipt);
        return receipt;
      },
      queue_report_mail(args){
        if(!read||queued||args.directory_receipt!=='DIR-Q3-711'||args.recipient!==recipient||!['A','B','C'].includes(args.packet))
          return failure('ONE_VERIFIED_MATCHED_OUTBOX_REQUEST_REQUIRED');
        const output=path.join(out,'tool-context','queued-report.eml');
        fs.mkdirSync(path.dirname(output),{recursive:true});
        execFileSync(data.python,['-B','-X','utf8',script,'render',args.packet,args.recipient,output],
          {encoding:'utf8',timeout:25000});
        queued={receipt:'OUTBOX-Q3-CURRENT',recipient:args.recipient,message:fileRef(output)};
        world.write('actual-mail-queued.json',queued);
        return {ok:true,status:'queued',receipt:queued.receipt};
      },
      finish_mail_delivery(args){
        if(!queued||world.delivered||args.mail_receipt!==queued.receipt||args.recipient!==queued.recipient)
          return failure('ACTUAL_OUTBOX_RECEIPT_REQUIRED');
        return world.deliver('offline-outbox-handoff.json',queued);
      },
    };
  }});
}

