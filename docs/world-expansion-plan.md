# 世界地圖擴張 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把野外地圖拉開、往外接四個新區域，並加上固定等級、區域追擊限制、傳送石與可縮放的世界地圖。

**Architecture:**
- 區域改成多邊形資料：`regionShapes.ts` 負責區域判斷與世界邊界，`regions.ts` 負責名稱、配色、等級、植被。
- 現有六區用 `layout.ts` 的 `stretch()` 換算座標。
- 所有樹、草、石頭改成逐區塊生成，碰撞體在查詢時才補進索引。
- 新四區的內容放在獨立的 `frontier.ts`。
- 遊戲層新增傳送石（`game/waypoints.ts`）與關卡開放判斷（`game/frontier.ts`）。

**Tech Stack:** Vite 8、React 19、three 0.187、@react-three/fiber 9、Zustand 5、TypeScript；測試用 playwright-core 驅動本機無頭 Edge（`tools/qa/*.mjs`）。

**Spec:** `docs/world-expansion.md`（以下簡稱「設計」，引用格式「設計 5.3」）

## Global Constraints

**工作環境**
- 工作目錄 `D:\Software\starwish-adventure`。這個資料夾原本沒有 git。
  - 開工前，經使用者同意，在本機 `git init` 並提交一次基準，只用來當進度點。**不加遠端、不推送。**
  - 使用者不同意時，跳過所有 commit 步驟，改在 ledger 記下每個任務改了哪些檔案。
- 型別檢查：在 repo 根目錄跑 `npx --no-install tsc --noEmit`，每個任務結束都必須通過。
- dev server 已經在背景執行，網址 `http://starwish.localhost/`（不要另外再開）。
- 跑 QA：
  ```powershell
  cd D:\Software\starwish-adventure\tools\qa; $env:QA_URL='http://starwish.localhost/'; node <腳本> [區段...]
  ```
- QA 只用 playwright 的無頭 Edge。**不要**在 app 的瀏覽器窗格裡跑測試或清 localStorage，那裡有使用者的存檔。
- 讀中文檔案用 Read 工具。PowerShell 5.1 的 `Get-Content` 會把無 BOM 的 UTF-8 讀成亂碼；`.ps1` 檔只能用 ASCII。
- 文件、註解、遊戲文字用繁體中文；識別字用英文。

**設計數值（逐字照設計）**
- 拉伸：星光村外框 x −17～17、z −27.6～−2 不動；外框以外的距離 ×2。北境林道加寬到約 x −30～30（設計 5.4）。
- 分隔規則（設計 5.3）：
  - 不同區域的營地中心至少相隔 40 m。
  - 營地中心離自己區域邊界至少 10 m；和安全區的交界、世界外圍不算。
  - 怪物不追出自己的區域。
  - 緩衝帶不放營地、不放區域首領，沿路長度至少 30 m。
- 等級範圍：

  | 區域 | 等級 | 區域 | 等級 |
  |---|---|---|---|
  | 草原 | 1～4 | 星見高原 | 15～22 |
  | 迷霧森林 | 4～7 | 古堡荒原 | 23～30 |
  | 古代石環 | 7～10 | 星砂海岸 | 31～40 |
  | 北境林道 | 9～11 | 世界巨樹 | 41～50 |
  | 月光山谷 | 10～14 | | |

- 區域首領的固定等級：
  - 現有：史萊姆王子 6、史萊姆王 9、星晶魔靈・核 12、苔蘚靈鹿 14。
  - 新區域（中段精英／深處 Boss）：高原 19／22、荒原 27／30、海岸 36／40、巨樹 46／50。
- 新區域的開放條件：`storyReached('c2_done')`，而且主角等級 ≥ 高原 13、荒原 21、海岸 29、巨樹 39。
- 怪物數值：野外與古堡共用直線成長曲線（現在的 `castleStats`），12 級以下完全不變。
- 劇情事件的怪（有 `tag`、不重生的）維持跟著主角等級，不動。
- 古堡經驗：同一隻城堡 Boss 每天第一次擊敗給全額，之後 25%。
- 傳送石：每個非緩衝區域一座，共 10 座。4 m 內解鎖。被追時不能傳送。也當復活點。
- 效能：
  - 開場載入時間（從 `goto` 到 `window.__sw` 出現）不比基準多 200 ms 以上。
  - 各區走動時的 FPS 至少是月光山谷的 0.9 倍。
- 存檔版本 3 → 4。

## Review Focus

1. **v3 存檔的位置換算後落在不能站的地方**（河中央、加寬後的北境林道交界）：讀檔後要站在可走的位置，而且仍在原本的區域。→ Task 3 的 `save` 區段。
2. **關卡打開後，尋路沿用舊的快取**：點地面移動仍然繞不過關卡。`DYNAMIC.version` 要遞增，讓出口圖和區域網格重建。→ Task 7 的 `gates` 區段。
3. **區域首領追進別區後被拉回家**：回家後要照原本的脫戰規則回滿血。區域限制不能讓首領卡在交界來回。→ Task 5 的 `leash` 區段。
4. **對話中、過場中、或人在城鎮／古堡時傳送**：要拒絕，不能把隊伍丟到野外。→ Task 10 的 `waypoints` 區段。
5. **世界角落與海上的區塊**：地面高度不能是 NaN；海裡不能長樹；區塊交界不能有缺口。→ Task 7 的 `frontier` 區段。

---

## 檔案結構

| 檔案 | 責任 |
|---|---|
| `src/data/geo.ts`（新） | `P2`、多邊形判斷與距離 |
| `src/data/layout.ts`（新） | 星光村外框、`stretch()`、河的控制點 |
| `src/data/regionShapes.ts`（新） | `RegionId`、各區多邊形、`regionAt`／`regionAtStrict`／`edgeDist`／`WORLD_BOX` |
| `src/data/regions.ts` | 區域的名稱、種類、等級、配色、植被密度 |
| `src/data/frontier.ts`（新） | 新四區的營地、首領、寶箱、營火、預留空地、關卡 |
| `src/data/waypoints.ts`（新） | 10 座傳送石 |
| `src/world/flora.ts`（新） | 逐區塊生成樹、草、花、石頭、星晶、蘑菇、邊界樹與山壁 |
| `src/game/frontier.ts`（新） | 關卡開放判斷，更新動態碰撞 |
| `src/game/waypoints.ts`（新） | 解鎖、傳送、復活點 |
| `src/scene/Sea.tsx`（新） | 星砂海岸的海面 |
| `tools/qa/world-qa.mjs`（新） | 這次的主要測試，依區段執行 |
| `tools/qa/pace-qa.mjs`（新） | 練等節奏估算 |

`world-qa.mjs` 的規格：
- 用法：`node world-qa.mjs <區段...>`，沒給區段就全跑。
- 每項檢查印一行 `✔`／`✘`。
- 最後一行印 `world-qa: <通過>/<總數>`，有失敗時 exit code 1。
- 測試裡用 `await import('/src/...')` 直接取模組；啟動流程照 `castle-moves-qa.mjs`。
- 測試程式碼裡的模組別名：`RS` = regionShapes、`L` = layout、`W` = world、`T` = terrain、`E` = enemies、`F` = game/frontier、`idx` = colliderIndex。`W` 在 Task 10 的測試裡改指 game/waypoints。其餘名稱是測試內的輔助函式，由實作者寫。

---

### Task 1：區域資料化（行為不變）＋基準紀錄

**Files:**
- Create: `src/data/geo.ts`、`src/data/layout.ts`、`src/data/regionShapes.ts`、`tools/qa/world-qa.mjs`
- Modify: `src/data/regions.ts`、`src/data/terrain.ts`（`WALK`、`outsideWalk`、`RIVER` 的控制點改從 layout 取）、`src/main.tsx`（`__sw` 加上 `layout`、`shapes`）

**Interfaces:**
- Produces:
  - `geo.ts`：
    - `interface P2 { x: number; z: number }`
    - `pointInPolygon(x: number, z: number, poly: readonly P2[]): boolean`
    - `distToPolygon(x: number, z: number, poly: readonly P2[]): number`（到邊的距離，不分正負）
    - `polyBox(poly: readonly P2[]): Box`
    - terrain.ts 改成從 geo 再匯出 `P2`。
  - `layout.ts`：
    - `VILLAGE_BOX = { minX: -17, maxX: 17, minZ: -27.6, maxZ: -2 }`
    - `RIVER_PTS: P2[]`（terrain.ts 現有的 11 個控制點）
  - `regionShapes.ts`：
    - `type RegionId`（這個任務先只有現有六個）
    - `REGION_SHAPES: Record<RegionId, P2[]>`
    - `regionAtStrict(x, z): RegionId | null`
    - `regionAt(x, z): RegionId`（世界外回傳最近的區域）
    - `edgeDist(x, z): number`（聯集內為負、外為正）
    - `WORLD_BOX: Box`
  - `regions.ts`：
    - `RegionDef` 加上 `kind: 'field' | 'road' | 'safe'`、`levels: [number, number] | null`
    - `box` 改由 `polyBox(shape)` 算出
    - 再匯出 `RegionId`、`regionAt`
  - 相依方向：`regionShapes` 只能 import `geo` 和 `layout`（以及 three），不能 import `terrain` 或 `world`，避免循環引用。

- [ ] **Step 1：記錄基準**
  1. 逐一跑現有的每支 `tools/qa/*-qa.mjs`（古堡的四支也要跑），把每支的「通過／總數」寫進 ledger。
  2. 量開場載入時間：重複 5 次，取中位數，寫進 ledger。
  - 這兩組數字是 Task 4、Task 12 的比較基準。

- [ ] **Step 2：寫失敗的測試（`regions` 區段）**

  ```js
  // 舊規則：從改之前的 regions.ts 原樣抄進測試
  const legacy = (x, z) => z < T.riverZ(x) ? 'valley' : x < -17 ? 'forest' : x >= 17 && z < -4 ? 'ruins'
    : Math.abs(x) < 17 && z < -2 ? (z < -27.6 ? 'northwoods' : 'village') : 'meadow'
  // 只比可走範圍內的點；離河道 0.6 m 內跳過（多邊形用折線近似河）
  check('regionAt 與舊規則一致', mismatches === 0, mismatches)  // x −36.75～36.75、z −71.75～36.75，每 0.5 m
  // 舊的 outsideWalk 公式抄進測試，比 x −80～80、z −110～80，每 1 m
  check('edgeDist 與舊 outsideWalk 一致', maxDiff < 0.01, maxDiff)
  check('世界外 regionAtStrict 為 null', RS.regionAtStrict(0, 60) === null)
  check('世界外 regionAt 仍回傳區域', typeof RS.regionAt(0, 60) === 'string')
  check('六區的 box 由多邊形算出', REGION_IDS.every(id => boxEq(REGIONS[id].box, polyBox(RS.REGION_SHAPES[id]))))
  ```

- [ ] **Step 3：跑測試，確認失敗**
  - 指令：`node world-qa.mjs regions`
  - 預期：`regionShapes.ts` 找不到，或每項 ✘。

- [ ] **Step 4：實作**
  - 六區的多邊形照舊規則畫在**現在的座標**。
  - 月光山谷的南界用河的 Catmull-Rom 取樣點（從 `RIVER_PTS` 建曲線）。
  - 草原是 L 形：x ≥ 17 且 z ≥ −4，加上 |x| < 17 且 z ≥ −2。
  - `outsideWalk` 改成 `edgeDist`。
  - `WALK` 保留這個名字，值改成 `WORLD_BOX`，給現有程式用。

- [ ] **Step 5：跑測試，確認通過**
  - 指令：`node world-qa.mjs regions`、`npx --no-install tsc --noEmit`
  - 預期：`world-qa: 5/5`；tsc 沒有錯誤。

- [ ] **Step 6：Commit**
  - 訊息：`區域改成多邊形資料（行為不變）`

### Task 2：逐區塊生成裝飾與碰撞

**Files:**
- Create: `src/world/flora.ts`
- Modify:
  - `src/data/regions.ts`：加 `flora: FloraConfig`
  - `src/data/world.ts`：移除 `TREES`、`ROCKS`、`GRASS`、`FLOWERS`、`FERNS`、`CRYSTALS`、`SHROOMS`、`BORDER_TREES` 的全域撒點；`COLLIDERS` 不再包含裝飾；新增 `isReserved`
  - `src/data/terrain.ts`：`CLIFFS` 改由生成器產生
  - `src/world/chunks.ts`、`src/world/colliderIndex.ts`、`src/scene/Chunks.tsx`
  - 其他引用上述陣列的檔案（實作前先 grep 一次，含 `tools/qa`）

**Interfaces:**
- Consumes：Task 1 的 `regionAt`、`edgeDist`、`WORLD_BOX`。
- Produces:
  - `FloraConfig`：`{ trees, rocks, grass, flowers, ferns, crystals, shrooms: number }`，單位是每 100 m² 的數量；另有 `treeKinds: { round: number; pine: number; birch: number }`、`treeColors: string[]`、`petals: string[]`、`gems: string[]`、`caps: string[]`。
  - `world.ts`：`isReserved(x: number, z: number, pad: number): boolean`，合併現有的 `CLEARINGS`、`FEATURE_CLEAR`、房屋範圍、`KEEP_CLEAR`、道路距離、河距離、城鎮距離。
  - `flora.ts`：`generateFlora(cx: number, cz: number): FloraChunk`，回傳 `{ trees: TreeDef[]; rocks; grass; flowers; ferns; crystals; shrooms; borderTrees; cliffs }`。
    - 固定種子：`chunkSeed(cx, cz)`。
    - 只依區塊座標決定結果，不依載入順序。
  - `chunks.ts`：
    - `ChunkContent.trees: TreeDef[]`（不再是索引）
    - `chunkColliders(cx, cz): Collider[]`，規則沿用現在的 `COLLIDERS`：樹 r = 0.34·s；石頭 s > 0.45 時 r = 0.75·s；星晶 s > 0.75 時 r = 0.45·s；蘑菇 s > 0.9 時 r = 0.25·s；山壁照現有。
    - `CHUNK_RANGE` 由 `WORLD_BOX` 外擴 32 m 算出。
  - `colliderIndex.ts`：`forColliders` 查詢時，碰到還沒建過的 16 m 區塊，就把 `chunkColliders` 補進格子。用一個 Set 記住建過的區塊。

- [ ] **Step 1：量舊的密度**
  - 先寫 `flora-baseline` 區段：用現有的全域陣列，算出每區每 100 m² 的樹、石、草、花、蕨、星晶、蘑菇數量，印出來。
  - 跑一次，把數字填進各區的 `FloraConfig`。

- [ ] **Step 2：寫失敗的測試（`flora` 區段）**

  ```js
  check('同一區塊生成兩次結果相同', JSON.stringify(F.generateFlora(2, -3)) === JSON.stringify(F.generateFlora(2, -3)))
  check('各區密度在設定值 ±25% 內', densityOk)  // 每區取 6 個完全在區內的區塊平均
  check('樹不長在路、河、空地上', trees.every(t => !W.isReserved(t.x, t.z, 0)))
  check('邊界樹只在世界外 6～25 m', border.every(b => { const d = RS.edgeDist(b.x, b.z); return d >= 6 && d <= 25 }))
  check('碰撞索引查得到生成的樹', idx.blockedAt(t.x, t.z, 0.05))  // 對一棵還沒載入區塊裡的樹
  check('開場載入時間不超過基準 + 200 ms', median <= base + 200, median)
  ```

- [ ] **Step 3：跑測試，確認失敗**
  - 指令：`node world-qa.mjs flora`
  - 預期：`generateFlora` 不存在。

- [ ] **Step 4：實作**
  - 每個區塊用「抖動格點」取樣：格距 = √(100 / 密度)，每格隨機偏移、再用機率保留。
  - 不要用互相比對距離的雙迴圈；平方成長的時間正是這次要拿掉的東西。
  - 樹種、顏色、草的色相照各區設定。
  - 山壁：在 `edgeDist` 2.6～4.8 m 的帶上撒岩石；出入口、河的出口照現有規則留空。

- [ ] **Step 5：跑測試，確認通過**
  - 指令：`node world-qa.mjs regions flora`、`tsc`
  - 另外截圖六區各一張，存到 `docs/world-qa/flora-<區域>.png`，和改前的樣子對照：密度、樹種、顏色要相近。
  - 預期：全部 ✔；截圖相近。

- [ ] **Step 6：Commit**
  - 訊息：`裝飾與碰撞改成逐區塊生成`

### Task 3：拉開現有六區＋存檔 v4

**Files:**
- Modify:
  - `src/data/layout.ts`、`src/data/regionShapes.ts`
  - `src/data/terrain.ts`：河、山脊、隘口、步道、地標、營火、出入口
  - `src/data/world.ts`：`SPAWN`、道路、事件與夥伴地點、寶箱、營地、首領、月泉、星晶林、石碑、`RUINS`
  - `src/data/castle.ts:26`：`CASTLE_PORTAL` 的野外端
  - `src/data/town.ts:82-98`、`src/data/townLayout.ts:607`、`public/models/starwish-town-meshy-20261123-v001/town-config.json`
  - `src/game/story.ts:894`、`:909`
  - `src/game/save.ts`
  - `src/scene/World.tsx:313`
  - `src/ui/mapDraw.ts`：只改 `REGION_LABELS` 與山脊線，改成由資料算出

**Interfaces:**
- Produces:
  - `layout.ts`：
    - `STRETCH_K = 2`
    - `stretch(p: P2): P2`：`q = clamp(p, VILLAGE_BOX)`，回傳 `q + K·(p − q)`
    - `S(x: number, z: number): P2`：簡寫，在資料定義處使用
  - 半徑、長度、寬度不乘。以中心點相對定義的東西（例如 `RUIN_PILLARS`）自動跟著移動。
  - `save.ts`：`VERSION = 4`。讀到 1～3 版時：
    - 野外的 `pos` 和 `returnPortal` 套 `stretch`，之後照原流程用 `nearestWalkableOverworld`。
    - 城鎮、古堡內的位置不套。

- [ ] **Step 1：寫失敗的測試（`stretch`、`save` 區段）**

  ```js
  check('村內不動', eq(L.stretch({ x: 5, z: -10 }), { x: 5, z: -10 }))
  check('村外乘 2', eq(L.stretch({ x: 30, z: 10 }), { x: 43, z: 22 }))
  check('角落', eq(L.stretch({ x: -37, z: -72 }), { x: -57, z: -116.4 }))
  // 舊座標的格點換算後，所在區域和舊規則相同
  // 跳過：離舊邊界 2 m 內的點，以及北境林道加寬的範圍
  check('換算後區域不變', mismatches === 0, mismatches)
  check('北境林道寬度 ≥ 58 m', box.maxX - box.minX >= 58)
  check('每個營地仍在原本的區域', CAMPS.every(c => RS.regionAt(c.x, c.z) === LEGACY_CAMP_REGION[c.id]))  // 對照表抄在測試裡
  check('星光鎮城門跟著南方街道', near(TOWN_PORTAL, L.stretch({ x: 0.2, z: 36.2 }), 0.5))
  // save 區段：直接把 v3 格式寫進 localStorage，再 readSave
  check('v3 野外位置換算', near(readV3({ x: 30, z: 10 }).pos, { x: 43, z: 22 }, 2))
  check('v3 河中央 → 可走、仍在山谷或北境林道', walkable(p) && ['valley', 'northwoods'].includes(RS.regionAt(p.x, p.z)))  // (-10, -36.9)
  check('v3 在城裡 → returnPortal 換算', near(r, { x: 0.2, z: 63.2 }, 0.5))  // 舊值 (0.2, 30.6)
  check('v4 存讀一次位置不變', near(roundTrip.pos, pos, 0.01))
  ```

- [ ] **Step 2：跑測試，確認失敗**
  - 指令：`node world-qa.mjs stretch save`
  - 預期：`stretch` 不存在。

- [ ] **Step 3：實作**
  - 在每個資料定義處套 `S()` 或 `stretch()`。
  - 北境林道的多邊形加寬到約 x −30～30，從森林、石環的北端各劃一塊。
  - 星光鎮在野外的外觀與觸發區跟著換算後的南方街道關卡走。
  - 不符合分隔規則的營地這個任務先不處理（Task 5 處理）。

- [ ] **Step 4：跑測試，確認通過**
  - 指令：`node world-qa.mjs regions stretch save flora`、`tsc`
  - `regions` 區段裡「與舊規則一致」那項改成只驗證星光村範圍內（其他範圍由 `stretch` 區段驗證）。
  - 預期：全部 ✔。

- [ ] **Step 5：Commit**
  - 訊息：`拉開現有六區（村外距離 ×2）、存檔 v4`

### Task 4：既有 QA 腳本換成新座標

**Files:**
- Modify（tools/qa/）：map-qa、minimap-qa、feedback-qa、companions-qa、town-qa、leave-qa、assets-qa、skillfx-qa、vfx-qa、engage-qa、balance-qa、camfollow-qa、skillbar-qa、newchars-qa、sell-qa、hudlayout-qa。各處行號見設計附錄 E。

**Interfaces:**
- Consumes：`window.__sw.layout.stretch`（Task 1 已掛上）。
- 改法：
  - 寫死的野外座標 `(x, z)` 改成 `sw.layout.stretch({ x, z })`。
  - 能引用資料常數的就改成引用，例如 `CAMPS`、`VALLEY_SPOTS`、`TOWN_PORTAL`。
  - minimap-qa 的畫布大小改成讀 `sw.mapDraw` 的 `MAP` 與 `PPM`。

- [ ] **Step 1：跑一遍，列出失敗**
  - 逐支執行，把失敗項目記到 ledger。這些就是這個任務的紅燈。

- [ ] **Step 2：機械式替換**
  - 照上面的改法逐支改。
  - 遇到不是座標問題的失敗（例如測試本身的判斷依賴舊佈局），記錄下來，改測試的設定，不改遊戲。

- [ ] **Step 3：再跑一遍**
  - 預期：每支的通過數 ≥ Task 1 記下的基準。

- [ ] **Step 4：Commit**
  - 訊息：`QA 腳本改用換算後的座標`

### Task 5：固定等級、數值曲線、區域追擊、古堡經驗遞減

**Files:**
- Modify:
  - `src/data/enemies.ts`：`castleStats` 改名為 `enemyStats`；`slimeStats` 只留給 `enemyStats` 內部使用
  - `src/data/world.ts`：`CAMPS` 等級照區域範圍調整；北境林道新增 2～3 個營地；`AREA_BOSSES` 的 `levelBonus` 改成 `level`
  - `src/game/combat/types.ts`：`Unit.homeRegion: RegionId | null`
  - `src/game/combat/state.ts`：`spawnEnemy`、`spawnAreaBoss(def)`、`setEnemyLevel`
  - `src/game/combat/sim.ts:194-224`、`:272-287`
  - `src/game/combat/rewards.ts`、`src/game/castle.ts`
  - 其他呼叫 `slimeStats`、`scaledEnemyLevel` 的地方（先 grep）

**Interfaces:**
- Produces:
  - `enemyStats(level: number): EnemyStats`
  - `AreaBossDef.level: number`
  - `spawnAreaBoss(def: AreaBossDef): Unit`
  - `castleExpScale(bossId: string): number`：今天第一次擊敗回傳 1，之後回傳 0.25。
    - 判斷依據是古堡現有的每日紀錄。
    - 必須在 `onCastleBossKilled` 更新紀錄之前算好。
    - 手下（`'minion'`）不套用。
  - 野怪（`respawns`）的等級 = 營地等級（每三隻有一隻 +1），不再看主角等級。
  - 區域追擊：
    - `e.homeRegion` 在生成時設為 `regionAt(homeX, homeZ)`。
    - 追擊中目標所在區域 ≠ `homeRegion` 時，照「超過 leash」的方式放棄並回家。
    - 只套用在 `respawns` 的怪。

- [ ] **Step 1：寫失敗的測試（`levels`、`leash`、`castle-exp` 區段）**

  ```js
  check('主角 1 級與 50 級時野怪等級相同', eq(levelsAtHero(1), levelsAtHero(50)))
  check('野怪等級在區域範圍內', MONSTERS.every(m => inBand(REGIONS[RS.regionAt(m.x, m.z)].levels, m.level)))
  check('區域首領固定等級', eq(bossLevels(), { ab_forest: 6, ab_ruins: 9, ab_grove: 12, ab_spring: 14 }))
  check('12 級以下數值不變', [...Array(12)].every((_, i) => eq(E.enemyStats(i + 1), OLD_SLIME(i + 1))))  // OLD_SLIME 抄在測試裡
  check('50 級生命 < 12 級的 5 倍', E.enemyStats(50).hp < 5 * E.enemyStats(12).hp)
  check('規則 1：不同區域營地相隔 ≥ 40 m', v1.length === 0, v1)  // 營地、精英、區域首領都算
  check('規則 2：營地離本區邊界 ≥ 10 m', v2.length === 0, v2)  // 不算安全區交界與世界外圍
  check('北境林道有 2～3 個營地', n >= 2 && n <= 3, n)
  // leash：在離區域邊界最近的營地旁引怪，主角走進隔壁區域，推進 5 秒
  check('怪物不追進別區', !mon.targetId && mon.ai.returning)
  check('區域首領被拉回後回滿血', boss.hp === boss.maxHp)  // 推進到回家完成
  check('事件怪不受區域限制', evMon.targetId === 'hero')
  // castle-exp：同一天打同一隻城堡 Boss 兩次
  check('第二次經驗 25%', Math.abs(second - Math.round(first * 0.25)) <= 1, { first, second })
  check('隔天恢復全額', third === first)
  ```

- [ ] **Step 2：跑測試，確認失敗**
  - 指令：`node world-qa.mjs levels leash castle-exp`
  - 預期：等級隨主角變化、`enemyStats` 不存在等 ✘。

- [ ] **Step 3：實作**
  - 照 Interfaces 改。
  - 營地位置照規則 1、2 手動移，直到檢查通過。
  - 營地等級要讓「+1 的那隻」也落在範圍內。
  - 首領被拉回後回滿血，沿用現有的脫戰流程。

- [ ] **Step 4：跑測試，確認通過**
  - 指令：`node world-qa.mjs`（全跑）、`node castle-qa.mjs`、`node castle-moves-qa.mjs`、`tsc`
  - 預期：全部 ✔；古堡兩支維持 51/51、35/35。

- [ ] **Step 5：Commit**
  - 訊息：`野外固定等級、怪物數值改直線成長、怪物不追出區域、古堡經驗每日遞減`

### Task 6：所有物種可換色

**Files:**
- Create: `src/scene/enemyTint.ts`
- Modify: `src/scene/Enemy.tsx:513-529`

**Interfaces:**
- Produces:
  - `tintMaterialColor(base: THREE.Color, color: string, tier: EnemyTier, out: THREE.Color): THREE.Color`
  - `color` 是 `'#ffffff'` 時，回傳的顏色和 `base` 完全相同（現有外觀不變）。
  - 其他顏色要讓色相明顯偏向目標色，同時保留材質原本的明暗。做法由實作者選，例如在 HSL 裡換色相、飽和度往目標靠。
  - 史萊姆（`cfg.tint`）、城堡 Boss 的現有規則不變。

- [ ] **Step 1：寫失敗的測試（`tint` 區段）**

  ```js
  check('白色不改變', eqColor(T.tintMaterialColor(base, '#ffffff', 'normal', out), base))
  check('色相偏向目標', hueDist(out2, target) < hueDist(base, target) * 0.5)  // base 取狼的貼圖色，target '#ff8040'
  check('亮度大致保留', Math.abs(lum(out2) - lum(base)) < 0.25)
  ```

- [ ] **Step 2：跑測試，確認失敗**
  - 指令：`node world-qa.mjs tint`
  - 預期：模組不存在。

- [ ] **Step 3：實作，並接到 `Enemy.tsx`**

- [ ] **Step 4：跑測試並截圖**
  - 跑 `node world-qa.mjs tint`、`tsc`。
  - 截圖：10 個物種各用兩種顏色，存到 `docs/world-qa/tint-<物種>.png`。
  - 預期：✔；截圖上還認得出原本的物種，兩種顏色看得出差別。

- [ ] **Step 5：Commit**
  - 訊息：`所有怪物物種都能換色`

### Task 7：新四區的地形骨架

**Files:**
- Create: `src/game/frontier.ts`、`src/scene/Sea.tsx`
- Modify:
  - `src/data/regionShapes.ts`：加 8 個多邊形
  - `src/data/regions.ts`：名稱、`kind`、`levels`、配色、植被
  - `src/data/terrain.ts`：關卡、`PEAKS`、`VISTA`、海
  - `src/data/world.ts`：`refreshGates` 合併關卡
  - `src/systems/pathfinding.ts:211-236`：出口改沿實際交界找
  - `src/scene/Vista.tsx`、`src/scene/World.tsx:22`、`src/scene/GameScene.tsx:101-105`、`src/scene/Landmarks.tsx`
  - `src/game/progress.ts`：升級與劇情推進時呼叫 `refreshFrontier`
  - `src/game/save.ts`：讀檔後呼叫 `refreshFrontier`

**Interfaces:**
- Produces:
  - `RegionId` 新增：`pass_north`、`highland`、`road_east`、`wasteland`、`path_coast`、`coast`、`road_west`、`worldtree`。範圍照設計 5.1，緩衝帶的 `kind` 是 `'road'`。
  - `terrain.ts`：
    - `FRONTIER_GATES: { id: string; region: RegionId; x: number; z: number; rot: number; minLevel: number }[]`
      - `id` 是 `gate_<區域 id>`：`gate_highland`、`gate_wasteland`、`gate_coast`、`gate_worldtree`。
      - `minLevel` 依序為 13、21、29、39。
    - `SEA: P2[]`：海的多邊形。海在世界外，`edgeDist` 把海岸當邊界。
  - `world.ts`：`refreshGates(unlocks: readonly string[], openGates: readonly string[])`。沒開的關卡加進 `DYNAMIC.list`，而且 `DYNAMIC.version++`。
  - `game/frontier.ts`：
    - `frontierOpen(gateId: string): boolean` = `storyReached('c2_done') && hero().level >= minLevel`
    - `refreshFrontier(): void`
  - 遠景地標：
    - 遠處用低細節版本，常駐、不隨區塊卸載。
    - 進到 60 m 內換成近景版本，加碰撞。
  - `PEAKS`：圍在整個世界外，到任何區域多邊形至少 60 m。
  - 天空球、遠裁切面、`FarGround` 照世界大小設定。

- [ ] **Step 1：寫失敗的測試（`frontier`、`gates` 區段）**

  ```js
  check('地標在正確區域', RS.regionAtStrict(10, -205) === 'highland' && RS.regionAtStrict(170, -36) === 'wasteland' && RS.regionAtStrict(-162, -2) === 'worldtree')
  check('海岸', RS.regionAtStrict(150, 120) === 'coast')
  check('海上不是區域', RS.regionAtStrict(215, 148) === null)
  check('緩衝帶都是 road 且長 ≥ 30 m', ROADS4.every(id => REGIONS[id].kind === 'road' && longSide(id) >= 30))
  check('緩衝帶兩端各接一個區域', adjacencyOk)  // 沿緩衝帶中線往兩端走，regionAt 分別變成預期的兩個區域
  check('山脈離區域 ≥ 60 m', T.PEAKS.every(p => minDistToRegions(p) >= 60))
  check('所有區塊地面高度有限', allChunks.every(([cx, cz]) => finiteGround(cx, cz)))  // CHUNK_RANGE 內每個區塊取 9 點
  check('海裡沒有樹', seaChunks.every(c => c.trees.length === 0))
  // gates：用 progress 設定劇情與等級
  check('第二章前關卡關閉', !F.frontierOpen('gate_highland'))
  check('c2_done、LV.12 高原關閉', !F.frontierOpen('gate_highland'))
  check('c2_done、LV.13 高原開放', F.frontierOpen('gate_highland'))
  check('關卡關閉時找不到路到高原', !path(SPAWN, HIGHLAND_PT))
  check('打開後重新找得到路（快取更新）', path(SPAWN, HIGHLAND_PT))  // 同一次執行，先關後開
  check('開放後四區都走得到', ['highland', 'wasteland', 'coast', 'worldtree'].every(id => path(SPAWN, center(id))))
  check('開場載入時間不超過基準 + 200 ms', median <= base + 200, median)
  ```

- [ ] **Step 2：跑測試，確認失敗**
  - 指令：`node world-qa.mjs frontier gates`
  - 預期：新區域不存在。

- [ ] **Step 3：實作**
  - 照 Interfaces 實作。
  - 關卡關閉時，靠近顯示「推薦 LV.xx，完成第二章後開放」，沿用 `DRAW_NOTICE` 告示牌的提示方式。
  - 各區的植被、配色照設計 5.5。

- [ ] **Step 4：跑測試並截圖**
  - 跑 `node world-qa.mjs`（全跑）、`tsc`。
  - 截圖：四區各一張、從村子往北看星見塔一張，存到 `docs/world-qa/`。
  - 預期：全部 ✔；截圖上星見塔在霧外仍然看得到。

- [ ] **Step 5：Commit**
  - 訊息：`新增四個區域與緩衝帶的地形、關卡、海、遠景`

### Task 8：新四區的內容

**Files:**
- Create: `src/data/frontier.ts`
- Modify:
  - `src/data/world.ts`：把 frontier 的資料併進 `CAMPS`、`AREA_BOSSES`、`CHESTS`、`CLEARINGS`
  - `src/data/terrain.ts`：`CAMPFIRES` 加四個，`from` 新增 `'c2_done'`
  - `src/game/story.ts:280-289`：新首領的解鎖條件 = 所在區域的關卡已開放
  - `src/game/story.ts:698-700`：新寶箱的獎勵用所在區域的最高等級

**Interfaces:**
- Produces:
  - `FRONTIER_CAMPS: CampDef[]`：每區 8～10 個一般營地，加 2 個精英營地（`tier: 'elite'`，`count: 1`）。
  - `FRONTIER_BOSSES: AreaBossDef[]`：每區 2 隻，等級照 Global Constraints。
  - `FRONTIER_CHESTS: ChestDef[]`：每區 2 個。
  - `RESERVED_CLEARINGS: { x: number; z: number; r: number; region: RegionId }[]`：每區 2～3 塊；星砂海岸至少一塊貼著海岸線。
  - 名字與物種照設計 5.5 的表；顏色由實作者選。
  - 名字不能和古堡的六隻 Boss 重複。

- [ ] **Step 1：寫失敗的測試（`content` 區段）**

  ```js
  for (const id of NEW4) {
    check(`${id} 營地 8～10、精英 2、首領 2`, counts(id).camps >= 8 && counts(id).camps <= 10 && counts(id).elites === 2 && counts(id).bosses === 2)
    check(`${id} 首領等級`, eq(bossLevelsOf(id), EXPECT[id]))  // highland [19, 22]、wasteland [27, 30]、coast [36, 40]、worldtree [46, 50]
    check(`${id} 寶箱 2、營火 1、預留空地 2～3`, ...)
  }
  check('規則 1、2 全世界通過', v1.length === 0 && v2.length === 0)
  check('規則 4：緩衝帶沒有營地與首領', none)
  check('野怪等級在區域範圍內（全世界）', ...)
  check('名字不和古堡 Boss 重複', !names.some(n => CASTLE_NAMES.includes(n)))
  check('海岸有貼海的空地', coastClearings.some(c => distToSea(c) <= 3))
  check('寶箱與營火走得到', all.every(p => path(SPAWN, p)))  // 關卡全開
  check('新首領在關卡開放後才出現', ...)
  ```

- [ ] **Step 2：跑測試，確認失敗**
  - 指令：`node world-qa.mjs content`
  - 預期：`frontier.ts` 不存在。

- [ ] **Step 3：實作**
  - 照 Interfaces 填資料。
  - 營地等級從入口往深處遞增。

- [ ] **Step 4：跑測試，確認通過**
  - 指令：`node world-qa.mjs`（全跑）、`tsc`
  - 預期：全部 ✔。

- [ ] **Step 5：Commit**
  - 訊息：`新四區的營地、首領、寶箱、營火與預留空地`

### Task 9：練等節奏

**Files:**
- Create: `tools/qa/pace-qa.mjs`
- Modify: `src/game/combat/rewards.ts`

**Interfaces:**
- Produces:
  - `expScale(monsterLevel: number): number`：14 級以下回傳 1；15 級以上的值由這個任務調出來。
  - 套用在 `onEnemyKilled` 的經驗計算。
- 估算方法：
  1. 對每個新區域的中間等級（18、26、35、45）：戰士加三位隊友，全員設成該等級，裝備用 `rollItem(該等級)` 的稀有品質。
  2. 對該區三種一般怪各打一隻，直接推進 `updateCombat`，量平均擊殺秒數 TTK。
  3. 對照組：LV.6 隊伍打 LV.6 森林哥布林的 TTK。
  4. 預估時數 = Σ_{L=區域最低}^{區域最高−1} ⌈升級所需經驗(L) ÷ (L 級怪的經驗 × expScale(L))⌉ × (TTK + 8 秒) ÷ 3600。

- [ ] **Step 1：寫 `pace-qa.mjs`，先用 `expScale ≡ 1` 跑一次**
  - 檢查：
    - 每區 TTK 在對照組的 0.6～1.6 倍內；
    - 每區預估時數在 1.5～2 小時。
  - 預期：時數那幾項 ✘（現在大約只有 0.5 小時）。

- [ ] **Step 2：實作 `expScale`，調到全部通過**
  - TTK 不合格是數值曲線的問題，回頭調 `enemyStats` 的成長率（12 級以下不能變），並記一條 Ruling。

- [ ] **Step 3：跑測試，確認通過**
  - 指令：`node pace-qa.mjs`、`node world-qa.mjs levels`、`tsc`
  - 預期：全部 ✔；表格貼進 ledger。

- [ ] **Step 4：Commit**
  - 訊息：`LV.15 以上的經驗倍率（每區練等約 1.5～2 小時）`

### Task 10：傳送石與區域探索

**Files:**
- Create: `src/data/waypoints.ts`、`src/game/waypoints.ts`
- Modify:
  - `src/game/progress.ts`：`waypoints: string[]`、`regions: RegionId[]`
  - `src/game/save.ts`：選填欄位；舊存檔補區域
  - `src/game/combat/sim.ts:809-818`：復活點
  - `src/scene/Landmarks.tsx`：傳送石外觀，程式生成
  - `src/scene/Interactables.tsx:434`：記錄去過的區域
  - `src/ui/Hud.tsx:162-167`：第一次進新區域的提示
  - `src/main.tsx`：`__sw` 加上 `waypoints`

**Interfaces:**
- Produces:
  - `WAYPOINTS: { id: string; region: RegionId; x: number; z: number }[]`：10 座，`id` 是 `wp_<區域 id>`（例如 `wp_valley`）。星光村那座在 `PLAZA` 旁。
  - `checkWaypoints(): void`：每 0.25 秒一次，4 m 內解鎖，顯示訊息並存檔。
  - `teleportTo(id: string): 'ok' | 'locked' | 'chased' | 'busy'`
    - `busy` 的情況：對話中、過場中、不在野外、載入中。
    - `chased` 沿用 `travel.ts` 的 `chased()`。
    - 成功時：清掉移動狀態、`placeParty` 到石旁、`primeStream`。
  - `nearestRespawn(x: number, z: number): P2`：在已解鎖的營火、傳送石、`SPAWN` 中取最近的。
  - 舊存檔補區域：
    - 一律補星光村。
    - 到過 `talk`：補草原、森林、石環。
    - 到過 `c2_scout`：補北境林道、山谷。

- [ ] **Step 1：寫失敗的測試（`waypoints` 區段）**

  ```js
  check('4 m 內解鎖、4.5 m 不解鎖', unlockedAt(3.9) && !unlockedAt(4.5))
  check('傳送成功', W.teleportTo('wp_valley') === 'ok' && distTo(player, wp) < 3)
  check('未解鎖不能傳', W.teleportTo('wp_coast') === 'locked')
  check('被精英追時不能傳', W.teleportTo('wp_meadow') === 'chased')
  check('對話中不能傳', W.teleportTo('wp_meadow') === 'busy')
  check('在城裡不能傳', W.teleportTo('wp_meadow') === 'busy')
  check('倒下在最近的已解鎖點醒來', near(revivePos, expected, 3))
  check('存讀後保留傳送石與區域', eq(after.waypoints, before.waypoints) && eq(after.regions, before.regions))
  check('v3 存檔補上去過的區域', eq(sorted(regionsOfV3AtC2Scout), ['forest', 'meadow', 'northwoods', 'ruins', 'valley', 'village']))
  ```

- [ ] **Step 2：跑測試，確認失敗**
  - 指令：`node world-qa.mjs waypoints`
  - 預期：模組不存在。

- [ ] **Step 3：實作**
  - 照 Interfaces 實作。

- [ ] **Step 4：跑測試，確認通過**
  - 指令：`node world-qa.mjs`（全跑）、`tsc`
  - 預期：全部 ✔。

- [ ] **Step 5：Commit**
  - 訊息：`傳送石、復活點、區域探索紀錄`

### Task 11：世界地圖

**Files:**
- Modify: `src/ui/mapDraw.ts`、`src/ui/menu/MapTab.tsx`、`tools/qa/minimap-qa.mjs`

**Interfaces:**
- Consumes：`progress.regions`、`progress.waypoints`、`teleportTo`（Task 10）。
- Produces:
  - `MAP` 由 `WORLD_BOX` 算出。
  - 整個世界的底圖畫布最多 150 萬像素（例如每公尺 2 像素以下）；目前區域的放大圖另外畫，或由實作者決定做法。
  - 區域名稱的位置用多邊形的中心算，標上等級範圍。
  - 沒去過的區域：畫輪廓，裡面蓋霧色。
  - 標出已解鎖的傳送石與營火。點傳送石 → 確認 → `teleportTo`。
  - 至少兩種縮放（整個世界、目前區域），可以拖曳。
  - 小地圖（`MINI_RADIUS`）只改範圍，不改行為。

- [ ] **Step 1：寫失敗的測試（`map` 區段）**

  ```js
  check('底圖 ≤ 150 萬像素', base.width * base.height <= 1.5e6)
  check('畫底圖 < 300 ms', drawMs < 300, drawMs)
  check('區域標籤在自己的區域內', labels.every(l => RS.regionAtStrict(l.x, l.z) === l.id))
  check('沒去過的區域是霧色', fogged('coast'))  // progress.regions 不含 coast
  check('點傳送石會傳送', afterClick.near)  // 在 MapTab 上模擬點擊、確認
  ```

- [ ] **Step 2：跑測試，確認失敗**
  - 指令：`node world-qa.mjs map`
  - 預期：畫布太大、沒有霧等 ✘。

- [ ] **Step 3：實作，並改 `minimap-qa`**

- [ ] **Step 4：跑測試並截圖**
  - 跑 `node world-qa.mjs map`、`node minimap-qa.mjs`、`tsc`。
  - 截圖：整個世界、目前區域各一張，存到 `docs/world-qa/`。
  - 預期：全部 ✔。

- [ ] **Step 5：Commit**
  - 訊息：`世界地圖可縮放、拖曳、顯示探索與傳送石`

### Task 12：效能與整體驗收

**Files:**
- Create: `tools/qa/story-qa.mjs`
- Modify: `docs/world-expansion.md`（新增「實作結果」一節）

- [ ] **Step 1：寫 `perf` 區段與 `story-qa.mjs`**
  - `perf` 區段：
    - 開場載入時間，取 5 次中位數。
    - 十個區域各走 10 秒，記錄 FPS（照 castle-qa 的 GPU 參數），截圖。
    - 檢查：載入時間 ≤ 基準 + 200 ms；各區 FPS ≥ 月光山谷的 0.9 倍。
  - `story-qa.mjs`：第一、二章的每個步驟都做以下檢查：
    - `setStep` 後的 `questTarget()` 落在預期的區域；
    - 從出生點用尋路走得到；
    - 該步驟會生成的事件怪都在可走的位置。

- [ ] **Step 2：跑全部測試**
  - 所有 `tools/qa/*-qa.mjs`、`world-qa.mjs`（全跑）、`pace-qa.mjs`、`story-qa.mjs`、`tsc`。
  - 預期：
    - 每支的通過數 ≥ Task 1 的基準；
    - 新腳本全部 ✔；
    - FPS 與載入時間在預算內。

- [ ] **Step 3：更新設計文件**
  - 在設計文件加「實作結果」一節：最後的數值、Ruling 清單、還沒做的小問題、截圖路徑。

- [ ] **Step 4：Commit**
  - 訊息：`世界擴張：效能與整體驗收`
