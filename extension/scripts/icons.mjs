import {PNG} from 'pngjs'
import {mkdirSync, writeFileSync} from 'node:fs'

mkdirSync('extension/public/icon',{recursive:true})
for(const size of [16,32,48,96,128]){
  const image=new PNG({width:size,height:size})
  const scale=size===128 ? 0.75 : 0.95
  for(let y=0;y<size;y++) for(let x=0;x<size;x++){
    let opacity=0, light=0
    for(let sy=0;sy<8;sy++) for(let sx=0;sx<8;sx++){
      const u=(2*(x+(sx+0.5)/8)/size-1)/scale
      const v=Math.abs(2*(y+(sy+0.5)/8)/size-1)/scale
      const edge=v-0.64*(1-u*u)
      if(edge>0.04) continue
      opacity++
      if(edge>0 || (u>=-0.2 && u<0.38 && v<(0.38-u)*0.62))light++
    }
    const offset=(y*size+x)*4
    image.data.fill(Math.round(255*light/opacity),offset,offset+3)
    image.data[offset+3]=Math.round(255*opacity/64)
  }
  writeFileSync('extension/public/icon/'+size+'.png',PNG.sync.write(image))
}
