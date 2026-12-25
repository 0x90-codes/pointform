import { BACKGROUNDS, DEFAULT, clamp, sampleImage, contourLines, paletteColor, lum, makeRandom, makePLY } from './model.js';
import { Renderer } from './renderer.js';

// Software path for WebGL-less browsers. It uses the same source sampling and
// integrator as the GPU path, with an explicit budget and a different rasterizer.
export const CPU_LIMIT=60000;
const geom=s=>!['ascii','cells','contour'].includes(s.mode);
const elev=s=>s.mode==='particles'?.22:s.mode==='flow'?.7:1;
const rgbCss=(c)=>'rgb('+c.map(v=>Math.round(clamp(v,0,1)*255)).join(',')+')';
export function clipHalfPlane(poly,nx,ny,c){
  const out=[];
  for(let i=0;i<poly.length;i++){
    const a=poly[i],b=poly[(i+1)%poly.length];
    const da=a[0]*nx+a[1]*ny-c,db=b[0]*nx+b[1]*ny-c;
    if(da<=0)out.push(a);
    if((da<=0)!==(db<=0)){const t=da/(da-db);out.push([a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t]);}
  }
  return out;
}
export function projectPoint(x,y,z,camera,w,h){
  const cy=Math.cos(camera.yaw),sy=Math.sin(camera.yaw),cx=Math.cos(camera.pitch),sx=Math.sin(camera.pitch);
  const ax=cy*x+sy*z,az=-sy*x+cy*z,ay=cx*y-sx*az,depth=sx*y+cx*az;
  const p=clamp(2.8/(2.8-depth),.45,3),scale=Math.min(w,h)*.5*camera.zoom*p;
  return [w*(1+camera.panX)*.5+ax*scale,h*(1-camera.panY)*.5-ay*scale,p];
}
export function stepParticles(points,positions,randoms,s,time,dt,pointer,shock){
  const amt=s.motion*(s.mode==='flow'?3.7:.34),damp=Math.exp(-s.damping*dt),t=time*.75,age=time-shock.time;
  for(let j=0,k=0;j<points.length;j+=6,k+=3){
    let x=positions[j],y=positions[j+1],z=positions[j+2];
    let fx=(points[j]+randoms[k]*s.scatter-x)*s.spring+Math.sin(y*7+t+Math.cos(z*3))*amt-y*s.swirl;
    let fy=(points[j+1]+randoms[k+1]*s.scatter-y)*s.spring+Math.cos(x*7-t+Math.sin(z*4))*amt+x*s.swirl-s.gravity;
    let fz=(points[j+2]*s.depth*elev(s)+randoms[k+2]*s.scatter-z)*s.spring+Math.sin(x*5+y*6+t)*amt+.45*Math.sin(t+y*6)*s.swirl;
    if(pointer.active&&s.tool!=='none'){
      const dx=x-pointer.x,dy=y-pointer.y,r=Math.max(.003,Math.hypot(dx,dy)),weight=Math.exp(-4*r*r/(s.radius*s.radius))*s.strength;
      if(s.tool==='repel'){fx+=dx/r*weight*3;fy+=dy/r*weight*3;}
      if(s.tool==='attract'){fx-=dx/r*weight*3;fy-=dy/r*weight*3;}
      if(s.tool==='vortex'){fx-=dy/r*weight*4;fy+=dx/r*weight*4;}
      fz+=weight*.45;
    }
    if(age>=0&&age<1.55){
      const dx=x-shock.x,dy=y-shock.y,r=Math.max(.003,Math.hypot(dx,dy)),wave=Math.exp(-(((r-age*1.42)/.11)**2))*(1.55-age);
      fx+=dx/r*wave*10;fy+=dy/r*wave*10;fz+=wave*3;
    }
    positions[j+3]=(positions[j+3]+fx*dt)*damp;positions[j+4]=(positions[j+4]+fy*dt)*damp;positions[j+5]=(positions[j+5]+fz*dt)*damp;
    positions[j]+=positions[j+3]*dt;positions[j+1]+=positions[j+4]*dt;positions[j+2]+=positions[j+5]*dt;
  }
}
export class CPUCanvasRenderer {
  constructor(glCanvas,canvas,state,callbacks={}){
    this.backend='cpu';this.canvas=canvas;this.ascii=canvas;this.state=state;this.callbacks=callbacks;
    this.ctx=canvas.getContext('2d',{alpha:false});if(!this.ctx)throw new Error('Canvas 2D is unavailable in this browser.');
    glCanvas.hidden=true;canvas.hidden=false;canvas.setAttribute('aria-label','Software rendered visualization');
    this.time=0;this.last=performance.now();this.running=true;this.pointer={active:false,x:0,y:0};this.shock={x:0,y:0,time:-100};
    this.frameCount=0;this.statsAt=this.last;this.dpr=1;this.needAscii=true;this.contourCount=0;this.lastRender=0;
    this.frame=this.frame.bind(this);this.raf=requestAnimationFrame(this.frame);
  }
  setShader(){ /* GLSL source is retained by the app, but requires WebGL. */ }
  setImage(source,morph=false){
    const previous=morph&&this.running?this.positions:null;
    this.sourceCanvas=source;this.image=source.getContext('2d').getImageData(0,0,source.width,source.height);
    this.rebuild(previous);this.rebuildContours();this.needAscii=true;
  }
  rebuild(previous=null){
    if(!this.image)return;
    this.data=sampleImage(this.image,{...this.state,density:Math.min(CPU_LIMIT,this.state.density)});
    const {points,count}=this.data,s=this.state;
    this.positions=new Float32Array(count*6);this.randoms=new Float32Array(count*3);
    const random=makeRandom(s.seed);
    for(let i=0;i<count;i++){
      const j=i*6,k=i*3;
      if(previous?.length){const old=Math.min(previous.length/6-1,Math.floor(i/count*(previous.length/6)))*6;this.positions.set(previous.subarray(old,old+3),j);}
      else{this.positions[j]=points[j];this.positions[j+1]=points[j+1];this.positions[j+2]=points[j+2]*s.depth*elev(s);}
      this.randoms[k]=random()*2-1;this.randoms[k+1]=random()*2-1;this.randoms[k+2]=random()*2-1;
    }
    this.colorKey='';this.needAscii=true;this.callbacks.count?.(count);
  }
  rebuildContours(){if(this.image){this.contours=contourLines(this.image,this.state.contours,144);this.contourCount=this.contours.length/6;}}
  resize(){
    const r=this.canvas.parentElement.getBoundingClientRect(),dpr=Math.min(devicePixelRatio||1,1.5);
    const w=Math.max(1,Math.round(r.width*dpr)),h=Math.max(1,Math.round(r.height*dpr));
    if(w!==this.canvas.width||h!==this.canvas.height){this.canvas.width=w;this.canvas.height=h;this.needAscii=true;}
    this.dpr=dpr;
  }
  setPointer(...args){return Renderer.prototype.setPointer.apply(this,args);}
  shockwave(){this.shock={x:this.pointer.x,y:this.pointer.y,time:this.time};}
  simulate(dt){
    if(this.data?.count)stepParticles(this.data.points,this.positions,this.randoms,this.state,this.time,dt,this.pointer,this.shock);
  }
  backdrop(){
    const {ctx,state:s}=this,w=this.canvas.width,h=this.canvas.height,d=this.dpr;
    ctx.globalAlpha=1;ctx.globalCompositeOperation='source-over';ctx.fillStyle=BACKGROUNDS[s.background];ctx.fillRect(0,0,w,h);
    if(s.grid){ctx.strokeStyle=s.background==='paper'?'#d4d4ce':'#202020';ctx.lineWidth=d;ctx.beginPath();
      for(let x=w/2%(40*d);x<w;x+=40*d){ctx.moveTo(x,0);ctx.lineTo(x,h);}
      for(let y=h/2%(40*d);y<h;y+=40*d){ctx.moveTo(0,y);ctx.lineTo(w,y);}ctx.stroke();}
  }
  colorGroups(){
    const s=this.state,key=[s.palette,s.exposure,s.background,s.mode].join('|');
    if(key===this.colorKey)return this.groups;
    const pts=this.data.points,groups=new Map(),channels=s.mode==='chromatic'?3:1;
    for(let i=0;i<this.data.count;i++){
      for(let ch=0;ch<channels;ch++){
        const j=i*6,raw=[pts[j+3],pts[j+4],pts[j+5]];
        if(channels===3)for(let c=0;c<3;c++)if(c!==ch)raw[c]=0;
        const col=paletteColor(...raw,s.palette,s.exposure,s.background).map(v=>Math.round(v*23)/23);
        const color=rgbCss(col);if(!groups.has(color))groups.set(color,[]);groups.get(color).push(i*channels+ch);
      }
    }
    this.groups=groups;this.colorKey=key;return groups;
  }
  drawPoints(){
    const {ctx,state:s,positions:p,data}=this,w=this.canvas.width,h=this.canvas.height,channels=s.mode==='chromatic'?3:1,groups=this.colorGroups();
    ctx.globalAlpha=channels===3?.72:.88;ctx.globalCompositeOperation=s.additive&&s.background!=='paper'?'lighter':'source-over';
    for(const [color,ids] of groups){
      ctx.fillStyle=color;ctx.beginPath();
      for(const id of ids){
        const i=Math.floor(id/channels),ch=id%channels,j=i*6;
        if(s.mode==='constellation'&&i%11!==0)continue;
        const shift=channels===3?ch-1:0;
        const [x,y,pr]=projectPoint(p[j]+shift*.035,p[j+1],p[j+2]+shift*s.depth*.46,s,w,h);
        const r=clamp(s.size*this.dpr*Math.sqrt(pr)*.5,.55,9);
        if(x+r<0||y+r<0||x-r>w||y-r>h)continue;
        ctx.moveTo(x+r,y);ctx.arc(x,y,r,0,Math.PI*2);
      }ctx.fill();
    }
    ctx.globalAlpha=1;ctx.globalCompositeOperation='source-over';
  }
  drawLines(){
    const {ctx,state:s}=this,w=this.canvas.width,h=this.canvas.height,staticLines=s.mode==='contour',pts=staticLines?this.contours:this.data.points;
    const indices=staticLines?null:s.mode==='mesh'?this.data.mesh:this.data.stars;
    const count=staticLines?pts.length/6:indices.length,groups=new Map();
    const project=i=>{const j=i*6,p=staticLines?pts:this.positions;return projectPoint(p[j],p[j+1],staticLines?p[j+2]*s.depth*.65:p[j+2],s,w,h);};
    for(let n=0;n<count;n+=2){
      const a=indices?indices[n]:n,b=indices?indices[n+1]:n+1;
      const j=a*6,c=paletteColor(pts[j+3],pts[j+4],pts[j+5],s.palette,s.exposure,s.background).map(v=>Math.round(v*15)/15);
      const color=rgbCss(c);if(!groups.has(color))groups.set(color,[]);groups.get(color).push(a,b);
    }
    ctx.lineWidth=Math.max(.7,this.dpr*.8);ctx.globalAlpha=staticLines?.8:s.mode==='mesh'?.40:.42;
    for(const [color,ids] of groups){ctx.strokeStyle=color;ctx.beginPath();for(let i=0;i<ids.length;i+=2){
      const a=project(ids[i]),b=project(ids[i+1]);ctx.moveTo(a[0],a[1]);ctx.lineTo(b[0],b[1]);
    }ctx.stroke();}
    ctx.globalAlpha=1;
    if(s.mode==='constellation')this.drawPoints();
  }
  drawCells(){
    const {ctx,state:s,image:im}=this,w=this.canvas.width,h=this.canvas.height;
    const scale=Math.min(w,h)*.82*s.zoom, max=Math.max(im.width,im.height),iw=scale*im.width/max,ih=scale*im.height/max;
    const nx=clamp(Math.ceil(iw/(s.cellSize*this.dpr)),1,90),ny=clamp(Math.ceil(ih/(s.cellSize*this.dpr)),1,90);
    const left=w*(1+s.panX)*.5-iw*.5,top=h*(1-s.panY)*.5-ih*.5,dx=iw/nx,dy=ih/ny;
    const rand=makeRandom(s.seed),sites=[];
    for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
      const a=rand(),b=rand(),phase=rand()*Math.PI*2;
      let x=i+.5+(a-.5)*.70+Math.sin(this.time*s.motion*.8+phase)*.10,y=j+.5+(b-.5)*.70+Math.cos(this.time*s.motion*.8+phase)*.10;
      const sx=x,sy=y;
      if(this.pointer.active&&s.tool!=='none'){
        const wx=(x/nx-.5)*1.64*im.width/max,wy=(.5-y/ny)*1.64*im.height/max,vx=wx-this.pointer.x,vy=wy-this.pointer.y;
        const r=Math.max(.01,Math.hypot(vx,vy)),f=Math.min(.25,Math.exp(-4*r*r/(s.radius*s.radius))*s.strength*.07);
        if(s.tool==='repel'){x+=vx/r*f;y-=vy/r*f;}if(s.tool==='attract'){x-=vx/r*f;y+=vy/r*f;}if(s.tool==='vortex'){x-=vy/r*f;y-=vx/r*f;}
      }
      sites.push({x,y,sx,sy});
    }
    for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
      const site=sites[j*nx+i],{x,y,sx,sy}=site;
      const ix=clamp(Math.floor(sx/nx*im.width),0,im.width-1),iy=clamp(Math.floor(sy/ny*im.height),0,im.height-1),k=(iy*im.width+ix)*4;
      const raw=[im.data[k]/255,im.data[k+1]/255,im.data[k+2]/255],a=im.data[k+3]/255;
      if(a<.1||(s.mask&&lum(...raw)<s.threshold))continue;
      if(left+(i+2)*dx<0||left+(i-1)*dx>w||top+(j+2)*dy<0||top+(j-1)*dy>h)continue;
      const x0=Math.max(0,i-2),x1=Math.min(nx,i+3),y0=Math.max(0,j-2),y1=Math.min(ny,j+3);
      let poly=[[x0,y0],[x1,y0],[x1,y1],[x0,y1]];
      for(let v=y0;v<y1&&poly.length;v++)for(let u=x0;u<x1&&poly.length;u++){
        if(u===i&&v===j)continue;const q=sites[v*nx+u];
        // Distance in screen space, not square grid coordinates.
        const nxv=2*(q.x-x)*dx*dx,nyv=2*(q.y-y)*dy*dy,c=(q.x*q.x-x*x)*dx*dx+(q.y*q.y-y*y)*dy*dy;
        poly=clipHalfPlane(poly,nxv,nyv,c);
      }
      if(poly.length<3)continue;
      ctx.beginPath();poly.forEach((p,k)=>{const xx=left+p[0]*dx,yy=top+p[1]*dy;k?ctx.lineTo(xx,yy):ctx.moveTo(xx,yy);});ctx.closePath();
      ctx.fillStyle=rgbCss(paletteColor(...raw,s.palette,s.exposure,s.background));ctx.globalAlpha=a;ctx.fill();
      ctx.strokeStyle=BACKGROUNDS[s.background];ctx.lineWidth=this.dpr*.9;ctx.stroke();
    }
    ctx.globalAlpha=1;
  }
  draw(){
    const s=this.state;
    if(s.mode==='ascii'){this.ctx.globalAlpha=1;this.ctx.globalCompositeOperation='source-over';return Renderer.prototype.drawASCII.call(this);}
    this.backdrop();if(!this.image)return;
    if(s.mode==='cells')this.drawCells();
    else if(['mesh','contour','constellation'].includes(s.mode))this.drawLines();
    else this.drawPoints();
  }
  frame(now){
    this.raf=requestAnimationFrame(this.frame);if(this.captureActive)return;
    // Cap CPU drawing to 30fps, preserving stable integration rather than doing
    // work on every display refresh on slow or software-only browsers.
    if(now-this.lastRender<32)return;this.lastRender=now;
    const dt=Math.min(.05,Math.max(.001,(now-this.last)/1000));this.last=now;this.resize();
    if(this.running){const scaled=dt*this.state.speed,steps=Math.max(1,Math.ceil(scaled/.0167));for(let i=0;i<steps;i++){this.time+=scaled/steps;if(geom(this.state))this.simulate(scaled/steps);}}
    this.draw();this.frameCount++;
    if(now-this.statsAt>=750){const fps=this.frameCount*1000/(now-this.statsAt);this.callbacks.stats?.({fps,frameMs:1000/fps,time:this.time,points:this.data?.count||0,width:this.canvas.width,height:this.canvas.height});this.frameCount=0;this.statsAt=now;}
  }
  activeCanvas(){return this.canvas;}
  async capturePNG(multiplier=1){
    if(this.captureActive)throw new Error('An image export is already running.');
    this.captureActive=true;const w=this.canvas.width,h=this.canvas.height,dpr=this.dpr;
    try{const scale=Math.min(multiplier,4096/Math.max(w,h));this.canvas.width=Math.round(w*scale);this.canvas.height=Math.round(h*scale);this.dpr=dpr*scale;this.needAscii=true;this.draw();
      return await new Promise((resolve,reject)=>this.canvas.toBlob(b=>b?resolve(b):reject(new Error('PNG encoding failed.')),'image/png'));
    }finally{this.canvas.width=w;this.canvas.height=h;this.dpr=dpr;this.needAscii=true;this.captureActive=false;this.draw();}
  }
  exportPLY(){
    if(!this.data)throw new Error('No source image loaded');
    const {count,points}=this.data,s=this.state,xyz=new Float32Array(count*3),rgb=new Float32Array(count*3);
    for(let i=0;i<count;i++){const j=i*6;xyz.set(this.positions.subarray(j,j+3),i*3);rgb.set(paletteColor(...points.subarray(j+3,j+6),s.palette,s.exposure,s.background),i*3);}
    return makePLY(xyz,rgb);
  }
}
