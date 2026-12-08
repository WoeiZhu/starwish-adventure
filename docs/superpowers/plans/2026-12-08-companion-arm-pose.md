# 第二章夥伴手臂姿勢修正 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 索恩（assassin）與莉拉（apothecary）在 Idle／Walk／Run 時手臂收回身體旁，出招動作不受影響。

**Architecture:** `ClipCharacter` 在 `mixer.update` 之後呼叫新的 `applyArmPose`，以 `addPose` 對左右上臂、前臂、手掌疊加模型空間旋轉；強度 = Idle／Walk／Run 三個 action 的有效權重總和。角度設定放在 `classes.ts` 的 `clipModel.armPose`，經 `buildAppearance` 傳到 `Appearance.clipArmPose`。

**Tech Stack:** React 19、three、R3F 9、TypeScript；測試用 playwright-core＋本機 Edge 無頭。

**Spec:** `docs/superpowers/specs/2026-12-08-companion-arm-pose-design.md`

## Global Constraints

- 只影響設定了 `armPose` 的角色；NPC（村長、商人、衛兵 G01）與怪物行為不變。
- Attack／Heal／Hit／Death 播放期間疊加強度要接近 0；切換時不可瞬間跳動。
- 武器掛點（`WeaponRightSocket`／`WeaponLeftSocket`）跟著手移動，不另外處理。
- 使用者規則：不 commit、不 push（計畫中沒有 commit 步驟）；QA 執行後用 `git checkout -- docs/...` 還原被改寫的追蹤截圖。
- 型別檢查：`npx --no-install tsc --noEmit` 0 錯誤。
- 測試執行：`cd tools\qa; $env:QA_URL='http://starwish.localhost/'; node <script>`（dev server 已在跑，不另開）。

## Review Focus

1. 在移動與出招之間連續切換（連續出手、出手後立刻走路）：手臂不跳動 → Task 1 的權重取樣測試。
2. 倒下（Death 夾住最後一格）時疊加不可重新出現 → Task 1 測 Death 期間權重。
3. 換裝備（三階武器換模型）後重建模型：疊加仍套用 → Task 3 截圖涵蓋換階後的武器。
4. 開發模式重掛元件（React StrictMode）：疊加不可累積成越轉越多 → `addPose` 乘在 mixer 每幀寫入的姿勢上，Task 1 的手距在 4 秒後量測即可抓到累積。
5. 其他 `ClipCharacter` 角色（村長、商人）：不受影響 → Task 4 跑 `newchars-qa`（衛兵）與截圖。

---

### Task 1: 姿勢驗收測試（先紅）

**Files:**
- Create: `tools/qa/companion-pose-qa.mjs`
- Modify: `src/scene/CombatLayer.tsx`（隊友外層 group 加 `name={`ally:${classId}`}`，測試用來找人）

**Interfaces:**
- Consumes（Task 2 會提供）：每個 clip 角色的 `model.scene.userData.armPoseWeight: number`（0～1，每幀更新；沒設定 `armPose` 的角色不寫）。

- [ ] **Step 1: 寫測試**，流程：開局（knight）→ 招募五位 → `setActiveCompanions` 並遞增 `useGame` 的 `partyVersion` → 等 4 秒。
  - `spread(classId)`：在名為 `ally:<classId>` 的 group 下找 `LeftHand`、`RightHand`、`LeftArm`、`RightArm` 的世界座標，投影到單位右方向 `(cos f, 0, -sin f)`（f = group 的 `rotation.y`），回傳 `|左手−右手| / |左肩−右肩|`。
  - 量法：第一組 `['archer','mage','cleric']` 站著量三人的 spread，取最大值 `base`；第二組 `['assassin','apothecary','cleric']` 站著量兩人。
  - 檢查（每項印 ✔／✘，最後 `companion-pose-qa: N/M`，失敗 exit 1）：
    - `索恩站著兩手張開程度 ≤ 原本四職業最大值 × 1.15`
    - `莉拉站著兩手張開程度 ≤ 原本四職業最大值 × 1.15`
    - `站著時疊加強度 ≥ 0.9`（兩人的 `armPoseWeight`）
    - `出招中疊加強度 ≤ 0.1`：對索恩設 `u.actionClip='Attack'; u.actionSeq++`，0.25 秒後讀
    - `治療動作中疊加強度 ≤ 0.1`：莉拉 `actionClip='Heal'`
    - `切換不跳動`：從觸發 Attack 前 0.1 秒到結束後 0.6 秒，用 rAF 每幀取樣權重，相鄰兩幀差 ≤ 0.35
    - `倒下時疊加強度 ≤ 0.1`：設索恩 `alive=false` 1.5 秒後讀，之後恢復 `alive=true`、`hp=maxHp`
    - `走路時疊加仍在（≥ 0.9）`：主角 `runtime.path` 往 +x 30 m，1.2 秒後讀
    - `主控台沒有錯誤`
- [ ] **Step 2: 執行確認失敗**
  Run: `node companion-pose-qa.mjs`
  Expected: 兩項 spread 失敗（新角色張得比原本四職業開），權重相關項目失敗（`armPoseWeight` 不存在）。記下 `base` 與兩人的 spread 數值。

### Task 2: 疊加手臂姿勢

**Files:**
- Modify: `src/scene/characters/clipModel.ts`
- Modify: `src/scene/characters/ClipCharacter.tsx`
- Modify: `src/data/classes.ts:72`、assassin／apothecary 的 `clipModel`
- Modify: `src/data/appearance.ts`（`Appearance.clipArmPose`、`buildAppearance` 傳遞）

**Interfaces:**
- Produces:
  - `export interface ArmPose { arm: [number, number, number]; fore: [number, number, number]; hand: [number, number, number] }` — 左側的模型空間尤拉角（弧度，X 左右軸、Y 上下軸、Z 前後軸）；右側鏡像為 `(x, -y, -z)`。
  - `export function applyArmPose(bones: Record<string, BoneRest>, pose: ArmPose, weight: number): void` — 角度 × weight 後對 `LeftArm/RightArm`、`LeftForeArm/RightForeArm`、`LeftHand/RightHand` 呼叫 `addPose`。
  - `OVERLAY_BONES` 加入 `'LeftHand'`、`'RightHand'`。
  - `classes.ts`：`clipModel?: { file: string; hide?: string[]; armPose?: ArmPose }`。
  - `Appearance.clipArmPose?: ArmPose`（`buildAppearance` 從 `cls.clipModel?.armPose` 帶入，用 modular 身體時也要帶）。
  - `ClipCharacter`：`mixer.update(dt)` 之後，若有 `appearance.clipArmPose`：`w = clamp(Σ Idle/Walk/Run 的 getEffectiveWeight(), 0, 1)`（倒下時 0），呼叫 `applyArmPose`，並寫 `model.scene.userData.armPoseWeight = w`。
- 初始角度（Task 3 微調）：兩人皆 `arm: [0, 0, -0.5]`、`fore: [0, 0, 0]`、`hand: [0, 0, 0]`。

- [ ] **Step 1: 實作上述介面**
- [ ] **Step 2: 型別檢查** Run: `npx --no-install tsc --noEmit` Expected: 無輸出
- [ ] **Step 3: 跑 Task 1 測試** Expected: 權重相關項目全部 ✔；spread 項目可能仍 ✘（角度未調）。

### Task 3: 依截圖微調角度

**Files:**
- Modify: `src/data/classes.ts`（兩人的 `armPose` 數值）
- 工具（不進 repo）：scratchpad 的 `pose-cmp.mjs`（六角色站／走 正面／側面近拍＋總表）

- [ ] **Step 1:** 跑 `pose-cmp.mjs` 看總表，依方向調 `arm`（往身體收）、`fore`（手肘微彎、前臂往前）、`hand`（掌心轉向身體），重複到：手臂貼近身體、武器不穿進身體或腿、走路手臂擺動仍看得到。
- [ ] **Step 2:** 跑 `companion-pose-qa.mjs` Expected: 全部 ✔。
- [ ] **Step 3:** 換到最高階武器（星痕雙刃、月光藥典）再拍一次總表，確認武器位置正常。

### Task 4: 文件與回歸

**Files:**
- Modify: `docs/companions.md`（新增「手臂姿勢」小節：原因、做法、設定位置、測試）

- [ ] **Step 1:** 寫文件。
- [ ] **Step 2:** 回歸 Run（依序）：`tsc`、`companion-pose-qa`、`companions-qa`、`companion-weapons-qa`、`newchars-qa`。Expected: 全部 exit 0。
- [ ] **Step 3:** `git status` 檢查，還原 QA 改寫的追蹤截圖（`git checkout -- docs/companions-qa docs/char-qa` 等實際被改的資料夾）。
