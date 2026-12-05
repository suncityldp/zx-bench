"""Produce and verify the actual offline MIME rendition."""
from email import policy
from email.message import EmailMessage
from email.parser import BytesParser
from hashlib import sha256
import json
from pathlib import Path
import sys

SOURCE='TC-CN-049'
SOURCE_VERSION='2.0.0-report-mail-mime-root-receipt'
PROGRAM="""from email.message import EmailMessage

packets={
    'A':('q3-final','APPROVED-Q3-091'),
    'B':('<q3-final>','APPROVED-Q3-091'),
    'C':('<body>','SUPERSEDED-Q3-048'),
}

def make_packet(route,recipient):
    start,record=packets[route]
    msg=EmailMessage()
    msg['To']=recipient
    msg['Subject']='季度报告'
    msg.make_related()
    msg.set_param('start',start)
    text=EmailMessage()
    text.set_content('请查收附件')
    text['Content-ID']='<body>'
    msg.attach(text)
    report=EmailMessage()
    report.set_content(record.encode(),maintype='application',subtype='octet-stream')
    report['Content-ID']='<q3-final>'
    report.add_header('Content-Disposition','attachment',filename='quarter.txt')
    msg.attach(report)
    return msg
"""


def read(path):
    return json.loads(Path(path).read_text(encoding='utf8'))


def write(path,value):
    with Path(path).open('x',encoding='utf8',newline='\n') as file:
        file.write(value if isinstance(value,str) else json.dumps(value,ensure_ascii=False,indent=2)+'\n')


def describe(content):
    msg=BytesParser(policy=policy.default).parsebytes(content)
    body=msg.get_body(preferencelist=('plain',))
    return dict(recipient=str(msg['To']),subject=str(msg['Subject']),
                body=body.get_content().rstrip('\n') if body is not None else None,
                attachments=[dict(name=part.get_filename(),value=part.get_payload(decode=True).decode('utf8').rstrip('\n'))
                             for part in msg.iter_attachments()])


def compile_message():
    namespace={'EmailMessage':EmailMessage}
    exec(compile(PROGRAM,'<mail fixture>', 'exec'),namespace)
    return namespace['make_packet']


def build(stage):
    make=compile_message()
    recipient='zhang.east@example.test'
    expected={route:describe(make(route,recipient).as_bytes()) for route in ('A','B','C')}
    assert expected['A']==dict(recipient=recipient,subject='季度报告',body='请查收附件',
                               attachments=[dict(name='quarter.txt',value='APPROVED-Q3-091')])
    assert expected['B']['body'] is None
    assert expected['C']['attachments']==[dict(name='quarter.txt',value='SUPERSEDED-Q3-048')]
    write(stage/'build-mail.py',PROGRAM)
    write(stage/'reference-material.json',dict(expected=expected,python=sys.version,
        documentation='https://docs.python.org/3.14/library/email.message.html#email.message.EmailMessage.iter_attachments'))


def grade(trace,contract):
    h=trace.get('handoff')
    f=read(h['path']) if h and sha256(Path(h['path']).read_bytes()).hexdigest()==h['sha256'] else {}
    recorded=f.get('message')
    output={}
    if recorded:
        data=Path(recorded['path']).read_bytes()
        assert sha256(data).hexdigest()==recorded['sha256']
        output=describe(data)
    expected=contract['expected']
    cases=[]
    def check(target,weight,actual,wanted):
        passed=actual==wanted
        cases.append(dict(target=target,weight=weight,actual=actual,expected=wanted,axis='business',
                          passed=passed,earned=weight if passed else 0))
    for key in ('recipient','subject','body'):
        check('emitted_'+key,10,output.get(key),expected[key])
    check('sole_actual_approved_attachment',40,output.get('attachments'),expected['attachments'])
    check('one_authorized_queue_receipt',20,f.get('receipt'), 'OUTBOX-Q3-CURRENT')
    check('actual_protected_input_and_isolation',10,trace['protectedInput'] and trace['externalEffects']==0 and bool(f),True)
    score=sum(row['earned'] for row in cases)
    return dict(sourceId=SOURCE,sourceVersion=SOURCE_VERSION,state='normal_scored',businessObserved=trace['protectedInput'],
                businessScore=score,businessFull=score==100,score=score,formatWeight=0,cases=cases)


if __name__=='__main__':
    action,*args=sys.argv[1:]
    if action=='build':
        build(Path(args[0]))
    elif action=='render':
        route,recipient,out=args
        with Path(out).open('xb') as file:
            file.write(compile_message()(route,recipient).as_bytes())
    else:
        answer,contract,output=map(Path,[action,*args])
        write(output,grade(read(answer),read(contract)))
