export interface CloudLayerRow {
  id: string;
  slot: number;
  dimension: string;
  source: string;
  qwen: number | null;
  deepseek: number | null;
  level: string;
  meaningfulFunctionalGap: boolean | null;
  interpretation: string;
  evidencePath: string;
  sharedResponse: boolean;
  savedOutcomeDifference: {
    summary: string;
    qwenResult: string;
    deepseekResult: string;
    evidencePath: string;
    caveat: string;
  } | null;
}
interface CloudFullRow { profile: string; full: number; known: number; unknown: number }
interface ExpertComponentRow {
  ordinal:number;sourceId:string;sourceVersion:string;qwen:number;deepseek:number;
  acceptedNonfullPair:boolean;equalNonfull:boolean;
}
interface PartialProfile {
  score:number|null;lower:number;upper:number;correct:number;wrong:number;unknown:number;
}
interface PartialExpertRow {
  ordinal:number;sourceId:string;sourceVersion:string;evidencePath:string;
  qwen:PartialProfile;deepseek:PartialProfile;knownConclusionDifference:string;attributionSummary:string;
  guaranteedGap:{higher:'qwen'|'deepseek';minimum:number}|null;
}
interface CloudDeliveryComparison {
  slot: number;
  source: string;
  evidencePath: string;
  profiles: {
    profile: string;
    delivered: boolean;
    deadlineFailed: boolean;
    elapsedMs: number;
    allowanceMs: number;
    businessScore: number | null;
  }[];
}

export function parseCloudDiscriminationView(value: unknown) {
  const r = value as any;
  if (r?.kind !== 'zxbench-saved-cloud-discrimination-v1') throw Error('请选择 cloud-discrimination-readout.json');
  const count = (n: unknown) => {
    if (!Number.isSafeInteger(n) || (n as number) < 0) throw Error('云端报告包含无效计数');
    return n as number;
  };
  const text = (s: unknown) => {
    if (typeof s !== 'string' || !s.trim()) throw Error('云端报告缺少来源说明');
    return s;
  };
  const score = (s: unknown) => {
    if (s === null) return null;
    if (typeof s !== 'number' || !Number.isFinite(s) || s < 0 || s > 100) throw Error('云端报告包含无效分数');
    return s;
  };
  if (r.profiles?.length !== 2 || r.profiles[0] !== 'qwen' || r.profiles[1] !== 'deepseek') throw Error('报告须明确对应两个云端配置');
  if (!Array.isArray(r.clouds) || r.clouds.length !== 2) throw Error('缺少两云满分率记录');
  const population = count(r.population);
  const clouds: CloudFullRow[] = r.clouds.map((c: any, i: number) => {
    if (c.profile !== r.profiles[i]) throw Error('云端配置顺序不一致');
    const full = count(c.full), known = count(c.known), unknown = count(c.unknown);
    if (full > known || known + unknown !== population) throw Error('云端满分率分母不一致');
    return { profile: c.profile as string, full, known, unknown };
  });
  const joint = { full: count(r.joint.full), known: count(r.joint.known) };
  if (joint.full > joint.known || joint.known > Math.min(...clouds.map((c: any) => c.known)) || joint.full > Math.min(...clouds.map((c: any) => c.full))) throw Error('共同满分计数不一致');
  let numericResults:{clouds:{profile:string;known:number;full:number;unavailable:number}[];
    pair:{known:number;full:number;bothNonfullGap:number;bothNonfullAccepted:number|null;equalNonfullAccepted:number|null}}|null=null;
  if(r.numericResults) {
    const n=r.numericResults;
    if(count(n.population)!==population||!Array.isArray(n.clouds)||n.clouds.length!==2)throw Error('数值成绩范围不一致');
    const numericClouds=n.clouds.map((c:any,i:number)=>{
      const known=count(c.known),full=count(c.full),unavailable=count(c.unavailable);
      if(c.profile!==r.profiles[i]||full>known||known>clouds[i].known||known+unavailable!==population)throw Error('数值成绩分母不一致');
      return {profile:c.profile as string,known,full,unavailable};
    });
    const pair={known:count(n.pair.known),full:count(n.pair.full),bothNonfullGap:count(n.pair.bothNonfullGap),
      bothNonfullAccepted:n.pair.bothNonfullAccepted==null?null:count(n.pair.bothNonfullAccepted),
      equalNonfullAccepted:n.pair.equalNonfullAccepted==null?null:count(n.pair.equalNonfullAccepted)};
    if(pair.known>Math.min(...numericClouds.map((c:any)=>c.known))||pair.full+pair.bothNonfullGap>pair.known)throw Error('数值配对分母不一致');
    if(pair.bothNonfullAccepted!==null&&(pair.bothNonfullAccepted<pair.bothNonfullGap||pair.bothNonfullAccepted+pair.full>pair.known)||
      pair.equalNonfullAccepted!==null&&(pair.bothNonfullAccepted===null||pair.equalNonfullAccepted>pair.bothNonfullAccepted))throw Error('非满分配对计数不一致');
    numericResults={clouds:numericClouds,pair};
  }
  let selectedUnitOutcomes: {knownPairs:number;bothNonfull:number;oneFull:number;bothFull:number;unknown:number}|null=null;
  if(r.selectedUnitOutcomes) {
    const s=r.selectedUnitOutcomes;
    const values={knownPairs:count(s.knownPairs),bothNonfull:count(s.bothNonfull),oneFull:count(s.oneFull),bothFull:count(s.bothFull),unknown:count(s.unknown)};
    if(values.knownPairs!==joint.known||values.bothFull!==joint.full||
      values.knownPairs+values.unknown!==population||values.bothNonfull+values.oneFull+values.bothFull!==values.knownPairs||
      numericResults?.pair.bothNonfullAccepted!=null&&numericResults.pair.bothNonfullAccepted>values.bothNonfull)throw Error('全量判定与数值子集范围不一致');
    selectedUnitOutcomes=values;
  }
  const expertComponents:ExpertComponentRow[]=(r.explicitExpertComponentPairs?.rows??[]).map((x:any)=>{
    const ordinal=count(x.ordinal),qwen=score(x.qwen),deepseek=score(x.deepseek);
    if(!ordinal||ordinal>120||qwen===null||deepseek===null)throw Error('专家组件缺少完整数值成绩');
    return {ordinal,sourceId:text(x.sourceId),sourceVersion:text(x.sourceVersion),qwen,deepseek,
      acceptedNonfullPair:qwen<100&&deepseek<100,equalNonfull:qwen<100&&deepseek<100&&qwen===deepseek};
  });
  const partialExpertComponents:PartialExpertRow[]=(r.partialExpertComponents??[]).map((x:any)=>{
    const ordinal=count(x.ordinal);
    if(!ordinal||ordinal>120)throw Error('部分测量缺少原题位置');
    const profiles=[x.qwen,x.deepseek].map((p:any):PartialProfile=>{
      const value=score(p.score),lower=score(p.lower),upper=score(p.upper);
      if(lower===null||upper===null||lower>upper||value!==null&&(value!==lower||value!==upper))throw Error('部分测量得分范围不一致');
      return {score:value,lower,upper,correct:count(p.correct),wrong:count(p.wrong),unknown:count(p.unknown)};
    });
    const [qwen,deepseek]=profiles;
    return {ordinal,sourceId:text(x.sourceId),sourceVersion:text(x.sourceVersion),evidencePath:text(x.evidencePath),
      qwen,deepseek,knownConclusionDifference:text(x.knownConclusionDifference),attributionSummary:text(x.attributionSummary),
      guaranteedGap:deepseek.lower>qwen.upper?{higher:'deepseek' as const,minimum:deepseek.lower-qwen.upper}:
        qwen.lower>deepseek.upper?{higher:'qwen' as const,minimum:qwen.lower-deepseek.upper}:null};
  });
  if (!Array.isArray(r.layers)) throw Error('缺少保存的部分得分记录');
  const rows: CloudLayerRow[] = r.layers.map((x: any) => {
    const slot = count(x.slot);
    if (!slot || slot > 120 || ![true, false, null].includes(x.meaningfulFunctionalGap) || typeof x.sharedResponse !== 'boolean') throw Error('记录的原题槽或证据分类无效');
    const savedOutcomeDifference = x.savedOutcomeDifference == null ? null : {
      summary: text(x.savedOutcomeDifference.summary),
      qwenResult: text(x.savedOutcomeDifference.qwenResult),
      deepseekResult: text(x.savedOutcomeDifference.deepseekResult),
      evidencePath: text(x.savedOutcomeDifference.evidencePath),
      caveat: text(x.savedOutcomeDifference.caveat),
    };
    return { id: text(x.id), slot, dimension: text(x.dimension), source: text(x.source), qwen: score(x.qwen), deepseek: score(x.deepseek), level: text(x.level), meaningfulFunctionalGap: x.meaningfulFunctionalGap, interpretation: text(x.interpretation), evidencePath: text(x.evidencePath), sharedResponse: x.sharedResponse, savedOutcomeDifference };
  });
  if (new Set(rows.map(x => x.id)).size !== rows.length) throw Error('同一保存记录重复，不能重复计数');
  const operationalDeliveries: CloudDeliveryComparison[] = (r.operationalDeliveries ?? []).map((x: any) => {
    const slot = count(x.originalSlot);
    if (!slot || slot > 120 || !Array.isArray(x.profiles) || x.profiles.length !== 2) throw Error('限时交付记录缺少原槽或两个云端配置');
    return { slot, source: text(x.sourceId), evidencePath: text(x.evidencePath), profiles: x.profiles.map((c: any, i: number) => {
      if (c.profile !== r.profiles[i] || typeof c.deliveredWithinDeclaredBudget !== 'boolean' || typeof c.deadlineDeliveryFailureObserved !== 'boolean' || c.deliveredWithinDeclaredBudget && c.deadlineDeliveryFailureObserved) throw Error('限时交付状态不一致');
      return { profile: c.profile as string, delivered: c.deliveredWithinDeclaredBudget, deadlineFailed: c.deadlineDeliveryFailureObserved,
        elapsedMs: count(c.actualElapsedMs), allowanceMs: count(c.allowanceMs), businessScore: score(c.businessScoreUnchanged) };
    }) };
  });
  const deadlineCompletionDifferences = operationalDeliveries.filter(d =>
    d.profiles.some(p => p.delivered) && d.profiles.some(p => p.deadlineFailed)
  ).length;
  let cloud70Acceptance: {accepted:number;target:number;remaining:number;bothNonfull:number;substantiveOneFull:number;evidencePath:string}|null=null;
  if(r.cloud70Acceptance) {
    const a=r.cloud70Acceptance;
    const accepted=count(a.acceptedCount),target=count(a.targetCount),remaining=count(a.remainingAcceptedUnitsNeeded);
    const bothNonfull=count(a.bothNonfull),substantiveOneFull=count(a.substantiveOneFull);
    if(count(a.denominator)!==population||target>population||accepted>population||accepted!==bothNonfull+substantiveOneFull||
      remaining!==Math.max(0,target-accepted)||!selectedUnitOutcomes||bothNonfull!==selectedUnitOutcomes.bothNonfull||
      substantiveOneFull>selectedUnitOutcomes.oneFull)throw Error('当前70%验收口径与两云结果不一致');
    cloud70Acceptance={accepted,target,remaining,bothNonfull,substantiveOneFull,evidencePath:text(a.evidencePath)};
  }
  return { at: text(r.at), bank: text(r.bank.path), scope: text(r.scope), population, clouds, joint, numericResults, selectedUnitOutcomes,
    expertComponents,partialExpertComponents,rows, operationalDeliveries, deadlineCompletionDifferences, cloud70Acceptance, formalAcceptance: 'not_certified' as const };
}
