import { Frustum, Sphere, Vector3 } from 'three'

// 同一個方向用於擺放太陽、計算影子延伸方向。陰影貼圖最小 1024，寬 68 公尺。
export const SUN_OFFSET = new Vector3(14, 30, 10)
const ray = SUN_OFFSET.clone().normalize().negate()
const padding = 1 // 留給陰影柔邊、深度偏移與視野邊界

/** 用主相機的六個平面裁剪沿光線延伸的投影範圍。 */
export class FieldView extends Frustum {
  private readonly slopes = new Float64Array(6)
  private active = false

  updateSun(field: boolean) {
    this.active = field
    if (!field) return
    for (let i = 0; i < 6; i++) this.slopes[i] = this.planes[i].normal.dot(ray)
  }

  canCast(sphere: Sphere) {
    if (!this.active) return true
    // 將每個平面向外推一個半徑，找出球心沿光線前進後仍能碰到視野的距離區間。
    // 只有區間為空才排除，鏡頭外但影子落在畫面內的物件仍會投影。
    let enter = 0, exit = Infinity
    for (let i = 0; i < 6; i++) {
      const d = this.planes[i].distanceToPoint(sphere.center) + sphere.radius + padding
      const slope = this.slopes[i]
      if (slope > 0) enter = Math.max(enter, -d / slope)
      else if (slope < 0) exit = Math.min(exit, -d / slope)
      else if (d < 0) return false
      if (enter > exit) return false
    }
    return true
  }
}
