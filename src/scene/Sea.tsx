// 星砂海岸南、東兩側的海（設計 5.2）：一張平面（terrain.ts 的 SEA 多邊形，略低於地面），加上沿岸線的一條白色浪花。
// 海不屬於任何區域，所以是可行走範圍外；海底（地面往外加深）在 terrain.ts 的 groundHeight。吃霧，遠處自然融進霧裡。
import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'
import { pointInPolygon } from '../data/geo'
import { COASTLINE } from '../data/regionShapes'
import { SEA, SEA_LEVEL, type P2 } from '../data/terrain'
import { buildRibbon, waterTexture } from './terrainMeshes'

/** 浪花帶的中心離岸線多遠（往海的那一側）與寬度 */
const FOAM_OFFSET = 1.6
const FOAM_WIDTH = 1.4

/** 岸線每個頂點往海那一側推 FOAM_OFFSET（相鄰兩段法線的平均，方向用「是不是落在海裡」判斷） */
function foamLine(): P2[] {
  return COASTLINE.map((p, i) => {
    let nx = 0
    let nz = 0
    for (const [a, b] of [
      [COASTLINE[i - 1], p],
      [p, COASTLINE[i + 1]],
    ]) {
      if (!a || !b) continue
      const len = Math.hypot(b.x - a.x, b.z - a.z) || 1
      nx += (b.z - a.z) / len
      nz += -(b.x - a.x) / len
    }
    const l = Math.hypot(nx, nz) || 1
    nx /= l
    nz /= l
    if (!pointInPolygon(p.x + nx, p.z + nz, SEA)) {
      nx = -nx
      nz = -nz
    }
    return { x: p.x + nx * FOAM_OFFSET, z: p.z + nz * FOAM_OFFSET }
  })
}

export function Sea() {
  const { water, foam, waterMat, foamMat } = useMemo(() => {
    // Shape 在 XY 平面，轉 −90° 後 y → −z：所以 y 填 −z
    const shape = new THREE.Shape(SEA.map((p) => new THREE.Vector2(p.x, -p.z)))
    const water = new THREE.ShapeGeometry(shape)
    const tex = waterTexture()
    // ShapeGeometry 的 uv 就是座標（公尺）：大約 14 m 一個水紋週期
    tex.repeat.set(1 / 14, 1 / 28)
    const waterMat = new THREE.MeshLambertMaterial({ map: tex, color: '#9fdcf5', emissive: '#2f8fc0', emissiveIntensity: 0.22, transparent: true, opacity: 0.9 })
    const foam = buildRibbon(foamLine(), FOAM_WIDTH, SEA_LEVEL + 0.03)
    const foamMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.5, depthWrite: false })
    return { water, foam, waterMat, foamMat }
  }, [])
  // 進城時整個主線世界會卸下：自己建的資源自己釋放
  useEffect(
    () => () => {
      water.dispose()
      foam.dispose()
      waterMat.map?.dispose()
      waterMat.dispose()
      foamMat.dispose()
    },
    [water, foam, waterMat, foamMat],
  )
  useFrame((s) => {
    const t = s.clock.elapsedTime
    if (waterMat.map) waterMat.map.offset.set(t * 0.004, t * 0.002)
    foamMat.opacity = 0.42 + Math.sin(t * 1.3) * 0.16
  })
  return (
    <>
      <mesh name="sea" geometry={water} material={waterMat} position={[0, SEA_LEVEL, 0]} rotation={[-Math.PI / 2, 0, 0]} />
      <mesh name="sea-foam" geometry={foam} material={foamMat} />
    </>
  )
}
