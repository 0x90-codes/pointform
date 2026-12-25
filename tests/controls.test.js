import test from 'node:test';
import assert from 'node:assert/strict';
import { snapValue,scrubValue } from '../src/controls.js';
import { clipHalfPlane,projectPoint,stepParticles,CPU_LIMIT } from '../src/cpu-renderer.js';
import { DEFAULT } from '../src/model.js';

test('numeric adjustment snaps precisely, clamps and rejects non-numbers',()=>{
  assert.equal(snapValue(1.973,.5,6,.05),1.95);
  assert.equal(snapValue(-10,.5,6,.05),.5);
  assert.equal(snapValue(100,.5,6,.05),6);
  assert.equal(snapValue(NaN,0,1,.01),null);
});
test('scrubbing is bidirectional and Shift provides finer adjustment',()=>{
  assert.ok(scrubValue(2,100,.5,6,.05)>scrubValue(2,100,.5,6,.05,true));
  assert.ok(scrubValue(2,-30,.5,6,.05)<2);
  assert.equal(scrubValue(2,10000,.5,6,.05),6);
});
test('software projection maintains aspect ratio and camera pan',()=>{
  const camera={...DEFAULT,yaw:0,pitch:0,zoom:1,panX:0,panY:0};
  assert.deepEqual(projectPoint(0,0,0,camera,800,400),[400,200,1]);
  assert.deepEqual(projectPoint(.5,.5,0,camera,800,400),[500,100,1]);
  assert.deepEqual(projectPoint(0,0,0,{...camera,panX:.5,panY:.5},800,400),[600,100,1]);
});
test('Voronoi half-plane clipping creates shared bisector without gaps',()=>{
  const square=[[0,0],[2,0],[2,2],[0,2]];
  const clipped=clipHalfPlane(square,1,0,1);
  assert.equal(clipped.length,4);
  assert.ok(clipped.every(([x,y])=> x>=0&&x<=1&&y>=0&&y<=2));
  assert.equal(clipped.filter(([x])=>x===1).length,2);
  assert.deepEqual(clipHalfPlane(square,1,0,-1),[]);
});
test('software spring converges and pointer repel/attract have opposite directions',()=>{
  const base=new Float32Array([0,0,0,1,1,1]),random=new Float32Array(3);
  const settings={...DEFAULT,motion:0,swirl:0,gravity:0,scatter:0,tool:'none'};
  const displaced=new Float32Array([.4,0,0,0,0,0]),pointer={active:false,x:0,y:0},shock={time:-100,x:0,y:0};
  for(let i=0;i<60;i++)stepParticles(base,displaced,random,settings,i/60,1/60,pointer,shock);
  assert.ok(Math.abs(displaced[0])<.4);
  const target=new Float32Array([.1,0,0,1,1,1]),repel=new Float32Array([.1,0,0,0,0,0]),attract=new Float32Array(repel);
  for(const [tool,positions] of [['repel',repel],['attract',attract]])stepParticles(target,positions,random,{...settings,tool},0,1/60,{...pointer,active:true},shock);
  assert.ok(repel[0]>.1&&attract[0]<.1);
  assert.equal(CPU_LIMIT,60000);
});
