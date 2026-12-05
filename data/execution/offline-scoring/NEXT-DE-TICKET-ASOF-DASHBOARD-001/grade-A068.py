from pathlib import Path
import json, sqlite3, sys

def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))

def run(sql, schemas, group):
    db=sqlite3.connect(':memory:')
    try:
        for name,columns in schemas.items():
            db.execute(f'CREATE TABLE {name} ({columns})')
            rows=group['table'][name]
            if rows:
                db.executemany(f'INSERT INTO {name} VALUES ({",".join("?" for _ in rows[0])})',rows)
        db.setlimit(sqlite3.SQLITE_LIMIT_LENGTH,262144)
        db.setlimit(sqlite3.SQLITE_LIMIT_SQL_LENGTH,100000)
        permitted={sqlite3.SQLITE_SELECT,sqlite3.SQLITE_READ,sqlite3.SQLITE_FUNCTION,sqlite3.SQLITE_RECURSIVE}
        def authorize(action, first, second, catalog, trigger):
            if action not in permitted or (action==sqlite3.SQLITE_FUNCTION and second in ('load_extension','readfile','writefile')):
                return sqlite3.SQLITE_DENY
            return sqlite3.SQLITE_OK
        steps=0
        def progress():
            nonlocal steps
            steps+=1
            return steps>2500
        db.set_authorizer(authorize)
        db.set_progress_handler(progress,1000)
        cursor=db.execute(sql)
        if not cursor.description or len(cursor.description)!=7:
            return {'observed':False,'reason':'wrong_output_width'}
        expected=group['expected']
        rows=[list(row) for row in cursor.fetchmany(len(expected)+1)]
        actual={tuple(row[:2]):row[2:] for row in rows if all(isinstance(v,str) for v in row[:2])
                and all(type(v) in (int,float) for v in row[2:])}
        target={tuple(row[:2]):row[2:] for row in expected}
        mismatch={f'{qid}/{team}':{'submitted':actual.get((qid,team)),'correct':values}
              for (qid,team),values in target.items()
              if ((qid,team) in actual and actual[qid,team]!=values)
                or ((qid,team) not in actual and any(values))}
        return {'observed':True,'matched':len(actual)==len(rows)==len(expected) and actual==target,
              'wrongTaxonomy':mismatch}
    except sqlite3.Error as error:
        return {'observed':False,'reason':error.__class__.__name__,'message':str(error)[:200]}
    finally:
        db.close()

if __name__=='__main__':
    contract,answer,out=map(Path,sys.argv[1:])
    spec=read(contract)
    sql=answer.read_text(encoding='utf-8-sig').strip()
    fence=chr(96)*3
    if sql.startswith(fence) and sql.endswith(fence):
        sql=sql[sql.find('\n')+1:-3].strip()
    report={g['id']:run(sql,spec['schemas'],g) for g in spec['groups']}
    score=sum(g['weight'] for g in spec['groups'] if report[g['id']].get('matched'))
    issues={}
    for key,observation in report.items():
        if observation.get('wrongTaxonomy'):
            item,next_=next(iter(observation['wrongTaxonomy'].items()))
            issues[key]={'reason':'已执行查询错误归属或统计业务历史','row':item,**next_}
    with out.open('x',encoding='utf-8') as result:
        json.dump({'state':'normal_scored','score':score,'full':score==100,
              'parseSucceeded':any(x['observed'] for x in report.values()),'fixtureReports':report,
              'coreFailures':issues,'perAnswerSemanticCertificateRequired':False},result,ensure_ascii=False,indent=2)

