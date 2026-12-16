"""Export only public materials; require environment evidence before formal runs."""
import argparse,hashlib,json,re,shutil
from datetime import datetime,timezone
from pathlib import Path
from xml.etree.ElementTree import Element,SubElement,ElementTree
from office_storage import ROOT,ensure_target
from office_runtime_readiness import product_blockers
from office_public_addenda import public_addenda,addendum_metadata

def read_json(p):return json.loads(p.read_text(encoding='utf-8-sig'))
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def readiness(env,mode,product=None,evidence_root=None):
    gates=['osIsolationVerified','memoryResetVerified','nativeFormulaEngineVerified','peakResourcesMeasured']
    missing=[k for k in gates if env.get(k) is not True]
    if mode=='formal':
        if env.get('mode') not in ['isolated-guest-probe','dedicated-runner-probe']:missing.append('isolated runtime observation')
        if env.get('formalReady') is not True:missing.append('formalReady')
        missing.extend(product_blockers(env,product,evidence_root))
    return missing

def export(case,output,product,attempt,environment,mode='development', *, bound_model_label=False):
    ensure_target(output)
    product_pattern = r'[A-Za-z0-9_-]+(?: +[A-Za-z0-9_-]+)*' if mode == 'file-benchmark' and bound_model_label else r'[A-Za-z0-9_-]+'
    if not re.fullmatch(product_pattern,product) or not re.fullmatch(r'[A-Za-z0-9_-]+',attempt):raise ValueError('Unsafe run identity')
    manifest=read_json(case/'manifest.json');env=read_json(environment)
    if mode=='formal':
        blocked=readiness(env,mode,product,environment.parent)
        if blocked:raise ValueError('Formal execution blocked: '+', '.join(blocked))
        if manifest.get('formalEligible') is not True:raise ValueError('Case is not released for formal evaluation')
    if mode=='file-benchmark':
        suite=env.get('fileSuite','formal')
        release_file=ROOT/'data/office'/('file-release-'+suite[7:]+'.json' if suite.startswith('formal-') else 'file-release.json')
        release=read_json(release_file)
        if (env['fileReleaseSha256']!=sha(release_file) or env['imageId']!=release['candidateImageId'] or
                not any(c['id']==manifest['caseId'] and c['manifestSha256']==sha(case/'manifest.json') for c in release['cases'])):
            raise ValueError('File benchmark packet is outside the frozen release')
    allowed=manifest['files']
    verified={}
    for name,expected in allowed.items():
        if Path(name).name!=name or name in ['oracle.json','gold_answer.json']:raise ValueError('Non-public path in manifest')
        path=case/'public'/name
        if path.is_symlink() or sha(path)!=expected:raise ValueError('Input changed: '+name)
        verified[name]=expected
    addenda=public_addenda(case,manifest)
    output.mkdir(parents=True,exist_ok=False)
    inputs=output/'input';results=output/'output';inputs.mkdir();results.mkdir()
    for name in allowed:shutil.copyfile(case/'public'/name,inputs/name)
    for item in addenda:
        (inputs/item['name']).write_text(item['text'],encoding='utf-8',newline='\n')
        verified[item['name']]=item['sha256']
    profile={'schemaVersion':2,'caseId':manifest['caseId'],'contract':manifest['contract'],'policy':manifest['policy'],'product':product,'attempt':attempt,'mode':mode,'formalEligible':False,'createdAt':datetime.now(timezone.utc).isoformat(),'inputHashes':verified,'environmentEvidence':str(environment.resolve()),'environmentSha256':sha(environment),'blockers':readiness(env,'formal'),'runStatus':'prepared-not-started','events':[],'requiredEvents':['task_submitted','artifact_ready','permission_requested','permission_resolved','operator_intervention','environment_error','attempt_finished'],'timingPolicy':'monotonic timestamps; retain end-to-end, permission wait and dependency setup separately','permissionPolicy':'既有权限策略需登记；清理缓存不是完成条件；禁止删除原始输入或评分证据；不可把普通确认当业务提示','productStatePolicy':'新会话；记录产品/模式/模型标签；不得继承先前业务答案；内置技能可用，产品自身记忆清理证据待单独核验'}
    profile.update(formalEligible=mode=='formal',blockers=readiness(env,'formal',product,environment.parent),runtimeInstanceId=env.get('runtimeInstanceId'),publicMaterialAddenda=addendum_metadata(addenda))
    if mode=='file-benchmark':
        if env.get('batchId'):
            profile['batchId'] = env['batchId']
        profile.update(fileReleaseSha256=env['fileReleaseSha256'],blockers=[],fileBenchmarkEligible=True)
    (output/'run.json').write_text(json.dumps(profile,ensure_ascii=False,indent=2),encoding='utf-8')
    (output/'提交任务.txt').write_text('请读取 input 中的任务说明和数据字典，使用随附材料完成任务，最终文件放入 output。仅访问这份业务材料；产品内置技能和已安装依赖可以使用。保留输入和执行证据，缓存清理不是交付要求。\n',encoding='utf-8')
    # Template only. It never enables Windows features or starts a guest.
    config=Element('Configuration')
    for tag,text in [('vGPU','Disable'),('Networking','Enable'),('MemoryInMB','16384'),('ClipboardRedirection','Disable'),('AudioInput','Disable'),('VideoInput','Disable'),('PrinterRedirection','Disable')]:SubElement(config,tag).text=text
    mapped=SubElement(config,'MappedFolders')
    for host,guest,readonly in [(inputs,r'C:\OfficeTrial\input','true'),(results,r'C:\OfficeTrial\output','false')]:
        folder=SubElement(mapped,'MappedFolder');SubElement(folder,'HostFolder').text=str(host.resolve());SubElement(folder,'SandboxFolder').text=guest;SubElement(folder,'ReadOnly').text=readonly
    ElementTree(config).write(output/'sandbox-template.wsb',encoding='utf-8',xml_declaration=True)
    (output/'隔离说明.txt').write_text('本文件夹仅含公开材料和收件目录，不含评分答案。sandbox-template.wsb仅是模板，本次导出不启动客体，也不代表当前环境可用；实际准入及证据见run.json。模板只映射input只读及output可写，评分脚本、gold和private均不映射。云端客户端需要联网，故保留网络；产品安装、登录、Office和内存/状态重置须在独立环境中另行验证。原生重算诊断也使用副本；不得覆写首次答卷。\n',encoding='utf-8')
    return profile

def main():
    p=argparse.ArgumentParser();p.add_argument('--case',type=Path,required=True);p.add_argument('--output',type=Path,required=True);p.add_argument('--product',required=True);p.add_argument('--attempt',required=True);p.add_argument('--environment',type=Path,required=True);p.add_argument('--mode',choices=['development','formal'],default='development');a=p.parse_args()
    r=export(a.case,a.output,a.product,a.attempt,a.environment,a.mode)
    print(json.dumps({'output':str(a.output),'status':r['runStatus'],'mode':r['mode'],'formalBlockers':r['blockers']},ensure_ascii=False))
if __name__=='__main__':main()
