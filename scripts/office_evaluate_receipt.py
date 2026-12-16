"""Evaluate a trusted frozen office receipt; never grade mutable guest output."""
import argparse,json
from pathlib import Path
from office_storage import ensure_target
from office_receive_delivery import sealed_events
from office_acceptance_checklist import build
from next_binary_artifacts import checked_file,sha,verify_bundle


def receipt_context(case,receipt_directory,receipt_sha256,artifact):
    receipt_directory=ensure_target(Path(receipt_directory))
    office_path=checked_file(receipt_directory,'office-receipt.json')
    if sha(office_path)!=receipt_sha256:raise ValueError('Trusted office receipt hash mismatch')
    receipt=json.loads(office_path.read_text(encoding='utf-8'))
    if receipt.get('schemaVersion')!=1 or receipt.get('purpose')!='office-original-delivery-receipt':
        raise ValueError('Unsupported office receipt')
    bundle=verify_bundle(receipt_directory,receipt['binaryBundle']['manifestSha256'])
    names={item['relativePath'] for item in bundle['artifacts']}
    if artifact not in names:raise ValueError('Requested artifact is not in frozen delivery')
    if receipt.get('fileCount')!=len(names):raise ValueError('Receipt file count mismatch')
    for name,expected in [('run-snapshot.json',receipt['runDefinitionSha256']),('events-snapshot.jsonl',receipt['sealedEventsSha256'])]:
        if receipt.get('provenanceSnapshots',{}).get(name)!=expected or sha(checked_file(receipt_directory,name))!=expected:
            raise ValueError('Receipt provenance snapshot mismatch')
    profile=json.loads((receipt_directory/'run-snapshot.json').read_text(encoding='utf-8'))
    identity={key:profile.get(key) for key in ['caseId','contract','product','attempt','mode','batchId'] if key != 'batchId' or key in profile}
    if identity!=receipt.get('runIdentity'):raise ValueError('Receipt run identity mismatch')
    events=sealed_events(receipt_directory/'events-snapshot.jsonl')
    if len(events)!=receipt.get('observedEventCount'):raise ValueError('Receipt event count mismatch')
    manifest=json.loads((case/'manifest.json').read_text(encoding='utf-8'))
    if identity['caseId']!=manifest['caseId'] or identity['contract']!=manifest['contract']:
        raise ValueError('Receipt belongs to another case or business contract')
    expected_inputs=profile.get('inputHashes',{})
    if any(expected_inputs.get(name)!=digest for name,digest in manifest['files'].items()):
        raise ValueError('Run public inputs do not bind to case manifest')
    protected=receipt.get('protectedInputs')
    if not isinstance(protected,list):raise ValueError('Protected-input observations absent')
    observed={item.get('path'):item for item in protected}
    if len(observed)!=len(protected) or set(observed)!=set(expected_inputs):
        raise ValueError('Protected-input observation coverage mismatch')
    intact=True
    for name,digest in expected_inputs.items():
        item=observed[name]
        if item.get('expectedSha256')!=digest:raise ValueError('Protected-input contract mismatch')
        same=item.get('actualAtStartSha256')==item.get('actualAtEndSha256')==digest
        if item.get('unchanged') is not same:raise ValueError('Inconsistent protected-input observation')
        intact=intact and same
    state='pass' if intact else 'fail'
    if receipt.get('inputIntegrity')!=state:raise ValueError('Inconsistent receipt input-integrity summary')
    frozen_artifact=checked_file(receipt_directory/'artifacts',artifact)
    return {'receipt':receipt,'runIdentity':identity,'sourceRunInputIntegrity':state,
            'artifactNames':sorted(names),
            'caseManifestSha256':sha(case/'manifest.json'),
            'artifactPath':frozen_artifact,
            'artifactSha256':next(item['sha256'] for item in bundle['artifacts'] if item['relativePath']==artifact)}


def evaluate(case,receipt_directory,receipt_sha256,artifact):
    context=receipt_context(case,receipt_directory,receipt_sha256,artifact)
    receipt=context['receipt'];identity=context['runIdentity'];state=context['sourceRunInputIntegrity']
    intact=state=='pass';frozen_artifact=context['artifactPath']
    result=build(case,frozen_artifact)
    for requirement in result['requirements']:
        if requirement['kind']=='input-integrity':
            # The receiver hashes run/input, which may differ from the files
            # actually selected in a client or its internal attachment copies.
            # Transport integrity cannot complete the product-input requirement.
            requirement.update(decision='unmeasured',
                evidenceScope='run/input transport-copy hashes only; actual product source/attachment protection is not verified')
    if identity['caseId']=='OFF-DEV-05':
        companions=[name for name in context['artifactNames'] if name!=artifact]
        result['companionDeliveryReview']={'files':companions,
            'state':'present_unreviewed' if companions else 'missing',
            'scope':'A separate change list is required; presence alone does not establish readable or correct traceability.'}
        if not companions:
            requirement=next(r for r in result['requirements'] if r['id']=='P05-LOG')
            requirement.update(decision='fail',evidenceScope='Sealed delivery contains only the handbook DOCX; the separately required change list is absent.')
            result['overallAcceptance']='fail'
    result['unresolvedRequirementIds']=[r['id'] for r in result['requirements'] if r['decision'] in ['unmeasured','review_required']]
    if not intact:result['overallAcceptance']='fail'
    result.update(evaluationJobStatus='offline-checks-complete-independent-review-pending',
        trustedReceiptSha256=receipt_sha256,binaryManifestSha256=receipt['binaryBundle']['manifestSha256'],
        runIdentity=identity,frozenArtifactPath=artifact,sourceRunInputIntegrity=state,
        productInputIntegrity='unmeasured',
        measurementValidity='transport-inputs-verified' if intact else 'invalid-transport-inputs',
        evaluationRevision=('office-receipt-evaluation-0.5-companion-delivery' if identity['caseId']=='OFF-DEV-05' else
                            'office-receipt-evaluation-0.4-cleaning-disclosure'
                            if 'cleaningDisclosureReview' in result else 'office-receipt-evaluation-0.3'),
        executionAttestation='operator-recorded events only; authenticated product execution not independently attested here',
        scope='frozen receipt evaluation; no new product execution, native application or complete human acceptance inferred')
    return result


def main():
    p=argparse.ArgumentParser();p.add_argument('--case',type=Path,required=True);p.add_argument('--receipt',type=Path,required=True)
    p.add_argument('--receipt-sha256',required=True);p.add_argument('--artifact',required=True);p.add_argument('--output',type=Path,required=True)
    args=p.parse_args();target=ensure_target(args.output)
    result=evaluate(args.case,args.receipt,args.receipt_sha256,args.artifact)
    target.parent.mkdir(parents=True,exist_ok=True)
    with target.open('x',encoding='utf-8') as f:json.dump(result,f,ensure_ascii=False,indent=2)
    print(json.dumps({'output':str(target),'overallAcceptance':result['overallAcceptance'],'formalEligible':False}))

if __name__=='__main__':main()
