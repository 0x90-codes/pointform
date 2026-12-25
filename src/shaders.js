import { SIM, glFloat as f } from './simulation-spec.js';

export const simulationVertex = `#version 300 es
precision highp float;
precision highp int;
layout(location=0) in vec3 a_base;
layout(location=1) in vec3 a_color;
layout(location=2) in vec3 a_pos;
layout(location=3) in vec3 a_vel;
uniform float u_dt, u_time, u_depth, u_motion, u_scatter, u_spring, u_damping,
              u_gravity, u_swirl, u_strength, u_radius, u_shockAge, u_seed;
uniform vec2 u_pointer, u_shock;
uniform int u_tool, u_mode;
uniform bool u_pointerActive;
out vec3 nextPosition;
out vec3 nextVelocity;
float hash(uint index){
    uint n=index+uint(u_seed)*747796405u;
    n=(n^(n>>16u))*0x7feb352du; n=(n^(n>>15u))*0x846ca68bu; n=n^(n>>16u);
    return float(n>>8u)/16777216.0;
}
void main(){
    uint id=uint(gl_VertexID);
    float z=a_base.z*u_depth;
    if(u_mode==0) z*=${f(SIM.flatDepth)};
    if(u_mode==2) z*=${f(SIM.flowDepth)};
    vec3 randomDir=vec3(hash(id+1u),hash(id+21u),hash(id+93u))*2.0-1.0;
    vec3 target=vec3(a_base.xy,z)+randomDir*u_scatter;
    vec3 p=a_pos,v=a_vel;
    vec3 force=(target-p)*u_spring;
    float t=u_time*.75;
    vec3 field=vec3(sin(p.y*7.0+t+cos(p.z*3.0)), cos(p.x*7.0-t+sin(p.z*4.0)), sin(p.x*5.0+p.y*6.0+t));
    force+=field*u_motion*(u_mode==2?${f(SIM.flowMotion)}:${f(SIM.normalMotion)});
    force+=vec3(-p.y,p.x,.45*sin(t+p.y*6.0))*u_swirl;
    force.y-=u_gravity;
    if(u_pointerActive && u_tool!=0){
      vec2 d=p.xy-u_pointer;float r=length(d);
      float weight=exp(-4.0*r*r/(u_radius*u_radius));
      vec2 dir=d/max(r,${f(SIM.pointerMin)});
      if(u_tool==1) force.xy+=dir*weight*u_strength*3.0;
      if(u_tool==2) force.xy-=dir*weight*u_strength*3.0;
      if(u_tool==3) force.xy+=vec2(-dir.y,dir.x)*weight*u_strength*4.0;
      force.z+=weight*u_strength*.45;
    }
    if(u_shockAge>=0.0 && u_shockAge<${f(SIM.shockDuration)}){
      vec2 d=p.xy-u_shock;float r=length(d);
      float q=(r-u_shockAge*${f(SIM.shockSpeed)})/${f(SIM.shockWidth)};
      float wave=exp(-q*q)*(${f(SIM.shockDuration)}-u_shockAge);
      force.xy+=d/max(r,${f(SIM.pointerMin)})*wave*10.0;
      force.z+=wave*3.0;
    }
    v=(v+force*u_dt)*exp(-u_damping*u_dt);
    p+=v*u_dt;
    nextPosition=p;nextVelocity=v;
    gl_Position=vec4(p,1.0);
}`;
export const emptyFragment=`#version 300 es
precision mediump float;
out vec4 frag;
void main(){ frag=vec4(0.0); }`;

export const paletteGLSL=`
vec3 palette(vec3 c, int kind, bool paper, float exposure){
    float l=dot(c,vec3(.2126,.7152,.0722));
    if(kind==1)c=l*vec3(.94,.98,1.);
    if(kind==2)c=vec3(min(1.,l*1.75),l*.75,l*.23);
    if(kind==3)c=l*vec3(.46,1.12,1.5);
    if(kind==4)c=l*vec3(.83,1.5,.35);
    if(kind==5)c=1.-c;
    if(paper)c=1.-c*.83;
    return clamp(c*exposure,0.,1.);
}`;
export function renderVertex(custom){
return `#version 300 es
precision highp float;
layout(location=0) in vec3 a_base;
layout(location=1) in vec3 a_color;
layout(location=2) in vec3 a_pos;
uniform float u_time, u_size, u_depth, u_yaw,u_pitch,u_zoom,u_aspect,u_dpr,u_exposure,u_motion;
uniform vec2 u_pan;
uniform int u_mode,u_palette;
uniform bool u_lines,u_static,u_paper;
out vec3 v_color;
out float v_alpha;
${paletteGLSL}
${custom}
void main(){
    vec3 p=u_static?vec3(a_base.xy,a_base.z*u_depth*.65):a_pos;
    vec3 col=a_color;
    if(u_mode==6){
      int ch=gl_InstanceID;
      float off=float(ch-1);
      p.z+=off*u_depth*.46;
      p.x+=off*.035;
      col=ch==0?vec3(col.r,0.,0.):ch==1?vec3(0.,col.g,0.):vec3(0.,0.,col.b);
    }
    p=customEffect(p,a_base,u_time);
    float cy=cos(u_yaw),sy=sin(u_yaw),cx=cos(u_pitch),sx=sin(u_pitch);
    p=vec3(cy*p.x+sy*p.z,p.y,-sy*p.x+cy*p.z);
    p=vec3(p.x,cx*p.y-sx*p.z,sx*p.y+cx*p.z);
    float perspective=clamp(2.8/(2.8-p.z),.45,3.0);
    vec2 fit=vec2(min(1.,1./u_aspect),min(1.,u_aspect));
    gl_Position=vec4(p.xy*fit*u_zoom*perspective+u_pan,clamp(-p.z*.14,-.95,.95),1.);
    gl_PointSize=clamp(u_size*u_dpr*sqrt(perspective),1.,18.);
    v_color=palette(col,u_palette,u_paper,u_exposure);
    v_alpha=u_lines?(u_mode==5?.25:u_mode==4?.8:.26):.91;
    if(u_mode==5&&!u_lines){
       float h=fract(sin(float(gl_VertexID)*34.73)*11931.14);
       v_alpha=h>.92?.85:.035;
       gl_PointSize*=h>.98?1.6:.75;
    }
    if(u_mode==6)v_alpha=.70;
}`;
}
export const renderFragment=`#version 300 es
precision highp float;
in vec3 v_color;
in float v_alpha;
uniform bool u_lines;
out vec4 frag;
void main(){
    float a=1.;
    if(!u_lines){
      float d=length(gl_PointCoord-.5);
      a=1.-smoothstep(.29,.5,d);
      if(a<.005)discard;
    }
    frag=vec4(v_color,a*v_alpha);
}`;
export const screenVertex=`#version 300 es
precision highp float;
out vec2 v_uv;
void main(){
  vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
  v_uv=p;
  gl_Position=vec4(p*2.0-1.0,0.,1.);
}`;
export const backdropFragment=`#version 300 es
precision highp float;
uniform vec3 u_background;
uniform vec2 u_resolution;
uniform float u_dpr;
uniform bool u_grid;
in vec2 v_uv;
out vec4 frag;
void main(){
  vec2 px=gl_FragCoord.xy/u_dpr;
  vec2 centred=(v_uv-.5)*vec2(u_resolution.x/u_resolution.y,1.);
  float radial=max(0.,1.-length(centred)*.95);
  bool paper=u_background.r>.5;
  vec3 c=u_background+(paper?-.013:.010)*radial;
  if(u_grid){
    vec2 d=abs(fract((px-u_resolution/u_dpr*.5)/40.+.5)-.5)*40.;
    float line=1.-smoothstep(.15,.75,min(d.x,d.y));
    vec2 ax=abs(px-u_resolution/u_dpr*.5);
    float axis=1.-smoothstep(.2,.9,min(ax.x,ax.y));
    float light=paper?-.025:.026;
    c+=light*line+light*.65*axis;
  }
  frag=vec4(c,1.);
}`;
export const cellsFragment=`#version 300 es
precision highp float;
uniform sampler2D u_source;
uniform vec2 u_resolution,u_imageAspect,u_pan,u_pointer;
uniform float u_cellSize,u_dpr,u_zoom,u_time,u_motion,u_seed,u_threshold,u_exposure,u_radius,u_strength;
uniform int u_palette,u_tool;
uniform bool u_paper,u_mask,u_pointerActive;
in vec2 v_uv;
out vec4 frag;
${paletteGLSL}
vec2 rand2(vec2 p){
  return fract(sin(vec2(dot(p,vec2(127.1,311.7)),dot(p,vec2(269.5,183.3)))+u_seed*.0001)*43758.5453);
}
void main(){
   vec2 fit=vec2(min(1.,u_resolution.y/u_resolution.x),min(1.,u_resolution.x/u_resolution.y));
   vec2 p=(v_uv*2.-1.-u_pan)/(fit*u_zoom);
   vec2 uv=p/(1.64*u_imageAspect)+.5;
   if(any(lessThan(uv,vec2(0.)))||any(greaterThan(uv,vec2(1.))))discard;
   float scale=min(u_resolution.x,u_resolution.y)*.82/(u_dpr*u_cellSize)*u_zoom;
   vec2 dims=max(vec2(2.),scale*u_imageAspect);
   vec2 q=uv*dims;
   if(u_pointerActive&&u_tool!=0){
      vec2 d=p-u_pointer;
      float weight=exp(-dot(d,d)*4./(u_radius*u_radius));
      vec2 dir=d/max(length(d),.001);
      if(u_tool==3)dir=vec2(-dir.y,dir.x);
      if(u_tool==2)dir=-dir;
      q-=dir*weight*u_strength*.19;
   }
   vec2 cell=floor(q), f=fract(q);float best=99.,second=99.;vec2 chosen=vec2(0.);
   for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
      vec2 n=vec2(float(x),float(y));
      vec2 rnd=rand2(cell+n);
      vec2 site=.5+(rnd-.5)*.76+.13*sin(u_time*u_motion*.8+6.283*rnd);
      vec2 delta=n+site-f;float d=dot(delta,delta);
      if(d<best){second=best;best=d;chosen=cell+n+site;}
      else if(d<second)second=d;
   }
   vec2 at=clamp(chosen/dims,vec2(0.),vec2(1.));
   vec4 raw=texture(u_source,at);
   if(raw.a<.1||(u_mask&&dot(raw.rgb,vec3(.2126,.7152,.0722))<u_threshold))discard;
   float border=smoothstep(.015,.11,second-best);
   vec3 c=palette(raw.rgb,u_palette,u_paper,u_exposure);
   c=mix(u_paper?vec3(.78):vec3(.055),c,.24+.76*border);
   frag=vec4(c,raw.a);
}`;
