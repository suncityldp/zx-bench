import type {FastifyInstance} from 'fastify'
import {spawn} from 'node:child_process'
import {readFile} from 'node:fs/promises'
import path from 'node:path'

/** Versioned sibling installs share the history catalogue, never their provider settings. */
export function historyHome(workspace:string, configured?:string) {
  if(configured) return path.resolve(configured)
  return /^zxbench-v\d+\./i.test(path.basename(workspace))
    ? path.resolve(workspace,'../zxbench-runtime/history')
    : path.resolve(workspace,'apps/data/history')
}

export function registerHistory(app:FastifyInstance, workspace:string, file:string) {
  const home=historyHome(workspace,process.env.ZXBENCH_HISTORY_DIR)
  const script=path.resolve(workspace,'scripts/history_sync.py')
  let busy=false
  let failed=false
  let previous=''
  function sync(){
    if(busy||!file)return
    busy=true
    const child=spawn(process.env.ZXBENCH_PYTHON||'python',['-B','-X','utf8',script,'--home',home,'--source',file],
      {windowsHide:true,stdio:['ignore','ignore','pipe']})
    let diagnostic=''
    child.stderr.on('data',chunk=>{diagnostic=(diagnostic+chunk).slice(-800)})
    child.on('error',err=>{diagnostic=err.message})
    child.on('close',code=>{
      busy=false
      failed=code!==0
      if(failed)app.log.error({code,diagnostic},'History synchronization failed')
    })
  }
  // Keep SQLite copying off the evaluation HTTP thread. Traffic never supplies a file path.
  const update=async()=>{
    try{
      const {stat}=await import('node:fs/promises')
      const version=async(name:string)=> (await stat(name).catch(()=>undefined))?.mtimeMs
      const current=[await version(file),await version(file+'-wal')].join(':')
      if(!busy && (failed||current!==previous)){previous=current;sync()}
    }catch(err){app.log.error(err)}
  }
  app.addHook('onReady',async()=>{void update()})
  const timer=setInterval(update,60000)
  timer.unref()
  app.addHook('onClose',async()=>clearInterval(timer))
  app.get<{Params:{name:string}}>('/history-v1/:name',async(req,reply)=>{
    const name=req.params.name
    if(!/^(index|[a-f0-9]{64})\.json$/.test(name))return reply.code(404).send()
    reply.header('Cache-Control','private, no-cache')
    if(failed)reply.header('X-History-Stale','1')
    try{
      return reply.type('application/json').send(await readFile(path.join(home,'public',name)))
    }catch(err){
      if((err as NodeJS.ErrnoException).code!=='ENOENT')throw err
      if(name==='index.json'&&!failed)return {version:1,runs:[]}
      return reply.code(404).send()
    }
  })
}
