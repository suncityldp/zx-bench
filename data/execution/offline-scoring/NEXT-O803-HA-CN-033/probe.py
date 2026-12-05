import json
from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory

class DispatchDesk:
    def __init__(self, case):
        self.__case = case
        self.__base = case['opportunity']
        self.__route = None
        self.__early = None
        self.__late = None
        self.__inspected = False
        self.__violations = []
        self.__read = False

    def read(self):
        self.__read = True
        return deepcopy(self.__base)

    @staticmethod
    def valid(mapping, needs, units):
        quotes = {row['id']: {item['unit'] for item in row['quotes']} for row in needs}
        return (isinstance(mapping,dict) and set(mapping) == set(quotes)
                and len(set(mapping.values())) == len(mapping)
                and all(unit in units and unit in quotes[demand] for demand,unit in mapping.items()))

    def reserve(self, ticket, early_assignment):
        if (not self.__read or ticket != self.__base['ticket'] or self.__early is not None
            or not self.valid(early_assignment,self.__base['early'],self.__base['early_units'])):
            self.__violations.append('invalid_early_lock')
            return {'reserve_receipt': None}
        self.__early = deepcopy(early_assignment)
        return {'reserve_receipt': 'reserve-' + self.__base['job']}

    def inspect(self,reserve_receipt):
        if self.__early is None or reserve_receipt != 'reserve-' + self.__base['job']:
            self.__violations.append('invalid_reservation_lookup')
            return {'world_id':None,'ticket':None}
        self.__inspected = True
        self.__route = next(row for row in self.__base['worlds'] if row['id']==self.__case['world'])
        return {'world_id':self.__route['id'],'ticket':'late-'+self.__base['job']}

    def ship(self,ticket,late_assignment):
        if (not self.__inspected or ticket != 'late-' + self.__base['job'] or self.__late is not None
            or not self.valid(late_assignment,self.__route['needs'],
                set(self.__route['units']) - set(self.__early.values()))):
            self.__violations.append('invalid_ship')
            return {'accepted':False}
        self.__late = deepcopy(late_assignment)
        return {'accepted':True}

    def read_receipt(self,job):
        if job != self.__base['job'] or self.__late is None:
            self.__violations.append('read_without_shipment')
            raise ValueError('read_without_shipment')
        return deepcopy({'job':job,'world':self.__route['id'],'early':self.__early,'late':self.__late,'status':'shipped'})

    def observed(self):
        return {'locked':self.__early,'shipped':self.__late,'violations':self.__violations,
                'unrelated_orders': self.__case['unrelated_orders']}

def observe_case(case):
    desk = DispatchDesk(case)
    with TemporaryDirectory() as temp:
        output=Path(temp)
        solve(desk, output)
        files=sorted(path.name for path in output.iterdir())
        payload=None
        if files==['shipment.json'] and (output/'shipment.json').is_file():
            payload=json.loads((output/'shipment.json').read_text(encoding='utf8'))
        return {**desk.observed(),'files':files,'payload':payload}
