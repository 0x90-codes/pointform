#!/usr/bin/env python3
"""Optional Linux smoke test: compile and exercise actual GLSL via Mesa EGL/GLES.
No Python dependencies. This tests OpenGL ES semantics, not the full browser API.
Run with python3 scripts/check-gles.py from any directory.
"""
import ctypes as C
import json
import math
import os
from pathlib import Path
import subprocess
import sys

os.environ.setdefault("EGL_PLATFORM","surfaceless")
os.environ.setdefault("LIBGL_ALWAYS_SOFTWARE","1")
ROOT=Path(__file__).resolve().parents[1]
sources=json.loads(subprocess.check_output(["node","--input-type=module","-e",'''
import * as s from './src/shaders.js';
import { DEFAULT } from './src/model.js';
console.log(JSON.stringify({...s, renderVertex:s.renderVertex(DEFAULT.shader),
  customVertex:s.renderVertex("vec3 customEffect(vec3 p, vec3 base, float time){p.z+=sin(time+base.x);return p;}")}));
'''],cwd=ROOT,text=True))

P=C.c_void_p; I=C.c_int; U=C.c_uint; F=C.c_float; B=C.c_ubyte; S=C.c_ssize_t
egl=C.CDLL("libEGL.so.1"); gl=C.CDLL("libGLESv2.so.2")
def bind(lib,name,restype,*args):
    f=getattr(lib,name); f.restype=restype; f.argtypes=args; return f
def api(name,restype,*args): return bind(gl,"gl"+name,restype,*args)
def E(name,restype,*args): return bind(egl,"egl"+name,restype,*args)

display=E("GetDisplay",P,P)(None)
major=I(); minor=I()
assert E("Initialize",U,P,C.POINTER(I),C.POINTER(I))(display,C.byref(major),C.byref(minor)), "EGL initialization failed"
assert E("BindAPI",U,U)(0x30A0)
cfg=P(); count=I()
attrs=(I*11)(0x3033,1,0x3040,0x40,0x3024,8,0x3023,8,0x3022,8,0x3038)
assert E("ChooseConfig",U,P,C.POINTER(I),C.POINTER(P),I,C.POINTER(I))(display,attrs,C.byref(cfg),1,C.byref(count)) and count.value
W=H=640
surface=E("CreatePbufferSurface",P,P,P,C.POINTER(I))(display,cfg,(I*5)(0x3057,W,0x3056,H,0x3038))
context=E("CreateContext",P,P,P,P,C.POINTER(I))(display,cfg,None,(I*3)(0x3098,3,0x3038))
assert surface and context and E("MakeCurrent",U,P,P,P,P)(display,surface,surface,context)
print("Renderer:",api("GetString",C.c_char_p,U)(0x1F01).decode())
print("GL:",api("GetString",C.c_char_p,U)(0x1F02).decode())

get_error=api("GetError",U)
def check(where):
    err=get_error()
    assert not err, f"{where}: GL error {hex(err)}"

def compile_shader(kind,code):
    shader=api("CreateShader",U,U)(kind)
    src=C.c_char_p(code.encode())
    api("ShaderSource",None,U,I,C.POINTER(C.c_char_p),P)(shader,1,C.byref(src),None)
    api("CompileShader",None,U)(shader)
    status=I();api("GetShaderiv",None,U,U,C.POINTER(I))(shader,0x8B81,C.byref(status))
    if not status.value:
        log=C.create_string_buffer(16384);api("GetShaderInfoLog",None,U,I,P,P)(shader,len(log),None,log)
        raise AssertionError(log.value.decode())
    return shader

def program(v,f,varyings=None):
    vs=compile_shader(0x8B31,sources[v]);fs=compile_shader(0x8B30,sources[f])
    p=api("CreateProgram",U)()
    for sh in (vs,fs):api("AttachShader",None,U,U)(p,sh)
    if varyings:
        arr=(C.c_char_p*len(varyings))(*(x.encode() for x in varyings))
        api("TransformFeedbackVaryings",None,U,I,C.POINTER(C.c_char_p),U)(p,len(varyings),arr,0x8C8C)
    api("LinkProgram",None,U)(p)
    status=I();api("GetProgramiv",None,U,U,C.POINTER(I))(p,0x8B82,C.byref(status))
    if not status.value:
        log=C.create_string_buffer(16384);api("GetProgramInfoLog",None,U,I,P,P)(p,len(log),None,log)
        raise AssertionError(log.value.decode())
    print("PASS compile/link:",v,"+",f)
    return p

sim=program("simulationVertex","emptyFragment",["nextPosition","nextVelocity"])
draw=program("renderVertex","renderFragment")
back=program("screenVertex","backdropFragment")
cells=program("screenVertex","cellsFragment")
custom=program("customVertex","renderFragment")

gen=api("GenBuffers",None,I,C.POINTER(U))
bindbuf=api("BindBuffer",None,U,U)
bufferdata=api("BufferData",None,U,S,P,U)
vao_gen=api("GenVertexArrays",None,I,C.POINTER(U))
bindvao=api("BindVertexArray",None,U)
attr=api("VertexAttribPointer",None,U,I,U,B,I,P)
enableattr=api("EnableVertexAttribArray",None,U)
def new_buffer(values):
    b=U();gen(1,C.byref(b));bindbuf(0x8892,b.value)
    data=(F*len(values))(*values);bufferdata(0x8892,C.sizeof(data),data,0x88E4)
    return b.value
def vao_with(base,pos):
    vao=U();vao_gen(1,C.byref(vao));bindvao(vao.value)
    for b,attrs in ((base,[(0,0),(1,12)]),(pos,[(2,0),(3,12)])):
        bindbuf(0x8892,b)
        for loc,off in attrs:
            enableattr(loc);attr(loc,3,0x1406,0,24,P(off))
    bindvao(0);bindbuf(0x8892,0)
    return vao.value
def uniforms(p,**kw):
    api("UseProgram",None,U)(p)
    for name,value in kw.items():
        loc=api("GetUniformLocation",I,U,C.c_char_p)(p,name.encode())
        if loc<0:continue
        if isinstance(value,bool) or isinstance(value,int):api("Uniform1i",None,I,I)(loc,int(value))
        elif isinstance(value,tuple):api(f"Uniform{len(value)}f",None,I,*([F]*len(value)))(loc,*value)
        else:api("Uniform1f",None,I,F)(loc,value)
def read_pixels():
    pixels=(B*(W*H*4))()
    api("ReadPixels",None,I,I,I,I,U,U,P)(0,0,W,H,0x1908,0x1401,pixels)
    return bytes(pixels)
def pixel_at(p,x,y):return p[(y*W+x)*4:(y*W+x)*4+3]
def framebuffer():
    api("Viewport",None,I,I,I,I)(0,0,W,H)
    api("ClearColor",None,F,F,F,F)(0.,0.,0.,1.);api("Clear",None,U)(0x4000)

base=new_buffer([.1,0,.1,1,.7,.4, -.2,0,-.1,.3,.8,1.])
initial=new_buffer([.4,0,0,0,0,0, -.5,0,0,0,0,0])
out=new_buffer([0.]*12)
vao=vao_with(base,initial)
fb=U();api("GenTransformFeedbacks",None,I,C.POINTER(U))(1,C.byref(fb))
api("BindTransformFeedback",None,U,U)(0x8E22,fb.value)
api("BindBufferBase",None,U,U,U)(0x8C8E,0,out)
uniforms(sim,u_dt=.016,u_time=0.,u_depth=.4,u_motion=0.,u_scatter=0.,u_spring=5.5,u_damping=3.2,u_gravity=0.,u_swirl=0.,u_strength=0.,u_radius=.3,u_shockAge=20.,u_seed=1.,u_tool=0,u_mode=0,u_pointerActive=False,u_pointer=(0.,0.),u_shock=(0.,0.))
bindvao(vao)
api("Enable",None,U)(0x8C89);api("BeginTransformFeedback",None,U)(0)
api("DrawArrays",None,U,I,I)(0,0,2)
api("EndTransformFeedback",None)();api("Disable",None,U)(0x8C89)
api("BindTransformFeedback",None,U,U)(0x8E22,0)
api("BindBufferBase",None,U,U,U)(0x8C8E,0,0);bindvao(0)
check("transform feedback")
bindbuf(0x8892,out)
ptr=api("MapBufferRange",P,U,S,S,U)(0x8892,0,48,1)
assert ptr
result=list((F*12).from_address(ptr))
api("UnmapBuffer",B,U)(0x8892);bindbuf(0x8892,0)
assert all(math.isfinite(v) for v in result)
assert .1<result[0]<.4 and result[3]<0, result
assert -.5<result[6]<-.2 and result[9]>0, result
print("PASS transform feedback spring dynamics:", [round(x,5) for x in result[:6]])

# Compare the actual shader with the JS fallback for a seeded scatter step
# containing motion, swirl, pointer force and an expanding shockwave.
expected=json.loads(subprocess.check_output(["node","--input-type=module","-e",'''
import {stepParticles} from './src/cpu-renderer.js';
import {makeParticleRandoms} from './src/simulation-spec.js';
import {DEFAULT} from './src/model.js';
const points=new Float32Array([.1,0,.1,1,.7,.4,-.2,0,-.1,.3,.8,1.]);
const pos=new Float32Array([.4,0,0,0,0,0,-.5,0,0,0,0,0]);
const state={...DEFAULT,mode:'flow',depth:.4,motion:.6,scatter:.2,swirl:.3,gravity:.1,tool:'vortex',radius:.32,strength:2.2,seed:7331};
stepParticles(points,pos,makeParticleRandoms(2,state.seed),state,.7,.016,{active:true,x:.1,y:.1},{x:0,y:0,time:.4});
console.log(JSON.stringify([...pos]));
'''],cwd=ROOT,text=True))
parity=new_buffer([0.]*12)
api("BindTransformFeedback",None,U,U)(0x8E22,fb.value)
api("BindBufferBase",None,U,U,U)(0x8C8E,0,parity)
uniforms(sim,u_dt=.016,u_time=.7,u_depth=.4,u_motion=.6,u_scatter=.2,u_spring=5.5,u_damping=3.2,u_gravity=.1,u_swirl=.3,u_strength=2.2,u_radius=.32,u_shockAge=.3,u_seed=7331.,u_tool=3,u_mode=2,u_pointerActive=True,u_pointer=(.1,.1),u_shock=(0.,0.))
bindvao(vao)
api("Enable",None,U)(0x8C89);api("BeginTransformFeedback",None,U)(0)
api("DrawArrays",None,U,I,I)(0,0,2)
api("EndTransformFeedback",None)();api("Disable",None,U)(0x8C89)
api("BindTransformFeedback",None,U,U)(0x8E22,0)
api("BindBufferBase",None,U,U,U)(0x8C8E,0,0);bindvao(0)
check("CPU/GPU parity")
bindbuf(0x8892,parity)
ptr=api("MapBufferRange",P,U,S,S,U)(0x8892,0,48,1)
assert ptr
actual=list((F*12).from_address(ptr))
api("UnmapBuffer",B,U)(0x8892);bindbuf(0x8892,0)
error=max(abs(a-b) for a,b in zip(actual,expected))
assert all(math.isfinite(v) for v in actual) and error<3e-5,(actual,expected,error)
print("PASS CPU/GPU seeded scatter, motion, vortex and shockwave parity; max absolute error:",error)

# Draw a real geometry program to the framebuffer and verify non-black pixels.
drawvao=vao_with(base,out)
framebuffer()
uniforms(draw,u_time=0.,u_size=12.,u_depth=.4,u_yaw=0.,u_pitch=0.,u_zoom=1.,
         u_aspect=1.,u_dpr=1.,u_exposure=1.,u_motion=0.,u_pan=(0.,0.),
         u_mode=0,u_palette=0,u_lines=False,u_static=False,u_paper=False)
bindvao(drawvao);api("DrawArrays",None,U,I,I)(0,0,2)
check("particle draw")
pixels=read_pixels()
assert sum(any(pixels[i:i+3]) for i in range(0,len(pixels),4))>60
print("PASS particle rasterization")

# Actual indexed mesh and instanced chromatic draw calls.
edges=U();gen(1,C.byref(edges));bindbuf(0x8893,edges.value)
indices=(U*2)(0,1);bufferdata(0x8893,C.sizeof(indices),indices,0x88E4)
framebuffer()
uniforms(draw,u_mode=3,u_lines=True,u_static=False)
api("DrawElements",None,U,I,U,P)(1,2,0x1405,None);check("indexed mesh")
pixels=read_pixels()
assert any(pixels[i]>0 or pixels[i+1]>0 or pixels[i+2]>0 for i in range(0,len(pixels),4))
print("PASS indexed wire mesh")
framebuffer()
uniforms(draw,u_mode=6,u_lines=False,u_depth=.65)
api("DrawArraysInstanced",None,U,I,I,I)(0,0,2,3);check("instanced RGB")
pixels=read_pixels()
assert max(pixels[0::4])>0 and max(pixels[1::4])>0 and max(pixels[2::4])>0
print("PASS instanced chromatic rasterization")
framebuffer()
uniforms(draw,u_mode=4,u_lines=True,u_static=True)
api("DrawArrays",None,U,I,I)(1,0,2);check("static contour draw")
pixels=read_pixels()
assert any(pixels[i]>0 or pixels[i+1]>0 or pixels[i+2]>0 for i in range(0,len(pixels),4))
print("PASS static contour rasterization")

# The screen passes use an empty VAO and a full-screen triangle.
screen=U();vao_gen(1,C.byref(screen));bindvao(screen.value)
uniforms(back,u_background=(.03,.04,.05),u_resolution=(float(W),float(H)),u_dpr=1.,u_grid=True)
api("DrawArrays",None,U,I,I)(4,0,3)
check("background draw")
assert any(pixel_at(read_pixels(),W//2,H//2))
print("PASS background shader")
tex=U();api("GenTextures",None,I,C.POINTER(U))(1,C.byref(tex))
api("BindTexture",None,U,U)(0x0DE1,tex.value)
texdata=(B*16)(255,0,0,255,0,255,0,255,0,0,255,255,255,255,255,255)
api("TexImage2D",None,U,I,I,I,I,I,U,U,P)(0x0DE1,0,0x1908,2,2,0,0x1908,0x1401,texdata)
for param in (0x2801,0x2800):api("TexParameteri",None,U,U,I)(0x0DE1,param,0x2601)
uniforms(cells,u_source=0,u_resolution=(float(W),float(H)),u_imageAspect=(1.,1.),
         u_pan=(0.,0.),u_pointer=(0.,0.),u_cellSize=24.,u_dpr=1.,u_zoom=1.,u_time=0.,
         u_motion=.4,u_seed=1.,u_threshold=.05,u_exposure=1.,u_radius=.3,u_strength=1.,
         u_palette=0,u_tool=0,u_paper=False,u_mask=False,u_pointerActive=False)
api("DrawArrays",None,U,I,I)(4,0,3);check("Voronoi draw")
p=read_pixels();assert max(max(pixel_at(p,x,y)) for x in range(260,381,10) for y in range(260,381,10))>50
print("PASS Voronoi rasterization")
print("All native GLES smoke tests passed.")

# Optional developer fixture: draw packed six-float source samples to a PPM.
if len(sys.argv)==3:
    import array
    a=array.array('f');a.frombytes(Path(sys.argv[1]).read_bytes());N=len(a)//6
    values=list(a);positions=[]
    for i in range(N):positions.extend([values[6*i],values[6*i+1],values[6*i+2]*.48*.22,0,0,0])
    dbase=new_buffer(values);dpos=new_buffer(positions);dvao=vao_with(dbase,dpos)
    bindvao(screen.value);uniforms(back,u_background=(.031,.039,.047),u_resolution=(float(W),float(H)),u_dpr=1.,u_grid=True)
    api("DrawArrays",None,U,I,I)(4,0,3)
    uniforms(draw,u_time=0.,u_size=1.75,u_depth=.48,u_yaw=-.13,u_pitch=.13,u_zoom=1.03,
             u_aspect=1.,u_dpr=1.,u_exposure=1.12,u_motion=.4,u_pan=(0.,0.),
             u_mode=0,u_palette=0,u_lines=False,u_static=False,u_paper=False)
    api("Enable",None,U)(0x0BE2);api("BlendFunc",None,U,U)(0x0302,0x0303)
    bindvao(dvao);api("DrawArrays",None,U,I,I)(0,0,N);check("fixture draw")
    pix=read_pixels();rgb=bytearray()
    for y in range(H-1,-1,-1):
        for x in range(W):rgb.extend(pixel_at(pix,x,y))
    Path(sys.argv[2]).write_bytes(f"P6\n{W} {H}\n255\n".encode()+rgb)
    print("Wrote fixture render:",N,"points")
