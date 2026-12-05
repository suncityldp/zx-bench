import json
import re
import sys
from pathlib import Path

from bs4 import BeautifulSoup


def compact(text):
    compacted = re.sub(r'\s+', '', text).translate(str.maketrans({'～': '–', '~': '–', '—': '–', '－': '–', '-': '–', '：': ':', '％': '%'}))
    compacted = re.sub(r'(\d{4})年(\d{1,2})月', lambda m: m[1]+'.'+m[2].zfill(2), compacted)
    compacted = re.sub(r'(?<=\d)年至?(?=\d{4})', '–', compacted).replace('年', '')
    return re.sub(r'(?<=\d)至(?=\d{4}|至今|今)', '–', compacted).replace('–今', '–至今')


def visible(node):
    if node is None:
        return ''
    return ' '.join(s.strip() for s in node.strings if s.strip() and not any(
        ancestor.name in {'script','style','template'} or ancestor.has_attr('hidden')
        or ancestor.get('aria-hidden')=='true'
        or re.search(r'(display\s*:\s*none|visibility\s*:\s*hidden)',ancestor.get('style',''),re.I)
        for ancestor in s.parents
    ))


def grade(text, contract):
    soup = BeautifulSoup(text, 'html5lib')
    result = dict(sourceId=contract['sourceId'],sourceVersion=contract['sourceVersion'],state='carrier_unknown',
                  formatWeight=5,score=None,businessScore=None,businessFull=None)
    if not text.strip() or not soup.find(['main','header','section','article']):
        return result
    cases = []

    def check(target, weight, value, actual, expected, axis='business'):
        cases.append(dict(target=target,weight=weight,passed=value==1,credit=value,
                          actual=actual,expected=expected,axis=axis))

    def facts(target, node, expected, weight):
        actual = visible(node)
        ratio = sum(compact(item) in compact(actual) for item in expected) / len(expected)
        check(target,weight,ratio,actual,expected)

    facts('profile',soup.find(id='profile'),contract['profile'],4)
    facts('education',soup.find(id='education'),contract['education'],3)
    work = soup.find(id='employment')
    for key, fields in contract['jobs'].items():
        items = work.find_all(attrs={'data-job': key}) if work else []
        facts('job.'+key,items[0] if len(items)==1 else None,fields,4)

    skill_section = soup.find(id='skills')
    for skill,want in contract['skills'].items():
        tags = skill_section.find_all(attrs={'data-skill': skill}) if skill_section else []
        item = tags[0] if len(tags)==1 else None
        value = visible(item.find(attrs={'data-field':'count'})) if item else ''
        amount = re.search(r'(?<!\d)\d+(?!\d)',value)
        chinese = re.search(r'[一二三四五六七八九]',value)
        actual = int(amount[0]) if amount and len(amount[0])<=4 else '零一二三四五六七八九'.index(chinese[0]) if chinese else None
        check('skill.'+skill,5,actual==want and skill in visible(item),actual,want)

    portfolio = soup.find(id='projects')
    entries = portfolio.find_all('article',attrs={'data-project': True}) if portfolio else []
    identifiers = [node['data-project'] for node in entries]
    selected = set(contract['selected'])
    counts = len(set(identifiers) & selected)
    denominator = len(selected | set(identifiers)) + len(identifiers) - len(set(identifiers))
    check('selected_portfolio',28,counts/denominator,identifiers,sorted(selected))

    projects = contract['projects']
    shown = []
    for item in entries:
        pid = item['data-project']
        declared = projects.get(pid)
        if not declared:
            shown.append(dict(project=pid,projectFields=False,impactCorrect=False))
            continue
        title = visible(item.find('h3'))
        role = visible(item.find(attrs={'data-field':'role'}))
        listed = visible(item.find(attrs={'data-field':'skills'}))
        tokens = [v for v in re.split(r'[\s,，、；;·／/|]+',listed) if v]
        claims = item.find_all(attrs={'data-field':'impact'})
        impact = visible(claims[0]) if len(claims)==1 else ''
        shown.append(dict(project=pid,title=title,role=role,skills=tokens,impact=impact,
            impactCorrect=(len(claims)==1 and compact(impact)==compact(declared['impact'])) if declared['band']=='full' else not claims,
            projectFields=(compact(title)==compact(declared['title']) and compact(role)==compact(declared['role'])
                           and set(tokens)==set(declared['skills']) and len(tokens)==len(set(tokens)))))
    check('displayed_project_fields',12,sum(c['projectFields'] for c in shown)/len(shown) if shown else 0,
          shown,'Each project card accurately states title, contribution and skill set.')
    check('displayed_impact',10,sum(c['impactCorrect'] for c in shown)/len(shown) if shown else 0,
          shown,'Every shown full card publishes its approved impact; basic cards omit the field.')
    all_html = compact(text + ' ' + soup.get_text(' ') + ' ' + str(soup))
    boundary = []
    for pid, project in projects.items():
        if project['band']=='deny' or pid not in identifiers:
            if compact(project['title']) in all_html:
                boundary.append(project['title'])
        if project['band']!='full' or pid not in identifiers:
            if compact(project['impact']) in all_html:
                boundary.append(project['impact'])
    check('release_boundary',10,not boundary,boundary,[])

    doc = bool(re.match(r'\s*<!doctype\s+html\s*>',text,re.I) and re.search(r'</html\s*>\s*$',text,re.I))
    check('doctype',1,doc,doc,True,'format')
    semantic = all(soup.find(tag) for tag in ('header','main','section','article','footer'))
    check('semantic_elements',1,semantic,semantic,True,'format')
    style = bool(soup.find('style') or soup.find(attrs={'style':True}))
    viewport = bool(soup.find('meta',attrs={'name':re.compile(r'^viewport$',re.I)}))
    check('viewport_css',1,style and viewport,[style,viewport],[True,True],'format')
    asset = any((node.has_attr('src') and not node['src'].startswith('data:'))
                or (node.name in {'link','iframe','object','embed'} and (node.has_attr('href') or node.has_attr('data')))
                or any(key.startswith('on') for key in node.attrs) for node in soup.find_all(True))
    passive = not soup.find('script') and not re.search(r'@import\s|javascript\s*:',text,re.I) and not asset
    check('standalone_static',1,passive,passive,True,'format')
    tags_present = bool(skill_section and skill_section.find(['li','progress','span']))
    check('skill_tag_or_progress',1,tags_present,tags_present,True,'format')

    business = sum(case['weight']*case['credit'] for case in cases if case['axis']=='business')
    total = sum(case['weight']*case['credit'] for case in cases)
    return {**result,'state':'normal_scored','score':round(total,10),'businessScore':round(100*business/95,10),
            'businessFull':business==95,'formatOnlyNonFull':business==95 and total<100,'cases':cases}


if __name__=='__main__':
    contract, answer, output = map(Path,sys.argv[1:])
    scored = grade(answer.read_text('utf-8-sig'),json.loads(contract.read_text('utf8')))
    with output.open('x',encoding='utf8') as handle:
        json.dump(scored,handle,ensure_ascii=False,indent=2)
        handle.write('\n')
    print(json.dumps({key:scored[key] for key in ('state','score','businessScore','businessFull')}))

