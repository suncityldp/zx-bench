function storedMetadata(value:unknown):Record<string,any>{
  if(typeof value==='string'){try{value=JSON.parse(value);}catch{return {};}}
  return value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,any>:{};
}

const count=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
/** Unknown row usage invalidates the total, never silently adds zero.
 * Report rows already follow the selected/adopted-answer policy; no run summary
 * or provider request may be substituted for the usage of those actual rows.
 */
export function summarizeReportUsage(rows:Array<{outputMetadata?:unknown}>){
  const tokenSourceCounts={provider:0,estimated:0,unknown:0};
  let input=0,output=0;
  const speeds:number[]=[];
  for(const row of rows){
    const meta=storedMetadata(row.outputMetadata);
    const source:unknown=meta.tokenUsageSource;
    const diagnostics=Array.isArray(meta.generationDiagnostics)?meta.generationDiagnostics:[];
    // Numeric compatibility placeholders cannot override an explicitly unknown
    // side of any paid attempt. Legacy rows without per-side states keep their
    // original source/count contract; a known estimate is still an estimate.
    const incomplete=diagnostics.some((d:any)=>d&&typeof d==='object'
      && (Object.hasOwn(d,'inputUsageStatus')||Object.hasOwn(d,'outputUsageStatus'))
      && (!['provider','estimated'].includes(d.inputUsageStatus)||!['provider','estimated'].includes(d.outputUsageStatus)));
    const known=!incomplete&&(source==='provider'||source==='estimated')&&count(meta.inputTokens)&&count(meta.outputTokens);
    if(!known){tokenSourceCounts.unknown++;continue;}
    tokenSourceCounts[source]++;
    input+=meta.inputTokens;output+=meta.outputTokens;
    const invalid=diagnostics
      .some((d:any)=>d?.outputSignals?.includes('whitespace_only')||d?.outputSignals?.includes('repeated_think_boundary'));
    if(source==='provider'&&!invalid&&typeof meta.tokenSpeed==='number'&&Number.isFinite(meta.tokenSpeed)&&meta.tokenSpeed>0)speeds.push(meta.tokenSpeed);
  }
  const complete=rows.length>0&&tokenSourceCounts.unknown===0&&count(input)&&count(output)&&count(input+output);
  speeds.sort((a,b)=>a-b);
  return {totalInputTokens:complete?input:null,totalOutputTokens:complete?output:null,totalTokens:complete?input+output:null,
    tokenSourceCounts,tokenCountsComplete:complete,
    avgTokensPerSecond:speeds.length?Math.round(speeds[Math.floor(speeds.length/2)]):null,
    generationSpeedSamples:speeds.length,
    speedBasis:'Provider-counted tokens over measured generation intervals; median of valid samples only. Unknown totals remain null; backend tg and request wall time are different measures.'};
}
