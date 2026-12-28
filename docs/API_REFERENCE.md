# API 規格與程式碼函式說明

本文件補充說明前後端通訊協定、所有 Google Apps Script API 端點規格，以及 `index.html` 的主要模組函式索引。

## 通訊協定

- **Base URL**：部署 `backend/Code.gs`（對應 Apps Script 內的 `程式碼.gs`）後產生的 `/exec` 網址（設定於 `index.html` 的 `API_URL`）。
- **POST 請求標頭**：統一使用 `Content-Type: text/plain;charset=utf-8` 傳送 JSON 字串，避開 Google Apps Script 跨網域 CORS Preflight (`OPTIONS`) 限制。
- **統一回應格式**：
  - 成功：`{ "status": "success", ... }`（前端同時相容 `data` 包裹與頂層陣列欄位）
  - 失敗：`{ "status": "error", "message": "錯誤說明" }`

---

## 1. GET 端點（`doGet`）

| 參數 | 說明 | 回應內容 |
| :--- | :--- | :--- |
| 無 `action` 參數 | 直接以瀏覽器開啟網頁應用程式 | 回傳 `HtmlService` 渲染的完整單頁前端介面（滿版） |
| `action=getAll&user_id={id}` | 讀取指定使用者的全部資料 | `{ status: "success", account_types, accounts, journal_entries, journal_lines }` |

---

## 2. POST 端點（`doPost`，共 8 項操作）

除 `register` 與 `login` 外，其餘 6 項寫入操作皆須帶入 `user_id`；後端除了 `login` 外其餘操作皆受 `LockService.getScriptLock()`（`waitLock(15000)`）保護避免並發覆寫。

### 2.1 `register`（會員註冊）
```json
{ "action": "register", "username": "demo_user", "password": "your_password" }
```
- 檢查帳號重複（區分大小寫）、密碼至少 4 碼、以 SHA-256（含可選 `PASSWORD_SALT`）雜湊密碼，並透過關鍵字比對自動建立 6 個預設帳戶（`隨身現金錢包`、`銀行活存帳戶`、`信用卡應付款`、`期初資產餘額`、`薪資與零用收入`、`日常三餐與外食`）。成功回傳 `{ status: "success", message: "註冊成功", user_id, username }`。

### 2.2 `login`（會員登入）
```json
{ "action": "login", "username": "demo_user", "password": "your_password" }
```
- 成功回傳：`{ "status": "success", "message": "登入成功", "user_id": 34, "username": "demo_user" }`

### 2.3 `add_account`（F1：新增帳戶）
```json
{ "action": "add_account", "user_id": 34, "type_id": 1, "name": "零用現金" }
```
- 成功回傳：`{ "status": "success", "message": "新增帳戶成功", "data": { "account_id": 31 } }`

### 2.4 `edit_account`（F1：修改帳戶名稱）
```json
{ "action": "edit_account", "user_id": 34, "account_id": 5, "name": "Richart活存" }
```

### 2.5 `toggle_account`（F1：軟停用／重新啟用帳戶）
```json
{ "action": "toggle_account", "user_id": 34, "account_id": 5, "is_active": false }
```

### 2.6 `delete_account`（F1：刪除帳戶，含外鍵保護）
```json
{ "action": "delete_account", "user_id": 34, "account_id": 1 }
```
- 若 `journal_lines` 中存在任何參照該 `account_id` 的紀錄，後端將回傳錯誤並拒絕刪除，引導改用「停用」。

### 2.7 `add_entry`（F2：新增複式傳票）
```json
{
  "action": "add_entry",
  "user_id": 34,
  "entry_date": "2026-12-24",
  "description": "買午餐",
  "lines": [
    { "account_id": 27, "amount": 120 },
    { "account_id": 1, "amount": -120 }
  ]
}
```
- 驗證條件：至少 2 筆非零分錄、所有帳戶屬於該使用者且處於啟用狀態、以及 `SUM(amount) == 0`（容許浮點誤差 `< 0.001`）。
- 成功回傳：`{ "status": "success", "message": "記帳成功", "data": { "entry_id": 221 } }`

### 2.8 `reverse_entry`（F3：錯帳一鍵沖銷）
```json
{ "action": "reverse_entry", "user_id": 34, "entry_id": 26 }
```
- 驗證條件：目標傳票必須屬於該使用者、本身不是沖銷單、且尚未被沖銷過。
- 結果：新增一筆 `reversed_entry_id = 26` 的傳票（摘要格式 `沖銷傳票#26 (原摘要)`），並批次將所有原始分錄金額取負號寫入；成功回傳 `{ "status": "success", "message": "沖銷成功", "data": { "entry_id": 217 } }`。

---

## 3. 前端 `index.html` 主要函式模組說明

| 模組區塊 | 代表函式 | 職責說明 |
| :--- | :--- | :--- |
| 開場與基礎工具 | `bootIntroImmediately`, `finishIntro`, `showModalById`, `escapeHtml`, `fmtMoney` | 5 秒純 CSS GPU 金幣雨開場（含防卡死保底）、彈窗、XSS 跳脫與金額格式化 |
| API 與驗證 | `apiGet`, `apiPost`, `extractUserId`, `handleAuthSubmit`, `logout`, `refreshAllData` | 自動夾帶 `user_id`、處理 `text/plain` POST、同步五表資料至純記憶體狀態 |
| 總覽與 RPG 等級 | `calcAccountBalances`, `renderOverview` | 即時加總總資產、總負債、淨值，計算 `Lv.1`～`Lv.6` 等級進度與印章 |
| F1 帳戶管理 | `filterAccounts`, `renderAccountsTable`, `handleAddAccount`, `confirmEditAccount`, `toggleAccountStatus`, `deleteAccount` | 五大類篩選、CRUD、停用切換與外鍵防誤刪提示 |
| F2 複式記帳 | `switchEntryMode`, `updateQuickPreview`, `submitQuickEntry`, `initProLines`, `addProLine`, `calcProSum`, `submitProEntry`, `sendJournalEntry` | 快速模式正數自動轉借貸、專業模式動態分錄列與即時平衡檢核（成功贈 `+100` 金幣） |
| F3/F4 明細與沖銷 | `buildReversedMap`, `clearLedgerFilters`, `renderLedgerTable`, `openReverseModal`, `confirmReverseEntry` | 跨表關聯展開、日期/帳戶/關鍵字篩選、四種排序與沖銷刪除線呈現 |
| F5 報表圖表 | `renderReports` | Chart.js 月度支出甜甜圈圖、帳戶餘額長條圖與彙總表 |
| 樂園與金幣商店 | `renderMonopolyBoard`, `rollMonopolyDice`, `buildCatchSprites`, `startCoinCatch`, `flipCard`, `renderCoinShop`, `handleShopAction`, `applyPermanentItem` | 3×3 環島棋盤、30 秒 delta-time 接金幣＋離屏精靈快取、3D 機會命運翻牌、13 項商店商品（存摺書皮換膚、角色造型、尊榮印章、單局增益） |
