// node --test tools/qa/field-shadow.test.mjs (Node 24)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Matrix4, PerspectiveCamera, Sphere, Vector3 } from 'three'
import { FieldView, SUN_OFFSET } from '../../src/scene/fieldShadows.ts'

test('螢幕四角和邊緣的接影點，向太陽追溯到鏡頭外仍保留投影', () => {
  const view = new FieldView()
  const sun = SUN_OFFSET.clone().normalize()
  let outside = 0
  for (const aspect of [0.6, 16/9, 874/360]) {
    const camera = new PerspectiveCamera(40, aspect, 0.1, 900)
    for (const y of [1, 5, 14]) for (let i=0; i<16; i++) {
      camera.position.set(37+8*Math.sin(i*Math.PI/8), y, -18+8*Math.cos(i*Math.PI/8))
      camera.lookAt(37, 0.8, -18)
      camera.updateMatrixWorld()
      view.setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
      view.updateSun(true)
      for (const u of [-1,0,1]) for (const v of [-1,0,1]) for (const z of [0,0.97,0.994]) {
        const receiver = new Vector3(u,v,z).unproject(camera)
        for (const distance of [0, 1, 8, 45]) {
          const center = receiver.clone().addScaledVector(sun, distance)
          const caster = new Sphere(center, 0.25)
          if (!view.intersectsSphere(caster)) outside++
          assert.ok(view.canCast(caster))
        }
      }
    }
  }
  assert.ok(outside>1000)
})

test('只在野外剔除影子遠離可見區的物件，回城後恢復', () => {
  const camera = new PerspectiveCamera(40, 1, 0.1, 900)
  const view = new FieldView().setFromProjectionMatrix(camera.projectionMatrix)
  const caster = new Sphere(new Vector3(-20,-20,-5),1)
  view.updateSun(true)
  assert.equal(view.canCast(caster),false)
  view.updateSun(false)
  assert.equal(view.canCast(caster),true)
})
