import json,sys
from jsonschema import Draft202012Validator, ValidationError, validators
from referencing import Registry

def first_valid_alternative(validator,choices,sample,schema):
    for index,choice in enumerate(choices):
        if next(validator.descend(sample,choice,schema_path=index),None) is None:
            return
    yield ValidationError('No alternative validated')

BooleanDraft=validators.extend(Draft202012Validator,{'anyOf':first_valid_alternative})

def assess(schema,checks):
    if not isinstance(schema,dict) or schema.get('$schema')!='https://json-schema.org/draft/2020-12/schema':
        return {'state':'schema_unresolved'}
    queue=[(schema,0)]
    uses_annotations=False
    while queue:
        value,depth=queue.pop()
        if depth>64:return {'state':'schema_unresolved'}
        if isinstance(value,dict):
            uses_annotations=uses_annotations or 'unevaluatedProperties' in value or 'unevaluatedItems' in value
            for k,val in value.items():
                if k in ('$ref','$dynamicRef') and (not isinstance(val,str) or not val.startswith('#')):
                    return {'state':'schema_unresolved'}
                queue.append((val,depth+1))
        elif isinstance(value,list):
            queue.extend((val,depth+1) for val in value)
    try:
        Draft202012Validator.check_schema(schema)
        validator=Draft202012Validator if uses_annotations else BooleanDraft
        validate=validator(schema,registry=Registry())
        rows=[(i,validate.is_valid(data),expect) for i,(data,expect) in enumerate(checks)]
        return {'state':'schema_executed','wrong':[[i,a,b] for i,a,b in rows if a!=b]}
    except Exception as e:
        return {'state':'schema_unresolved','detail':type(e).__name__}

print(json.dumps([assess(row['schema'],row['checks']) for row in json.load(sys.stdin)],ensure_ascii=False))

