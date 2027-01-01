"""Execute one candidate Python response against a registered public office packet."""
import argparse
import json
import subprocess
import shutil
import tempfile
import time
import zipfile
import re
from pathlib import Path
from uuid import uuid4

from office_quota import quota_waits
from office_evaluate_receipt import evaluate, receipt_context
from office_receive_delivery import receive
from office_run_events import append
from office_run_packet import export, sha
from office_storage import ROOT, STORAGE, default_attempt
from office_workflow import Workflow, locked
from next_binary_artifacts import verify_bundle, checked_file


def run(case_id, product, candidate, image, provenance, suite='development', model_request=None, defer_panel=False, *, recover_saved_answer=False, batch_id=None):
    release_name = 'file-release-'+suite[7:]+'.json' if suite.startswith('formal-') else 'file-release.json'
    catalogs = [release_name] if suite != 'development' else [
        'workflow-registry.json', 'file-cases.json', 'file-expansion.json', 'file-formulas.json']
    cases = [c for f in catalogs for c in json.loads((ROOT/'data/office'/f).read_bytes())['cases']]
    entry = next((case for case in cases if case['id'] == case_id), None)
    if entry is None:
        raise ValueError(f'Unknown office case: {case_id}')
    case = STORAGE / entry['directory'] if 'directory' in entry else ROOT / entry['path']
    if sha(case / 'manifest.json') != entry['manifestSha256']:
        raise ValueError('Office manifest changed')
    image_id = subprocess.check_output(['docker', 'image', 'inspect', '--format', '{{.Id}}', image], text=True).strip()
    release_hash = None
    if suite != 'development':
        release_file = ROOT/'data/office'/release_name
        if json.loads(release_file.read_bytes())['candidateImageId'] != image_id:
            raise ValueError('File image differs from the frozen office release')
        if sha(STORAGE/entry['rubric']['file']) != entry['rubric']['sha256']:
            raise ValueError('File rubric differs from the frozen office release')
        release_hash = sha(release_file)
    deadline_at = None
    recovery = None
    if recover_saved_answer and not (model_request and release_hash and provenance == 'candidate'):
        raise ValueError('Recovery requires a release-bound original model submission')
    if model_request:
        request_dir = STORAGE/model_request
        request = json.loads((request_dir/'request.json').read_bytes())
        if (candidate.resolve() != (STORAGE/model_request/'candidate.py').resolve()
                or request['caseId'] != case_id or request['manifestSha256'] != entry['manifestSha256']
                or request.get('product', request['name'].replace('.','_')) != product or request['imageId'] != image_id
                or request.get('fileReleaseSha256') != release_hash):
            raise ValueError('File submission and model request differ')
        deadline_at = request.get('deadlineAt')
        if deadline_at:
            deadline_at += sum(quota_waits(request_dir, request).values())
        if batch_id and batch_id != request.get('batchId'):
            raise ValueError('Office batch differs from original request')
        batch_id = request.get('batchId')
        if suite in ('formal-2.1', 'formal-2.1.1', 'formal-2.1.2', 'formal-2.1.3') and not batch_id:
            raise ValueError('Formal office request requires a batch ID')
        if recover_saved_answer:
            response_path = request_dir/'response.json'
            response = json.loads(response_path.read_bytes())
            failure = json.loads((request_dir/'execution-link.json').read_bytes())
            sealed_at = max(response_path.stat().st_mtime_ns, candidate.stat().st_mtime_ns) / 1_000_000
            if (not deadline_at or sealed_at >= deadline_at or response.get('finishReason') != 'stop'
                    or not response.get('answer', '').strip() or failure.get('status') != 1
                    or 'ValueError: Unsafe run identity' not in failure.get('stderr', '')):
                raise ValueError('Recovery requires an on-time final answer rejected by run identity intake')
            recovery = {'reason':'office-run-identity-rejected', 'responseSha256':sha(response_path),
                        'candidateSha256':sha(candidate), 'executionBudgetMs':deadline_at-sealed_at}
            deadline_at = time.time()*1000 + recovery['executionBudgetMs']
    directory = default_attempt('file')
    directory.mkdir(parents=True)
    env = directory / 'environment.json'
    env.write_text(json.dumps({'mode': 'docker-file-candidate', 'imageId': image_id,
                               'candidateSha256': sha(candidate), 'network': 'none',
                             'fileReleaseSha256': release_hash, 'fileSuite':suite, 'batchId':batch_id, 'formalReady': False}), encoding='utf-8')
    packet = directory / 'packet'
    export(case, packet, product, directory.name, env, mode='file-benchmark' if release_hash else 'development',
           bound_model_label=bool(model_request))
    source = candidate.read_bytes()
    submission = directory / 'candidate.py'
    submission.write_bytes(source)
    if sha(submission) != json.loads(env.read_text())['candidateSha256']:
        raise ValueError('Candidate changed during intake')
    name = 'zx-office-' + uuid4().hex
    append(packet, 'task_submitted', 'Sealed Python response submitted to independent file executor')
    print(directory, flush=True)
    command = ['docker', 'run', '--rm', '--pull', 'never', '--name', name, '--network', 'none',
               '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
               '--user', '65534:65534', '--memory', '1g', '--pids-limit', '64', '--cpus', '2',
               '--tmpfs', '/tmp:rw,nosuid,nodev,size=128m', '--workdir', '/tmp',
               '--mount', f'type=bind,src={packet / "input"},dst=/input,readonly',
               '--mount', f'type=bind,src={packet / "output"},dst=/output',
               '--env', 'PYTHONDONTWRITEBYTECODE=1', '--env', 'HOME=/tmp',
               '--interactive', '--entrypoint', 'python', image_id, '-']
    (directory/'container-command.json').write_text(json.dumps(command,ensure_ascii=False),encoding='utf-8')
    try:
        with (directory / 'execution.log').open('xb') as log:
            remaining = deadline_at / 1000 - time.time() if deadline_at else 3600
            if remaining <= 0:
                code = None
            else:
                code = subprocess.run(command, input=source, stdout=log, stderr=subprocess.STDOUT, timeout=remaining).returncode
    except subprocess.TimeoutExpired:
        subprocess.run(['docker', 'rm', '--force', name], check=False, capture_output=True)
        code = None
    if code in (125, 126, 127):
        append(packet, 'environment_error', f'Container invocation failed, exit {code}')
        append(packet, 'attempt_finished', 'Execution environment unavailable')
        raise RuntimeError(f'Container unavailable: {directory}')
    output = packet / 'output'
    files = list(output.rglob('*'))
    files = [path for path in files if path.is_file() or path.is_symlink()]
    if files:
        append(packet, 'artifact_ready', 'Runner observed output files after container exit')
    append(packet, 'attempt_finished', f'Candidate process exit: {code}')
    summary = {'caseId': case_id, 'product': product, 'imageId': image_id, 'exitCode': code, 'provenance':provenance,
               'candidateSha256': sha(submission), 'formalEligible': bool(release_hash and provenance=='candidate'), 'fileReleaseSha256': release_hash,
               'manifestSha256': entry['manifestSha256'], 'modelRequestId': model_request}
    if batch_id:
        summary['batchId'] = batch_id
    if release_hash:
        summary['verifierImageId'] = entry['verifierImageId']
    if recovery:
        summary['savedAnswerRecovery'] = recovery
    if files:
        receipt = directory / 'receipt'
        receive(packet, receipt)
        summary['receiptSha256'] = sha(receipt / 'office-receipt.json')
    with (directory / 'candidate-exit.json').open('x',encoding='utf-8') as output:
        json.dump(summary,output,ensure_ascii=False)
    if defer_panel and model_request and files and json.loads((case/'manifest.json').read_bytes()).get('verifierArgument')=='gdp-panel':
        return directory
    finalize(case,directory,summary)
    return directory


def finalize(case,directory,summary):
    manifest = json.loads((case / 'manifest.json').read_text(encoding='utf-8'))
    expected_list = manifest.get('expectedArtifacts')
    expected = manifest.get('expectedArtifact')
    suffix = Path(expected).suffix if expected else '.docx' if manifest['caseId'] == 'OFF-DEV-05' else '.xlsx'
    digest = summary.get('receiptSha256')
    if digest:
        receipt = directory / 'receipt'
        frozen = receipt / 'artifacts'
        all_files = {f.relative_to(frozen).as_posix() for f in frozen.rglob('*') if f.is_file()}
        main = [f.relative_to(frozen).as_posix() for f in frozen.rglob('*') if f.is_file() and f.suffix.lower() == suffix]
        missing_multi = []
        if isinstance(expected_list, list) and expected_list:
            missing_multi = [name for name in expected_list if name not in all_files]
            main = [] if missing_multi else [expected_list[0]]
        elif expected and expected in all_files:
            main = [expected]
        elif expected and manifest.get('verifierArgument') == 'deterministic-office-v2':
            input_hashes = set(manifest['files'].values())
            main = [p for p in main if sha(frozen / p) not in input_hashes]
        elif expected:
            main = [name for name in main if name == expected]
        panel=manifest.get('verifierArgument')=='gdp-panel'
        if panel:
            input_hashes=set(manifest['files'].values())
            native=sorted(p.relative_to(frozen).as_posix() for p in frozen.rglob('*') if p.is_file()
                          and p.suffix.lower() in ('.docx','.pptx','.xlsx','.pdf','.xlsm') and sha(p) not in input_hashes)
            main=native[:1]
        if len(main) == 1:
            first=directory/'first-evaluation.json'
            if first.exists():
                result=json.loads(first.read_bytes())
                if (result['trustedReceiptSha256']!=digest or result['caseId']!=manifest['caseId'] or
                        result.get('fileReleaseSha256')!=summary.get('fileReleaseSha256')):
                    raise ValueError('Saved office evaluation belongs to a different receipt')
            elif expected_list or expected or panel:
                context = receipt_context(case, receipt, digest, main[0])
                result = grade_source(case, directory, manifest, context, summary.get('verifierImageId'))
                result.update(trustedReceiptSha256=digest, artifactSha256=context['artifactSha256'])
                if summary.get('fileReleaseSha256'):
                    result.update(scope='Frozen office file benchmark',fileReleaseSha256=summary['fileReleaseSha256'],
                                  formalEligible=summary['formalEligible'])
            else:
                result = evaluate(case, receipt, digest, main[0])
            if not first.exists():
                with first.open('x',encoding='utf-8') as output:
                    json.dump(result,output,ensure_ascii=False,indent=2)
            if 'scoringVersion' in result:
                summary.update({key: result[key] for key in (
                    'scoringVersion','scoringProfileSha256','originalSourceResultSha256')})
            summary.update(decision=result['overallAcceptance'], evaluationSha256=sha(directory / 'first-evaluation.json'))
            if summary.get('provenance') == 'candidate' and (not summary.get('fileReleaseSha256') or (ROOT/'data/office/workflow-registry.json').is_file()):
                summary['managedRunId'] = publish_for_review(directory, summary, main[0])
        elif missing_multi:
            summary.update(decision='fail', reason='required artifact missing')
        elif main:
            summary.update(decision='review_required', reason='multiple possible main artifacts')
        else:
            summary.update(decision='fail', reason='required artifact missing')
    else:
        summary.update(decision='fail', reason='no deliverable produced')
    with (directory / 'execution.json').open('x',encoding='utf-8') as output:
        json.dump(summary,output,ensure_ascii=False,indent=2)


def publish_for_review(directory, summary, main_artifact, review_root=None):
    """Hand an already frozen file run to the existing evidence-bound review workbench."""
    flow = Workflow(review_root)
    receipt = directory / 'receipt'
    marker = json.loads((receipt / 'office-receipt.json').read_bytes())
    if sha(receipt/'office-receipt.json') != summary['receiptSha256'] or sha(directory/'first-evaluation.json') != summary['evaluationSha256']:
        raise ValueError('File-run receipt or evaluation has changed')
    bundle = verify_bundle(receipt,marker['binaryBundle']['manifestSha256'])
    evaluation = json.loads((directory/'first-evaluation.json').read_bytes())
    if evaluation['trustedReceiptSha256'] != summary['receiptSha256']:
        raise ValueError('Evaluation is bound to a different receipt')
    run_id = summary['receiptSha256'][:32]
    with locked(flow.root):
        if (flow.root/run_id).exists():
            existing=flow.project(flow.state(run_id))
            if existing['receiptSha256'] != summary['receiptSha256'] or existing['evaluationSha256'] != summary['evaluationSha256']:
                raise ValueError('Existing review binding differs')
            return run_id
        with tempfile.TemporaryDirectory(dir=STORAGE) as temp:
            staging=Workflow(Path(temp))
            dest=Path(temp)/run_id
            (dest/'history').mkdir(parents=True)
            (dest/'packet/output').mkdir(parents=True)
            shutil.copytree(receipt,dest/'receipt')
            shutil.copyfile(directory/'first-evaluation.json',dest/'first-evaluation.json')
            shutil.copyfile(receipt/'events-snapshot.jsonl',dest/'packet/events.jsonl')
            files=[]
            for item in bundle['artifacts']:
                name=item['relativePath']
                target=dest/'packet/output'/name
                target.parent.mkdir(parents=True,exist_ok=True)
                shutil.copyfile(checked_file(receipt/'artifacts',name),target)
                files.append({'name':name,'bytes':item['sizeBytes'],'sha256':item['sha256']})
            state={'id':run_id,'caseId':summary['caseId'],'product':summary['product'],'environmentId':summary['imageId'],
                   'status':'evaluated','provenance':'file-executor','createdAt':marker['createdAt'],'files':files,
                   'eventCount':marker['observedEventCount'],'eventsSha256':marker['sealedEventsSha256'],
                   'mainArtifact':main_artifact,'receiptDirectory':'receipt','receiptSha256':summary['receiptSha256'],
                   'evaluationSha256':summary['evaluationSha256'],'evaluation':{
                       'overallAcceptance':evaluation['overallAcceptance'],'independentReviewPending':True,
                       'requirements':[{k:r.get(k) for k in ('id','decision','kind','description')} for r in evaluation['requirements']]}}
            staging.save(state)
            staging.project(state)
            dest.rename(flow.root/run_id)
    return run_id


def grade_source(case, directory, manifest, context, verifier_image_id=None):
    if manifest.get('verifierArgument') == 'deterministic-office-v2':
        from office_deterministic_v2 import grade_deterministic_v2
        return grade_deterministic_v2(case, directory, manifest, context, verifier_image_id)
    if manifest.get('verifierArgument') in ('business-table','gdp-panel'):
        from office_extension_grade import grade
        if verifier_image_id!=manifest['inspectorImage']:
            raise ValueError('Extension verifier image differs from release')
        return grade(case,directory,manifest,context)
    if manifest.get('verifierArgument')=='native-refresh':
        from office_formula_verifier import grade_formula
        result=grade_formula(case,directory,manifest,context)
        if verifier_image_id and result['verifierImageId']!=verifier_image_id:
            raise ValueError('Native calculator differs from the office release')
        return result
    # The verifier has a different image/namespace from the candidate and never imports candidate code.
    for name, expected in manifest['verifierFiles'].items():
        if sha(case / 'private' / name) != expected:
            raise ValueError('Registered verifier or reference changed')
    work = directory / 'verifier-workspace'
    with zipfile.ZipFile(case / 'public/工作材料.zip') as inputs:
        inputs.extractall(work)
    (work / 'output').mkdir(exist_ok=True)
    verifier_image = 'zxbench/office-verifier-yaml:1' if manifest.get('upstream')=='delivery-package-readonly-diff' else ('zxbench/office-files:2' if manifest.get('preRecalculateXlsx') else 'zxbench/office-files:1')
    image = verifier_image_id or subprocess.check_output(['docker','image','inspect','--format','{{.Id}}',verifier_image],text=True).strip()
    artifacts_dir = directory / 'receipt/artifacts'
    if manifest.get('preRecalculateXlsx'):
        from office_recalc_xlsx import recalculate_directory_in_container
        recalc_dir = directory / 'recalc-artifacts'
        recalculate_directory_in_container(artifacts_dir, recalc_dir, manifest.get('calcImage') or image)
        artifacts_dir = recalc_dir
    program = ('import sys,json;sys.path.insert(0,"/tests/grading");import eval_core;'
               'print(json.dumps(eval_core.evaluate(sys.argv[1]' +
               (',case_dir="/workspace"' if manifest['caseId']=='OFF-FILE-08' else '') + ')))')
    target = '/workspace/output/'+manifest['expectedArtifact']
    if manifest.get('suite') == 'office-file-v2':
        program = ('import inspect,json,sys;sys.path.insert(0,"/tests/grading");import eval_core;'
                   'kwargs={"case_dir":"/workspace"} if "case_dir" in inspect.signature(eval_core.evaluate).parameters else {};'
                   'print(json.dumps(eval_core.evaluate(sys.argv[1],**kwargs)))')
        if manifest['verifierArgument'] == 'directory':
            target = '/workspace/output'
        if manifest['verifierArgument'] == 'workspace-root':
            target = '/workspace'
        if manifest['verifierArgument'] in ('overlay-root','overlay-file'):
            submission=directory/'verifier-submission'
            shutil.copytree(work, submission)
            shutil.copytree(artifacts_dir,submission,dirs_exist_ok=True)
            target='/submission' if manifest['verifierArgument']=='overlay-root' else '/submission/'+manifest['expectedArtifact']
    command = ['docker','run','--rm','--pull','never','--network','none','--read-only','--cap-drop','ALL',
               '--security-opt','no-new-privileges','--user','65534:65534','--memory','1g','--pids-limit','64',
               '--tmpfs','/tmp:rw,size=128m','--workdir','/tmp',
               '--mount',f'type=bind,src={case / "private/tests"},dst=/tests,readonly',
               '--mount',f'type=bind,src={work},dst=/workspace,readonly',
               '--mount',f'type=bind,src={artifacts_dir},dst=/workspace/output,readonly',
               '--entrypoint','python',image,'-B','-c',program,target]
    if target.startswith('/submission'):
        command[command.index('--entrypoint'):command.index('--entrypoint')]=[
            '--mount',f'type=bind,src={submission},dst=/submission,readonly']
    proc=subprocess.run(command,capture_output=True,timeout=120)
    (directory/'verifier.stderr').write_bytes(proc.stderr)
    if proc.returncode:
        raise RuntimeError(f'Office verifier unavailable: {directory}')
    raw=json.loads(proc.stdout)
    (directory/'source-evaluation.json').write_bytes(proc.stdout)
    checks=raw['checks']
    if not checks or any(type(check['passed']) is not bool for check in checks):
        raise ValueError('Source verifier returned no usable decisions')
    items=[{'id':check['name'],'decision':'pass' if check['passed'] else 'fail','kind':'source-check'} for check in checks]
    items.append({'id':'public-inputs','decision':context['sourceRunInputIntegrity'],'kind':'input-integrity'})
    return {'caseId':manifest['caseId'],'requirements':items,'overallAcceptance':'fail' if any(r['decision']=='fail' for r in items) else 'pass',
            'scope':'Upstream deterministic checks on the frozen file, development only','formalEligible':False,
            'verifierImageId':image,'sourceResultSha256':sha(directory/'source-evaluation.json')}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--case', required=True)
    parser.add_argument('--product', required=True)
    parser.add_argument('--candidate', required=True, type=Path)
    parser.add_argument('--image', required=True, help='Locally installed office-capable Docker image')
    parser.add_argument('--provenance', choices=['control','candidate'], required=True)
    parser.add_argument('--suite', choices=['development','formal','formal-1.1','formal-1.1.1','formal-1.2','formal-2.0','formal-2.1','formal-2.1.1','formal-2.1.2', 'formal-2.1.3'], default='development')
    parser.add_argument('--model-request', help='Name of the matching request directory under office storage')
    parser.add_argument('--batch', help='Optional explicit evaluation batch identifier')
    parser.add_argument('--defer-panel',action='store_true',help='Seal the model delivery for separate blind review')
    parser.add_argument('--recover-saved-answer', action='store_true', help='Score an on-time answer rejected by run identity intake')
    args = parser.parse_args()
    if args.model_request and (Path(args.model_request).name != args.model_request or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_-]*-file-[A-Za-z0-9]+', args.model_request)):
        parser.error('Unexpected model request directory')
    run(args.case, args.product, args.candidate, args.image, args.provenance, args.suite, args.model_request, args.defer_panel,
        recover_saved_answer=args.recover_saved_answer, batch_id=args.batch)
