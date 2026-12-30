import { useEffect, useLayoutEffect, useRef } from 'react'
import { useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { SHARED_RESOURCES } from './Chunks'
import { prepareFieldShaders } from './fieldShaders'
import { isPriming } from '../world/stream'

const { GEO, MAT } = SHARED_RESOURCES
// 使用世界座標的靜態實例。透明水面與點擊判斷仍由區塊管理。
const kinds = new Set<THREE.BufferGeometry>([
  GEO.grass, GEO.flower, GEO.fern, GEO.pine, GEO.rock, GEO.forest, GEO.meadow, GEO.boulder,
])

function upload(attr: THREE.BufferAttribute, count: number) {
  attr.clearUpdateRanges()
  attr.addUpdateRange(0, count * attr.itemSize)
  attr.needsUpdate = true
}

// 各地面共用相同的網格拓撲，擴容時一次寫好索引。只在可見清單改變時複製頂點。
function groundMesh(template: THREE.BufferGeometry, capacity: number) {
  const geo = new THREE.BufferGeometry()
  const n = template.attributes.position.count
  const src = template.index!
  const indices = n * capacity > 65535 ? new Uint32Array(src.count * capacity) : new Uint16Array(src.count * capacity)
  for (let i = 0; i < capacity; i++) {
    for (let j = 0; j < src.count; j++) indices[i * src.count + j] = i * n + src.getX(j)
  }
  geo.setIndex(new THREE.BufferAttribute(indices, 1))
  for (const name of ['position', 'normal', 'color']) {
    const attr = new THREE.BufferAttribute(new Float32Array(n * 3 * capacity), 3)
    geo.setAttribute(name, attr.setUsage(THREE.DynamicDrawUsage))
  }
  return new THREE.Mesh(geo, MAT.vcol)
}

// 原始單棵樹在 CPU 先合成鏡頭與模型矩陣。沿用相同順序，避免遠處枝葉邊緣因
// GPU 分兩次做單精度變換而移動。保留 instanceMatrix 的世界座標供光源使用。
class TreeInstances extends THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshLambertMaterial> {
  private readonly lastView = new THREE.Matrix4()
  private readonly mv = new THREE.Matrix4()
  private readonly normal = new THREE.Matrix3()
  private readonly transforms: THREE.InstancedBufferAttribute
  private readonly normals: THREE.InstancedBufferAttribute

  constructor(tree: THREE.Mesh, capacity: number) {
    super(tree.geometry.clone(), (tree.material as THREE.MeshLambertMaterial).clone(), capacity)
    this.name = 'field-tree-batch'
    this.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.transforms = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 16), 16)
    this.normals = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 9), 9)
    this.geometry.setAttribute('treeView', this.transforms.setUsage(THREE.DynamicDrawUsage))
    this.geometry.setAttribute('treeNormal', this.normals.setUsage(THREE.DynamicDrawUsage))
    this.material.onBeforeCompile = shader => {
      shader.vertexShader = 'attribute mat4 treeView;\nattribute mat3 treeNormal;\n' + shader.vertexShader
        .replace('#include <defaultnormal_vertex>', 'vec3 transformedNormal = treeNormal * objectNormal;')
        .replace('#include <project_vertex>', 'vec4 mvPosition = treeView * vec4(transformed, 1.0); gl_Position = projectionMatrix * mvPosition;')
    }
  }

  updateView(list: THREE.Mesh[], inverse: THREE.Matrix4, changed: boolean) {
    if (!changed && this.lastView.equals(inverse)) return
    this.lastView.copy(inverse)
    for (let i = 0; i < list.length; i++) {
      const world = list[i].matrixWorld
      if (changed) this.setMatrixAt(i, world)
      this.mv.multiplyMatrices(inverse, world).toArray(this.transforms.array, i * 16)
      this.normal.getNormalMatrix(this.mv).toArray(this.normals.array, i * 9)
    }
    this.count = list.length
    if (changed) upload(this.instanceMatrix, this.count)
    upload(this.transforms, this.count)
    upload(this.normals, this.count)
  }

  override dispose() {
    this.geometry.dispose()
    this.material.dispose()
    return super.dispose()
  }
}

class Batch {
  sources: THREE.Mesh[] = []
  private last: THREE.Mesh[] = []
  private mesh?: THREE.Mesh
  private capacity = 0

  dispose() {
    if (!this.mesh) return
    this.mesh.removeFromParent()
    if (this.mesh instanceof THREE.InstancedMesh) this.mesh.dispose()
    else this.mesh.geometry.dispose()
    this.mesh = undefined
  }

  draw(root: THREE.Group, inverse: THREE.Matrix4) {
    const list = this.sources
    if (list.length === this.last.length && list.every((o, i) => o === this.last[i])) {
      if (list.length && this.mesh instanceof TreeInstances) this.mesh.updateView(list, inverse, false)
      return
    }
    this.sources = this.last
    this.last = list
    this.sources.length = 0
    if (!list.length) {
      if (this.mesh) this.mesh.visible = false
      return
    }
    const first = list[0]
    const size = first instanceof THREE.InstancedMesh
      ? list.reduce((n, o) => n + (o as THREE.InstancedMesh).count, 0) : list.length
    if (!this.mesh || size > this.capacity) {
      this.dispose()
      this.capacity = THREE.MathUtils.ceilPowerOfTwo(size)
      if (first instanceof THREE.InstancedMesh) {
        const m = new THREE.InstancedMesh(first.geometry, first.material, this.capacity)
        m.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
        m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.capacity * 3), 3)
        m.instanceColor.setUsage(THREE.DynamicDrawUsage)
        this.mesh = m
      } else if (first.geometry.name.startsWith('field-tree-')) {
        this.mesh = new TreeInstances(first, this.capacity)
      } else this.mesh = groundMesh(first.geometry, this.capacity)
      this.mesh.frustumCulled = false // 已逐區塊測試，合併後不再多算一次包圍球
      this.mesh.receiveShadow = first.receiveShadow
      this.mesh.raycast = () => {}
      root.add(this.mesh)
    }
    const mesh = this.mesh
    mesh.visible = true
    if (mesh instanceof TreeInstances) {
      mesh.updateView(list, inverse, true)
    } else if (mesh instanceof THREE.InstancedMesh) {
      let start = 0
      for (const part of list as THREE.InstancedMesh[]) {
        mesh.instanceMatrix.array.set(part.instanceMatrix.array, start * 16)
        mesh.instanceColor!.array.set(part.instanceColor!.array, start * 3)
        start += part.count
      }
      mesh.count = start
      upload(mesh.instanceMatrix, start)
      upload(mesh.instanceColor!, start)
    } else {
      const geo = mesh.geometry
      const n = first.geometry.attributes.position.count
      for (const name of ['position', 'normal', 'color']) {
        const attr = geo.attributes[name] as THREE.BufferAttribute
        for (let i = 0; i < list.length; i++) attr.array.set(list[i].geometry.attributes[name].array, i * n * 3)
        upload(attr, n * list.length)
      }
      geo.setDrawRange(0, list.length * first.geometry.index!.count)
    }
  }
}

/** 只合併主畫面，陰影仍用每區塊的代理網格。 */
export function FieldBatches({ view }: { view: THREE.Frustum }) {
  const root = useRef<THREE.Group>(null!)
  const get = useThree(s => s.get)
  useEffect(() => {
    if (!get().gl.extensions.has('KHR_parallel_shader_compile')) return
    // 遮住主角的樹要退出實例批次，改用可淡出的單棵材質。圓樹和針葉樹
    // 分別代表平滑和稜面兩種法線。只借用幾何，不改動實際樹木的透明度。
    const samples = new Map<boolean, THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>>()
    function prepare() {
      if (isPriming()) {
        frame = requestAnimationFrame(prepare)
        return
      }
      const state = get()
      for (const chunk of state.scene.children) {
        if (samples.size === 2) break
        if (!chunk.name.startsWith('chunk ')) continue
        for (const part of chunk.children) {
          if (!(part instanceof THREE.Mesh) || !part.geometry.name.startsWith('field-tree-') ||
              !(part.material instanceof THREE.MeshLambertMaterial) || samples.has(part.material.flatShading)) continue
          const material = part.material.clone()
          material.transparent = true
          material.depthWrite = false
          samples.set(material.flatShading, new THREE.Mesh(part.geometry, material))
        }
      }
      prepareFieldShaders(state, [...samples.values()])?.catch(() => { /* 透明樹仍可在首次繪製時編譯 */ })
    }
    let frame = requestAnimationFrame(prepare)
    return () => {
      cancelAnimationFrame(frame)
      for (const sample of samples.values()) sample.material.dispose()
    }
  }, [get])
  const scene = useThree(s => s.scene)
  const camera = useThree(s => s.camera)
  useLayoutEffect(() => {
    const pool = new Map<THREE.BufferGeometry | 'ground', Batch>()
    const group = root.current
    const previous = scene.onBeforeRender
    // 串流進來的樹會在不同時間註冊 useFrame。等全部淡出與世界矩陣更新後再決定這一幀的分組。
    scene.onBeforeRender = function (...args) {
      previous.apply(this, args)
      if (args[2] === camera && group.visible) collect()
    }
    function collect() {
      for (const b of pool.values()) b.sources.length = 0
      for (const chunk of scene.children) {
        if (!chunk.visible || !chunk.name.startsWith('chunk ')) continue
        for (const part of chunk.children) {
          if (!(part instanceof THREE.Mesh)) continue
          const tree = part.geometry.name.startsWith('field-tree-')
          if (tree && (part.material.transparent || part.material.opacity < 1)) {
            part.visible = true
            continue
          }
          const key = tree || (part instanceof THREE.InstancedMesh && part.instanceColor && kinds.has(part.geometry))
            ? part.geometry : part.material === MAT.vcol && !part.geometry.attributes.uv ? 'ground' : null
          if (!key) continue
          // 原地面仍由 R3F 射線拾取，visible 只影響繪製。
          part.visible = false
          if (!view.intersectsObject(part)) continue
          let b = pool.get(key)
          if (!b) pool.set(key, b = new Batch())
          b.sources.push(part)
        }
      }
      for (const b of pool.values()) b.draw(group, camera.matrixWorldInverse)
    }
    return () => {
      scene.onBeforeRender = previous
      for (const b of pool.values()) b.dispose()
      pool.clear()
    }
  }, [camera, scene, view])
  return <group ref={root} name="field-batches" />
}
