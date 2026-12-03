# DOMjudge 滾榜器 (Web Resolver for DOMjudge)

從 DOMjudge 下載 `event-feed`，在瀏覽器上播放 ICPC 式的滾榜（resolver）。

## 安裝與啟動

建議使用 Python 3.11+。

```powershell
py -3 -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
copy .env.example .env      # 然後編輯 .env
.venv\Scripts\python server.py
```

或直接雙擊 `start.bat`，它會自動建立虛擬環境並安裝套件。

啟動後開啟：

- 滾榜畫面：http://127.0.0.1:8000/
- 設定頁：http://127.0.0.1:8000/settings

## .env

| 變數 | 說明 |
|---|---|
| `DOMJUDGE_URL` | DomJudge 網址，例如 `https://judge.example.com/domjudge`（不含 `/api/v4`） |
| `CONTEST_ID` | 競賽外部 ID (External ID) |
| `DOMJUDGE_USER` / `DOMJUDGE_PASSWORD` | 帳號密碼。**需要 admin 或 api_reader 角色**，否則封榜後的結果會被隱藏，滾榜時看不到答案 |
| `DOMJUDGE_VERIFY_SSL` | 自簽憑證可設 `false` |
| `HOST` / `PORT` | 網頁伺服器位址，預設 `127.0.0.1:8000` |

伺服器會下載 `{DOMJUDGE_URL}/api/v4/contests/{CONTEST_ID}/event-feed?stream=false`，存成 `data/event-feed.ndjson`。
第一次開啟滾榜頁時如果還沒有檔案，就會自動下載。之後可以在設定頁按「重新下載」，或執行
`.venv\Scripts\python server.py --download`。設定頁也能直接上傳 ndjson 檔，適合離線使用。

## 滾榜操作

| 按鍵 | 功能 |
|---|---|
| → ↓ 空白 Enter PageDown | 下一步（簡報筆的翻頁鍵也可以用） |
| ← ↑ Backspace PageUp | 上一步 |
| Home / End | 回到開頭 / 跳到結尾 |
| J | 快轉到游標抵達設定的名次（例如前 20 名才逐一揭曉） |
| F | 全螢幕 |
| I | 顯示 / 隱藏右上角的步數 |
| R | 重新載入資料與設定 |
| S | 開啟設定頁 |
| ? / H | 操作說明 |

目前步數會記在網址 `#` 後面，不小心重新整理也會停在原本的位置。

### 滾榜流程

1. 一開始顯示封榜時的記分板，封榜後的提交以黃色 `?` 表示（`已知嘗試 + 待揭曉數`）。
2. 游標從最後一名開始往上。每按一次就揭曉該隊最左邊的一題待揭曉題目；如果解出，該隊會往上移動。
3. 一隊的題目全部揭曉、名次確定後，如果該隊有設為「彈出」的獎項，就會顯示頒獎畫面。

## 設定頁

- **參賽群組**：決定哪些群組列入記分板。都不勾時，包含所有非隱藏的群組。
- **名次獎項**：依最終名次頒發（金、銀、銅牌、冠亞季軍等），名次並列的隊伍都會得獎。
- **首解**：在格子上標示 ★，並可在頒獎畫面顯示「首解 X」。
- **群組獎項**：例如「高中組 第一名」。
- **自訂獎項**：指定隊伍頒發特別獎。
- **封榜時間覆寫**、動畫速度、標題、logo 顯示。
- **預覽**：列出最終排名與每隊的獎項，方便頒獎前核對（含真實結果，請勿投影）。

## 計分規則

與 DOMjudge 預設相同：解題數多者優先，再比罰時少者，最後比最後一題 AC 的時間早者。
罰時 = 每題 AC 時間（分鐘，無條件捨去）＋ 每次錯誤 × `penalty_time`。
判決類型 `penalty=false` 的提交（例如 CE）不計入。只計算 `0 <= contest_time < duration` 的提交。

## 不用 DomJudge 測試

```powershell
.venv\Scripts\python tools\gen_sample_feed.py
```

這會產生一份假的 `data/event-feed.ndjson`（40 隊、11 題），直接開啟滾榜頁就能看到效果。

## 生成式 AI 使用聲明
本專案主要與 Claude Code 和 Copilot 協作，並由開發者進行審查與修改。
