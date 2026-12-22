import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { TreeDef } from '../data/world'

// 世界生成器提供固定色票，相同樹種與顏色只建一份網格。
const trees = new Map<string, THREE.BufferGeometry>()
const shapes = {
  round: { radius: 1.46, base: 1.22, top: 3.85 },
  birch: { radius: 0.98, base: 1.75, top: 4.7 },
  pine: { radius: 1.25, base: 1.05, top: 4.6 },
}

function paint(geo: THREE.BufferGeometry, tint: THREE.Color, shade = 1) {
  const pos = geo.getAttribute('position')
  const colors = new THREE.BufferAttribute(new Float32Array(pos.count * 3), 3)
  for (let i = 0; i < pos.count; i++) {
    const light = shade * (0.81 + 0.09 * pos.getY(i))
    colors.setXYZ(i, tint.r * light, tint.g * light, tint.b * light)
  }
  geo.deleteAttribute('uv')
  return geo.setAttribute('color', colors)
}

export function fieldTreeGeometry({ kind, color }: TreeDef) {
  const key = kind + color
  const cached = trees.get(key)
  if (cached) return cached
  const foliage = new THREE.Color(color)
  const birch = kind === 'birch'
  const bark = new THREE.Color(birch ? '#efe6d7' : '#98613c')
  const height = birch ? 2.6 : 1.8
  const trunk = new THREE.CylinderGeometry(birch ? 0.12 : 0.17, birch ? 0.17 : 0.26, height, 8)
  const parts = [paint(trunk.translate(0, height / 2, 0), bark)]
  function leaves(x: number, y: number, z: number, width: number, h: number, shade: number) {
    const ball = new THREE.SphereGeometry(1, 10, 7).scale(width, h, width)
    parts.push(paint(ball.translate(x, y, z), foliage, shade))
  }
  if (kind === 'round') {
    // 高低錯落的樹冠，從斜上方也能看出枝葉層次。
    leaves(0, 2.23, 0, 1.1, 1, 0.84)
    leaves(-0.62, 2.63, -0.18, 0.79, 0.75, 1)
    leaves(0.65, 2.62, 0.17, 0.76, 0.71, 0.95)
    leaves(0.04, 3.01, -0.16, 0.86, 0.84, 1.08)
    leaves(-0.24, 2.75, 0.72, 0.56, 0.48, 1.03)
  } else if (birch) {
    leaves(0, 3, 0, 0.95, 1.25, 0.91)
    leaves(0.35, 3.9, 0.1, 0.6, 0.8, 1.04)
  } else {
    for (const [radius, h, y] of [[1.25, 1.9, 2], [0.95, 1.7, 3], [0.62, 1.4, 3.9]]) {
      const tier = new THREE.ConeGeometry(radius, h, 8).translate(0, y, 0)
      parts.push(paint(tier, foliage))
    }
  }
  const geometry = mergeGeometries(parts)
  geometry.name = 'field-tree-' + kind
  trees.set(key, geometry)
  return geometry
}

// 與主畫面共用樹高與根部位置，陰影只需樹幹和一團樹冠。
export function treeShadow(kind: TreeDef['kind']) {
  const { base, top, radius } = shapes[kind]
  const trunk = new THREE.CylinderGeometry(0.13, 0.23, base + 0.5, 6).translate(0, (base + 0.5) / 2, 0)
  const crown = kind === 'pine'
    ? new THREE.ConeGeometry(radius, top - base, 8)
    : new THREE.SphereGeometry(1, 8, 6).scale(radius, (top - base) / 2, radius)
  return mergeGeometries([trunk, crown.translate(0, (base + top) / 2, 0)])
}

// 只檢查鏡頭到人物之間的線段。依樹冠和樹幹分開算寬度，從樹下看過去仍能看見枝葉。
export function blocksView(tree: TreeDef, line: THREE.Line3) {
  const a = line.start, b = line.end
  const dx = b.x - a.x, dz = b.z - a.z
  const x = tree.x - a.x, z = tree.z - a.z
  const lengthSq = dx * dx + dz * dz
  const u = lengthSq ? THREE.MathUtils.clamp((x * dx + z * dz) / lengthSq, 0, 1) : 1
  const distanceSq = (x - dx * u) ** 2 + (z - dz * u) ** 2
  const { radius, base, top } = shapes[tree.kind]
  if (distanceSq > (radius * tree.s + 0.32) ** 2) return false
  const y = a.y + (b.y - a.y) * u
  if (y > top * tree.s + 0.45) return false
  return y >= base * tree.s - 0.4 || distanceSq < (0.26 * tree.s + 0.38) ** 2
}
