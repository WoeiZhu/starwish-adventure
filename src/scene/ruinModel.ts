import * as THREE from 'three'
import { mulberry32, type RuinPiece } from '../data/terrain'

type V = [number, number, number]
type XY = [number, number]
const tau = Math.PI * 2
const slate = '#525167', shadow = '#74667a', navy = '#253550', glaze = '#286178'
const gold = '#efb85f', pale = '#ffecaf', turquoise = '#72f6e3'
const stone = ['#ded2bd', '#f0dfbf', '#d8c4ad', '#c7bcae', '#e2cfbb']
const greens = ['#56864d', '#83b448', '#a6ce54', '#3a8056']

// 直接建立平面法線與頂點色，一件可遮擋的構件對應一個網格。
function mason(seed: number) {
  const random = mulberry32(seed)
  const pick = (palette = stone) => palette[Math.floor(random() * palette.length)]
  const pos: number[] = [], rgb: number[] = []
  const c = new THREE.Color()
  function tri(a: V, b: V, d: V, color: string, light = 1) {
    pos.push(...a, ...b, ...d)
    c.set(color).multiplyScalar(light * (color === turquoise ? 2.1 : 1.19))
    for (let i = 0; i < 3; i++) rgb.push(c.r, c.g, c.b)
  }
  function quad(a: V, b: V, d: V, e: V, color: string, light = 1) {
    tri(a, b, d, color, light)
    tri(a, d, e, color, light)
  }
  function skin(lo: V[], hi: V[], color: string, gain = 1) {
    for (let i = 0; i < lo.length; i++) {
      const j = (i + 1) % lo.length
      quad(lo[i], lo[j], hi[j], hi[i], color, gain)
    }
  }
  function cap(loop: V[], color: string) {
    for (let i = 2; i < loop.length; i++) tri(loop[0], loop[i - 1], loop[i], color)
  }
  function round(x: number, y: number, z: number, radius: number, n: number) {
    return Array.from({ length: n }, (_, i): V => {
      const a = (i - 0.5) * tau / n
      return [x + Math.sin(a) * radius, y, z + Math.cos(a) * radius]
    })
  }
  function tier(y: number, top: number, r: number, end: number, color: string, n = 8) {
    const hi = round(0, top, 0, end, n)
    skin(round(0, y, 0, r, n), hi, color)
    cap(hi, color)
  }
  // 灰縫、斜切邊與缺角分開著色，斷牆兩面都有厚度。
  function block(x: number, y: number, z: number, w: number, h: number, d: number, color: string) {
    const a = w / 2, b = d / 2, k = Math.min(a, b) * (0.23 + random() * 0.29)
    const points: XY[] = [[-a+k,b],[a-k,b],[a,b-k],[a,-b+k],[a-k,-b],[-a+k,-b],[-a,-b+k],[-a,b-k]]
    const layer = (dy: number, s: number) => points.map(([u,v]): V => [x + u*s, y + dy, z + v*s])
    const a0 = layer(0, 0.92), a1 = layer(h * 0.13, 1), a2 = layer(h * 0.88, 1)
    const a3 = layer(h, 0.89 + random() * 0.06)
    skin(a0, a1, color, 0.64)
    skin(a1, a2, color)
    skin(a2, a3, color, 1.15)
    cap(a3, color)
  }
  // 局部座標上的筆劃。從正面看，u 往右，v 往上。
  function pen(plane: (u: number, v: number) => V) {
    return (points: XY[], width: number, color: string) => {
      for (let i = 1; i < points.length; i++) {
        const [x,y] = points[i-1], [u,v] = points[i]
        const k = width * 0.5 / Math.hypot(u-x, v-y), a = (v-y)*k, b = (x-u)*k
        quad(plane(x+a,y+b), plane(u+a,v+b), plane(u-a,v-b), plane(x-a,y-b), color)
      }
    }
  }
  function crest(x: number, y: number, z: number, s: number, side: number) {
    const p = (u: number, v: number, d: number): V => [x + side*u*s, y + v*s, z + side*d*s]
    const ring = (w: number, h: number, d: number) =>
      [p(w,0,d), p(0,h,d), p(-w,0,d), p(0,-h,d)]
    const outer = ring(0.34,0.54,0), rim = ring(0.29,0.46,0.058), inner = ring(0.23,0.38,0.061)
    skin(outer, rim, slate)
    skin(rim, inner, gold)
    cap(inner, navy)
    const rays = Array.from({ length: 8 }, (_, i) => {
      const t = i * tau / 8, r = i % 2 ? 0.065 : 0.213
      return p(Math.cos(t)*r, Math.sin(t)*r*1.55, 0.067)
    })
    for (let i = 0; i < 8; i++) tri(rays[i], rays[(i+1)%8], p(0,0,0.19), i%2 ? turquoise : pale)
  }
  function bud(x: number, y: number, z: number, w: number, h: number, d: number, color: string, lean = 0) {
    const belt: V[] = [[x,y,z+d],[x+w,y,z],[x,y,z-d],[x-w,y,z]]
    for (let i = 0; i < 4; i++) {
      const a = belt[i], b = belt[(i+1)%4]
      tri(a,b,[x+lean,y+h,z],color,1.1)
      tri(b,a,[x-lean,y-h,z],color,0.84)
    }
  }
  function ivy(x: number, y: number, z: number, n: number, side: number) {
    for (let i = 0; i < 7; i++) {
      bud(x+(random()-0.5)*0.42, y+0.016, z-side*random()*0.24, 0.15,0.055+random()*0.065,0.17,pick(greens))
    }
    for (let i = 0; i < n; i++) {
      const dx = x+0.047*Math.sin(i*0.84), dy = y-0.102*i, dz = z+side*0.04
      const sign = i%2 ? 1 : -1
      bud(dx,dy,dz,0.041,0.105,0.04,'#426445')
      bud(dx+sign*0.07,dy-0.045,dz+side*0.035,0.092,0.137,0.058,pick(greens),-sign*0.064)
      if (i%6 === 2) {
        for (let j = 0; j < 3; j++) bud(dx+0.038*(j-1),dy-0.052*j,dz+side*0.116,0.047,0.07,0.045,j===0?'#f1c3ff':'#ac72eb')
      }
    }
  }
  function fracture(x: number, y: number, z: number, side: number, size: number) {
    const line = pen((u,v)=>[x+side*u*size, y+v*size, z])
    line([[0,0],[-0.075,-0.1],[0.01,-0.14],[-0.115,-0.32]],0.024,shadow)
    line([[-0.06,-0.24],[0.034,-0.25],[0.085,-0.31]],0.013,shadow)
  }
  function finish() {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.setAttribute('color', new THREE.Float32BufferAttribute(rgb, 3))
    g.computeVertexNormals()
    g.computeBoundingSphere()
    return g
  }
  return { pick, random, skin, quad, round, cap, tier, block, pen, crest, bud, ivy, fracture, finish }
}

const sealRadius = 2.94

// 祭壇可啟動時，讓四枚徽記一起發光。戰鬥開始便移除整層。
export function sealLight() {
  const { round, skin, finish } = mason(1802)
  for (const [x,z] of [[0,sealRadius],[sealRadius,0],[0,-sealRadius],[-sealRadius,0]]) {
    const loop = (r: number) => round(x,0.066,z,r,16).reverse()
    skin(loop(0.68),loop(0.78),pale)
    skin(loop(0.78),loop(0.86),'#8d67c5')
    skin(loop(0.86),loop(0.94),'#492880')
  }
  return finish()
}

export function ringFloor(radius: number) {
  const { quad, cap, round, pick, pen, finish } = mason(1800)
  const pt = (r: number, a: number, y: number): V => [Math.sin(a)*r, y, Math.cos(a)*r]
  // 同心鋪面，完成後調整到路面與鎖定圈之間。
  cap(round(0,0.032,0,radius+1.59,96), '#897c80')
  function band(r: number, t: number, n: number, y: number, color?: string, phase = 0) {
    for (let i = 0; i < n; i++) {
      const gap = color ? 0 : 0.016 / r
      const a = (i+phase)*tau/n+gap, b = (i+1+phase)*tau/n-gap
      quad(pt(r,a,y),pt(t,a,y),pt(t,b,y),pt(r,b,y),color ?? pick())
    }
  }
  for (let j = 0; j < 7; j++) band(0.63+j,1.595+j, j<3 ? 24 : 48,0.036,undefined,(j%2)*0.5)
  for (const r of [1.46,4.56,6.86]) {
    band(r,r+0.36,96,0.04,glaze)
    band(r+0.03,r+0.077,96,0.043,gold)
    band(r+0.28,r+0.325,96,0.043,pale)
  }
  for (let i = 0; i < 16; i++) {
    const angle = i*tau/16
    const p = (x: number, z: number, y: number): V =>
      [Math.sin(angle)*z+Math.cos(angle)*x, y, Math.cos(angle)*z-Math.sin(angle)*x]
    const diamond = (r: number, w: number, h: number, y: number, color: string) =>
      quad(p(0,r+h,y),p(w,r,y),p(0,r-h,y),p(-w,r,y),color)
    diamond(4.74,0.31,0.4,0.046,navy)
    diamond(4.74,0.21,0.315,0.049,gold)
    diamond(4.74,0.11,0.19,0.052,glaze)
    if (i%2) continue
    diamond(2.93,0.47,1.49,0.044,slate)
    diamond(2.93,0.388,1.32,0.046,gold)
    diamond(2.93,0.265,1.06,0.048,glaze)
    if (i%4) continue
    const line = pen((u,v)=>p(u,sealRadius-v,0.057))
    for (const [r,y,color] of [[0.83,0.05,navy],[0.77,0.052,gold],[0.685,0.054,glaze]] as const) {
      cap(round(0,0,0,r,16).map(([x,,z])=>p(x,sealRadius+z,y)),color)
    }
    // 四枚職業徽記，從石環外面朝祭壇看。
    if (i === 0) {
      line([[0,-0.5],[0,0.54]],0.105,pale)
      line([[-0.34,-0.19],[0.34,-0.19]],0.092,gold)
      line([[-0.11,0.34],[0,0.51],[0.11,0.34]],0.07,pale)
    } else if (i === 4) {
      line([[-0.25,0.47],[0.09,0.29],[0.2,0],[0.09,-0.29],[-0.25,-0.47]],0.076,pale)
      line([[-0.25,0.47],[-0.25,-0.47]],0.03,gold)
      line([[-0.46,0],[0.47,0]],0.055,gold)
      line([[0.3,0.14],[0.47,0],[0.3,-0.14]],0.06,pale)
    } else if (i === 8) {
      line([[0,-0.53],[0,0.02]],0.085,pale)
      line([[0,-0.03],[0.23,0.23],[0,0.51],[-0.23,0.23],[0,-0.03]],0.091,gold)
    } else {
      line([[0,0.51],[0,-0.51]],0.105,pale)
      line([[-0.44,0.09],[0.44,0.09]],0.105,pale)
      line([[0,0.41],[0.32,0.09],[0,-0.24],[-0.32,0.09],[0,0.41]],0.059,gold)
    }
  }
  // 南北兩條路最高 0.042，鎖定圈高 0.07。石板與鑲嵌位在 0.046–0.064。
  return finish().scale(1,0.72,1).translate(0,0.023,0)
}

export function altarBase() {
  const { tier, bud, finish } = mason(1801)
  tier(0,0.17,1.16,1.08,slate,12)
  tier(0.17,0.29,1.07,0.97,stone[1],12)
  tier(0.29,0.34,0.96,0.94,gold,12)
  tier(0.34,0.44,0.95,0.81,glaze,12)
  tier(0.44,0.76,0.59,0.48,stone[0])
  tier(0.76,0.83,0.52,0.67,gold)
  tier(0.83,0.94,0.67,0.68,navy)
  tier(0.94,0.97,0.46,0.45,'#56bebf')
  for (let i = 0; i < 8; i++) {
    const t = i*tau/8
    bud(Math.sin(t)*0.6,0.88,Math.cos(t)*0.6,0.079,i%2 ? 0.13 : 0.23,0.079,gold)
    bud(Math.sin(t)*0.525,0.595,Math.cos(t)*0.525,0.087,0.13,0.087,glaze)
  }
  return finish()
}

export function standingStone(index: number, h: number) {
  const { tier, block, crest, ivy, bud, fracture, pick, finish } = mason(1820 + index)
  const broken = index%3 === 0
  tier(0,0.19,0.675,0.636,shadow)
  tier(0.19,0.33,0.646,0.56,stone[1])
  tier(0.33,0.42,0.56,0.54,glaze)
  tier(0.42,0.46,0.54,0.53,gold)
  const top = h - (broken ? 0.17 : 0.49)
  block(0,0.46,0,0.79,top-0.46,0.73,pick())
  for (const s of [-1,1]) {
    crest(0,(top+0.46)*0.5,s*0.362,broken ? 0.62 : 1,s)
    fracture(s*0.2,top-(top-0.46)*0.14,s*0.368,s,broken ? 0.63 : 1.06)
  }
  if (broken) {
    block(-0.095,top,0,0.62,0.135,0.59,stone[3])
    ivy(0,top+0.12,0.32,4,1)
  } else {
    tier(top,top+0.14,0.475,0.622,shadow)
    tier(top+0.14,top+0.22,0.625,0.63,glaze)
    tier(top+0.22,top+0.265,0.64,0.63,gold)
    tier(top+0.265,h,0.63,0.45,stone[1])
    tier(h,h+0.014,0.33,0.31,glaze)
    for (const side of [-1,1]) {
      ivy(-side*0.32,h,side*0.344,5+index%4,side)
      bud(side*0.46,0.22,0.3,0.13,0.22,0.11,pick(greens),side*0.09)
    }
  }
  return finish()
}

export function fragment(p: RuinPiece, id: number) {
  const { random, pick, tier, block, ivy, bud, fracture, crest, cap, round, finish } = mason(1860+id)
  const { len, h } = p
  if (p.kind === 'column') {
    // 橫躺的柱身沿局部 X 軸延伸，保留舊版長度。
    cap(round(0,0,0,0.51,8).reverse(),stone[3])
    tier(0,0.18,0.51,0.51,shadow)
    tier(0.18,0.27,0.5,0.49,gold)
    tier(0.27,0.41,0.5,0.426,glaze)
    const n = Math.ceil(len/0.75), dh = (len-0.41)/n
    for (let i = 0; i < n; i++) {
      const y = 0.41+dh*i
      tier(y,y+dh-0.046,0.43,0.422,pick())
      tier(y+dh-0.046,y+dh,0.422,0.393,shadow)
    }
    // 旋轉前的 +X 對應倒柱頂部。
    for (let i = 0; i < 16; i++) {
      const angle = (random()-0.5)*2.2
      const x = Math.cos(angle)*0.39, z = Math.sin(angle)*0.39
      bud(x,0.54+random()*0.55,z,0.097,0.17,0.125,pick(greens))
    }
    for (const s of [-1,1]) {
      fracture(0.095,len-0.22,s*0.399,s,1.1)
      crest(0,len*0.55,s*0.39,0.66,s)
    }
    const shaft = finish().rotateZ(Math.PI/2).translate(len/2,0.402,0)
    const a = shaft.attributes.position
    // 柱尾斷口
    for (let i=0;i<a.count;i++) {
      if (a.getX(i)<-len/2+0.01) a.setX(i,a.getX(i)+0.23*Math.abs(a.getY(i)-0.2)+0.18*a.getZ(i))
    }
    shaft.computeVertexNormals()
    shaft.computeBoundingSphere()
    return shaft
  }
  const rows = Math.ceil(h/0.45), step = h/rows
  for (let j = 0; j <= rows; j++) {
    const x0 = (j===rows ? 0 : -len/2) + random()*0.09
    const x1 = len/2 - random()*0.12
    const count = Math.round((x1-x0)/0.89) + j%2
    let left = x0
    for (let i = 1; i <= count; i++) {
      const right = i===count ? x1 : x0+(x1-x0)*i/count+0.18*(random()-0.5)
      const y = j*step, x = (left+right)*0.5, d = 0.52+random()*0.08
      const height = j===rows ? 0.24+random()*0.33 : step
      block(x,y,0,right-left-0.008,height,d,j===0 ? '#aba09a' : pick())
      for (const side of [-1,1]) {
        if ((i+j)%3===0) fracture(x,y+height*0.85,side*(d/2+0.003),side,height*2)
        if (j===rows || (j===rows-1 && x < -0.22)) ivy(x,y+height,side*d/2,3+Math.floor(random()*7),side)
      }
      left = right
    }
  }
  for (const side of [-1,1]) {
    crest(len*0.164,h-0.42,side*0.298,1.01,side)
    for (let i=0;i<6;i++) {
      const x = (random()-0.5)*len
      bud(x,0.092,side*0.317,0.12+random()*0.1,0.11+random()*0.12,0.14,i%2?pick(greens):pick(),0.052)
    }
  }
  return finish()
}
