import { presetJSON } from './model.js';

const WEBM_TYPES=['video/webm;codecs=vp9','video/webm;codecs=vp8','video/webm'];

export function webmType(){
  if(typeof MediaRecorder==='undefined'||typeof HTMLCanvasElement==='undefined'||typeof HTMLCanvasElement.prototype.captureStream!=='function')return null;
  return WEBM_TYPES.find(type=>MediaRecorder.isTypeSupported(type))||null;
}

function exportName(mode,extension) {
  return 'pointform-'+mode+'-'+new Date().toISOString().replace(/[:.]/g,'-').slice(0,19)+'.'+extension;
}

export class ExportController {
  constructor({getRenderer,getSettings,flush,onStatus,onRecording,canExportPLY}){
    Object.assign(this,{getRenderer,getSettings,flush,onStatus,onRecording,canExportPLY});
    this.recording=null;this.startToken=0;this.starting=false;this.urls=new Set();this.disposed=false;
  }
  download(blob,name){
    const url=URL.createObjectURL(blob);this.urls.add(url);
    const a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();
    setTimeout(()=>{URL.revokeObjectURL(url);this.urls.delete(url);},30000);
  }
  async run(kind){
    if(this.disposed)return;
    if(kind==='video')return this.toggleRecording();
    try{
      if(kind==='json'){
        const state=this.getSettings();this.download(new Blob([presetJSON(state)],{type:'application/json'}),exportName(state.mode,'json'));
        this.onStatus('Preset exported.');return;
      }
      await this.flush();
      if(this.disposed)return;
      const state=this.getSettings(),renderer=this.getRenderer();
      if(!renderer.image)throw new Error('Open an image before exporting.');
      if(kind==='ply'){
        if(!this.canExportPLY())throw new Error('This mode does not have a point cloud.');
        const name=exportName(state.mode,'ply');
        this.download(new Blob([renderer.exportPLY()],{type:'application/octet-stream'}),name);
        this.onStatus('Binary PLY point cloud exported.');return;
      }
      if(kind==='png'||kind==='png2'){
        if(kind==='png2'&&this.recording)throw new Error('Stop recording before exporting at 2× resolution.');
        const name=exportName(state.mode,'png');
        const blob=await renderer.capturePNG(kind==='png2'?2:1);
        if(!this.disposed){this.download(blob,name);this.onStatus('PNG exported.');}
      }
    }catch(error){this.onStatus(error.message,true);}
  }
  async toggleRecording(){
    if(this.recording||this.starting){this.stop();return;}
    const token=++this.startToken;this.starting=true;
    let stream;
    try {
      await this.flush();
      if(this.disposed||token!==this.startToken)return;
      const mimeType=webmType();
      if(!mimeType)throw new Error('This browser does not support WebM recording.');
      const renderer=this.getRenderer();
      if(renderer.lost||!renderer.image)throw new Error('No image is ready to record.');
      stream=renderer.activeCanvas().captureStream(30);
      const rec=new MediaRecorder(stream,{mimeType,videoBitsPerSecond:8000000});
      const chunks=[],name=exportName(this.getSettings().mode,'webm'),start=performance.now();
      const session={rec,stream,timer:null,tick:null,failed:false};
      rec.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
      rec.onstop=()=>{
        this.cleanup(session);
        if(this.disposed||session.failed)return;
        if(chunks.length){this.download(new Blob(chunks,{type:mimeType}),name);this.onStatus('WebM exported.');}
        else this.onStatus('No video frames were captured.',true);
      };
      rec.onerror=()=>{session.failed=true;this.onStatus('Video recording failed.',true);this.stop();};
      rec.start(250);this.recording=session;
      session.timer=setTimeout(()=>this.stop(),20000);
      session.tick=setInterval(()=>this.onRecording(true,Math.floor((performance.now()-start)/1000)),250);
      this.onRecording(true,0);this.onStatus('Recording silent WebM. Click Stop when finished.');
    }catch(error){
      stream?.getTracks().forEach(track=>track.stop());
      this.onStatus('Could not start recording: '+error.message,true);
    }finally{if(token===this.startToken)this.starting=false;}
  }
  cleanup(session){
    clearTimeout(session.timer);clearInterval(session.tick);
    session.stream.getTracks().forEach(track=>track.stop());
    if(this.recording===session){this.recording=null;this.onRecording(false,0);}
  }
  stop(){
    this.startToken++;this.starting=false;
    if(this.recording&&this.recording.rec.state!=='inactive')this.recording.rec.stop();
  }
  dispose(){
    this.disposed=true;const session=this.recording;this.stop();
    if(session)this.cleanup(session);
    for(const url of this.urls)URL.revokeObjectURL(url);
    this.urls.clear();
  }
}
