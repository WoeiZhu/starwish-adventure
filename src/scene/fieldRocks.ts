import * as THREE from 'three'
import type { Tuft } from '../data/world'
import { rockColliderRadius } from '../world/chunks'

// 每圈半徑以碰撞半徑為單位。頂點色乘上區塊給每顆石頭的灰色，保留原本的明暗變化。
export function fieldRockGeometry(kind: 'meadow' | 'forest') {
  const forest = kind === 'forest'
  const points: number[] = []
  const colors: number[] = []
  const faces: number[] = []
  const sides = 9
  const rim = [1, 0.91, 0.97, 0.94, 1, 0.89, 0.94, 1, 0.95]
  // 每層依序為高度、半徑、斜度與邊緣起伏。共用同一圈的輪廓，讓石英紋與苔面貼合岩壁。
  const rings = forest
    ? [[-0.1, 0.91, 0, 0], [0.2, 1, 0, 0.04], [0.77, 0.84, -0.16, 0.17], [0.97, 0.79, -0.13, 0.06], [1.16, 0.53, -0.12, 0.02]]
    : [[-0.1, 0.91, 0, 0], [0.18, 1, 0, 0.03], [0.53, 0.94, 0.18, 0.06], [0.64, 0.9, 0.18, 0.06], [0.95, 0.75, 0.12, 0.04], [1.14, 0.47, 0.1, 0]]
  const palette = forest
    ? ['#878282', '#b0b3b5', '#75a247', '#99cb50', '#bbe16c']
    : ['#aaa29d', '#d7c9b9', '#fff4cf', '#e0d5c9', '#f3e9d8', '#fff8e9']

  function vertex(layer: number, i: number, color: THREE.Color) {
    const [height, radius, slope, ripple] = rings[layer]
    const a = i * 2 * Math.PI / sides
    const x = Math.cos(a) * rim[i]
    const z = Math.sin(a) * rim[i]
    const y = height + x * slope + ripple * Math.sin(3 * a + 0.5)
    points.push(x * radius, y, z * radius)
    colors.push(color.r, color.g, color.b)
  }
  // 層與層之間分開頂點，石紋邊緣才會清楚。
  for (let layer = 0; layer < rings.length - 1; layer++) {
    const color = new THREE.Color(palette[layer])
    if (!forest && layer === 2) color.multiplyScalar(1.65)
    const start = points.length / 3
    for (let i = 0; i < sides; i++) {
      vertex(layer, i, color)
      vertex(layer + 1, i, color)
      const a = start + i * 2
      const b = start + ((i + 1) % sides) * 2
      faces.push(a, a + 1, b, b, a + 1, b + 1)
    }
  }
  const top = points.length / 3
  const cap = new THREE.Color(palette[palette.length - 1])
  for (let i = 0; i < sides; i++) vertex(rings.length - 1, i, cap)
  for (let i = 1; i < sides - 1; i++) faces.push(top, top + i + 1, top + i)

  const geometry = new THREE.BufferGeometry()
  geometry.name = kind + '-rock'
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geometry.setIndex(faces)
  geometry.computeVertexNormals()
  return geometry
}

export function fieldRockShape(rock: Tuft): [number, number, number] {
  const radius = rockColliderRadius(rock)
  return radius ? [0, radius, radius] : [0, rock.s * 0.75, rock.s * 0.24]
}
