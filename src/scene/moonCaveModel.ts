import * as THREE from 'three'
import { CAVE_WALLS, mulberry32 } from '../data/terrain'

type V = [number, number, number]
const tau = 2 * Math.PI
const slate = ['#485077','#625f8d','#485a83','#736b94','#384e76','#575684']
const moss = ['#23706b','#288678','#52b593','#85d684']
const gem = ['#226cc9','#32cde9','#baffff','#898aff','#56e3ec','#aafdf5']
const violet = ['#6944c9','#9570ff','#f8e2ff','#a795ff','#814fe4','#efbcff']

// 每個可淡出的部位一個頂點色網格，內外岩面共用同一組輪廓。
function batch(seed: number) {
  const rnd = mulberry32(seed)
  const pos: number[] = [], rgb: number[] = []
  const c = new THREE.Color()
  function tri(a: V,b: V,d: V,color: string,k=1,top=k) {
    pos.push(...a,...b,...d)
    c.set(color)
    rgb.push(c.r*k,c.g*k,c.b*k,c.r*k,c.g*k,c.b*k,c.r*top,c.g*top,c.b*top)
  }
  function skin(lo: V[], hi: V[], color: string, k=1) {
    for(let i=0;i<lo.length;i++){
      const j=(i+1)%lo.length
      const light=k*(0.85+0.25*rnd())
      tri(lo[i],lo[j],hi[j],color,light)
      tri(lo[i],hi[j],hi[i],color,light)
    }
  }
  function ring(x:number,y:number,z:number,w:number,d:number,n=8,rot=0):V[]{
    return Array.from({length:n},(_,i)=>{
      const a=rot+(i+0.5)*tau/n
      return [x+w*Math.sin(a),y,z+d*Math.cos(a)]
    })
  }
  function cap(row:V[],color:string,k=1){
    for(let i=1;i<row.length-1;i++)tri(row[0],row[i],row[i+1],color,k)
  }
  // 斜切柱狀節理，暗色底緣、亮面與局部覆苔的風化頂層。
  function rock(x:number,y:number,z:number,w:number,h:number,d:number,color:string,green=false){
    const lean=(rnd()-0.5)*w*0.24
    const slope=(rnd()-0.5)*Math.min(0.42,h*0.28)
    const shape=ring(0,0,0,w,d,8,(rnd()-0.5)*0.25)
    const row=(t:number,s:number):V[]=>shape.map(([a,,b])=>[x+a*s+lean*t,y+h*t+slope*t*a/w,z+b*s])
    const a=row(0,0.85),b=row(0.15,1.06),e=row(0.83,1.01),f=row(1,0.81)
    cap([...a].reverse(),color,0.49)
    skin(a,b,color,0.63)
    skin(b,e,color,1.05)
    skin(e,f,green?moss[1]:color,1.28)
    cap(f,green?moss[2]:color,1.24)
  }
  function shard(x:number,y:number,z:number,h:number,lean:number,pal:string[]){
    const a=ring(x,y,z,h*0.16,h*0.16,6)
    const b=ring(x+lean*0.68,y+h*0.71,z+0.07,h*0.134,h*0.134,6)
    const tip:V=[x+lean,y+h,z+0.08]
    for(let i=0;i<6;i++){
      const j=(i+1)%6
      tri(a[i],a[j],b[j],pal[i],0.58,2.65)
      tri(b[j],b[i],a[i],pal[i],2.65,0.58)
      tri(b[i],b[j],tip,pal[(i+1)%6],2.4,4.6)
    }
  }
  function cluster(x:number,z:number,h:number,s:number){
    shard(x,0,z,h,0.19*s,gem)
    shard(x-0.2*s,0,z+0.18,h*0.65,-0.31*s,violet)
    shard(x+0.23*s,0,z+0.32,h*0.52,0.34*s,gem)
    shard(x-0.08*s,0,z+0.39,h*0.38,-0.08*s,gem)
  }
  function capMushroom(x:number,z:number,h:number){
    const a=ring(x,h*0.7,z,h*0.11,h*0.11,7)
    skin(ring(x,0,z,h*0.19,h*0.19,7),a,'#ffeac6')
    const b=ring(x,h*0.65,z,h*0.48,h*0.48,9)
    const d=ring(x,h*0.74,z,h*0.51,h*0.51,9)
    const e=ring(x,h*0.96,z,h*0.29,h*0.29,9)
    skin(b,d,'#ffdcac',2.4)
    skin(d,e,'#f068a1',1.6)
    cap(e,'#ffabb0',1.4)
    for(let i=0;i<4;i++){
      const t=i*1.79
      cap(ring(x+Math.sin(t)*h*0.17,h*0.966,z+Math.cos(t)*h*0.17,h*0.055,h*0.055,5),'#fff9e0',2)
    }
  }
  function star(x:number,y:number,z:number,r:number){
    const points:V[]=Array.from({length:8},(_,i)=>{
      const a=i*tau/8,s=i%2?r*0.35:r
      return [x+Math.sin(a)*s*0.76,y+Math.cos(a)*s,z]
    })
    for(let i=0;i<8;i++)tri(points[i],points[(i+1)%8],[x,y,z+0.07],i%2?'#ffad37':'#fff1a3',2.1)
  }
  function moon(y:number,z:number,r:number){
    // 兩道嵌套圓弧共用尖端，中央留空懸一顆四芒星。
    const arc=(i:number,inner:boolean):V=>{
      const t=(i/20-0.5)*2
      const a=t*(inner?1.38:2.18)
      const scale=inner?0.835:1
      return [r*scale*Math.sin(a),y-r*(scale*Math.cos(a)-(inner?0.73:0)),z]
    }
    for(let i=0;i<20;i++){
      const a=arc(i,false),b=arc(i+1,false),d=arc(i,true),e=arc(i+1,true)
      tri(a,b,e,'#ffbd54',1.17,2.65)
      tri(e,d,a,'#ffbd54',2.65,1.17)
    }
    star(0,y+0.25*r,z+0.02,0.56*r)
  }
  function vine(x:number,y:number,z:number,len:number){
    let a:V=[x,y,z]
    for(let i=1;i<=6;i++){
      const b:V=[x+Math.sin(i*1.2)*0.066,y-len*i/6,z+0.015*i]
      const s=i%2?1:-1
      tri(a,b,[b[0]+0.16*s,b[1]+0.04,b[2]+0.045],moss[(i+1)%4],1.4)
      tri(a,b,[b[0]-0.08*s,b[1]+0.09,b[2]],moss[1])
      a=b
    }
    star(a[0],a[1]-0.09,a[2],0.108)
  }
  function finish(){
    const g=new THREE.BufferGeometry()
    g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3))
    g.setAttribute('color',new THREE.Float32BufferAttribute(rgb,3))
    g.computeVertexNormals()
    g.computeBoundingSphere()
    return g
  }
  return {rock,cluster,capMushroom,moon,star,vine,tri,ring,skin,cap,finish,rnd}
}

function wall(w:typeof CAVE_WALLS[number],seed:number){
  const m=batch(seed)
  const mid=(w.left+w.right)/2
  if(w.id==='north'){
    for(let i=-3;i<=3;i++){
      m.rock(i*1.57,-0.18,-3.52,1.39,4.55+m.rnd(),1.38,slate[(i+3)%6],true)
    }
    m.rock(0,-0.14,-2.7,1.9,3.9,0.8,'#29365d')
    // 洞底星盤，內圈亮金、外圈分段刻度。
    for(const r of [0.7,0.82]) {
      const arc=(radius:number)=>m.ring(0,0,0,radius,radius,32).map(([x,,y]):V=>[x,y+2.04,-1.81])
      m.skin(arc(r),arc(r+0.036),r>0.8?'#58cfd4':'#ffc35d',1.9)
    }
    m.star(0,2.04,-1.75,0.64)
    for(let i=0;i<8;i++)m.star(Math.sin(i*tau/8)*0.82,2.04+Math.cos(i*tau/8)*0.82,-1.77,i%2?0.076:0.14)
    for(const s of [-1,1]){
      m.cluster(s*1.76,-1.86,1.9,s)
      m.star(s*0.93,2.66,-1.78,0.15)
      m.star(s*1.27,1.86,-1.78,0.11)
    }
  }else{
    const s=Math.sign(mid)
    for(let i=0;i<4;i++){
      const z=-1.85+1.34*i
      m.rock(mid,-0.25,z,1.69,4.44+m.rnd()*0.68,1.26,slate[i],true)
      m.rock(s*5.03,-0.18,z,1.09,1.9+m.rnd()*1.62,1.08,slate[i+2],true)
    }
    m.rock(s*3.47,-0.1,2.47,0.99,3.73,1.06,slate[1])
    m.rock(s*4.89,-0.15,2.92,1.18,1.85,1.04,slate[2],true)
    m.rock(s*3.71,-0.12,3.27,1.29,0.72,0.88,slate[5],true)
    m.cluster(s*3.06,3.64,s>0?1.96:2.42,s)
    m.cluster(s*2.18,0.23,1.13,-s)
    for(let i=0;i<5;i++){
      m.rock(s*(2.56+m.rnd()*0.5),-0.12,0.88+0.42*i,0.57,0.36+m.rnd()*0.62,0.55,slate[i],true)
    }
    for(let i=0;i<6;i++){
      m.capMushroom(s*(3.75+m.rnd()*1.35),4.06+m.rnd()*0.41,0.32+m.rnd()*0.56)
    }
    for(let i=0;i<4;i++)m.vine(s*(3.18+0.25*i),3.98,3.31,0.76+m.rnd()*1.19)
  }
  return m.finish()
}

function ceiling(){
  const m=batch(812)
  for(let i=0;i<4;i++){
    m.rock(0,3.25,-2.76+1.54*i,4.93,1.98+m.rnd()*0.57,1.74,slate[i],true)
  }
  for(let i=-3;i<=3;i++){
    const y=3.49-0.11*i*i
    m.rock(i*1.04,y,2.83,0.98,1.72+m.rnd()*0.3,1.03,slate[(i+4)%6],true)
  }
  m.rock(0,3.47,3.66,0.89,1.68,0.46,'#29375e',true)
  m.moon(4.33,4.16,0.68)
  for(const s of [-1,1]){
    for(let i=0;i<4;i++)m.vine(s*(1.01+i*0.42),4.76-0.08*i*i,3.87,0.63+m.rnd()*0.76)
    for(let i=0;i<3;i++)m.star(s*(0.94+i*0.52),3.92-0.12*i*i,3.97,0.1+(i%2)*0.085)
  }
  return m.finish()
}

function floor(){
  const m=batch(451)
  m.cap(m.ring(0,0.018,0.58,3.76,4.63,16),'#34456a')
  m.cap(m.ring(0,0.022,0.26,2.62,3.44,16),'#53668b')
  for(const r of [1.46,1.61]){
    m.skin(m.ring(0,0.032,0,r,r,28),m.ring(0,0.032,0,r+0.058,r+0.058,28),'#75efea',1.5)
  }
  for(let i=0;i<6;i++){
    const z=2.24+i*0.99
    m.rock((i%2?1:-1)*0.17,-0.08,z,1.13-i*0.071,0.147,0.52,slate[i])
    for(const s of [-1,1]){
      const x=s*(1.35+m.rnd()*0.42)
      m.rock(x,-0.09,z-0.18,0.33,0.16,0.29,slate[(i+2)%6])
      m.tri([x-0.11,0.088,z-0.13],[x+0.11,0.088,z-0.13],[x,0.088,z-0.32],'#acffff',1.9)
    }
  }
  return m.finish()
}

export function buildMoonCave(){
  return {floor:floor(),roof:ceiling(),walls:CAVE_WALLS.map((w,i)=>wall(w,731+i))}
}
