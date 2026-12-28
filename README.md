# 個人資產與複式記帳系統｜大富翁・複式記帳帝國

> 大葉大學 資訊工程學系｜資料庫系統（11501）期末專題技術手冊  
> 作者：邵嘉祥（F1306017）｜指導教授：蔡瓊輝 老師

一套結合 **五張正規化關聯式資料表（3NF）**、**不可變帳本沖銷稽核機制** 與 **復古銀行存摺美學 × 大富翁金幣經濟** 的全端個人記帳系統。

## 相關連結

| 項目 | 連結 |
| :--- | :--- |
| 線上展示網站（Apps Script 部署） | [開啟網站](https://script.google.com/macros/s/AKfycbzvlagkoAAT9DBk8h7-U2HIdwzrGrD-t17EaeHUO8mzfcYzxxGA6fel44ok8b8dOGUj/exec) |
| 專題操作影片（YouTube） | [觀看影片](https://youtu.be/Dg_RHF7GL3E) |
| 詳細 API 與函式說明 | [`docs/API_REFERENCE.md`](docs/API_REFERENCE.md) |
| 資料庫建表與查詢範例 | [`database/schema.sql`](database/schema.sql)、[`database/queries_demo.sql`](database/queries_demo.sql) |

---

## 一、專題動機與核心理念

日常單式記帳只記錄「花了多少錢」，遇到信用卡刷卡、銀行轉帳或幫朋友代墊時，很難算出真正的現金餘額、欠款與個人淨值；加上記錯就直接刪除，事後對帳缺乏稽核軌跡，純表格輸入也枯燥難持續。

本系統透過三個核心原則解決上述問題：

1. **嚴格複式記帳（借貸必平衡）**：借方記為正數（資產增加、費用增加、負債減少），貸方記為負數（資產減少、負債增加、收入增加），同一張傳票 `entry_id` 下所有 `amount` 加總必須等於 `0`。
2. **不可變帳本（只沖銷、不刪除）**：不提供物理刪除傳票的功能；記錯帳時執行「一鍵沖銷」，由後端自動寫入一筆正負相反的傳票並以 `reversed_entry_id` 關聯原單，保留完整稽核軌跡。
3. **復古銀行存摺 UI × 獨立遊戲激勵**：捨棄公版卡片模板，採暖米紙頁、墨綠書脊與等寬數字；將真實淨值轉化為 `Lv.1`～`Lv.6` RPG 等級，並搭配只存在前端記憶體的虛擬金幣商店，絕不污染真實帳務資料。

---

## 二、系統三層式架構

本專題最初規畫表以 MySQL + Python + XAMPP 進行本機開發；考量雲端展示與即時查驗資料庫寫入的需求，實作版改採輕量零主機的三層式雲端架構（同時於 `database/schema.sql` 保留完整 MySQL 建表語法）：

| 層級 | 技術選型 | 核心職責 |
| :--- | :--- | :--- |
| 前端互動層 | HTML5 / CSS3 / Vanilla JS、Bootstrap 5.3.3、Chart.js 4.4.3、canvas-confetti | 復古銀行存摺介面、雙模式記帳、視覺化報表、純 CSS GPU 開場金幣雨與大富翁樂園 |
| 中介 API 層 | Google Apps Script（[`backend/Code.gs`](backend/Code.gs)） | `doGet` 網頁／查詢分流、`doPost` 8 項寫入操作、SHA-256 密碼雜湊、`LockService` 並發鎖與後端二次防呆 |
| 雲端資料庫層 | Google Sheets（五張關聯工作表） | 儲存 `users`、`account_types`、`accounts`、`journal_entries`、`journal_lines`，採動態標題列對齊讀寫 |

> **CORS 避開細節**：前端以 `Content-Type: text/plain;charset=utf-8` 發送 JSON 字串，避開 Google Apps Script 跨網域預檢請求限制。

---

## 三、資料庫設計（五張關聯表與 ERD）

![五表實體關聯圖 ERD](docs/ERD.svg)

| 資料表 | 主鍵（PK）／外鍵（FK） | 其餘核心欄位 | 用途說明 |
| :--- | :--- | :--- | :--- |
| `users` | PK: `user_id` | `username`, `password_hash`, `created_at` | 會員帳號與 SHA-256 密碼雜湊，作為多使用者資料隔離基準 |
| `account_types` | PK: `type_id` | `name`, `normal_balance` | 全站共用五大會計類別（資產／負債／權益／收入／支出）與正常餘額方向 |
| `accounts` | PK: `account_id`<br>FK: `type_id`, `user_id` | `name`, `is_active`, `created_at` | 使用者獨立帳戶；以 `is_active` 支援軟停用，保護歷史分錄 |
| `journal_entries` | PK: `entry_id`<br>FK: `user_id`<br>Self-FK: `reversed_entry_id` | `entry_date`, `description`, `created_at` | 傳票主檔；透過自關聯外鍵 `reversed_entry_id` 串聯沖銷傳票 |
| `journal_lines` | PK: `line_id`<br>FK: `entry_id`, `account_id` | `amount`（正借／負貸） | 借貸分錄明細；同 `entry_id` 下 `SUM(amount)` 必須等於 `0` |

### 第三正規化（3NF）與三大資料庫防線
- **3NF 不重複存 `user_id`**：`journal_lines` 刻意不設 `user_id` 欄位，而是透過 `entry_id` 關聯回 `journal_entries` 判斷歸屬，消除資料冗餘與跨表不同步風險。
- **外鍵防誤刪**：`delete_account` 執行前掃描 `journal_lines`，若有任何歷史分錄參照即阻擋刪除並提示改用停用。
- **雙重平衡鎖與防重複沖銷**：前後端皆檢查 `SUM(amount) == 0` 與帳戶啟用狀態；寫入時以 `LockService` 上鎖，沖銷前檢查是否已沖銷或本身即為沖銷單。

---

## 四、系統核心功能（F1～F5 + 遊戲化閉環）

- **F1｜帳戶地契管理**：五大類別即時篩選、新增、改名、軟停用／啟用，以及刪除時的後端外鍵保護攔截。
- **F2｜雙模式複式傳票登錄**：
  - **快速記帳**：填寫正數金額，依支出／收入／轉帳自動過濾科目下拉選單並即時預覽正負分錄。
  - **專業動態多分錄**：支援多列複雜拆帳（例如聚餐現金＋刷卡），即時計算加總，`≠ 0.00` 時以紅章攔截送出。
  - 成功記帳贈送 `+100` 虛擬遊戲金幣。
- **F3｜錯帳一鍵沖銷**：不可變帳本機制，自動產生正負相反傳票抵銷原帳，原傳票加上刪除線並隱藏沖銷按鈕。
- **F4｜跨表複合明細查詢**：展開 `journal_entries`、`journal_lines`、`accounts` 與 `account_types`，支援日期起迄、指定帳戶、摘要關鍵字篩選與四種排序。
- **F5｜財務視覺化報表**：整合 Chart.js 繪製月度支出甜甜圈圖與資產負債餘額長條圖，首頁即時計算總資產、總負債與個人淨值。
- **獨立大富翁樂園 ＆ 金幣百貨商店**：包含 3×3 環島棋盤、30 秒 delta-time 穩速接金幣（含離屏精靈快取）、3D 機會與命運翻牌，以及 **13 項商店兌換品**（4 款存摺書皮、3 組角色造型、2 枚尊榮印章、4 項單局增益／特效）。所有娛樂狀態僅存於前端記憶體，與真實會計資料表完全隔離。

---

## 五、實機畫面展示

### 1. 總覽頁前後對照（傳票 `#217` 沖銷 `#26` 修復漏記期初負債造成的 `$-800`）
| 沖銷前舊畫面（12/17，酒紅書皮：`總負債 $-800`） | 沖銷後最新畫面（墨綠書皮：`總負債 $1,700`） |
| :---: | :---: |
| ![沖銷前總覽](screenshots/overview_before_reversal.png) | ![沖銷後總覽](screenshots/overview_after_reversal.png) |

### 2. 跨表關聯明細與沖銷（`#217` 沖銷 `#26`，共 82 筆分錄）
![明細與沖銷](screenshots/ledger_reversal_217.png)

### 3. 帳戶地契管理（F1 CRUD 與外鍵保護）
![帳戶地契管理](screenshots/accounts_management.png)

---

## 六、檔案結構說明

```text
├── README.md                          # 專題技術手冊（本文件）
├── index.html                         # 完整前端單頁應用（復古存摺 UI、F1–F5、大富翁樂園與商店）
├── backend/
│   └── Code.gs                        # Google Apps Script 後端 API（doGet/doPost、防呆與 LockService）
├── database/
│   ├── schema.sql                     # MySQL 8.0+ / MariaDB 完整五表建表語法與餘額 VIEW
│   ├── queries_demo.sql               # Q1–Q3 示範 SQL 查詢（篩選、JOIN 自關聯、GROUP BY 彙總）
│   └── sample_account_types.csv       # 30 筆基礎會計類別範例資料（type_id 1–30）
├── docs/
│   ├── ERD.svg                        # 五表實體關聯圖（向量 SVG）
│   └── API_REFERENCE.md               # API 端點規格與前端主要函式索引
├── screenshots/                       # 系統實機截圖
├── .gitignore
└── LICENSE                            # MIT License
```

---

## 七、自行部署步驟（Google Sheets + Apps Script）

1. **建立資料庫試算表**：新增一份 Google 試算表，建立 5 個工作表分頁，並於第 1 列填入對應欄位名稱：
   - `account_types`：`type_id`, `name`, `normal_balance`（可匯入 `database/sample_account_types.csv`）
   - `users`：`user_id`, `username`, `password_hash`, `created_at`
   - `accounts`：`account_id`, `type_id`, `name`, `is_active`, `created_at`, `user_id`
   - `journal_entries`：`entry_id`, `entry_date`, `description`, `reversed_entry_id`, `created_at`, `user_id`
   - `journal_lines`：`line_id`, `entry_id`, `account_id`, `amount`
2. **設定後端 `Code.gs`（對應 `程式碼.gs`）**：在試算表點選「擴充功能 → Apps Script」，將 [`backend/Code.gs`](backend/Code.gs) 貼入 `程式碼.gs`。本專案採容器繫結寫法（`SpreadsheetApp.getActiveSpreadsheet()`），**不需手動填寫試算表 ID**；另可依需要確認 `FRONTEND_HTML_FILE`（預設為 `'記帳'`）是否與 HTML 檔名一致。
3. **部署為網頁應用程式**：點擊右上角「部署 → 新增部署作業」，類型選「網頁應用程式」、執行身分選「我」、誰可以存取選「所有人」，完成後複製產生的 `/exec` 網址。
4. **設定並託管前端 `index.html`**：
   - 在 Apps Script 新增 HTML 檔案命名為 `記帳`（或命名為 `index` 並將 `Code.gs` 的 `FRONTEND_HTML_FILE` 改為 `'index'`），貼入 `index.html` 且將 `API_URL` 換成剛剛複製的 `/exec` 網址，存檔後回到「管理部署作業 → 編輯 → **切換為新版本** → 部署」。
   - （替代方案）亦可直接將填好 `API_URL` 的 `index.html` 部署至 GitHub Pages 取得滿版網址。
5. **驗證**：使用 Chrome 無痕視窗開啟網址，先註冊一個新帳號，系統會自動建立 6 個預設帳戶，即可開始測試 F1～F5。

> **常見部署提醒**：修改 Apps Script 程式碼後，`/dev` 測試部署會立即套用最新程式，但正式 `/exec` 網址必須在「管理部署作業 → 編輯」明確切換為「**新版本**」才會生效。

---

## 八、已知限制與未來展望

- **資安驗證強化**：目前多使用者隔離由前端夾帶 `user_id` 與後端核對歸屬（無 Session Token），密碼為無鹽 SHA-256（`PASSWORD_SALT = ''`）且長度門檻為 4 碼；正式環境應改為後端簽發具時效性的 Session Token / JWT（搭配每組帳號獨立隨機鹽值與 bcrypt / Argon2 慢雜湊），並補上登入／註冊速率限制與欄位長度上限。
- **負債溢繳提醒**：借貸平衡只能保證帳目兩邊相等，無法自動攔截「未建立期初負債就先還款」造成的負債負餘額（本專案開發中即以傳票 `#217` 沖銷 `#26` 排除此問題），未來可新增負債帳戶溢繳警告機制。
- **資料庫遷移與功能擴充**：當交易筆數達數萬筆時，Google 試算表讀寫效能將成為瓶頸，後續可依 `database/schema.sql` 遷移至 MySQL 或 PostgreSQL，由資料庫引擎原生維護外鍵約束與交易 ACID，並擴充電子發票匯入與多幣別換算。

---

## 九、授權條款

本專案採用 [MIT License](LICENSE) 授權。
