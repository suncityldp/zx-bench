"""Freeze sealed-attempt output files and provenance; collection is not grading."""
import argparse,json
from datetime import datetime,timezone
from pathlib import Path
from office_storage import ensure_target
from office_run_events import EVENTS
from next_binary_artifacts import checked_file,no_links,sha,freeze_bundle


def sealed_events(path):
    events=[json.loads(line) for line in path.read_text(encoding='utf-8').splitlines() if line.strip()]
    if (not events or events[0].get('event')!='task_submitted' or
        events[-1].get('event')!='attempt_finished' or
        sum(e.get('event')=='task_submitted' for e in events)!=1 or
        sum(e.get('event')=='attempt_finished' for e in events)!=1 or
        not any(e.get('event')=='artifact_ready' for e in events)):
        raise ValueError('Attempt must be submitted, artifact-ready and sealed before collection')
    for i,event in enumerate(events):
        if (event.get('event') not in EVENTS or event.get('sequence')!=i+1 or
            type(event.get('monotonicNs')) is not int or event['monotonicNs']<0):
            raise ValueError('Invalid attempt event sequence')
        if i and event['monotonicNs']<events[i-1]['monotonicNs']:
            raise ValueError('Attempt event clock is not monotonic')
    return events


def output_paths(output):
    paths=[]
    for path in output.rglob('*'):
        no_links(path)
        if path.is_file():paths.append(path.relative_to(output).as_posix())
    return sorted(paths)


def receive(run_directory,destination):
    run_directory=ensure_target(Path(run_directory));destination=ensure_target(Path(destination))
    # Receipts must not be visible through either mapped input or output roots.
    if destination==run_directory or destination.is_relative_to(run_directory) or run_directory.is_relative_to(destination):
        raise ValueError('Independent receipt must be outside the run directory')
    profile_path=checked_file(run_directory,'run.json');events_path=checked_file(run_directory,'events.jsonl')
    profile_hash=sha(profile_path);events_hash=sha(events_path)
    profile=json.loads(profile_path.read_text(encoding='utf-8'))
    for key in ['caseId','contract','product','attempt','mode']:
        if not isinstance(profile.get(key),str) or not profile[key].strip():raise ValueError('Missing run identity '+key)
    hashes=profile.get('inputHashes')
    if not isinstance(hashes,dict) or not hashes:raise ValueError('Run input hashes absent')
    events=sealed_events(events_path)
    output=run_directory/'output';no_links(output)
    if not output.is_dir():raise ValueError('No output directory')
    paths=output_paths(output)
    if not paths:raise ValueError('No output artifacts; completion event alone is not delivery')
    integrity=[]
    for name,digest in hashes.items():
        try:actual=sha(checked_file(run_directory/'input',name))
        except (ValueError,OSError):actual=None
        integrity.append({'path':name,'expectedSha256':digest,'actualAtStartSha256':actual})
    # Existing binary transport snapshots bytes and checks source/copy stability.
    # Incomplete copies remain for diagnosis, without an office receipt.
    frozen=freeze_bundle(output,paths,destination)
    if sha(profile_path)!=profile_hash or sha(events_path)!=events_hash or output_paths(output)!=paths:
        raise ValueError('Run provenance or output file set changed during collection; receipt unavailable')
    for item in integrity:
        try:actual=sha(checked_file(run_directory/'input',item['path']))
        except (ValueError,OSError):actual=None
        item.update(actualAtEndSha256=actual,unchanged=item['actualAtStartSha256']==actual==item['expectedSha256'])
    snapshots={}
    for source,name,expected in [(profile_path,'run-snapshot.json',profile_hash),(events_path,'events-snapshot.jsonl',events_hash)]:
        target=destination/name
        with target.open('xb') as handle:handle.write(source.read_bytes())
        if sha(target)!=expected:raise ValueError('Provenance snapshot changed during collection')
        snapshots[name]=expected
    receipt={'schemaVersion':1,'purpose':'office-original-delivery-receipt','createdAt':datetime.now(timezone.utc).isoformat(),
        'sourceRun':str(run_directory),'runIdentity':{key:profile[key] for key in ['caseId','contract','product','attempt','mode','batchId'] if key != 'batchId' or key in profile},
        'runDefinitionSha256':profile_hash,'sealedEventsSha256':events_hash,'provenanceSnapshots':snapshots,
        'binaryBundle':frozen,'collectionScope':'all regular output files present at collection; no implicit chat or screen capture',
        'chatResponseFilePresent':any(Path(p).name=='final-response.txt' for p in paths),
        'chatResponseAuthenticity':'not_independently_verified','fileCount':len(paths),
        'inputIntegrity':'pass' if all(item['unchanged'] for item in integrity) else 'fail','protectedInputs':integrity,
        'observedEventCount':len(events),'taskSubmissionObservedInEventLog':True,
        'businessAcceptance':'not_evaluated','overallAcceptance':'review_required','formalEligible':False,
        'sourceArtifactsModified':False,'scoresModified':False}
    # This final marker is the office-level receipt. Binary manifest alone is not it.
    with (destination/'office-receipt.json').open('x',encoding='utf-8') as handle:json.dump(receipt,handle,ensure_ascii=False,indent=2)
    return receipt


def main():
    p=argparse.ArgumentParser();p.add_argument('--run',type=Path,required=True);p.add_argument('--destination',type=Path,required=True)
    args=p.parse_args();receipt=receive(args.run,args.destination)
    print(json.dumps({'destination':str(args.destination),'files':receipt['fileCount'],'businessAcceptance':'not_evaluated','formalEligible':False}))

if __name__=='__main__':main()
