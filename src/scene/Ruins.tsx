import { useContext, useRef } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'
import { RUINS, RUIN_PILLARS } from '../data/world'
import { type RuinPiece } from '../data/terrain'
import { SightCtx } from './Chunks'
import { fragment, ringFloor, standingStone } from './ruinModel'

const floor = ringFloor(RUINS.r)
const stones = RUIN_PILLARS.map((p, i) => {
  const h = [1.48, 2.67, 2.52, 1.63, 2.81, 3.13, 1.47, 2.84][i]
  return { p, h, geometry: standingStone(i, h), yaw: Math.atan2(p.x-RUINS.x,p.z-RUINS.z) }
})
const pieces = new Map<RuinPiece, THREE.BufferGeometry>()

// 沿原有的圓形碰撞列檢查視線，只有擋到角色或目標的單件石雕會淡出。
function Masonry({ name, geometry, x, z, yaw, h, len = 0 }: {
  name: string; geometry: THREE.BufferGeometry; x: number; z: number; yaw: number; h: number; len?: number
}) {
  const sight = useContext(SightCtx)
  const material = useRef<THREE.MeshLambertMaterial>(null!)
  const n = Math.ceil(len/0.6), ax = Math.cos(yaw), az = -Math.sin(yaw)
  function blocks({ start: a, end: b }: THREE.Line3) {
    const dx = b.x-a.x, dz = b.z-a.z, d2 = dx*dx+dz*dz
    if (d2 < 0.001) return false
    for (let i=0;i<=n;i++) {
      const offset = n ? len*(i/n-0.5) : 0
      const u = x+offset*ax-a.x, v = z+offset*az-a.z
      const t = (u*dx+v*dz)/d2
      if (t < 0 || t > 1 || a.y+(b.y-a.y)*t > h+0.55) continue
      if ((u-t*dx)**2+(v-t*dz)**2 < (len ? 0.65 : 0.83)**2) return true
    }
    return false
  }
  useFrame((_, dt)=>{
    const m = material.current
    const target = blocks(sight.player) || (sight.locked && blocks(sight.enemy)) ? 0.09 : 1
    if (m.opacity === target) return
    m.opacity = THREE.MathUtils.damp(m.opacity,target,target===1?9:18,dt)
    if (Math.abs(m.opacity-target)<0.003) m.opacity = target
    if (m.transparent !== (m.opacity < 1)) {
      m.transparent = m.opacity < 1
      m.depthWrite = !m.transparent
      m.needsUpdate = true
    }
  })
  return (
    <mesh name={name} geometry={geometry} position={[x,0,z]} rotation-y={yaw} castShadow receiveShadow>
      <meshLambertMaterial vertexColors ref={material} />
    </mesh>
  )
}

export function Ruins() {
  return (
    <group>
      <mesh name="ruin-floor" geometry={floor} position={[RUINS.x,0,RUINS.z]} receiveShadow>
        <meshLambertMaterial vertexColors />
      </mesh>
      {stones.map(({p, h, geometry, yaw}, i) =>
        <Masonry key={i} name={'ruin-pillar-'+i} geometry={geometry} x={p.x} z={p.z} yaw={yaw} h={h} />
      )}
    </group>
  )
}

export function RuinFragment({ p, index }: { p: RuinPiece; index: number }) {
  let geometry = pieces.get(p)
  if (!geometry) {
    geometry = fragment(p,index)
    pieces.set(p,geometry)
  }
  return <Masonry name={'ruin-'+p.kind+'-'+index} geometry={geometry} x={p.x} z={p.z} yaw={p.rot}
    h={p.kind==='wall'?p.h+0.57:0.9} len={p.len} />
}
