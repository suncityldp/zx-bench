"""Collect immutable run evidence in a separate SQLite database, publish score-only projections."""
import argparse
import hashlib
import json
import os
import sqlite3
from datetime import datetime, timezone
from pathlib import Path


def serialize(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'), allow_nan=False)


def read(path):
    return json.loads(path.read_bytes())


def publish(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    content = serialize(data).encode()
    if path.exists() and path.read_bytes() == content:
        return
    temp = path.with_suffix(f'.{os.getpid()}.tmp')
    temp.write_bytes(content)
    temp.replace(path)


def connect(home):
    home.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(home / 'history.sqlite', timeout=30, uri=True)
    db.row_factory = sqlite3.Row
    db.execute('PRAGMA journal_mode=WAL')
    db.execute('PRAGMA synchronous=FULL')
    db.executescript("""
        CREATE TABLE IF NOT EXISTS origin(
            run TEXT PRIMARY KEY, source TEXT NOT NULL, model TEXT NOT NULL, provider TEXT);
        CREATE TABLE IF NOT EXISTS evidence(
            run TEXT, kind TEXT, receipt TEXT, data TEXT NOT NULL, PRIMARY KEY(run,kind,receipt));
        CREATE TABLE IF NOT EXISTS assessment(
            run TEXT PRIMARY KEY, batch TEXT NOT NULL, data TEXT NOT NULL);
    """)
    return db


# No ModelConfig table, encryption keys, or connection settings in the shared store.
def ingest(db, source, label):
    db.execute('ATTACH DATABASE ? AS src', (source.resolve().as_uri() + '?mode=ro',))
    try:
        with db:
            db.execute('BEGIN')
            for table in ('EvalRun', 'ScenarioResult'):
                db.execute(f'CREATE TABLE IF NOT EXISTS main.{table} AS SELECT * FROM src.{table} WHERE 0')
                db.execute(f'CREATE UNIQUE INDEX IF NOT EXISTS history_{table} ON {table}(id)')
                old = {r[1] for r in db.execute(f'PRAGMA main.table_info({table})')}
                cols = [r[1] for r in db.execute(f'PRAGMA src.table_info({table})')]
                for col in set(cols) - old:
                    db.execute(f'ALTER TABLE main.{table} ADD COLUMN "{col.replace(chr(34), chr(34)*2)}"')
                keys = ('modelConfigId','createdAt') if table == 'EvalRun' else ('evalRunId','scenarioId','startedAt','modelOutput')
                conflict = ' OR '.join(f'd.{k} IS NOT s.{k}' for k in keys)
                if db.execute(f'SELECT 1 FROM src.{table} s JOIN main.{table} d ON d.id=s.id WHERE {conflict} LIMIT 1').fetchone():
                    raise ValueError(f'Conflicting {table} identity in {label}')
                names = ','.join('"'+x.replace('"','""')+'"' for x in cols)
                update = 'NOTHING'
                if table == 'EvalRun':
                    assignments = ','.join(f'"{x}"=excluded."{x}"' for x in cols if x.isidentifier() and x != 'id')
                    update = f'UPDATE SET {assignments} WHERE excluded.updatedAt > EvalRun.updatedAt'
                db.execute(f'INSERT INTO main.{table} ({names}) SELECT {names} FROM src.{table} WHERE true ON CONFLICT(id) DO {update}')
            db.execute('CREATE INDEX IF NOT EXISTS history_run ON ScenarioResult(evalRunId)')
            db.execute("""INSERT INTO origin SELECT r.id,?,m.name,m.provider FROM src.EvalRun r
                          JOIN src.ModelConfig m ON m.id=r.modelConfigId WHERE true ON CONFLICT(run) DO NOTHING""", (label,))
            if db.execute('SELECT 1 FROM src.EvalRun r LEFT JOIN origin ON run=r.id WHERE run IS NULL LIMIT 1').fetchone():
                raise ValueError('Missing model identity')
            if db.execute('SELECT 1 FROM src.ScenarioResult s LEFT JOIN src.EvalRun r ON r.id=s.evalRunId WHERE r.id IS NULL LIMIT 1').fetchone():
                raise ValueError('Orphaned receipt')
    finally:
        db.execute('DETACH DATABASE src')


def verify(db):
    if db.execute('PRAGMA quick_check').fetchone()[0] != 'ok':
        raise ValueError('Invalid history database')
    print('Runs, receipts:', *(db.execute('SELECT count(*) FROM '+t).fetchone()[0] for t in ('EvalRun','ScenarioResult')), flush=True)

def apply_batch(db, folder):
    # One assessment belongs to its main run. A review never creates another run.
    with db:
        for m in read(folder/'manifest.json')['models']:
            path = (folder/m['model']).resolve()
            if path.parent != folder.resolve():
                raise ValueError('Invalid model directory')
            if not db.execute('SELECT 1 FROM origin WHERE run=?', (m['run'],)).fetchone():
                raise ValueError('Unknown run '+m['run'])
            info = {k:m[k] for k in ('model','run','coverage','current','reuse','pack','office','general')}
            reviews = read(path/'evidence/reviews.json')
            corrected = {x['receipt']: x for x in reviews}
            assessments = {}
            for line in (path/'evidence/kimi-reviews.jsonl').read_text(encoding='utf8').splitlines():
                rec = json.loads(line)
                if rec['receipt'] in assessments:
                    raise ValueError('Duplicate judge receipt')
                assessments[rec['receipt']] = rec
            retries = {}
            for file in (path/'evidence/retry').glob('*-result.json'):
                ticket = file.with_name(file.name.replace('-result.json','-start.json'))
                if not ticket.exists():
                    ticket = file.with_name('swift-retry.json')
                if not ticket.exists():
                    continue
                meta = read(ticket)
                retries[meta['receipt']] = dict(original=meta['original'],result=read(file))
            for key, evidence in [('judge',assessments), ('correction',corrected), ('retry',retries)]:
                for rid, record in evidence.items():
                    db.execute('INSERT OR REPLACE INTO evidence VALUES (?,?,?,?)',
                               (m['run'],key,rid,serialize(record)))
            if not m['reviewed']:
                info['results'] = []
                for k in sorted(assessments.keys() | corrected.keys()):
                    row = db.execute('SELECT * FROM ScenarioResult WHERE id=?', (k,)).fetchone()
                    if not row or row['evalRunId'] != m['run']:
                        raise ValueError('Unexpected live review receipt')
                    review, judge = corrected.get(k, {}), assessments.get(k, {})
                    if any(rec and rec['id'] != row['scenarioId'] for rec in (review, judge)):
                        raise ValueError('Live review mismatch')
                    info['results'].append(dict(id=row['scenarioId'],receipt=k,dimension=row['dimension'],
                        raw=row['totalScore'],final=review.get('score',judge.get('score')),source=m['run'],
                        judge=judge.get('score'),reason=review.get('reason')))
                info['applied'] = len(assessments)
                info['corrections'] = len(corrected)
            if m['reviewed']:
                scores = read(path/'scores.json')
                if scores['after'] != m['reviewed'] or scores['pack'] != m['pack']:
                    raise ValueError('Archive score mismatch')
                off = read(path/'evidence/office-receipts.json')
                merged = scores['details'] + off
                if (len(scores['details']) != m['general'] or len(off) != m['office']
                        or len({x['id'] for x in merged}) != m['coverage']
                        or len({x['receipt'] for x in merged}) != len(merged)):
                    raise ValueError('Duplicate or missing assessment row')
                changes = {x['receipt']:x for x in scores['corrections']}
                judged = {x['id']:x['score'] for x in scores['applied']}
                results = []
                for x in scores['details']:
                    k = x['receipt']
                    row = db.execute('SELECT evalRunId,scenarioId,dimension,totalScore FROM ScenarioResult WHERE id=?',(k,)).fetchone()
                    if not row or row['scenarioId'] not in (x['id'], x.get('source')):
                        raise ValueError('Receipt mismatch '+k)
                    review = changes.get(k)
                    if review and (review['id'] != x['id'] or review['score'] != x['score']):
                        raise ValueError('Review mismatch')
                    results.append(dict(id=x['id'],receipt=k,dimension=row['dimension'],raw=row['totalScore'],
                                        final=x['score'],source=row['evalRunId'],judge=judged.get(x['id']),
                                        reason=review['reason'] if review else None))
                results.extend(dict(id=x['id'],receipt=x['receipt'],dimension='office',final=x['score']) for x in off)
                info.update(before=scores['before']['composite']['averageScore'],
                            post=scores['postJudge']['composite']['averageScore'], after=scores['after'],
                            judge=scores['model'],applied=len(judged),corrections=len(changes),results=results)
            for result in info['results']:
                result['retry'] = [key for key, meta in retries.items() if meta['original'] == result['receipt']]
            db.execute("""INSERT INTO assessment VALUES(?,?,?) ON CONFLICT(run) DO UPDATE SET
                          batch=excluded.batch,data=excluded.data
                          WHERE json_extract(assessment.data,'$.after') IS NULL OR json_extract(excluded.data,'$.after') IS NOT NULL""",
                       (m['run'],folder.name,serialize(info)))


def iso(value):
    return datetime.fromtimestamp(value/1000,timezone.utc).isoformat() if isinstance(value,(int,float)) else value


def export(db, target, refresh=False):
    index = []
    previous = target/'index.json'
    prior = {x['id']:x for x in read(previous)['runs']} if previous.exists() and not refresh else {}
    for r in db.execute("""SELECT r.id,r.name,r.status,r.createdAt,r.updatedAt,r.summary,r.parentRunId,
        o.model,o.source,o.provider,a.batch,a.data FROM EvalRun r JOIN origin o ON o.run=r.id
        LEFT JOIN assessment a ON a.run=r.id ORDER BY r.createdAt DESC"""):
        rid = r['id']
        review = json.loads(r['data'] or '{}')
        results = review.pop('results', [])
        filename = hashlib.sha256(rid.encode()).hexdigest()+'.json'
        detail = target/filename
        summary = json.loads(r['summary'] or '{}') or {}
        count = db.execute('SELECT count(*) FROM ScenarioResult WHERE evalRunId=?',(rid,)).fetchone()[0]
        last = prior.get(rid, {})
        if (last.get('receiptCount') != count or last.get('updatedAt') != iso(r['updatedAt'])
                or not detail.exists() or review):
            questions = [dict(x) for x in db.execute("""SELECT scenarioId AS id,id AS receipt,dimension,
                totalScore AS raw,environmentError AS error,humanReviewRequired AS pending
                FROM ScenarioResult WHERE evalRunId=? ORDER BY startedAt,id""",(rid,))]
            publish(detail,dict(run=rid,questions=questions,results=results))
            completed = len({x['id'] for x in questions})
        else:
            completed = last['summary']['completedScenarios']
        index.append(dict(receiptCount=count,id=rid,name=r['name'],status=r['status'],createdAt=iso(r['createdAt']),
                          updatedAt=iso(r['updatedAt']),parentRunId=r['parentRunId'],source=r['source'],
                          modelConfig=dict(name=r['model'],provider=r['provider']),detail=filename,
                          summary=dict(averageScore=summary.get('averageScore'),completedScenarios=completed,
                                       totalScenarios=summary.get('totalScenarios'),avgTokensPerSecond=summary.get('avgTokensPerSecond')),
                          batch=r['batch'],review=review or None))
    publish(target/'index.json',dict(version=1,runs=index))
    print('History index:',len(index),flush=True)


def main():
    args = argparse.ArgumentParser()
    args.add_argument('--home',type=Path,required=True)
    args.add_argument('--source',action='append',type=Path,default=[])
    args.add_argument('--batch',type=Path)
    args.add_argument('--publish',type=Path)
    args.add_argument('--refresh',action='store_true')
    opt = args.parse_args()
    db = connect(opt.home)
    try:
        for src in opt.source:
            ingest(db,src,src.parent.name)
        if opt.batch:
            apply_batch(db,opt.batch)
        export(db,opt.home/'public',opt.refresh)
        if opt.publish:
            for file in sorted((opt.home/'public').glob('*.json'),key=lambda p:p.name=='index.json'):
                publish(opt.publish/file.name,read(file))
    finally:
        db.close()


if __name__ == '__main__':
    main()
