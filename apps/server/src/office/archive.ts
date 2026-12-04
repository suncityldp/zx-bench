import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type { OfficeDecision, OfficeEvidence, OfficeReport, OfficeReportSummary, OfficeRequirement } from '@zxbench/types';

type RecordValue = Record<string, any>;
export class OfficeArchiveError extends Error {
  constructor(public code: 'OFFICE_NOT_FOUND' | 'OFFICE_EVIDENCE_INVALID' | 'OFFICE_ARCHIVE_UNAVAILABLE') { super(code); }
}
const fail = (): never => { throw new OfficeArchiveError('OFFICE_EVIDENCE_INVALID'); };
const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const digest = (v: unknown): string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v) ? v : fail();
const text = (v: unknown): string => typeof v === 'string' && v.length <= 20000 ? v : fail();
const list = (v: unknown): any[] => Array.isArray(v) && v.length <= 512 ? v : fail();
const texts = (v: unknown): string[] => list(v).map(text);
const decisions = new Set(['pass', 'fail', 'review_required', 'unmeasured', 'invalid_measurement']);
const decision = (v: unknown): OfficeDecision => decisions.has(String(v)) ? v as OfficeDecision : fail();
const inside = (root: string, candidate: string) => {
  const rel = path.relative(root, candidate);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
};
const count = (v: unknown): number => Number.isSafeInteger(v) && Number(v) >= 0 ? Number(v) : fail();
const observedNumber = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
const downloadable = (relative: string) => !/(^|\/)(private|qa|qualified-source)(\/|$)/i.test(relative) &&
  /\.(?:png|jpe?g|pdf|docx|xlsx|md|txt)$/i.test(relative) && !/(^|\/)~\$/.test(relative);
export interface OfficeArchiveOptions { workspaceRoot?: string; storageRoot?: string; registryPath?: string }

/** Only source-registered snapshots are readable; no user-selected filesystem paths or model calls. */
export class OfficeArchive {
  private workspace: string; private registry: string;
  constructor(private options: OfficeArchiveOptions = {}) {
    this.workspace = options.workspaceRoot ?? fileURLToPath(new URL('../../../../', import.meta.url));
    this.registry = options.registryPath ?? path.join(this.workspace, 'data/office/report-registry.json');
  }
  private async storage() {
    if (this.options.storageRoot) return path.resolve(this.options.storageRoot);
    const config = JSON.parse(await fs.readFile(path.join(this.workspace, 'OFFICE_STORAGE.json'), 'utf8'));
    if (typeof config.officeDataRoot !== 'string' || !config.officeDataRoot.trim()) fail();
    const resolved=path.resolve(this.workspace,config.officeDataRoot);
    if(resolved===path.resolve(this.workspace)) fail();
    return resolved;
  }
  private async catalog(): Promise<RecordValue[]> {
    const value = JSON.parse(await fs.readFile(this.registry, 'utf8'));
    if (value.schemaVersion !== 1 || value.purpose !== 'office-readonly-report-registry') fail();
    const entries = list(value.reports), ids = new Set<string>();
    for (const entry of entries) {
      if (!/^[a-z0-9-]{1,64}$/.test(entry.id) || ids.has(entry.id)) fail();
      ids.add(entry.id); digest(entry.sha256); text(entry.path); text(entry.title);
    }
    return entries;
  }
  private async safeRead(root: string, relative: string, maxBytes = 64 * 1024 * 1024) {
    // Absolute paths are never accepted from reference fields, including Windows paths on POSIX.
    if (!relative || path.isAbsolute(relative) || /^[a-z]:|^\\|\\|\0/i.test(relative)) fail();
    const target = path.resolve(root, relative);
    if (!inside(root, target)) fail();
    let parent = root;
    if ((await fs.lstat(parent)).isSymbolicLink()) fail();
    for (const part of path.relative(root, target).split(path.sep)) {
      parent = path.join(parent, part);
      if ((await fs.lstat(parent)).isSymbolicLink()) fail();
    }
    const handle = await fs.open(target, 'r');
    try {
      const stat = await handle.stat(); if (!stat.isFile() || stat.size > maxBytes) fail();
      const bytes = await handle.readFile(); if (bytes.length > maxBytes) fail();
      return bytes;
    } finally { await handle.close(); }
  }
  private async load(id: string) {
    const entry = (await this.catalog()).find(e => e.id === id);
    if (!entry) throw new OfficeArchiveError('OFFICE_NOT_FOUND');
    const root = await this.storage();
    const raw = await this.safeRead(root, entry.path, 8 * 1024 * 1024);
    if (hash(raw) !== entry.sha256) fail();
    const report = JSON.parse(raw.toString('utf8'));
    if (report.schemaVersion !== 1 || report.formalEligible !== false || report.originalAnswersOrFirstGradesModified !== false ||
        !/^office-development-acceptance-report-0\.(?:[23]|4-recorded-evaluations)$/.test(report.revision)) fail();
    const files = new Map<string, { bytes: Buffer; relative: string; sha256: string }>();
    let readBytes = raw.length;
    const evidence = async (ref: RecordValue, reviewAttachment = false): Promise<OfficeEvidence> => {
      const relative = text(ref.path), expected = digest(ref.sha256), fileId = hash(relative + ':' + expected).slice(0, 32);
      let file = files.get(fileId);
      if (!file) {
        const bytes = await this.safeRead(root, relative);
        readBytes += bytes.length; if (readBytes > 256 * 1024 * 1024) fail();
        const actual = hash(bytes);
        if (actual !== expected) {
          if (!reviewAttachment) fail();
          return {id:fileId,name:path.basename(relative),sha256:expected,actualSha256:actual,
            bytes:bytes.length,locator:text(ref.locator),integrity:'changed'};
        }
        file = { bytes, relative, sha256: expected }; files.set(fileId, file);
      }
      return { id: fileId, name: path.basename(relative), sha256: expected, bytes: file.bytes.length,
        locator: text(ref.locator), ...(downloadable(relative) ? { downloadUrl: `/api/office/reports/${id}/files/${fileId}` } : {}) };
    };
    await evidence(report.diagnosisLedger);
    if (report.executionContextEvidence) await evidence(report.executionContextEvidence);
    const identities = new Set<string>();
    const runs: OfficeReport['runs'] = [];
    for (const run of list(report.runs)) {
      const identity = run.runIdentity;
      if (identity.mode !== 'development' || identity.caseId !== run.caseId || run.formalEligible !== false ||
          run.productInputIntegrity !== 'unmeasured') fail();
      const runId = hash(JSON.stringify([identity.caseId, identity.product, identity.attempt])).slice(0, 24);
      if (identities.has(runId)) fail(); identities.add(runId);
      const artifactPath = path.resolve(text(run.artifactPath)); if (!inside(root, artifactPath)) fail();
      const artifact = await evidence({ path: path.relative(root, artifactPath).split(path.sep).join('/'),
        sha256: run.artifactSha256, locator: '首次封存交付原件' });
      const receiptRelative = path.relative(root, path.join(path.dirname(artifactPath), '..', 'office-receipt.json')).split(path.sep).join('/');
      await evidence({ path: receiptRelative, sha256: run.trustedReceiptSha256, locator: '首次收据' });
      await evidence(run.firstEvaluation); await evidence(run.independentReview);
      const first = JSON.parse(files.get(hash(run.firstEvaluation.path + ':' + run.firstEvaluation.sha256).slice(0,32))!.bytes.toString('utf8'));
      const review = JSON.parse(files.get(hash(run.independentReview.path + ':' + run.independentReview.sha256).slice(0,32))!.bytes.toString('utf8'));
      for (const field of ['caseId','manifestSha256','artifactSha256','trustedReceiptSha256']) {
        if (first[field] !== run[field] || review[field] !== run[field]) fail();
      }
      if (first.overallAcceptance !== run.firstAutomatedAcceptance) fail();
      let recordedEvaluation: OfficeEvidence | undefined;
      if (run.recordedEvaluation) {
        recordedEvaluation = await evidence(run.recordedEvaluation);
        const saved = JSON.parse(files.get(recordedEvaluation.id)!.bytes.toString('utf8'));
        for (const field of ['caseId','manifestSha256','artifactSha256','trustedReceiptSha256']) {
          if (saved[field] !== run[field]) fail();
        }
        for (const field of ['caseId','contract','product','attempt','mode']) {
          if (saved.runIdentity[field] !== identity[field]) fail();
        }
        if (saved.overallAcceptance !== run.latestAutomatedAcceptance) fail();
      } else if (report.revision === 'office-development-acceptance-report-0.4-recorded-evaluations') fail();
      const evidenceChanges = new Map<string,OfficeEvidence>();
      for (const ref of list(review.supportingEvidence ?? [])) {
        const item = await evidence(ref,true);
        if (item.integrity === 'changed') evidenceChanges.set(item.id,item);
      }
      const requirements: OfficeRequirement[] = [];
      for (const req of list(run.requirements)) {
        const refs: OfficeEvidence[] = [];
        for (const ref of list(req.evidence ?? [])) {
          const item = await evidence(ref,true); refs.push(item);
          if (item.integrity === 'changed') evidenceChanges.set(item.id,item);
        }
        const recorded = decision(req.decision);
        const changed = refs.some(item=>item.integrity==='changed');
        const automated = decision(req.automatedDecision ?? req.decision);
        const verdict = changed ? automated === 'fail' ? 'fail' : 'review_required' : recorded;
        if (req.kind === 'input-integrity' && verdict !== 'unmeasured') fail();
        requirements.push({ id: text(req.id), description: text(req.description), kind: text(req.kind), decision: verdict,
          automatedDecision: automated, ...(changed ? {recordedDecision:recorded} : {}),
          ...(req.reviewDecision ? { reviewDecision: decision(req.reviewDecision) } : {}),
          summary: text(req.reviewSummary ?? req.evidenceScope), scope: text(req.evidenceScope),
          issueIds: texts(req.diagnosisIssueIds ?? []), evidence: refs });
      }
      const business = requirements.find(x => x.kind === 'business-output')?.decision ?? fail();
      const directEvidenceChanged = requirements.some(req=>req.recordedDecision!==undefined);
      const recordedAcceptance = decision(run.combinedAcceptance);
      const acceptance = directEvidenceChanged && recordedAcceptance !== 'invalid_measurement'
        ? requirements.some(req=>req.decision==='fail') ? 'fail'
          : requirements.some(req=>req.decision==='review_required'||req.decision==='unmeasured') ? 'review_required' : 'pass'
        : recordedAcceptance;
      runs.push({ id: runId, caseId: text(run.caseId), product: text(identity.product), attempt: text(identity.attempt), mode: 'development',
        firstAcceptance: decision(run.firstAutomatedAcceptance), currentAutomatedAcceptance: decision(run.latestAutomatedAcceptance),
        acceptance, ...(directEvidenceChanged ? {recordedAcceptance} : {}),
        ...(recordedEvaluation ? {recordedEvaluation} : {}), evidenceChanges:[...evidenceChanges.values()],
        business, reviewedAt: text(run.reviewedAt), reviewer: text(run.reviewer),
        artifact, requirements, notExercised: texts(run.notExercisedInFrozenInputs), cost: {
          observedIntervalSeconds: observedNumber(run.cost.operatorObservedIntervalSeconds),
          operatorInterventions: observedNumber(run.cost.operatorInterventionEvents), humanActiveSeconds: null, productCost: null } });
    }
    const issues: OfficeReport['issues'] = [];
    const issueIds = new Set<string>();
    for (const issue of list(report.diagnosisIssues)) {
      if (issueIds.has(issue.id)) fail(); issueIds.add(text(issue.id));
      const refs: OfficeEvidence[] = []; for (const ref of list(issue.evidence)) refs.push(await evidence(ref));
      issues.push({ id: text(issue.id), category: text(issue.category), status: text(issue.diagnosisStatus), scope: text(issue.scope),
        observed: text(issue.observed), expected: text(issue.expected), hypothesis: text(issue.hypothesis),
        alternatives: texts(issue.alternativeExplanations), unknowns: texts(issue.remainingUnknowns),
        repairStatus: text(issue.repairStatus), nextAction: text(issue.nextAction), evidence: refs });
    }
    for (const run of runs) for (const req of run.requirements) {
      if (req.issueIds.some(id => !issueIds.has(id)) || (req.decision === 'fail' && !req.issueIds.length)) fail();
    }
    const byProduct: Record<string, number> = {};
    runs.forEach(run => { byProduct[run.product] = (byProduct[run.product] ?? 0) + 1; });
    if (count(report.counts.completedReceipts) !== runs.length || count(report.counts.uniqueCases) !== new Set(runs.map(r=>r.caseId)).size ||
        report.counts.formalQualifiedRuns !== 0) fail();
    const data: OfficeReport = { id, title: entry.title, createdAt: text(report.createdAt), sourceSha256: entry.sha256,
      counts: { completed: runs.length, cases: new Set(runs.map(r=>r.caseId)).size, byProduct, formal: 0 },
      runs, issues, gates: list(report.releaseGates).map(g => ({id:text(g.id),status:text(g.status),action:text(g.action)})),
      limitations: texts(report.limitations), state: text(report.state), formalEligible:false,
      evidenceIntegrity: runs.some(run=>run.evidenceChanges!.length) ? 'review-evidence-changed' : 'verified',
      evidenceTruth: 'operator-attestations' };
    return { data, files };
  }
  async reports(): Promise<OfficeReportSummary[]> {
    const rows: OfficeReportSummary[] = [];
    for (const entry of await this.catalog()) {
      const { data } = await this.load(entry.id);
      const { runs, issues, gates, limitations, state, formalEligible, evidenceIntegrity, evidenceTruth, ...summary } = data;
      rows.push(summary);
    }
    return rows;
  }
  async report(id: string) { return (await this.load(id)).data; }
  async file(reportId: string, fileId: string) {
    const { files } = await this.load(reportId); const file = files.get(fileId);
    if (!file || !downloadable(file.relative)) throw new OfficeArchiveError('OFFICE_NOT_FOUND');
    return { bytes: file.bytes, name: path.basename(file.relative), sha256: file.sha256 };
  }
}
