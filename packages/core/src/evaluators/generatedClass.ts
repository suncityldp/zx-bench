import type { CriterionResult, ScenarioResult } from '@zxbench/types';
import { isDeepStrictEqual } from 'node:util';

type Members = { attributes: string[]; methods: string[] };
type Edge = { kind: 'inheritance' | 'association' | 'composition'; from: string; to: string; fromMultiplicity: string | null; toMultiplicity: string | null; label: string | null };
export type GeneratedClassContract = { profile: 'declared-class-subset-v1'; classes: Record<string, Members>; edges: Edge[] };
const edgeKey = (e: Edge) => JSON.stringify([e.kind, e.from, e.to, e.fromMultiplicity, e.toMultiplicity, e.label]);
const canonicalClasses = (c: Record<string, Members>) => Object.fromEntries(Object.keys(c).sort().map(k => [k, { attributes: [...new Set(c[k].attributes)].sort(), methods: [...new Set(c[k].methods)].sort() }]));

/** Deliberately implements the published one-task subset, not the full Mermaid language. */
export function parseDeclaredClassSubset(output: string) {
  let text = output.trim();
  const fence = text.match(/^```mermaid\s*\r?\n([\s\S]*?)\r?\n```$/);
  if (fence) text = fence[1];
  const lines = text.split(/\r?\n/).map(s => s.trim()).filter(s => s && !s.startsWith('%%'));
  const classes: Record<string, Members> = Object.create(null); const edges: Edge[] = []; const errors: string[] = [];
  const ensure = (name: string) => { classes[name] ??= { attributes: [], methods: [] }; };
  function member(name: string, value: string) {
    const m = value.match(/^[+\-#~]?([A-Za-z_][A-Za-z_0-9]*)(\(\))?$/);
    if (!m) { errors.push(`Unsupported member syntax: ${name}: ${value}`); return; }
    ensure(name); classes[name][m[2] ? 'methods' : 'attributes'].push(m[1] + (m[2] ?? ''));
  }
  if (lines.shift() !== 'classDiagram') errors.push('First significant line must be classDiagram');
  let active: string | null = null;
  for (const line of lines) {
    if (active !== null) {
      if (line === '}') active = null; else member(active, line);
      continue;
    }
    const declaration = line.match(/^class\s+([A-Za-z_][A-Za-z_0-9]*)(?:\s*(\{))?$/);
    if (declaration) { ensure(declaration[1]); if (declaration[2]) active = declaration[1]; continue; }
    const externalMember = line.match(/^([A-Za-z_][A-Za-z_0-9]*)\s*:\s*(.+)$/);
    if (externalMember) { member(externalMember[1], externalMember[2]); continue; }
    const relation = line.match(/^([A-Za-z_][A-Za-z_0-9]*)(?:\s*"(1|0\.\.\*|1\.\.\*)")?\s*(<\|--|--\|>|\*--|--\*|-->|<--)\s*(?:"(1|0\.\.\*|1\.\.\*)"\s*)?([A-Za-z_][A-Za-z_0-9]*)(?:\s*:\s*([A-Za-z_][A-Za-z_0-9]*))?$/);
    if (!relation) { errors.push(`Unsupported statement: ${line}`); continue; }
    const [, left, lm, arrow, rm, right, label] = relation; ensure(left); ensure(right);
    const kind = arrow.includes('|') ? 'inheritance' : arrow.includes('*') ? 'composition' : 'association';
    const reversed = ['--|>', '--*', '<--'].includes(arrow);
    if (kind === 'inheritance' ? !!(lm || rm || label) : !(lm && rm && label)) {
      errors.push(`Missing or disallowed multiplicity/label: ${line}`); continue;
    }
    edges.push({ kind, from: reversed ? right : left, to: reversed ? left : right, fromMultiplicity: (reversed ? rm : lm) ?? null, toMultiplicity: (reversed ? lm : rm) ?? null, label: label ?? null });
  }
  if (active !== null) errors.push('Unclosed class body');
  return { classes: canonicalClasses(classes), edges: edges.sort((a, b) => edgeKey(a).localeCompare(edgeKey(b))), errors };
}

export function evaluateGeneratedClass(output: string, contract: GeneratedClassContract): Partial<ScenarioResult> {
  if (contract.profile !== 'declared-class-subset-v1' || !contract.classes || !Array.isArray(contract.edges)) return { totalScore: 0, environmentError: true, evidence: ['Declared class contract unavailable'] };
  const parsed = parseDeclaredClassSubset(output); const expectedClasses = canonicalClasses(contract.classes);
  const expectedEdges = contract.edges.map(edgeKey).sort(); const actualEdges = parsed.edges.map(edgeKey).sort();
  const criteria: CriterionResult[] = [];
  const add = (id: string, description: string, pass: boolean, evidence: string) => criteria.push({ id, description, status: pass ? 'pass' : 'fail', critical: true, evidence, source: 'verified' });
  add('class_subset_syntax', 'Original diagram obeys the explicitly published Mermaid subset', parsed.errors.length === 0, parsed.errors.length ? parsed.errors.join('; ') : 'Declared subset parsed without repair');
  add('class_direct_members', 'Exact class set and directly owned fields/methods, independent of declaration/member order', isDeepStrictEqual(parsed.classes, expectedClasses), isDeepStrictEqual(parsed.classes, expectedClasses) ? 'Exact classes/direct members' : `Observed classes/members: ${JSON.stringify(parsed.classes)}`);
  const edgePass = isDeepStrictEqual(actualEdges, expectedEdges);
  add('class_semantic_edges', 'Exact edge multiset, inheritance/arrow direction, composition owner, endpoint multiplicities and labels', edgePass, edgePass ? 'Exact normalized semantic edges' : `Missing: ${expectedEdges.filter(x => !actualEdges.includes(x)).join('; ')}; Unexpected: ${actualEdges.filter(x => !expectedEdges.includes(x)).join('; ')}; edgeCount=${actualEdges.length}/${expectedEdges.length}`);
  return { totalScore: criteria.every(x => x.status === 'pass') ? 100 : 0, criterionResults: criteria, axisScores: { syntax_parse: parsed.errors.length ? 0 : 100, field_constraints: isDeepStrictEqual(parsed.classes, expectedClasses) ? 100 : 0, cross_field_consistency: edgePass ? 100 : 0 }, axisEvidence: { syntax_parse: 'verified', field_constraints: 'verified', cross_field_consistency: 'verified' }, axisCoverage: 1, evidence: ['Published finite Mermaid subset; no full-language parser/rendering or global modeling claim'] };
}
