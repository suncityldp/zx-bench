import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashScenarioShort } from '../contracts/canonicalize.js';
import type { Scenario } from '@zxbench/types';

type ExecutionPolicy = {
  network?: 'required' | 'disabled';
  dependencyPreflight?: { command: string; timeoutMs?: number };
  coldStartTimeoutIsEnvironmentError?: boolean;
};

type ProjectRepairScenario = Scenario & {
  requirements: { executionPolicy?: ExecutionPolicy; programRevision?: string };
};

const benchmarkPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../data/scenarios/benchmark.json',
);
const scenarios = JSON.parse(readFileSync(benchmarkPath, 'utf8')) as ProjectRepairScenario[];
const projectRepair = scenarios.filter((scenario) => scenario.grader === 'project_repair');

const NETWORK_REQUIRED_IDS = [
  'CP-L4-CS-001',
  'CP-L4-CS-002',
  'CP-L4-PY-001',
  'CP-L4-RS-001',
  'CP-L4-TS-001',
  'CP-L4-TS-002',
  'CP-L4-TS-003',
];

const expectedScenarioVersions: Record<string,string> = {
  "NEXT-PR-MULTI-GO-001": "2.0.0-project-contract",
  "NEXT-PR-MULTI-JS-001": "2.0.0-project-contract",
  "NEXT-PR-MULTI-GO-002": "2.0.0-project-contract",
  "NEXT-PR-MULTI-PY-001": "2.0.0-project-contract",
  "NEXT-PR-MULTI-PY-002": "2.0.0-project-contract",
  "NEXT-PR-MULTI-JS-002": "2.0.0-project-contract",
  "CP-L4-CC-001": "2.0.0-project-contract",
  "CP-L4-CS-001": "2.0.0-project-contract",
  "CP-L4-CS-002": "2.0.0-project-contract",
  "CP-L4-GO-001": "2.0.0-project-contract",
  "CP-L4-GO-002": "2.1.0-feed-lifecycle",
  "CP-L4-JS-001": "2.1.0-jobrunner-http",
  "CP-L4-JS-002": "2.2.0-thumbnail-cpu-envelope",
  "CP-L4-JV-001": "2.3.1-spring-config-contract",
  "CP-L4-JV-002": "2.1.0-batch-observation",
  "CP-L4-PY-001": "2.1.1-pipeline-batch1000",
  "CP-L4-PY-002": "2.1.0-gateway-drain",
  "CP-L4-PY-003": "2.1.0-project-recovery",
  "CP-L4-PY-004": "2.0.0-project-contract",
  "CP-L4-RS-001": "2.3.0-tokio-candidate-cache",
  "CP-L4-RS-002": "2.0.0-project-contract",
  "CP-L4-SH-001": "2.2.0-health-before-switch",
  "CP-L4-SQL-001": "2.3.1-sql-weight-wording",
  "CP-L4-TS-001": "2.0.0-project-contract",
  "CP-L4-TS-002": "2.1.0-stream-toolchain",
  "CP-L4-TS-003": "2.0.0-project-contract"
};

describe('project_repair executionPolicy 题库契约', () => {
  it('26 道工程题版本和 hash 与当前配置一致', () => {
    expect(projectRepair).toHaveLength(26);
    expect(projectRepair.filter(s => s.id.startsWith('NEXT-PR-MULTI-'))).toHaveLength(6);
    for (const scenario of projectRepair) {
      expect(scenario.graderVersion).toBe(['CP-L4-JV-001','CP-L4-SQL-001'].includes(scenario.id) ? '1.8.0' : '1.7.0');
      expect(scenario.scenarioVersion).toBe(expectedScenarioVersions[scenario.id]);
      expect(scenario.scenarioHash).toBe(hashScenarioShort(scenario));
    }
  });

  it('Rust 无锁文件的原始工作区允许生成依赖锁，不能使用 --locked', () => {
    const rust = projectRepair.find(s => s.id === 'CP-L4-RS-001')!;
    expect(rust.requirements.executionPolicy?.dependencyPreflight?.command).toBe('CARGO_HOME=/tmp/.cargo cargo fetch');
  });

  it('仅明确声明的 7 道题联网，均有原始工作区依赖预检', () => {
    const networkRequired = projectRepair
      .filter((scenario) => scenario.requirements.executionPolicy?.network === 'required')
      .map((scenario) => scenario.id)
      .sort();
    expect(networkRequired).toEqual([...NETWORK_REQUIRED_IDS].sort());

    for (const scenario of projectRepair.filter((s) => networkRequired.includes(s.id))) {
      const policy = scenario.requirements.executionPolicy!;
      expect(policy.dependencyPreflight?.command).toMatch(/\S/);
      expect(policy.dependencyPreflight?.timeoutMs).toBeGreaterThanOrEqual(10_000);
      expect(policy.coldStartTimeoutIsEnvironmentError).toBe(true);
    }
  });

  it('其余工程题没有联网策略，运行器将按默认禁网执行', () => {
    for (const scenario of projectRepair.filter((s) => !NETWORK_REQUIRED_IDS.includes(s.id))) {
      expect(scenario.requirements.executionPolicy?.network).not.toBe('required');
    }
  });
});
