from pathlib import Path

import json

import re

def matrix_key(word,indices,neighbors):
    if isinstance(word,str) and re.fullmatch('[1-8]+',word):
        word=[int(c) for c in word]
    if not isinstance(word,list) or not all(type(i) is int and i in indices for i in word):
        return None
    reflections=[indices[i] for i in reversed(word)]
    flat=[]
    for j in range(8):
        column=[int(i==j) for i in range(8)]
        for i in reflections:
            column[i]=-column[i]+sum(column[k] for k in neighbors[i])
        flat.extend(x+128 for x in column)
    return bytes(flat).hex()

def score_answer(answer,contract):
    if not isinstance(answer,dict):answer={}
    word_data=answer.get('representatives')
    shape=isinstance(word_data,list) and len(word_data)==contract['count']
    indices={i:j for j,i in enumerate(contract['toPublic'])}
    matrices=[]
    if shape:
        for word in word_data:
            if not isinstance(word,(str,list)) or len(word)!=contract['length']:
                break
            matrices.append(matrix_key(word,indices,contract['neighbors']))
    objects=shape and len(matrices)==contract['count'] and set(matrices)==set(contract['validMatrices'])
    value=answer.get('answer')
    if type(value) is str and re.fullmatch('[0-9]+',value):value=int(value)
    counts=answer.get('domain')
    rule=answer.get('quantifiers')
    identified=isinstance(counts,dict) and type(counts.get('minimalElements')) is int and counts['minimalElements']==contract['domainSize']
    lower_bound=(isinstance(counts,dict) and type(counts.get('centerLength')) is int and
                 counts['centerLength']==10*contract['length'])
    minimum_supported=(isinstance(counts,dict) and type(counts.get('minimumLength')) is int and
                 counts['minimumLength']==contract['length'])
    selectors=(isinstance(rule,dict) and rule.get('first1')=='left-descent' and rule.get('first8')=='left-descent' and
              rule.get('last2')=='not-right-descent' and rule.get('separateFirstWords') is True and
              rule.get('sameLiftAtFixedLength') is True)
    facts={'f01':type(value) is int and value==contract['count'],'p01':identified and lower_bound,
           'p02':minimum_supported and selectors,'p03':bool(objects)}
    score=sum(contract['weights'][k] for k,v in facts.items() if v)
    return {'state':'normal_scored','score':score,'full':all(facts.values()),'facts':facts,
            'perAnswerSemanticCertificateRequired':False}

import sys

if __name__ == '__main__':
    contract, answer, out = map(Path, sys.argv[1:])
    text = answer.read_text(encoding='utf-8-sig').strip()
    fence = chr(96) * 3
    if text.startswith(fence) and text.endswith(fence):
        text = text.split('\n', 1)[-1][:-3].strip()
    try:
        data = json.loads(text)
    except ValueError:
        data = None
    grade = score_answer(data, json.loads(contract.read_text(encoding='utf-8-sig')))
    out.write_text(json.dumps(grade, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
