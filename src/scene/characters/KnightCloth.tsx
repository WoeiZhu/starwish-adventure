import { useEffect, useLayoutEffect, useMemo } from 'react'
import { useLoader } from '@react-three/fiber'
import * as THREE from 'three'
import type { KnightOutfit } from '../../data/appearance'
import maskUrl from './textures/knight-cloth-mask.png'

export function KnightCloth({ scene, outfit }: { scene: THREE.Object3D; outfit: KnightOutfit }) {
  const mask = useLoader(THREE.TextureLoader, maskUrl)
  const body = scene.getObjectByProperty('isSkinnedMesh', true) as THREE.SkinnedMesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>
  const materials = useMemo(() => {
    const base = body.material
    const jade = base.clone()
    mask.flipY = false // Match the original glTF atlas UVs.
    mask.needsUpdate = true
    jade.name = 'KnightJadeCloth'
    jade.onBeforeCompile = shader => {
      shader.uniforms.clothMask = { value: mask }
      shader.fragmentShader = 'uniform sampler2D clothMask;\n' + shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
         float dye = texture2D(clothMask, vMapUv).r;
         vec3 jade = min(vec3(1.0), diffuseColor.b * vec3(0.18, 4.25, 2.65) + vec3(0.0, 0.032, 0.018));
         diffuseColor.rgb = mix(diffuseColor.rgb, jade, dye);`,
      )
    }
    return { base, jade }
  }, [body, mask])
  useLayoutEffect(() => {
    body.material = outfit === 'jade' ? materials.jade : materials.base
    return () => { body.material = materials.base }
  }, [body, materials, outfit])
  useEffect(() => () => materials.jade.dispose(), [materials])
  return null
}
