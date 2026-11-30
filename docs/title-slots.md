# 進遊戲前畫面：多角色存檔

## 規則

- 全新遊戲（沒有任何存檔）：直接是創建畫面，可選名字與四個職業，按「開始冒險」。
- 玩過：預設顯示「最後一次玩的角色」（角色卡：名字、職業、等級、最後遊玩時間），按「繼續冒險」進入；3D 預覽與職業跟著這個角色。
- 「＋ 創新人物」：開創建畫面（有「返回」），另開一個存檔，舊角色不受影響。最多 3 個角色，滿了按鈕停用並說明。
- 有 2 個以上角色：顯示「我的角色」清單，點一下切換（預覽跟著換）。
- 「刪除此角色」要二次確認（先出現「確定刪除『名字』？」，也可以按「不刪了」）。

## 存檔格式

- 第 1 欄沿用原本的 `starwish.save.v1`，所以舊的單一存檔自動成為第 1 個角色，不用轉換。
- 第 2、3 欄是 `starwish.save.v1.s2`、`starwish.save.v1.s3`。
- `starwish.slot.active` 記最後一次玩的欄位；啟動時那一欄沒有存檔，就改用最近玩過的，都沒有就第 1 欄。
- 每次存檔（含回標題）都寫進目前這一欄；`startGame(slot?)` 沒指定欄位就覆蓋目前這一欄（維持測試與舊流程的行為）。

## 程式

| 檔案 | 內容 |
| --- | --- |
| `src/game/save.ts` | `SLOT_COUNT`、`getActiveSlot/setActiveSlot`、`readSave(slot)`、`clearSave(slot)`、`listSaves`、`firstFreeSlot` |
| `src/game/store.ts` | `saves`（摘要，最近玩的在前）、`slot`、`selectSlot`、`deleteSlot`、`newSlot`、`startGame(slot?)` |
| `src/ui/TitleScreen.tsx` | 創建畫面／歡迎回來畫面 |
| `src/menu.css` | 角色卡、角色清單、按鈕樣式 |

## 測試

`tools/qa/titleslots-qa.mjs`（32 項，截圖在 `docs/titleslots-qa/titleslots/`）：全新遊戲選職業、預設最後玩的角色（含重新整理）、取消創建、創新人物不影響舊角色、切換、已滿、刪除二次確認、舊單一存檔自動成為第 1 個角色、桌機與手機橫拿（667×375）版面。

## 還沒做

- 角色沒有改名／改職業功能（職業是開局決定）。
- 角色清單不顯示各角色的章節進度。
- 手機實機沒試過。
