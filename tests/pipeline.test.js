import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT } from '../src/model.js';
import { createSettingsStore } from '../src/settings-store.js';
import { ImageProcessor, LatestJobQueue } from '../src/image-processor.js';
import { prepareGeometry, CPU_LIMIT, transferables } from '../src/image-jobs.js';
import { SourceController } from '../src/source-controller.js';
import { frameSubsteps, initialPositions, makeParticleRandoms, particleRandom } from '../src/simulation-spec.js';
import { stepParticles } from '../src/cpu-renderer.js';

const deferred=()=>{let resolve,reject;const promise=new Promise((ok,no)=>{resolve=ok;reject=no;});return {promise,resolve,reject};};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const pixels=(value=200,alpha=255,size=8)=>({width:size,height:size,data:new Uint8ClampedArray(Array.from({length:size*size},()=>[value,value,value,alpha]).flat())});

test('settings owner validates updates and publishes immutable snapshots',()=>{
  const store=createSettingsStore(),old=store.snapshot();
  store.update({density:1e9,seed:7.4});
  assert.equal(store.state.density,450000);assert.equal(store.state.seed,7);
  assert.equal(old.density,DEFAULT.density);assert.equal(store.revision,1);
  assert.throws(()=>{store.state.density=1;},TypeError);
  assert.throws(()=>{store.snapshot().density=1;},TypeError);
  store.update({density:450000});assert.equal(store.revision,1);
});

test('geometry processing preserves transparent masking and transferable arrays',()=>{
  const empty=prepareGeometry(pixels(255,0),DEFAULT,CPU_LIMIT);
  assert.equal(empty.data.count,0);assert.equal(empty.hasVisiblePixels,false);
  const dark=prepareGeometry(pixels(0),{...DEFAULT,mask:false},CPU_LIMIT);
  assert.ok(dark.data.count>0);assert.equal(dark.hasVisiblePixels,true);
  assert.equal(new Set(transferables(dark)).size,4);
  assert.ok(transferables(dark).every(buffer=>buffer instanceof ArrayBuffer));
});

test('worker RPC transfers a copy and matches out-of-order results by ID',async()=>{
  const listeners=new Map(),messages=[];
  const worker={addEventListener:(name,fn)=>listeners.set(name,fn),postMessage:(data,transfer)=>messages.push({data,transfer}),terminate(){this.terminated=true;}};
  const processor=new ImageProcessor(()=>worker),image=pixels();
  const a=processor.request({kind:'prepare',image,settings:DEFAULT});
  const b=processor.request({kind:'demo'});
  assert.notEqual(messages[0].data.job.image.data.buffer,image.data.buffer);
  assert.equal(messages[0].transfer[0],messages[0].data.job.image.data.buffer);
  listeners.get('message')({data:{id:messages[1].data.id,result:'demo'}});
  listeners.get('message')({data:{id:messages[0].data.id,result:'geometry'}});
  assert.deepEqual(await Promise.all([a,b]),['geometry','demo']);
  const bad=processor.request({kind:'decode'});listeners.get('error')();
  await assert.rejects(bad,/worker stopped/);assert.ok(worker.terminated);
  await assert.rejects(processor.request({kind:'demo'}),/closed/);
});

test('latest-only queue bounds work and suppresses stale completions',async()=>{
  const work=[],commits=[],busy=[];
  const queue=new LatestJobQueue(input=>{const task=deferred();work.push({input,...task});return task.promise;},result=>commits.push(result),{onBusy:b=>busy.push(b)});
  const first=queue.submit('first'),middle=queue.submit('middle',10000),last=queue.submit('last',10000);
  assert.deepEqual(await middle,{status:'superseded'});assert.equal(work.length,1);
  const flushed=queue.flush();work[0].resolve('old result');await tick();
  assert.deepEqual(await first,{status:'superseded'});assert.equal(work.length,2);assert.equal(work[1].input,'last');
  work[1].resolve('latest result');assert.deepEqual(await last,{status:'committed'});
  await flushed;assert.deepEqual(commits,['latest result']);assert.equal(busy.at(-1),false);
});

test('queue flush observes newest request, failures and cancellation',async()=>{
  const work=[],errors=[];
  const queue=new LatestJobQueue(input=>{const task=deferred();work.push({input,...task});return task.promise;},()=>{}, {onError:e=>errors.push(e.message)});
  queue.submit('a');const flush=queue.flush();queue.submit('b',10000);
  work[0].resolve(1);await tick();assert.equal(work[1].input,'b');work[1].reject(new Error('failure'));
  await assert.rejects(flush,/failure/);assert.deepEqual(errors,['failure']);
  const pending=queue.submit('c',10000);queue.dispose();assert.deepEqual(await pending,{status:'cancelled'});
});

test('source controller ignores late decodes and commits the latest settings',async()=>{
  const requests=[],sources=[],commits=[];
  const processor={backend:'Worker',request(job){const task=deferred();requests.push({job,...task});return task.promise;},dispose(){}};
  const renderer={backend:'cpu',time:1,shock:{time:0},setPreparedImage(...args){commits.push(args);},replaceGeometry(data){commits.push(data);}};
  let settings={...DEFAULT};
  const source=new SourceController({processor,getRenderer:()=>renderer,getSettings:()=>settings,canvasFactory:image=>image,onSource:s=>sources.push(s.name)});
  const a=source.load('decode','old'),b=source.load('decode','new');
  requests[1].resolve({name:'new',image:pixels()});await tick();
  assert.equal(requests[2].job.budget,CPU_LIMIT);
  settings={...settings,density:3000};const updated=source.schedule(0);
  requests[0].resolve({name:'old',image:pixels()});await a;
  requests[2].resolve(prepareGeometry(pixels(),DEFAULT));await tick();
  assert.equal(requests[3].job.settings.density,3000);
  requests[3].resolve(prepareGeometry(pixels(),settings));await updated;await b;await source.flush();
  assert.deepEqual(sources,['new']);assert.equal(commits.length,1);assert.equal(renderer.time,0);
  source.dispose();
});

test('shared numerical policy bounds timesteps and produces deterministic scatter',()=>{
  const a=makeParticleRandoms(128,7331),b=makeParticleRandoms(128,7331);
  assert.deepEqual(a,b);assert.notDeepEqual(a,makeParticleRandoms(128,7332));
  assert.equal(a[0],particleRandom(1,7331));assert.ok(a.every(x=>x>=-1&&x<1));
  const step=frameSubsteps(2,2);assert.equal(step.count,6);assert.ok(step.dt<=1/60);assert.equal(step.count*step.dt,.1);
  const points=new Float32Array([.1,.2,.3,1,.8,.4]);
  const positions=initialPositions(points,{...DEFAULT,mode:'flow'});
  assert.ok(Math.abs(positions[2]-.3*DEFAULT.depth*.7)<1e-7);
  const copy=positions.slice(),s={...DEFAULT,mode:'flow',scatter:.4};
  for(const pos of [positions,copy])stepParticles(points,pos,a,s,.4,.016,{active:true,x:.1,y:.2},{x:0,y:0,time:.1});
  assert.deepEqual(positions,copy);assert.ok(positions.every(Number.isFinite));
});
