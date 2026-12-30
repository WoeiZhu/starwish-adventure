import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const vite = await createServer({
  configFile: false, server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true }, appType: 'custom',
})
after(() => vite.close())
const { prepareFieldShaders, revealWhenReady } = await vite.ssrLoadModule('/src/scene/fieldShaders.ts')
const { mapState } = await vite.ssrLoadModule('/src/world/maps.ts')
const nextTurn = () => new Promise(resolve => setImmediate(resolve))

function fixture() {
  const pending = Promise.withResolvers()
  const roots = [{visible:true}, {visible:false}]
  const events = []
  const state = {
    camera: {}, scene: {},
    gl: {
      extensions: { has: name => name === 'KHR_parallel_shader_compile' },
      getRenderTarget: () => null,
      compileAsync(root, camera, scene) {
        assert.equal(root, roots[0])
        assert.equal(camera, state.camera)
        assert.equal(scene, state.scene)
        events.push('compile')
        return pending.promise
      },
    },
  }
  const start = () => revealWhenReady(state, roots, () => {
    events.push('equip')
    return () => events.push('remove')
  })
  return {state, roots, events, pending, start}
}

test('離屏繪製、城內都直接顯示原模型', () => {
  const {state, roots, events, start} = fixture()
  const id = mapState.id
  try {
    mapState.id = 'town'
    assert.equal(start(), undefined)
  } finally { mapState.id = id }
  state.gl.getRenderTarget = () => ({})
  assert.equal(start(), undefined)
  assert.deepEqual(events, [])
  assert.deepEqual(roots.map(o => o.visible), [true,false])
})

test('沒有 KHR 時每幀只提交一組，跳過卸載、離開野外和失去上下文的工作', async t => {
  const frames=[]
  const original=globalThis.requestAnimationFrame
  const id=mapState.id
  t.after(()=>{
    mapState.id=id
    if(original)globalThis.requestAnimationFrame=original
    else delete globalThis.requestAnimationFrame
  })
  globalThis.requestAnimationFrame=fn=>frames.push(fn)
  const tick=()=>frames.splice(0).forEach(fn=>fn())
  const {state,roots,events,start}=fixture()
  const calls=[]
  let lost=false
  state.gl.extensions.has=()=>false
  state.gl.getContext=()=>({isContextLost:()=>lost})
  state.gl.compile=(root,camera,scene)=>{
    assert.equal(scene,state.scene)
    assert.equal(camera,state.camera)
    calls.push(root)
  }
  roots[0].parent=state.scene
  const cleanup=start()
  const more=Array.from({length:4},()=>({parent:state.scene}))
  const done=prepareFieldShaders(state,more)
  assert.equal(roots[0].visible,false)
  assert.equal(calls.length,0)
  tick()
  assert.deepEqual(calls,[roots[0]])
  tick()
  assert.deepEqual(calls,[roots[0],more[0]])
  more[1].parent=null
  tick()
  await nextTurn()
  assert.equal(roots[0].visible,true)
  mapState.id='town'
  tick()
  mapState.id=id
  lost=true
  tick()
  await done
  cleanup()
  assert.deepEqual(calls,[roots[0],more[0]])
  assert.deepEqual(events,['equip','remove'])
  assert.equal(frames.length,0)
})

for (const mode of ['ready','reject','throw','timeout','unmount']) {
  test('模型恢復且只移除一次暫用裝備 ' + mode, async () => {
    const {state, roots, events, pending, start} = fixture()
    if (mode === 'throw') state.gl.compileAsync = () => { throw Error('driver') }
    const cleanup = start()
    assert.deepEqual(roots.map(o => o.visible), [false,false])
    if (mode === 'unmount') cleanup()
    if (mode === 'timeout') await new Promise(resolve => setTimeout(resolve, 480))
    if (mode === 'ready') pending.resolve()
    if (mode === 'reject') pending.reject(Error('driver'))
    await nextTurn()
    assert.deepEqual(roots.map(o => o.visible), [true,false])
    roots[0].visible = false
    pending.resolve()
    await nextTurn()
    cleanup()
    assert.equal(roots[0].visible, false)
    assert.deepEqual(events, mode === 'throw' ? ['equip','remove'] : ['compile','equip','remove'])
  })
}
