import { clamp } from './model.js';

export function snapValue(value,min,max,step){
  if(!Number.isFinite(value))return null;
  const snapped=clamp(min+Math.round((value-min)/step)*step,min,max);
  return Number(snapped.toFixed(8));
}
export function scrubValue(start,delta,min,max,step,fine=false){
  const rate=Math.max(step,(max-min)/340)*(fine?.12:1);
  return snapValue(start+delta*rate,min,max,step);
}
