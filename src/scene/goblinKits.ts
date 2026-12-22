import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { Unit } from '../game/combat/types'
import type { ClipModel } from './characters/clipModel'

// elite-goblin 原始站姿空間，Y 軸朝上，正面為 +Z。頭飾與披肩各合成一件。
type P = [number, number, number]
type Style = 'forest' | 'ruins' | 'wasteland' | 'worldtree'
const tau = 2 * Math.PI
const dark = '#422839', leather = '#763e28', copper = '#b66830', gold = '#ffbe4a', cream = '#ffeba1'
const blue = '#194767', jade = '#1d9088', mint = '#67ffde', red = '#c03431', wine = '#762339'
const bark = '#824432', ivory = '#ffedc6', plum = '#622f71', rose = '#ff86c9', leaf = '#84c636'
const up = new THREE.Vector3(0, 1, 0)

function workshop() {
  const parts: THREE.BufferGeometry[] = []
  function add(source: THREE.BufferGeometry, p: P, color: string) {
    const g = source.index ? source.toNonIndexed() : source
    g.deleteAttribute('uv')
    if (!g.attributes.normal) g.computeVertexNormals()
    g.computeBoundingBox()
    const box = g.boundingBox!, height = box.max.y - box.min.y || 1
    const c = new THREE.Color(color)
    const pos = g.attributes.position
    const rgb = new THREE.BufferAttribute(new Float32Array(pos.count*3),3)
    for (let i=0;i<pos.count;i++) {
      const k = 0.82 + 0.56 * (pos.getY(i)-box.min.y)/height
      rgb.setXYZ(i, c.r*k, c.g*k, c.b*k)
    }
    parts.push(g.translate(...p).setAttribute('color',rgb))
  }
  function oval(p: P, scale: P, color: string, roll=0, n=8) {
    add(new THREE.SphereGeometry(1,n,5).scale(...scale).rotateZ(roll),p,color)
  }
  function rod(a: P, b: P, r: number, end: number, color: string, sides=7) {
    const v = new THREE.Vector3(...b).sub(new THREE.Vector3(...a))
    const mid = new THREE.Vector3(...a).addScaledVector(v,0.5)
    const geo = new THREE.CylinderGeometry(end,r,v.length(),sides)
    add(geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up,v.normalize())),mid.toArray(),color)
  }
  // 以橢圓截面收出帽沿、帽頂和披肩。每一圈可偏心或向單側傾斜。
  function band(y: number, w: number, d: number, top: number, tw: number, td: number, color: string,
    tilt=0, x=0, tx=0, z=0) {
    const vertices: number[] = []
    const at = (i: number, high: boolean): P => {
      const a = i*tau/20, u = Math.sin(a)
      return [(high?tx:x)+u*(high?tw:w), (high?top:y)+(high && !tw ? 0 : tilt*u), z+Math.cos(a)*(high?td:d)]
    }
    for (let i=0;i<20;i++) {
      const a=at(i,false), b=at(i+1,false), c=at(i+1,true), e=at(i,true)
      vertices.push(...a,...b,...c)
      if (tw>0) vertices.push(...a,...c,...e)
    }
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3))
    add(geo,[0,0,0],color)
  }
  // 有中脊和背面的長葉／翼羽
  function blade(a:P,b:P,w:number,color:string,depth=w*0.47) {
    const mid = new THREE.Vector3(...a).lerp(new THREE.Vector3(...b),0.45)
    const off = new THREE.Vector3(b[1]-a[1],a[0]-b[0],0).normalize().multiplyScalar(w)
    const left = mid.clone().sub(off).toArray(), right=mid.clone().add(off).toArray()
    const loop = [a,right,b,left], coords:number[]=[]
    for (const s of [-1,1]) {
      for (let i=0;i<4;i++) {
        const u=loop[i], v=loop[(i+1)%4]
        coords.push(...(s===1?u:v),...(s===1?v:u),mid.x,mid.y,mid.z+s*depth)
      }
    }
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position',new THREE.Float32BufferAttribute(coords,3))
    add(geo,[0,0,0],color)
  }
  function jewel(x:number,y:number,z:number,r:number, color:string) {
    for(const [size,dist,tint] of [[1.22,0,dark],[1.1,0.13,gold],[0.78,0.32,color]] as const) {
      add(new THREE.OctahedronGeometry(r*size).scale(0.79,1,0.43),[x,y,z+r*dist],tint)
    }
  }
  function flower(p:P,r:number) {
    const [x,y,z]=p
    for (let i=0;i<5;i++) {
      const a = tau*i/5
      oval([x+Math.sin(a)*r*0.56,y+Math.cos(a)*r*0.56,z],[r*0.37,r*0.54,r*0.27],i%2?rose:'#ffb6d2',-a,6)
    }
    oval([x,y,z+r*0.23],[r*0.34,r*0.34,r*0.24],cream,0,6)
  }
  function finish(origin:P) {
    const g=mergeGeometries(parts)
    parts.length=0
    return g.translate(-origin[0],-origin[1],-origin[2])
  }
  return { oval, rod, band, blade, jewel, flower, finish }
}

function makeKit(style: Style) {
  const { oval, rod, band, blade, jewel, flower, finish }=workshop()
  if (style==='forest') {
    // 偏沿橡葉帽與羽毛，帽沿下緣保留瀏海。
    band(1.041,0.184,0.184,1.064,0.252,0.231,'#215332',0.033)
    band(1.064,0.252,0.231,1.079,0.249,0.228,leaf,0.033)
    band(1.079,0.249,0.228,1.099,0.187,0.185,'#559330',0.033)
    band(1.099,0.187,0.185,1.162,0.162,0.151,'#327936',0.033,0,-0.025)
    band(1.162,0.162,0.151,1.226,0.095,0.083,'#589d2c',0.033,-0.025,-0.078)
    band(1.226,0.095,0.083,1.27,0,0,'#94cf39',0.033,-0.078,-0.161)
    band(1.1,0.191,0.19,1.137,0.184,0.171,leather,0.033,0,-0.014)
    band(1.134,0.184,0.174,1.144,0.18,0.17,gold,0.033,-0.014,-0.016)
    blade([0.1,1.113,0.124],[0.32,1.305,0.052],0.058,'#f9872c')
    blade([0.125,1.132,0.117],[0.217,1.364,0.065],0.046,'#ffdf62')
    rod([0.104,1.127,0.161],[0.29,1.28,0.103],0.009,0.002,cream)
    jewel(0.1,1.142,0.16,0.044,red)
    for (let i=0;i<3;i++) oval([-0.151+i*0.031,1.204-i*0.01,0.075],[0.024,0.022,0.026],red,0,6)
  } else if (style==='ruins') {
    // 遺跡的藍金翼盔，兩側為三層錯開的羽片。
    band(1.018,0.2,0.205,1.062,0.204,0.201,blue)
    band(1.062,0.204,0.201,1.145,0.158,0.164,'#226575')
    band(1.145,0.158,0.164,1.193,0.093,0.102,blue)
    band(1.193,0.093,0.102,1.207,0,0,gold)
    band(1.013,0.204,0.209,1.03,0.209,0.212,gold)
    band(1.057,0.21,0.207,1.07,0.208,0.203,gold)
    for(const s of [-1,1]){
      for(let i=0;i<3;i++){
        const root:P=[s*0.161,1.043+i*0.024,0.074+i*0.012]
        const tip:P=[s*(0.35-i*0.023),1.111+i*0.076,-0.025]
        blade(root,tip,0.053,i===1?gold:cream)
        blade([root[0],root[1],root[2]+0.024],[tip[0]*0.93,tip[1]-0.022,0.03],0.024,i===1?copper:'#40b6b9')
      }
      jewel(s*0.183,1.064,0.108,0.048,mint)
    }
    blade([0,1.036,0.21],[0,1.26,0.006],0.055,gold)
    jewel(0,1.081,0.21,0.083,mint)
    blade([-0.031,1.083,0.249],[0.031,1.083,0.249],0.009,cream)
    blade([0,1.041,0.249],[0,1.125,0.249],0.009,cream)
  } else if (style==='wasteland') {
    // 皮革風鏡與分節彎角。
    band(0.997,0.199,0.201,1.076,0.202,0.196,leather)
    band(1.069,0.203,0.201,1.086,0.2,0.193,copper)
    rod([-0.057,1.045,0.203],[0.057,1.045,0.203],0.017,0.017,gold)
    for(const s of [-1,1]){
      const axis=(d:number):P=>[s*(0.084+0.32*d),1.053+0.4*d,0.176+d]
      for (const [a,b,r,c] of [[-0.044,0.005,0.084,dark],[0.005,0.024,0.079,copper],[0.024,0.032,0.071,gold],[0.032,0.04,0.059,'#582431'],[0.04,0.052,0.05,'#fa5717']] as const){
        rod(axis(a),axis(b),r,r*0.96,c,12)
      }
      oval([s*0.102-0.013,1.091,0.232],[0.019,0.008,0.006],cream,-0.46,6)
      const horn:P[]=[[s*0.14,1.021,0],[s*0.234,1.055,0],[s*0.301,1.113,-0.01],[s*0.314,1.192,-0.035],[s*0.282,1.261,-0.05]]
      const radii=[0.09,0.073,0.056,0.032,0.003]
      for(let i=0;i<4;i++)rod(horn[i],horn[i+1],radii[i],radii[i+1], [copper,'#da9d56','#f5cb91',ivory][i])
      for(let i=1;i<=3;i++)oval(horn[i],[radii[i],radii[i],radii[i]],['',copper,'#e5b06b',ivory][i],0,7)
      rod([s*0.182,1.032,0],[s*0.209,1.041,0],0.088,0.084,gold)
    }
  } else {
    // 世界巨樹的分枝鹿角與垂花。
    band(1.023,0.205,0.195,1.059,0.201,0.2,bark)
    for(const s of [-1,1]){
      const a:P=[s*0.197,1.199,-0.025]
      rod([s*0.133,1.065,0],a,0.048,0.033,bark)
      rod(a,[s*0.179,1.327,-0.035],0.037,0.022,copper)
      rod([s*0.179,1.326,-0.035],[s*0.12,1.397,0],0.022,0.003,cream)
      rod(a,[s*0.288,1.243,-0.028],0.032,0.019,copper)
      rod([s*0.287,1.24,-0.028],[s*0.326,1.34,0],0.02,0.002,cream)
      blade([s*0.107,1.052,0.096],[s*0.335,1.149,0.02],0.057,leaf)
      blade([s*0.1,1.055,0.071],[s*0.092,1.269,0],0.046,jade)
      for(let i=0;i<4;i++) oval([s*0.216,1.033-i*0.041,0.127],[0.022,0.034,0.024],['#a06be7',rose,'#ead2ff',mint][i],0,6)
      flower([s*0.166,1.095,0.14],0.067)
    }
    jewel(0,1.055,0.197,0.056,mint)
  }
  const head=finish([0,0.769986,0.013251])
  if (style==='forest') head.translate(0,-0.047,0)
  const cloth={forest:red,ruins:blue,wasteland:wine,worldtree:plum}[style]
  const trim={forest:'#ff9e2a',ruins:gold,wasteland:'#f27736',worldtree:'#ef91e2'}[style]
  band(0.654,0.208,0.139,0.719,0.146,0.125,cloth,0,0,0,0.022)
  band(0.714,0.154,0.133,0.748,0.126,0.112,trim,0,0,0,0.022)
  blade([0,0.731,0.151],[0,0.518,0.151],0.103,cloth,0.019)
  for(const s of [-1,1]){
    blade([0,0.71,0.156],[s*0.198,0.65,0.084],0.035,trim)
    blade([s*0.067,0.707,-0.069],[s*0.159,0.423,-0.153],0.107,cloth,0.034)
    blade([s*0.093,0.623,-0.144],[s*0.159,0.423,-0.155],0.046,trim,0.012)
    blade([s*0.12,0.623,0.142],[0,0.526,0.154],0.009,gold,0.004)
    if(style==='worldtree'||style==='forest'){
      blade([s*0.092,0.723,0.06],[s*0.241,0.597,0.074],0.057,style==='forest'?'#367c40':jade)
      blade([s*0.087,0.705,0.094],[s*0.176,0.558,0.117],0.047,leaf)
    }else {
      oval([s*0.178,0.681,0.012],[0.101,0.064,0.115],style==='ruins'?blue:dark,-s*0.28)
      oval([s*0.184,0.654,0.012],[0.107,0.049,0.121],style==='ruins'?gold:copper,-s*0.28)
      for(let i=0;i<3;i++)oval([s*(0.127+i*0.05),0.68-i*0.013,0.124],[0.012,0.012,0.011],cream,0,5)
    }
  }
  jewel(0,0.641,0.172,0.055,style==='wasteland'?red:mint)
  return {head,collar:finish([0,0.560134,0.025485])}
}

const kits = new Map<Style, ReturnType<typeof makeKit>>()

function styleOf(u: Unit) {
  if (u.species !== 'goblin' || u.tier !== 'normal' || u.castle !== null) return
  switch (u.homeRegion) {
    case 'forest':
    case 'ruins':
    case 'wasteland':
    case 'worldtree':
      return u.homeRegion
  }
}

const clearance = {forest:0.24, ruins:0.16, wasteland:0.16, worldtree:0.34}
export function goblinClearance(u: Unit) {
  const id = styleOf(u)
  return id ? clearance[id] : 0
}

export function mountGoblinKit(m: ClipModel) {
  const {Head, Spine02} = m.bones
  if (!Head || !Spine02) return
  // 同一隻的兩件配件一起受擊閃白，其他槽位不受影響。
  const material = new THREE.MeshLambertMaterial({ vertexColors: true })
  function attach(rest: typeof Head, name: string) {
    const mesh = new THREE.Mesh(EMPTY,material)
    mesh.name = name
    mesh.visible = false
    mesh.quaternion.copy(rest.worldInv)
    mesh.scale.setScalar(100) // 骨架的原生單位為公分
    mesh.raycast = () => {} // 配件不擴大點選範圍
    rest.bone.add(mesh)
    return mesh
  }
  const head = attach(Head,'GoblinHeadwear')
  const collar = attach(Spine02,'GoblinMantle')
  let current: Style | undefined
  return {
    material,
    update(u:Unit) {
      const id=styleOf(u)
      if(id===current) return
      current=id
      head.visible=collar.visible=!!id
      if(!id) return
      let kit=kits.get(id)
      if(!kit) {
        kit=makeKit(id)
        kits.set(id,kit)
      }
      head.geometry=kit.head
      collar.geometry=kit.collar
    },
    remove() {
      head.removeFromParent()
      collar.removeFromParent()
      material.dispose()
    },
  }
}
const EMPTY = new THREE.BufferGeometry()
