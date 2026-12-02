<div align="center">
  <img src="assets/logo.svg" width="56" height="56" alt="Subagent Board Logo">
  <h1>Subagent Board</h1>
  <p>Google Antigravity 的本機唯讀側邊欄外掛，即時呈現多層子代理的組織樹、協作對話與執行狀態。</p>
  <p><a href="README.md">English</a> · <strong>繁體中文</strong></p>
</div>

<p align="center">
  <img src="assets/preview.png" alt="Subagent Board 介面預覽" width="960"><br>
  <sub>介面預覽</sub>
</p>

## 功能

- **多層組織樹**：展開主代理、協調者與子代理階層、模型與輪次；從子代理對話開啟時自動回溯至根對話。
- **協作訊息流**：依派工、回報與平級溝通分類呈現訊息，可切換主線進度或全部對話。
- **即時狀態與異常提示**：頂部固定呈現處理中、異常或逾時卡住的成員與當前動作。
- **協作圖譜**：右側面板呈現多層協作關係圖，點擊節點即可檢視成員詳情。
- **狀態頭像**：預設使用動態圖標，也可於頂欄切換至 Gemini娘，或透過 **自訂頭像** 拖放上傳與互拖交換槽位（PNG / JPG / WebP / GIF，上限 2 MB）。

> 外掛透過 Antigravity 內建 Sidecar 在本機唯讀執行，零第三方套件、完全離線；自訂頭像與面板設定存於 `~/.gemini/config/`。

## 安裝

未安裝 Git 者也可從 [Releases](https://github.com/omgww/antigravity-subagent-board/releases) 下載壓縮檔，解壓後執行下方對應的安裝腳本。

**Windows (PowerShell)**
```powershell
git clone https://github.com/omgww/antigravity-subagent-board.git
cd antigravity-subagent-board
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

**macOS / Linux**
```bash
git clone https://github.com/omgww/antigravity-subagent-board.git
cd antigravity-subagent-board
chmod +x install.sh && ./install.sh
```

1. 開啟 Antigravity 的 **Customizations -> Plugins**，啟用 `Subagent Board`。
2. 在對話視窗右上角點擊 **+**，選擇 `Subagent Board` 開啟側邊欄。

更新時執行 `git pull` 並重跑安裝腳本，再到 Plugins 重新切換一次開關即可。

## 授權

- **程式碼與預設圖標**：[MPL-2.0](LICENSE)
- **Gemini娘 頭像素材**：[CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)（僅限非商用；角色原案出自 **ZipZipPipe**，詳見 [NOTICE.md](assets/starter-personas/gemini-chan/NOTICE.md)）
