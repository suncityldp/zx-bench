import { createServer, type Server } from 'node:http';
import { connect, type Socket } from 'node:net';
import { afterEach, expect, it, vi } from 'vitest';
import { CANDIDATE_QUESTION_TIMEOUT_MS } from '@zxbench/types';

const servers:Server[]=[];
const sockets=new Set<Socket>();
async function listen(server:Server){
  servers.push(server);
  server.on('connection',socket=>{sockets.add(socket);socket.on('close',()=>sockets.delete(socket));});
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  return (server.address() as {port:number}).port;
}
afterEach(async()=>{
  for(const socket of sockets)socket.destroy();
  await Promise.all(servers.splice(0).map(server=>new Promise<void>(resolve=>server.close(()=>resolve()))));
  vi.unstubAllEnvs();vi.resetModules();
});

it.each([false,true])('honors the existing HTTP proxy for cloud calls and bypasses it for loopback (candidate deadline=%s)',async candidateDeadline=>{
  const requests:string[]=[];
  const endpoint=createServer((req,res)=>{
    let body='';req.on('data',chunk=>body+=chunk);req.on('end',()=>{
      requests.push(body);res.writeHead(200,{'content-type':'application/json','connection':'close'});
      res.end(JSON.stringify({choices:[{message:{content:'ok'},finish_reason:'stop'}],usage:{prompt_tokens:1,completion_tokens:1,total_tokens:2}}));
    });
  });
  const port=await listen(endpoint);
  let tunnels=0;
  const proxy=createServer();
  proxy.on('connect',(_request,client,head)=>{
    tunnels++;
    const upstream=connect(port,'127.0.0.1',()=>{
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if(head.length)upstream.write(head);
      client.pipe(upstream);upstream.pipe(client);
    });
    sockets.add(upstream);upstream.on('close',()=>sockets.delete(upstream));
  });
  const proxyPort=await listen(proxy);
  for(const key of ['HTTP_PROXY','http_proxy','HTTPS_PROXY','https_proxy'])vi.stubEnv(key,`http://127.0.0.1:${proxyPort}`);
  for(const key of ['NO_PROXY','no_proxy'])vi.stubEnv(key,'');
  vi.resetModules();
  const {callModel}=await import('./caller.js');
  const common={params:{timeout:5000},userPrompt:'test',traceDirectory:false as const,
    constraints:candidateDeadline?{hardTimeLimitMs:CANDIDATE_QUESTION_TIMEOUT_MS}:undefined};
  expect((await callModel({...common,config:{id:'proxy-test',name:'fixture',provider:'custom',baseUrl:`http://cloud.fixture.invalid:${port}/v1`,defaultParams:{}}})).content).toBe('ok');
  expect(tunnels).toBe(1);
  expect((await callModel({...common,config:{id:'loopback-test',name:'fixture',provider:'custom',baseUrl:`http://127.0.0.1:${port}/v1`,defaultParams:{}}})).content).toBe('ok');
  expect(tunnels).toBe(1);
  expect(requests).toHaveLength(2);
});
