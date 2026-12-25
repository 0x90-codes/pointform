import { BACKGROUNDS, paletteColor, clamp } from './model.js';

export function setPointer(x,y,active=true){
    const a=this.canvas.width/this.canvas.height,s=this.state;
    // Invert the view plane projection at z=0 (depth interactions are approximate).
    const fx=Math.min(1,1/a),fy=Math.min(1,a);
    const planeCos=angle=>Math.sign(Math.cos(angle)||1)*Math.max(.22,Math.abs(Math.cos(angle)));
    const flat=['cells','ascii'].includes(s.mode);
    this.pointer.x=clamp((x-s.panX)/(fx*s.zoom*(flat?1:planeCos(s.yaw))),-3,3);
    this.pointer.y=clamp((y-s.panY)/(fy*s.zoom*(flat?1:planeCos(s.pitch))),-3,3);
    this.pointer.active=active;
  }

export function drawASCII(){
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

// Precompute camera constants once per frame and write to caller-owned storage.
export function makeProjector(camera, w, h) {
  const cy=Math.cos(camera.yaw),sy=Math.sin(camera.yaw);
  const cx=Math.cos(camera.pitch),sx=Math.sin(camera.pitch);
  const scale=Math.min(w,h)*.5*camera.zoom;
  const px=w*(1+camera.panX)*.5, py=h*(1-camera.panY)*.5;
  return (x,y,z,out) => {
    const ax=cy*x+sy*z,az=-sy*x+cy*z,ay=cx*y-sx*az,depth=sx*y+cx*az;
    const p=clamp(2.8/(2.8-depth),.45,3);
    out[0]=px+ax*scale*p;out[1]=py-ay*scale*p;out[2]=p;
    return out;
  };
}

export function projectPoint(x,y,z,camera,w,h) {
  return makeProjector(camera,w,h)(x,y,z,[0,0,0]);
}

/** Rolling draw cadence, not display refresh rate or GPU execution time. */
export class FrameMetrics {
  constructor(now=performance.now()) { this.started=now;this.previous=now;this.intervals=[];this.work=[]; }
  record(now,cpuMs) {
    const interval=now-this.previous;
    this.previous=now;
    if(interval>0) this.intervals.push(interval);
    this.work.push(cpuMs);
    if(now-this.started<1000)return null;
    const elapsed=now-this.started, fps=this.work.length*1000/elapsed;
    const percentile=(values,q)=>values.length?values.slice().sort((a,b)=>a-b)[Math.max(0,Math.ceil(values.length*q)-1)]:0;
    const result={fps,frameMs:1000/fps,p95FrameMs:percentile(this.intervals,.95),p95CpuMs:percentile(this.work,.95)};
    this.started=now;this.intervals=[];this.work=[];
    return result;
  }
  reset(now=performance.now()) {this.started=this.previous=now;this.intervals=[];this.work=[];}
}
