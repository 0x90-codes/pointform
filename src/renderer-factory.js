import { Renderer } from './renderer.js';
import { CPUCanvasRenderer } from './cpu-renderer.js';

/** 'auto' is the default; explicit backends make integration tests unambiguous. */
export function createRenderer({ canvas, ascii, state, callbacks={}, preference='auto' }) {
  if(!['auto','cpu','webgl'].includes(preference))preference='auto';
  if(preference!=='cpu'){
    try{return new Renderer(canvas,ascii,state,callbacks);}
    catch(error){
      if(preference==='webgl')throw error;
      console.info('Pointform: using software rendering.',error.message);
    }
  }
  return new CPUCanvasRenderer(canvas,ascii,state,callbacks);
}
