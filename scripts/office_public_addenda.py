"""Public provenance corrections, bound to frozen manifests; no gold is loaded."""
import hashlib,json
from pathlib import Path

REGISTRY=Path(__file__).resolve().parents[1]/'data/pilots/office-product-dev-v0.2/source-notice-errata.json'


def sha(path):return hashlib.sha256(path.read_bytes()).hexdigest()


def public_addenda(case,manifest):
    registry=json.loads(REGISTRY.read_text(encoding='utf-8'))
    entry=registry['cases'].get(manifest['caseId'])
    if entry is None:return []
    if registry.get('schemaVersion')!=1:raise ValueError('Unsupported public errata registry')
    if sha(case/'manifest.json')!=entry['manifestSha256']:
        raise ValueError('Registered source notice correction needs reviewed manifest revision')
    notice=registry['originalNoticeSha256']
    if manifest['files'].get('NOTICE.txt')!=notice or sha(case/'public/NOTICE.txt')!=notice:
        raise ValueError('Original source notice changed')
    name=registry['filename']
    if Path(name).name!=name or name in manifest['files']:
        raise ValueError('Unsafe or colliding public addendum name')
    lines=[
        'ZXBench来源声明勘误（'+registry['revision']+'）',
        '开发题：'+manifest['caseId'],
        '原 NOTICE.txt 保留用于核对历史版本。其中“未复制上游输入材料、gold或评分代码”的合并声明不适用于本开发题，不能据此声称输入是ZXBench自行原创。',
        '本题已复用 Tencent WorkBuddy Bench Office v1.0 的输入材料；上游任务：'+entry['upstreamTask']+'。',
        '已复用输入及本包冻结哈希：']
    for source in entry['reusedInputs']:
        if Path(source).name!=source or source not in manifest['files']:
            raise ValueError('Unregistered public source input')
        lines.append(source+'  SHA-256 '+manifest['files'][source])
    lines.extend([
        '任务说明和业务字典由ZXBench改编；来源链接及附带许可见原NOTICE和UPSTREAM-LICENSE。逐文件素材许可核验尚未完成。',
        '这是公开基准合成材料，不宣称真实客户数据、目标岗位高频场景或未受公开题影响。',
        '本勘误仅修正来源披露，不改变业务要求、数据字节或历史成绩。原包和历史答卷不覆写；新增导出需记录本勘误版本和哈希。'])
    text='\n'.join(lines)+'\n'
    return [{'name':name,'text':text,'sha256':hashlib.sha256(text.encode('utf-8')).hexdigest(),
        'revision':registry['revision'],'registrySha256':sha(REGISTRY),'businessRequirementsChanged':False}]


def addendum_metadata(addenda):
    return [{k:v for k,v in item.items() if k!='text'} for item in addenda]
