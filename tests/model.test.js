import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT, MODES, sampleImage, contourLines, validateSettings, parsePreset, presetJSON, makeRandom, paletteColor, makePLY } from '../src/model.js';

function fixture(w,h,fn){
  const data=new Uint8ClampedArray(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)data.set(fn(x,y),(y*w+x)*4);
  return {width:w,height:h,data};
}
const settings=(overrides={})=>({...DEFAULT,...overrides});

test('nine distinct supported reconstruction modes',()=>assert.equal(new Set(MODES.map(m=>m.id)).size,9));
test('validates preset properties individually, rejects non-finite values and clamps outliers',()=>{
  const result=validateSettings({density:9e9,size:-1,depth:NaN,mode:'bogus',seed:5.9,mask:false,shader:'x',unknown:3,background:'__proto__'});
  assert.equal(result.density,450000);assert.equal(result.size,.5);assert.equal(result.depth,DEFAULT.depth);
  assert.equal(result.mode,DEFAULT.mode);assert.equal(result.seed,6);assert.equal(result.mask,false);
  assert.equal(result.shader,'x');assert.equal(result.background,DEFAULT.background);assert.ok(!Object.hasOwn(result,'unknown'));
});
test('preset roundtrip and invalid format handling',()=>{
  const source=settings({mode:'chromatic',palette:'ember',radius:.5,mask:false});
  assert.deepEqual(parsePreset(presetJSON(source)),source);
  assert.throws(()=>parsePreset('{"settings":{}}'),/Not a Pointform/);
  assert.throws(()=>parsePreset('invalid'));
});
test('seeded random generator is deterministic and bounded',()=>{
  const a=makeRandom(123),b=makeRandom(123),c=makeRandom(124);
  const values=Array.from({length:100},()=>a());
  assert.deepEqual(values,Array.from({length:100},()=>b()));assert.notDeepEqual(values,Array.from({length:100},()=>c()));
  assert.ok(values.every(x=>x>=0&&x<1));
});
test('sampling is deterministic, bounded, and preserves pixel RGB',()=>{
  const im=fixture(16,8,()=>[255,128,64,255]);const a=sampleImage(im,settings({density:128})),b=sampleImage(im,settings({density:128}));
  assert.equal(a.count,128);assert.equal(a.points.length,a.count*6);assert.deepEqual(a.points,b.points);
  assert.equal(a.points[3],1);assert.ok(Math.abs(a.points[4]-128/255)<1e-7);
  assert.ok(a.points.every(Number.isFinite));
  assert.ok(a.mesh.every(x=>x<a.count));assert.ok(a.stars.every(x=>x<a.count));
  assert.equal(a.mesh.length/2,16*7+15*8);
});
test('transparent and dark pixels are masked independently',()=>{
  const im=fixture(4,1,(x)=>x===0?[255,255,255,0]:x===1?[0,0,0,255]:x===2?[25,25,25,255]:[255,255,255,255]);
  assert.equal(sampleImage(im,settings({threshold:.2})).count,1);
  assert.equal(sampleImage(im,settings({threshold:.2,mask:false})).count,3);
});
test('empty sample and extreme aspect ratios are stable',()=>{
  const empty=sampleImage(fixture(10,10,()=>[0,0,0,0]),settings());
  assert.equal(empty.count,0);assert.equal(empty.mesh.length,0);
  const tall=sampleImage(fixture(1,100,()=>[200,200,200,255]),settings());
  assert.equal(tall.count,100);assert.ok(tall.points.every(Number.isFinite));
  assert.throws(()=>sampleImage({width:0,height:1,data:[]},settings()),/Invalid pixel/);
});
test('contours interpolate an intensity ramp without NaNs and return valid line pairs',()=>{
  const im=fixture(25,10,(x)=>[x*10,x*10,x*10,255]);
  const lines=contourLines(im,5,30);
  assert.ok(lines.length>0);assert.equal(lines.length%12,0);assert.ok(lines.every(Number.isFinite));
  assert.equal(contourLines(fixture(10,10,()=>[0,0,0,0]),7).length,0);
  for(let i=0;i<lines.length;i+=12)assert.ok(Math.abs(lines[i]-lines[i+6])<1e-6);
});
test('all palettes return finite, normalized RGB colors',()=>{
  for(const palette of ['source','silver','ember','glacier','acid','negative'])for(const bg of ['paper','ink']){
    const c=paletteColor(.2,.5,1,palette,3,bg);assert.ok(c.every(x=>x>=0&&x<=1&&Number.isFinite(x)));
  }
});
test('binary PLY export encodes coordinates and RGB correctly',()=>{
  const result=makePLY(new Float32Array([1,-2,3]),new Float32Array([1,.5,0]));
  const text=new TextDecoder().decode(result);assert.ok(text.startsWith('ply\nformat binary_little_endian 1.0\nelement vertex 1\n'));
  const offset=text.indexOf('end_header\n')+'end_header\n'.length;
  assert.equal(result.length,offset+15);const view=new DataView(result.buffer,offset);
  assert.equal(view.getFloat32(0,true),1);assert.equal(view.getFloat32(4,true),-2);assert.equal(view.getFloat32(8,true),3);
  assert.deepEqual([...result.slice(offset+12)],[255,128,0]);assert.throws(()=>makePLY([1,2,3],[1]),/Mismatched/);
});

test('sample budget is an upper bound on non-square inputs',()=>{
  const image=fixture(251,97,()=>[170,190,230,255]);
  const result=sampleImage(image,settings({density:3000}));
  assert.ok(result.count>2800 && result.count<=3000);
  assert.ok(result.mesh.every(i=>i<result.count));
});
