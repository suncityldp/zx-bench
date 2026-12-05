from pathlib import Path
import sys,json
from jsonschema import Draft202012Validator,ValidationError,validators
from referencing import Registry

def assess(schema,checks):
    if not isinstance(schema,dict) or schema.get('$schema')!='https://json-schema.org/draft/2020-12/schema':
        return {'state':'schema_unresolved'}
    queue=[(schema,0)]
    memoizable=True
    while queue:
        value,depth=queue.pop()
        if depth>64:return {'state':'schema_unresolved'}
        if isinstance(value,dict):
            memoizable=memoizable and not bool(set(value)&{'$anchor','$dynamicAnchor','$dynamicRef','$id',
                                                       'unevaluatedItems','unevaluatedProperties'})
            for k,v in value.items():
                if k in ('$ref','$dynamicRef') and (not isinstance(v,str) or not v.startswith('#')):
                    return {'state':'schema_unresolved'}
                if k=='$ref' and not v.startswith('#/'):memoizable=False
                queue.append((v,depth+1))
        elif isinstance(value,list):
            queue.extend((v,depth+1) for v in value)
    try:
        Draft202012Validator.check_schema(schema)
        memo={}
        active=set()
        ref_=Draft202012Validator.VALIDATORS['$ref']
        def refs(validator,name,instance,fragment):
            key=(name,id(instance))
            if key in active:
                raise RecursionError('Recursive reference on identical instance')
            if key not in memo:
                active.add(key)
                try:memo[key]=next(ref_(validator,name,instance,fragment),None) is None
                finally:active.remove(key)
            if not memo[key]:yield ValidationError('A local referenced rule does not validate')
        def any_(validator,options,instance,fragment):
            if not any(next(validator.descend(instance,x,schema_path=i),None) is None
                       for i,x in enumerate(options)):
                yield ValidationError('No valid alternative')
        actual=validators.extend(Draft202012Validator,{'$ref':refs,'anyOf':any_}) if memoizable else Draft202012Validator
        check=actual(schema,registry=Registry())
        wrong=[]
        for i,(value,wanted) in enumerate(checks):
            memo.clear()
            received=check.is_valid(value)
            if received!=wanted:
                wrong.append([i,received,wanted])
        return {'state':'schema_executed','wrong':wrong}
    except Exception as error:
        return {'state':'schema_unresolved','detail':type(error).__name__}

print(json.dumps([assess(item['schema'],item['checks']) for item in json.load(sys.stdin)],ensure_ascii=False))

