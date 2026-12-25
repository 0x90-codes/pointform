import { ImageProcessor, LatestJobQueue } from './image-processor.js';
import { CPU_LIMIT, GPU_LIMIT } from './image-jobs.js';

function canvasFromImage(image) {
  const canvas = document.createElement('canvas');
  canvas.width=image.width;canvas.height=image.height;
  canvas.getContext('2d').putImageData(new ImageData(image.data,image.width,image.height),0,0);
  return canvas;
}

/** Coordinates source lifetime and asynchronous geometry, independently of DOM controls. */
export class SourceController {
  constructor({ getRenderer, getSettings, onLoading=()=>{}, onSource=()=>{}, onCommit=()=>{}, onBusy=()=>{}, onError=()=>{}, processor=new ImageProcessor(), canvasFactory=canvasFromImage }) {
    Object.assign(this,{getRenderer,getSettings,onLoading,onSource,onCommit,onError,processor,canvasFactory});
    this.token=0;this.source=null;this.committed=null;this.loading=null;this.disposed=false;
    this.queue=new LatestJobQueue(
      ({ source, settings, budget }) => processor.request({kind:'prepare',image:source.image,settings,budget}),
      (result,input) => this.commit(result,input),
      { onBusy, onError:(error,input)=>{
        if(input.source===this.source&&this.source!==this.committed)this.source=this.committed;
        if(input.source.token===this.token)this.onLoading(false);
        this.onError(error);
      } }
    );
  }
  get backend(){return this.processor.backend;}

  load(kind,file=null){
    if(this.disposed)return Promise.resolve();
    const token=++this.token;
    this.onLoading(true,kind==='demo'?'Building the specimen locally.':'Reading the source locally.');
    const task=(async()=>{
      try {
        const decoded=await this.processor.request({kind,file});
        if(this.disposed||token!==this.token)return;
        this.source={...decoded,token};
        await this.schedule(0);
      }catch(error){
        if(!this.disposed&&token===this.token){this.onLoading(false);this.onError(error);}
      }
    })();
    this.loading=task;
    task.finally(()=>{if(this.loading===task)this.loading=null;});
    return task;
  }

  schedule(delay=150){
    if(!this.source||this.disposed)return Promise.resolve({status:'idle'});
    const renderer=this.getRenderer();
    return this.queue.submit({
      source:this.source,
      settings:{...this.getSettings()},
      budget:renderer.backend==='cpu'?CPU_LIMIT:GPU_LIMIT,
    },delay);
  }

  commit(result,{source}){
    const renderer=this.getRenderer();
    const changed=this.committed!==source;
    renderer.hasVisiblePixels=result.hasVisiblePixels;
    if(changed){
      const canvas=this.canvasFactory(source.image);
      const settings=this.getSettings();
      const morph=settings.morph&&!['ascii','cells','contour'].includes(settings.mode);
      renderer.setPreparedImage(canvas,source.image,result.data,result.contours,morph);
      renderer.time=0;renderer.shock.time=-100;this.committed=source;
      this.onSource(source,canvas);
    }else renderer.replaceGeometry(result.data,result.contours);
    this.onCommit(result);
    if(source.token===this.token)this.onLoading(false);
  }

  async flush(){
    // Decode can finish while we are waiting on an earlier geometry build.
    while(this.loading)await this.loading;
    return this.queue.flush();
  }

  dispose(){
    this.disposed=true;this.token++;this.queue.dispose();this.processor.dispose();
  }
}
