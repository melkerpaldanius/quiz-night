import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:net';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {resolve} from 'node:path';
import {io} from 'socket.io-client';
test('hosted entrypoint starts with supplied synthetic wiring and closes',async()=>{
 const probe=createServer();await new Promise(r=>probe.listen(0,'127.0.0.1',r));const port=probe.address().port;await new Promise(r=>probe.close(r));
 const child=spawn(process.execPath,['src/hostedStart.ts'],{env:{PATH:process.env.PATH,PORT:String(port),QUIZ_HOSTED_BIND:'127.0.0.1',QUIZ_HOSTED_WIRING:resolve('test/hosted-entry-fixture.mjs')},stdio:['ignore','pipe','pipe']});
 let stderr='';child.stderr.on('data',x=>stderr+=x);let client;
 try {
  await Promise.race([once(child.stdout,'data'),once(child,'exit').then(()=>{throw Error('exited before listening: '+stderr)}),new Promise((_,r)=>setTimeout(()=>r(Error('startup timeout')),8000).unref())]);
  const base=`http://127.0.0.1:${port}`;assert.equal((await fetch(base+'/')).status,200);
  client=io(base,{transports:['websocket'],extraHeaders:{Origin:'https://fixture.invalid'},reconnection:false});await new Promise((resolve,reject)=>{client.once('connect',resolve);client.once('connect_error',reject)});
  assert.equal((await client.timeout(3000).emitWithAck('start',{id:'x'})).error,'Host only');
  const exited=once(child,'exit');child.kill('SIGTERM');const [code]=await exited;assert.equal(code,0);assert.equal(stderr,'');
 } finally {client?.disconnect();if(child.exitCode===null)child.kill('SIGTERM')}
});
