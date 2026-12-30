// 遊戲裡的技能特效層：建立一份 VfxWorld，
// 每幀取出戰鬥模擬放進 vfxBus 的特效請求，並讓拖尾跟著有技能特效的投射物飛。
import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import { combat } from '../game/combat/state'
import { shake } from '../game/combat/fx'
import type { Projectile, Zone } from '../game/combat/types'
import { useGame } from '../game/store'
import { fxDrawsBody, fxSpec } from '../skills/skillFx'
import { vfxBus } from '../vfx/bus'
import { CUES, METEOR_FALL } from '../vfx/cues'
import { VfxWorld, type Tracker } from '../vfx/VfxWorld'
import { projectileY } from './projectileArc'

/** 隕石從多高、從鏡頭左側多遠的地方落下（畫面上由左上斜砸到右下） */
const METEOR_HEIGHT = 11
const METEOR_SIDE = 4.5
const _fwd = new THREE.Vector3()

interface Falling {
  tr: Tracker
  /** 起點相對落點的水平偏移 */
  ox: number
  oz: number
}

/** 開發模式下給自動化測試讀取 */
export const skillVfxRef: { world: VfxWorld | null } = { world: null }

export function SkillVfx() {
  const quality = useGame((s) => s.quality)
  const { gl, scene, camera } = useThree()
  const world = useMemo(() => new VfxWorld(), [])
  const tracked = useMemo(() => new Map<Projectile, { tr: Tracker; stamp: number }>(), [])
  const meteors = useMemo(() => new Map<Zone, Falling>(), [])

  useEffect(() => world.setQuality(quality === 'high' ? 'high' : 'low'), [world, quality])

  useEffect(() => {
    scene.add(world.root)
    // StrictMode 的首次掛載會立刻清理。等本輪 effect 結束，避免驅動仍在編譯就釋放材質。
    let active = true
    if (import.meta.env.DEV) {
      queueMicrotask(() => {
        if (active) world.prewarm(gl, scene, camera)
      })
    } else world.prewarm(gl, scene, camera)
    skillVfxRef.world = world
    return () => {
      if (import.meta.env.DEV) active = false
      skillVfxRef.world = null
      tracked.clear()
      meteors.clear()
      world.dispose()
    }
    // 只在建立時做一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [world])

  useFrame((_, dtRaw) => {
    const g = useGame.getState()
    if (vfxBus.clearRequested) {
      vfxBus.clearRequested = false
      world.clear()
      tracked.clear()
      meteors.clear()
    }
    if (g.paused) return
    // 頓幀時特效也一起變慢，和命中瞬間同步
    const dt = Math.min(dtRaw, 0.05) * (combat.hitStop > 0 ? 0.25 : 1)

    for (const r of vfxBus.queue) {
      const sk = fxSpec(r.skill)
      if (!sk) continue
      CUES[r.cue]?.(world, { x: r.x, y: r.y, z: r.z, facing: r.facing, p: sk.params, r: r.r, shake })
    }
    vfxBus.queue.length = 0

    // 投射物拖尾：新出現的開始追蹤，消失的放開（拖尾自然收掉）
    const stamp = performance.now()
    for (const p of combat.projectiles) {
      if (!p.vfx || p.delay > 0) continue
      const sk = fxSpec(p.vfx)
      if (!sk?.projectile) continue
      const entry = tracked.get(p)
      const y = projectileY(p)
      if (entry) {
        world.move(entry.tr, p.x, y, p.z)
        entry.stamp = stamp
      } else {
        // 箭與藥瓶的本體由 CombatLayer 畫；火球、聖光彈的本體由特效系統畫
        const tr = world.track(sk.projectile.style, sk.params, p.x, y, p.z, Math.atan2(p.dirX, p.dirZ), fxDrawsBody(p.vfx))
        tracked.set(p, { tr, stamp })
      }
    }
    for (const [p, e] of tracked) {
      if (e.stamp === stamp) continue
      world.untrack(e.tr)
      tracked.delete(p)
    }

    // 隕石：戰鬥模擬放出落點（warned）後，依距離傷害判定的剩餘時間畫高度，砸地瞬間剛好落到地面
    for (const z of combat.zones) {
      if (z.style !== 'meteor') continue
      let f = meteors.get(z)
      if (!z.warned || z.px === undefined || z.pz === undefined) {
        if (f) world.untrack(f.tr)
        meteors.delete(z)
        continue
      }
      const sk = fxSpec('meteor_storm:fall')
      if (!sk) continue
      const k = 1 - Math.pow(THREE.MathUtils.clamp(1 - z.tickTimer / METEOR_FALL, 0, 1), 1.4) // 剩餘高度比例：越落越快
      if (!f) {
        // 從鏡頭的左上方（往畫面深處一點）斜著砸下來，畫面上看得出軌跡
        camera.getWorldDirection(_fwd)
        const len = Math.hypot(_fwd.x, _fwd.z) || 1
        const fx = _fwd.x / len
        const fz = _fwd.z / len
        const ox = fz * METEOR_SIDE + fx * 1.5
        const oz = -fx * METEOR_SIDE + fz * 1.5
        const tr = world.track('meteor', sk.params, z.px + ox * k, 0.4 + (METEOR_HEIGHT - 0.4) * k, z.pz + oz * k, 0, true)
        f = { tr, ox, oz }
        meteors.set(z, f)
      } else world.move(f.tr, z.px + f.ox * k, 0.4 + (METEOR_HEIGHT - 0.4) * k, z.pz + f.oz * k)
    }
    for (const [z, f] of meteors) {
      if (combat.zones.includes(z)) continue
      world.untrack(f.tr)
      meteors.delete(z)
    }
    world.update(dt, camera)
  })

  return null
}
