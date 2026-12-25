import { makeDemo, decodeUpload } from './demo.js';
import { sampleImage, contourLines, validateSettings, lum } from './model.js';

export const CPU_LIMIT = 60000;
export const GPU_LIMIT = 450000;

export function readPixels(canvas) {
  const image = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height);
  return { width: image.width, height: image.height, data: image.data };
}

export function prepareGeometry(image, settings, budget = GPU_LIMIT) {
  const s = validateSettings(settings);
  s.density = Math.min(s.density, budget === CPU_LIMIT ? CPU_LIMIT : GPU_LIMIT);
  // Raster modes sample independently from the particle budget. Don't use a
  // sparse geometry count to decide whether a source is entirely invisible.
  let hasVisiblePixels=false;
  for(let i=0;i<image.data.length;i+=4){
    if(image.data[i+3]>=26&&(!s.mask||lum(image.data[i]/255,image.data[i+1]/255,image.data[i+2]/255)>=s.threshold)){hasVisiblePixels=true;break;}
  }
  return { data: sampleImage(image, s), contours: contourLines(image, s.contours, 160), hasVisiblePixels };
}

export async function runImageJob(job) {
  switch (job.kind) {
    case 'demo': {
      const canvas = makeDemo();
      return { image: readPixels(canvas), name: 'Torus knot', description: canvas.width + ' × ' + canvas.height + ' · procedural' };
    }
    case 'decode': {
      const { canvas, name, originalWidth, originalHeight } = await decodeUpload(job.file);
      return { image: readPixels(canvas), name, description: originalWidth + ' × ' + originalHeight };
    }
    case 'prepare':
      return prepareGeometry(job.image, job.settings, job.budget);
    default:
      throw new Error('Unknown image-processing job.');
  }
}

export function transferables(result) {
  if (result.image) return [result.image.data.buffer];
  return [result.data.points.buffer, result.data.mesh.buffer, result.data.stars.buffer, result.contours.buffer];
}
