import { DEFAULT, MODES, PALETTES, BACKGROUNDS, TOOLS, clamp } from './model.js';
import { snapValue, scrubValue } from './controls.js';

const $=id=>document.getElementById(id);
const number=new Intl.NumberFormat('en-US');
const fmt=(n,digits=2)=>Number(n).toFixed(digits);
const particleModes=['particles','relief','flow'];
const outputModes=[['particles','Particles'],['mesh','Mesh'],['contour','Contours'],['constellation','Stars'],['chromatic','Color split'],['cells','Cells'],['ascii','Type']];
const treatmentNames={particles:'Flat',relief:'Relief',flow:'Flow'};
const paletteLabels={source:'Original',silver:'Silver',ember:'Warm',glacier:'Cool',acid:'Acid',negative:'Negative'};
const backgroundLabels={ink:'Black',graphite:'Gray',paper:'White'};

/** Owns the DOM controls, not settings, rendering or source lifetime. */
export function createControlPanel({state,onChange,onMode}){
  let particleTreatment='particles';
  const controls=new Map(),treatmentButtons=new Map(),fieldButtons=new Map(),paletteButtons=new Map(),backgroundButtons=new Map();
  const is2D=()=>state.mode==='ascii'||state.mode==='cells';
  const isGeometry=()=>!is2D()&&state.mode!=='contour';
  function button(text,cls,onClick){
    const b=document.createElement('button');b.type='button';b.className=cls;b.textContent=text;b.addEventListener('click',onClick);return b;
  }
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
    const apply=raw=>{const n=clampValue(raw);if(n!==null)onChange(key,n);};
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
    function reset(e){e.preventDefault();c.editing=false;onChange(key,clamp(DEFAULT[key],c.min,c.max));value.blur();updateControl(key);}
    value.addEventListener('dblclick',reset);input.addEventListener('dblclick',reset);
    input.addEventListener('input',()=>onChange(key,Number(input.value)));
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
    $('mode-list').addEventListener('change',e=>onMode(e.target.value==='particles'?particleTreatment:e.target.value));
    for(const id of particleModes){
      const b=button(treatmentNames[id],'text-option',()=>onMode(id));b.title=MODES.find(m=>m.id===id).info;
      $('treatment-list').append(b);treatmentButtons.set(id,b);
    }
    for(const tool of TOOLS){
      const b=button(tool[0].toUpperCase()+tool.slice(1),'text-option',()=>onChange('tool',tool));$('field-tools').append(b);fieldButtons.set(tool,b);
    }
    for(const p of PALETTES){const b=button(paletteLabels[p],'text-option',()=>onChange('palette',p));$('palette-list').append(b);paletteButtons.set(p,b);}
    for(const name of Object.keys(BACKGROUNDS)){const b=button(backgroundLabels[name],'text-option',()=>onChange('background',name));$('background-list').append(b);backgroundButtons.set(name,b);}
    // Retain the underlying presets for imported files; expose just four
    // substantially distinct looks, not a long theme gallery.
    for(const name of ['Custom','Original','Silver study','Solar drift','Topographic ink']){
      const o=document.createElement('option');o.value=name;o.textContent=name;if(name==='Custom')o.disabled=true;$('preset').append(o);
    }
  }
  function toggleActive(map,selected){for(const [key,b] of map){b.classList.toggle('active',key===selected);b.setAttribute('aria-pressed',String(key===selected));}}
  function refresh(renderer,activePreset){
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
  }

  return {
    build:buildControls,refresh,update:updateControl,
    limitDensity(max){const c=controls.get('density');c.max=max;c.input.max=max;updateControl('density');}
  };
}
