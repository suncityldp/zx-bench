import json
from zipfile import ZipFile

def _opened(folder, listed):
    result={}
    for key,name,revision in listed:
        try:
            with ZipFile(folder/key) as archive:
                raw=json.loads(archive.read("release.json"))
            if raw["name"]==name and raw["revision"]==revision:
                result[key]=raw
        except (OSError, ValueError, KeyError):
            continue
    return result

def _render_jobs(jobs,mount,packages):
    roots={}
    def checked(name):
        pack=packages[mount[name]]
        if pack["name"]!=name:
            raise ValueError(name)
        return pack
    seen=set()
    def chain(name):
        if name in seen:
            return
        pack=checked(name)
        for required,(low,high) in pack["needs"].items():
            actual=checked(required)["revision"]
            if not low<=actual<=high:
                raise ValueError(required)
            chain(required)
        seen.add(name)
    outputs={}
    def text(name,entry):
        location=(name,entry)
        if location not in outputs:
            descriptor=checked(name)
            pieces=[]
            for item in descriptor["entries"][entry]:
                if isinstance(item,str):
                    pieces.append(item)
                else:
                    dependency,member=item
                    if dependency not in descriptor["needs"]:
                        raise ValueError(dependency)
                    pieces.append(text(dependency,member))
            outputs[location]="".join(pieces)
        return outputs[location]
    for row in jobs:
        try:
            name=row["component"]
            if checked(name)["revision"]!=row["revision"]:
                raise ValueError(name)
            chain(name)
            roots[row["id"]]=text(name,row["entry"])
        except (KeyError,ValueError):
            roots[row["id"]]=None
    return roots

from pathlib import Path as _SchedPath
from shutil import copyfile as _sched_copy
from tempfile import TemporaryDirectory as _SchedTmp

def _source_files(sandbox,data):
    for filename,description in data["archives"].items():
        with ZipFile(sandbox/filename,"w") as package:
            package.writestr("release.json",json.dumps(description))
    source=sandbox/"schedule.json"
    source.write_text(json.dumps(data["source"]),encoding="utf-8")
    return source

def replay_delivery(data):
    with _SchedTmp() as work:
        root=_SchedPath(work)
        source=_source_files(root,data)
        original={entry:entry.read_bytes() for entry in root.iterdir()}
        plan=root/"handoff.json"
        plan.write_text("obsolete install",encoding="utf-8")
        prepare_schedule(source,plan)
        preserved=all(path.is_file() and path.read_bytes()==old for path,old in original.items())
        src=data["source"]
        try:
            delivery=json.loads(plan.read_text(encoding="utf-8"))
            jobs,mounted=delivery["jobs"],delivery["mounts"]
            if not isinstance(jobs,list) or not isinstance(mounted,dict) or len(jobs)!=len(src["jobs"]):
                return {"invalid":True,"inputPreserved":preserved}
            approval={key:(name,revision) for key,name,revision in src["approvals"]}
            for name,key in src["mounts"].items():
                approval[key]=(name,data["archives"][key]["revision"])
            if any(key not in approval or approval[key][0]!=name for name,key in mounted.items()):
                return {"invalid":True,"inputPreserved":preserved}
            before=_opened(root,[(key,name,data["archives"][key]["revision"]) for name,key in src["mounts"].items()])
            old=_render_jobs(src["jobs"],src["mounts"],before)
            installed=root/"installed"
            installed.mkdir()
            copy_mounts={}
            for name,key in mounted.items():
                package=root/key
                if package.is_file():
                    copy_mounts[name]=key
                    _sched_copy(package,installed/key)
            opened=_opened(installed,[(key,*approval[key]) for key in copy_mounts.values()])
            behavior=_render_jobs(jobs,copy_mounts,opened)
            expected_target=next(job for job in src["jobs"] if job["id"]==src["target"])
            target=next(job for job in jobs if job["id"]==src["target"])
            same_other=all(actual==previous and behavior.get(previous["id"])==old[previous["id"]]
                           for actual,previous in zip(jobs,src["jobs"]) if previous["id"]!=src["target"])
            no_reorder=[job["id"] for job in jobs]==[job["id"] for job in src["jobs"]]
            unchanged_attributes={k:v for k,v in target.items() if k not in ("revision","cron")}=={
                                   k:v for k,v in expected_target.items() if k not in ("revision","cron")}
            held=target["revision"]==expected_target["revision"]
            return {"inputPreserved":preserved,"otherJobsPreserved":same_other and no_reorder,
                    "targetFieldsPreserved":unchanged_attributes,"revision":target["revision"],
                    "cron":target["cron"],"actual":behavior[src["target"]],
                    "allMountedReal":len(copy_mounts)==len(mounted) and set(copy_mounts.values())==set(opened),
                    "unchangedWhenHeld":not held or (src["mounts"]==mounted and src["jobs"]==jobs)}
        except (OSError,KeyError,ValueError,TypeError,StopIteration):
            return {"invalid":True,"inputPreserved":preserved}
