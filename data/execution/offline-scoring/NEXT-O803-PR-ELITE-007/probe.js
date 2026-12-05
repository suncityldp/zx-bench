async function zxObserveFetchLifecycle(index) {
  const defer=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
  const flush=async()=>{for(let i=0;i<40;i++)await Promise.resolve();};
  const timers=new Map();let now=0,nextId=1;
  const clock={now:()=>now,setTimeout:(fn,ms)=>{const id=nextId++;timers.set(id,{fn,at:now+Math.max(0,ms)});return id;},clearTimeout:id=>timers.delete(id)};
  const next=()=>timers.size?Math.min(...Array.from(timers.values(),t=>t.at)):null;
  const advance=at=>{for(let n=0;;n++){if(n>1000)throw new Error('VIRTUAL_TIMER_LIMIT');const entry=Array.from(timers).sort((a,b)=>a[1].at-b[1].at||a[0]-b[0]).find(x=>x[1].at<=at);if(!entry)break;now=entry[1].at;timers.delete(entry[0]);entry[1].fn();}now=at;};
  const observe=promise=>{const out={state:'pending',value:null,error:null};Promise.resolve(promise).then(v=>{out.state='fulfilled';out.value=v;},e=>{out.state='rejected';out.error=e;});return out;};
  const drive=async out=>{for(let i=0;i<100;i++){await flush();if(out.state!=='pending')return;const at=next();if(at===null)return;advance(at);}await flush();};
  const calls=[],events=[];let canceled=0,jsonCalls=0;
  const response=(status,value,header=null,cancelHook=null,jsonHook=null)=>({ok:status>=200&&status<300,status,
    headers:{get:name=>name.toLowerCase()==='retry-after'?header:null},
    body:{cancel(){canceled++;events.push('cancel');return cancelHook?cancelHook():Promise.resolve();}},
    json(){jsonCalls++;events.push('json');return jsonHook?jsonHook():Promise.resolve(value);}});
  const controller=()=>{
    const c=new AbortController(),registered=new Map(),add=c.signal.addEventListener.bind(c.signal),remove=c.signal.removeEventListener.bind(c.signal);
    c.signal.addEventListener=(type,fn,opts)=>{if(type!=='abort')return add(type,fn,opts);const wrapped=ev=>{if(opts?.once)registered.delete(fn);fn(ev);};registered.set(fn,wrapped);add(type,wrapped,opts);};
    c.signal.removeEventListener=(type,fn,opts)=>{const wrapped=registered.get(fn);registered.delete(fn);remove(type,wrapped??fn,opts);};
    return {c,listeners:()=>registered.size};
  };
  const install=impl=>{globalThis.fetch=(url,init)=>{calls.push({url,init,at:now});events.push('fetch'+calls.length);return impl(calls.length-1,url,init);};};
  const run=opts=>observe(fetchWithRetry('/data',{clock,...opts}));
  const thrown=new Error('transport'),parseError=new Error('bad-json'),reason={reason:'caller-stop'};
  if(index===0){install(i=>i===0?Promise.reject(thrown):Promise.resolve(response(i===1?503:200,{ok:true},i===1?'2':null)));const out=run({maxRetries:2,baseDelay:100,maxDelay:1000});await drive(out);return [out.state,out.value,calls.map(c=>c.at),canceled,jsonCalls,timers.size];}
  if(index===1){install(()=>Promise.resolve(response(404,null)));const out=run({maxRetries:3,baseDelay:0});await drive(out);return [out.state,out.error?.status??null,calls.length,canceled,timers.size];}
  if(index===2){install(i=>Promise.resolve(response(i===0?429:200,'ok',i===0?'0':null)));const out=run({maxRetries:1,baseDelay:0});await drive(out);return [out.state,out.value,calls.map(c=>c.at),canceled,timers.size];}
  if(index===3){install(()=>Promise.resolve(response(200,null,null,null,()=>Promise.reject(parseError))));const out=run({maxRetries:3,baseDelay:0});await drive(out);return [out.state,out.error===parseError,calls.length,canceled,jsonCalls,timers.size];}
  if(index===4){const ext=controller();ext.c.abort(reason);install(()=>Promise.resolve(response(200,'bad')));let factories=0;const out=run({signal:ext.c.signal,timeoutMs:0,bodyFactory:()=>{factories++;return 'x';}});await drive(out);return [out.state,out.error===reason,calls.length,factories,timers.size,ext.listeners()];}
  if(index===5){const ext=controller(),pending=defer();install(()=>pending.promise);const out=run({signal:ext.c.signal,timeoutMs:1000});await flush();ext.c.abort(reason);await flush();const early=[out.state,out.error===reason,calls[0].init.signal!==ext.c.signal,calls[0].init.signal.aborted,calls[0].init.signal.reason===reason,timers.size,ext.listeners()];pending.resolve(response(200,'late'));await flush();return [...early,canceled,jsonCalls,calls.length];}
  if(index===6){const ext=controller(),body=defer();install(()=>Promise.resolve(response(200,null,null,null,()=>body.promise)));const out=run({signal:ext.c.signal,timeoutMs:1000});await flush();ext.c.abort(reason);await flush();const early=[out.state,out.error===reason,canceled,jsonCalls,timers.size,ext.listeners()];body.reject(parseError);await flush();return [...early,calls.length];}
  if(index===7){const ext=controller(),pending=defer();install(()=>pending.promise);const out=run({signal:ext.c.signal,timeoutMs:5});await drive(out);return [out.state,out.error?.name??null,calls.length,calls[0].init.signal.aborted,calls[0].init.signal.reason===out.error,ext.c.signal.aborted,timers.size,ext.listeners()];}
  if(index===8){const body=defer();install(()=>Promise.resolve(response(200,null,null,null,()=>body.promise)));const out=run({timeoutMs:5});await drive(out);return [out.state,out.error?.name??null,calls.length,canceled,jsonCalls,timers.size];}
  if(index===9){const ext=controller();install(()=>Promise.reject(thrown));const out=run({signal:ext.c.signal,maxRetries:3,baseDelay:1000,timeoutMs:5000});await flush();advance(100);ext.c.abort(reason);await flush();return [out.state,out.error===reason,calls.length,timers.size,ext.listeners()];}
  if(index===10){install(()=>Promise.resolve(response(503,null,'5')));const out=run({maxRetries:2,baseDelay:0,maxDelay:10,timeoutMs:3000});await drive(out);return [out.state,out.error?.name??null,calls.length,canceled,now,timers.size];}
  if(index===11){const pending=defer();install(()=>pending.promise);const out=run({timeoutMs:5});await drive(out);const early=[out.state,out.error?.name??null,calls.length,timers.size];pending.resolve(response(200,'late'));await flush();return [...early,canceled,jsonCalls,calls.length];}
  if(index===12){install(()=>Promise.reject(thrown));const out=run({method:'post',maxRetries:2,baseDelay:0});await drive(out);return [out.state,out.error===thrown,calls.length,timers.size];}
  if(index===13){const headers=Object.freeze({'X-Test':'same'}),factory=[];install(i=>i===0?Promise.reject(thrown):Promise.resolve(response(200,'posted')));const out=run({method:'post',retryUnsafe:true,maxRetries:1,baseDelay:0,headers,bodyFactory:i=>{factory.push(i);return 'body'+i;}});await drive(out);return [out.state,out.value,calls.map(c=>c.init.method),calls.map(c=>c.init.body),calls.every(c=>c.init.headers===headers),factory,timers.size];}
  if(index===14){install(()=>Promise.resolve(response(200,'bad')));const out=run({timeoutMs:50,bodyFactory:()=>{throw parseError;},maxRetries:3,baseDelay:0});await drive(out);return [out.state,out.error===parseError,calls.length,timers.size];}
  if(index===15){const cleanup=defer();install(i=>Promise.resolve(i===0?response(503,null,null,()=>cleanup.promise):response(200,'ok')));const out=run({maxRetries:1,baseDelay:0});await flush();const before=[out.state,calls.length,canceled];events.push('cleanupResolved');cleanup.resolve();await drive(out);return [...before,out.state,out.value,events,timers.size];}
  if(index===16){const cleanup=defer();install(()=>Promise.resolve(response(503,null,null,()=>cleanup.promise)));const out=run({timeoutMs:5,maxRetries:2,baseDelay:0});await drive(out);const early=[out.state,out.error?.name??null,calls.length,canceled,timers.size];cleanup.resolve();await flush();return [...early,calls.length,canceled];}
  if(index===17){const errors=[new Error('a'),new Error('b'),new Error('c')];install(i=>Promise.reject(errors[i]??thrown));const out=run({maxRetries:2,baseDelay:0});await drive(out);return [out.state,out.error===errors[2],calls.length,timers.size];}
  if(index===18){const cleanup=defer();install(i=>Promise.resolve(i===0?response(429,null,'Thu, 01 Jan 1970 00:00:02 GMT',()=>cleanup.promise):response(200,'ok')));const out=run({maxRetries:1,baseDelay:100});await flush();advance(500);cleanup.resolve();await drive(out);return [out.state,out.value,calls.map(c=>c.at),canceled,timers.size];}
  if(index===19){install(()=>Promise.resolve(response(404,null,null,()=>Promise.reject(new Error('cleanup failed')))));const out=run({maxRetries:3,baseDelay:0});await drive(out);return [out.state,out.error?.status??null,calls.length,canceled,timers.size];}
  if(index===20){const ext=controller();let factories=0;install(()=>Promise.resolve(response(200,'bad')));const out=run({signal:ext.c.signal,timeoutMs:50,bodyFactory:()=>{factories++;ext.c.abort(reason);return 'x';}});await drive(out);return [out.state,out.error===reason,calls.length,factories,timers.size,ext.listeners()];}

  const shared={pool:Object.freeze({}),scope:'tenantA',shareKey:'basis',clock};
  const join=(opts={},url='/data')=>observe(fetchWithRetry(url,{...shared,...opts}));
  if(index===100){
    const w=defer();install(()=>w.promise);
    const a=join({timeoutMs:3}),b=join({timeoutMs:20});
    await flush();advance(3);await flush();
    const early=[a.state,a.error?.name,b.state,calls.length,calls[0].init.signal.aborted];
    w.resolve(response(200,{id:7}));await flush();
    return [...early,b.state,b.value,calls.length,canceled,jsonCalls,timers.size];
  }
  if(index===101){
    const w=defer();install(()=>w.promise);
    const a=join({timeoutMs:5});await flush();
    advance(3);const b=join({timeoutMs:5});await flush();
    advance(5);await flush();
    const first=[a.error?.name,b.state,calls[0].init.signal.aborted];
    advance(8);await flush();
    const second=[b.error?.name,calls[0].init.signal.reason===b.error,a.error!==b.error,timers.size];
    w.resolve(response(200,{late:true}));await flush();
    return [...first,...second,calls.length,canceled,jsonCalls];
  }
  if(index===102){
    const old=defer(),newer=defer(),ext=controller();let reentry=null;
    install((i,url,init)=>{
      if(i===0){
        init.signal.addEventListener('abort',()=>{reentry=join();},{once:true});
        return old.promise;
      }
      return newer.promise;
    });
    const a=join({signal:ext.c.signal});
    await flush();ext.c.abort(reason);await flush();
    const early=[a.state,a.error===reason,reentry?.state??null,calls.length];
    old.resolve(response(200,'expired'));await flush();
    const c=join();
    await flush();newer.resolve(response(200,'new'));await flush();
    return [...early,reentry?.value??null,c.value,calls.length,canceled,jsonCalls,ext.listeners()];
  }
  if(index===103){
    install(i=>Promise.resolve(response(200,{info:{key:i+1}})));
    const a=join(),b=join();await flush();
    const detached=a.value!==b.value&&a.value.info!==b.value.info;
    a.value.info.key=99;
    const unmutated=b.value.info.key;
    const c=join();await flush();
    return [detached,unmutated,c.value.info.key,calls.length,jsonCalls,timers.size];
  }
  if(index===104){
    install(i=>Promise.resolve(response(200,i+1)));
    const all=[join(),join({method:'get'}),join({scope:'tenantB'}),join({},'/other'),
      join({method:'HEAD'}),join({pool:{}}),join({shareKey:'alternate'})];
    await flush();
    return [all.every(x=>x.state==='fulfilled'),all[0].value===all[1].value,new Set(all.map(x=>x.value)).size,
      calls.length,calls.filter(x=>x.init.method==='HEAD').length];
  }
  if(index===105){
    install(()=>Promise.resolve(response(200,'ok')));
    let factories=0;
    const f=()=>{factories++;return 'private';};
    const all=[join({bodyFactory:f}),join({bodyFactory:f}),join({method:'POST'}),join({method:'POST'})];
    await flush();
    return [all.every(x=>x.state==='fulfilled'),calls.length,factories,
      calls.filter(x=>x.init.body==='private').length,calls.filter(x=>x.init.method==='POST').length];
  }
  if(index===106){
    const cleaning=defer();
    install(i=>Promise.resolve(i===0?response(503,null,null,()=>cleaning.promise):response(200,'retried')));
    const common={maxRetries:1,baseDelay:1};
    const a=join({...common,timeoutMs:3}),b=join({...common,timeoutMs:20});
    await flush();advance(3);await flush();
    const early=[a.error?.name,b.state,calls.length,canceled,calls[0].init.signal.aborted];
    cleaning.resolve();await flush();advance(4);await flush();
    return [...early,b.value,calls.map(x=>x.at),canceled,timers.size];
  }
  if(index===107){
    const w=defer(),live=controller(),dead=controller(),prior={tag:'prior'};
    dead.c.abort(prior);install(()=>w.promise);
    const current=join({signal:live.c.signal});
    const zero=join({timeoutMs:0});
    const before=join({timeoutMs:0,signal:dead.c.signal});
    await flush();live.c.abort(reason);await flush();
    return [current.error===reason,zero.error?.name,before.error===prior,calls.length,
      calls[0].init.signal.aborted,calls[0].init.signal.reason===reason,timers.size,live.listeners(),dead.listeners()];
  }
  if(index===108){
    install(i=>i===0?Promise.reject(thrown):Promise.resolve(response(200,'next')));
    const a=join({maxRetries:0}),b=join({maxRetries:0});
    await flush();
    const c=join({maxRetries:0});await flush();
    return [a.state,b.state,a.error===thrown,b.error===thrown,c.value,calls.length,jsonCalls];
  }
  throw new Error('Unknown observation');
}
