export const MODES = [
  { id: 'particles', name: 'Particle field', info: 'Fine points, faithful to the source', icon: 'dots' },
  { id: 'relief', name: 'Depth relief', info: 'Luminance-driven surface elevation', icon: 'layers' },
  { id: 'flow', name: 'Flow field', info: 'Coherent, animated vector displacement', icon: 'wave' },
  { id: 'mesh', name: 'Wire mesh', info: 'Connected surface lattice', icon: 'mesh' },
  { id: 'contour', name: 'Contours', info: 'Isolines of image intensity', icon: 'contour' },
  { id: 'constellation', name: 'Constellation', info: 'Sparse weighted connections', icon: 'stars' },
  { id: 'chromatic', name: 'Chromatic', info: 'Separate red, green and blue layers', icon: 'rgb' },
  { id: 'cells', name: 'Voronoi cells', info: 'Nearest-site geometry sampled from the image', icon: 'cells' },
  { id: 'ascii', name: 'ASCII', info: 'Intensity mapped to typographic marks', icon: 'type' }
];
export const DEFAULT = Object.freeze({
  mode: 'particles', density: 120000, size: 1.95, depth: 0.48, motion: 0.4,
  scatter: 0, threshold: 0.055, mask: true, morph: true, palette: 'source', background: 'ink',
  tool: 'repel', strength: 2.2, radius: 0.32, spring: 5.5, damping: 3.2,
  gravity: 0, swirl: 0.18, cellSize: 34, asciiSize: 9, contours: 9,
  exposure: 1.46, additive: false, speed: 1, seed: 7331, grid: false,
  yaw: -0.13, pitch: 0.13, zoom: 1.18, panX: 0, panY: 0,
  shader: 'vec3 customEffect(vec3 p, vec3 base, float time) {\n    return p;\n}'
});
const ranges = {
  density: [3000, 450000], size: [0.5, 6], depth: [0, 1.8], motion: [0, 2],
  scatter: [0, 1.6], threshold: [0, .95], strength: [0, 12], radius: [.04, 1.2],
  spring: [.1, 18], damping: [.1, 12], gravity: [-2, 2], swirl: [0, 2],
  cellSize: [6, 100], asciiSize: [5, 28], contours: [3, 20], exposure: [.2, 3],
  speed: [.1, 2], seed: [0, 99999], yaw: [-Math.PI*2, Math.PI*2],
  pitch: [-1.45, 1.45], zoom: [.2, 5], panX: [-2, 2], panY: [-2, 2]
};
export const PALETTES = ['source','silver','ember','glacier','acid','negative'];
export const BACKGROUNDS = { ink: '#080808', graphite: '#181818', paper: '#e7e5dd' };
export const TOOLS = ['none','repel','attract','vortex'];
export const PRESETS = {
  'Original': {},
  'Silver study': { mode:'relief', palette:'silver', size:1.45, depth:1.05, yaw:.45, pitch:.24, exposure:1.25 },
  'Solar drift': { mode:'flow', palette:'ember', motion:1.35, scatter:.15, swirl:.7, size:1.4, additive:true },
  'Ice lattice': { mode:'mesh', palette:'glacier', depth:.95, yaw:.45, pitch:.35, exposure:1.3, density:38000 },
  'Spectral split': { mode:'chromatic', depth:1.2, size:1.25, additive:true, palette:'source', motion:.45 },
  'Topographic ink': { mode:'contour', palette:'silver', background:'paper', exposure:.85, depth:.25, contours:14, yaw:0, pitch:0 },
  'Star atlas': { mode:'constellation', palette:'silver', size:2.3, motion:.65, density:18000, depth:1.0 },
  'Cell mosaic': { mode:'cells', cellSize:27, yaw:0, pitch:0, motion:.5 },
  'Type study': { mode:'ascii', palette:'glacier', asciiSize:9, yaw:0, pitch:0 }
};
export const clamp = (v, min, max) => Math.min(max, Math.max(min,v));
export const lum = (r,g,b) => (.2126*r + .7152*g + .0722*b);
export function validateSettings(input = {}) {
  const out = {...DEFAULT};
  if (!input || typeof input !== 'object') return out;
  for (const [key,range] of Object.entries(ranges)) {
    if (typeof input[key] === 'number' && Number.isFinite(input[key])) out[key]=clamp(input[key],...range);
  }
  for (const key of ['density','seed','cellSize','asciiSize','contours']) out[key]=Math.round(out[key]);
  for (const key of ['mask','morph','additive','grid']) if (typeof input[key] === 'boolean') out[key]=input[key];
  if (MODES.some(m=>m.id===input.mode)) out.mode=input.mode;
  if (PALETTES.includes(input.palette)) out.palette=input.palette;
  if (TOOLS.includes(input.tool)) out.tool=input.tool;
  if (Object.hasOwn(BACKGROUNDS,input.background)) out.background=input.background;
  if (typeof input.shader === 'string' && input.shader.length <= 16000) out.shader=input.shader;
  return out;
}
export function makeRandom(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t=a; t=Math.imul(t^t>>>15,t|1); t^=t+Math.imul(t^t>>>7,t|61); return ((t^t>>>14)>>>0)/4294967296; };
}
export function sampleImage(image, settings) {
  const {width:w,height:h,data}=image;
  if (!(w>0 && h>0) || data.length < w*h*4) throw new Error('Invalid pixel data');
  const aspect=w/h, scale=1.64/Math.max(w,h);
  // A stratified lattice gives even sampling and stable mesh topology.
  const total=Math.max(1,Math.min(settings.density,w*h));
  const cols=Math.max(1,Math.min(w,Math.round(Math.sqrt(total*aspect))));
  const rows=Math.max(1,Math.min(h,Math.floor(total/cols)));
  const grid=new Int32Array(cols*rows).fill(-1);
  const buf=new Float32Array(cols*rows*6);
  let count=0; const rand=makeRandom(settings.seed);
  for (let row=0;row<rows;row++) for(let col=0;col<cols;col++){
    const jitter=.76;
    const x=(col+.5+(rand()-.5)*jitter)*w/cols, y=(row+.5+(rand()-.5)*jitter)*h/rows;
    const ix=Math.min(w-1,Math.floor(x)), iy=Math.min(h-1,Math.floor(y));
    const i=(iy*w+ix)*4, r=data[i]/255,g=data[i+1]/255,b=data[i+2]/255,a=data[i+3]/255;
    const l=lum(r,g,b);
    if(a<.1 || (settings.mask && l<settings.threshold)) continue;
    const j=count*6;
    buf[j]=(x-w/2)*scale;
    buf[j+1]=(h/2-y)*scale;
    buf[j+2]=l-.5;
    buf[j+3]=r*a;buf[j+4]=g*a;buf[j+5]=b*a;
    grid[row*cols+col]=count++;
  }
  const points=buf.subarray(0,count*6);
  const mesh=[], stars=[];
  for(let y=0;y<rows;y++) for(let x=0;x<cols;x++){
    const i=y*cols+x, a=grid[i]; if(a<0)continue;
    if(x+1<cols && grid[i+1]>=0)mesh.push(a,grid[i+1]);
    if(y+1<rows && grid[i+cols]>=0)mesh.push(a,grid[i+cols]);
    // Sparse local edges make distinguishable constellation clusters.
    if(x%4===0 && y%4===0){
      for(const [dx,dy] of [[4,0],[0,4],[3,3]]){
        const xx=x+dx, yy=y+dy;
        if(xx>=cols || yy>=rows)continue;
        const b=grid[yy*cols+xx];
        if(b>=0 && Math.abs(points[a*6+2]-points[b*6+2])<.28 && rand()>.28)stars.push(a,b);
      }
    }
  }
  return { points, mesh:new Uint32Array(mesh), stars:new Uint32Array(stars), count, cols, rows };
}
// Marching squares over alpha-weighted luminance, with an interpolated edge
// crossing and a centre-value decision for ambiguous saddle cells.
export function contourLines(image, levels=9, resolution=128) {
  const {width:w,height:h,data}=image;
  const nx=Math.max(2,Math.round(resolution*w/Math.max(w,h)));
  const ny=Math.max(2,Math.round(resolution*h/Math.max(w,h)));
  const values=new Float32Array(nx*ny), colors=new Float32Array(nx*ny*3);
  for(let y=0;y<ny;y++)for(let x=0;x<nx;x++){
    const i=(Math.round(y*(h-1)/(ny-1))*w+Math.round(x*(w-1)/(nx-1)))*4;
    const j=y*nx+x,a=data[i+3]/255;
    values[j]=lum(data[i]/255,data[i+1]/255,data[i+2]/255)*a;
    for(let k=0;k<3;k++)colors[j*3+k]=data[i+k]/255;
  }
  const out=[], scale=1.64/Math.max(w,h);
  for(let level=1; level<=levels;level++){
    const t=level/(levels+1);
    for(let y=0;y<ny-1;y++) for(let x=0;x<nx-1;x++){
      const ids=[y*nx+x,y*nx+x+1,(y+1)*nx+x+1,(y+1)*nx+x];
      const vs=ids.map(i=>values[i]); const coords=[[x,y],[x+1,y],[x+1,y+1],[x,y+1]];
      const crossings=[];
      for(let e=0;e<4;e++){
        const n=(e+1)%4;
        if((vs[e]>=t)===(vs[n]>=t))continue;
        const q=(t-vs[e])/(vs[n]-vs[e]);
        const px=coords[e][0]+q*(coords[n][0]-coords[e][0]);
        const py=coords[e][1]+q*(coords[n][1]-coords[e][1]);
        const c=[0,1,2].map(k=>colors[ids[e]*3+k]*(1-q)+colors[ids[n]*3+k]*q);
        crossings.push([(px/(nx-1)*w-w/2)*scale,(h/2-py/(ny-1)*h)*scale,t-.5,...c]);
      }
      if(crossings.length===2)out.push(...crossings[0],...crossings[1]);
      else if(crossings.length===4){
        const centre=vs.reduce((a,b)=>a+b,0)/4;
        const connectAdjacent=(vs[0]>=t)===(centre>=t);
        const pairs=connectAdjacent?[[0,1],[2,3]]:[[0,3],[1,2]];
        for(const [a,b] of pairs)out.push(...crossings[a],...crossings[b]);
      }
    }
  }
  return new Float32Array(out);
}
export function paletteColor(r,g,b,mode,exposure=1,background='ink'){
  const l=lum(r,g,b); let c=[r,g,b];
  if(mode==='silver')c=[l*.94,l*.98,l];
  if(mode==='ember')c=[Math.min(1,l*1.75),l*.75,l*.23];
  if(mode==='glacier')c=[l*.46,l*1.12,l*1.5];
  if(mode==='acid')c=[l*.83,l*1.5,l*.35];
  if(mode==='negative')c=[1-r,1-g,1-b];
  if(background==='paper')c=c.map(x=>1-x*.83);
  return c.map(x=>clamp(x*exposure,0,1));
}
export function presetJSON(state) { return JSON.stringify({format:'pointform-preset',version:1,settings:validateSettings(state)},null,2); }
export function parsePreset(raw){
  const parsed=JSON.parse(raw);
  if(!parsed||parsed.format!=='pointform-preset'||parsed.version!==1||!parsed.settings||typeof parsed.settings!=='object')throw new Error('Not a Pointform v1 preset');
  return validateSettings(parsed.settings);
}
export function makePLY(points, colors) {
  const count=points.length/3;
  if(!Number.isInteger(count)||colors.length!==points.length)throw new Error('Mismatched vertex buffers');
  const header=new TextEncoder().encode(`ply\nformat binary_little_endian 1.0\nelement vertex ${count}\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nend_header\n`);
  const result=new Uint8Array(header.length+count*15); result.set(header);
  const dv=new DataView(result.buffer,header.length);
  for(let i=0;i<count;i++){
    for(let j=0;j<3;j++)dv.setFloat32(i*15+j*4,points[i*3+j],true);
    for(let j=0;j<3;j++)dv.setUint8(i*15+12+j,Math.round(clamp(colors[i*3+j],0,1)*255));
  }
  return result;
}
