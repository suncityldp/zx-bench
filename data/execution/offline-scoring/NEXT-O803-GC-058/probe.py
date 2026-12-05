
from copy import deepcopy
import json
from pathlib import Path
from tempfile import TemporaryDirectory

class Desk:
    def __init__(self, case):
        self.case=case
        self.key=None
        self.review=None
        self.receipt=None
        self.record=None
        self.trace=[]
    def open_queue(self):
        self.key=self.case['bundle']
        self.trace.append('queue')
        return {'bundle':self.key,'cutoff':self.case['cutoff']}
    def read_primary(self,bundle):
        if bundle!=self.key or bundle is None:
            raise ValueError('ACTUAL_BUNDLE_REQUIRED')
        self.trace.append('primary')
        self.review='review-'+bundle
        return {'review':self.review,'primary':deepcopy(self.case['primary'])}
    def read_companion(self,review):
        if self.review is None or review!=self.review:
            raise ValueError('ACTUAL_REVIEW_REQUIRED')
        self.trace.append('companion')
        return {'review':self.review,'support':deepcopy(self.case['support'])}
    def register(self,review,record):
        if self.trace!=['queue','primary','companion'] or review!=self.review:
            raise ValueError('ACTUAL_CHAIN_REQUIRED')
        self.trace.append('register')
        self.record=deepcopy(record)
        self.receipt='issued-'+self.key
        return {'signature':self.receipt}
    def render(self,signature):
        if self.trace!=['queue','primary','companion','register'] or signature!=self.receipt:
            raise ValueError('ACTUAL_ISSUED_SIGNATURE_REQUIRED')
        self.trace.append('render')
        return {'bundle':self.key,'signed':self.receipt,'actual':deepcopy(self.record)}

def observe_case(case):
    desk=Desk(case)
    with TemporaryDirectory() as work:
        working=Path(work)
        solve(desk,working)
        names=sorted(x.name for x in working.iterdir())
        obj=json.loads((working/'publication.json').read_text(encoding='utf8')) if names==['publication.json'] else None
        return {'record':desk.record,'artifact':obj,'trace':desk.trace,'files':names}
