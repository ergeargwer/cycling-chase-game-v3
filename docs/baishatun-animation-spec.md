# 白沙屯繞境隊伍動畫規格

版本 v1.1（2026-12-22 去背修復）。素材：`public/assets/baishatun/baishatun-procession.png` + `.json`（Phaser atlas）。

## 製作參數

- 來源影片：`baishatun-procession-walk-loop.mp4`（1280×720、24fps、6 秒、白底正側面原地行進，Banana v3 錨點圖首幀生成）
- 步態週期分析：全幀相似度比對，週期 26 幀（1.083 秒，約 1.85 步/秒，符合進香步行節奏）；最佳循環起點為影片第 34 幀（與第 60 幀平均像素差 2.46/255）
- 循環區間：影片幀 34–59，每 2 幀抽 1 幀，共 **13 幀、12 fps**，循環長度 1.083 秒
- 裁切：x 24–1256、y 168–552，cell **1232×384**，腳底 baseline 在 cell y=366，pivot (0.5, 0.953)
- Atlas：4×4 grid（末列 1 幀），4928×1536，約 6.6 MB；幀名 `walk_00`–`walk_12`
- 去背 v1.1（`tools/fix-baishatun-matte.py`，從來源影片幀重做）：近白連通元件依面積＋位置分類——邊界元件與面積≥340 口袋移除；轎班區（x≥590）近白元件移除、僅保護頸部白毛巾（y170–215、w13–18、h26–34、面積110–180）；香燈腳區保留袖套/毛巾、移除腿間口袋；地面陰影線（y≥357 低飽和灰）移除；邊緣 soft alpha＋白色 unmultiply despill＋alpha-bleed。v1.0 的「寬≤45 保護」誤留轎桿間/轎身兩側寬 29–35px 白口袋，已淘汰。修復後殘留強近白（排除合法毛巾/袖套）每幀平均 3,810→8px。檢查圖：`public/assets/baishatun/check-{magenta,dark,checker,before-after}.png`
- 已知限制：白毛巾與白背景同色，靠位置＋形狀保護；下一批素材建議綠幕產圖

## 速度連動規格

基準：動畫 12 fps 對應隊伍行進速度 **4.5 km/h**（進香步行約 4–5 km/h），步頻 1.85 步/秒、步幅約 0.68 m。

動畫幀率與行進速度線性對應（步幅固定、步頻隨速度）：

```
fps = 12 × (v_kmh / 4.5)        # v=3→8fps, 4.5→12fps, 6→16fps
timeScale = v_kmh / 4.5         # Phaser anims timeScale
```

適用範圍 2.5–7 km/h（timeScale 0.55–1.55）；超出範圍步態失真，改用其他動作素材（快走/跑）。

## 功率輸入換算介面

遊戲中隊伍為相對運動單位：隊伍世界速度固定 4.5 km/h，玩家速度由功率換算，相對速度決定超越事件。

```ts
// 輸入：功率 W、玩家 FTP、坡度；輸出：玩家速度 km/h（簡化模型，待實測校準）
function powerToSpeedKmh(powerW: number, ftpW: number): number {
  const ratio = powerW / ftpW;              // %FTP
  return 4.5 + (ratio - 0.55) * 28;         // 55%FTP 與隊伍同速，100%FTP 約 17.1 km/h
}
// 隊伍動畫 timeScale 只跟隊伍自身速度（固定 1.0），
// 螢幕相對位移 = (玩家速度 − 4.5) km/h 換算 px/s（依場景比例尺）
```

錨點設計（依 game-feel 研究，事件密度優先）：55%FTP 巡航與隊伍同速維持壓迫感，80%FTP 以上明確超越，40%FTP 以下被隊伍拉開。參數為起始值，須實機 A/B 校準。

## Phaser 載入範例

```ts
this.load.atlas('baishatun', 'assets/baishatun/baishatun-procession.png',
                'assets/baishatun/baishatun-procession.json');
this.anims.create({ key: 'baishatun-walk',
  frames: this.anims.generateFrameNames('baishatun', { prefix: 'walk_', start: 0, end: 12, zeroPad: 2 }),
  frameRate: 12, repeat: -1 });
const team = this.add.sprite(x, groundY, 'baishatun', 'walk_00')
  .setOrigin(0.5, 0.953).play('baishatun-walk');
```

## Demo

`demo-baishatun.html`（專案根目錄）：純色底原地行進，速度滑桿 0.25x–2x、逐幀步進、幀號顯示、背景色切換。開啟方式：在專案根目錄起靜態伺服器（`npx serve .` 或 `python3 -m http.server`）後開 `demo-baishatun.html`；直接 file:// 開啟時圖片以相對路徑載入，一般瀏覽器可顯示（canvas 無跨域讀取需求）。

## v3 匯入（2026-12-22 用戶驗收「效果非常好」後）

遊戲引擎為 PixiJS（非 Phaser，上方 Phaser 範例僅供參考）。實際接入走既有
`creature_sheet` rig，資料驅動、不改 `src/core/Game.ts`：

- 角色定義 `src/config/characters/baishatun-procession.json`：ambient、
  threatLevel 1、cell 924×288（atlas 0.75 倍縮放）、13 幀、12 fps、
  baselineRatio 0.953（腳底 pivot）、display height 420（比例尺規格，
  見下段）。
- **比例尺規格（2026-12-22 用戶明確規格，取代先前 225px 人物標準；
  用戶指出人工判斷錯誤）**：以騎士渲染高度為基準 **1.0H**（輪胎底部
  到安全帽頂端）。騎士 display height 275px（760p 基準）、canonical
  460 單位，實測內容（帽頂 y=-405.7、輪胎底 y=-2.7，零件 alpha 邊界）
  跨 403 單位，故 **H = 275 × 403/460 ≈ 240.9px**（程式常數
  `RIDER_RENDERED_HEIGHT_RATIO`、`computeRiderRenderedHeight`）。
  - 香燈腳／轎班站姿（腳底到帽頂）須為 **1.10H–1.15H**（265–277px）；
    神轎含轎頂裝飾總高須為 **1.50H–1.60H**（361–385px）。站立者頭部
    高於騎車彎腰者。
  - Atlas 量測（cell 924×288，內容 y12–274 高 263px）：人物平均約
    170px（香燈腳約 171、轎班約 165），神轎約 228px（獅頂 y12 至轎底
    y240），神轎／人物比 1.34，落在規格允許比值區間
    （1.50/1.15=1.30 至 1.60/1.10=1.45）內，單一等比例縮放可同時
    滿足兩組倍率，不需縮小騎士。
  - display height **420**：內容縮放 420/(288×0.909)=1.604，人物約
    273px = **1.13H**，神轎約 366px = **1.52H**，雙達標。隊伍總寬約
    1,420px（760p 基準），完整隊伍無法全置於畫面左側，登場時以
    maxRightX 夾限右緣與騎士後輪保持 40px 間距，左側自然出畫面，
    隨護送行進逐漸完整入鏡。
  - **Viewport 同步縮放**：角色 display height 為 760p 基準值，spawn 時
    以場景 viewportScale 等比例縮放（與騎士同一縮放），比例在任何
    螢幕尺寸不變。先前角色固定像素、騎士隨 viewport 放大，是 iPad 上
    轎班相對過小的根源。
  - **GROUND_Y 對齊**：騎士輪胎底、轎班鞋底、香燈腳鞋底全鎖定
    `SceneManager.groundYAt(x)` 同一地面基準線（各依自身 x 的地形高度）；
    騎士輪胎貼圖內縮造成的 2.7 canonical 單位浮空已在 rig 內補正。
- 行為 `behaviors/baishatun-procession.json`：ENTERING→ESCORT→PEAK→
  RECOVERY→EXITING，全程 `run` 動畫，無 attack（非敵對護送）
- Encounter `src/config/encounters/baishatun-escort.json`：ambient 型、
  CALM/RECOVERY 可選、功率錨點（55% 同速/80%+ 超越/40%- 被拉開）寫入
  description；現行行為系統為腳本相對位移，功率即時反應待後續系統支援
- 素材 `public/assets/characters/modern/baishatun-procession/{run,attack}-sheet.png`
  （同圖，attack 永不播放，符合 creature_sheet 雙表規格）
- 測試 `src/tests/baishatun-procession.test.ts`：定義/encounter 驗證、
  actor 切幀與 12 fps 推進
