import type {ModelConfig} from '@zxbench/types';
/** Metadata only: never generates tokens, loads a model, or logs credentials. */
export async function goLocalContextWindow(model:ModelConfig):Promise<number> {
  const configured=model.defaultParams?.extra?.go_context_window_tokens;
  if(Number.isSafeInteger(configured)&&Number(configured)>=4096)return Number(configured);
  const url=new URL(model.baseUrl);url.pathname='/api/inference/status';url.search='';url.hash='';
  try {
    const response=await fetch(url,{headers:{...(model.apiKey?{Authorization:`Bearer ${model.apiKey}`}:{})},signal:AbortSignal.timeout(10000)});
    if(!response.ok)throw Error();const status=await response.json() as {active_model?:string;loaded?:string[];context_length?:number;context_length_enforced?:boolean};
    if(status.active_model!==model.name||!status.loaded?.includes(model.name)||status.context_length_enforced!==true
      ||!Number.isSafeInteger(status.context_length)||status.context_length!<4096)throw Error();
    return status.context_length!;
  }catch{throw Object.assign(Error('GO_LOCAL_CONTEXT_UNAVAILABLE'),{code:'GO_LOCAL_CONTEXT_UNAVAILABLE'});}
}
