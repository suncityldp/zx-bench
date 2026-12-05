import json
from pathlib import Path
from tempfile import TemporaryDirectory
from copy import deepcopy
class BatchDesk:
    def __init__(self,c):
        self.c=c
        self.ticket=None
        self.reads=[]
        self.receipts=[]
        self.final=None
        self.catalogued=False
    def catalog(self):
        self.catalogued=True
        return deepcopy({'job':self.c['job'],'roots':self.c['roots'],'batches':self.c['batches']})
    def open_job(self,job):
        if not self.catalogued or job!=self.c['job']:
            raise ValueError('WRONG_JOB')
        self.ticket='ticket-'+job
        return {'ticket':self.ticket}
    def read_batch(self,ticket,batch):
        if self.ticket is None or ticket!=self.ticket or batch in self.reads or self.final is not None:
            raise ValueError('SINGLE_READ_CONTRACT')
        tokens=deepcopy(self.c['tokens'][batch])
        self.reads.append(batch)
        receipt='read-'+self.c['job']+'-'+batch
        self.receipts.append(receipt)
        return {'tokens':tokens,'receipt':receipt}
    def commit(self,ticket,receipts,histograms):
        if self.ticket is None or ticket!=self.ticket or self.receipts!=receipts or self.final is not None:
            raise ValueError('ACTUAL_READING_RECEIPTS_REQUIRED')
        self.final={'job':self.c['job'],'histograms':deepcopy(histograms),'receipt':'stored-'+self.c['job']}
        return deepcopy(self.final)
def observe_case(c):
    desk=BatchDesk(c)
    with TemporaryDirectory() as t:
        out=Path(t)
        solve(desk,out)
        names=sorted(x.name for x in out.iterdir())
        data=json.loads((out/'batch-histograms.json').read_text(encoding='utf8')) if names==['batch-histograms.json'] else None
        return dict(actualReads=sorted(desk.reads),ledger=desk.final,file=data,paths=names)
