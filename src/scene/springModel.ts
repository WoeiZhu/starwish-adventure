import * as THREE from 'three'
import { mulberry32 } from '../data/terrain'
import { SPRING } from '../data/world'

type V = [number, number, number]
const tau = Math.PI * 2
export const waterRadius = SPRING.r - 0.4

// 將每一組會一起變化的幾何合成一個頂點色網格。
function batch() {
  const positions: number[] = [], colors: number[] = []
  const tint = new THREE.Color()
  function tri(a: V, b: V, c: V, color: string, gain = 1) {
    positions.push(...a, ...b, ...c)
    tint.set(color).multiplyScalar(gain)
    for (let i = 0; i < 3; i++) colors.push(tint.r, tint.g, tint.b)
  }
  function quad(a: V, b: V, c: V, d: V, color: string, gain = 1) {
    tri(a,b,c,color,gain)
    tri(a,c,d,color,gain)
  }
  function finish() {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions,3))
    g.setAttribute('color', new THREE.Float32BufferAttribute(colors,3))
    g.computeVertexNormals()
    g.computeBoundingSphere()
    return g
  }
  return { tri, quad, finish }
}

const polar = (a: number, r: number, y: number): V => [Math.sin(a)*r, y, Math.cos(a)*r]

function embankment() {
  const m = batch(), rnd = mulberry32(222)
  // 四個方向各有一條低平踏道，兩側做舊石、金線和菱形鑲片。
  const stone = ['#8491aa','#697998','#63758f','#8798ac','#7a83a0']
  const segment = tau/48
  for (let i = 0; i < 48; i++) {
    const a = i * segment
    const path = i%12 < 2 || i%12 === 11
    const outer = path ? 6.33 - 0.14 * Math.abs(Math.sin(a*2)) : 5.7+rnd()*0.57
    const h = path ? 0.057 : 0.077+rnd()*0.13
    const color = path ? '#c5c8ce' : stone[i%stone.length]
    const corner = (r:number,y:number,side:number,half=0.49) => polar(a+side*half*segment,r,y)
    const face = (r0:number,h0:number,r1:number,h1:number,tone:string,k=1) =>
      m.quad(corner(r0,h0,-1),corner(r0,h0,1),corner(r1,h1,1),corner(r1,h1,-1),tone,k)
    face(4.53,0.026,4.76,0.049,'#40556b')
    face(4.76,0.049,4.91,0.054,'#ffd682')
    face(4.91,0.054,5.06,0.055,'#274755')
    face(5.06,0.055,5.19,h,color,0.79)
    face(5.19,h,outer-0.14,h,color,1.16)
    face(outer-0.14,h,outer,-0.018,color,0.62)
    for (const side of [-1,1]) {
      m.quad(corner(5.06,0.03,side),corner(5.19,h,side),corner(outer-0.14,h,side),corner(outer,0,side),'#475166')
    }
    if (i%3===0) {
      const gem = (size:number,y:number,tone:string) =>
        m.quad(polar(a,5.52-size,y),polar(a-size/7,5.52,y),polar(a,5.52+size,y),polar(a+size/7,5.52,y),tone,1.5)
      gem(0.29,h+0.005,'#34425d')
      gem(0.205,h+0.012,path?'#f7c66a':'#6adacc')
    }
    if (!path) {
      for(let k=0;k<5;k++) {
        const t = a+(rnd()-0.5)*segment
        const r = outer-0.13+rnd()*0.31
        const tip = polar(t+(rnd()-0.5)*0.07,r+0.17,0.19+rnd()*0.35)
        m.tri(polar(t-0.014,r,0),polar(t+0.014,r,0),tip,['#208375','#65b780','#8ecc88'][k%3])
      }
    }
  }
  return m.finish()
}

// 花瓣沿中脈折起，兩套頂點位置共用索引次序，淨化時由含苞過渡到盛開。
function lilies(open: boolean) {
  const m = batch(), rnd = mulberry32(68)
  for(const i of [2,4,6,10,13,15,18,21,25,27,30,34,37,39,43,46]) {
    const a = i*tau/48, big = i%3===0
    const [x,,z] = polar(a,big?3.86:4.13,0)
    const size = big?0.58:0.35+rnd()*0.1
    const pt = (t:number,r:number,y:number):V => [x+size*r*Math.sin(t),0.063+size*y,z+size*r*Math.cos(t)]
    for(let k=0;k<11;k++) {
      const t = a+k*tau/12
      m.tri(pt(0,0,0.01),pt(t,1,0.028),pt(t+tau/12,1,0.028),k%2?'#318778':'#409878')
    }
    if (!big && i%2===0) continue
    for(let k=0;k<14;k++) {
      const inner = k>=7
      const t = k*tau/7 + (inner?0.43:0)
      const b = pt(t,0.07,0.06)
      const r = open ? inner?0.35:0.55 : inner?0.2:0.28
      const tip = pt(t,open ? inner?0.51:0.93 : 0.06,open ? inner?0.65:0.38 : 0.85)
      const mid = pt(t,r,open?0.18:0.42)
      for (const side of [-1,1]) {
        const edge = pt(t+side*0.52,r,open?0.29:0.39)
        m.tri(b,edge,mid,inner?'#ffaf99':'#ff6793',1.5)
        m.tri(mid,edge,tip,inner?'#fff6c9':'#ffbdde',side===1?1.35:1.05)
      }
    }
    for(let j=0;j<7;j++)m.tri(pt(j*tau/7,0.24,0.22),pt((j+1)*tau/7,0.24,0.22),pt(0,0,0.52),'#ffbf45',2)
  }
  return m.finish()
}

export function buildSpring() {
  const flowers = lilies(false), blooming = lilies(true)
  flowers.morphAttributes.position = [blooming.attributes.position]
  flowers.morphAttributes.normal = [blooming.attributes.normal]
  return { shore:embankment(), flowers }
}

export function moonShard() {
  const m = batch()
  // 月牙兩面做斜切，兩端收在相同的尖角。
  function arc(t:number, layer:number, z:number):V {
    const a = t*2.32
    const x = Math.sin(a)*0.53, y = -Math.cos(a)*0.53
    const innerX = Math.sin(t*1.23)*0.412
    const innerY = 0.221-Math.cos(t*1.23)*0.413
    return [x+(innerX-x)*layer,y+(innerY-y)*layer,z*(1-t*t)]
  }
  for(let i=0;i<24;i++){
    const a = i/12-1, b = (i+1)/12-1
    for (const s of [-1,1]) {
      m.quad(arc(a,0,0),arc(b,0,0),arc(b,0.42,0.106*s),arc(a,0.42,0.106*s),'#ffa445',1.76)
      m.quad(arc(a,0.42,0.106*s),arc(b,0.42,0.106*s),arc(b,1,0),arc(a,1,0),'#fff0a9',1.8)
    }
  }
  for (const [x,y,r] of [[0,0.14,0.275],[-0.29,0.42,0.082],[0.31,0.5,0.063]]) {
    const point = (i:number):V => {
      const k = i%2===0?r:r*0.38
      return [x+Math.sin(i*tau/8)*k*0.79,y+Math.cos(i*tau/8)*k,0]
    }
    for(let i=0;i<8;i++)for(const side of [-1,1])
      m.tri(point(i),point(i+1),[x,y,side*r*0.56],i%2?'#4ae5ff':'#edffff',1.8)
  }
  return m.finish()
}
