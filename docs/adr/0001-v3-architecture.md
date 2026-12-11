# ADR 0001 — v3 架構與關鍵決策

- **狀態：** Accepted
- **日期：** 2026-12-11
- **文件：** Cycling Chase Game v3 GDD v0.1；Phase 0 Technical Audit
- **決策者：** 專案擁有者（何復忠）

## 背景

v2（`cycling-chase-game-v2`，commit `2fcbd33`）是一款已可運作的單一追逐者遊戲：
Electron 32 + PixiJS 8 + TypeScript + Vite 6，BLE FTMS 智慧訓練台，
12 位追逐者、6 套課表、現代電影感與 16-bit 復古雙風格。
v3 的目標不是增加更多追逐者，而是建立一個能持續產生有趣事件的動態世界
（Dynamic Encounter Cycling Game，World / Mixed / Adaptive）。

## 決策

### D1. 獨立 Repository

v3 使用獨立 repository（`cycling-chase-game-v3`），v2 保持穩定、不直接改造。
Phase 0 只建立本地骨架，尚未建立 GitHub repo、尚未 push；建 repo 由擁有者另行決定。

### D2. 模組化架構，邏輯與資料分離

採用 GDD Part 9.2 的模組結構：`core / world / encounter / characters /
difficulty / fitness / camera / audio / ui / config / tests`。
原則：遊戲邏輯與素材資料分離；事件選擇與角色行為分離；訓練數據與遊戲難度分離。

### D3. Reuse-first（先盤點再決定）

v3 先盤點 v2 可重用的程式、素材與設計規格，再決定整合方式。
Phase 0 盤點結論見 `docs/TECHNICAL-AUDIT-REPORT.md` 與 `docs/ASSET-INVENTORY.md`：
可直接重用的核心是 BLE FTMS 整合、GameState 的課表／功率距離模型、
現代角色 Rig 與環境視差、HUD／音效／相機；必須重寫的是單一追逐者迴圈
（由 Encounter Director + 角色 FSM + 多角色互動取代）。

### D4. CUT 復古視覺風格（2026-12-11，擁有者決定）

**16-bit 像素 / CRT 掃描線模式不進入 v3。**

- 不帶入 v3 的內容：`assets/retro/` 全部素材（角色、chasers、mid、props、tiles、fx、hud、
  `_ai_ref`）、`src/renderer/game/retro-parallax.ts`、`docs/retro-asset-spec.md`、
  `docs/retro-scene-props-spec.md`、`tools/retro_gen/`、以及 `visual-style.ts` 中的
  `RETRO_*` 定義、`retroPath`、`RETRO_DISPLAY`、`RETRO_RUN_FRAMES` 等復古專用程式碼、
  `src/renderer/scenes/style-select-scene.ts`（風格選擇畫面，v3 不再需要選風格）、
  `chase-scene.ts` 與 `themes.ts` 中的復古分支（CRT overlay、`nearest` 紋理模式、
  復古幀格、`retroChaserDisplayHeight` 等）。
- 保留／需清理的共用內容：`visual-style.ts` 的 `PARALLAX_SPEED`（L0–L6 視差速度，
  現代模式亦可用同一數值，但應移入現代視覺設定）、`themes.ts` 的 `FrameRect` /
  `ChaserConfig` 型別概念（v3 以 `CharacterDefinition` JSON 取代）、
  `chase-scene.ts` 的現代分支（需重構成 World + Encounter 架構，不是直接沿用）。
- 影響：v3 只有一種視覺風格（現代電影感），`GameState.visualStyle` 欄位與
  `?style=` URL 參數在 v3 不再存在；`style-select` 流程從開機流程移除
  （menu → plan → world，不再有 style 步驟）；建置與測試矩陣減半。
- 復古素材在 v2 倉庫中仍保留，v3 不複製、不依賴。若未來要恢復復古風格，
  需另立 ADR，不得默默加回。

### D5. KEEP 全部 12 位角色（現代版本）

v2 的 12 位追逐者全部帶入 v3，使用現代電影感版本與現代 Rig：

| ID | 角色 | Rig | 常態動畫 | 攻擊／特殊動畫 |
|---|---|---|---|---|
| shiba | 柴犬 | creature_sheet | run（8 幀，12 fps） | bark_lunge（4 幀） |
| bear | 台灣黑熊（滑板車） | vehicle_rig | scooter_cruise（3 幀，3 fps） | scooter_turbo_roar（1 幀） |
| godzilla | 直排輪哥吉拉 | creature_sheet | run（8 幀，10 fps） | atomic_breath（4 幀） |
| redlady | 紅衣長髮小姐（粉紅淑女車） | vehicle_rig | glide_pedal（6 幀，10 fps） | reach_stare（3 幀） |
| jiangshi | 跳殭屍 | creature_sheet | stiff_hop（8 幀，10 fps） | talisman_flip（4 幀） |
| alien | 外星人（UFO 懸浮） | creature_sheet + ufo-hover-actor | hover_scan（2 幀，3 fps） | tractor_beam（2 幀） |
| dumptruck | 擬人化砂石車 | vehicle_rig | rumble_drive（6 幀，10 fps） | horn_charge（3 幀） |
| foodpanda | 外送員（SYM 4MICA） | vehicle_rig | rush_run（8 幀，12 fps） | sprint_wave（4 幀） |
| grandma | 三輪車阿嬤 | vehicle_rig | trike_pedal（6 幀，9 fps） | turbo_glare（3 幀） |
| ambulance | 擬人化救護車 | vehicle_rig | siren_drive（6 幀，12 fps） | honk_flash（3 幀） |
| firetruck | 擬人化消防車 | vehicle_rig | heavy_drive（6 幀，10 fps） | water_cannon_siren（3 幀） |
| bikini | 比基尼騎手 | creature_sheet | coastal_run（8 幀，12 fps） | wave_sprint（4 幀） |

另有玩家騎士（`rider`，`cyclist_rig`，2-Bone IK 踩踏骨架，
cruise / sprint / nervous / exhausted 各 6 幀），同樣保留。
角色詳細盤點見 `docs/ASSET-INVENTORY.md` §3。

### D6. 角色擴充是一等需求（Character Extensibility）

新增角色必須是資料驅動，不修改核心程式：

- 每個角色由一份 `CharacterDefinition` JSON 設定檔定義
  （見 `src/config/characters/_template.new-character.json` 與 GDD Part 9.3），
  包含 id、名稱、素材鍵、行為檔案（behaviorProfile）、威脅等級、環境相容、
  生成規則、互動標籤、音效檔案。
- `CharacterRegistry` 在啟動時讀取設定檔並驗證（id 唯一、素材存在、
  行為檔案存在、威脅等級在範圍內）；`CharacterManager` 依註冊表生成角色，
  `WorldManager` 不認識個別角色，只認識註冊表。
- 行為檔案（behaviorProfile）與核心程式分離：角色 FSM 狀態轉換與移動規則
  由行為檔案描述，核心只提供狀態機引擎。
- **Phase 2 驗收標準（新增）：** 在不修改 `core/` 與 `world/` 任何檔案的前提下，
  僅新增一份設定檔、一組素材與一份行為檔案，就能讓一個新角色在遊戲中登場、
  執行其 FSM、並正常退出；此驗收需有實際操作紀錄，不得只宣稱。

## 後果

- 正面：v3 架構清晰、角色與事件可獨立擴充、測試矩陣因 cut 復古而減半。
- 負面：v2 的 `chase-scene.ts`（約 2300 行，單一追逐迴圈與現代／復古雙分支交織）
  無法直接沿用，Phase 1 需重寫世界迴圈；`themes.ts` 的單一主題綁定需重構成
  場景與事件相容性表；復古素材若日後想恢復，需重新建立管線。
- 待決：12 位角色在 v3 的首次登場順序與事件權重（Phase 3 設定檔決定）；
  現代角色素材的授權與來源確認（Phase 0 已列為已知缺口，見 audit report §8）。
