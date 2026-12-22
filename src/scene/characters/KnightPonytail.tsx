import { useLayoutEffect, useMemo, useRef, type RefObject } from 'react'
import { useFrame, useLoader } from '@react-three/fiber'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import * as THREE from 'three'
import { modelUrl } from '../../data/appearance'
import { animDt } from '../../game/combat/feel'
import { RUN_SPEED } from '../../game/runtime'
import { useGame } from '../../game/store'
import type { CharacterMotion } from './types'

export function KnightPonytail({ head, motion }: { head: THREE.Object3D; motion?: RefObject<CharacterMotion> }) {
  const gltf = useLoader(GLTFLoader, modelUrl('starwish-town-ai3d-v3/knight-ponytail.web.glb'))
  const model = useMemo(() => {
    const scene = gltf.scene.clone(true)
    return { scene, locks: scene.getObjectByName('PonytailLocks')! }
  }, [gltf])
  useLayoutEffect(() => {
    head.add(model.scene)
    return () => { head.remove(model.scene) }
  }, [head, model])
  const phase = useRef(0)
  useFrame((_, frameDt) => {
    if (useGame.getState().paused) return
    const dt = animDt(Math.min(frameDt, 0.05))
    const stride = Math.min(1, (motion?.current?.speed ?? 0) / RUN_SPEED)
    phase.current += dt * (2 + 10 * stride)
    model.locks.rotation.x = THREE.MathUtils.damp(model.locks.rotation.x, (0.17 + Math.sin(phase.current) * 0.12) * stride, 12, dt)
    model.locks.rotation.z = Math.cos(phase.current) * 0.06 * stride
  })
  return null
}
