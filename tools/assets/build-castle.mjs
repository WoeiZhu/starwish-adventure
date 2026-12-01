// 把霧隱古堡 v002（Mistveil_Castle_Atmosphere_v002，原檔 229 MB、220 萬三角形）縮成遊戲用的版本。
//   - 松林針葉（157 萬三角形）整組拿掉，遊戲裡改用程式產生的重複樹（scene/Castle.tsx）。
//   - 城牆、塔、建築依種類簡化；貼圖縮小、轉 WebP；網格用 meshopt 壓縮。
// 用法（tools/assets 底下）：node build-castle.mjs <v002 資料夾> <兵營資料夾>
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { dedup, meshopt, prune, simplifyPrimitive, textureCompress, weld } from '@gltf-transform/functions'
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer'
import sharp from 'sharp'
import { copyFileSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const [, , castleDir, barracksDir] = process.argv
if (!castleDir || !barracksDir) throw new Error('用法：node build-castle.mjs <v002 資料夾> <兵營資料夾>')
const OUT = fileURLToPath(new URL('../../public/models/mistveil-castle-v002/', import.meta.url))
mkdirSync(OUT, { recursive: true })

await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready])
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.decoder': MeshoptDecoder,
  'meshopt.encoder': MeshoptEncoder,
})

/** 材質名稱 → 保留比例；null = 整個拿掉 */
const RULES = [
  [/^Forest fronds/, null],
  // 塔樓（Material_0.002，八座）
  [/^Material_0\.002$/, 0.25, 0.01],
  // 主堡、城門
  [/^Material_0(\.001)?$/, 0.55, 0.005],
  [/surface/, 0.4, 0.01],
  [/^castle_r2_(paving|stone2)$/, 0.5, 0.004],
]

const doc = await io.read(join(castleDir, 'castle-environment.glb'))
const root = doc.getRoot()
const tris = () =>
  root
    .listMeshes()
    .flatMap((m) => m.listPrimitives())
    .reduce((n, p) => n + (p.getIndices() ?? p.getAttribute('POSITION')).getCount() / 3, 0)
console.log('原始三角形', tris())

/**
 * 松林：把針葉依 3 m 的格子分組，找出每棵樹的位置、底部高度與樹高（樹梢是周圍最高的那一格），
 * 存成 src/data/castleForest.json，遊戲裡照原本的分布擺上簡單的重複樹。
 */
function forestFromFronds() {
  const CELL = 3
  const cells = new Map()
  const v = [0, 0, 0]
  for (const mesh of root.listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      if (!/^Forest fronds/.test(prim.getMaterial()?.getName() ?? '')) continue
      const pos = prim.getAttribute('POSITION')
      for (let i = 0; i < pos.getCount(); i++) {
        pos.getElement(i, v)
        const k = Math.floor(v[0] / CELL) + ',' + Math.floor(v[2] / CELL)
        let c = cells.get(k)
        if (!c) cells.set(k, (c = { lo: 1e9, hi: -1e9, x: 0, z: 0 }))
        c.lo = Math.min(c.lo, v[1])
        if (v[1] > c.hi) Object.assign(c, { hi: v[1], x: v[0], z: v[2] })
      }
    }
  }
  const trees = []
  for (const [k, c] of cells) {
    const [cx, cz] = k.split(',').map(Number)
    let lo = c.lo
    let peak = true
    for (let dx = -1; dx <= 1; dx++)
      for (let dz = -1; dz <= 1; dz++) {
        const n = cells.get(cx + dx + ',' + (cz + dz))
        if (!n || n === c) continue
        if (n.hi > c.hi) peak = false
        if (Math.hypot(n.x - c.x, n.z - c.z) < 4) lo = Math.min(lo, n.lo)
      }
    const h = c.hi - lo
    if (peak && h > 4 && h < 22) trees.push([+c.x.toFixed(1), +lo.toFixed(1), +c.z.toFixed(1), +h.toFixed(1)])
  }
  return trees
}
const trees = forestFromFronds()
writeFileSync(fileURLToPath(new URL('../../src/data/castleForest.json', import.meta.url)), JSON.stringify(trees))
console.log('松樹', trees.length, '棵，樹高', Math.min(...trees.map((t) => t[3])), '~', Math.max(...trees.map((t) => t[3])))

for (const mesh of root.listMeshes()) {
  for (const prim of mesh.listPrimitives()) {
    const name = prim.getMaterial()?.getName() ?? ''
    const rule = RULES.find(([re]) => re.test(name))
    if (rule && rule[1] === null) {
      mesh.removePrimitive(prim)
      prim.dispose()
    }
  }
  if (!mesh.listPrimitives().length) {
    for (const n of root.listNodes()) if (n.getMesh() === mesh) n.dispose()
    mesh.dispose()
  }
}
console.log('拿掉松林後', tris())

/**
 * 城牆是 5,688 塊各自獨立的倒角磚（每塊 44 個三角形），一般的簡化動不了。
 * 每塊換成外框相同的方塊，不做底面（10 個三角形）；貼圖座標依公尺平鋪，頂點顏色取整塊的平均。
 */
function bricksToBoxes(prim) {
  const pos = prim.getAttribute('POSITION')
  const col = prim.getAttribute('COLOR_0')
  const idx = prim.getIndices()
  const key = new Map()
  const parent = []
  const id = new Int32Array(pos.getCount())
  const v = [0, 0, 0]
  for (let i = 0; i < id.length; i++) {
    const k = pos.getElement(i, v).map((x) => x.toFixed(4)).join()
    if (!key.has(k)) {
      key.set(k, parent.length)
      parent.push(parent.length)
    }
    id[i] = key.get(k)
  }
  const find = (a) => {
    while (parent[a] !== a) a = parent[a] = parent[parent[a]]
    return a
  }
  for (let i = 0; i < idx.getCount(); i += 3) {
    const a = find(id[idx.getScalar(i)])
    for (const k of [1, 2]) parent[find(id[idx.getScalar(i + k)])] = a
  }
  const bricks = new Map()
  const c = [0, 0, 0, 1]
  for (let i = 0; i < id.length; i++) {
    const r = find(id[i])
    let b = bricks.get(r)
    if (!b) bricks.set(r, (b = { min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9], col: [0, 0, 0], n: 0 }))
    pos.getElement(i, v)
    for (let a = 0; a < 3; a++) {
      b.min[a] = Math.min(b.min[a], v[a])
      b.max[a] = Math.max(b.max[a], v[a])
    }
    if (col) col.getElement(i, c)
    for (let a = 0; a < 3; a++) b.col[a] += c[a]
    b.n++
  }
  const P = []
  const N = []
  const T = []
  const C = []
  const I = []
  // 每一面：法線軸、方向、平面上的兩個軸（u, v）
  const faces = [
    [0, 1, 2, 1],
    [0, -1, 2, 1],
    [2, 1, 0, 1],
    [2, -1, 0, 1],
    [1, 1, 0, 2],
  ]
  for (const b of bricks.values()) {
    const rgb = b.col.map((x) => x / b.n)
    for (const [axis, dir, ua, va] of faces) {
      const at = P.length / 3
      const corners = [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ]
      for (const [cu, cv] of corners) {
        const p = [0, 0, 0]
        p[axis] = dir > 0 ? b.max[axis] : b.min[axis]
        p[ua] = cu ? b.max[ua] : b.min[ua]
        p[va] = cv ? b.max[va] : b.min[va]
        P.push(...p)
        const n = [0, 0, 0]
        n[axis] = dir
        N.push(...n)
        T.push(p[ua] * 0.5, p[va] * 0.5)
        C.push(...rgb, 1)
      }
      // 三角形的正面要朝外：用兩邊的外積檢查方向
      const e1 = [0, 1, 2].map((k) => P[(at + 1) * 3 + k] - P[at * 3 + k])
      const e2 = [0, 1, 2].map((k) => P[(at + 2) * 3 + k] - P[at * 3 + k])
      const cross = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]]
      if (cross[axis] * dir > 0) I.push(at, at + 1, at + 2, at, at + 2, at + 3)
      else I.push(at, at + 2, at + 1, at, at + 3, at + 2)
    }
  }
  const buf = root.listBuffers()[0]
  const acc = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buf)
  for (const sem of prim.listSemantics()) prim.setAttribute(sem, null)
  prim
    .setAttribute('POSITION', acc('VEC3', new Float32Array(P)))
    .setAttribute('NORMAL', acc('VEC3', new Float32Array(N)))
    .setAttribute('TEXCOORD_0', acc('VEC2', new Float32Array(T)))
    .setIndices(acc('SCALAR', new Uint32Array(I)))
  if (col) prim.setAttribute('COLOR_0', acc('VEC4', new Float32Array(C)))
  // 貼圖改成平鋪
  prim.getMaterial().getBaseColorTextureInfo()?.setWrapS(10497).setWrapT(10497)
  return bricks.size
}
for (const mesh of root.listMeshes()) {
  for (const prim of mesh.listPrimitives()) {
    const name = prim.getMaterial()?.getName() ?? ''
    if (/^coursed_wall_/.test(name)) console.log(`  ${name}: ${bricksToBoxes(prim)} 塊磚換成方塊`)
  }
}

await doc.transform(weld())
for (const mesh of root.listMeshes()) {
  for (const prim of mesh.listPrimitives()) {
    const name = prim.getMaterial()?.getName() ?? ''
    const rule = RULES.find(([re]) => re.test(name))
    if (!rule) continue
    const before = prim.getIndices().getCount() / 3
    simplifyPrimitive(prim, { simplifier: MeshoptSimplifier, ratio: rule[1], error: rule[2], lockBorder: false })
    console.log(`  ${name}: ${before} -> ${prim.getIndices().getCount() / 3}`)
  }
}
await doc.transform(
  prune(),
  dedup(),
  textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [1024, 1024], quality: 80 }),
  meshopt({ encoder: MeshoptEncoder, level: 'high' }),
)
const out = join(OUT, 'castle-environment.web.glb')
await io.write(out, doc)
console.log('完成：三角形', tris(), '網格', root.listMeshes().length, '貼圖', root.listTextures().length, (statSync(out).size / 1e6).toFixed(2), 'MB')

// 兵營與帶威嚇動作的蜥蜴兵：交付包裡已經是壓縮好的網頁版，直接複製
for (const name of ['monster-barracks', 'M03-with-threaten']) {
  copyFileSync(join(barracksDir, 'runtime', `${name}.web.glb`), join(OUT, `${name}.web.glb`))
}
