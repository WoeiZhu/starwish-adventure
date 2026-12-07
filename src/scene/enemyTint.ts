// 怪物換色：讓同一個物種在不同區域看起來不一樣。
// 模型的材質大多是白色底色加貼圖，白色沒有色相可轉，所以要用「乘色」：
//   1. 目標色先拉到最亮（最大的色版 = 1），只留色相與彩度，再依階級往白色混（精英、Boss 染得比較深）
//   2. 材質顏色 × 這個色調
// 材質本身有顏色（例如發光的孢子、水晶）時，乘色轉不過去（藍 × 橘 = 暗灰），所以底色越有彩度，
// 越改成在 HSL 裡把色相與彩度往目標轉；底色是白色或灰色時完全用乘色。
// 最後依原本的亮度補回來；補到的上限是原本最大色版的 HEADROOM 倍，避免過曝。
// 目標色是 '#ffffff' 時直接回傳原色，所以沒設定顏色的怪物外觀完全不變。史萊姆和城堡 Boss 另有規則，不經過這裡。
import * as THREE from 'three'
import type { EnemyTier } from '../game/combat/types'

/** 染色強度：1 = 完全換成目標色相與彩度；越低越往白色（或底色）靠 */
const STRENGTH: Record<EnemyTier, number> = { normal: 0.7, elite: 0.85, boss: 1 }
/** 補亮度時，輸出最大色版最多是 max(原色最大色版, 1) 的幾倍 */
const HEADROOM = 1.3
const EPS = 1e-6

interface Hsl {
  h: number
  s: number
  l: number
}
const _tone = new THREE.Color()
const _hue = new THREE.Color()
const _tgt: Hsl = { h: 0, s: 0, l: 0 }
const _src: Hsl = { h: 0, s: 0, l: 0 }

const luminance = (c: THREE.Color) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b

/** 把 base 換成 color 的色調，結果寫進 out 並回傳 out（base 不會被改動） */
export function tintMaterialColor(base: THREE.Color, color: string, tier: EnemyTier, out: THREE.Color): THREE.Color {
  _tone.set(color)
  if (_tone.r >= 1 - EPS && _tone.g >= 1 - EPS && _tone.b >= 1 - EPS) return out.copy(base)

  const k = STRENGTH[tier]
  _tone.getHSL(_tgt)
  base.getHSL(_src)
  const lumBase = luminance(base)
  const capMax = Math.max(base.r, base.g, base.b, 1) * HEADROOM

  // 乘色：目標色最亮化後往白色混，再乘上底色
  const peak = Math.max(_tone.r, _tone.g, _tone.b, 0.05)
  _tone.set(1 + (_tone.r / peak - 1) * k, 1 + (_tone.g / peak - 1) * k, 1 + (_tone.b / peak - 1) * k)
  out.copy(base).multiply(_tone)

  // 有彩度的底色：色相（走短的那一邊）與彩度往目標轉，明暗（HSL 的 l）不變；彩度越高越採用這個結果
  const dh = ((_tgt.h - _src.h + 1.5) % 1) - 0.5
  _hue.setHSL((_src.h + dh * k + 1) % 1, _src.s + (_tgt.s - _src.s) * k, _src.l)
  out.lerp(_hue, _src.s)

  // 乘色與轉色相都會改變亮度：補回原本的亮度
  const lumOut = luminance(out)
  const peakOut = Math.max(out.r, out.g, out.b)
  if (lumOut > EPS && peakOut > EPS) out.multiplyScalar(Math.min(lumBase / lumOut, capMax / peakOut))
  return out
}
