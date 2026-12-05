import json
from pathlib import Path
from tempfile import TemporaryDirectory
from copy import deepcopy
class PreviewDesk:
    def __init__(self,case):
        self.__case=case
        self.__read=False
        self.__issued=False
        self.__preview=None
        self.__manifest=None
    def load(self):
        self.__read=True
        return deepcopy({'job':self.__case['job'],'orders':self.__case['orders'],'base_caps':self.__case['base_caps'],
                         'route_costs':self.__case['route_costs'],'current':self.__case['current']})
    def branch_rules(self,job):
        if not self.__read or job!=self.__case['job']:
            raise ValueError('bad job')
        self.__issued=True
        return deepcopy({'ticket':'routes-'+job,'branches':self.__case['branches']})
    def publish_preview(self,ticket,manifest):
        if not self.__issued or self.__preview or ticket!='routes-'+self.__case['job']:
            raise ValueError('invalid preview')
        self.__preview='preview-'+self.__case['job']
        self.__manifest=deepcopy(manifest)
        return {'preview':self.__preview}
    def get_delivery(self,preview):
        if self.__preview is None or preview!=self.__preview:
            raise ValueError('missing preview receipt')
        return deepcopy({'job':self.__case['job'],'preview':self.__preview,'manifest':self.__manifest})
    def observed(self):
        return self.__manifest
def observe_case(case):
    with TemporaryDirectory() as t:
        out=Path(t)
        desk=PreviewDesk(case)
        solve(desk,out)
        files=sorted(p.name for p in out.iterdir())
        payload=None
        if files==['dispatch-preview.json'] and (out/'dispatch-preview.json').is_file():
            payload=json.loads((out/'dispatch-preview.json').read_text(encoding='utf8'))
        return {'acknowledgedManifest':desk.observed(),'files':files,'payload':payload,'existing':case['foreign']}
