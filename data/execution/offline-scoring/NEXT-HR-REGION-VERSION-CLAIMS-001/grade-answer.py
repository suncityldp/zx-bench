from pathlib import Path
from fractions import Fraction
from datetime import datetime,timezone
import argparse,json,hashlib,re

R=Path(__file__).resolve().parent
MISSING=object()
def read(p):return json.loads(Path(p).read_text(encoding='utf-8-sig'))
def ref(p):
 p=Path(p);return {'path':p.as_posix(),'sha256':hashlib.sha256(p.read_bytes()).hexdigest()}
def grade(answer,output):
 answer=Path(answer);output=Path(output)
 if output.exists():raise FileExistsError('NO_NORMAL_REPLAY')
 reference=read(R/'host/reference.v3.json');catalog=read(R/'host/reference-binding.json')
 if ref(R/'host/reference.v3.json')['sha256']!=catalog['reference']['sha256']:raise ValueError('FROZEN_REFERENCE_CHANGED')
 if ref(R/'public/complete-input.txt')['sha256']!=catalog['publicInput']['sha256']:raise ValueError('FROZEN_PUBLIC_INPUT_CHANGED')
 text=answer.read_text(encoding='utf-8-sig');parse_error=None
 try:
  data=json.loads(text)
  if not isinstance(data,dict):data={};parse_error='TOP_LEVEL_NOT_OBJECT'
 except json.JSONDecodeError as error:data={};parse_error=str(error)
 facts=[];format_issues=[]
 def add(fid,verdict,weight,category,detail=None):facts.append({'factId':fid,'verdict':verdict,'weightExact':str(Fraction(weight)),'errorCategory':category,'detail':detail})
 def keyed(field,key):
  value=data.get(field)
  if not isinstance(value,list):return {}
  result={}
  for item in value:
   if not isinstance(item,dict) or not isinstance(item.get(key),str):
    format_issues.append(field+':unrecognized_array_row')
    continue
   identity=item[key]
   if identity in result:result[identity]=None
   else:result[identity]=item
  expected_ids=[r[key] for r in reference[field]]
  actual_ids=[r[key] for r in value if isinstance(r,dict) and isinstance(r.get(key),str)]
  if actual_ids!=sorted(actual_ids) or set(actual_ids)!=set(expected_ids):format_issues.append(field+':ordering_or_identifier_coverage')
  return result
 actual=keyed('decisions','caseId')
 categories={'cohortYear':'cohort_identity','accountableArea':'accountable_population_or_geography','adjustedMember':'cohort_adjustment_condition',
             'federalGraduate':'publication_measure_eligibility','stateGraduate':'state_vs_federal_measure'}
 for expected in reference['decisions']:
  item=actual.get(expected['caseId']);checks={}
  for field,category in categories.items():
   value=item.get(field,MISSING) if isinstance(item,dict) else MISSING
   valid=(type(value) is int if field=='cohortYear' else value is None or isinstance(value,str) if field=='accountableArea' else value is None or type(value) is bool)
   checks[field]={'verdict':(value==expected[field]) if valid else None,'errorCategory':category}
  verdict=False if any(c['verdict'] is False for c in checks.values()) else True if all(c['verdict'] is True for c in checks.values()) else None
  add('case:'+expected['caseId'],verdict,Fraction(60,len(reference['decisions'])),'business_object_or_condition',checks)
 actual=keyed('releaseClaims','claimId')
 for expected in reference['releaseClaims']:
  item=actual.get(expected['claimId']);value=item.get('verdict') if isinstance(item,dict) else None
  verdict=value==expected['verdict'] if value in ['entailed','refuted','undetermined'] else None
  add('claim:'+expected['claimId'],verdict,Fraction(25,len(reference['releaseClaims'])),
      'aggregation_inference_only' if expected['claimId']=='R16' else 'joint_evidence_or_publication_condition')
 for field,weight in [('completeAreas',4),('excludedAreas',2),('excludedSources',4)]:
  value=data.get(field);valid=isinstance(value,list) and all(isinstance(x,str) for x in value) and len(value)==len(set(value))
  if valid and value!=sorted(value):format_issues.append(field+':ordering')
  add(field,sorted(value)==reference[field] if valid else None,weight,'publication_panel_or_source_scope')
 def numeric_list(field):
  value=data.get(field)
  if not isinstance(value,list):return None
  expected=reference[field];key=lambda row:(row.get('area',''),row.get('year'))
  if not all(isinstance(row,dict) and type(row.get('year')) is int and (field!='rates' or isinstance(row.get('area'),str)) for row in value):return None
  if [key(row) for row in value]!=sorted(key(row) for row in value):format_issues.append(field+':ordering')
  if len(value)!=len(expected):return False
  rows={key(row):row for row in value}
  if len(rows)!=len(value):return None
  known=[]
  for exp in expected:
   row=rows.get(key(exp))
   if row is None:known.append(False);continue
   for name,want in exp.items():
    got=row.get(name,MISSING)
    if name=='rate':
     if not isinstance(got,str) or not re.fullmatch(r'-?\d+/[1-9]\d*',got):known.append(None);continue
     fraction=Fraction(got)
     if got!=str(fraction.numerator)+'/'+str(fraction.denominator):format_issues.append(field+':unreduced_fraction')
     known.append(fraction==Fraction(want))
    elif type(want) is int:known.append(got==want if type(got) is int else None)
    else:known.append(got==want if isinstance(got,str) else None)
  return False if False in known else True if all(x is True for x in known) else None
 for field,weight in [('rates',2),('pooled',1),('standardized',1)]:add(field,numeric_list(field),weight,'arithmetic_or_aggregation_only')
 for field,weight in [('directionPooled',Fraction(2,5)),('directionStandardized',Fraction(2,5)),('allCompleteAreasIncrease',Fraction(1,5))]:
  value=data.get(field,MISSING);valid=type(value) is bool if field=='allCompleteAreasIncrease' else value in ['increase','decrease','equal']
  add(field,value==reference[field] if valid else None,weight,'arithmetic_or_aggregation_only')
 earned=sum((Fraction(f['weightExact']) for f in facts if f['verdict'] is True),Fraction())
 unknown=sum((Fraction(f['weightExact']) for f in facts if f['verdict'] is None),Fraction())
 false=[f['factId'] for f in facts if f['verdict'] is False];unknown_ids=[f['factId'] for f in facts if f['verdict'] is None]
 core=[f for f in facts if f['errorCategory'] not in ['arithmetic_or_aggregation_only','aggregation_inference_only']]
 core_false=[f['factId'] for f in core if f['verdict'] is False]
 core_known=all(f['verdict'] is not None for f in core)
 result={'at':datetime.now(timezone.utc).isoformat(),'state':'normal_scored' if not unknown_ids else 'partial_measurement_unknown',
  'sourceId':'NEXT-HR-REGION-VERSION-CLAIMS-001','sourceVersion':'4.0.0-graduation-cohort-release-whole',
  'score':float(earned) if not unknown_ids else None,'scoreExact':str(earned) if not unknown_ids else None,
  'knownScoreLower':float(earned),'possibleScoreUpper':float(earned+unknown),'full':False if false or format_issues else True if not unknown_ids else None,
  'businessObserved':not unknown_ids,'businessCorePass':False if core_false else True if core_known else None,
  'businessFull':False if false else True if not unknown_ids else None,'formatOnlyNonFull':not false and not unknown_ids and bool(format_issues),
  'facts':facts,'falseFacts':false,'unknownFacts':unknown_ids,'substantiveErrorFacts':core_false,
  'arithmeticOnlyFacts':[f['factId'] for f in facts if f['verdict'] is False and f['errorCategory'] in ['arithmetic_or_aggregation_only','aggregation_inference_only']],
  'observedBusinessRelations':{f['factId']:f['verdict'] for f in core},'parseError':parse_error,'formatIssues':format_issues,
  'answer':ref(answer),'reference':catalog,'grader':ref(Path(__file__)),'APIJudge':0,'actualCandidateProgramExecutions':0,
  'scoringUnit':'One tuple per case, one public assertion per claim; linked field errors not charged repeatedly within a case. Shared causes across distinct public obligations are not inferred.',
  'privateModelCauseInferred':False,'oldScoresChanged':False}
 output.parent.mkdir(parents=True,exist_ok=True)
 with output.open('x',encoding='utf-8') as f:json.dump(result,f,ensure_ascii=False,indent=2);f.write('\n')
 return result
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('--answer',required=True);p.add_argument('--output',required=True);a=p.parse_args()
 r=grade(a.answer,a.output);print(json.dumps({k:r[k] for k in ['state','score','full','businessCorePass','substantiveErrorFacts','arithmeticOnlyFacts','unknownFacts']}))
