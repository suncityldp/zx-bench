"""Offline XSD1.0 finite semantic witnesses; installed lxml, no external resolution."""
import json,sys
try:
    from lxml import etree
except ImportError as error:
    print(json.dumps({"runtimeUnavailable":True,"error":str(error)}));raise SystemExit(0)
NS='http://www.w3.org/2001/XMLSchema'

def parser():
    return etree.XMLParser(resolve_entities=False,load_dtd=False,no_network=True,huge_tree=False)

def grade_schema(text, instances, require_declaration=True):
    result={'complete':False,'syntaxValid':False,'observations':[],
            'scope':'Exact finite independent instance witnesses; not universal schema equivalence or XSD conformance certification'}
    if require_declaration and not text.lstrip('\ufeff').startswith('<?xml'):
        result['failure']='XML declaration required by public output contract';return result
    try:
        tree=etree.fromstring(text.encode('utf-8'),parser())
        if tree.tag!='{'+NS+'}schema':
            result['failure']='Root is not XML Schema schema';return result
        if tree.getroottree().docinfo.doctype:
            result['failure']='External/DTD document is outside single self-contained public schema';return result
        if any(tree.findall('{'+NS+'}'+name) for name in ['include','import','redefine']):
            result['failure']='External schema composition forbidden by public contract';return result
        if any(x.get('name')!='bookReceipt' for x in tree.findall('{'+NS+'}element')):
            result['failure']='An additional document root element is outside the public contract';return result
        schema=etree.XMLSchema(tree);result['syntaxValid']=True
        for case in instances:
            document=etree.fromstring(case['xml'].encode('utf-8'),parser())
            actual=bool(schema.validate(document))
            result['observations'].append({'id':case['id'],'publicClause':case['publicClause'],'expectedAccept':case['expectedAccept'],'actualAccept':actual,'matches':actual==case['expectedAccept'],'error':str(schema.error_log.last_error) if not actual else None})
        result['complete']=all(x['matches'] for x in result['observations'])
    except (etree.XMLSyntaxError,etree.XMLSchemaParseError) as error:
        result['failure']=type(error).__name__+': '+str(error)[:1200]
    return result

if __name__=='__main__':
    sys.stdin.reconfigure(encoding='utf-8')
    request=json.load(sys.stdin)
    text=request['text'];cases=request['instances']
    strict=grade_schema(text,cases)
    lines=text.strip().splitlines()
    payload='\n'.join(lines[1:-1]) if len(lines)>=3 and lines[0].startswith('```') and lines[-1]=='```' else text
    semantic=grade_schema(payload,cases,require_declaration=False)
    print(json.dumps({'strict':strict,'semanticContent':semantic,'runtime':{'lxml':etree.LXML_VERSION,'libxml2':etree.LIBXML_VERSION},'contentDiagnosticOnly':payload!=text or not text.lstrip('\ufeff').startswith('<?xml'),'answerBytesChanged':False},ensure_ascii=False))
