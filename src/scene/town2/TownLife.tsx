import { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { MERCHANT_APPEARANCE, NPC_ELDER_APPEARANCE } from '../../data/appearance'
import type { Piece } from '../../data/townLayout'
import { runtime } from '../../game/runtime'
import { useGame } from '../../game/store'
import { CharacterModel } from '../characters/CharacterModel'

const residents = [
  { name: 'MarketWalker', appearance: MERCHANT_APPEARANCE, speed: 1.35, stops: [[-2, 8], [-2, -3.4], [-4, -5]] },
  { name: 'PlazaWalker', appearance: NPC_ELDER_APPEARANCE, speed: 1.1, stops: [[4, -5], [2.2, -3.4], [2.2, 7]] },
] as const

function Resident({ resident }: { resident: typeof residents[number] }) {
  const group = useRef<THREE.Group>(null!)
  const motion = useRef({ speed: 0 })
  const route = useRef({ next: 1, direction: 1, wait: 0 })
  const [x, z] = resident.stops[0]
  useFrame((_, rawDt) => {
    if (useGame.getState().paused) return
    const dt = Math.min(rawDt, 0.08)
    const r = route.current
    motion.current.speed = 0
    if (r.wait > 0) { r.wait -= dt; return }
    const p = group.current.position
    const [tx, tz] = resident.stops[r.next]
    const dx = tx - p.x, dz = tz - p.z
    const remaining = Math.hypot(dx, dz)
    const playerX = runtime.player.x - p.x, playerZ = runtime.player.z - p.z
    if (Math.hypot(playerX, playerZ) < 1 && playerX * dx + playerZ * dz > 0) return
    const angle = Math.atan2(dx, dz) - group.current.rotation.y
    group.current.rotation.y += Math.atan2(Math.sin(angle), Math.cos(angle)) * (1 - Math.exp(-9 * dt))
    motion.current.speed = resident.speed
    const step = resident.speed * dt
    if (step < remaining) {
      p.x += dx * step / remaining
      p.z += dz * step / remaining
    } else {
      p.set(tx, 0, tz)
      if (r.next === 0 || r.next === resident.stops.length - 1) {
        r.direction *= -1
        r.wait = 2.4
        motion.current.speed = 0
      }
      r.next += r.direction
    }
  })
  return <group name={resident.name} ref={group} position={[x, 0, z]}>
    <CharacterModel appearance={resident.appearance} motion={motion} />
  </group>
}

export function TownLife({ fountain, saver }: { fountain: Piece; saver: boolean }) {
  const drops = useRef<THREE.InstancedMesh>(null!)
  const transform = useMemo(() => new THREE.Object3D(), [])
  const time = useRef(0)
  const perJet = saver ? 5 : 9
  const jets = useMemo(() => Array.from({ length: 4 }, (_, i) => {
    const angle = Math.PI * (i / 2 + 0.17)
    return [Math.cos(angle), Math.sin(angle)]
  }), [])
  useFrame((_, rawDt) => {
    if (useGame.getState().paused) return
    time.current += Math.min(rawDt, 0.08)
    jets.forEach(([x, z], jet) => {
      for (let i = 0; i < perJet; i++) {
        const t = (time.current * 0.82 + i / perJet + jet * 0.23) % 1
        const radius = 0.58 + 0.87 * t
        transform.position.set(x * radius, 1.46 + 0.38 * t - 1.28 * t * t, z * radius)
        transform.scale.set(0.033, 0.037 + 0.034 * t, 0.033)
        transform.updateMatrix()
        drops.current.setMatrixAt(jet * perJet + i, transform.matrix)
      }
    })
    drops.current.instanceMatrix.needsUpdate = true
  })
  return <>
    {residents.map(resident => <Resident key={resident.name} resident={resident} />)}
    <instancedMesh name="FountainDrops" ref={drops} args={[undefined, undefined, jets.length * perJet]}
      position={[fountain.x, 0, fountain.z]} scale={fountain.s} frustumCulled={false}>
      <sphereGeometry args={[1, 6, 4]} />
      <meshBasicMaterial color="#b9fcff" />
    </instancedMesh>
  </>
}
