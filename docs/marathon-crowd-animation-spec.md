# 路跑人群動畫規格

版本 v1.0（2026-12-23 匯入 v3，用戶核准相對接縫標準）。
素材：`public/assets/marathon-crowd/marathon-crowd.png` + `.json`
（atlas）；遊戲 sheet `public/assets/characters/modern/marathon-crowd/`
run/attack-sheet.png（0.75 倍，cell 924×360）。

## 製作參數

- 定裝圖：Banana v3（校準 T1 第一輪，marks 12/12、號碼布 6/6、
  baseline SD 0.75px），用戶 2026-12-23 定裝通過。
- 來源影片：`marathon-loop-sync-take2-final.mp4`（1280×720、24fps、
  6 秒、白底正側面原地跑步，六人同步相位、2:00 配速氣球）。
- 步態週期：20 幀（0.833 秒，約 144 步/分）；最佳循環起點幀 40。
- 循環接縫：差 4.53/255，相鄰幀差平均 10.95，接縫比 **41%**。
  高動態相對標準（接縫 < 相鄰幀差 50%，2026-12-23 用戶核准修訂
  CHARACTER-QUALITY-STANDARD 第 3 節）達標；絕對 ≤3.0 未達
  （Take 1 6.43、Take 2 4.53），誠實記錄不外推慢速結論。
- 循環區間：幀 40–58 每 2 幀抽 1 幀，共 **10 幀、12 fps**。
- 裁切：x 16–1248、y 128–608，cell **1232×480**，腳底 baseline
  cell y=468，pivot (0.5, 0.975)；內容高 452px（氣球頂至腳底），
  contentHeightRatio 0.942。Atlas 4×3 grid、4928×1440、約 4.4 MB，
  幀名 `run_00`–`run_09`。
- 去背 v1.1（`tools/build-marathon-atlas.py`）：近白連通元件面積＋
  位置分類，邊界與面積 ≥340 口袋移除，小型封閉近白保護（號碼布、
  鞋面白、氣球高光），地面陰影線移除，soft alpha＋despill＋
  alpha-bleed。殘留強近白（排除保護區）**每幀 0 px**（門檻 <15）。
  三背景檢查圖 `check-{magenta,dark,checker}.png`：無白口袋、
  無白邊、號碼布完整。
- 號碼布可讀性：跨步極端幀可讀（約 20516–20519 區間），中段
  軀幹轉正側面時變窄、部分被手臂遮；個別幀號碼有生成漂移
  （如 20510），已知限制記錄，不逐幀修圖。

## 比例尺規格（用戶 2026-12-22 規格）

- H（騎士渲染高）≈ 240.9px（760p 基準）；人物目標 1.10H–1.15H。
- 素材人物高（頭頂至腳底，跑姿）約 350px（影片尺度），0.75 倍
  sheet 約 262.5px；display height **350**，contentScale =
  350/(360×0.942) ≈ 1.032，人物渲染約 271px = **1.13H** 達標。
  氣球頂渲染高 350px = 1.45H（配速氣球非大型道具，不套
  1.50H–1.60H 轎輿標準）。
- Viewport 同步縮放與 GROUND_Y 鎖定沿用繞境接入機制
  （`SceneManager.groundYAt(x)`、同一 viewportScale）。
- 隊伍寬：cell 924 × 1.032 ≈ 954px，登場間距 clamp 同繞境。

## 速度連動

基準 12 fps 對應配速約 10.5 km/h（2:00 半馬配速），
`fps = 12 × (v / 10.5)`，適用 7–14 km/h；功率錨點待實機校準，
現行行為為腳本相對位移（ambient 非敵對，threatLevel 1）。

## v3 匯入

資料驅動 `creature_sheet` rig，不改 `src/core/Game.ts`：
角色定義 `src/config/characters/marathon-crowd.json`、行為
`behaviors/marathon-crowd.json`、遭遇
`src/config/encounters/marathon-pace.json`。測試角色選單自動
列入（glob 載入），供 iPad 驗收。
