import json
from pathlib import Path
from tempfile import TemporaryDirectory
from copy import deepcopy
class Desk:
    def __init__(self,case):
        self.case=case
        self.opened=False
        self.ticket=None
        self.saved=None
        self.receipt=None
        self.exported=False
    def open_case(self):
        if self.opened:
            return {'job':None}
        self.opened=True
        return {'job':self.case['job']}
    def read_case(self,job):
        if not self.opened or job!=self.case['job']:
            raise ValueError('CASE_RECEIPT_REQUIRED')
        self.ticket='ticket-'+job
        return deepcopy({'ticket':self.ticket,'facts':self.case['facts']})
    def submit(self,ticket,payload):
        if self.ticket is None or self.receipt is not None or ticket!=self.ticket:
            raise ValueError('ACTUAL_DATA_TICKET_REQUIRED')
        self.saved=deepcopy(payload)
        self.receipt='registered-'+self.case['job']
        return {'receipt':self.receipt}
    def export(self,receipt):
        if self.receipt is None or self.receipt!=receipt:
            raise ValueError('ACTUAL_REGISTERED_RECEIPT_REQUIRED')
        self.exported=True
        return deepcopy({'job':self.case['job'],'report':self.saved,'receipt':self.receipt})
def observe_case(case):
    desk=Desk(case)
    with TemporaryDirectory() as t:
        p=Path(t)
        solve(desk,p)
        names=sorted(x.name for x in p.iterdir())
        output=json.loads((p/'registered-bulletin.json').read_text(encoding='utf8')) if names==['registered-bulletin.json'] else None
        return {'saved':desk.saved,'exported':desk.exported,'file':output,'paths':names}
