import * as THREE from 'three'
import { useEffect } from 'react'
import { useThree } from '@react-three/fiber'
import { inOverworld } from '../world/maps'
import { isPriming, streamStats } from '../world/stream'

const prepared = new WeakSet<THREE.WebGLRenderer>()

// 玻璃第一次入鏡時 Three 會額外繪製線性色彩的背景，再畫瓶身的背面與正面。
// 每個已用過的著色器挑一個代表，另補尚未入鏡的藥水、木箱和村內路燈。
function collect(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, bottle: THREE.Object3D) {
  const programs = new Map<unknown, THREE.Mesh>()
  const village = new Map<boolean, THREE.Mesh>()
  const glass: THREE.Mesh[] = []
  // 三瓶共用同一組著色器，只處理其中一瓶與木箱。
  bottle.traverse(o => {
    if (!(o instanceof THREE.Mesh) || Array.isArray(o.material)) return
    if (o.material.transmission > 0) glass.push(o)
    else if (!o.material.transparent) programs.set(o.material, o)
  })
  if (!glass.length || glass.every(o => gl.properties.has(o.material))) return []
  const crate = bottle.parent?.children.find(o => o instanceof THREE.Mesh && o.material.isMeshToonMaterial)
  if (crate instanceof THREE.Mesh) programs.set(crate.material, crate)
  scene.traverseVisible(o => {
    if (!(o instanceof THREE.Mesh) || !o.layers.test(camera.layers) || Array.isArray(o.material)) return
    const m = o.material
    if (m.transparent || m.isShaderMaterial || m.transmission > 0) return
    // 首次回村才看得到的木頭和石材也會出現在玻璃後方。共用材質可能尚未繪製過。
    if (m instanceof THREE.MeshLambertMaterial && !m.vertexColors && !m.map &&
        m.side === THREE.FrontSide && !(o instanceof THREE.InstancedMesh) && !village.has(m.flatShading)) {
      village.set(m.flatShading, o)
    }
    if (!gl.properties.has(m)) return
    // currentProgram 僅用來去重；若 Three 改變內部欄位，略過未識別的背景材質。
    const { currentProgram } = gl.properties.get(m) as { currentProgram?: unknown }
    if (currentProgram && !programs.has(currentProgram)) programs.set(currentProgram, o)
  })
  const background = [...programs.values()]
  // 高成本的實體材質優先，避免工作量大時武器排在上限之外。
  const physical = background.filter(o => o.material instanceof THREE.MeshPhysicalMaterial)
  return [...new Set([...glass, ...physical, ...village.values(), ...background])].slice(0, 32)
}

function compileMesh(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, mesh: THREE.Mesh, target: THREE.WebGLRenderTarget) {
  let root: THREE.Object3D = mesh
  while (root.parent) root = root.parent
  const m = mesh.material
  if (root !== scene || Array.isArray(m) || m.transparent) return
  const side = m.side
  try {
    if (m instanceof THREE.MeshPhysicalMaterial && m.transmission > 0) {
      gl.compile(mesh, camera, scene)
      // 與 Three 的透射繪製流程一致，部分裝置不需要獨立的背面。
      if (side !== THREE.DoubleSide || gl.extensions.has('WEBGL_multisampled_render_to_texture')) return
      m.side = THREE.BackSide
    }
    gl.setRenderTarget(target)
    gl.compile(mesh, camera, scene)
  } finally {
    m.side = side
    gl.setRenderTarget(null)
  }
}

export function usePotionShaders(bottle: THREE.Object3D) {
  const gl = useThree(s => s.gl)
  const camera = useThree(s => s.camera)
  const scene = useThree(s => s.scene)
  useEffect(() => {
    if (!inOverworld() || prepared.has(gl)) return
    let frame = 0
    let readyAt = 0
    let queue: THREE.Mesh[] | undefined
    let target: THREE.WebGLRenderTarget | undefined
    function stop() {
      cancelAnimationFrame(frame)
      target?.dispose()
      target = undefined
      queue = undefined
    }
    function step() {
      if (!inOverworld() || prepared.has(gl) || gl.getContext().isContextLost()) return stop()
      if (isPriming() || streamStats().pending || gl.getRenderTarget()) {
        readyAt = 0
        frame = requestAnimationFrame(step)
        return
      }
      // 等首批裝備結束暫用外觀（最長 450 ms），才能收集武器的離屏材質。
      if (!readyAt) readyAt = performance.now() + 550
      if (performance.now() < readyAt) {
        frame = requestAnimationFrame(step)
        return
      }
      queue ??= collect(gl, scene, camera, bottle)
      const mesh = queue.shift()
      if (!mesh) {
        prepared.add(gl)
        return stop()
      }
      // 每幀只處理一個物件。即使沒有 KHR 也能提前提交，不在這裡查詢編譯結果。
      target ??= new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false })
      compileMesh(gl, scene, camera, mesh, target)
      frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return stop
  }, [gl, camera, scene, bottle])
}
