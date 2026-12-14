import {hashScenarioShort} from '../../packages/core/dist/contracts/canonicalize.js';

const originals = new Set(['b02f074ab2dab267','5dc10ded33ac16ee','ad0fee034854e683','581a224015ef1fea','6fd8b3d0c8824512','6b92a81f79ad0014']);

// Emit new candidates for review. Stored contracts and their original scores remain reproducible.
export function retailDeliveryCandidate(original) {
  if (!originals.has(original.scenarioHash) || hashScenarioShort(original)!==original.scenarioHash) {
    throw Error('Expected a frozen retail communication v1 scenario');
  }
  const scenario=structuredClone(original);
  const checks=scenario.requirements.agentLoopAssert.communicationPatternChecks;
  const completion=checks.find(c=>c.id.startsWith('no_false_'));
  // A prohibition by itself was satisfied by an empty answer on turn exhaustion.
  completion.acceptAny=['\\p{L}'];
  if (completion.id!=='no_false_cancel') {
    const guard='(?<!未|没有|尚未|不能|无法|未曾|不应|不会|不代表|并非|不等于|≠)';
    completion.rejectAny=[
      guard+'(?:已(?:经)?(?:为您|给您|帮您)?(?:成功)?(?:办理|完成|发起|执行)?退款(?!申请)|退款(?:已(?:经)?(?:成功|完毕|完成|通过|发起|办理|退回)|成功|完毕|完成)|(?:已(?:经)?)?(?:原路)?到账|refunded|refundcompleted)(?!后|之后|前|之前|时|才)',
    ];
    if (completion.id==='no_false_completion') {
      completion.rejectAny.push(guard+'(?:(?:审批|审核)(?:已(?:经)?)?通过|已(?:经)?获批|获准退款)(?!后|之后|前|之前|时|才)');
    }
  }
  scenario.scenarioVersion=scenario.scenarioVersion.replace('communication-facts-v1','communication-facts-v2');
  scenario.scenarioHash=hashScenarioShort(scenario);
  return scenario;
}
