import type { RootState } from '@react-three/fiber'
import type { Object3D } from 'three'
import { inOverworld } from '../world/maps'

// 無法查詢編譯進度時，每幀至多送出一組模型，讓裝備和城鎮遠景錯開。
// 兩個畫面間隔只是給驅動程式的準備時間，無法保證它已經完成。
const pending = new WeakMap<RootState['gl'], Array<() => void>>()

function prepareInFrames({ gl, scene, camera }: Pick<RootState, 'gl' | 'scene' | 'camera'>, root: Object3D) {
  return new Promise<void>((resolve, reject) => {
    let queue = pending.get(gl)
    if (!queue) {
      queue = []
      pending.set(gl, queue)
      const step = () => {
        const jobs = pending.get(gl)!
        jobs.shift()?.()
        if (jobs.length) requestAnimationFrame(step)
        else pending.delete(gl)
      }
      requestAnimationFrame(step)
    }
    queue.push(() => {
      try {
        let parent = root
        while (parent.parent) parent = parent.parent
        if (parent !== scene || !inOverworld() || gl.getRenderTarget() || gl.getContext().isContextLost()) return resolve()
        gl.compile(root, camera, scene)
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      } catch (error) {
        reject(error)
      }
    })
  })
}

/** 先送出野外模型的著色器。 */
export function prepareFieldShaders({ gl, scene, camera }: RootState, roots: Object3D[]) {
  if (!inOverworld() || !roots.length || gl.getRenderTarget()) return
  if (!gl.extensions.has('KHR_parallel_shader_compile')) {
    return Promise.all(roots.map(root => prepareInFrames({ gl, scene, camera }, root)))
  }
  // 開發時 StrictMode 會先清掉第一輪的城牆與裝備材質。等重新掛載後才送出。
  if (import.meta.env.DEV && !import.meta.env.SSR) {
    return Promise.resolve().then(() => Promise.all(roots.map(async root => gl.compileAsync(root, camera, scene))))
  }
  // Three 在建立 Promise 前就會同步呼叫 compile，也可能直接拋出錯誤。
  return Promise.all(roots.map(async root => gl.compileAsync(root, camera, scene)))
}

/** 僅用於遠景和有替代外觀的裝備。驅動程式延遲或編譯失敗都不能讓物件一直消失。 */
export function revealWhenReady(state: RootState, roots: Object3D[], placeholder?: () => () => void) {
  const visible = roots.filter(o => o.visible)
  const ready = prepareFieldShaders(state, visible)
  if (!ready) return
  for (const root of visible) root.visible = false
  const removePlaceholder = placeholder?.()
  let waiting = true
  const finish = () => {
    if (!waiting) return
    waiting = false
    clearTimeout(timer)
    removePlaceholder?.()
    for (const root of visible) root.visible = true
  }
  const timer = setTimeout(finish, 450)
  ready.then(finish, finish)
  return finish
}
