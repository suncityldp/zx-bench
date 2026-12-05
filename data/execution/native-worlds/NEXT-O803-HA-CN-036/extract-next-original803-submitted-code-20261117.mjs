import {rankBlocks,heuristicExtractCode} from 'file:///J:/AI/zxbench-next-data/verification/version-integration-20261111/v147/workspace/packages/core/dist/evaluators/codeRepair.js';

export function extractSubmittedCode(output,language,functionName){
 const blocks=[...output.matchAll(/```(?:[\w+-]*)\s*\n([\s\S]*?)```/g)].map(match=>match[1].trim()).filter(Boolean);
 return rankBlocks(blocks,functionName,language)[0]??heuristicExtractCode(output,language,functionName);
}
