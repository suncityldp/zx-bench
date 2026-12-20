"""Only for a trusted local operator. Never merge untrusted answers with review metadata."""
from engine import grade_many,verify,read,decode,ROOT
from delivery.grade import assess
import json,re,sys

def project(i,result,raw,observations):
    verify()
    entry=read('delivery/registry.json').get(i)
    if not entry:raise ValueError('unregistered observation contract')
    q,=[q for q in read('benchmark.json') if q['id']==i]
    if result.get('scenarioHash')!=q['scenarioHash']:raise ValueError('scenario hash')
    if entry['method']=='label' and observations.get('requiresAnswerLabel') is not True:
        return assess(q,result,dict(finalAnswer=bool(raw.strip())))
    return assess(q,result,dict(raw=raw,observations=observations))

def run(job):
    kind=job['kind']
    if kind=='primary':return grade_many(job['jobs'])
    verify()
    if kind=='observe':
        if job['id'] in read('manifest.json')['entries']:raise ValueError('use primary')
        from delivery6 import observe
        q,=[x for x in read('benchmark.json') if x['id']==job['id']]
        return observe(q,job['result'])
    if kind=='extension_family':
        from extension import family
        return family(job['source'],job['answers'])
    if kind in ('extension_tools','extension_batch','extension_replies','extension_finish'):
        from toolhost import schema,step,protocol,finish
        i=job['id']
        if kind=='extension_tools':return schema(i)
        if kind=='extension_batch':return step(i,job['turns'])
        if kind=='extension_replies':return protocol(i,job['turns'],job['provider'])
        return finish(i,job['turns'],job.get('final'))
    if kind=='archive_pilot':
        from prototypes import grade
        return grade(job['id'],job['answer'])
    if kind=='extension_step':
        from extension import step
        return step(job['id'],job['actions'])
    if kind=='extension':
        from extension import grade
        return grade(job['id'],job['answer'])
    if kind=='catalog':
        return dict(version=read('manifest.json')['version'],routes=read('manifest.json')['entries'],
                    extensions=read('extensions.json'),archivePilots=read('archive7.json'),variants=read('supplement.json'),challenge=read('challenge.json'))
    if kind=='diagnose':
        from diagnostics import diagnose
        return diagnose(job)
    if kind=='challenge':
        from challenge import grade
        return grade(job['id'],job['answer'],job.get('arm'))
    if kind=='variant':
        from variants.grade import grade
        return dict(grade(job['id'],job['answer']),id=job['id'],gradedInPrimary=False)
    if kind=='family':
        from variants.grade import grade
        slots=[x for x in read('supplement.json') if x['source']==job['source']]
        if len(slots)!=3 or type(job['answers'])!=dict or set(job['answers'])-{x['id']for x in slots}:
            raise ValueError('family mismatch')
        arms={x['arm']:grade(x['id'],job['answers'][x['id']])['full'] if x['id'] in job['answers'] else None for x in slots}
        full=False if False in arms.values() else None if None in arms.values() else True
        return dict(source=job['source'],arms=arms,full=full,gradedInPrimary=False)
    if kind=='observation':
        return project(job['id'],job['result'],job['raw'],job['observations'])
    if kind=='office':
        from pathlib import Path
        from density import replay
        import os
        folder=Path(os.environ['ZXBENCH_OFFICE_ROOT'])
        if not re.fullmatch(r'[\w.-]+',job['run']):raise ValueError('run id')
        case,=[c for c in read('office.json')['cases'] if c['id']==job['id'] and 'candidateDensity' in c]
        return replay(folder/'runs'/job['run'],case,folder,job['executionSha256'])
    raise ValueError('unknown route')

if __name__=='__main__':
    data=decode(sys.stdin.buffer.read().decode('utf-8-sig'))
    print(json.dumps(run(data),allow_nan=False))
