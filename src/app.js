import { DEFAULT, MODES, PRESETS, clamp, validateSettings, parsePreset } from './model.js';
import { createSettingsStore } from './settings-store.js';
import { createControlPanel } from './control-panel.js';
import { createRenderer } from './renderer-factory.js';
import { SourceController } from './source-controller.js';
import { ExportController } from './exports.js';
import { CPU_LIMIT } from './image-jobs.js';

const $=id=>document.getElementById(id);
const settings=createSettingsStore(),state=settings.state;
const number=new Intl.NumberFormat('en-US');
const fmt=(n,digits=2)=>Number(n).toFixed(digits);
const is2D=()=>state.mode==='ascii'||state.mode==='cells';
const isGeometry=()=>!is2D()&&state.mode!=='contour';
let renderer,source,exports,toastTimer,activePreset='Original',recovering=false;
const panel=createControlPanel({state,onChange:changeSetting,onMode:selectMode});

const showToast=(message,error=false)=>{
  const t=$('toast');clearTimeout(toastTimer);t.textContent=message;t.classList.toggle('error',error);t.hidden=false;
  toastTimer=setTimeout(()=>t.hidden=true,4200);
};
function showError(message){$('loading-overlay').hidden=true;$('error-message').textContent=message;$('error-overlay').hidden=false;}
function markCustom(){activePreset='Custom';$('preset').value='Custom';}
function refreshUI(){panel.refresh(renderer,activePreset);updateCount(renderer?.data?.count||0);}
function updateCount(count){
  if(!renderer)return;
  let value=number.format(count),label=value+' points';
  if(state.mode==='chromatic'){value=number.format(count*3);label=value+' RGB points';}
  if(state.mode==='mesh'){value=number.format((renderer.data?.mesh.length||0)/2);label=value+' edges';}
  if(state.mode==='contour'){value=number.format(renderer.contourCount/2);label=value+' segments';}
  if(state.mode==='constellation'){value=number.format((renderer.data?.stars.length||0)/2);label=value+' links';}
  if(state.mode==='cells'){value='Raster';label='Voronoi sites';}
  if(state.mode==='ascii'){value='Glyphs';label='ASCII raster';}
  $('metric-count').textContent=label;$('metric-count').dataset.samples=String(count);
  const noContours=state.mode==='contour'&&!renderer.contourCount;
  const noPoints=state.mode!=='contour'&&(is2D()?renderer.hasVisiblePixels===false:count===0);
  $('empty-overlay').hidden=!renderer.image||document.body.dataset.geometryPending==='true'||(!noContours&&!noPoints);
  $('empty-reason').textContent=noContours?'This image has no intensity contours at the selected levels.':state.mask?'Dark or transparent pixels have been excluded.':'The source is fully transparent or has no visible samples.';
  $('unmask-btn').hidden=noContours||!state.mask;
}
function changeSetting(key,value){
  settings.update({[key]:value});markCustom();refreshUI();
  if(['density','threshold','mask','seed','contours'].includes(key))source?.schedule();
  else if(renderer&&!renderer.running&&key==='depth'&&isGeometry())renderer.resetSimulation();
  renderer?.invalidate();
}
function selectMode(mode){
  if(state.mode===mode)return;
  exports?.stop();
  settings.update({mode});markCustom();refreshUI();
  if(renderer){
    if(isGeometry()&&!renderer.running)renderer.resetSimulation();
    renderer.invalidate();
  }
}
function applySettings(next,preset='Custom'){
  next=validateSettings(next);if(renderer?.backend==='cpu')next.density=Math.min(CPU_LIMIT,next.density);
  if(renderer&&next.shader!==state.shader)renderer.setShader(next.shader);
  exports?.stop();
  settings.replace(next);activePreset=preset;
  if(renderer){renderer.time=0;renderer.shock.time=-100;renderer.invalidate();}
  source?.schedule(0);refreshUI();
}
function cameraReset(){
  settings.update(Object.fromEntries(['yaw','pitch','zoom','panX','panY'].map(key=>[key,DEFAULT[key]])));
  markCustom();refreshUI();renderer?.invalidate();
}
async function loadFile(file){
  if(!renderer||!file)return;
  exports.stop();
  try{await source.load('decode',file);}
  finally{$('file-input').value='';}
}
function loadDemo(){if(renderer){exports.stop();source.load('demo');}}
function togglePlay(){
  if(!renderer)return;
  renderer.running=!renderer.running;renderer.invalidate();
  $('play-btn').setAttribute('aria-pressed',String(!renderer.running));
  $('play-text').textContent=renderer.running?'Pause':'Play';$('play-btn').setAttribute('aria-label',renderer.running?'Pause simulation':'Resume simulation');
}
function disperse(){if(isGeometry()){if(renderer&&!renderer.running)togglePlay();changeSetting('scatter',state.scatter>.1?0:1.05);}}
function pulse(center=true){
  if(!renderer||!isGeometry())return;
  if(!renderer.running){showToast('Resume the simulation to emit a pulse.');return;}
  if(center){const old={...renderer.pointer};renderer.setPointer(0,0,false);renderer.shockwave();renderer.pointer=old;}
  else renderer.shockwave();
}
function restart(){
  if(!renderer)return;
  settings.update({scatter:0});renderer.time=0;renderer.shock.time=-100;renderer.resetSimulation();refreshUI();showToast('Simulation restarted.');
}
function exportAction(kind){$('export-dialog').close();exports?.run(kind);}
function setupEvents(){
  $('import-btn').addEventListener('click',()=>$('file-input').click());$('source-drop').addEventListener('click',()=>$('file-input').click());
  $('file-input').addEventListener('change',e=>loadFile(e.target.files[0]));
  $('demo-btn').addEventListener('click',()=>{loadDemo();$('settings-dialog').close();});
  $('settings-btn').addEventListener('click',()=>$('settings-dialog').showModal());
  $('unmask-btn').addEventListener('click',()=>changeSetting('mask',false));
  $('empty-open').addEventListener('click',()=>$('file-input').click());
  $('preset').addEventListener('change',e=>{const name=e.target.value;if(Object.hasOwn(PRESETS,name)){try{applySettings({...DEFAULT,...PRESETS[name]},name);}catch(error){showToast(error.message,true);refreshUI();}}});
  for(const [id,key] of [['grid-check','grid'],['mask-check','mask'],['morph-check','morph'],['additive-check','additive']]){
    $(id).addEventListener('change',e=>changeSetting(key,e.target.checked));
  }
  $('camera-reset').addEventListener('click',cameraReset);
  $('settings-reset').addEventListener('click',()=>{applySettings(DEFAULT,'Original');showToast('Settings restored.');});
  $('play-btn').addEventListener('click',togglePlay);$('scatter-btn').addEventListener('click',disperse);$('shock-btn').addEventListener('click',()=>pulse(true));
  $('restart-btn').addEventListener('click',restart);$('record-btn').addEventListener('click',()=>exports?.toggleRecording());
  $('reload-btn').addEventListener('click',()=>location.reload());
  $('fullscreen-btn').addEventListener('click',async()=>{
    try{if(document.fullscreenElement)await document.exitFullscreen();else await $('viewport').requestFullscreen();}catch{showToast('Fullscreen is unavailable in this browser.',true);}
  });
  $('export-btn').addEventListener('click',()=>$('export-dialog').showModal());
  $('help-btn').addEventListener('click',()=>$('help-dialog').showModal());
  for(const b of document.querySelectorAll('[data-close]'))b.addEventListener('click',()=>$(b.dataset.close).close());
  for(const b of document.querySelectorAll('[data-export]'))b.addEventListener('click',()=>exportAction(b.dataset.export));
  $('load-preset-btn').addEventListener('click',()=>$('preset-input').click());
  $('preset-input').addEventListener('change',async e=>{
    const file=e.target.files[0];if(!file)return;
    try{if(file.size>65536)throw new Error('Preset file exceeds 64 KB.');applySettings(parsePreset(await file.text()));showToast('Preset loaded.');}catch(err){showToast('Preset rejected: '+err.message,true);}finally{e.target.value='';}
  });
  $('shader-btn').addEventListener('click',()=>{$('shader-code').value=state.shader;$('shader-log').textContent='Ready to compile.';$('shader-log').classList.remove('error');$('shader-dialog').showModal();});
  $('shader-example').addEventListener('click',()=>{$('shader-code').value='vec3 customEffect(vec3 p, vec3 base, float time) {\n    p.z += sin(base.x * 14.0 + time * 2.0) * 0.13;\n    p.y += cos(base.y * 9.0 - time) * 0.035;\n    return p;\n}';});
  $('shader-reset').addEventListener('click',()=>{$('shader-code').value=DEFAULT.shader;});
  $('shader-apply').addEventListener('click',()=>{
    const log=$('shader-log');try{
      const code=$('shader-code').value;if(code.length>16000)throw new Error('Shader source exceeds 16 KB.');
      renderer.setShader(code);settings.update({shader:code});markCustom();log.textContent='Compiled successfully. Effect is active.';log.classList.remove('error');showToast('Custom shader applied.');
    }catch(e){log.textContent=e.message;log.classList.add('error');}
  });
  $('shader-code').addEventListener('keydown',e=>{
    if(e.key==='Tab'&&!e.shiftKey){e.preventDefault();e.target.setRangeText('    ',e.target.selectionStart,e.target.selectionEnd,'end');}
  });
  const viewport=$('viewport');
  let drag=null;
  const ndc=e=>{const rect=viewport.getBoundingClientRect();return [(e.clientX-rect.left)/rect.width*2-1,1-(e.clientY-rect.top)/rect.height*2];};
  viewport.addEventListener('pointerdown',e=>{
    if(!renderer||e.button!==0||e.target.closest('button'))return;
    viewport.setPointerCapture(e.pointerId);drag={id:e.pointerId,x:e.clientX,y:e.clientY,startX:e.clientX,startY:e.clientY,moved:false};viewport.classList.add('dragging');renderer.setPointer(...ndc(e),false);
  });
  viewport.addEventListener('pointermove',e=>{
    if(!renderer)return;
    if(drag&&drag.id===e.pointerId){
      const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
      if(Math.hypot(e.clientX-drag.startX,e.clientY-drag.startY)>3)drag.moved=true;
      if(drag.moved){
        if(e.shiftKey||is2D()){
          const box=viewport.getBoundingClientRect();settings.update({panX:clamp(state.panX+dx/box.width*2,-2,2),panY:clamp(state.panY-dy/box.height*2,-2,2)});
        }else{
          settings.update({yaw:(state.yaw+dx*.006)%(Math.PI*2),pitch:clamp(state.pitch+dy*.006,-1.45,1.45)});
        }
        markCustom();panel.update('yaw');panel.update('pitch');renderer.invalidate();
      }
      drag.x=e.clientX;drag.y=e.clientY;
    }else renderer.setPointer(...ndc(e),e.pointerType!=='touch');
  });
  function finish(e,allowPulse){
    if(!drag||drag.id!==e.pointerId)return;
    renderer.setPointer(...ndc(e),e.pointerType!=='touch');
    if(allowPulse&&!drag.moved)pulse(false);
    drag=null;viewport.classList.remove('dragging');
    if(viewport.hasPointerCapture(e.pointerId))viewport.releasePointerCapture(e.pointerId);
  }
  viewport.addEventListener('pointerup',e=>finish(e,true));viewport.addEventListener('pointercancel',e=>finish(e,false));
  viewport.addEventListener('pointerleave',()=>{if(renderer&&!drag){renderer.pointer.active=false;renderer.invalidate();}});
  viewport.addEventListener('dblclick',e=>{if(e.target===viewport||e.target.tagName==='CANVAS'){e.preventDefault();cameraReset();}});
  viewport.addEventListener('wheel',e=>{
    if(!renderer)return;e.preventDefault();settings.update({zoom:clamp(state.zoom*Math.exp(-e.deltaY*.0012),.2,5)});markCustom();panel.update('zoom');renderer.invalidate();
  },{passive:false});
  let dragDepth=0;
  const hasFiles=e=>Array.from(e.dataTransfer?.types||[]).includes('Files');
  document.addEventListener('dragenter',e=>{if(hasFiles(e)){e.preventDefault();dragDepth++;$('drop-overlay').hidden=false;}});
  document.addEventListener('dragover',e=>{if(hasFiles(e)){e.preventDefault();e.dataTransfer.dropEffect='copy';}});
  document.addEventListener('dragleave',e=>{if(hasFiles(e)||dragDepth>0){dragDepth=Math.max(0,dragDepth-1);if(!dragDepth)$('drop-overlay').hidden=true;}});
  document.addEventListener('drop',e=>{
    if(!hasFiles(e))return;e.preventDefault();dragDepth=0;$('drop-overlay').hidden=true;loadFile(e.dataTransfer.files[0]);
  });
  document.addEventListener('paste',e=>{
    if(e.target instanceof Element && e.target.matches('input,textarea,[contenteditable]'))return;
    const image=Array.from(e.clipboardData?.items||[]).find(i=>i.type.startsWith('image/'));
    if(image){e.preventDefault();loadFile(image.getAsFile());}
  });
  document.addEventListener('keydown',e=>{
    if(e.ctrlKey||e.metaKey||e.altKey||(e.target instanceof Element&&e.target.matches('input,textarea,select,[contenteditable]'))||document.querySelector('dialog[open]'))return;
    if(/^[1-9]$/.test(e.key)){selectMode(MODES[Number(e.key)-1].id);e.preventDefault();return;}
    const actions={' ':togglePlay,'d':disperse,'f':()=>pulse(true),'r':restart,'o':()=>$('file-input').click(),'0':cameraReset,'a':()=>$('settings-dialog').showModal(),'?':()=>$('help-dialog').showModal()};
    const fn=actions[e.key.toLowerCase()];if(e.key===' '&&e.target?.tagName==='BUTTON')return;if(fn){e.preventDefault();fn();}
  });
}
panel.build();setupEvents();refreshUI();
const callbacks={
  error:message=>{recovering=false;showError(message);},
  recovering:message=>{
    recovering=true;exports?.stop();$('error-message').textContent=message;$('error-overlay').hidden=false;
    document.body.dataset.context='lost';
  },
  recovered:()=>{
    if(recovering){recovering=false;$('error-overlay').hidden=true;showToast('Graphics recovered. Simulation reset; source and settings preserved.');}
    document.body.dataset.context='ready';refreshUI();
  },
  count:updateCount,
  stats:({fps,frameMs,p95FrameMs,p95CpuMs,time,points,width,height})=>{
    $('metric-fps').textContent=fmt(fps,0)+' fps';$('metric-frame').textContent=fmt(frameMs,1)+' ms';$('metric-time').textContent=fmt(time)+' s';$('view-res').textContent=width+' × '+height;
    $('metric-frame').dataset.p95FrameMs=String(p95FrameMs);$('metric-frame').dataset.p95CpuMs=String(p95CpuMs);
    $('metric-count').dataset.samples=String(points);updateCount(points);
  }
};
try{
  const preference=new URLSearchParams(location.search).get('renderer')||'auto';
  renderer=createRenderer({canvas:$('gl-canvas'),ascii:$('ascii-canvas'),state,callbacks,preference});
  if(renderer.backend==='cpu'){settings.update({density:Math.min(CPU_LIMIT,state.density)});panel.limitDensity(CPU_LIMIT);}
  document.body.dataset.renderer=renderer.backend;document.body.dataset.context='ready';
  source=new SourceController({
    getRenderer:()=>renderer,getSettings:()=>settings.snapshot(),
    onLoading:(loading,message)=>{$('loading-overlay').hidden=!loading;if(message)$('loading-overlay').querySelector('p').textContent=message;},
    onBusy:busy=>{document.body.dataset.geometryPending=String(busy);$('viewport').setAttribute('aria-busy',String(busy));updateCount(renderer.data?.count||0);},
    onError:error=>{if(!renderer.image)showError(error.message);else showToast(error.message,true);},
    onCommit:()=>{updateCount(renderer.data.count);},
    onSource:(asset,canvas)=>{
      const thumb=document.createElement('canvas'),scale=64/Math.max(canvas.width,canvas.height);
      thumb.width=Math.max(1,Math.round(canvas.width*scale));thumb.height=Math.max(1,Math.round(canvas.height*scale));
      thumb.getContext('2d').drawImage(canvas,0,0,thumb.width,thumb.height);
      $('source-preview').src=thumb.toDataURL('image/png');$('source-preview').hidden=false;
      $('source-name').textContent=asset.name;$('source-name').title=asset.name;
      $('source-dimensions').textContent=asset.description;$('source-dimensions').title=asset.description;
      $('error-overlay').hidden=!renderer.lost;
    }
  });
  document.body.dataset.processing=source.backend;
  exports=new ExportController({
    getRenderer:()=>renderer,getSettings:()=>settings.snapshot(),flush:()=>source.flush(),
    onStatus:showToast,canExportPLY:isGeometry,
    onRecording:(recording,seconds)=>{$('record-btn').classList.toggle('recording',recording);$('record-text').textContent=recording?'Stop '+seconds+'s':'Record';}
  });
  refreshUI();loadDemo();
  // The page may be kept alive by the back/forward cache. Dispose only if it
  // is actually leaving; an ordinary navigation must release GPU and worker resources.
  addEventListener('pagehide',event=>{if(!event.persisted){exports.dispose();source.dispose();renderer.dispose();clearTimeout(toastTimer);}});
}catch(error){showError(error.message);console.error(error);}
