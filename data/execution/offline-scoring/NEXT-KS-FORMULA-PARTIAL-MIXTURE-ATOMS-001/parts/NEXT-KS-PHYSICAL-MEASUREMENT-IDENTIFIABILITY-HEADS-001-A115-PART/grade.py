from hashlib import sha256
from itertools import product
from pathlib import Path
import json
import sys

def read(p):
    return json.loads(Path(p).read_text(encoding='utf-8-sig'))

def ints(value, size):
    return isinstance(value,list) and len(value)==size and all(type(n) is int for n in value)

def fiber_neighbors(state, moves):
    for move,sign in product(moves,(1,-1)):
        nxt=tuple(a+sign*b for a,b in zip(state,move))
        if all(x>=0 for x in nxt):
            yield nxt

def graver(answer, contract):
    example=contract['example']
    moves=example['moves']
    start=tuple(example['start']); target=tuple(example['target'])
    basis=answer.get('integerBasis')
    valid_basis=isinstance(basis,list) and len(basis)==2 and all(ints(x,2) for x in basis)
    if valid_basis:
        vectors=[[sum(a*moves[i][j] for i,a in enumerate(v)) for j in range(3)] for v in basis]
        valid_basis=abs(vectors[0][0]*vectors[1][1]-vectors[1][0]*vectors[0][1])==1
    general=answer.get('universal')
    correct_scope=isinstance(general,dict) and (
        general.get('finiteSet')=='graver_elements' and general.get('fiberEndpoints')=='positive_and_negative_parts'
        and general.get('quantifier')=='all_elements' and general.get('requirement')=='same_nonnegative_move_component')
    necessary=answer.get('sameComposition') is True and answer.get('generatesIntegerKernel') is True and answer.get('reachable') is False
    abstract=correct_scope and necessary
    extra=answer.get('extraMove')
    sink=answer.get('canonicalSink')
    correct_process=ints(extra,3) and sorted(extra)==[-1,0,1] and type(sink) is int and 0<=sink<3
    if correct_process:
        links=[{i for i,a in enumerate(v) if a} for v in (moves[0],extra)]
        correct_process=len(links[0]|links[1])==3 and links[0]!=links[1]
    cut=answer.get('reachabilityCut')
    correct_cut=False
    if isinstance(cut,dict):
        i,ceiling=cut.get('coordinate'),cut.get('maximum')
        total=sum(start)
        if type(i) is int and 0<=i<3 and type(ceiling) is int and start[i]<=ceiling<target[i]:
            states=((a,b,total-a-b) for a in range(total+1) for b in range(total-a+1))
            correct_cut=all(all(y[i]<=ceiling for y in fiber_neighbors(x,moves)) for x in states if x[i]<=ceiling)
    certificate=answer.get('proof')
    proof=isinstance(certificate,dict) and (
        certificate.get('sufficiency')=='conformal_sum_with_translated_paths'
        and certificate.get('termination')=='finite_graver_set_and_bounded_fibers'
        and certificate.get('extension')=='route_unit_transfers_to_sink')
    return [abstract,valid_basis and correct_process,correct_cut and proof]

def bonds(rows, *,cross=False):
    if not isinstance(rows,list):
        return None
    valid=[]
    for edge in rows:
        if not isinstance(edge,list) or len(edge)!=2 or any(type(x) is not str or x not in 'abcdABCD' or len(x)!=1 for x in edge):
            return None
        a,b=edge
        if a==b or (cross and a.isupper()==b.isupper()):
            return None
        valid.append(frozenset(edge))
    return set(valid) if len(set(valid))==len(valid) else None

def overlay(item):
    if not isinstance(item,dict):
        return None
    cross=bonds(item.get('crossBonds'),cross=True)
    double=bonds(item.get('doubleBonds'))
    side=item.get('side')
    if cross is None or double is None or not isinstance(side,dict):
        return None
    if any(k not in 'abcdABCD' or len(k)!=1 or type(v) is not int or v not in (-1,1) for k,v in side.items()):
        return None
    return cross,double,side

def edges(*items):return {frozenset(x) for x in items}
def swap_bonds(es):return {frozenset(x.swapcase() for x in e) for e in es}
def known_family(model,cross_gold,double_gold,centers):
    if model is None:
        return False
    cross,double,side=model
    # Residue identity and a simultaneous whole-molecule reflection are arbitrary.
    face_same=bool(side) and len(set(side.values()))==1
    return face_same and (
        (cross==cross_gold and double==double_gold and set(side)==set(centers)) or
        (cross==swap_bonds(cross_gold) and double==swap_bonds(double_gold) and set(side)=={x.swapcase() for x in centers}))
def labels(value):
    if isinstance(value,list) and all(type(x) is str and len(x)==1 and x in 'abcdABCD' for x in value) and len(set(value))==len(value):
        return set(value)
    return None

def transformation(a,e,witness):
    if a is None or e is None or not isinstance(witness,dict):
        return False
    before,db,side_a=a
    after,de,side_e=e
    removed=before-after; formed=after-before
    if len(before)!=2 or len(after)!=2 or len(removed)!=1 or len(formed)!=1 or len(db)!=2 or len(de)!=2 or not (db-de==db and de-db==de):
        return False
    if db not in (edges('ab','CD'),edges('cd','AB'),edges('ab','AB'),edges('cd','CD')) or de!=edges('bc','BC'):
        return False
    lost=set(next(iter(removed)));created=set(next(iter(formed)))
    kept=set(next(iter(before&after)))
    # Connect the reacting end of each old double bond to the same-residue endpoint of the lost bond.
    # The other end of each old double bond is used by the new inter-residue bond.
    checks=[c for pair in db for c in pair if c in created]
    if set(checks)!=created or not all(len(pair&created)==1 for pair in db):
        return False
    original=edges('ab','cd','AB','CD')
    saturated=original-db
    if len(saturated)!=2 or set().union(*saturated)!=set().union(*before) or len(set().union(*before))!=4:
        return False
    if not all(len(pair&lost)==1 and sum(len(pair&previous) for previous in db)==1 for pair in de):
        return False
    report={k:labels(witness.get(k)) for k in ('retained','lost','created')}
    preserved=set(side_a)&set(side_e)&kept==kept and len({side_a[x]*side_e[x] for x in kept})==1
    return report=={'retained':kept,'lost':lost,'created':created} and preserved

def photodimer(answer, contract):
    a=overlay(answer.get('A')); e=overlay(answer.get('E'))
    coverage=answer.get('composition')
    formula=isinstance(coverage,dict) and coverage=={'monomer':'C7H8O2','A':'C14H16O4','E':'C14H16O4'}
    correctly_a=known_family(a,edges('aD','bC'),edges('cd','AB'),'abCD')
    correctly_e=known_family(e,edges('aD','dA'),edges('bc','BC'),'adAD') and answer.get('E').get('lactoneAlkenes')==['Z','Z']
    lineage=transformation(a,e,answer.get('trace'))
    limits=answer.get('scope')
    appropriate=isinstance(limits,dict) and limits.get('representedEnantiomerIsExperimentallyUnique') is False and (
        limits.get('isolatedChiralProductsAreRacemic') is True and limits.get('mechanismDirectlyObserved') is False)
    return [formula,correctly_a,correctly_e,lineage,appropriate]

def grade_file():
    c,a,o=map(Path,sys.argv[1:])
    contract=read(c)
    for artifact in contract['pinned']:
        if sha256(Path(artifact['path']).read_bytes()).hexdigest()!=artifact['sha256']:
            raise ValueError('FROZEN_ARTIFACT_MISMATCH')
    raw=a.read_text(encoding='utf-8-sig').strip()
    if raw.startswith(('\x60\x60\x60json\n','\x60\x60\x60\n')) and raw.endswith('\x60\x60\x60'):
        raw=raw[raw.index('\n')+1:-3]
    try: answer=json.loads(raw)
    except json.JSONDecodeError: answer=None
    parsed=isinstance(answer,dict)
    method={'graver':graver,'photodimer':photodimer}[contract['kind']]
    decisions=method(answer,contract) if parsed else [False]*len(contract['facts'])
    base=sum(f['weight'] for f,v in zip(contract['facts'],decisions) if v)
    support=base>0 and all(decisions[i] for i in contract.get('supportRequires',[]))
    score=(0.85*base+(15 if support else 0)) if contract['kind']=='photodimer' else base
    full=all(decisions) and score==100
    result={'sourceId':contract['sourceId'],'state':'normal_scored','score':score,'full':full,'parseSucceeded':parsed,
            'factVerdicts':{f['id']:v for f,v in zip(contract['facts'],decisions)},
            'perAnswerSemanticCertificateRequired':False}
    o.write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
grade_file()

