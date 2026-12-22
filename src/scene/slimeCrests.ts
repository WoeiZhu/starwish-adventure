import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { SLIME_KINDS } from '../data/world'
import type { Unit } from '../game/combat/types'

// 尺寸以史萊姆身寬為單位。各造型共用單一頂點色材質，合併後每隻只多畫一次。
function petal(color: string, x: number, y: number, z: number, width: number, height: number, depth: number, angle = 0) {
  const geo = new THREE.SphereGeometry(1, 8, 6)
  geo.scale(width, height, depth).rotateZ(angle).translate(x, y, z)
  const tint = new THREE.Color(color)
  const colors = new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 3), 3)
  for (let i = 0; i < colors.count; i++) colors.setXYZ(i, tint.r, tint.g, tint.b)
  return geo.setAttribute('color', colors)
}

const sprout = mergeGeometries([
  petal('#438535', 0, 0.08, 0, 0.036, 0.12, 0.036),
  petal('#87d637', -0.13, 0.18, 0, 0.19, 0.078, 0.105, -0.55),
  petal('#c2ed42', 0.12, 0.22, 0, 0.19, 0.085, 0.1, 0.82),
])

const droplet = petal('#009cfa', 0, 0.15, 0, 0.17, 0.23, 0.16)
const pos = droplet.attributes.position
for (let i = 0; i < pos.count; i++) {
  const t = (pos.getY(i) - 0.15) / 0.23
  const taper = 1 - 0.65 * t
  pos.setXYZ(i, pos.getX(i) * taper, pos.getY(i), pos.getZ(i) * taper - 0.09 * t * t)
}
droplet.computeVertexNormals()
const drop = mergeGeometries([
  droplet,
  petal('#dcffff', -0.068, 0.16, 0.128, 0.036, 0.061, 0.025, -0.3),
  petal('#65efff', 0.17, 0.07, 0, 0.074, 0.115, 0.073, -0.55),
])

const petals = Array.from({ length: 5 }, (_, i) => {
  const a = i * Math.PI * 2 / 5
  return petal('#ff4384', -0.15 * Math.sin(a), 0.15 * Math.cos(a), 0, 0.105, 0.14, 0.06, a)
})
const blossom = mergeGeometries([...petals, petal('#ffce37', 0, 0, 0.055, 0.11, 0.11, 0.077)])
blossom.rotateX(-0.95).translate(0, 0.105, 0.04)

// 原貼圖帶綠色，依各造型補償貼圖的紅、藍色通道。數值為線性 RGB。
const variants = {
  sprout: { geometry: sprout, tint: new THREE.Color(0.86, 1.08, 0.42) },
  drop: { geometry: drop, tint: new THREE.Color(0.46, 0.91, 1.96) },
  blossom: { geometry: blossom, tint: new THREE.Color(2.6, 0.52, 1.02) },
}
const byColor = new Map(SLIME_KINDS.map(k => [k.color, variants[k.crest]]))
const material = new THREE.MeshLambertMaterial({ vertexColors: true })

export function meadowVariant(u: Unit) {
  return u.tier === 'normal' && u.species === 'slime' ? byColor.get(u.color) : undefined
}

export function createCrest() {
  const crest = new THREE.Mesh(sprout, material)
  crest.name = 'MeadowSlimeCrest'
  crest.visible = false
  // 維持原本可點選的身體範圍。
  crest.raycast = () => {}
  return crest
}
