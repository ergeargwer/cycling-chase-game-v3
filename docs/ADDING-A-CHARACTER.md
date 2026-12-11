# 新增角色 — v3 角色擴充流程（Phase 2 實作版）

> 角色擴充是一等需求（ADR 0001 D6）。目標：**不修改 `core/` 與 `world/` 任何檔案**，
> 就能新增一個角色。本文件描述 Phase 2 已實作的流程（以
> `night-market-vendor` 驗收測試為證）。

## 步驟

### 1. 複製設定檔範本

複製 `src/config/characters/_template.new-character.json`，改名為
`src/config/characters/<id>.json`，填寫欄位（完整規格見
`src/config/characters/character-definition.schema.json` 與
`docs/CHARACTER-FRAMEWORK.md` §2）：

| 欄位 | 說明 |
|---|---|
| `id` | 唯一識別碼，`^[a-z][a-z0-9-]*$`，例如 `night-market-vendor`。`rider` 保留（玩家，不可註冊） |
| `name` / `shortName` | 顯示名稱與短名 |
| `role` | `chaser`（追逐者）或 `ambient`（環境 NPC） |
| `rigType` / `rig` | `creature_sheet`（run/attack 雪碧表）或 `vehicle_rig`（車體＋輪子）；`rig.type` 必須等於 `rigType` |
| `assetKey` | 素材目錄鍵，例如 `characters/modern/night-market-vendor` |
| `assets.parts` | 須存在的 `.png` 檔名清單（須包含 rig 引用的全部檔案） |
| `behaviorProfile` | 行為檔案路徑，例如 `behaviors/night-market-vendor.json` |
| `threatLevel` | 1–5 整數 |
| `allowedEnvironments` | 可出現的場景 id（須為 12 個已定義場景之一） |
| `encounterTypes` | `ambient` / `chase` / `traffic` / `multi` / `special` |
| `display` | `{ height (>0), anchorX (0–1), anchorY (0–1) }`，錨點預設 `(0.5, 1.0)` |
| `spawnRules.allowedPositions` | `FRONT_FAR` / `FRONT_SIDE` / `REAR` / `LEFT_ROADSIDE` / `RIGHT_ROADSIDE` / `BACKGROUND` / `SKY` / `SPECIAL_ENTRY` |
| `spawnRules.minDistance` / `cooldown` | ≥ 0（公尺／秒） |
| `interactionTags` | 互動標籤，例如 `["chase", "overtake"]` |
| `audioProfile` | 音效檔案鍵，或 `null`（Phase 2 無錄製音效，一律 `null`） |

### 2. 放入素材

在 `public/assets/characters/modern/<id>/` 放入角色素材，依 Rig 類型：

- `creature_sheet`：`run-sheet.png`（常態）＋ `attack-sheet.png`（攻擊／特殊）
- `vehicle_rig`：`chassis_chase.png` ＋ `chassis_aggressive.png` ＋ `wheel.png`（＋可選 `chassis_chase_alt.png` 作為第二幀）

放入後執行 `node scripts/generate-asset-manifest.mjs`，更新
`src/config/characters/asset-manifest.json`（註冊表以此清單驗證素材存在）。
素材規格（顯示高度、錨點）依 v2 Art Bible；車輛 Rig 的輪位以
`rig.frontWheelXRatio / rearWheelXRatio / wheelYRatio / wheelRadiusRatio`
（0–1 的比例）描述；生物 Rig 的格尺寸以 `rig.cellWidth / cellHeight /
cols / contentHeightRatio / baselineRatio` 描述。詳見
`docs/PHASE-2-ASSET-DECISIONS.md`。

### 3. 寫行為檔案

在 `src/config/characters/behaviors/<id>.json` 描述 FSM（完整規格見
`docs/BEHAVIOR-PROFILE-SPEC.md`，Schema 見
`src/config/characters/behavior-profile.schema.json`）：

```json
{
  "id": "night-market-vendor",
  "version": 1,
  "initialState": "HIDDEN",
  "states": [
    { "id": "HIDDEN",
      "entryActions": [{ "type": "setVisibility", "params": { "visible": false } }] },
    { "id": "ENTERING",
      "entryActions": [{ "type": "setVisibility", "params": { "visible": true } },
                       { "type": "playAnimation", "params": { "name": "chase" } }],
      "updateActions": [{ "id": "enter-move", "type": "move",
        "params": { "speedPxPerSec": 80, "direction": "left", "durationSec": 1 } }] },
    { "id": "IDLE",
      "updateActions": [{ "id": "idle-wait", "type": "wait", "params": { "durationSec": 1 } }] },
    { "id": "EXITING",
      "entryActions": [{ "type": "exit", "params": {} }] }
  ],
  "transitions": [
    { "from": "HIDDEN", "to": "ENTERING",
      "condition": { "type": "event", "params": { "name": "spawn" } } },
    { "from": "ENTERING", "to": "IDLE",
      "condition": { "type": "actionCompleted", "params": { "actionId": "enter-move" } } },
    { "from": "IDLE", "to": "EXITING",
      "condition": { "type": "actionCompleted", "params": { "actionId": "idle-wait" } } }
  ]
}
```

- 條件（封閉集合）：`event` / `timerElapsed` / `actionCompleted` /
  `distanceReached` / `always`。沒有運算式語言，JSON 內不得有可執行碼。
- 動作（封閉集合）：`setVisibility` / `setPosition` / `move` /
  `playAnimation` / `wait` / `exit`。`playAnimation` 的名稱須為該 Rig
  可播的動畫（生物：`run` / `attack`；車輛：`chase` / `aggressive` / `siren`）。
- 轉換每 tick 至多一個；`priority` 高者先，相同則依宣告順序；
  自我轉換須 `allowSelf: true`。

### 4. 註冊與驗證（自動）

`CharacterRegistry` 在啟動時自動掃描 `src/config/characters/*.json`
（`_template.*`、`asset-manifest.json`、`*.schema.json` 會被忽略），並驗證：

- id 唯一、未與 `rider` 衝突
- 素材檔案存在於 asset manifest、行為檔案存在且 id 與定義一致
- `threatLevel` 在 1–5 內、`allowedEnvironments` 皆為已定義場景
- 行為檔案的狀態／轉換／條件／動作全部合法
- 未知屬性一律拒絕

驗證失敗時啟動即報錯（主控台顯示 `[characters] registry failed to load`，
遊戲仍可無角色運行，不會靜默跳過）。

### 5. 開發測試流程

1. `npm test` — 單元測試（含新角色的註冊驗證）。
2. `npm run build` — 生產建置（確認 `import.meta.glob` 把新定義包進 bundle）。
3. 以開發模式或 `?chardev=1` 啟動，進入世界後用右上角「角色測試」面板：
   選角色 → 選登場位置 → 登場 → 看 FSM 狀態推進 → 角色自行退出；
   也可以送事件或手動移除。
4. 驗收標準：新角色能在遊戲中登場、執行其 FSM、正常退出，且全程未修改
   `core/` 與 `world/` 任何檔案（`src/tests/character-extensibility.test.ts`
   會自動檢查這一點）。

## 疑難排解

| 症狀 | 原因／解法 |
|---|---|
| 啟動報 `[characters] registry failed to load` | 讀錯誤訊息：格式為 `<檔案>: 欄位 '<field>' — expected <預期>, got <實際>`；逐項修正 JSON |
| `behavior profile '...' not found` | `behaviorProfile` 路徑錯誤，或行為檔案不在 `behaviors/` 下 |
| `Missing texture for character ...` | 素材檔名／路徑錯誤，或忘記執行 `generate-asset-manifest.mjs` |
| 角色登場後看不見 | 檢查初始狀態是否 `setVisibility: false` 且無 `spawn` 事件轉換；或 `display.height` 過小 |
| 角色不移動 | `move` 動作須放在 `updateActions`（`entryActions` 的 move 只會執行一次）；檢查 `durationSec` 與轉換條件 |
| `unknown animation '...'` | `playAnimation` 名稱不在該 Rig 的動畫集合內（見上 §3） |
| 加了角色但面板沒有它 | 生產建置快取：重新 `npm run build`；開發模式：確認檔案在 `src/config/characters/` 且非 `_template.*` |

## 現有角色的設定檔來源

v2 的角色定義是 TypeScript 寫死的 `CHARACTER_MANIFEST`
（`character-manifest.ts`，含 legacy 幀裁切與 Art Bible 規格）。
Phase 2 已將其中 4 位轉換為上述 JSON 格式，轉換時以 manifest 的
`targetDisplayHeight` / `tier` / `rigType` / `animationStates` /
`attackStates` 為準，legacy 幀裁切僅作相容參考。剩餘 8 位（bear,
godzilla, redlady, jiangshi, alien, dumptruck, firetruck, bikini）尚未轉換，
轉換時依同一流程進行；其中 bear 與 foodpanda 同樣有 sheet/chassis 雙套
素材，須先依 `docs/PHASE-2-ASSET-DECISIONS.md` §2.3 的方法判定主要渲染路徑。
