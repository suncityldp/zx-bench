import json
import re
import sys
from pathlib import Path
from lxml import etree

answer_path, schema_path, output_path = map(Path, sys.argv[1:])
original = answer_path.read_text('utf-8-sig').strip()
fence = re.fullmatch(r'```(?:xml|xsd)?\s*\n([\s\S]*?)\n```', original, re.I)
text = fence[1] if fence else original
XS = 'http://www.w3.org/2001/XMLSchema'
parse_error = None


class ClosedResolver(etree.Resolver):
    def resolve(self, url, pubid, context):
        raise OSError('SELF_CONTAINED_SCHEMA_REQUIRED')


parser = etree.XMLParser(resolve_entities=False, load_dtd=False, no_network=True)
parser.resolvers.add(ClosedResolver())
root = None
try:
    root = etree.fromstring(text.encode('utf-8'), parser)
    if root.getroottree().docinfo.doctype:
        raise ValueError('DTD_NOT_ALLOWED')
    if root.tag != '{'+XS+'}schema':
        raise ValueError('XSD_ROOT_REQUIRED')
    if root.xpath('.//xs:include | .//xs:import | .//xs:redefine | .//xs:assert', namespaces={'xs':XS}):
        raise ValueError('SELF_CONTAINED_XSD10_REQUIRED')
except (etree.XMLSyntaxError, ValueError, OSError) as error:
    parse_error = str(error)
carrier = [dict(id='raw_xml', passed=parse_error is None and fence is None),
           dict(id='xml_declaration', passed=text.startswith('<?xml ')),
           dict(id='xsd_namespace', passed=root is not None and root.tag == '{'+XS+'}schema')]
if parse_error is None:
    schema_path.write_text(text, encoding='utf-8')
output_path.write_text(json.dumps(dict(parseSucceeded=parse_error is None, parseError=parse_error, carrier=carrier),ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
