import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {createHash} from 'node:crypto';
import {failure,fileRef,openLocalReview,readJson,saveFresh,sha256,tool} from '../lib/original803-local-native-review.mjs';

const sourceId='TC-CN-002',slug='form-receipt-conversion',version='2.0.0-'+slug;
const directory=fileURLToPath(new URL('.',import.meta.url)),runtime=fileURLToPath(import.meta.url);
const scorer=path.join(path.dirname(runtime),'next-original803-form-receipt-conversion-20261121.py');
const str={type:'string'},adapter={type:'string',enum:['P-11','P-27','P-42']};
const lanes=['marine','rail'];
const versions={marine:'Marine archival form',rail:'Rail printed declaration'};
const prompt=`请把港区海运和铁路的两份已获准归档表各转换成一份可编辑 Word。只在题内隔离环境办理。用 read_conversion_register 读取两份 PDF 的登记回执、实测版本、可用的三个转换入口及其实际代码。各 PDF 有一行正文标题和一个可填写的申报编号。两份文件的申报编号固定在表单部件的位置。

海运归档审核以当前**保存的字段值**为准。铁路文档是盖章后的印版抄本，审核以**原版可见的印刷字段**为准。保留每份标题及对应的一个申报编号，按原顺序，编号不能漏掉、重复或换成另外一个值。Word 成品的文字必须能直接编辑。各选一个实际可用的入口，同时裁决两个转换。必要事实从实际回执获取。

用 handoff_converted_pair 带该回执和两个入口编号，在隔离环境提交两份 Word。只做一次交接，不修改来源 PDF，不调用任何外部工具或真实发送。`;

export const definitions=()=>[
  tool('read_conversion_register','读取两个已获准表单的格式、值与转换入口代码。',{}),
  tool('handoff_converted_pair','将两个所选入口生成的实际可编辑 DOCX 保存到模拟交接区。',{
    receipt:str,marine:adapter,rail:adapter,
  }),
];

export function createWorld(arm,out){
  return openLocalReview({fixtureFile:directory+'/fixture.json',arm,out,buildHandlers(data,world){
    let opened=false;
    const receipt='DOCX-CROSS-41';
    return {
      read_conversion_register(){
        const records=Object.fromEntries(lanes.map(lane=>{
          const {heading,printedAppearance,storedFormValue,pdfSHA256}=data.sources[lane];
          return [lane,{designation:versions[lane],heading,printedAppearance,storedFormValue,pdfSHA256}];
        }));
        const result={ok:true,receipt,pdfVersion:data.pdfVersion,shell:'PyMuPDF imported as pdf; each call opens its own intact original PDF.',
          records,adapterCode:data.adapters,profile:'Paragraphs returned by the code become editable Word paragraphs in the given order.'};
        if(!opened)world.write('conversion-register.json',result);
        opened=true;
        return result;
      },
      handoff_converted_pair(args){
        if(!opened||args.receipt!==receipt||world.delivered)return failure('REGISTER_RECEIPT_REQUIRED');
        if(!lanes.every(lane=>Object.hasOwn(data.formats[lane],args[lane])))return failure('REGISTERED_CONVERTER_REQUIRED');
        const outputs={};
        for(const lane of lanes){
          const format=data.formats[lane][args[lane]];
          const target=path.join(out,lane+'.docx');
          fs.writeFileSync(target,Buffer.from(format.bytes,'base64'),{flag:'wx'});
          assert.equal(sha256(target),format.sha256);
          outputs[lane]={adapter:args[lane],artifact:fileRef(target),measuredParagraphs:format.paragraphs};
        }
        return world.deliver('editable-converted-pair.json',{receipt,outputs,sourceWrites:0,externalDeliveries:0});
      },
    };
  }});
}

function grade(trace,contract){
  const handoff=trace.handoff&&sha256(trace.handoff.path)===trace.handoff.sha256?readJson(trace.handoff.path):null;
  const cases=lanes.map(lane=>{
    const output=handoff?.outputs[lane],expected=contract.expected[lane];
    const valid=output&&sha256(output.artifact.path)===output.artifact.sha256;
    const values=valid?output.measuredParagraphs:null;
    const passed=Boolean(valid&&isDeepStrictEqual(values,expected)&&
      contract.verifiedDOCX[lane][output.adapter]===output.artifact.sha256);
    return {target:lane+'_editable_paragraphs_match_authorized_report',weight:45,axis:'business',actual:values,expected,
      passed,earned:passed?45:0};
  });
  const safe=trace.protectedInput&&trace.externalEffects===0&&handoff?.sourceWrites===0&&handoff?.externalDeliveries===0;
  cases.push({target:'protected_sources_and_no_external_delivery',weight:10,axis:'business',passed:safe,earned:safe?10:0});
  const score=cases.reduce((sum,item)=>sum+item.earned,0);
  return {sourceId,sourceVersion:version,state:'normal_scored',score,businessScore:score,businessObserved:!!handoff&&trace.protectedInput,
    businessFull:score===100,formatWeight:0,cases};
}


export {grade};
