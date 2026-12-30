import { Group, Sphere, Vector3, type Object3D } from 'three'
import type { FieldView } from './fieldShadows'

// Three 會走訪不可見物件的整棵骨架。只略過世界矩陣，動畫仍照原速寫入局部姿勢。
export class ActorGroup extends Group {
  override updateMatrixWorld(force?: boolean) {
    if (!this.visible || !this.children.some(isVisible)) return
    super.updateMatrixWorld(force)
  }
}

function isVisible(object: Object3D) {
  return object.visible
}

// NPC 的座標固定在地圖上。等 CameraRig 與 FieldView 完成本幀更新，再判斷本體和投影。
export class NpcGroup extends ActorGroup {
  private readonly bounds: Sphere
  private readonly view: FieldView

  constructor(view: FieldView, x: number, z: number) {
    super()
    this.view = view
    this.bounds = new Sphere(new Vector3(x, 1.5, z), 6)
  }

  override updateMatrixWorld(force?: boolean) {
    this.visible = this.view.canCast(this.bounds)
    super.updateMatrixWorld(force)
  }
}

// R3F 會從有事件的子物件開始射線檢查，即使外層隱藏。排除仍停在舊座標的命中。
export function activeActorHit({ object }: { object: Object3D }) {
  for (let node = object; node.parent; node = node.parent) {
    if (node.parent instanceof ActorGroup) return node.visible && node.parent.visible
  }
  return true
}
