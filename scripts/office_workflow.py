"""Local development handoff ledger. Never launches products or invokes models.

Every command is serialized by an OS lock. Revisions, uploads, receipts and first
evaluations are append-only. Events are operator attestations, not product telemetry.
"""
import base64
from contextlib import contextmanager
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import sys
from uuid import uuid4
import zipfile
from urllib.parse import quote

from office_storage import ROOT, STORAGE, ensure_target
from next_binary_artifacts import no_links, relative_name, sha, verify_bundle
from office_run_packet import export
from office_run_events import append
from office_receive_delivery import receive
from office_evaluate_receipt import evaluate

MAX_FILE = 16 * 1024 * 1024
MAX_TOTAL = 64 * 1024 * 1024
EXTENSIONS = {'.docx', '.xlsx', '.pptx', '.pdf', '.md', '.txt', '.csv', '.json'}
EVENTS = {'permission_requested', 'permission_resolved', 'dependency_setup_started',
          'dependency_setup_finished', 'operator_intervention', 'environment_error'}
REVIEW_EXTENSIONS = EXTENSIONS | {'.png', '.jpg', '.jpeg'}
REVIEW_CATEGORIES = {'product', 'execution-environment', 'adapter', 'scorer', 'task-library', 'undetermined'}


def text(value, maximum=2000):
    require(isinstance(value, str) and 0 < len(value.strip()) <= maximum, 'OFFICE_WORKFLOW_BAD_REQUEST')
    return value


class WorkflowError(Exception):
    def __init__(self, code):
        self.code = code
        super().__init__(code)


def require(condition, code='OFFICE_WORKFLOW_CONFLICT'):
    if not condition:
        raise WorkflowError(code)


def read(path):
    no_links(path)
    return json.loads(path.read_text(encoding='utf-8-sig'))


def write_once(path, value):
    no_links(path)
    with path.open('x', encoding='utf-8') as handle:
        json.dump(value, handle, ensure_ascii=False, indent=2)
        handle.flush()
        os.fsync(handle.fileno())


def filename(name):
    require(isinstance(name, str) and len(name) <= 180 and '/' not in name,
            'OFFICE_WORKFLOW_BAD_REQUEST')
    try:
        relative_name(name)
    except ValueError:
        raise WorkflowError('OFFICE_WORKFLOW_BAD_REQUEST')
    require(Path(name).suffix.lower() in EXTENSIONS, 'OFFICE_WORKFLOW_BAD_REQUEST')
    return name


def acceptance_summary(evaluation, latest):
    if evaluation is None:
        return None
    reviewed = {item['requirementId']: item for item in latest['requirements']} if latest else {}
    items = []
    for original in evaluation['requirements']:
        review = reviewed.get(original['id'])
        items.append({'requirementId': original['id'],
                      'decision': review['decision'] if review else original['decision'],
                      'basis': 'operator-review' if review else 'first-machine-evaluation',
                      'reviewId': review['reviewId'] if review else None})
    failed = [item['requirementId'] for item in items if item['decision'] == 'fail']
    pending = [item['requirementId'] for item in items if item['decision'] not in ['pass', 'fail']]
    return {'decision': 'fail' if failed else 'review_required' if pending else 'pass',
            'requirements': items, 'failedRequirementIds': failed, 'pendingRequirementIds': pending,
            'reusedMachineRequirementIds': [item['requirementId'] for item in items
                                           if item['basis'] == 'first-machine-evaluation' and item['decision'] in ['pass', 'fail']],
            'formalEligible': False,
            'scope': 'Requirement-level combination of the saved first evaluation and explicit operator reviews; no new grading or automatic native/input acceptance.'}


@contextmanager
def locked(root):
    no_links(root)
    root.mkdir(parents=True, exist_ok=True)
    lock = root / '.lock'
    no_links(lock)
    with lock.open('a+b') as handle:
        if handle.seek(0, 2) == 0:
            handle.write(b'0')
            handle.flush()
        handle.seek(0)
        if os.name == 'nt':
            import msvcrt
            try:
                msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            except OSError:
                raise WorkflowError('OFFICE_WORKFLOW_BUSY')
        else:
            import fcntl
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        try:
            yield
        finally:
            handle.seek(0)
            if os.name == 'nt':
                msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(handle, fcntl.LOCK_UN)


class Workflow:
    def __init__(self, root=None, provenance='operator-attested'):
        self.root = ensure_target(Path(root) if root else STORAGE / 'managed-runs')
        self.provenance = provenance
        require(provenance in ['operator-attested', 'offline-qa'])
        self.registry = read(ROOT / 'data/office/workflow-registry.json')

    def catalog(self):
        cases = []
        for entry in self.registry['cases']:
            case = ROOT / entry['path']
            require(sha(case / 'manifest.json') == entry['manifestSha256'], 'OFFICE_WORKFLOW_EVIDENCE_INVALID')
            manifest = read(case / 'manifest.json')
            require(manifest['caseId'] == entry['id'] and manifest['contract'] == entry['contract'])
            cases.append({key: entry[key] for key in ['id', 'title', 'contract']})
        environments = []
        for entry in self.registry['environments']:
            source = ensure_target(STORAGE / entry['path'])
            no_links(source)
            require(sha(source) == entry['sha256'], 'OFFICE_WORKFLOW_EVIDENCE_INVALID')
            observation = read(source)
            environments.append({'id': entry['id'], 'title': entry['title'],
                'observedAt': observation['observedAt'], 'currentGuestVerified': False,
                'formalReady': False})
        return {'cases': cases, 'products': self.registry['products'], 'environments': environments,
                'mode': 'development', 'provenance': self.provenance, 'formalEligible': False,
                'execution': 'manual-client-handoff', 'productRunsAutomaticallyVerified': 0}

    def directory(self, run_id):
        require(isinstance(run_id, str) and re.fullmatch('[a-f0-9]{32}', run_id), 'OFFICE_WORKFLOW_NOT_FOUND')
        path = self.root / run_id
        no_links(path)
        require(path.is_dir(), 'OFFICE_WORKFLOW_NOT_FOUND')
        return path

    def state(self, run_id):
        directory = self.directory(run_id)
        history = directory / 'history'
        no_links(history)
        previous = None
        state = None
        files = sorted(history.glob('*.json'))
        for index, path in enumerate(files, 1):
            require(path.name == f'{index:06}.json', 'OFFICE_WORKFLOW_EVIDENCE_INVALID')
            item = read(path)
            require(item['revision'] == index and item['previousSha256'] == previous
                    and item['id'] == run_id, 'OFFICE_WORKFLOW_EVIDENCE_INVALID')
            previous, state = sha(path), item
        require(state is not None, 'OFFICE_WORKFLOW_EVIDENCE_INVALID')
        state['_previous'] = previous
        return state

    def save(self, state):
        directory = self.directory(state['id'])
        old = state.pop('_previous', None)
        state['revision'] = state.get('revision', 0) + 1
        state['previousSha256'] = old
        state['updatedAt'] = datetime.now(timezone.utc).isoformat()
        target = directory / 'history' / f"{state['revision']:06}.json"
        # Incomplete temp files survive interruption but cannot masquerade as a revision.
        temporary = target.with_suffix('.pending-' + uuid4().hex)
        write_once(temporary, state)
        require(not target.exists(), 'OFFICE_WORKFLOW_EVIDENCE_INVALID')
        temporary.rename(target)
        state['_previous'] = sha(target)

    def events(self, state):
        path = self.directory(state['id']) / 'packet/events.jsonl'
        no_links(path)
        return [json.loads(line) for line in path.read_text(encoding='utf-8').splitlines()] if path.exists() else []

    def verify(self, state):
        directory = self.directory(state['id'])
        if state.get('packetSha256'):
            for name, digest in state['protected'].items():
                path = directory / name
                no_links(path)
                require(path.is_file() and sha(path) == digest, 'OFFICE_WORKFLOW_EVIDENCE_INVALID')
            output = directory / 'packet/output'
            no_links(output)
            observed = list(output.iterdir())
            for path in observed:
                no_links(path)
                require(path.is_file(), 'OFFICE_WORKFLOW_EVIDENCE_INVALID')
            require({p.name for p in observed} == {f['name'] for f in state['files']}, 'OFFICE_WORKFLOW_EVIDENCE_INVALID')
        for item in state.get('files', []):
            path = directory / 'packet/output' / item['name']
            no_links(path)
            require(path.is_file() and sha(path) == item['sha256'], 'OFFICE_WORKFLOW_EVIDENCE_INVALID')
        for item in state.get('inputObservations', []):
            path = directory / 'input-observations' / item['phase'] / item['name']
            no_links(path)
            require(path.is_file() and sha(path) == item['sha256'], 'OFFICE_WORKFLOW_EVIDENCE_INVALID')
        if state.get('eventsSha256'):
            path = directory / 'packet/events.jsonl'
            no_links(path)
            require(sha(path) == state['eventsSha256'], 'OFFICE_WORKFLOW_EVIDENCE_INVALID')
        if state.get('receiptSha256'):
            receipt = directory / state['receiptDirectory']
            require(sha(receipt / 'office-receipt.json') == state['receiptSha256'], 'OFFICE_WORKFLOW_EVIDENCE_INVALID')
            marker = read(receipt / 'office-receipt.json')
            verify_bundle(receipt, marker['binaryBundle']['manifestSha256'])
            for name, digest in marker['provenanceSnapshots'].items():
                source = receipt / relative_name(name)
                no_links(source)
                require(sha(source) == digest, 'OFFICE_WORKFLOW_EVIDENCE_INVALID')
        if state.get('evaluationSha256'):
            path = directory / 'first-evaluation.json'
            no_links(path)
            require(sha(path) == state['evaluationSha256'], 'OFFICE_WORKFLOW_EVIDENCE_INVALID')
        for name, expected in [('review-evidence', {item['id'] + item['extension'] for item in state.get('reviewEvidence', [])}),
                               ('reviews', {entry['id'] + '.json' for entry in state.get('reviews', [])})]:
            path = directory / name
            no_links(path)
            if path.exists():
                children = list(path.iterdir())
                for child in children:
                    no_links(child)
                    require(child.is_file(), 'OFFICE_WORKFLOW_EVIDENCE_INVALID')
                require({p.name for p in children} == expected, 'OFFICE_WORKFLOW_RECORDING_GAP')
        for proof in state.get('reviewEvidence', []):
            path = directory / 'review-evidence' / (proof['id'] + proof['extension'])
            no_links(path)
            require(path.is_file() and sha(path) == proof['sha256'], 'OFFICE_WORKFLOW_EVIDENCE_INVALID')
        for observation in state.get('nativeInspections', []):
            if observation.get('observationSha256'):
                path = directory / 'native-inspections' / observation['id'] / 'native-observation.json'
                no_links(path)
                require(sha(path) == observation['observationSha256'], 'OFFICE_WORKFLOW_EVIDENCE_INVALID')
        previous = None
        for entry in state.get('reviews', []):
            path = directory / 'reviews' / (entry['id'] + '.json')
            no_links(path)
            require(sha(path) == entry['sha256'], 'OFFICE_WORKFLOW_EVIDENCE_INVALID')
            review = read(path)
            require(review['previousReviewId'] == previous and review['runId'] == state['id'] and
                    review['receiptSha256'] == state['receiptSha256'] and
                    review['evaluationSha256'] == state['evaluationSha256'], 'OFFICE_WORKFLOW_EVIDENCE_INVALID')
            artifact_digest = next((item['sha256'] for item in state['files'] if item['name'] == state.get('mainArtifact')), None)
            require(review['artifactSha256'] == artifact_digest, 'OFFICE_WORKFLOW_EVIDENCE_INVALID')
            proofs = {item['id']: item for item in state.get('reviewEvidence', [])}
            referenced = {evidence_id for item in review['requirements'] for evidence_id in item['evidenceIds']}
            bindings = {item['id']: item for item in review['evidenceBindings']}
            require(set(bindings) == referenced and len(bindings) == len(review['evidenceBindings']), 'OFFICE_WORKFLOW_EVIDENCE_INVALID')
            for evidence_id, binding in bindings.items():
                require(evidence_id in proofs and all(binding[key] == proofs[evidence_id][key]
                    for key in ['name', 'sha256', 'bytes']), 'OFFICE_WORKFLOW_EVIDENCE_INVALID')
            previous = entry['id']

    def latest_review(self, state):
        refs = state.get('reviews', [])
        return read(self.directory(state['id']) / 'reviews' / (refs[-1]['id'] + '.json')) if refs else None

    def input_comparison(self, state):
        if not state.get('packetSha256'):
            return None
        profile = read(self.directory(state['id']) / 'packet/run.json')
        recorded = {(r['phase'], r['name']): r for r in state.get('inputObservations', [])}
        files = []
        for name, expected in profile['inputHashes'].items():
            before = recorded.get(('before', name))
            after = recorded.get(('after', name))
            files.append({'name': name, 'expectedSha256': expected,
                'beforeSha256': before['sha256'] if before else None,
                'afterSha256': after['sha256'] if after else None,
                'beforeMatchesMaterial': before['sha256'] == expected if before else None,
                'unchanged': before['sha256'] == after['sha256'] if before and after else None})
        decision = ('different_input_material' if any(r['beforeMatchesMaterial'] is False for r in files) else
                    'changed' if any(r['unchanged'] is False for r in files) else
                    'unchanged' if all(r['unchanged'] is True for r in files) else 'incomplete')
        return {'state': decision, 'files': files, 'actualClientSelectionVerified': False,
            'selectionBasis': 'operator-attested actual client files; uploaded bytes hashed by server',
            'scope': 'Before/after supplied-file comparison, separate from transport copies and authenticated product telemetry.'}

    def input_observation(self, state, request):
        phase = request['phase']
        require(phase in ['before', 'after'] and request.get('actualClientInputAttested') is True, 'OFFICE_WORKFLOW_BAD_REQUEST')
        require(state['status'] == ('prepared' if phase == 'before' else 'running'))
        name = filename(request['name'])
        profile = read(self.directory(state['id']) / 'packet/run.json')
        require(name in profile['inputHashes'], 'OFFICE_WORKFLOW_BAD_REQUEST')
        data = base64.b64decode(request['base64'], validate=True)
        require(len(data) <= MAX_FILE, 'OFFICE_WORKFLOW_SIZE_LIMIT')
        digest = hashlib.sha256(data).hexdigest()
        observations = state.setdefault('inputObservations', [])
        prior = next((r for r in observations if r['phase'] == phase and r['name'] == name), None)
        if prior:
            require(prior['sha256'] == digest)
            return self.project(state)
        require(sum(r['bytes'] for r in observations) + len(data) <= MAX_TOTAL, 'OFFICE_WORKFLOW_SIZE_LIMIT')
        directory = self.directory(state['id']) / 'input-observations' / phase
        no_links(directory); directory.mkdir(parents=True, exist_ok=True)
        target = directory / name
        no_links(target)
        require(not target.exists(), 'OFFICE_WORKFLOW_RECORDING_GAP')
        with target.open('xb') as handle:
            handle.write(data)
        observations.append({'phase': phase, 'name': name, 'bytes': len(data), 'sha256': digest,
            'observedAt': datetime.now(timezone.utc).isoformat(), 'actualClientInputAttested': True})
        self.save(state)
        return self.project(state)

    def project(self, state):
        self.verify(state)
        events = self.events(state)
        latest = self.latest_review(state)
        base_url = f"/api/office/runs/{state['id']}"
        evidence = [{k: v for k, v in item.items() if k != 'extension'} |
                    {'downloadUrl': base_url + '/review-evidence/' + item['id']} for item in state.get('reviewEvidence', [])]
        return {**{key: state.get(key) for key in ['id', 'caseId', 'product', 'environmentId', 'status',
                    'createdAt', 'updatedAt', 'revision', 'provenance', 'files', 'failure', 'receiptSha256',
                    'evaluationSha256', 'evaluation', 'observation']},
                'mode': 'development', 'formalEligible': False, 'productExecutionVerified': False,
                'productInputProtection': 'unmeasured', 'events': events,
                'inputFileComparison': self.input_comparison(state),
                'packetUrl': f"/api/office/runs/{state['id']}/packet" if state.get('packetSha256') else None,
                'packetSha256': state.get('packetSha256'),
                'files': [item | {'downloadUrl': base_url + '/delivery/' + quote(item['name'], safe='')
                                  if state.get('receiptSha256') else None} for item in state['files']],
                'reviewEvidence': evidence, 'reviewSummary': latest, 'acceptanceSummary': acceptance_summary(state.get('evaluation'), latest),
                'nativeInspections': state.get('nativeInspections', []),
                'reviewHistory': [read(self.directory(state['id']) / 'reviews' / (entry['id'] + '.json'))
                                  | {'sha256': entry['sha256']} for entry in state.get('reviews', [])],
                'reviewBinding': {'receiptSha256': state.get('receiptSha256'),
                                  'evaluationSha256': state.get('evaluationSha256'),
                                  'artifactSha256': next((item['sha256'] for item in state['files'] if item['name'] == state.get('mainArtifact')), None)},
                'recordingGap': len(events) != state.get('eventCount', 0)}

    def native_inspection(self, state, request):
        require(state['status'] == 'evaluated')
        item = next((item for item in state['files'] if item['name'] == request['name']), None)
        require(item is not None and Path(item['name']).suffix.lower() in ['.docx', '.pdf'], 'OFFICE_WORKFLOW_BAD_REQUEST')
        require(item['sha256'] == request['artifactSha256'], 'OFFICE_WORKFLOW_EVIDENCE_INVALID')
        observer_identity = hashlib.sha256(((ROOT/'scripts/office_native_inspect.py').read_bytes() +
                                           (ROOT/'scripts/office_native_word.ps1').read_bytes())).hexdigest()
        observations = state.setdefault('nativeInspections', [])
        if any(row['artifactSha256'] == item['sha256'] and row.get('observerImplementationSha256') == observer_identity for row in observations):
            return self.project(state)
        identity = uuid4().hex
        observation = {'id': identity, 'name': item['name'], 'artifactSha256': item['sha256'], 'observerImplementationSha256': observer_identity, 'state': 'running',
                       'nativeOpened': False, 'editableObserved': None, 'pages': None, 'evidenceIds': [], 'error': None}
        observations.append(observation)
        self.save(state)
        directory = self.directory(state['id'])
        source = directory / state['receiptDirectory'] / 'artifacts' / item['name']
        try:
            from office_native_inspect import inspect as inspect_native
            result, files = inspect_native(source, directory / 'native-inspections' / identity)
            observation.update(state=result['state'], observedAt=result['observedAt'], sourceUnchanged=result['sourceUnchanged'],
                nativeOpened=bool(result['word']['openedReadOnly']) if result['word'] else bool(result['render']),
                editableObserved=result['word']['editableInMemoryAndUndoRestored'] if result['word'] else None,
                pages=result['render']['pages'] if result['render'] else result['word']['pages'] if result['word'] else None, error=result['error'],
                observationSha256=sha(directory / 'native-inspections' / identity / 'native-observation.json'))
            proofs = state.setdefault('reviewEvidence', [])
            sizes = [p.stat().st_size for p in files]
            require(all(0 < size <= MAX_FILE for size in sizes) and len(proofs) + len(files) <= 64 and
                    sum(row['bytes'] for row in proofs) + sum(sizes) <= MAX_TOTAL, 'OFFICE_WORKFLOW_SIZE_LIMIT')
            for file in files:
                name = 'native-' + identity + '-' + file.name
                self.review_upload(state, {'name': name, 'base64': base64.b64encode(file.read_bytes()).decode()})
                observation['evidenceIds'].append(next(row['id'] for row in state['reviewEvidence'] if row['name'] == name))
        except Exception as error:
            observation.update(state='native_observation_failed', error={'errorClass': type(error).__name__, 'error': str(error)})
        self.save(state)
        return self.project(state)

    def review_upload(self, state, request):
        require(state['status'] == 'evaluated')
        name = request['name']
        require(isinstance(name, str) and 0 < len(name) <= 180 and '/' not in name, 'OFFICE_WORKFLOW_BAD_REQUEST')
        try:
            relative_name(name)
        except ValueError:
            raise WorkflowError('OFFICE_WORKFLOW_BAD_REQUEST')
        extension = Path(name).suffix.lower()
        require(extension in REVIEW_EXTENSIONS, 'OFFICE_WORKFLOW_BAD_REQUEST')
        data = base64.b64decode(request['base64'], validate=True)
        proofs = state.setdefault('reviewEvidence', [])
        require(0 < len(data) <= MAX_FILE, 'OFFICE_WORKFLOW_SIZE_LIMIT')
        digest = hashlib.sha256(data).hexdigest()
        for prior in proofs:
            if prior['name'].casefold() == name.casefold():
                require(prior['name'] == name and prior['sha256'] == digest)
                return self.project(state)
        require(len(proofs) < 64 and sum(item['bytes'] for item in proofs) + len(data) <= MAX_TOTAL,
                'OFFICE_WORKFLOW_SIZE_LIMIT')
        directory = self.directory(state['id']) / 'review-evidence'
        no_links(directory)
        directory.mkdir(exist_ok=True)
        evidence_id = uuid4().hex
        with (directory / (evidence_id + extension)).open('xb') as handle:
            handle.write(data)
        proofs.append({'id': evidence_id, 'name': name, 'extension': extension, 'bytes': len(data), 'sha256': digest})
        self.save(state)
        return self.project(state)

    def submit_review(self, state, request):
        require(state['status'] == 'evaluated')
        text(request.get('reviewer'), 120)
        key = text(request.get('idempotencyKey'), 100)
        require(re.fullmatch('[A-Za-z0-9_-]{16,100}', key), 'OFFICE_WORKFLOW_BAD_REQUEST')
        digest = hashlib.sha256(json.dumps({k: v for k, v in request.items() if k not in ['id', 'idempotencyKey']},
            ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode()).hexdigest()
        key_digest = hashlib.sha256(key.encode()).hexdigest()
        for ref in state.get('reviews', []):
            prior = read(self.directory(state['id']) / 'reviews' / (ref['id'] + '.json'))
            if prior['idempotencyHash'] == key_digest:
                require(prior['requestSha256'] == digest)
                return self.project(state)
        latest = self.latest_review(state)
        require(request.get('expectedReviewId') == (latest['id'] if latest else None), 'OFFICE_WORKFLOW_REVIEW_STALE')
        binding = self.project(state)['reviewBinding']
        require(all(request.get(key) == value for key, value in binding.items()), 'OFFICE_WORKFLOW_REVIEW_BINDING')
        entries = request.get('requirements')
        require(isinstance(entries, list) and 0 < len(entries) <= 32, 'OFFICE_WORKFLOW_BAD_REQUEST')
        requirements = {item['id']: item for item in state['evaluation']['requirements']}
        proofs = {item['id'] for item in state.get('reviewEvidence', [])}
        review_id, seen = uuid4().hex, set()
        merged = {item['requirementId']: item for item in latest['requirements']} if latest else {}
        for item in entries:
            require(set(item) <= {'requirementId', 'decision', 'method', 'summary', 'scope', 'evidenceIds', 'issue'}, 'OFFICE_WORKFLOW_BAD_REQUEST')
            requirement_id = item.get('requirementId')
            require(requirement_id in requirements and requirement_id not in seen, 'OFFICE_WORKFLOW_BAD_REQUEST')
            seen.add(requirement_id)
            require(item.get('decision') in ['pass', 'fail', 'review_required', 'unmeasured'], 'OFFICE_WORKFLOW_BAD_REQUEST')
            require(item.get('method') in ['artifact-inspection', 'native-application', 'input-protection-observation'], 'OFFICE_WORKFLOW_BAD_REQUEST')
            text(item.get('summary')); text(item.get('scope'))
            refs = item.get('evidenceIds')
            require(isinstance(refs, list) and len(refs) <= 64 and len(set(refs)) == len(refs) and
                    set(refs) <= proofs, 'OFFICE_WORKFLOW_REVIEW_EVIDENCE')
            if item['decision'] in ['pass', 'fail']:
                require(refs, 'OFFICE_WORKFLOW_REVIEW_EVIDENCE')
            if item['decision'] == 'pass':
                kind = requirements[requirement_id]['kind']
                if kind in ['native-application', 'editable-delivery', 'presentation']:
                    require(item['method'] == 'native-application', 'OFFICE_WORKFLOW_REVIEW_METHOD')
                if kind == 'input-integrity':
                    require(item['method'] == 'input-protection-observation', 'OFFICE_WORKFLOW_REVIEW_METHOD')
            issue = item.get('issue')
            require(item['decision'] != 'fail' or isinstance(issue, dict), 'OFFICE_WORKFLOW_REVIEW_ISSUE')
            if issue is not None:
                require(isinstance(issue, dict) and set(issue) <= {'category', 'status', 'observed', 'expected', 'hypothesis',
                    'alternatives', 'unknowns', 'nextAction', 'repairStatus', 'confirmation'}, 'OFFICE_WORKFLOW_BAD_REQUEST')
                require(issue.get('category') in REVIEW_CATEGORIES and issue.get('status') in ['observed', 'supported', 'confirmed', 'unresolved'], 'OFFICE_WORKFLOW_REVIEW_ISSUE')
                for key in ['observed', 'expected', 'hypothesis', 'nextAction', 'repairStatus']:
                    text(issue.get(key))
                for key in ['alternatives', 'unknowns']:
                    require(isinstance(issue.get(key), list) and 0 < len(issue[key]) <= 16, 'OFFICE_WORKFLOW_REVIEW_ISSUE')
                    for value in issue[key]:
                        text(value)
                require(refs, 'OFFICE_WORKFLOW_REVIEW_EVIDENCE')
                if issue['status'] == 'confirmed':
                    confirmation = issue.get('confirmation')
                    require(isinstance(confirmation, dict) and set(confirmation) == {'observation', 'evidenceIds'}, 'OFFICE_WORKFLOW_REVIEW_ISSUE')
                    text(confirmation['observation'])
                    require(isinstance(confirmation['evidenceIds'], list) and confirmation['evidenceIds'] and
                            set(confirmation['evidenceIds']) <= set(refs), 'OFFICE_WORKFLOW_REVIEW_EVIDENCE')
            merged[requirement_id] = item | {'reviewId': review_id}
        values = list(merged.values())
        unreviewed = [key for key in requirements if key not in merged]
        decision = 'fail' if any(item['decision'] == 'fail' for item in values) else 'review_required' if unreviewed or any(
            item['decision'] != 'pass' for item in values) else 'pass'
        review = {'schemaVersion': 1, 'purpose': 'office-operator-attested-independent-review', 'id': review_id,
            'runId': state['id'], 'caseId': state['caseId'], 'product': state['product'], 'provenance': state['provenance'],
            'previousReviewId': latest['id'] if latest else None, 'createdAt': datetime.now(timezone.utc).isoformat(),
            'reviewer': request['reviewer'], 'reviewerIdentityVerified': False, 'independenceVerified': False,
            'idempotencyHash': key_digest, 'requestSha256': digest, **binding,
            'requirements': values, 'amendedRequirementIds': list(seen), 'unreviewedRequirementIds': unreviewed,
            'totalRequirements': len(requirements), 'decision': decision, 'formalEligible': False,
            'automatedDisagreements': [item['requirementId'] for item in values if requirements[item['requirementId']]['decision'] != item['decision']],
            'scope': 'cumulative operator-entered review; evidence integrity checked, factual truth, reviewer identity and independence not authenticated; no formal qualification'}
        referenced = {evidence_id for item in values for evidence_id in item['evidenceIds']}
        review['evidenceBindings'] = [{key: item[key] for key in ['id', 'name', 'sha256', 'bytes']}
                                      for item in state.get('reviewEvidence', []) if item['id'] in referenced]
        require(len(state.get('reviews', [])) < 64 and len(json.dumps(review, ensure_ascii=False).encode()) <= 128 * 1024,
                'OFFICE_WORKFLOW_SIZE_LIMIT')
        directory = self.directory(state['id']) / 'reviews'
        no_links(directory); directory.mkdir(exist_ok=True)
        target = directory / (review_id + '.json')
        write_once(target, review)
        state.setdefault('reviews', []).append({'id': review_id, 'sha256': sha(target)})
        self.save(state)
        return self.project(state)

    def list_states(self):
        return [self.state(p.name) for p in sorted(self.root.iterdir()) if p.is_dir() and re.fullmatch('[a-f0-9]{32}', p.name)]

    def create(self, request):
        catalog = self.catalog()
        require(request['caseId'] in [c['id'] for c in catalog['cases']] and
                request['product'] in [p['id'] for p in catalog['products']] and
                request['environmentId'] in [e['id'] for e in catalog['environments']], 'OFFICE_WORKFLOW_BAD_REQUEST')
        key = request['idempotencyKey']
        require(isinstance(key, str) and re.fullmatch('[A-Za-z0-9_-]{16,100}', key), 'OFFICE_WORKFLOW_BAD_REQUEST')
        binding = {k: request[k] for k in ['caseId', 'product', 'environmentId']}
        key_hash = hashlib.sha256(key.encode()).hexdigest()
        for prior in self.list_states():
            if prior.get('idempotencyHash') == key_hash:
                require(all(prior[k] == v for k, v in binding.items()))
                return self.project(prior)
        run_id = uuid4().hex
        directory = self.root / run_id
        directory.mkdir()
        (directory / 'history').mkdir()
        state = {**binding, 'id': run_id, 'idempotencyHash': key_hash, 'status': 'preparing',
                 'createdAt': datetime.now(timezone.utc).isoformat(), 'provenance': self.provenance,
                 'files': [], 'eventCount': 0}
        self.save(state)
        try:
            entry = next(c for c in self.registry['cases'] if c['id'] == binding['caseId'])
            env = next(e for e in self.registry['environments'] if e['id'] == binding['environmentId'])
            environment = directory / 'environment.json'
            environment.write_bytes((STORAGE / env['path']).read_bytes())
            require(sha(environment) == env['sha256'])
            profile = export(ROOT / entry['path'], directory / 'packet', binding['product'], run_id, environment)
            public_zip = directory / 'public-materials.zip'
            with zipfile.ZipFile(public_zip, 'x', zipfile.ZIP_DEFLATED) as archive:
                for name in profile['inputHashes']:
                    archive.write(directory / 'packet/input' / name, 'input/' + name)
                archive.write(directory / 'packet/提交任务.txt', '提交任务.txt')
            state.update(status='prepared', packetSha256=sha(public_zip), protected={
                'environment.json': sha(environment), 'public-materials.zip': sha(public_zip),
                'packet/run.json': sha(directory / 'packet/run.json'),
                **{'packet/input/' + name: digest for name, digest in profile['inputHashes'].items()}})
            (directory / 'scratch').mkdir()
        except Exception:
            state.update(status='preparation_failed', failure='OFFICE_WORKFLOW_PREPARATION_FAILED')
        self.save(state)
        return self.project(state)

    def event(self, state, event, detail):
        report = append(self.directory(state['id']) / 'packet', event, detail)
        state['eventCount'] = report['eventCount']
        state['eventsSha256'] = sha(self.directory(state['id']) / 'packet/events.jsonl')

    def mutate(self, action, request):
        if action in ['start', 'abandon', 'seal', 'event']:
            detail = request.get('detail' if action == 'event' else 'observation')
            require(isinstance(detail, str) and 0 < len(detail.strip()) <= 2000, 'OFFICE_WORKFLOW_BAD_REQUEST')
        state = self.state(request['id'])
        self.verify(state)
        events = self.events(state)
        # Fail closed after interrupted event/snapshot commits. Never silently release a slot.
        require(len(events) == state.get('eventCount', 0), 'OFFICE_WORKFLOW_RECORDING_GAP')
        directory = self.directory(state['id'])
        if action == 'start':
            require(state['status'] == 'prepared')
            require(request.get('submittedInClient') is True, 'OFFICE_WORKFLOW_BAD_REQUEST')
            for other in self.list_states():
                if other['id'] == state['id'] or other['environmentId'] != state['environmentId']:
                    continue
                observed = self.events(other)
                require(other['status'] not in ['running', 'sealing'] and
                        not (observed and observed[-1]['event'] != 'attempt_finished'), 'OFFICE_WORKFLOW_ENVIRONMENT_BUSY')
            self.event(state, 'task_submitted', request['observation'])
            state.update(status='running', observation=request['observation'])
        elif action == 'event':
            require(state['status'] == 'running' and request['event'] in EVENTS)
            try:
                self.event(state, request['event'], request['detail'])
            except ValueError:
                raise WorkflowError('OFFICE_WORKFLOW_EVENT_CONFLICT')
        elif action == 'upload':
            require(state['status'] == 'running')
            name = filename(request['name'])
            data = base64.b64decode(request['base64'], validate=True)
            require(0 < len(data) <= MAX_FILE, 'OFFICE_WORKFLOW_SIZE_LIMIT')
            digest = hashlib.sha256(data).hexdigest()
            match = [f for f in state['files'] if f['name'].casefold() == name.casefold()]
            if match:
                require(match[0]['name'] == name and match[0]['sha256'] == digest)
                return self.project(state)
            require(len(state['files']) < 64 and sum(f['bytes'] for f in state['files']) + len(data) <= MAX_TOTAL,
                    'OFFICE_WORKFLOW_SIZE_LIMIT')
            target = directory / 'packet/output' / name
            no_links(target)
            # An orphan upload from a previous interrupted commit is never adopted silently.
            require(not target.exists(), 'OFFICE_WORKFLOW_RECORDING_GAP')
            with target.open('xb') as handle:
                handle.write(data)
            state['files'].append({'name': name, 'bytes': len(data), 'sha256': digest})
        elif action == 'abandon':
            require(state['status'] in ['prepared', 'running', 'preparation_failed'])
            if state['status'] == 'running':
                require(request.get('clientStopped') is True, 'OFFICE_WORKFLOW_BAD_REQUEST')
                self.event(state, 'attempt_finished', 'Operator attests client stopped: ' + request['observation'])
            state.update(status='abandoned', observation=request['observation'])
        elif action == 'seal':
            require(state['status'] in ['running', 'collection_failed', 'evaluation_failed', 'sealing'])
            require(request.get('completionAttested') is True and state['files'], 'OFFICE_WORKFLOW_BAD_REQUEST')
            artifact = filename(request['artifact'])
            require(artifact in [f['name'] for f in state['files']])
            require(not state.get('mainArtifact') or state['mainArtifact'] == artifact)
            expected_ext = '.docx' if state['caseId'] == 'OFF-DEV-05' else '.xlsx'
            require(Path(artifact).suffix.lower() == expected_ext, 'OFFICE_WORKFLOW_BAD_REQUEST')
            active = set()
            for event in events:
                for begin, end in [('permission_requested', 'permission_resolved'), ('dependency_setup_started', 'dependency_setup_finished')]:
                    if event['event'] == begin:
                        active.add(begin)
                    elif event['event'] == end:
                        active.discard(begin)
            require(not active, 'OFFICE_WORKFLOW_UNCLOSED_INTERVAL')
            state.update(status='sealing', mainArtifact=artifact)
            self.save(state)
            try:
                if not events or events[-1]['event'] != 'attempt_finished':
                    self.event(state, 'artifact_ready', request['observation'])
                    self.event(state, 'attempt_finished', request['observation'])
                    self.save(state)
                if not state.get('receiptSha256'):
                    existing = list(directory.glob('receipt-*'))
                    target = directory / f'receipt-{len(existing) + 1:04}'
                    receive(directory / 'packet', target)
                    state.update(receiptDirectory=target.name, receiptSha256=sha(target / 'office-receipt.json'))
                    self.save(state)
                result_path = directory / 'first-evaluation.json'
                require(not result_path.exists(), 'OFFICE_WORKFLOW_RECORDING_GAP')
                entry = next(c for c in self.registry['cases'] if c['id'] == state['caseId'])
                require(sha(ROOT / entry['path'] / 'manifest.json') == entry['manifestSha256'], 'OFFICE_WORKFLOW_EVIDENCE_INVALID')
                result = evaluate(ROOT / entry['path'], directory / state['receiptDirectory'], state['receiptSha256'], artifact)
                comparison = self.input_comparison(state)
                result['productInputFileComparison'] = comparison
                result['inputObservationBindings'] = state.get('inputObservations', [])
                result['evaluationRevision'] = 'office-receipt-evaluation-0.5-input-observations-and-companion-delivery'
                if comparison['state'] == 'changed':
                    for requirement in result['requirements']:
                        if requirement['kind'] == 'input-integrity':
                            requirement.update(decision='fail', evidenceScope=comparison['selectionBasis'])
                    result['overallAcceptance'] = 'fail'
                elif comparison['state'] == 'unchanged':
                    for requirement in result['requirements']:
                        if requirement['kind'] == 'input-integrity':
                            requirement.update(decision='review_required', evidenceScope=comparison['selectionBasis'])
                result['unresolvedRequirementIds'] = [r['id'] for r in result['requirements'] if r['decision'] in ['unmeasured', 'review_required']]
                write_once(result_path, result)
                state.update(evaluationSha256=sha(result_path), status='evaluated', failure=None, evaluation={
                    'overallAcceptance': result['overallAcceptance'], 'independentReviewPending': True,
                    'requirements': [{k: req.get(k) for k in ['id', 'description', 'kind', 'decision']} for req in result['requirements']]})
            except Exception as error:
                state.update(status='evaluation_failed' if state.get('receiptSha256') else 'collection_failed',
                    failure=error.code if isinstance(error, WorkflowError) else 'OFFICE_WORKFLOW_SEAL_FAILED')
        else:
            raise WorkflowError('OFFICE_WORKFLOW_BAD_REQUEST')
        self.save(state)
        return self.project(state)

    def dispatch(self, action, request):
        if action == 'catalog':
            return self.catalog()
        with locked(self.root):
            if action == 'create':
                return self.create(request)
            if action == 'list':
                return [self.project(s) for s in self.list_states()]
            if action == 'get':
                return self.project(self.state(request['id']))
            if action == 'packet':
                state = self.state(request['id'])
                self.verify(state)
                require(state.get('packetSha256'))
                return {'name': 'public-materials.zip', 'sha256': state['packetSha256'],
                        'base64': base64.b64encode((self.directory(state['id']) / 'public-materials.zip').read_bytes()).decode()}
            if action in ['review-upload', 'review', 'delivery-file', 'review-file', 'input-observation', 'native-inspection']:
                state = self.state(request['id'])
                self.verify(state)
                require(len(self.events(state)) == state.get('eventCount', 0), 'OFFICE_WORKFLOW_RECORDING_GAP')
                if action == 'native-inspection':
                    return self.native_inspection(state, request)
                if action == 'input-observation':
                    return self.input_observation(state, request)
                if action == 'review-upload':
                    return self.review_upload(state, request)
                if action == 'review':
                    return self.submit_review(state, request)
                directory = self.directory(state['id'])
                if action == 'delivery-file':
                    require(state.get('receiptSha256'), 'OFFICE_WORKFLOW_NOT_FOUND')
                    item = next((item for item in state['files'] if item['name'] == request['name']), None)
                    require(item is not None, 'OFFICE_WORKFLOW_NOT_FOUND')
                    source = directory / state['receiptDirectory'] / 'artifacts' / item['name']
                else:
                    item = next((item for item in state.get('reviewEvidence', []) if item['id'] == request['evidenceId']), None)
                    require(item is not None, 'OFFICE_WORKFLOW_NOT_FOUND')
                    source = directory / 'review-evidence' / (item['id'] + item['extension'])
                no_links(source)
                require(sha(source) == item['sha256'], 'OFFICE_WORKFLOW_EVIDENCE_INVALID')
                return {'name': item['name'], 'sha256': item['sha256'], 'base64': base64.b64encode(source.read_bytes()).decode()}
            return self.mutate(action, request)


def main():
    try:
        request = json.loads(sys.stdin.buffer.read(24 * 1024 * 1024 + 1).decode('utf-8'))
        result = Workflow(Path(sys.argv[1]), sys.argv[2]).dispatch(request['action'], request['data'])
        print(json.dumps({'success': True, 'data': result}, ensure_ascii=False))
    except Exception as error:
        code = error.code if isinstance(error, WorkflowError) else 'OFFICE_WORKFLOW_UNAVAILABLE'
        print(json.dumps({'success': False, 'error': code}))


if __name__ == '__main__':
    main()
