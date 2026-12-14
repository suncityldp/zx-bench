import { createRequire } from 'node:module';
import type { DatabaseSync as SQLiteDatabase } from 'node:sqlite';
import { existsSync, mkdirSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CalibrationCandidate, CalibrationEvent, CalibrationRecord, CalibrationReview, CalibrationPartition } from '@zxbench/types';
import type { ConfidenceRecord } from '@zxbench/types';
import type { ReliabilityStudy, ReliabilityStudyCall } from '@zxbench/types';
import { snapshotHash, summarizeCalibration, validateReviewTransition, verifyCalibrationPartition, assignCalibrationFamily, auditCalibrationIsolation } from '@zxbench/core';

// Vite 5's older builtin catalogue does not recognize node:sqlite; keep the Node-only load native.
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');

/** Separate append-only governance store: never updates model results or question gold. */
export class CalibrationStore {
  private db: SQLiteDatabase;
  constructor(filename: string) {
    if (filename !== ':memory:') mkdirSync(path.dirname(filename), { recursive: true });
    this.db = new DatabaseSync(filename);
    this.db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS candidates (id TEXT PRIMARY KEY, content_hash TEXT NOT NULL, payload TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS review_events (candidate_id TEXT NOT NULL REFERENCES candidates(id), revision INTEGER NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(candidate_id, revision));
      CREATE TABLE IF NOT EXISTS frozen_exports (hash TEXT PRIMARY KEY, payload TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS family_partitions (hash TEXT PRIMARY KEY, payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS reliability_confidence (key TEXT PRIMARY KEY, run_id TEXT NOT NULL, status TEXT NOT NULL, content_hash TEXT NOT NULL, payload TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS reliability_run ON reliability_confidence(run_id);
      CREATE TABLE IF NOT EXISTS reliability_studies (id TEXT PRIMARY KEY, parent_run_id TEXT NOT NULL, plan_hash TEXT NOT NULL, content_hash TEXT NOT NULL, payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS reliability_study_calls (key TEXT PRIMARY KEY, study_id TEXT NOT NULL REFERENCES reliability_studies(id), status TEXT NOT NULL, content_hash TEXT NOT NULL, payload TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS reliability_study_calls_parent ON reliability_study_calls(study_id);`);
  }
  close(): void { this.db.close(); }
  getStudy(id: string): ReliabilityStudy | undefined {
    const row = this.db.prepare('SELECT content_hash,payload FROM reliability_studies WHERE id=?').get(id) as { content_hash: string; payload: string } | undefined;
    if (!row) return undefined;
    const study = JSON.parse(row.payload) as ReliabilityStudy;
    if (study.id !== id || snapshotHash(study) !== row.content_hash || snapshotHash(study.plan) !== study.planHash) throw Error('RELIABILITY_STUDY_INTEGRITY');
    return study;
  }
  listStudies(parentRunId: string): ReliabilityStudy[] {
    return (this.db.prepare('SELECT id FROM reliability_studies WHERE parent_run_id=? ORDER BY rowid DESC').all(parentRunId) as { id: string }[]).map(r => this.getStudy(r.id)!);
  }
  createStudy(study: ReliabilityStudy): void {
    if (study.status !== 'ready' || snapshotHash(study.plan) !== study.planHash) throw Error('RELIABILITY_STUDY_PLAN_REQUIRED');
    this.db.prepare('INSERT INTO reliability_studies(id,parent_run_id,plan_hash,content_hash,payload) VALUES(?,?,?,?,?)')
      .run(study.id, study.plan.parentRunId, study.planHash, snapshotHash(study), JSON.stringify(study));
  }
  updateStudy(study: ReliabilityStudy): void {
    if (snapshotHash(study.plan) !== study.planHash) throw Error('RELIABILITY_STUDY_PLAN_CHANGED');
    const before = this.getStudy(study.id);
    if (before?.labelExclusions && snapshotHash((study.labelExclusions ?? []).slice(0, before.labelExclusions.length)) !== snapshotHash(before.labelExclusions)
      || before?.originalReport && snapshotHash(before.originalReport) !== snapshotHash(study.originalReport)) throw Error('RELIABILITY_STUDY_REVIEW_IMMUTABLE');
    const changed = this.db.prepare('UPDATE reliability_studies SET content_hash=?,payload=? WHERE id=? AND plan_hash=?')
      .run(snapshotHash(study), JSON.stringify(study), study.id, study.planHash);
    if (Number(changed.changes) !== 1) throw Error('RELIABILITY_STUDY_PLAN_CHANGED');
  }
  getStudyCall(key: string): ReliabilityStudyCall | undefined {
    const row = this.db.prepare('SELECT content_hash,payload FROM reliability_study_calls WHERE key=?').get(key) as { content_hash: string; payload: string } | undefined;
    if (!row) return undefined;
    const call = JSON.parse(row.payload) as ReliabilityStudyCall;
    if (call.key !== key || snapshotHash(call) !== row.content_hash) throw Error('RELIABILITY_STUDY_CALL_INTEGRITY');
    return call;
  }
  listStudyCalls(studyId: string): ReliabilityStudyCall[] {
    return (this.db.prepare('SELECT key FROM reliability_study_calls WHERE study_id=? ORDER BY rowid').all(studyId) as { key: string }[]).map(r => this.getStudyCall(r.key)!);
  }
  claimStudyCall(call: ReliabilityStudyCall): boolean {
    if (call.status !== 'pending') throw Error('RELIABILITY_STUDY_PENDING_REQUIRED');
    const study = this.getStudy(call.studyId);
    if (!study || study.planHash !== call.planHash) throw Error('RELIABILITY_STUDY_PLAN_CHANGED');
    return Number(this.db.prepare(`INSERT OR IGNORE INTO reliability_study_calls(key,study_id,status,content_hash,payload)
      SELECT ?,?,?,?,? WHERE (SELECT COUNT(*) FROM reliability_study_calls WHERE study_id=?)<?`)
      .run(call.key, call.studyId, call.status, snapshotHash(call), JSON.stringify(call), call.studyId, study.plan.maxCalls).changes) === 1;
  }
  finishStudyCall(call: ReliabilityStudyCall): void {
    const before = this.getStudyCall(call.key);
    if (!before || before.status !== 'pending' || call.status === 'pending' ||
      snapshotHash([before.studyId,before.planHash,before.taskId,before.role,before.ordinal,before.modelIdentityHash,before.request.systemPrompt,before.request.userPrompt]) !==
      snapshotHash([call.studyId,call.planHash,call.taskId,call.role,call.ordinal,call.modelIdentityHash,call.request.systemPrompt,call.request.userPrompt])) throw Error('RELIABILITY_STUDY_CALL_IMMUTABLE');
    if (Number(this.db.prepare('UPDATE reliability_study_calls SET status=?,content_hash=?,payload=? WHERE key=? AND status=\'pending\'')
      .run(call.status, snapshotHash(call), JSON.stringify(call), call.key).changes) !== 1) throw Error('RELIABILITY_STUDY_CALL_FINALIZED');
  }
  getConfidence(key: string): ConfidenceRecord | undefined {
    const row = this.db.prepare('SELECT content_hash,payload FROM reliability_confidence WHERE key=?').get(key) as { content_hash: string; payload: string } | undefined;
    if (!row) return undefined;
    const record = JSON.parse(row.payload) as ConfidenceRecord;
    if (record.key !== key || snapshotHash(record) !== row.content_hash) throw Error('CONFIDENCE_STORAGE_INTEGRITY');
    return record;
  }
  listConfidence(runId: string): ConfidenceRecord[] {
    return (this.db.prepare('SELECT key FROM reliability_confidence WHERE run_id=? ORDER BY key').all(runId) as { key: string }[]).map(r => this.getConfidence(r.key)!);
  }
  claimConfidence(record: ConfidenceRecord): boolean {
    if (record.status !== 'pending' || record.probability !== null) throw Error('CONFIDENCE_PENDING_CLAIM_REQUIRED');
    return Number(this.db.prepare('INSERT OR IGNORE INTO reliability_confidence(key,run_id,status,content_hash,payload) VALUES(?,?,?,?,?)')
      .run(record.key, record.identity.runId, record.status, snapshotHash(record), JSON.stringify(record)).changes) === 1;
  }
  finishConfidence(record: ConfidenceRecord): void {
    const before = this.getConfidence(record.key);
    if (!before || before.status !== 'pending' || record.status === 'pending' ||
      snapshotHash([before.identity, before.request.systemPrompt, before.request.userPrompt, before.configuration, before.protocol]) !==
      snapshotHash([record.identity, record.request.systemPrompt, record.request.userPrompt, record.configuration, record.protocol])) throw Error('CONFIDENCE_IMMUTABLE_IDENTITY');
    const changed = this.db.prepare('UPDATE reliability_confidence SET status=?,content_hash=?,payload=? WHERE key=? AND status=\'pending\'')
      .run(record.status, snapshotHash(record), JSON.stringify(record), record.key);
    if (Number(changed.changes) !== 1) throw Error('CONFIDENCE_ALREADY_FINALIZED');
  }
  registerPartition(partition: CalibrationPartition): void {
    verifyCalibrationPartition(partition);
    this.db.prepare('INSERT OR IGNORE INTO family_partitions(hash,payload) VALUES(?,?)').run(partition.hash,JSON.stringify(partition));
  }
  private validateFamily(candidate: CalibrationCandidate): CalibrationPartition {
    if(candidate.splitPolicyVersion!=='family-v1'||!candidate.partitionHash)throw Error('Legacy split has no verified family partition; preserve history and re-intake a new version');
    const row=this.db.prepare('SELECT payload FROM family_partitions WHERE hash=?').get(candidate.partitionHash) as {payload:string}|undefined;
    if(!row)throw Error('Unknown frozen family partition');
    const partition=JSON.parse(row.payload) as CalibrationPartition;verifyCalibrationPartition(partition);
    const expected=assignCalibrationFamily(candidate,partition);
    for(const k of ['familyId','familyKeys','split','splitSeed','leakageGroup','exposure'] as const){
      if(snapshotHash(candidate[k]??null)!==snapshotHash(expected[k]??null))throw Error('Candidate family assignment differs from frozen partition');
    }
    return partition;
  }
  listAll(): CalibrationRecord[] {
    return (this.db.prepare('SELECT id FROM candidates ORDER BY id').all() as Array<{id:string}>).map(r=>this.get(r.id)!);
  }
  putBatch(candidates:CalibrationCandidate[],partition:CalibrationPartition):number {
    this.db.exec('BEGIN IMMEDIATE');
    try{
      this.registerPartition(partition);
      for(const c of candidates)this.validateFamily(c);
      this.assertIsolation(candidates);
      let inserted=0;for(const c of candidates)if(this.putUnchecked(c))inserted++;
      this.db.exec('COMMIT');return inserted;
    }catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  private assertIsolation(candidates:CalibrationCandidate[]):void {
    const stored=this.listAll().map(r=>r.candidate);
    const selected=new Set(candidates.map(c=>c.id));
    const audit=auditCalibrationIsolation([...stored,...candidates]);
    if(audit.conflicts.some(f=>f.candidateIds.some(id=>selected.has(id))))throw Error('Family split conflict with stored assignments; preserve historical records and investigate exposure');
    for(const c of candidates)for(const old of stored){
      if(old.splitPolicyVersion==='family-v1'&&old.splitSeed!==c.splitSeed&&old.familyKeys?.some(k=>c.familyKeys?.includes(k)))throw Error('Family split seed differs from stored assignment');
    }
  }
  put(candidate: CalibrationCandidate): boolean {
    if(candidate.splitPolicyVersion==='family-v1') {this.validateFamily(candidate);this.assertIsolation([candidate]);}
    return this.putUnchecked(candidate);
  }
  private putUnchecked(candidate:CalibrationCandidate):boolean {
    const existing = this.db.prepare('SELECT payload FROM candidates WHERE id=?').get(candidate.id) as { payload: string } | undefined;
    if (existing) {
      const { collectedAt: _oldTime, ...old } = JSON.parse(existing.payload) as CalibrationCandidate;
      const { collectedAt: _newTime, ...next } = candidate;
      if (snapshotHash(old) !== snapshotHash(next)) throw new Error('Candidate ID collision; immutable payload differs');
      return false;
    }
    const r = this.db.prepare('INSERT OR IGNORE INTO candidates(id,content_hash,payload,created_at) VALUES(?,?,?,?)')
      .run(candidate.id, snapshotHash(candidate), JSON.stringify(candidate), candidate.collectedAt);
    return Number(r.changes) === 1;
  }
  get(id: string): CalibrationRecord | undefined {
    const row = this.db.prepare('SELECT payload, content_hash FROM candidates WHERE id=?').get(id) as { payload: string; content_hash: string } | undefined;
    if (!row) return undefined;
    const candidate = JSON.parse(row.payload) as CalibrationCandidate;
    if (snapshotHash(candidate) !== row.content_hash) throw new Error('Candidate snapshot integrity failed');
    const events = (this.db.prepare('SELECT payload FROM review_events WHERE candidate_id=? ORDER BY revision').all(id) as Array<{ payload: string }>).map(r => JSON.parse(r.payload) as CalibrationEvent);
    const summary=summarizeCalibration(candidate, events);
    if(candidate.splitPolicyVersion!=='family-v1'){
      summary.exportable=false;summary.exclusionReasons.push('Historical split lacks verified family isolation; original assignment retained');
    }
    return { candidate, events, summary };
  }
  private queue?: { revision: string; records: CalibrationRecord[] };
  queueRecords() {
    // data_version covers other connections, total_changes covers this store's own reviews.
    const revision = JSON.stringify(this.db.prepare('SELECT data_version, total_changes() AS writes FROM pragma_data_version').get());
    if (this.queue?.revision !== revision) this.queue = { revision, records: this.list(this.count()) };
    return this.queue.records;
  }
  list(limit = 5000): CalibrationRecord[] {
    return (this.db.prepare('SELECT id FROM candidates ORDER BY created_at DESC, id LIMIT ?').all(limit) as Array<{ id: string }>).map(r => this.get(r.id)!);
  }
  count(): number { return Number((this.db.prepare('SELECT COUNT(*) n FROM candidates').get() as { n: number }).n); }
  review(id: string, expectedRevision: number, kind: CalibrationEvent['kind'], review: CalibrationReview): CalibrationRecord {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const record = this.get(id);
      if (!record) throw new Error('Candidate not found');
      if (!Number.isInteger(expectedRevision) || record.summary.revision !== expectedRevision) throw new Error('Revision conflict: reload before submitting');
      validateReviewTransition(record.candidate, record.events, kind, review);
      const event: CalibrationEvent = { revision: expectedRevision + 1, kind, review, createdAt: new Date().toISOString() };
      this.db.prepare('INSERT INTO review_events(candidate_id,revision,payload) VALUES(?,?,?)').run(id, event.revision, JSON.stringify(event));
      const updated = this.get(id)!;
      this.db.exec('COMMIT'); return updated;
    } catch (err) { this.db.exec('ROLLBACK'); throw err; }
  }
  freezeExport(records: CalibrationRecord[], split: CalibrationCandidate['split'], seed: string) {
    if (!records.length || records.some(r => !r.summary.exportable || r.candidate.split !== split)) throw new Error('Export requires reviewed, source-verified records in exactly one split');
    if(new Set(records.map(r=>r.candidate.id)).size!==records.length)throw Error('Export requires distinct candidate records');
    // Caller-provided summaries/labels are not governance evidence. Re-read the
    // stored snapshot and complete event history before freezing any bytes.
    const canonical=records.map(record=>{
      const stored=this.get(record.candidate.id);
      if(!stored||snapshotHash({candidate:record.candidate,events:record.events,summary:record.summary})
        !==snapshotHash(stored))throw Error('Export record differs from persisted governance snapshot');
      return stored;
    });
    const partitions=canonical.map(r=>this.validateFamily(r.candidate));
    if(partitions.some(p=>p.seed!==seed||p.hash!==partitions[0].hash))throw Error('Export requires one frozen family partition and seed');
    this.assertIsolation(canonical.map(r=>r.candidate));
    const content = { schemaVersion: 3, kind: 'declared-review-calibration', split, seed, familyPartition:partitions[0],
      qualification:{recordBindingVerified:true,reviewerIdentityVerified:false,independenceVerified:false,
        sourceAuthenticityVerified:false,eligibleAsIndependentGold:false,formalCalibrationQualified:false,
        basis:'Persisted local review statements; reviewer identifiers and source verification are self-reported. Agreement and hashes do not authenticate people, independence or source truth.'},
      records: canonical.sort((a, b) => a.candidate.id.localeCompare(b.candidate.id, 'en')) };
    const hash = snapshotHash(content);
    const payload = { ...content, hash };
    this.db.prepare('INSERT OR IGNORE INTO frozen_exports(hash,payload,created_at) VALUES(?,?,?)').run(hash, JSON.stringify(payload), new Date().toISOString());
    return payload;
  }
}

// A portable install may keep the two existing SQLite files together across upgrades.
export function isPairedCalibrationStore(filename: string, url: string | undefined) {
  if (!url?.startsWith('file:') || !path.isAbsolute(filename)) return false;
  const primary = url.slice(5).split('?')[0];
  if (!path.isAbsolute(primary) || !existsSync(primary) || !existsSync(filename)) return false;
  const db = realpathSync(primary);
  const store = realpathSync(filename);
  return path.basename(db) === 'zxbench.db' && path.basename(store) === 'calibration.db'
    && path.dirname(store) === path.dirname(db);
}

let shared: CalibrationStore | undefined;
export function getCalibrationStore(): CalibrationStore {
  const filename=process.env.ZXBENCH_CALIBRATION_DB || fileURLToPath(new URL('../../../data/calibration-next.db', import.meta.url));
  if(process.env.ZXBENCH_RUNTIME_PROFILE==='verification'){
    const {activateNextIsolation}=createRequire(import.meta.url)('../../../../scripts/next-isolation.mjs');
    const runtime=activateNextIsolation();
    if(path.resolve(filename).toLowerCase()!==path.resolve(runtime.calibrationDatabase).toLowerCase())throw Error('Verification calibration store differs from guarded runtime');
    return shared ??= new CalibrationStore(filename);
  }
  const root=fileURLToPath(new URL('../../../../',import.meta.url));
  const relative=path.relative(root,path.resolve(filename));
  if ((relative.startsWith('..') || path.isAbsolute(relative)) && !isPairedCalibrationStore(filename, process.env.DATABASE_URL)) throw Error('Next calibration store must stay in the next workspace');
  return shared ??= new CalibrationStore(filename);
}
