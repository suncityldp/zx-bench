import fs from 'node:fs';
import {describe,it,expect} from 'vitest';
import {releaseQuality} from './releaseQuality.js';
it('discloses public distribution and treats metadata gaps as pending evidence',()=>{
 const scenarios=JSON.parse(fs.readFileSync(new URL('../../../data/scenarios/benchmark.json',import.meta.url),'utf8'));
 const report=releaseQuality(scenarios);
 expect(report.distribution).toEqual({public:973,confidentialHoldout:0,exposedLegacyPrivateLabels:217});
 expect(report.semanticRubricCount).toBe(58);
 expect(report.missingGoldSourceField).toBe(280);
 expect(report.rows.every(row=>row.promptTokens===null)).toBe(true);
 expect(report.rows.find(row=>row.id==='FR-011')?.hasReferenceMaterial).toBe(true);
});
