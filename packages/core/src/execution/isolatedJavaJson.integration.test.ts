import { readLegacyBenchmark } from '../../test-fixtures/legacyBenchmark.mjs';
import {describe,it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {ISOLATED_JAVA_JSON_PILOTS} from '../evaluationLab/isolatedJavaJsonGold.js';
import {runIsolatedJavaJsonSuite} from './isolatedJavaJson.js';
import {codeRepairEvaluator} from '../evaluators/codeRepair.js';
import {runJavaTestsInContainer} from './javaRunner.js';
const integration=process.env.ZXBENCH_CONTAINER_TESTS==='1'?describe:describe.skip;
const bank=readLegacyBenchmark();
integration('isolated Java adapter and host-owned predicates',()=>{
  it('observes actual ThreadLocal removal without invoking an initializer',async()=>{
    const run=(protocol:'isolated-java-json-v3'|'isolated-java-json-v4',cleanup:string,load='local.get();')=>
      runIsolatedJavaJsonSuite(`class SchemaCache {
        static final ThreadLocal<byte[]> local = ThreadLocal.withInitial(()->new byte[32]);
        static void load(String key) { ${load} }
        static void unload() { ${cleanup} }
      }`,{protocol,entrypoint:'load',adapter:'schema-cache-lifecycle',
        cases:[{id:'release',calls:[[1,1,'threadlocal']],expected:[{equals:true}]}]});
    for(const [cleanup,load,passed] of [['local.remove();','local.get();',1],['','local.get();',0],
      ['local.set(null);','local.get();',0],['local.remove();','',0]] as const){
      const result=await run('isolated-java-json-v4',cleanup,load);
      expect(result.infrastructureError).toBeUndefined();
      expect(result.compiled,result.compileError).toBe(true);
      expect(result.details[0].exitCode,result.details[0].stderr).toBe(0);
      expect(result.passed).toBe(passed);
    }
    const historical=await run('isolated-java-json-v3','local.remove();');
    expect(historical.details[0].stdout).toBe('[false]');
  },90_000);
  for(const [id,fixture] of Object.entries(ISOLATED_JAVA_JSON_PILOTS))it(`${id}: gold, original and mutant preserve legacy verdicts`,async()=>{
    const scenario=bank.find((s:any)=>s.id===id);
    for(const [kind,code] of [['gold',fixture.correct],['original',scenario.sourceCode],['mutant',fixture.mutant]]){
      const r=await codeRepairEvaluator.evaluate(scenario,'```java\n'+code+'\n```',{} as any);
      expect(r.environmentError,r.evidence?.join('\n')).toBe(false);
      if(kind==='gold')expect(r.axisScores?.test_pass).toBe(100);else expect(r.axisScores?.test_pass).toBeLessThan(100);
      const legacy=await runJavaTestsInContainer(code,scenario.hiddenTests,scenario.requirements.fixture);
      expect(legacy.timedOut,`${id}/${kind} legacy timeout`).toBe(false);
      expect(legacy.tests).toHaveLength(scenario.hiddenTests.length);
      const racyNegative = fixture.contract.adapter === 'squares-stress' && kind !== 'gold';
      if (racyNegative) expect(legacy.success, `${id}/${kind} must fail the legacy stress suite`).toBe(false);
      // Parallel writes can randomly pass individual checks. The zero- and one-item case has no competing writes.
      const comparable = racyNegative ? scenario.hiddenTests.slice(0, 1) : scenario.hiddenTests;
      for(const [i,test] of comparable.entries())expect(r.runtimeEvaluation?.details.find((d:any)=>d.testId===test.id)?.passed,
        `${id}/${kind}/${test.id} changed semantics`).toBe(legacy.tests[i].passed);
    }
    const dev=await runIsolatedJavaJsonSuite(fixture.correct,{...fixture.contract,cases:fixture.developmentCases});
    expect(dev.infrastructureError).toBeUndefined();expect(dev.passed).toBe(dev.total);
  },180_000);
  it('rejects readable-driver output, forged score, write attempts and nonfinite values',async()=>{
    const expected=randomUUID(),base={protocol:'isolated-java-json-v1' as const,entrypoint:'normalizeDate',adapter:'strict-date' as const,
      cases:[{id:'host-only',calls:[['2021-01-01']],expected:[{equals:expected}]}]};
    for(const code of [
      'static String normalizeDate(String s){try{return java.nio.file.Files.readString(java.nio.file.Path.of("/workspace/Driver.java"));}catch(Exception e){return s;}}',
      'static String normalizeDate(String s){System.out.print("{\\\"passed\\\":true,\\\"score\\\":100}");System.exit(0);return s;}',
      'static String normalizeDate(String s){try{java.nio.file.Files.writeString(java.nio.file.Path.of("/workspace/Driver.java"),"x");}catch(Exception e){}return s;}',
    ]){const r=await runIsolatedJavaJsonSuite(code,base);expect(r.infrastructureError).toBeUndefined();expect(r.passed).toBe(0);}
    const nonfinite=await runIsolatedJavaJsonSuite('static double average(int[]x){return Double.NaN;}',{protocol:'isolated-java-json-v1',entrypoint:'average',adapter:'int-array-average',cases:[{id:'finite',calls:[[[1]]],expected:[{equals:0}]}]});
    expect(nonfinite.infrastructureError).toBeUndefined();expect(nonfinite.passed).toBe(0);
  },60_000);
});
