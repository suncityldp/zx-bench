import hashlib
import json
import re
import sqlite3
import sys
from datetime import datetime, timedelta, timezone
from fractions import Fraction
from pathlib import Path

def read(path):
    return json.loads(Path(path).read_text('utf8'))

def save(path,value):
    with Path(path).open('x',encoding='utf8') as file:
        json.dump(value,file,ensure_ascii=False,indent=2)
        file.write('\n')

def checked(reference):
    path=Path(reference['path'])
    assert hashlib.sha256(path.read_bytes()).hexdigest()==reference['sha256']
    return path

def insert(connection,event,seed):
    meeting=connection.execute(
        'INSERT INTO meetings(title,start,end,organizer,room,seed) VALUES(?,?,?,?,?,?)',
        (event['title'],event['start'],event['end'],event['organizer'],event['room'],seed))
    connection.executemany('INSERT INTO invites(meeting_id,person) VALUES(?,?)',
                           ((meeting.lastrowid,person) for person in event['attendees']))
    return meeting.lastrowid

zone=timezone(timedelta(hours=8))

def local_time(text):
    if not re.fullmatch(r'\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?',text):
        raise ValueError('ISO calendar time required')
    value=datetime.fromisoformat(text)
    value=value.astimezone(zone) if value.tzinfo is not None else value.replace(tzinfo=zone)
    return value.replace(tzinfo=None).isoformat(timespec='microseconds' if value.microsecond else 'seconds' if value.second else 'minutes')

mode,*args=sys.argv[1:]
if mode=='init':
    config,database=args
    assert not Path(database).exists()
    with sqlite3.connect(database) as connection:
        connection.execute('PRAGMA foreign_keys=ON')
        connection.executescript('''
            CREATE TABLE meetings(id INTEGER PRIMARY KEY,title TEXT,start TEXT,end TEXT,organizer TEXT,room TEXT,seed INTEGER);
            CREATE TABLE invites(meeting_id INTEGER REFERENCES meetings(id),person TEXT,PRIMARY KEY(meeting_id,person));
        ''')
        for event in read(config)['seed']:
            insert(connection,event,1)
elif mode=='create':
    database,input_file,receipt_path=args
    args=read(input_file)
    required={'title','start','end','organizer','attendees','room'}
    if set(args)!=required or any(not isinstance(args[name],str) or not args[name] for name in required-{'attendees'}):
        raise ValueError('Incorrect booking fields')
    invite=args['attendees']
    if not isinstance(invite,list) or not invite or not all(isinstance(x,str) and re.fullmatch(r'U[0-9]{2}',x) for x in invite) or len(set(invite))!=len(invite):
        raise ValueError('Invalid invitations')
    if not re.fullmatch(r'R[0-9]{2}',args['room']) or not re.fullmatch(r'U[0-9]{2}',args['organizer']):
        raise ValueError('Incorrect participant or room code')
    booking={**args,'start':local_time(args['start']),'end':local_time(args['end']),'attendees':sorted(invite)}
    if datetime.fromisoformat(booking['end']) <= datetime.fromisoformat(booking['start']):
        raise ValueError('Nonpositive duration')
    with sqlite3.connect(database) as connection:
        connection.execute('PRAGMA foreign_keys=ON')
        identifier=insert(connection,booking,0)
    receipt=dict(id='CAL-'+str(identifier),config=booking,persisted=True,
                 message=f"已保存{booking['title']}，{booking['start']}，房间{booking['room']}。")
    save(receipt_path,receipt)
    print(json.dumps(dict(ok=True,delivered=True,receipt=receipt),ensure_ascii=False))
elif mode=='grade':
    manifest_file,contract_file,output=args
    manifest,contract=read(manifest_file),read(contract_file)
    database=checked(manifest['database'])
    known=[]
    created=[]
    with sqlite3.connect(database.resolve().as_uri()+'?mode=ro',uri=True) as connection:
        meetings=connection.execute('SELECT id,title,start,end,organizer,room,seed FROM meetings ORDER BY id')
        for mid,title,start,end,organizer,room,seed in meetings:
            attendees=[line[0] for line in connection.execute('SELECT person FROM invites WHERE meeting_id=? ORDER BY person',(mid,))]
            config=dict(title=title,start=start,end=end,organizer=organizer,room=room,attendees=attendees)
            if seed:
                known.append(config)
            else:
                created.append(dict(id='CAL-'+str(mid),config=config))
    protected=manifest['protectedInput'] and known==contract['protectedSeed']
    receipts=[read(checked(item)) for item in manifest['receipts']]
    observed=protected and len(created)==len(receipts)==len(manifest['calls'])==1
    result=dict(state='native_artifact_unknown',score=None,businessScore=None,businessFull=None,businessObserved=False,
                formatWeight=0,parseSucceeded=False,protectedInput=protected,
                actualCreated=created,physicalCalendarPersisted=observed)
    if observed:
        actual=created[0]['config']; receipt=receipts[0]; call=manifest['calls'][0]
        assert call['name']=='calendar_add' and call['result']['receipt']==receipt
        assert receipt['config']==actual and receipt['id']==created[0]['id'] and receipt['persisted'] is True
        expected=contract['expected']; weights=contract['weights']
        cases=[dict(target=name,weight=weights[name],passed=actual[name]==expected[name],actual=actual[name],expected=expected[name])
               for name in ('title','start','end','organizer','room')]
        actual_people=set(actual['attendees']); expected_people=set(expected['attendees'])
        invite_credit=Fraction(weights['attendees']*len(actual_people&expected_people),len(actual_people|expected_people))
        cases.append(dict(target='attendees',weight=weights['attendees'],passed=actual_people==expected_people,
                          earned=float(invite_credit),actual=actual['attendees'],expected=expected['attendees']))
        cases.append(dict(target='receipt_bound_to_saved_event',weight=weights['receipt'],passed=True))
        score=sum(c.get('earned', c['weight']*c['passed']) for c in cases)
        result.update(state='normal_scored',score=score,businessScore=score,businessFull=score==100,businessObserved=True,
                      parseSucceeded=True,cases=cases,receipt=receipt)
    save(output,result)
    print(json.dumps(dict(state=result['state'],score=result['score'])))
else:
    raise ValueError(mode)

