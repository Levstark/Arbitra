'use client';
import Image from 'next/image';
import {useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Label} from '@/components/ui/label';
import {adjustPixels,cropBounds,outputSize,removeEdgeBackground} from '@/lib/intelligence/image-edit';
const defaults={left:0,top:0,right:0,bottom:0,size:1600,brightness:100,sharpness:0,tolerance:16};
export function ImageEditor(){
 const [source,setSource]=useState<{url:string;image:HTMLImageElement;name:string}|null>(null);
 const [options,setOptions]=useState(defaults),[remove,setRemove]=useState(false),[white,setWhite]=useState(false),[colour,setColour]=useState('#ffffff'),[busy,setBusy]=useState(false),[error,setError]=useState(''),[preview,setPreview]=useState<string|null>(null),[dimensions,setDimensions]=useState('');
 const request=useRef(0);
 useEffect(()=>()=>{request.current++;},[]);
 useEffect(()=>()=>{if(source)URL.revokeObjectURL(source.url);},[source]);
 useEffect(()=>()=>{if(preview)URL.revokeObjectURL(preview);},[preview]);
 const reset=()=>{setOptions(defaults);setRemove(false);setWhite(false);setColour('#ffffff');setPreview(null);setError('');};
 async function load(file?:File){
  if(!file)return;const id=++request.current;setError('');setPreview(null);
  if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>20*1024*1024){setBusy(false);setError('Choose a JPEG, PNG or WebP image up to 20 MB.');return;}
  setBusy(true);const url=URL.createObjectURL(file);
  try{const image=new window.Image();image.src=url;await image.decode();if(image.naturalWidth*image.naturalHeight>20000000)throw new Error('Use an image with no more than 20 million pixels.');if(id!==request.current){URL.revokeObjectURL(url);return;}setSource({url,image,name:file.name});reset();}
  catch(e){URL.revokeObjectURL(url);if(id===request.current)setError(e instanceof Error?e.message:'Could not read this image.');}
  finally{if(id===request.current)setBusy(false);}
 }
 async function render(){
  if(!source)return;const id=++request.current;setBusy(true);setError('');setPreview(null);
  try{
   if(!Number.isFinite(options.brightness)||options.brightness<50||options.brightness>150||!Number.isFinite(options.sharpness)||options.sharpness<0||options.sharpness>100||!Number.isFinite(options.tolerance)||options.tolerance<0||options.tolerance>80)throw new Error('Use the displayed brightness, sharpening and tolerance ranges.');
   const crop=cropBounds(source.image.naturalWidth,source.image.naturalHeight,options),size=outputSize(crop.width,crop.height,options.size);
   const canvas=document.createElement('canvas');canvas.width=size.width;canvas.height=size.height;
   const ctx=canvas.getContext('2d',{willReadFrequently:true});if(!ctx)throw new Error('Your browser cannot edit this image.');
   ctx.drawImage(source.image,crop.x,crop.y,crop.width,crop.height,0,0,size.width,size.height);
   const pixels=ctx.getImageData(0,0,size.width,size.height);
   if(remove)removeEdgeBackground(pixels.data,size.width,size.height,[1,3,5].map(i=>parseInt(colour.slice(i,i+2),16)),options.tolerance);
   adjustPixels(pixels.data,size.width,size.height,options.brightness,options.sharpness);ctx.putImageData(pixels,0,0);
   if(white){ctx.globalCompositeOperation='destination-over';ctx.fillStyle='#ffffff';ctx.fillRect(0,0,size.width,size.height);}
   const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error('Could not export the image.')),'image/png'));
   if(id!==request.current)return;
   setPreview(URL.createObjectURL(blob));setDimensions(`${size.width} × ${size.height}px`);
  }catch(e){setError(e instanceof Error?e.message:'Image processing failed.');}finally{setBusy(false);}
 }
 function field(key:keyof typeof defaults,label:string,min:number,max:number){return <div className="space-y-1"><Label htmlFor={`edit-${key}`}>{label}</Label><Input id={`edit-${key}`} type="number" min={min} max={max} value={options[key]} onChange={e=>{setOptions(o=>({...o,[key]:Number(e.target.value)}));setPreview(null);}} disabled={busy}/></div>;}
 return <section className="space-y-4" aria-label="Local image editor" data-testid="local-image-editor">
  <p className="text-sm text-muted-foreground">Edit permitted photos locally. Nothing is uploaded; your original file stays unchanged. Review colours, edges, accessories and proportions before using an export.</p>
  <Input type="file" accept="image/jpeg,image/png,image/webp" aria-label="Choose an image to edit" disabled={busy} onChange={e=>void load(e.target.files?.[0])}/>
  {source&&<>
   <div className="grid gap-4 sm:grid-cols-2">
    <figure><figcaption className="mb-2 text-sm">Original · {source.image.naturalWidth} × {source.image.naturalHeight}px</figcaption><Image unoptimized src={source.url} alt="Original uploaded product" width={source.image.naturalWidth} height={source.image.naturalHeight} className="max-h-80 w-full rounded border object-contain"/></figure>
    <figure><figcaption className="mb-2 text-sm">Edited preview {preview&&`· ${dimensions}`}</figcaption>{preview?<Image unoptimized src={preview} alt="Edited product preview — review before export" width={options.size} height={options.size} className="max-h-80 w-full rounded border object-contain"/>:<p className="rounded border border-dashed p-8 text-sm text-muted-foreground">Apply edits to preview the current settings.</p>}</figure>
   </div>
   <fieldset disabled={busy} className="grid grid-cols-2 gap-3 md:grid-cols-4"><legend className="mb-2 text-sm font-medium">Crop from each edge (%) — output keeps the cropped aspect ratio</legend>{field('left','Crop left %',0,99)}{field('top','Crop top %',0,99)}{field('right','Crop right %',0,99)}{field('bottom','Crop bottom %',0,99)}</fieldset>
   <div className="grid gap-3 sm:grid-cols-3">{field('size','Output longest side (px)',64,2048)}{field('brightness','Brightness %',50,150)}{field('sharpness','Sharpen %',0,100)}</div>
   <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={remove} disabled={busy} onChange={e=>{setRemove(e.target.checked);setPreview(null);}}/>Remove a plain background connected to the image edge</label>
   {remove&&<div className="space-y-3"><p className="text-xs text-warn">Colour-based removal, not AI segmentation. Best for a plain backdrop. Similar-coloured product edges can be removed: inspect the preview and reset if inaccurate.</p><div className="grid grid-cols-2 gap-3"><div><Label htmlFor="edit-colour">Background colour</Label><Input id="edit-colour" type="color" value={colour} disabled={busy} onChange={e=>{setColour(e.target.value);setPreview(null);}}/></div>{field('tolerance','Background tolerance',0,80)}</div></div>}
   <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={white} disabled={busy} onChange={e=>{setWhite(e.target.checked);setPreview(null);}}/>Fill transparent areas with white</label>
   <p className="text-xs text-muted-foreground">Resizing does not recover missing detail. PNG exports preserve transparency unless white fill is selected. Edits are kept only in this tab; download the result to save it.</p>
   <div className="flex flex-wrap gap-2"><Button disabled={busy} onClick={()=>void render()}>Apply edits</Button><Button disabled={busy} variant="outline" onClick={reset}>Reset to original</Button>{preview&&<Button asChild><a href={preview} download={`${source.name.replace(/\.[^.]+$/,'')}-edited.png`}>Download edited PNG</a></Button>}<Button asChild variant="outline"><a href={source.url} download={source.name}>Download original</a></Button></div>
  </>}
  {busy&&<p role="status">Processing locally…</p>}{error&&<p role="alert" className="text-sm text-bad">{error}</p>}
 </section>;
}
