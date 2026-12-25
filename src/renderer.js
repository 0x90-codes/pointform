import { DEFAULT, PALETTES, BACKGROUNDS, TOOLS, sampleImage, contourLines, paletteColor, makePLY, clamp } from './model.js';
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
    this.simIndex=0;this.frameCount=0;this.statsAt=this.last;this.frameMs=0;this.contourCount=0;
    const gl=this.gl;
    this.simProgram=program(gl,simulationVertex,emptyFragment,['nextPosition','nextVelocity']);
    this.drawProgram=program(gl,renderVertex(DEFAULT.shader),renderFragment);
    this.backdropProgram=program(gl,screenVertex,backdropFragment);
    this.cellsProgram=program(gl,screenVertex,cellsFragment);
    this.screenVAO=gl.createVertexArray(); this.feedback=gl.createTransformFeedback();
    this.tex=gl.createTexture();
    this.image=null;this.data=null;this.sourceCanvas=null;this.dpr=1;this.needAscii=true;
    this.frame=this.frame.bind(this);
    canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();this.lost=true;this.callbacks.error?.('GPU context lost. Reload the page to restart the renderer.');});
    canvas.addEventListener('webglcontextrestored',()=>this.callbacks.error?.('GPU context restored. Reload the page to resume.'));
    this.raf=requestAnimationFrame(this.frame);
  }
  setShader(code){
    // Compile before replacing the active program; invalid edits are non-destructive.
    const next=program(this.gl,renderVertex(code),renderFragment);
    this.gl.deleteProgram(this.drawProgram.p);this.drawProgram=next;
  }
  setImage(source,morph=false){
    // Remap previous simulated positions to new stratified samples. New colors
    // apply immediately; the spring system drives the geometric transition.
    let previous=null;
    if(morph&&this.running&&this.data?.count&&this.buffers){
      const gl=this.gl;
      previous=new Float32Array(this.data.count*6);
      gl.bindBuffer(gl.ARRAY_BUFFER,this.buffers[this.simIndex]);gl.getBufferSubData(gl.ARRAY_BUFFER,0,previous);gl.bindBuffer(gl.ARRAY_BUFFER,null);
    }
    this.sourceCanvas=source;
    this.image=source.getContext('2d').getImageData(0,0,source.width,source.height);
    const gl=this.gl;gl.bindTexture(gl.TEXTURE_2D,this.tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,source);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D,null);
    this.rebuild(previous);this.rebuildContours();this.needAscii=true;
  }
  freeParticles(){
    if(!this.buffers)return;
    const gl=this.gl;
    for(const b of [this.baseBuffer,...this.buffers,this.meshBuffer,this.starBuffer])gl.deleteBuffer(b);
    for(const vao of this.vaos)gl.deleteVertexArray(vao);
    this.buffers=null;
  }
  rebuild(previous=null){
    if(!this.image)return;
    const gl=this.gl;this.freeParticles();
    this.data=sampleImage(this.image,this.state);const {points,count,mesh,stars}=this.data;
    const initial=new Float32Array(count*6);
    for(let i=0;i<count;i++){
      const j=i*6;
      if(previous?.length){
        const old=Math.min(previous.length/6-1,Math.floor(i/count*(previous.length/6)))*6;
        initial.set(previous.subarray(old,old+3),j);
      }else{
        initial[j]=points[j];initial[j+1]=points[j+1];initial[j+2]=points[j+2]*this.state.depth*(this.state.mode==='particles'?.22:1);
      }
    }
    this.baseBuffer=buffer(gl,points);
    this.buffers=[buffer(gl,initial,gl.ARRAY_BUFFER,gl.DYNAMIC_COPY),buffer(gl,initial,gl.ARRAY_BUFFER,gl.DYNAMIC_COPY)];
    this.meshBuffer=buffer(gl,mesh,gl.ELEMENT_ARRAY_BUFFER);this.starBuffer=buffer(gl,stars,gl.ELEMENT_ARRAY_BUFFER);
    this.vaos=this.buffers.map(b=>{
      const vao=gl.createVertexArray();gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER,this.baseBuffer);attribute(gl,0,3,24,0);attribute(gl,1,3,24,12);
      gl.bindBuffer(gl.ARRAY_BUFFER,b);attribute(gl,2,3,24,0);attribute(gl,3,3,24,12);
      gl.bindVertexArray(null);return vao;
    });
    gl.bindBuffer(gl.ARRAY_BUFFER,null);this.simIndex=0;this.needAscii=true;this.callbacks.count?.(count);
  }
  rebuildContours(){
    if(!this.image)return;
    const gl=this.gl;
    if(this.contourVAO)gl.deleteVertexArray(this.contourVAO);
    if(this.contourBuffer)gl.deleteBuffer(this.contourBuffer);
    const data=contourLines(this.image,this.state.contours,160);
    this.contourCount=data.length/6;this.contourBuffer=buffer(gl,data);this.contourVAO=gl.createVertexArray();
    gl.bindVertexArray(this.contourVAO);gl.bindBuffer(gl.ARRAY_BUFFER,this.contourBuffer);attribute(gl,0,3,24,0);attribute(gl,1,3,24,12);gl.bindVertexArray(null);gl.bindBuffer(gl.ARRAY_BUFFER,null);
  }
  resize(){
    const rect=this.canvas.parentElement.getBoundingClientRect();
    const dpr=Math.min(devicePixelRatio||1,2);
    const w=Math.max(1,Math.round(rect.width*dpr)),h=Math.max(1,Math.round(rect.height*dpr));
    if(w!==this.canvas.width||h!==this.canvas.height){
      this.canvas.width=this.ascii.width=w;this.canvas.height=this.ascii.height=h;
      this.gl.viewport(0,0,w,h);this.needAscii=true;
    }
    this.dpr=dpr;
  }
  setPointer(x,y,active=true){
    const a=this.canvas.width/this.canvas.height,s=this.state;
    // Invert the view plane projection at z=0 (depth interactions are approximate).
    const fx=Math.min(1,1/a),fy=Math.min(1,a);
    const planeCos=angle=>Math.sign(Math.cos(angle)||1)*Math.max(.22,Math.abs(Math.cos(angle)));
    const flat=['cells','ascii'].includes(s.mode);
    this.pointer.x=clamp((x-s.panX)/(fx*s.zoom*(flat?1:planeCos(s.yaw))),-3,3);
    this.pointer.y=clamp((y-s.panY)/(fy*s.zoom*(flat?1:planeCos(s.pitch))),-3,3);
    this.pointer.active=active;
  }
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
  drawASCII(){
    const {state:s,ctx,image}=this;
    if(!image)return;
    const w=this.ascii.width,h=this.ascii.height,dpr=this.dpr;
    // ASCII is a 2D rendering mode. It uses source pixels rather than GPU readback.
    const key=[w,h,s.asciiSize,s.zoom,s.panX,s.panY,s.palette,s.background,s.mask,s.threshold,s.exposure,s.grid,s.motion,s.tool,s.strength,s.radius,this.pointer.active,this.pointer.x,this.pointer.y,s.motion>0?Math.floor(this.time*12):0].join('|');
    if(!this.needAscii&&key===this.asciiKey)return;
    this.needAscii=false;this.asciiKey=key;
    ctx.clearRect(0,0,w,h);ctx.fillStyle=BACKGROUNDS[s.background];ctx.fillRect(0,0,w,h);
    if(s.grid){ctx.strokeStyle=s.background==='paper'?'#d6d4cc':'#1b1e22';ctx.lineWidth=1;ctx.beginPath();for(let x=w/2%(40*dpr);x<w;x+=40*dpr){ctx.moveTo(x,0);ctx.lineTo(x,h);}for(let y=h/2%(40*dpr);y<h;y+=40*dpr){ctx.moveTo(0,y);ctx.lineTo(w,y);}ctx.stroke();}
    const max=Math.max(image.width,image.height);const dim=Math.min(w,h)*.82*s.zoom;
    const iw=dim*image.width/max, ih=dim*image.height/max;
    const size=s.asciiSize*dpr, stepX=size*.63, stepY=size;
    const cols=Math.min(500,Math.max(1,Math.ceil(iw/stepX))),rows=Math.min(400,Math.max(1,Math.ceil(ih/stepY)));
    const cx=w*(.5+s.panX*.5),cy=h*(.5-s.panY*.5);
    ctx.font=size+'px "DM Mono",monospace';ctx.textAlign='center';ctx.textBaseline='middle';
    const chars=' .,:;i1tfLCG08@#';
    // Skip offscreen cells when zoomed in. Include a margin for field displacement.
    const pad=size*(5+s.strength);
    const x0=Math.max(0,Math.floor(((-pad-cx)/iw+.5)*cols)),x1=Math.min(cols,Math.ceil(((w+pad-cx)/iw+.5)*cols));
    const y0=Math.max(0,Math.floor(((-pad-cy)/ih+.5)*rows)),y1=Math.min(rows,Math.ceil(((h+pad-cy)/ih+.5)*rows));
    for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){
      const xx=(x+.5)/cols,yy=(y+.5)/rows;
      const ix=Math.min(image.width-1,Math.floor(xx*image.width)),iy=Math.min(image.height-1,Math.floor(yy*image.height));
      const i=(iy*image.width+ix)*4,a=image.data[i+3]/255,r=image.data[i]/255,g=image.data[i+1]/255,b=image.data[i+2]/255,l=.2126*r+.7152*g+.0722*b;
      if(a<.1||(s.mask&&l<s.threshold))continue;
      const c=paletteColor(r,g,b,s.palette,s.exposure,s.background).map(v=>Math.round(v*255));
      const baseX=cx+(xx-.5)*iw,baseY=cy+(yy-.5)*ih;
      const phase=this.time*.8+yy*8+xx*5, wobble=s.motion*size*.45;
      let dx=Math.sin(phase)*wobble,dy=Math.cos(phase+1.2)*wobble;
      if(this.pointer.active&&s.tool!=='none'){
        const wx=(xx-.5)*1.64*image.width/max,wy=(.5-yy)*1.64*image.height/max;
        const vx=wx-this.pointer.x,vy=wy-this.pointer.y,r=Math.hypot(vx,vy),gain=Math.exp(-4*r*r/(s.radius*s.radius))*s.strength*size*.7/Math.max(.005,r);
        if(s.tool==='repel'){dx+=vx*gain;dy-=vy*gain;}else if(s.tool==='attract'){dx-=vx*gain;dy+=vy*gain;}else{dx-=vy*gain;dy-=vx*gain;}
      }
      if(baseX+dx<-size||baseX+dx>w+size||baseY+dy<-size||baseY+dy>h+size)continue;
      ctx.fillStyle='rgba('+c.join(',')+','+a+')';ctx.fillText(chars[Math.floor(l*(chars.length-1))],baseX+dx,baseY+dy);
    }
  }
  frame(now){
    this.raf=requestAnimationFrame(this.frame);
    if(this.lost||this.captureActive){this.last=now;return;}
    const dt=Math.min(.033,Math.max(.001,(now-this.last)/1000));this.last=now;
    this.resize();
    const asciiMode=this.state.mode==='ascii';
    this.canvas.hidden=asciiMode;this.ascii.hidden=!asciiMode;
    if(this.running){
      // Small substeps keep springs stable across different refresh rates.
      const scaled=dt*this.state.speed;const steps=Math.max(1,Math.ceil(scaled/.0167));
      for(let i=0;i<steps;i++){this.time+=scaled/steps;if(!['cells','ascii','contour'].includes(this.state.mode))this.simulate(scaled/steps);}
    }
    if(asciiMode)this.drawASCII();else this.draw();
    this.frameCount++;
    if(now-this.statsAt>=750){
      const fps=this.frameCount*1000/(now-this.statsAt);
      this.callbacks.stats?.({fps,frameMs:1000/fps,time:this.time,points:this.data?.count||0,lines:this.state.mode==='contour'?this.contourCount/2:this.state.mode==='mesh'?this.data?.mesh.length/2:this.state.mode==='constellation'?this.data?.stars.length/2:0,width:this.canvas.width,height:this.canvas.height});
      this.frameCount=0;this.statsAt=now;
    }
  }
  activeCanvas(){return this.state.mode==='ascii'?this.ascii:this.canvas;}
  async capturePNG(multiplier=1){
    if(this.captureActive)throw new Error('An image export is already running.');
    this.captureActive=true;
    const w=this.canvas.width,h=this.canvas.height,dpr=this.dpr;
    try{
      const scale=Math.min(multiplier,4096/Math.max(w,h));
      this.canvas.width=this.ascii.width=Math.max(1,Math.round(w*scale));
      this.canvas.height=this.ascii.height=Math.max(1,Math.round(h*scale));
      this.dpr=dpr*scale;this.gl.viewport(0,0,this.canvas.width,this.canvas.height);
      this.needAscii=true;
      if(this.state.mode==='ascii')this.drawASCII();else this.draw();
      return await new Promise((resolve,reject)=>this.activeCanvas().toBlob(b=>b?resolve(b):reject(new Error('PNG encoding failed.')),'image/png'));
    }finally{
      this.canvas.width=this.ascii.width=w;this.canvas.height=this.ascii.height=h;
      this.dpr=dpr;this.gl.viewport(0,0,w,h);this.needAscii=true;this.captureActive=false;
      if(this.state.mode==='ascii')this.drawASCII();else this.draw();
    }
  }
  exportPLY(){
    if(!this.data)throw new Error('No source image loaded');
    const gl=this.gl,count=this.data.count,s=this.state;
    const current=new Float32Array(count*6);
    gl.bindBuffer(gl.ARRAY_BUFFER,this.buffers[this.simIndex]);gl.getBufferSubData(gl.ARRAY_BUFFER,0,current);gl.bindBuffer(gl.ARRAY_BUFFER,null);
    const points=new Float32Array(count*3),rgb=new Float32Array(count*3);
    for(let i=0;i<count;i++){
      points.set(current.subarray(i*6,i*6+3),i*3);
      const c=this.data.points.subarray(i*6+3,i*6+6);
      rgb.set(paletteColor(...c,s.palette,s.exposure,s.background),i*3);
    }
    return makePLY(points,rgb);
  }
}
