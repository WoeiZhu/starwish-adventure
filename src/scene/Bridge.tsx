import { useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { type BridgeDef } from '../data/terrain'
import { progress } from '../game/progress'
import { runtime } from '../game/runtime'
import { buildBridge, cableX, eyeDistance, eyeHeight, pulleyY } from './bridgeModel'

// 區塊往返時只重建容器，地標幾何體保留到遊戲結束。
const cache = new Map<BridgeDef, ReturnType<typeof buildBridge>>()
const painted = new THREE.MeshLambertMaterial({ vertexColors: true })
const cable = new THREE.CylinderGeometry(0.041, 0.041, 1, 7)
const hemp = new THREE.MeshLambertMaterial({ color: '#e3b879' })

function Drawbridge({ b, deck, frame }: { b: BridgeDef; deck: THREE.BufferGeometry; frame: THREE.BufferGeometry }) {
  const panel = useRef<THREE.Mesh>(null!)
  const lines = useRef<THREE.Group>(null!)
  const gate = useRef<THREE.MeshLambertMaterial>(null!)
  // 讀檔或區塊重新載入時，已開通的橋直接平放。
  const angle = useRef(progress.unlocks.includes(b.id) ? 0 : 1.25)
  const pivot = b.len / 2
  useFrame(({ camera }, dt) => {
    const target = progress.unlocks.includes(b.id) ? 0 : 1.25
    angle.current = THREE.MathUtils.damp(angle.current, target, 3.6, dt)
    if (Math.abs(angle.current - target) < 0.002) angle.current = target
    const a = angle.current
    panel.current.rotation.x = a
    // 橋板上的吊環繞鉸鏈運動，兩條繩的另一端固定在滑輪上。
    const y = eyeDistance * Math.sin(a) + eyeHeight * Math.cos(a)
    const z = -eyeDistance * Math.cos(a) + eyeHeight * Math.sin(a)
    const rig = lines.current
    rig.position.set(0, (pulleyY + y) / 2, z / 2)
    rig.rotation.x = Math.atan2(-z, pulleyY - y)
    rig.scale.y = Math.hypot(pulleyY - y, z)

    // 經過北岸門架時淡出橫樑，保留可走的橋板。
    const p = runtime.player
    const sin = Math.sin(b.rot), cos = Math.cos(b.rot)
    const near = (p.x - b.x) * sin + (p.z - b.z) * cos - pivot
    const far = (camera.position.x - b.x) * sin + (camera.position.z - b.z) * cos - pivot
    const across = (p.x - b.x) * cos - (p.z - b.z) * sin
    const blocked = near * far < 0 && Math.abs(across) < b.hw + 0.45 && Math.abs(near) < 5.5
    const m = gate.current
    m.opacity = THREE.MathUtils.damp(m.opacity, blocked ? 0.15 : 1, 14, dt)
    if (m.opacity > 0.998) m.opacity = 1
    if (m.transparent !== (m.opacity < 1)) {
      m.transparent = m.opacity < 1
      m.depthWrite = !m.transparent
      m.needsUpdate = true
    }
  })
  return (
    <>
      <mesh geometry={frame} castShadow receiveShadow>
        <meshLambertMaterial vertexColors ref={gate} />
      </mesh>
      <group position-z={pivot}>
        <mesh name="hinge" ref={panel} geometry={deck} material={painted} castShadow receiveShadow />
        <group ref={lines}>
          {[-1, 1].map(s => <mesh key={s} position-x={s * cableX(b)} geometry={cable} material={hemp} />)}
        </group>
      </group>
    </>
  )
}

export function Bridge({ b }: { b: BridgeDef }) {
  let model = cache.get(b)
  if (!model) {
    model = buildBridge(b)
    cache.set(b, model)
  }
  return (
    <group name={b.id} position={[b.x, 0, b.z]} rotation-y={b.rot}>
      {model.deck
        ? <Drawbridge b={b} deck={model.deck} frame={model.frame} />
        : <mesh geometry={model.frame} material={painted} castShadow receiveShadow />}
    </group>
  )
}
