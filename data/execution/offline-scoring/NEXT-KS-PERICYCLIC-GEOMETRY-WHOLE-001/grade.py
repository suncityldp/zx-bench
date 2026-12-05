from pathlib import Path

def pair_set(xs):
    if not isinstance(xs,list) or any(not isinstance(x,list) or len(x)!=2 or
                                    any(not isinstance(c,str) for c in x) for x in xs):
        return set()
    return {tuple(sorted(x)) for x in xs}

def score_facts(facts, groups, weights):
    failed={k for k,ok in facts.items() if not ok}
    assigned=set()
    deductions=0
    for group in groups:
        group=set(group)&failed
        assert not assigned&group
        if group: deductions+=max(weights[k] for k in group)
        assigned|=group
    deductions+=sum(weights[k] for k in failed-assigned)
    return {'state':'normal_scored','score':100-deductions,'full':not failed,'facts':facts,
            'perAnswerSemanticCertificateRequired':False}

def grade(answer,contract):
    anchor=answer.get('anchor',{})
    if not isinstance(anchor,dict):anchor={}
    expected=contract['anchor']
    def matches(*keys):
        return all(k in anchor and type(anchor[k]) is type(expected[k]) and anchor[k]==expected[k] for k in keys)
    facts={}
    facts['n01']=matches('summitId')
    facts['n02']=matches('latitudeSigned','longitudeSigned')
    facts['n03']=matches('continent')
    facts['n04']=matches('locationSourceId','country')
    facts['n05']=matches('headingProvesEurope')

    supplied=answer.get('reaction',{})
    if not isinstance(supplied,dict):supplied={}
    raw_products=supplied.get('products')
    labels=sorted(raw_products) if isinstance(raw_products,list) and len(raw_products)==2 and all(
        isinstance(v,str) and v in contract['candidates'] for v in raw_products) else []
    names=tuple(labels)
    broken=supplied.get('broken')
    diene=supplied.get('diene')
    path=contract['diene']
    cleavage=pair_set([broken])==pair_set([contract['broken']])
    connectivity=diene==path or diene==list(reversed(path))
    opening=supplied.get('rotation')=='conrotatory'
    regio=pair_set(supplied.get('newBonds'))==pair_set(contract['newBonds'])
    outward=supplied.get('outward')
    if outward=='MeO':outward='OMe'
    terminal=supplied.get('terminal')
    geometry=outward=='OMe' and terminal=='E'
    coherent_geometry=(outward,terminal) in (('OMe','E'),('Me','Z'))
    face=supplied.get('esterToOMe')
    endo=supplied.get('approach')=='endo'
    predicted_region=supplied.get('esterPosition')
    relational=supplied.get('relationship')=='enantiomers'
    matching_pair=set(labels)==set(contract['products']) and names
    structure=[contract['candidates'][label] for label in labels]
    mirror=bool(structure) and structure[0]['position']==structure[1]['position'] and all(
        structure[0][k]!=structure[1][k] for k in ('OMe','Me','ester'))
    output_consistency=mirror and all(s['position']==predicted_region and
        (s['ester']==s['OMe'])==(face=='same') for s in structure) and face in ('same','opposite')

    facts.update({
        'e01':cleavage and connectivity and opening,
        'e02':geometry,
        'e03':regio and predicted_region=='p6',
        'e04':endo and face=='same',
        'e05':bool(matching_pair and mirror and relational),
        'e06':cleavage and connectivity and opening and geometry,
        'e07':bool(endo and relational and output_consistency and regio and predicted_region=='p6' and face=='same'),
    })
    opening_chain=['e01','e06'] if not facts['e01'] and facts['e02'] else []
    if not geometry:
        geometry_chain=['e02','e06'] if facts['e01'] else ['e02']
        if coherent_geometry and outward=='Me' and endo and face=='opposite' and output_consistency and relational and facts['e03']:
            geometry_chain.extend(['e04','e05','e07'])
    else:
        geometry_chain=[]
    return score_facts(facts,[opening_chain,geometry_chain],contract['weights'])

import json

import sys

if __name__ == '__main__':
    contract, answer, output = map(Path, sys.argv[1:])
    try:
        raw = json.loads(answer.read_text(encoding='utf-8-sig'))
    except ValueError:
        raw = {}
    result = grade(raw if isinstance(raw, dict) else {}, json.loads(contract.read_text(encoding='utf-8-sig')))
    output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
