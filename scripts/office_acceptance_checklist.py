"""Requirement-level pending items accompany numeric review; no manual passes inferred."""
import argparse,json,re
from pathlib import Path
from office_storage import ROOT,ensure_target
from office_artifact_review import review,sha
from next_binary_artifacts import checked_file

CATALOG=ROOT/'data/pilots/office-product-dev-v0.2/acceptance-requirements.json'
HANDBOOK_CATALOG=ROOT/'data/pilots/office-product-dev-v0.3/acceptance-requirements.json'


def cleaning_disclosure(artifact,business,expected):
    import openpyxl
    workbook=openpyxl.load_workbook(artifact,data_only=True,read_only=True)
    patterns={
        'duplicateRowsRemoved':r'(?:全字段)?去重(?:删除|剔除|移除)?(?:重复(?:记录|行|数据))?(?:数量|记录数|行数|数)?[：:=\s]*([0-9]+)\s*(?:行|条)?|(?:删除|剔除|移除)重复(?:记录|数据|行)?[：:=\s]*([0-9]+)\s*(?:行|条)?',
        'emptyQuarterRowsRemoved':r'(?:过滤|删除|剔除|移除)空季度(?:记录|数据|行)?[：:=\s]*([0-9]+)\s*(?:行|条)?|空季度(?:记录|数据|行)?(?:过滤|删除|剔除|移除)(?:数量|数)?[：:=\s]*([0-9]+)\s*(?:行|条)?',
    }
    checks=[]
    try:
        for table,counts in expected.items():
            mappings=[m for m in business['mappings'] if m['table']==table]
            if len(mappings)!=1:
                checks.append({'table':table,'decision':'review_required','reason':'table_title_not_located'})
                continue
            mapping=mappings[0];sheet=workbook[mapping['sheet']]
            title='\n'.join(str(cell.value) for row in sheet.iter_rows(max_row=mapping['headerRow']-1)
                            for cell in row if cell.value is not None) if mapping['headerRow']>1 else ''
            for field,pattern in patterns.items():
                matches=list(re.finditer('(?:'+pattern+r')(?![.,，．][0-9])(?=$|[\s，,。；;:：）)])',title))
                # Negation or unfamiliar wording needs semantic review, never a keyword pass.
                negated=any(re.search(r'(?:未|不|无需|没有|无须)[^，。；;\n]{0,12}$',title[:m.start()]) for m in matches)
                values=[int(next(g for g in m.groups() if g is not None)) for m in matches]
                decision=('review_required' if negated or not values else
                          'fail' if any(value!=counts[field] for value in values) else 'pass')
                checks.append({'table':table,'sheet':mapping['sheet'],'titleRows':[1,mapping['headerRow']-1],
                               'field':field,'expected':counts[field],'observed':values,'decision':decision})
    finally:workbook.close()
    decision=('fail' if any(c['decision']=='fail' for c in checks) else
              'review_required' if any(c['decision']=='review_required' for c in checks) else 'pass')
    return {'decision':decision,'checks':checks,
            'scope':'Reported cleaning counts in the two table titles only; not proof of internal cleaning execution.'}


def checklist(case_id,manifest_sha,artifact_sha,business,catalog):
    if catalog.get('schemaVersion')!=1:raise ValueError('Unsupported acceptance catalog')
    case=catalog['cases'].get(case_id)
    if not case or case.get('manifestSha256')!=manifest_sha:
        raise ValueError('Acceptance requirements do not bind to this case revision')
    if business.get('artifactSha256')!=artifact_sha:
        raise ValueError('Business review refers to a different artifact')
    decision=business.get('businessCorrectness')
    if decision not in ['pass','fail','review_required']:
        raise ValueError('Unknown business-review outcome')
    items=[];ids=set()
    for requirement in case['requirements']:
        if not requirement.get('id') or requirement['id'] in ids:raise ValueError('Invalid requirement identity')
        ids.add(requirement['id'])
        auto=requirement['kind']=='business-output'
        items.append({**requirement,'decision':decision if auto else 'unmeasured',
            'evidenceScope':'automated output values/records; not internal process proof' if auto else 'independent check required; not inferred from numeric correctness',
            'artifactSha256':artifact_sha})
    pending=[item['id'] for item in items if item['decision'] in ['unmeasured','review_required']]
    return {'schemaVersion':1,'revision':catalog['revision'],'caseId':case_id,'manifestSha256':manifest_sha,
        'artifactSha256':artifact_sha,'requirements':items,'unresolvedRequirementIds':pending,
        'notExercisedInFrozenInputs':case['notExercisedInFrozenInputs'],
        'overallAcceptance':'fail' if decision=='fail' else 'review_required',
        'formalEligible':False,'sourceFrequencyQualified':False,'difficultyCalibrated':False,
        'scope':'offline requirement checklist; no product run or human/native acceptance claimed'}


def build(case,artifact):
    manifest=json.loads((case/'manifest.json').read_text(encoding='utf-8'))
    handbook=manifest['caseId']=='OFF-DEV-05' and manifest['contract']=='OFF-DEV-05-docx-dev3'
    catalog_path=HANDBOOK_CATALOG if handbook else CATALOG
    catalog=json.loads(catalog_path.read_text(encoding='utf-8'))
    entry=catalog['cases'].get(manifest['caseId'])
    manifest_sha=sha(case/'manifest.json')
    if not entry or entry['manifestSha256']!=manifest_sha:
        raise ValueError('Acceptance requirements do not bind to this case revision')
    for name,digest in manifest['files'].items():
        if sha(checked_file(case/'public',name))!=digest:raise ValueError('Frozen public material changed')
    oracle_path=checked_file(case,'private/oracle.json')
    oracle_sha=sha(oracle_path)
    if oracle_sha!=entry.get('oracleSha256'):raise ValueError('Frozen oracle changed')
    oracle=json.loads(oracle_path.read_text(encoding='utf-8'))
    if oracle.get('contract')!=manifest['contract']:raise ValueError('Oracle contract mismatch')
    before=sha(artifact)
    if handbook:
        from office_handbook_review import review_handbook
        business=review_handbook(artifact,oracle,checked_file(case/'public','employee_handbook.docx'))
    else:
        business=review(artifact,oracle,manifest['policy'])
    result=checklist(manifest['caseId'],manifest_sha,before,business,catalog)
    if manifest['contract']=='OFF-DEV-03-snapshot-dev2':
        audit_path=checked_file(case,'private/source-audit.json')
        if sha(audit_path)!='7dd935f4aa2f1fa0963ee7b22da6565d17e70d835cd4918fb54e6605529ea5c6':
            raise ValueError('Frozen channel cleaning-count source changed')
        disclosure=({'decision':'review_required','checks':[], 'scope':'Unreadable workbook; table title counts not observed.'}
                    if business['artifactReadability']=='unreadable' else
                    cleaning_disclosure(artifact,business,json.loads(audit_path.read_text(encoding='utf-8'))['cleaning']))
        requirement=next(r for r in result['requirements'] if r['id']=='P03-CLEAN')
        requirement.update(decision=disclosure['decision'],evidenceScope=disclosure['scope'],checks=disclosure['checks'])
        result['cleaningDisclosureReview']={**disclosure,'sourceAuditSha256':sha(audit_path)}
        result['unresolvedRequirementIds']=[r['id'] for r in result['requirements'] if r['decision'] in ['unmeasured','review_required']]
        if disclosure['decision']=='fail':result['overallAcceptance']='fail'
        result['revision']='office-acceptance-checklist-20261111-cleaning-disclosure'
    result.update(catalogSha256=sha(catalog_path),oracleSha256=oracle_sha,businessReview=business,frozenMaterialIntegrity='pass; not a product input snapshot')
    if sha(artifact)!=before:raise RuntimeError('Acceptance checklist changed original artifact')
    return result


def main():
    p=argparse.ArgumentParser();p.add_argument('--case',type=Path,required=True);p.add_argument('--artifact',type=Path,required=True);p.add_argument('--output',type=Path,required=True)
    args=p.parse_args();target=ensure_target(args.output);result=build(args.case,args.artifact)
    target.parent.mkdir(parents=True,exist_ok=True)
    with target.open('x',encoding='utf-8') as f:json.dump(result,f,ensure_ascii=False,indent=2)
    print(json.dumps({'output':str(target),'overallAcceptance':result['overallAcceptance'],'unresolvedRequirements':len(result['unresolvedRequirementIds'])}))

if __name__=='__main__':main()
