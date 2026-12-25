function makeCanvas(width, height) {
  if (typeof document === 'undefined') return new OffscreenCanvas(width, height);
  const canvas = document.createElement('canvas'); canvas.width=width; canvas.height=height; return canvas;
}
/** Create a depth-shaded torus knot specimen entirely locally. */
export function makeDemo(size=760) {
  const canvas=makeCanvas(size,size);
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  const tau=Math.PI*2, n=350, m=48, vertices=[];
  const plus=(a,b)=>a.map((v,i)=>v+b[i]);
  const sub=(a,b)=>a.map((v,i)=>v-b[i]);
  const mul=(a,s)=>a.map(v=>v*s);
  const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  const norm=a=>mul(a,1/Math.hypot(...a));
  const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
  const center=t=>[(1.02+.36*Math.cos(3*t))*Math.cos(2*t),(1.02+.36*Math.cos(3*t))*Math.sin(2*t),.40*Math.sin(3*t)];
  const rotate=([x,y,z])=> {const a=-.48,b=.30;let yy=y*Math.cos(a)-z*Math.sin(a),zz=y*Math.sin(a)+z*Math.cos(a);return [x*Math.cos(b)+zz*Math.sin(b),yy,-x*Math.sin(b)+zz*Math.cos(b)];};
  const light=norm([-.65,.65,1]);
  for(let i=0;i<n;i++){
    const t=tau*i/n,c=center(t), tangent=norm(sub(center(t+.001),center(t-.001)));
    const u=norm(cross(tangent,[0,0,1])),v=norm(cross(tangent,u));
    for(let j=0;j<m;j++){
      const p=tau*j/m, ripple=1+.07*Math.cos(9*p+8*t)+.035*Math.sin(t*44);
      const normal=plus(mul(u,Math.cos(p)),mul(v,Math.sin(p)));
      const pos=rotate(plus(c,mul(normal,.255*ripple)));
      const rn=rotate(normal), diff=Math.max(0,dot(rn,light)), spec=Math.pow(Math.max(0,dot(rn,norm([-.25,.35,1]))),20);
      const bands=.87+.13*Math.sin(t*30+p*5), brightness=(.22+.68*diff+.3*spec)*bands;
      const warm=(Math.sin(t*2.5)+1)/2;
      const rgb=[(105+110*warm)*brightness+24,(152+20*warm)*brightness+25,(165-64*warm)*brightness+26];
      vertices.push({x:size/2+pos[0]*size*.283,y:size/2-pos[1]*size*.283,z:pos[2],rgb});
    }
  }
  const faces=[];
  for(let i=0;i<n;i++) for(let j=0;j<m;j++){
    const ids=[i*m+j,((i+1)%n)*m+j,((i+1)%n)*m+(j+1)%m,i*m+(j+1)%m];
    const vs=ids.map(k=>vertices[k]);faces.push({vs,z:vs.reduce((a,v)=>a+v.z,0)/4});
  }
  faces.sort((a,b)=>a.z-b.z);
  for(const {vs} of faces){
    const rgb=[0,1,2].map(k=>Math.min(255,Math.round(vs.reduce((a,v)=>a+v.rgb[k],0)/4)));
    ctx.fillStyle=ctx.strokeStyle='rgb('+rgb.join(',')+')';ctx.lineWidth=.75;
    ctx.beginPath();ctx.moveTo(vs[0].x,vs[0].y);for(let j=1;j<4;j++)ctx.lineTo(vs[j].x,vs[j].y);ctx.closePath();ctx.fill();ctx.stroke();
  }
  return canvas;
}

export async function decodeUpload(file, maxSide=1400){
  if(!file || !/^image\/(png|jpeg|webp|gif|bmp|avif|x-icon|vnd.microsoft.icon)$/.test(file.type))
    throw new Error('Choose a PNG, JPEG, WebP, GIF, BMP or AVIF image.');
  if(file.size>32*1024*1024)throw new Error('Images must be under 32 MB.');
  let bitmap;
  try{bitmap=await createImageBitmap(file);}catch{throw new Error('Could not decode this image.');}
  const w=bitmap.width,h=bitmap.height;
  if(!w||!h){bitmap.close();throw new Error('Image is empty.');}
  const scale=Math.min(1,maxSide/Math.max(w,h));
  const canvas=makeCanvas(Math.max(1,Math.round(w*scale)),Math.max(1,Math.round(h*scale)));
  try { const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(bitmap,0,0,canvas.width,canvas.height); } finally { bitmap.close(); }
  return {canvas,originalWidth:w,originalHeight:h,name:file.name};
}
