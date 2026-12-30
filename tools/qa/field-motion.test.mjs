import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Bone, Group, Matrix4, PerspectiveCamera, Vector3 } from 'three'
import { ActorGroup, NpcGroup, activeActorHit } from '../../src/scene/actorTransforms.ts'
import { FieldView } from '../../src/scene/fieldShadows.ts'

test('隱藏時略過世界矩陣與點擊，轉回的第一幀套用最新姿勢',()=>{
  const slot=new ActorGroup(), root=new Group(), bone=new Bone()
  slot.add(root)
  root.add(bone)
  slot.position.x=1
  root.position.y=2
  slot.updateMatrixWorld()
  const before=bone.matrixWorld.clone()
  slot.visible=false
  for(let i=1;i<=90;i++){
    bone.position.z=i
    slot.updateMatrixWorld(true)
    assert.ok(bone.matrixWorld.equals(before))
    assert.equal(activeActorHit({object:bone}),false)
  }
  slot.visible=true
  slot.updateMatrixWorld()
  assert.deepEqual(new Vector3().setFromMatrixPosition(bone.matrixWorld).toArray(),[1,2,90])
  assert.ok(activeActorHit({object:bone}))
  root.visible=false
  bone.position.z=0
  slot.updateMatrixWorld(true)
  assert.equal(bone.matrixWorld.elements[14],90)
  assert.equal(activeActorHit({object:bone}),false)
  const replacement=new Group()
  slot.add(replacement)
  slot.updateMatrixWorld()
  assert.equal(replacement.matrixWorld.elements[12],1)
  assert.ok(activeActorHit({object:replacement}))
  assert.ok(activeActorHit({object:new Group()}))
})

test('野外 NPC 隨本幀鏡頭恢復，切換地圖後不裁剪',()=>{
  const view=new FieldView(), camera=new PerspectiveCamera(40,1.6,.1,200)
  const npc=new NpcGroup(view,0,35), root=new Group()
  npc.add(root)
  function turn(angle){
    camera.rotation.y=angle
    camera.updateMatrixWorld()
    view.setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse))
    view.updateSun(true)
    npc.updateMatrixWorld(true)
  }
  turn(0)
  assert.equal(npc.visible,false)
  root.position.x=3
  turn(Math.PI)
  assert.equal(npc.visible,true)
  assert.equal(root.matrixWorld.elements[12],3)
  turn(0)
  view.updateSun(false)
  npc.updateMatrixWorld(true)
  assert.equal(npc.visible,true)
})
