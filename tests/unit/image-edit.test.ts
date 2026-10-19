import {describe,it,expect} from 'vitest';
import {cropBounds,outputSize,removeEdgeBackground,adjustPixels} from '@/lib/intelligence/image-edit';
describe('local image editing',()=>{
 it('crops without stretching or accepting empty/invalid areas',()=>{
  expect(cropBounds(1000,500,{left:10,right:20,top:0,bottom:0})).toEqual({x:100,y:0,width:700,height:500});
  expect(outputSize(700,500,1400)).toEqual({width:1400,height:1000});
  expect(()=>cropBounds(100,100,{left:50,right:50,top:0,bottom:0})).toThrow();
  expect(()=>outputSize(100,100,Infinity)).toThrow();
  expect(()=>outputSize(100,100,4000)).toThrow();
 });
 it('removes edge-connected backdrop while retaining enclosed same-colour product detail',()=>{
  const data=new Uint8ClampedArray(5*5*4).fill(255);
  for(let y=1;y<4;y++)for(let x=1;x<4;x++){const p=(y*5+x)*4;data[p]=0;data[p+1]=0;data[p+2]=255;}
  data[12*4]=255;data[12*4+1]=255;
  removeEdgeBackground(data,5,5,[255,255,255],0);
  expect(data[3]).toBe(0);expect(data[12*4+3]).toBe(255);expect(data[6*4+3]).toBe(255);
 });
 it('keeps alpha intact during lighting and sharpening',()=>{
  const data=new Uint8ClampedArray(3*3*4).fill(100);for(let i=3;i<data.length;i+=4)data[i]=255;data[3]=0;
  adjustPixels(data,3,3,120,50);
  expect(data[0]).toBe(120);expect(data[3]).toBe(0);expect(data[7]).toBe(255);
 });
});

it("validates only crop fields when editor options contain other controls",()=>{const options={left:0,top:0,right:0,bottom:0,size:1600,brightness:100};expect(cropBounds(200,100,options)).toEqual({x:0,y:0,width:200,height:100});});
