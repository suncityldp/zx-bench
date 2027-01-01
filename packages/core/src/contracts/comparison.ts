import { SCORING_VERSION, scoringVersionFor } from '../scoring.js';
import { resolveReasoningPrompt } from '../model/reasoningPolicy.js';
import type { RunManifest, Scenario, EvalRunConfig, ModelConfig, ModelParams } from '@zxbench/types';
import { snapshotHash } from './pack.js';
import {runWorldLoop} from '../execution/worldLoop.js';
import {runShellLoop} from '../execution/shellLoop.js';
import {runAgentLoop,buildAgentSystemPrompt} from '../agentLoop/loop.js';
import {RETAIL_TOOLS,RETAIL_POLICY} from '../agentLoop/retailRuntime.js';
import {worldToolDefinitions,nativeToolName,nativeToolCatalog,nativeTextProtocolError,nativeAssistantMessage,nativeLoopModel,resolveNativeToolHistory,legacyNativeToolHistory} from '../execution/toolProtocol.js';
import {messageContractImplementation} from '../model/caller.js';

/** Model identity may differ; benchmark, scoring, protocol and resource conditions must match. */
export function comparisonContract(manifest?: RunManifest | null) {
  if (!manifest) return { verified:false, fingerprint:null, missing:['manifest'], fields:{} };
  const missing = ['benchmarkPack','systemPromptHash','toolSchemaHash'].filter(k=>!(manifest as any)[k]);
  if (manifest.config?.parallelism == null) missing.push('parallelism');
  if (!manifest.models?.[0]?.parameters) missing.push('modelParameters');
  if (!manifest.scorers?.version)missing.push('scorerVersion');
  const version = scoringVersionFor(manifest.benchmarkPack?.scenarios);
  if ((manifest.scoringVersion ?? SCORING_VERSION) !== version) missing.push('scoringVersion');
  const fields = { ...(manifest.scoringVersion != null ? {scoringVersion:manifest.scoringVersion} : {}), scenarios:manifest.benchmarkPack?.scenarios?.map(s=>({id:s.id,hash:s.scenarioHash,version:s.scenarioVersion,grader:s.graderVersion})).sort((a,b)=>a.id.localeCompare(b.id)),
    scorer:manifest.scorers?.version,...(manifest.artifactIdentity?{artifactIdentity:manifest.artifactIdentity.hash}:{}), config:manifest.config, systemPromptHash:manifest.systemPromptHash,
    toolSchemaHash:manifest.toolSchemaHash, judge:manifest.judgeModels,
    ...(manifest.nativeToolHistory ? { nativeToolHistory: manifest.nativeToolHistory } : {}),
    parameters:manifest.models?.[0]?.parameters, environment:manifest.environment,
    correctiveReruns:(manifest as any).correctiveReruns??null };
  return { verified:!missing.length,fingerprint:!missing.length?snapshotHash(fields):null,missing,fields,
    runtimeObservation:'仅冻结已声明条件；未观测的后端上下文、量化及MTP状态不视为已核实。' };
}
export function compareRunContracts(left?:RunManifest|null,right?:RunManifest|null) {
  const a=comparisonContract(left),b=comparisonContract(right);
  const differences=Object.keys({...a.fields,...b.fields}).filter(k=>JSON.stringify((a.fields as any)[k])!==JSON.stringify((b.fields as any)[k]));
  const l=new Map((left?.benchmarkPack?.scenarios??[]).map(s=>[s.id,s]));
  const common=(right?.benchmarkPack?.scenarios??[]).filter(s=>{const p=l.get(s.id);return p&&p.scenarioHash===s.scenarioHash&&p.graderVersion===s.graderVersion;}).map(s=>s.id).sort();
  return {status:!a.verified||!b.verified?'unverified':differences.length?'different':'comparable',differences,
    missing:{left:a.missing,right:b.missing},commonScenarioIds:common,
    note:'同题子集仍需满足运行条件；未观测的后端/MTP设置不能由模型名称或能力字段推定。'};
}
function usesNativeToolHistory(scenario: Scenario): boolean {
  const req = scenario.requirements as Record<string, unknown> | undefined;
  return Boolean(req?.executionWorld || req?.executionShell || req?.agentLoop);
}

/** An old run must not silently switch protocols on resume or single-item retry. */
export function frozenToolParams(
  scenario: Scenario, protocol: EvalRunConfig['toolProtocol'], model: ModelConfig,
  manifest?: RunManifest,
): ModelParams {
  if (protocol !== 'native' || !usesNativeToolHistory(scenario)) return {};
  const policy = manifest?.nativeToolHistory ?? legacyNativeToolHistory(model);
  if (policy !== 'keep_prior_assistant_reasoning' && policy !== 'omit_prior_assistant_reasoning') {
    throw Error('INVALID_FROZEN_TOOL_HISTORY');
  }
  return { toolHistoryPolicy: policy };
}

export function freezeInteractionHashes(scenarios:Scenario[], protocol:string, correctionRetries:number,reasoningModel=false, reasoningPolicy:EvalRunConfig['reasoningPolicy']='preserve',
  model?: ModelConfig, legacy = false) {
  const nativeToolHistory = model && protocol === 'native' && scenarios.some(usesNativeToolHistory)
    ? legacy ? legacyNativeToolHistory(model) : resolveNativeToolHistory(model)
    : undefined;
  // Covers candidate-visible task wording, exact tools, follow-ups and resource contracts; no model-specific adaptation.
  const interactions=scenarios.map(s=>({id:s.id,prompt:s.promptTemplate,sourceCode:s.sourceCode,
    world:(s.requirements as any)?.executionWorld,shell:(s.requirements as any)?.executionShell,
    agent:(s.requirements as any)?.agentLoop,
    constraints:s.constraints,toolSchema:(s as any).toolSchema})).sort((a,b)=>a.id.localeCompare(b.id));
  const implementation=[resolveReasoningPrompt.toString(),messageContractImplementation(),runWorldLoop.toString(),runShellLoop.toString(),runAgentLoop.toString(),buildAgentSystemPrompt.toString(),RETAIL_POLICY,nativeToolCatalog.toString(),nativeTextProtocolError.toString(),nativeAssistantMessage.toString(),nativeLoopModel.toString(),resolveNativeToolHistory.toString()];
  return { ...(nativeToolHistory ? { nativeToolHistory } : {}), systemPromptHash:snapshotHash({version:'interaction-v4',protocol,correctionRetries,reasoningModel,reasoningPolicy,interactions,implementation}),
    toolSchemaHash:snapshotHash(scenarios.map(s=>({id:s.id,tools:(s.requirements as any)?.executionWorld?.tools,
      shell:(s.requirements as any)?.executionShell?{command:'string'}:null,
      agent:(s.requirements as any)?.agentLoop?RETAIL_TOOLS.filter(t=>!(s.requirements as any).agentLoop.tools?.length||(s.requirements as any).agentLoop.tools.includes(t.name)):null,
      toolSchema:(s as any).toolSchema})).sort((a,b)=>a.id.localeCompare(b.id)).concat([{implementation:[worldToolDefinitions.toString(),nativeToolName.toString()]}] as any))};
}
