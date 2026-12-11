# 🚴 Cycling Chase Game v3 — Dynamic Encounter Cycling Game

> **開始一段騎乘，進入一個不知道接下來會發生什麼事的世界。**

v3 不再是「選擇一個角色，開始一段追逐」，而是一個持續運作的動態世界：
玩家踩踏前進，Encounter Director 依場景、玩家狀態與自適應難度，動態觸發
環境偶遇、追逐、道路事件、多角色互動與稀有特殊事件。

## 核心模式

| 模式 | 說明 |
|---|---|
| World | 世界持續運作，不以單一角色或關卡為中心 |
| Mixed | 多角色可同時登場、互動、彼此追逐 |
| Adaptive | 事件強度依玩家騎乘狀態動態調整（D1 Calm → D5 Special） |

## 與 v2 的差異

- v2：單一追逐者、固定追逐節奏、開局選角。
- v3：動態遭遇生命週期（Dormant → Warning → Spawn → Active → Escalation → Resolution → Cooldown）、
  兩層狀態管理（World State + Encounter State）、角色互動系統、自適應難度控制器。
- **v3 沒有復古模式。** 16-bit 像素 / CRT 掃描線風格已在 2026-12-11 由專案擁有者決定 cut，
  不會帶入 v3。詳見 `docs/adr/0001-v3-architecture.md`。
- **12 位 v2 追逐者全部保留**（現代電影感版本）：shiba、bear、godzilla、redlady、
  jiangshi、alien、dumptruck、foodpanda、grandma、ambulance、firetruck、bikini，
  加上玩家騎士。詳見 `docs/ASSET-INVENTORY.md`。

## 技術棧（與 v2 相同，Phase 0 驗證可沿用）

- Electron 32 · PixiJS 8 · TypeScript · Vite 6 · `@abandonware/noble`（BLE FTMS）
- 目標：Windows 桌面、Raspberry Pi 5（ARM64）、瀏覽器模擬版

## 專案狀態

**Phase 0 — Technical Audit & Project Foundation：已完成。**
本目錄是 Phase 0 產出的獨立 v3 骨架（skeleton），尚未實作任何遊戲功能：
模組目錄與設定檔已建立，核心模組目前只有佔位說明，未宣稱任何功能完成。
詳見 `docs/PHASE-0-COMPLETION.md`、`docs/TECHNICAL-AUDIT-REPORT.md`。

v2 原始碼未被修改，唯讀盤點副本位於 `~/workspace/cycling-chase-game-v2-audit`，
v2 commit `2fcbd334f3740952ec8fcb25998d953d6fbdef9b`（2026-12-11 盤點時最新）。

## 開發路線（GDD v0.1，Part 11）

| Phase | 目標 |
|---|---|
| 0 | 技術盤點與專案基礎（本階段） |
| 1 | Core World Prototype — 持續運作的騎乘世界 |
| 2 | Character Framework — 可擴充角色系統（4 個首批角色） |
| 3 | Encounter Director — 動態事件系統 |
| 4 | Mixed Character Interaction — 多角色互動 |
| 5 | Adaptive Difficulty — 自適應難度 |
| 6 | World Events, VFX & Audio |
| 7 | Fitness Integration & Reliability |
| 8 | Optimization & Release — v3.0 |

MVP 定義：玩家能在持續騎乘的世界中遇到不同角色；角色依各自行為出現、追逐或離開；
系統依玩家狀態調整事件頻率與強度，並保留安全預兆與恢復區間。

## 新增角色

角色擴充是 v3 的一等需求：新增角色不應修改核心 WorldManager。
流程與範本見 `docs/ADDING-A-CHARACTER.md`，範例設定檔見
`src/config/characters/_template.new-character.json`。

## 開發守則（GDD Part 14.3）

1. 先閱讀既有程式，再提出修改。
2. 不可假設 v2 的模組或 API 一定符合 v3 需求。
3. 每個 Phase 開始前建立實作計畫，結束後執行測試。
4. 不可用空函式或假資料宣稱功能完成。
5. 不可為了讓測試通過而刪除原有功能。
6. 不可未經驗證宣稱 FPS、VRAM 或實機測試通過。
7. 重大架構決策需記錄於 ADR。
8. 每個 Phase 需產出 Implementation Report。
9. 未經明確授權，不修改 v2 Repository。
