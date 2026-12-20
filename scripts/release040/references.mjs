import * as exam from '../../packages/core/dist/evaluationLab/evidenceExam/index.js';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const manifest=JSON.parse(fs.readFileSync(new URL('../../data/release040/offline/manifest.json',import.meta.url)));
const parts=exam.buildEvidenceExam().parts;
const jobs=[];
for (const [id,e] of Object.entries(manifest.entries)) {
 if(!['citation','progressive'].includes(e.route)) continue;
 const v=e.baseVersion;
 const base=parts.find(x=>x.id===id);
 const revise=new Map([
 [exam.EVIDENCE_STATUS_VERSION,exam.buildEvidenceStatusRevision],
 [exam.EVIDENCE_SUPPORT_VERSION,exam.buildEvidenceSupportRevision],
 [exam.EVIDENCE_CITATIONS_VERSION,exam.buildCitationRevision],
 [exam.EVIDENCE_CLARIFICATION_VERSION,exam.buildEvidenceClarification],
 [exam.EVIDENCE_FIELDS_VERSION,exam.buildEvidenceFieldsRevision],
 [exam.EVIDENCE_PUBLIC_CONTRACT_VERSION,exam.buildPublicEvidenceRevision],
 ['1.2.0',exam.buildRevisedEvidencePart]]).get(v);
 const part=(exam.usesSchemaEvidence(v)?exam.buildSchemaEvidenceRevision(base):revise?.(base))??base;
 jobs.push({id,answer:exam.referenceOutput(part,v)});
}
assert.equal(jobs.length,88);
export default jobs;
