import { DEFAULT, MODES, PALETTES, BACKGROUNDS, TOOLS, PRESETS, clamp, validateSettings, parsePreset, presetJSON } from './model.js';
import { makeDemo, decodeUpload } from './demo.js';
import { Renderer } from './renderer.js';
import { CPUCanvasRenderer, CPU_LIMIT } from './cpu-renderer.js';
import { snapValue, scrubValue } from './controls.js';

const $=id=>document.getElementById(id);
const state={...DEFAULT};
const number=new Intl.NumberFormat('en-US');
// Seven distinct visual outputs. Flat, relief and flow are particle treatments.
const particleModes=['particles','relief','flow'];
const outputModes=[['particles','Particles'],['mesh','Mesh'],['contour','Contours'],['constellation','Stars'],['chromatic','Color split'],['cells','Cells'],['ascii','Type']];
const treatmentNames={particles:'Flat',relief:'Relief',flow:'Flow'};
const paletteLabels={source:'Original',silver:'Silver',ember:'Warm',glacier:'Cool',acid:'Acid',negative:'Negative'};
const backgroundLabels={ink:'Black',graphite:'Gray',paper:'White'};
let particleTreatment='particles';
let renderer,sourceRequest=0,toastTimer,rebuiltTimer,contourTimer,recording=null,activePreset='Original';
let demoCanvas=null;
const controls=new Map(),treatmentButtons=new Map(),fieldButtons=new Map(),paletteButtons=new Map(),backgroundButtons=new Map();
const is2D=()=>state.mode==='ascii'||state.mode==='cells';
const isGeometry=()=>!is2D()&&state.mode!=='contour';
const fmt=(n,digits=2)=>Number(n).toFixed(digits);
const showToast=(message,error=false)=>{
  const t=$('toast');clearTimeout(toastTimer);t.textContent=message;t.classList.toggle('error',error);t.hidden=false;
  toastTimer=setTimeout(()=>t.hidden=true,4200);
};
function showError(message){$('loading-overlay').hidden=true;$('error-message').textContent=message;$('error-overlay').hidden=false;}
function button(text,cls,onClick){
  const b=document.createElement('button');b.type='button';b.className=cls;b.textContent=text;b.addEventListener('click',onClick);return b;
}
function markCustom(){activePreset='Custom';$('preset').value='Custom';}
function createRange(parent,key,label,min,max,step,format=v=>fmt(v),displayScale=1){
  const wrapper=document.createElement('div');wrapper.className='control';
  const heading=document.createElement('div');heading.className='control-header';
  const name=document.createElement('label');name.htmlFor='value-'+key;name.textContent=label;
  const value=document.createElement('input');value.type='text';value.inputMode='decimal';value.id='value-'+key;value.className='scrub-value';value.autocomplete='off';value.spellcheck=false;
  value.title='Drag to adjust, click to type, double-click to reset';
  heading.append(name,value);
  const input=document.createElement('input');input.type='range';input.id='setting-'+key;
  input.min=min;input.max=max;input.step=step;input.value=state[key];input.setAttribute('aria-label',label);
  const c={wrapper,input,value,format,min,max,step,parent,label,name,displayScale,scrubbing:false,editing:false};
  const clampValue=raw=>snapValue(raw,c.min,c.max,c.step);
  const apply=raw=>{const n=clampValue(raw);if(n!==null)changeSetting(key,n);};
  let drag=null;
  const userNumber=()=>Number((state[key]*displayScale).toFixed(4)).toString();
  const commit=()=>{
    if(!c.editing)return;
    c.editing=false;
    const text=value.value.trim().replace(/,/g,'');
    const n=Number(text);
    if(text!==''&&Number.isFinite(n))apply(n/displayScale);
    updateControl(key);
  };
  value.addEventListener('focus',()=>{if(!c.scrubbing){c.editing=true;value.value=userNumber();value.select();}});
  value.addEventListener('blur',commit);
  value.addEventListener('keydown',e=>{
    if(e.key==='Enter'){e.preventDefault();commit();value.blur();}
    if(e.key==='Escape'){e.preventDefault();c.editing=false;updateControl(key);value.blur();}
    if(e.key==='ArrowUp'||e.key==='ArrowDown'){
      e.preventDefault();const direction=e.key==='ArrowUp'?1:-1;
      apply(state[key]+direction*c.step*(e.shiftKey?10:1));value.value=userNumber();
    }
  });
  value.addEventListener('pointerdown',e=>{
    if(e.button!==0||value.disabled)return;
    drag={id:e.pointerId,x:e.clientX,start:state[key],moved:false};
    value.setPointerCapture(e.pointerId);
  });
  value.addEventListener('pointermove',e=>{
    if(!drag||drag.id!==e.pointerId)return;
    const dx=e.clientX-drag.x;
    if(!drag.moved&&Math.abs(dx)<4)return;
    drag.moved=true;c.scrubbing=true;c.editing=false;value.classList.add('scrubbing');e.preventDefault();
    apply(scrubValue(drag.start,dx,c.min,c.max,c.step,e.shiftKey));value.value=c.format(state[key]);
  });
  const finish=e=>{
    if(!drag||drag.id!==e.pointerId)return;
    const moved=drag.moved;drag=null;c.scrubbing=false;value.classList.remove('scrubbing');
    if(value.hasPointerCapture(e.pointerId))value.releasePointerCapture(e.pointerId);
    if(moved){c.editing=false;value.blur();updateControl(key);}
    else if(e.type==='pointerup'){value.focus();value.select();}
  };
  value.addEventListener('pointerup',finish);value.addEventListener('pointercancel',finish);
  function reset(e){e.preventDefault();c.editing=false;changeSetting(key,clamp(DEFAULT[key],c.min,c.max));value.blur();updateControl(key);}
  value.addEventListener('dblclick',reset);input.addEventListener('dblclick',reset);
  input.addEventListener('input',()=>changeSetting(key,Number(input.value)));
  wrapper.append(heading,input);$(parent).append(wrapper);controls.set(key,c);
}
const setControl=(key,visible=true,disabled=false)=>{
  const c=controls.get(key);if(!c)return;c.wrapper.hidden=!visible;c.input.disabled=c.value.disabled=disabled;
};
function updateControl(key){
  const c=controls.get(key);if(!c)return;
  c.input.value=state[key];if(!c.editing)c.value.value=c.format(state[key]);
  c.input.style.setProperty('--fill',(clamp((state[key]-c.min)/(c.max-c.min),0,1)*100)+'%');
  c.input.setAttribute('aria-valuetext',c.format(state[key]));
}
function placePrimary(){
  // Move the *same* controls between the tray and the drawer so values,
  // focus and numeric editing cannot diverge.
  const mode=state.mode;
  const primary=mode==='contour'?[['contours','Levels'],['depth','Depth'],['zoom','Zoom']]:
    mode==='cells'?[['cellSize','Cell size'],['exposure','Exposure'],['motion','Motion']]:
    mode==='ascii'?[['asciiSize','Type size'],['exposure','Exposure'],['motion','Motion']]:
    mode==='mesh'?[['density','Detail'],['depth','Depth'],['motion','Motion']]:
    [['density','Detail'],['size','Grain size'],['motion','Motion']];
  const slots=['primary-detail','primary-size','primary-motion'];
  for(const [key,c] of controls){
    const i=primary.findIndex(p=>p[0]===key);
    const parent=$(i===-1?c.parent:slots[i]);
    if(c.wrapper.parentElement!==parent)parent.append(c.wrapper);
    c.name.textContent=i===-1?c.label:primary[i][1];
  }
}
function buildControls(){
  createRange('geometry-controls','density','Detail',3000,450000,1000,v=>number.format(v));
  createRange('geometry-controls','size','Grain size',.5,6,.05,v=>fmt(v,2)+' px');
  createRange('geometry-controls','depth','Depth',0,1.8,.01);
  createRange('geometry-controls','scatter','Dispersal',0,1.6,.01);
  createRange('geometry-controls','threshold','Black cutoff',0,.95,.005,v=>Math.round(v*100)+'%',100);
  createRange('geometry-controls','cellSize','Cell size',6,100,1,v=>v+' px');
  createRange('geometry-controls','asciiSize','Type size',5,28,1,v=>v+' px');
  createRange('geometry-controls','contours','Levels',3,20,1,v=>String(v));
  createRange('physics-controls','strength','Strength',0,12,.1,v=>fmt(v,1));
  createRange('physics-controls','radius','Radius',.04,1.2,.01);
  createRange('physics-controls','motion','Motion',0,2,.01);
  createRange('advanced-controls','spring','Return spring',.1,18,.1,v=>fmt(v,1));
  createRange('advanced-controls','damping','Damping',.1,12,.1,v=>fmt(v,1));
  createRange('advanced-controls','gravity','Gravity',-2,2,.01);
  createRange('advanced-controls','swirl','Swirl',0,2,.01);
  createRange('advanced-controls','speed','Speed',.1,2,.05,v=>fmt(v,1)+'×');
  createRange('advanced-controls','seed','Seed',0,99999,1,v=>String(v));
  createRange('appearance-controls','exposure','Exposure',.2,3,.01,v=>fmt(v)+'×');
  createRange('camera-controls','zoom','Zoom',.2,5,.01,v=>fmt(v)+'×');
  createRange('camera-controls','yaw','Rotation',-Math.PI*2,Math.PI*2,.01,v=>Math.round(v*180/Math.PI)+'°',180/Math.PI);
  createRange('camera-controls','pitch','Tilt',-1.45,1.45,.01,v=>Math.round(v*180/Math.PI)+'°',180/Math.PI);
  for(const [id,label] of outputModes){const o=document.createElement('option');o.value=id;o.textContent=label;$('mode-list').append(o);}
  $('mode-list').addEventListener('change',e=>selectMode(e.target.value==='particles'?particleTreatment:e.target.value));
  for(const id of particleModes){
    const b=button(treatmentNames[id],'text-option',()=>selectMode(id));b.title=MODES.find(m=>m.id===id).info;
    $('treatment-list').append(b);treatmentButtons.set(id,b);
  }
  for(const tool of TOOLS){
    const b=button(tool[0].toUpperCase()+tool.slice(1),'text-option',()=>changeSetting('tool',tool));$('field-tools').append(b);fieldButtons.set(tool,b);
  }
  for(const p of PALETTES){const b=button(paletteLabels[p],'text-option',()=>changeSetting('palette',p));$('palette-list').append(b);paletteButtons.set(p,b);}
  for(const name of Object.keys(BACKGROUNDS)){const b=button(backgroundLabels[name],'text-option',()=>changeSetting('background',name));$('background-list').append(b);backgroundButtons.set(name,b);}
  // Retain the underlying presets for imported files; expose just four
  // substantially distinct looks, not a long theme gallery.
  for(const name of ['Custom','Original','Silver study','Solar drift','Topographic ink']){
    const o=document.createElement('option');o.value=name;o.textContent=name;if(name==='Custom')o.disabled=true;$('preset').append(o);
  }
}
function toggleActive(map,selected){for(const [key,b] of map){b.classList.toggle('active',key===selected);b.setAttribute('aria-pressed',String(key===selected));}}
function refreshUI(){
  if(particleModes.includes(state.mode))particleTreatment=state.mode;
  const particles=particleModes.includes(state.mode);
  $('mode-list').value=particles?'particles':state.mode;
  $('mode-list').options[0].textContent=particleTreatment!=='particles'?treatmentNames[particleTreatment]:'Particles';
  $('particle-treatment').hidden=!particles;
  toggleActive(treatmentButtons,particleTreatment);toggleActive(fieldButtons,state.tool);toggleActive(paletteButtons,state.palette);toggleActive(backgroundButtons,state.background);
  $('render-label').textContent=renderer?.backend==='cpu'?'Canvas 2D (software)':state.mode==='ascii'?'Canvas 2D':'WebGL 2';
  $('backend-note').hidden=renderer?.backend!=='cpu';
  $('preset').value=activePreset;
  $('grid-check').checked=state.grid;$('mask-check').checked=state.mask;$('morph-check').checked=state.morph;$('morph-check').disabled=!isGeometry();$('additive-check').checked=state.additive;
  $('mask-check').disabled=state.mode==='contour';$('additive-check').disabled=is2D()||state.background==='paper';
  setControl('density',isGeometry());setControl('size',isGeometry()&&state.mode!=='mesh');setControl('depth',!is2D());setControl('scatter',isGeometry());
  setControl('threshold',state.mode!=='contour',!state.mask);setControl('cellSize',state.mode==='cells');setControl('asciiSize',state.mode==='ascii');setControl('contours',state.mode==='contour');
  for(const key of ['spring','damping','gravity','swirl'])setControl(key,true,!isGeometry());
  for(const key of ['strength','radius','motion'])setControl(key,true,state.mode==='contour');
  setControl('seed',true,state.mode==='ascii'||state.mode==='contour');setControl('yaw',true,is2D());setControl('pitch',true,is2D());
  for(const b of fieldButtons.values())b.disabled=state.mode==='contour';
  $('shock-btn').disabled=!isGeometry();$('scatter-btn').disabled=!isGeometry();
  $('shader-btn').disabled=is2D()||renderer?.backend==='cpu';
  $('shader-btn').title=renderer?.backend==='cpu'?'Custom GLSL requires WebGL 2':'Edit vertex shader';
  $('scatter-btn').classList.toggle('active',state.scatter>.1);$('scatter-btn').textContent=state.scatter>.1?'Reassemble':'Disperse';
  document.querySelector('[data-export="ply"]').disabled=!isGeometry();
  placePrimary();for(const key of controls.keys())updateControl(key);
  updateCount(renderer?.data?.count||0);
}
function updateCount(count){
  if(!renderer)return;
  let value=number.format(count),label=value+' points';
  if(state.mode==='chromatic'){value=number.format(count*3);label=value+' RGB points';}
  if(state.mode==='mesh'){value=number.format((renderer.data?.mesh.length||0)/2);label=value+' edges';}
  if(state.mode==='contour'){value=number.format(renderer.contourCount/2);label=value+' segments';}
  if(state.mode==='constellation'){value=number.format((renderer.data?.stars.length||0)/2);label=value+' links';}
  if(state.mode==='cells'){value='Raster';label='Voronoi sites';}
  if(state.mode==='ascii'){value='Glyphs';label='ASCII raster';}
  $('metric-count').textContent=label;
  const noContours=state.mode==='contour'&&!renderer.contourCount;
  const noPoints=state.mode!=='contour'&&count===0;
  $('empty-overlay').hidden=!renderer.image||(!noContours&&!noPoints);
  $('empty-reason').textContent=noContours?'This image has no intensity contours at the selected levels.':state.mask?'Dark or transparent pixels have been excluded.':'The source is fully transparent or has no visible samples.';
  $('unmask-btn').hidden=noContours||!state.mask;
}
function rebuildNow(){
  clearTimeout(rebuiltTimer);rebuiltTimer=null;
  renderer?.rebuild();
}
function scheduleRebuild(){clearTimeout(rebuiltTimer);rebuiltTimer=setTimeout(rebuildNow,180);}
function scheduleContours(){clearTimeout(contourTimer);contourTimer=setTimeout(()=>{renderer?.rebuildContours();updateCount(renderer?.data?.count||0);},180);}
function changeSetting(key,value){
  state[key]=value;markCustom();refreshUI();
  if(['density','threshold','mask','seed'].includes(key))scheduleRebuild();
  if(key==='contours')scheduleContours();
  if(renderer&&!renderer.running&&key==='depth'&&isGeometry()){renderer.rebuild();}
  if(renderer)renderer.needAscii=true;
}
function selectMode(mode){
  if(state.mode===mode)return;
  if(recording)stopRecording();
  state.mode=mode;markCustom();refreshUI();
  if(renderer){
    renderer.needAscii=true;
    if(mode==='contour'){renderer.rebuildContours();updateCount(renderer.data?.count||0);}
    if(isGeometry()&&!renderer.running)renderer.rebuild();
  }
}
function applySettings(next,preset='Custom'){
  next=validateSettings(next);if(renderer?.backend==='cpu')next.density=Math.min(CPU_LIMIT,next.density);
  if(renderer && next.shader!==state.shader)renderer.setShader(next.shader);
  if(recording)stopRecording();
  Object.assign(state,next);activePreset=preset;
  if(renderer){renderer.time=0;renderer.shock.time=-100;rebuildNow();renderer.rebuildContours();renderer.needAscii=true;}
  refreshUI();
}
function cameraReset(){
  for(const k of ['yaw','pitch','zoom','panX','panY'])state[k]=DEFAULT[k];
  markCustom();refreshUI();if(renderer)renderer.needAscii=true;
}
function setSource(canvas,name,description){
  if(recording)stopRecording();
  clearTimeout(rebuiltTimer);rebuiltTimer=null;clearTimeout(contourTimer);
  renderer.setImage(canvas,state.morph&&isGeometry());renderer.time=0;renderer.shock.time=-100;
  $('source-preview').src=canvas.toDataURL('image/png');$('source-preview').hidden=false;$('source-name').textContent=name;
  $('source-name').title=name;$('source-dimensions').textContent=description;$('source-dimensions').title=description;
  $('loading-overlay').hidden=true;updateCount(renderer.data.count);
}
async function loadFile(file){
  if(!renderer||!file)return;
  const token=++sourceRequest;
  $('loading-overlay').hidden=false;$('loading-overlay').querySelector('p').textContent='Reading the source locally.';
  try{
    const result=await decodeUpload(file);
    if(token!==sourceRequest)return;
    setSource(result.canvas,result.name,result.originalWidth+' × '+result.originalHeight);
    
  }catch(e){if(token===sourceRequest){$('loading-overlay').hidden=true;showToast(e.message,true);}}
  finally{$('file-input').value='';}
}
function loadDemo(){
  if(!renderer)return;
  sourceRequest++;
  if(!demoCanvas)demoCanvas=makeDemo();
  setSource(demoCanvas,'Torus knot',demoCanvas.width+' × '+demoCanvas.height+' · procedural');
}
function togglePlay(){
  if(!renderer)return;
  renderer.running=!renderer.running;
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
  state.scatter=0;renderer.time=0;renderer.shock.time=-100;rebuildNow();renderer.needAscii=true;refreshUI();showToast('Simulation restarted.');
}
function download(blob,filename){
  const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function baseName(){return 'pointform-'+state.mode+'-'+new Date().toISOString().replace(/[:.]/g,'-').slice(0,19);}
function png(scale){
  if(!renderer)return;
  if(scale>1&&recording){showToast('Stop recording before exporting at 2× resolution.',true);return;}
  renderer.capturePNG(scale).then(blob=>{download(blob,baseName()+'.png');showToast('PNG exported.');}).catch(e=>showToast(e.message,true));
}
function recordSupported(){
  return typeof MediaRecorder!=='undefined'&&typeof HTMLCanvasElement.prototype.captureStream==='function'&&['video/webm;codecs=vp9','video/webm;codecs=vp8','video/webm'].some(t=>MediaRecorder.isTypeSupported(t));
}
function startRecording(){
  if(!renderer)return;
  if(recording){stopRecording();return;}
  if(!recordSupported()){showToast('This browser does not support WebM recording.',true);return;}
  try{
    const stream=renderer.activeCanvas().captureStream(30);
    const mimeType=['video/webm;codecs=vp9','video/webm;codecs=vp8','video/webm'].find(t=>MediaRecorder.isTypeSupported(t));
    const rec=new MediaRecorder(stream,{mimeType,videoBitsPerSecond:8000000});
    const chunks=[],name=baseName();const start=performance.now();
    const session={rec,stream,timer:null,tick:null};
    rec.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
    rec.onstop=()=>{
      clearTimeout(session.timer);clearInterval(session.tick);stream.getTracks().forEach(t=>t.stop());
      if(recording===session)recording=null;
      $('record-btn').classList.remove('recording');$('record-text').textContent='Record';
      if(chunks.length){download(new Blob(chunks,{type:'video/webm'}),name+'.webm');showToast('WebM exported.');}
      else showToast('No video frames were captured.',true);
    };
    rec.onerror=()=>{showToast('Video recording failed.',true);stopRecording();};
    rec.start(250);recording=session;session.timer=setTimeout(stopRecording,20000);
    session.tick=setInterval(()=>{$('record-text').textContent='Stop '+Math.floor((performance.now()-start)/1000)+'s';},250);
    $('record-btn').classList.add('recording');$('record-text').textContent='Stop 0s';
    showToast('Recording silent WebM. Click Stop when finished.');
  }catch(e){showToast('Could not start recording: '+e.message,true);}
}
function stopRecording(){if(recording?.rec.state!=='inactive'&&recording)recording.rec.stop();}
function exportAction(kind){
  if(!renderer)return;
  $('export-dialog').close();
  try{
    if(kind==='png')png(1);
    if(kind==='png2')png(2);
    if(kind==='video')startRecording();
    if(kind==='ply'){if(!isGeometry())return;rebuildIfPending();download(new Blob([renderer.exportPLY()],{type:'application/octet-stream'}),baseName()+'.ply');showToast('Binary PLY point cloud exported.');}
    if(kind==='json'){download(new Blob([presetJSON(state)],{type:'application/json'}),baseName()+'.json');showToast('Preset exported.');}
  }catch(e){showToast(e.message,true);}
}
function rebuildIfPending(){if(rebuiltTimer)rebuildNow();}
function setupEvents(){
  $('import-btn').addEventListener('click',()=>$('file-input').click());$('source-drop').addEventListener('click',()=>$('file-input').click());
  $('file-input').addEventListener('change',e=>loadFile(e.target.files[0]));
  $('demo-btn').addEventListener('click',()=>{loadDemo();$('settings-dialog').close();});
  $('settings-btn').addEventListener('click',()=>$('settings-dialog').showModal());
  $('unmask-btn').addEventListener('click',()=>changeSetting('mask',false));
  $('empty-open').addEventListener('click',()=>$('file-input').click());
  $('preset').addEventListener('change',e=>{const name=e.target.value;if(Object.hasOwn(PRESETS,name))applySettings({...DEFAULT,...PRESETS[name]},name);});
  for(const [id,key] of [['grid-check','grid'],['mask-check','mask'],['morph-check','morph'],['additive-check','additive']]){
    $(id).addEventListener('change',e=>changeSetting(key,e.target.checked));
  }
  $('camera-reset').addEventListener('click',cameraReset);
  $('settings-reset').addEventListener('click',()=>{applySettings(DEFAULT,'Original');showToast('Settings restored.');});
  $('play-btn').addEventListener('click',togglePlay);$('scatter-btn').addEventListener('click',disperse);$('shock-btn').addEventListener('click',()=>pulse(true));
  $('restart-btn').addEventListener('click',restart);$('record-btn').addEventListener('click',startRecording);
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
      renderer.setShader(code);state.shader=code;markCustom();log.textContent='Compiled successfully. Effect is active.';log.classList.remove('error');showToast('Custom shader applied.');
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
          const box=viewport.getBoundingClientRect();state.panX=clamp(state.panX+dx/box.width*2,-2,2);state.panY=clamp(state.panY-dy/box.height*2,-2,2);
        }else{
          state.yaw=(state.yaw+dx*.006)%(Math.PI*2);state.pitch=clamp(state.pitch+dy*.006,-1.45,1.45);
        }
        markCustom();updateControl('yaw');updateControl('pitch');renderer.needAscii=true;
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
  viewport.addEventListener('pointerleave',()=>{if(renderer&&!drag)renderer.pointer.active=false;});
  viewport.addEventListener('dblclick',e=>{if(e.target===viewport||e.target.tagName==='CANVAS'){e.preventDefault();cameraReset();}});
  viewport.addEventListener('wheel',e=>{
    if(!renderer)return;e.preventDefault();state.zoom=clamp(state.zoom*Math.exp(-e.deltaY*.0012),.2,5);markCustom();updateControl('zoom');renderer.needAscii=true;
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
buildControls();setupEvents();refreshUI();
const callbacks={
  error:showError,count:updateCount,
  stats:({fps,frameMs,time,points,width,height})=>{
    $('metric-fps').textContent=fmt(fps,0)+' fps';$('metric-frame').textContent=fmt(frameMs,1)+' ms';$('metric-time').textContent=fmt(time)+' s';$('view-res').textContent=width+' × '+height;updateCount(points);
  }
};
try{
  try{renderer=new Renderer($('gl-canvas'),$('ascii-canvas'),state,callbacks);}
  catch(gpuError){
    console.info('Pointform: using software rendering.',gpuError.message);
    renderer=new CPUCanvasRenderer($('gl-canvas'),$('ascii-canvas'),state,callbacks);
    const control=controls.get('density');control.max=CPU_LIMIT;control.input.max=CPU_LIMIT;state.density=Math.min(CPU_LIMIT,state.density);
  }
  refreshUI();
  requestAnimationFrame(()=>{try{loadDemo();}catch(e){showError(e.message);console.error(e);}});
}catch(e){showError(e.message);console.error(e);}
