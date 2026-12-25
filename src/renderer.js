import { DEFAULT, PALETTES, BACKGROUNDS, TOOLS, paletteColor, makePLY } from './model.js';
import { initialPositions, frameSubsteps } from './simulation-spec.js';
import { setPointer, drawASCII, FrameMetrics } from './renderer-common.js';
import { simulationVertex, emptyFragment, renderVertex, renderFragment, screenVertex, backdropFragment, cellsFragment } from './shaders.js';

function compile(gl,type,source){
  const s=gl.createShader(type);gl.shaderSource(s,source);gl.compileShader(s);
  if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)){const error=gl.getShaderInfoLog(s);gl.deleteShader(s);throw new Error(error||'Shader compilation failed');}
  return s;
}
function program(gl,vert,frag,feedback=null){
  const v=compile(gl,gl.VERTEX_SHADER,vert);let f,p;
  try{
    f=compile(gl,gl.FRAGMENT_SHADER,frag);p=gl.createProgram();gl.attachShader(p,v);gl.attachShader(p,f);
    if(feedback)gl.transformFeedbackVaryings(p,feedback,gl.INTERLEAVED_ATTRIBS);
    gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(p)||'Program link failed');
    return {p,uniforms:new Map()};
  }catch(e){if(p)gl.deleteProgram(p);throw e;}finally{gl.deleteShader(v);if(f)gl.deleteShader(f);}
}
function uniforms(gl,prog,values){
  gl.useProgram(prog.p);
  for(const [name,value] of Object.entries(values)){
    if(!prog.uniforms.has(name))prog.uniforms.set(name,gl.getUniformLocation(prog.p,name));
    const loc=prog.uniforms.get(name);if(loc===null)continue;
    if(typeof value==='boolean')gl.uniform1i(loc,+value);
    else if(Array.isArray(value)){
      if(value.length===2)gl.uniform2f(loc,...value);
      else if(value.length===3)gl.uniform3f(loc,...value);
    }else if(typeof value==='object')gl.uniform1i(loc,value.i);
    else gl.uniform1f(loc,value);
  }
}
const int=i=>({i});
const modeIndex={particles:0,relief:1,flow:2,mesh:3,contour:4,constellation:5,chromatic:6,cells:7,ascii:8};
const colors=hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255);
function buffer(gl,data,target=gl.ARRAY_BUFFER,usage=gl.STATIC_DRAW){
  const b=gl.createBuffer();gl.bindBuffer(target,b);gl.bufferData(target,data,usage);gl.bindBuffer(target,null);return b;
}
const attribute=(gl,loc,size,stride,offset)=>{gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,size,gl.FLOAT,false,stride,offset);};

export class Renderer {
  constructor(canvas, ascii, state, callbacks={}){
    this.backend="webgl";this.canvas=canvas;this.ascii=ascii;this.state=state;this.callbacks=callbacks;
    this.gl=canvas.getContext('webgl2',{alpha:false,antialias:false,preserveDrawingBuffer:true,powerPreference:'high-performance'});
    if(!this.gl)throw new Error('WebGL 2 is unavailable. Enable hardware acceleration or use a recent Chromium/Firefox browser.');
    this.ctx=ascii.getContext('2d');
    this.time=0;this.last=performance.now();this.running=true;this.pointer={active:false,x:0,y:0};this.shock={x:0,y:0,time:-100};
    this.metrics=new FrameMetrics(this.last);this.contourCount=0;this.shaderCode=state.shader;
    this.image=null;this.data=null;this.sourceCanvas=null;this.contours=null;this.dpr=1;this.needAscii=true;this.dirty=true;
    this.lost=false;this.disposed=false;this.contextEpoch=0;
    try { this.initializeGL(); } catch(error) { this.releaseGL();throw error; }
    this.onContextLost=e=>{
      e.preventDefault();this.lost=true;this.contextEpoch++;
      this.callbacks.recovering?.('Graphics context lost. Waiting for the browser to restore it.');
    };
    this.onContextRestored=()=>{
      if(this.disposed)return;
      try {
        // Old handles no longer exist after restoration. Re-create from the
        // last committed CPU-side source, geometry and successful shader.
        this.buffers=null;this.vaos=null;this.baseBuffer=null;this.meshBuffer=null;this.starBuffer=null;
        this.contourVAO=null;this.contourBuffer=null;
        this.initializeGL();this.lost=false;
        if(this.sourceCanvas)this.uploadTexture();
        if(this.data)this.uploadGeometry();
        if(this.contours)this.uploadContours();
        this.shock.time=-100;this.last=performance.now();this.metrics.reset(this.last);this.invalidate();
        this.callbacks.recovered?.();
      }catch(error){
        this.lost=true;this.callbacks.error?.('Graphics recovery failed: '+error.message+'. Reload to retry.');
      }
    };
    canvas.addEventListener('webglcontextlost',this.onContextLost);
    canvas.addEventListener('webglcontextrestored',this.onContextRestored);
    this.frame=this.frame.bind(this);this.raf=requestAnimationFrame(this.frame);
  }

  initializeGL(){
    const gl=this.gl;
    this.simProgram=program(gl,simulationVertex,emptyFragment,['nextPosition','nextVelocity']);
    this.drawProgram=program(gl,renderVertex(this.shaderCode),renderFragment);
    this.backdropProgram=program(gl,screenVertex,backdropFragment);
    this.cellsProgram=program(gl,screenVertex,cellsFragment);
    this.screenVAO=gl.createVertexArray();this.feedback=gl.createTransformFeedback();this.tex=gl.createTexture();
    this.simIndex=0;
    gl.viewport(0,0,this.canvas.width,this.canvas.height);
  }

  invalidate(){this.needAscii=true;this.dirty=true;}
  setShader(code){
    if(this.lost)throw new Error('Wait for the graphics context to recover.');
    // Compile before replacing the active program; invalid edits are non-destructive.
    const next=program(this.gl,renderVertex(code),renderFragment);
    this.gl.deleteProgram(this.drawProgram.p);this.drawProgram=next;this.shaderCode=code;this.invalidate();
  }

  readPositions(){
    if(this.lost||!this.data?.count||!this.buffers)return null;
    const gl=this.gl,result=new Float32Array(this.data.count*6);
    gl.bindBuffer(gl.ARRAY_BUFFER,this.buffers[this.simIndex]);
    gl.getBufferSubData(gl.ARRAY_BUFFER,0,result);gl.bindBuffer(gl.ARRAY_BUFFER,null);
    return result;
  }

  setPreparedImage(source,image,data,contours,morph=false){
    const previous=morph&&this.running?this.readPositions():null;
    this.sourceCanvas=source;this.image=image;this.data=data;this.contours=contours;this.contourCount=contours.length/6;
    if(!this.lost){this.uploadTexture();this.uploadGeometry(previous);this.uploadContours();}
    this.invalidate();this.callbacks.count?.(data.count);
  }

  replaceGeometry(data,contours){
    this.data=data;this.contours=contours;this.contourCount=contours.length/6;
    if(!this.lost){this.uploadGeometry();this.uploadContours();}
    this.invalidate();this.callbacks.count?.(data.count);
  }

  resetSimulation(){
    if(this.data&&!this.lost)this.uploadGeometry();
    this.invalidate();
  }

  uploadTexture(){
    const gl=this.gl;gl.bindTexture(gl.TEXTURE_2D,this.tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,this.sourceCanvas);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D,null);
  }

  freeParticles(){
    const gl=this.gl;
    for(const b of [this.baseBuffer,...(this.buffers||[]),this.meshBuffer,this.starBuffer])if(b)gl.deleteBuffer(b);
    for(const vao of this.vaos||[])gl.deleteVertexArray(vao);
    this.baseBuffer=this.buffers=this.meshBuffer=this.starBuffer=this.vaos=null;
  }

  uploadGeometry(previous=null){
    if(!this.data)return;
    const gl=this.gl;this.freeParticles();
    const {points,mesh,stars}=this.data;
    const initial=initialPositions(points,this.state,previous);
    this.baseBuffer=buffer(gl,points);
    this.buffers=[buffer(gl,initial,gl.ARRAY_BUFFER,gl.DYNAMIC_COPY),buffer(gl,initial,gl.ARRAY_BUFFER,gl.DYNAMIC_COPY)];
    this.meshBuffer=buffer(gl,mesh,gl.ELEMENT_ARRAY_BUFFER);this.starBuffer=buffer(gl,stars,gl.ELEMENT_ARRAY_BUFFER);
    this.vaos=this.buffers.map(b=>{
      const vao=gl.createVertexArray();gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER,this.baseBuffer);attribute(gl,0,3,24,0);attribute(gl,1,3,24,12);
      gl.bindBuffer(gl.ARRAY_BUFFER,b);attribute(gl,2,3,24,0);attribute(gl,3,3,24,12);
      gl.bindVertexArray(null);return vao;
    });
    gl.bindBuffer(gl.ARRAY_BUFFER,null);this.simIndex=0;
  }

  uploadContours(){
    const gl=this.gl;
    if(this.contourVAO)gl.deleteVertexArray(this.contourVAO);
    if(this.contourBuffer)gl.deleteBuffer(this.contourBuffer);
    this.contourBuffer=buffer(gl,this.contours);this.contourVAO=gl.createVertexArray();
    gl.bindVertexArray(this.contourVAO);gl.bindBuffer(gl.ARRAY_BUFFER,this.contourBuffer);attribute(gl,0,3,24,0);attribute(gl,1,3,24,12);gl.bindVertexArray(null);gl.bindBuffer(gl.ARRAY_BUFFER,null);
  }

  releaseGL(){
    if(!this.gl||this.lost)return;
    const gl=this.gl;this.freeParticles();
    if(this.contourBuffer)gl.deleteBuffer(this.contourBuffer);
    if(this.contourVAO)gl.deleteVertexArray(this.contourVAO);
    if(this.screenVAO)gl.deleteVertexArray(this.screenVAO);
    if(this.feedback)gl.deleteTransformFeedback(this.feedback);
    if(this.tex)gl.deleteTexture(this.tex);
    for(const program of [this.simProgram,this.drawProgram,this.backdropProgram,this.cellsProgram])if(program)gl.deleteProgram(program.p);
  }

  dispose(){
    if(this.disposed)return;this.disposed=true;cancelAnimationFrame(this.raf);
    this.canvas.removeEventListener('webglcontextlost',this.onContextLost);
    this.canvas.removeEventListener('webglcontextrestored',this.onContextRestored);
    this.releaseGL();
  }

  resize(){
    const rect=this.canvas.parentElement.getBoundingClientRect();
    const dpr=Math.min(devicePixelRatio||1,2);
    const w=Math.max(1,Math.round(rect.width*dpr)),h=Math.max(1,Math.round(rect.height*dpr));
    if(w!==this.canvas.width||h!==this.canvas.height){
      this.canvas.width=this.ascii.width=w;this.canvas.height=this.ascii.height=h;
      this.gl.viewport(0,0,w,h);this.invalidate();
    }
    this.dpr=dpr;
  }
  setPointer(...args){ setPointer.apply(this,args);if(!this.running&&this.state.mode==='ascii'||!this.running&&this.state.mode==='cells')this.invalidate(); }
  shockwave(){this.shock={x:this.pointer.x,y:this.pointer.y,time:this.time};}
  simulate(dt){
    const gl=this.gl,s=this.state;
    if(!this.data?.count||!this.buffers)return;
    const out=1-this.simIndex;
    uniforms(gl,this.simProgram,{
      u_dt:dt,u_time:this.time,u_depth:s.depth,u_motion:s.motion,u_scatter:s.scatter,u_spring:s.spring,
      u_damping:s.damping,u_gravity:s.gravity,u_swirl:s.swirl,u_strength:s.strength,u_radius:s.radius,
      u_shockAge:this.time-this.shock.time,u_seed:s.seed%100000,u_tool:int(TOOLS.indexOf(s.tool)),
      u_mode:int(modeIndex[s.mode]),u_pointer:[this.pointer.x,this.pointer.y],u_shock:[this.shock.x,this.shock.y],
      u_pointerActive:this.pointer.active
    });
    gl.bindVertexArray(this.vaos[this.simIndex]);gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK,this.feedback);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER,0,this.buffers[out]);
    gl.enable(gl.RASTERIZER_DISCARD);gl.beginTransformFeedback(gl.POINTS);gl.drawArrays(gl.POINTS,0,this.data.count);
    gl.endTransformFeedback();gl.disable(gl.RASTERIZER_DISCARD);gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK,null);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER,0,null);gl.bindVertexArray(null);
    this.simIndex=out;
  }
  draw(){
    const gl=this.gl,s=this.state,w=this.canvas.width,h=this.canvas.height;
    const paper=s.background==='paper';
    gl.disable(gl.BLEND);gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(this.screenVAO);
    uniforms(gl,this.backdropProgram,{u_background:colors(BACKGROUNDS[s.background]),u_resolution:[w,h],u_dpr:this.dpr,u_grid:s.grid});
    gl.drawArrays(gl.TRIANGLES,0,3);gl.bindVertexArray(null);
    if(!this.image)return;
    if(s.mode==='cells'){
      gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,this.tex);gl.bindVertexArray(this.screenVAO);
      gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);
      const max=Math.max(this.image.width,this.image.height);
      uniforms(gl,this.cellsProgram,{
        u_source:int(0),u_resolution:[w,h],u_imageAspect:[this.image.width/max,this.image.height/max],
        u_pan:[s.panX,s.panY],u_zoom:s.zoom,u_cellSize:s.cellSize,u_dpr:this.dpr,
        u_time:this.time,u_seed:s.seed%100000,u_threshold:s.threshold,u_mask:s.mask,
        u_motion:s.motion,u_exposure:s.exposure,u_palette:int(PALETTES.indexOf(s.palette)),u_paper:paper,
        u_pointer:[this.pointer.x,this.pointer.y],u_pointerActive:this.pointer.active,u_radius:s.radius,u_strength:s.strength,u_tool:int(TOOLS.indexOf(s.tool))
      });
      gl.drawArrays(gl.TRIANGLES,0,3);gl.bindTexture(gl.TEXTURE_2D,null);gl.bindVertexArray(null);return;
    }
    if(s.mode==='ascii')return;
    const lines=s.mode==='mesh'||s.mode==='contour'||s.mode==='constellation';
    const drawAttrs={
      u_time:this.time,u_size:s.size,u_depth:s.depth,u_motion:s.motion,u_zoom:s.zoom,u_yaw:s.yaw,u_pitch:s.pitch,
      u_pan:[s.panX,s.panY],u_aspect:w/h,u_dpr:this.dpr,u_mode:int(modeIndex[s.mode]),u_palette:int(PALETTES.indexOf(s.palette)),
      u_exposure:s.exposure,u_paper:paper,u_lines:lines,u_static:s.mode==='contour'
    };
    gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,s.additive&&!paper?gl.ONE:gl.ONE_MINUS_SRC_ALPHA);
    uniforms(gl,this.drawProgram,drawAttrs);
    if(s.mode==='contour'){
      gl.bindVertexArray(this.contourVAO);gl.drawArrays(gl.LINES,0,this.contourCount);
    } else if(this.data?.count){
      gl.bindVertexArray(this.vaos[this.simIndex]);
      if(s.mode==='mesh'||s.mode==='constellation'){
        const isMesh=s.mode==='mesh';
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,isMesh?this.meshBuffer:this.starBuffer);
        gl.drawElements(gl.LINES,isMesh?this.data.mesh.length:this.data.stars.length,gl.UNSIGNED_INT,0);
        if(!isMesh){
          uniforms(gl,this.drawProgram,{u_lines:false});gl.drawArrays(gl.POINTS,0,this.data.count);
        }
      }else if(s.mode==='chromatic')gl.drawArraysInstanced(gl.POINTS,0,this.data.count,3);
      else gl.drawArrays(gl.POINTS,0,this.data.count);
    }
    gl.bindVertexArray(null);
  }
  drawASCII(){ return drawASCII.call(this); }
  frame(now){
    if(this.disposed)return;
    this.raf=requestAnimationFrame(this.frame);
    const dt=(now-this.last)/1000;this.last=now;
    if(this.lost||this.captureActive)return;
    this.resize();
    const asciiMode=this.state.mode==='ascii';
    this.canvas.hidden=asciiMode;this.ascii.hidden=!asciiMode;
    if(!this.running&&!this.dirty){this.metrics.reset(now);return;}
    const started=performance.now();
    if(this.running){
      const step=frameSubsteps(dt,this.state.speed);
      for(let i=0;i<step.count;i++){this.time+=step.dt;if(!['cells','ascii','contour'].includes(this.state.mode))this.simulate(step.dt);}
    }
    if(asciiMode)this.drawASCII();else this.draw();
    this.dirty=false;
    const metrics=this.metrics.record(now,performance.now()-started);
    if(metrics)this.callbacks.stats?.({...metrics,time:this.time,points:this.data?.count||0,width:this.canvas.width,height:this.canvas.height});
  }
  activeCanvas(){return this.state.mode==='ascii'?this.ascii:this.canvas;}
  async capturePNG(multiplier=1){
    if(this.lost)throw new Error('Wait for the graphics context to recover.');
    if(this.captureActive)throw new Error('An image export is already running.');
    this.captureActive=true;
    const w=this.canvas.width,h=this.canvas.height,dpr=this.dpr,epoch=this.contextEpoch;
    try{
      const scale=Math.min(multiplier,4096/Math.max(w,h));
      this.canvas.width=this.ascii.width=Math.max(1,Math.round(w*scale));
      this.canvas.height=this.ascii.height=Math.max(1,Math.round(h*scale));
      this.dpr=dpr*scale;this.gl.viewport(0,0,this.canvas.width,this.canvas.height);
      this.needAscii=true;
      if(this.state.mode==='ascii')this.drawASCII();else this.draw();
      const blob=await new Promise((resolve,reject)=>this.activeCanvas().toBlob(b=>b?resolve(b):reject(new Error('PNG encoding failed.')),'image/png'));
      if(epoch!==this.contextEpoch)throw new Error('Graphics context changed during export. Try again.');
      return blob;
    }finally{
      this.canvas.width=this.ascii.width=w;this.canvas.height=this.ascii.height=h;
      this.dpr=dpr;this.invalidate();this.captureActive=false;
      if(!this.lost){this.gl.viewport(0,0,w,h);if(this.state.mode==='ascii')this.drawASCII();else this.draw();}
    }
  }
  exportPLY(){
    if(!this.data)throw new Error('No source image loaded');
    const count=this.data.count,s=this.state;
    const current=this.readPositions();
    if(!current)throw new Error('No particle geometry available for export.');
    const points=new Float32Array(count*3),rgb=new Float32Array(count*3);
    for(let i=0;i<count;i++){
      points.set(current.subarray(i*6,i*6+3),i*3);
      const c=this.data.points.subarray(i*6+3,i*6+6);
      rgb.set(paletteColor(...c,s.palette,s.exposure,s.background),i*3);
    }
    return makePLY(points,rgb);
  }
}
