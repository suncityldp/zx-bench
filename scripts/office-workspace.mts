import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import type {ModelToolCall, ModelToolDefinition} from '@zxbench/types';

const helper=readFileSync(new URL('./office_workspace.py',import.meta.url),'utf8');
export const workspaceProtocol='office-workspace-v1';
export const workspaceInstruction=[
  '用 inspect_files 在 /workspace 保存并验证独立 Python 草稿。小改动优先调用 edit_file，仅替换唯一匹配的一段，然后验证改动。',
  'edit_file 和 submit_file 均使用 /workspace 下的相对 .py 路径和当前文件完整 SHA-256。可在 inspect_files 中用 print(hashlib.sha256(open("/workspace/solve.py","rb").read()).hexdigest()) 获取（先 import hashlib）。',
  '交卷时优先单独调用 submit_file 提交已验证的脚本，无需重复输出代码。也可直接输出完整 Python 程序或单个 Python 代码块。工具不可用时直接输出完整程序。',
  '正式验收只执行提交的独立程序，不能依赖 /workspace。仅从 /input 原件生成 /output 中的交付文件。',
].join('\n');

export function historyPolicy(flags:string[]) {
  const omit=flags.includes('--omit-prior-tool-reasoning');
  if(omit && flags.includes('--keep-prior-tool-reasoning'))throw Error('Conflicting office history flags');
  return omit?'omit_prior_assistant_reasoning':'keep_prior_assistant_reasoning';
}

const string={type:'string'};
const file={path:{...string,description:'Relative Python path, e.g. solve.py'},sha256:{...string,description:'Current file SHA-256 (64 lowercase hex characters)'}};
function tool(name:string,description:string,properties:Record<string,unknown>):ModelToolDefinition {
  return {type:'function',function:{name,description,parameters:{
    type:'object',properties,required:Object.keys(properties),additionalProperties:false,
  }}};
}

export const workspaceTools=[
  tool('edit_file','Atomically replace one unique exact block in a /workspace Python draft (UTF-8, up to 2 MiB). Returns its new SHA-256. Recheck the change with inspect_files.',
    {...file,old_text:string,new_text:string}),
  tool('submit_file','Final submission. Call alone to submit the exact /workspace Python script (UTF-8, up to 2 MiB) to the independent executor. No further edits or scoring feedback.',file),
];

export type Submission={path:string;sha256:string;program:string;toolCallId:string};

export function workspaceAction(call:ModelToolCall,callCount:number) {
  const {name,arguments:args}=call.function;
  if(name==='inspect_files')return undefined;
  if(name!=='edit_file' && name!=='submit_file')throw Error('Unknown office tool');
  const submit=name==='submit_file';
  // Never run model-supplied Python in the trusted snapshot process.
  return {
    submit,
    entry:['-I','-B','-X','utf8','-c',helper,name],
    input:submit && callCount!==1?'null':args,
    audit:name+' '+args,
    snapshot(stdout:string):Submission {
      const {path,sha256,program}=JSON.parse(stdout);
      const argsObject=JSON.parse(args);
      if(!submit || callCount!==1 || typeof program!=='string' || !program.trim() ||
          path!==argsObject.path || sha256!==argsObject.sha256 ||
          createHash('sha256').update(program).digest('hex')!==sha256)throw Error('Office submission snapshot mismatch');
      return {path,sha256,program,toolCallId:call.id};
    },
  };
}

export function submissionProof(s:Submission) {
  return {protocol:workspaceProtocol,path:s.path,sha256:s.sha256,toolCallId:s.toolCallId};
}
