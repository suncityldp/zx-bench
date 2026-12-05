import json,sys
from jsonschema import Draft202012Validator
from referencing import Registry

def assess(schema,checks):
    if not isinstance(schema,dict) or schema.get('$schema')!='https://json-schema.org/draft/2020-12/schema':
        return {'state':'schema_unresolved'}
    queue=[(schema,0)]
    while queue:
        value,depth=queue.pop()
        if depth>64:return {'state':'schema_unresolved'}
        if isinstance(value,dict):
            for k,val in value.items():
                if k in ('$ref','$dynamicRef') and (not isinstance(val,str) or not val.startswith('#')):
                    return {'state':'schema_unresolved'}
                queue.append((val,depth+1))
        elif isinstance(value,list):
            queue.extend((val,depth+1) for val in value)
    try:
        Draft202012Validator.check_schema(schema)
        validate=Draft202012Validator(schema,registry=Registry())
        rows=[(i,validate.is_valid(data),expect) for i,(data,expect) in enumerate(checks)]
        return {'state':'schema_executed','wrong':[[i,a,b] for i,a,b in rows if a!=b]}
    except Exception as e:
        return {'state':'schema_unresolved','detail':type(e).__name__}

print(json.dumps([assess(row['schema'],row['checks']) for row in json.load(sys.stdin)],ensure_ascii=False))

