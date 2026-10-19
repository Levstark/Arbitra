/** Local image operations. No network, generative model or invented product pixels. */
export const MAX_EDIT_SIDE = 2048;
export function cropBounds(width:number,height:number,crop:{left:number;top:number;right:number;bottom:number}) {
  const values=[crop.left,crop.top,crop.right,crop.bottom];
  if(!values.every(v=>Number.isFinite(v)&&v>=0&&v<100)||crop.left+crop.right>=100||crop.top+crop.bottom>=100)throw new Error('Crop must leave some of the original image visible.');
  return {x:Math.floor(width*crop.left/100),y:Math.floor(height*crop.top/100),width:Math.max(1,Math.floor(width*(100-crop.left-crop.right)/100)),height:Math.max(1,Math.floor(height*(100-crop.top-crop.bottom)/100))};
}
export function outputSize(width:number,height:number,longest:number) {
  if(!Number.isFinite(longest)||longest<64||longest>MAX_EDIT_SIDE)throw new Error(`Choose an output size from 64 to ${MAX_EDIT_SIDE}px.`);
  const scale=longest/Math.max(width,height);
  return {width:Math.max(1,Math.round(width*scale)),height:Math.max(1,Math.round(height*scale))};
}
/** Remove only matching pixels connected to an image edge, preserving enclosed details. */
export function removeEdgeBackground(data:Uint8ClampedArray,width:number,height:number,rgb:readonly number[],tolerance:number) {
  const count=width*height,seen=new Uint8Array(count),queue=new Int32Array(count);
  const threshold=Math.max(0,Math.min(80,tolerance))**2*3;let head=0,tail=0;
  const add=(p:number)=>{if(seen[p])return;seen[p]=1;const i=p*4;if(data[i+3]===0||(data[i]-rgb[0])**2+(data[i+1]-rgb[1])**2+(data[i+2]-rgb[2])**2<=threshold)queue[tail++]=p;};
  for(let x=0;x<width;x++){add(x);add((height-1)*width+x);}
  for(let y=0;y<height;y++){add(y*width);add(y*width+width-1);}
  while(head<tail){const p=queue[head++];data[p*4+3]=0;const x=p%width;if(x>0)add(p-1);if(x<width-1)add(p+1);if(p>=width)add(p-width);if(p+width<count)add(p+width);}
}
export function adjustPixels(data:Uint8ClampedArray,width:number,height:number,brightness:number,sharpness:number) {
  const gain=Math.max(.5,Math.min(1.5,brightness/100));
  for(let i=0;i<data.length;i+=4)for(let c=0;c<3;c++)data[i+c]*=gain;
  const amount=Math.max(0,Math.min(1,sharpness/100));if(!amount)return;
  const source=new Uint8ClampedArray(data);
  for(let y=1;y<height-1;y++)for(let x=1;x<width-1;x++){
    const p=(y*width+x)*4;const neighbours=[p-4,p+4,p-width*4,p+width*4];
    if(source[p+3]!==255||neighbours.some(n=>source[n+3]!==255))continue;
    for(let c=0;c<3;c++)data[p+c]=source[p+c]+amount*(4*source[p+c]-neighbours.reduce((sum,n)=>sum+source[n+c],0));
  }
}
