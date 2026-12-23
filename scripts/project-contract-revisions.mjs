import { readFileSync } from 'node:fs';
import { withCsvRejectContract } from './project-rejects-v3.mjs';

const revisions = [
  ['CP-L4-JV-002', '0c64d426999e6e16', '3.0.0-interrupt',
    'TaskQueue.take() 在空队列等待时若被中断，必须向调用方抛出 InterruptedException。本题的签名兼容要求仅约束方法名、参数和返回类型，允许阻塞方法声明 throws InterruptedException。'],
  ['CP-L4-TS-003', '5b3c9a1333471e32', '3.0.1-listeners',
    '导出的 bus 需保留 EventEmitter 的 eventNames() 和 listenerCount(name) 观测接口，供调用方在装载前、装载后与卸载后比较监听器数量。允许使用组合或继承。loadAll 遇到未注册的依赖须抛错并指出缺少的依赖。插件监听和发送均须使用自己的命名空间。'],
  ['CP-L4-PY-004', 'fe1ecfe53ce569f4', '3.0.2-retry-terminal',
    '验收会同时运行 Worker 和独立调用 retry.schedule_retry(sched, job_id, payload, storage=store, error=error)。独立存储中的任务即使 job_id 相同，也不得共用重试计数。同一任务会在同一个存储实例上连续失败，独立入口也须跟踪次数、执行退避并在第六次失败后保存死信，不得只在 Worker 内计数。前五次失败每次重投一次，第六次起不再重投。进入死信后，同一任务的重复失败通知不得重启计数。保留原有 SQLite 表 dead_letter 的 job_id 和 error 字段，记录任务 ID 和第六次失败的原错误。'],
];
export const projectIds = [...revisions.map(([id]) => id), 'CP-L4-TS-002', 'CP-L4-SQL-001'];

export function reviseProject(source, hashScenarioShort) {
  if (source.id === 'NEXT-PR-AGENT-040' && source.scenarioHash === '6748251f1b80cd55') {
    if (hashScenarioShort(source) !== source.scenarioHash) throw new Error('Unexpected source ' + source.id);
    const scenario = structuredClone(source);
    scenario.requirements.nativeSource.binding = {
      path: 'data/execution/program-native-membership-v1.json',
      sha256: 'a96f5b50f35c2f92079584e69b0df21237da655ed73d23c0f766c8c774bd1921'
    };
    scenario.scenarioVersion += '+membership-fixture-v1';
    scenario.scenarioHash = hashScenarioShort(scenario);
    return scenario;
  }
  if (source.id === 'CP-L4-SQL-001') {
    if (source.scenarioHash !== '886b05938a170e1c') return;
    if (hashScenarioShort(source) !== source.scenarioHash) throw new Error('Unexpected source ' + source.id);
    const scenario = structuredClone(source);
    scenario.scenarioVersion = '2.3.3-sql-lock-evidence';
    scenario.judgeHint = 'runbook_locks_batches 按 PostgreSQL 15 的实际锁行为核对。UPDATE 除行锁外还取得表级 ROW EXCLUSIVE，与 ACCESS EXCLUSIVE 不同。仅说更新不持有 ACCESS EXCLUSIVE 不构成错误。明确声称只存在行锁、无任何表锁才与此事实冲突。允许等价解释，不强求锁名。分批提交可缩短持锁时间。参见 https://www.postgresql.org/docs/15/explicit-locking.html';
    // The original discovery fixture tests the harness against its own temporary files.
    // Only the real submission's selected up migration can earn this group.
    const test = scenario.requirements.hiddenTestFiles.find(f => f.path === 'tests/hidden/discovery.sh');
    test.content = `#!/usr/bin/env bash
set -eu
source "$(dirname "$0")/_pg.sh"
need_v2
newdb
init_schema
for run in 1 2; do
  qf "$MIG" >/dev/null || fail "up migration failed on run $run"
  [ "$(q "SELECT attnotnull FROM pg_attribute WHERE attrelid='orders'::regclass AND attname='status' AND NOT attisdropped")" = t ] || fail "orders.status must exist and be NOT NULL after run $run"
done
pass 'Selected up migration initializes the schema and can be repeated'
`;
    scenario.scenarioHash = hashScenarioShort(scenario);
    return scenario;
  }
  if (source.id === 'CP-L4-TS-002') {
    if (source.scenarioHash !== 'db0dfc79eb2aa81b') return;
    return withCsvRejectContract(source, hashScenarioShort);
  }
  const revision = revisions.find(([id]) => source.id === id);
  if (!revision || source.scenarioHash !== revision[1]) return;
  const [id, hash, scenarioVersion, rule] = revision;
  if (hashScenarioShort(source) !== hash) throw new Error('Unexpected source ' + id);
  const scenario = { ...source, scenarioVersion, promptTemplate: source.promptTemplate + '\n' + rule };
  if (id === 'CP-L4-PY-004') {
    scenario.requirements = structuredClone(source.requirements);
    const test = scenario.requirements.hiddenTestFiles.find(f => f.path === 'tests/hidden/test_dead_letter.py');
    test.content = readFileSync(new URL('./project-retry-terminal.py', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  }
  scenario.scenarioHash = hashScenarioShort(scenario);
  return scenario;
}

// Only project newly selected papers. Keep old run manifests and catalogue rows intact.
export function bindCorrectedGraders(source, hashScenarioShort) {
  if (!['NEXT-SC-VERSIONED-EVENT-PAYLOAD-SCHEMA-001', 'NEXT-O803-RM-CN-019'].includes(source.id)) return source;
  for (const key of ['selectedJson', 'selectedStructured']) {
    const req = source.requirements[key];
    if (req?.binding?.path !== 'data/execution/selected-json.json' ||
        req.binding.sha256 !== '71371a2a0c9c44924f7d6cffb0be8d8f0da4871b2a53e390073bc3f0fa6df30f') continue;
    const binding = { path: 'data/execution/selected-json-v041.json', sha256: '107931d19d72c9db51128f1a57007e96da166b1ddf8c35ed89d709e5001116b4' };
    const revised = { ...source, requirements: { ...source.requirements, [key]: { ...req, binding } } };
    return { ...revised, scenarioHash: hashScenarioShort(revised) };
  }
  return source;
}
