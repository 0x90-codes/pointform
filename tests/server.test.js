import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';

test('localhost server serves application modules, protects repository files and rejects writes',async()=>{
  const socket=createServer();socket.listen(0,'127.0.0.1');await once(socket,'listening');
  const port=socket.address().port;await new Promise(r=>socket.close(r));
  const child=spawn(process.execPath,[fileURLToPath(new URL('../server.mjs',import.meta.url)),'--port',String(port)],{stdio:['ignore','pipe','pipe']});
  try{
    await Promise.race([once(child.stdout,'data'),once(child,'exit').then(()=>{throw new Error('Server exited before startup');})]);
    const base='http://127.0.0.1:'+port;
    const root=await fetch(base);assert.equal(root.status,200);assert.match(await root.text(),/Pointform/);assert.match(root.headers.get('content-security-policy'),/default-src 'self'/);
    const src=await fetch(base+'/src/model.js');assert.equal(src.status,200);assert.match(src.headers.get('content-type'),/javascript/);
    for(const path of ['/package.json','/server.mjs','/src/../package.json','/src/%2e%2e%2fserver.mjs','/missing'])assert.equal((await fetch(base+path)).status,404,path);
    assert.equal((await fetch(base,{method:'POST'})).status,405);
    const head=await fetch(base,{method:'HEAD'});assert.equal(head.status,200);assert.equal(await head.text(),'');
  }finally{child.kill();await once(child,'exit');}
});
