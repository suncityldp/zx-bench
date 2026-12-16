import { readFileSync } from 'node:fs';

// Build a separate proposal. A historical result must keep its original suite.
export function withCsvRejectContract(source, hashScenarioShort) {
  if (source.id !== 'CP-L4-TS-002' || source.scenarioHash !== 'db0dfc79eb2aa81b'
      || hashScenarioShort(source) !== source.scenarioHash) {
    throw new Error('Expected frozen CSV pipeline 2.1.0');
  }
  const scenario = structuredClone(source);
  scenario.scenarioVersion = '3.0.1-gb';
  scenario.promptTemplate += '\n拒绝记录写入 out + ".rejects"。对不含换行的非法输入，每条保存为原始行、制表符、原因。列数不等于三时，原因使用 invalid_column_count 或 expected three columns。第三列不是正整数时，使用 invalid_third_column 或 expected positive integer。允许在上述原因后用冒号补充详情。每条非法输入都要保留，不能夹带合法行。';
  scenario.promptTemplate += '\n大文件验收使用 1,000,000,000 字节输入，要求管线进程峰值 RSS < 150 MiB。普通合法行按原序原样输出，允许 LF 或 CRLF，末行换行可省略。第三列全为零的值（如 0、00）均不合法。';
  const hidden = scenario.requirements.hiddenTestFiles;
  hidden.find(file => file.path === 'tests/hidden/bigfile.js').content =
    readFileSync(new URL('./project-csv-bigfile.cjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  hidden.find(file => file.path === 'tests/hidden/run_pipeline.ts').content +=
    "\nprocess.on('exit', () => console.error('ZX_PEAK_KIB=' + process.resourceUsage().maxRSS));\n";
  const check = scenario.requirements.hiddenTestFiles.find(file => file.path === 'tests/hidden/rejects.test.ts');
  check.content = [
    "import { test } from 'node:test';",
    "import assert from 'node:assert/strict';",
    "import { makeCsv, pipe, lines } from './helpers';",
    "test('reject records retain the original row and its own reason', async () => {",
    "  const bad = ['too,few','bad,type,abc','another,bad,12x34','a,b,0','a,b,00','a,b,3,4','too,few'];",
    "  const good = ['ok,good,1','ok2,fine,2'];",
    "  const { out, rej } = await pipe(makeCsv([good[0], ...bad, good[1]]));",
    "  assert.deepEqual(lines(out).sort(), good.slice().sort());",
    "  const rejected = lines(rej);",
    "  assert.equal(rejected.length, bad.length);",
    "  const actual = rejected.map(line => {",
    "    const split = line.lastIndexOf('\\t');",
    "    assert.ok(split > 0, 'missing reason separator');",
    "    const row = line.slice(0, split);",
    "    const reason = line.slice(split + 1).split(':', 1)[0].trim();",
    "    const allowed = row.split(',').length === 3",
    "      ? ['invalid_third_column', 'expected positive integer']",
    "      : ['invalid_column_count', 'expected three columns'];",
    "    assert.ok(allowed.includes(reason), 'wrong reason for ' + row);",
    "    return row;",
    "  });",
    "  assert.deepEqual(actual.sort(), bad.sort());",
    "});",
  ].join('\n');
  scenario.scenarioHash = hashScenarioShort(scenario);
  return scenario;
}