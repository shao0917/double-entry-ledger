-- =====================================================================
-- 個人資產與複式記帳系統（大富翁 · 複式記帳帝國）
-- 關聯式資料庫建表語法（MySQL 8.0+ / MariaDB 10.6+，符合 3NF 正規化）
-- 備註：本專題線上展示版本以 Google 試算表對應此五張資料表結構。
-- =====================================================================

CREATE DATABASE IF NOT EXISTS double_entry_ledger
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE double_entry_ledger;

-- 1. 會員資料表（多使用者隔離基準）
CREATE TABLE users (
  user_id        INT AUTO_INCREMENT PRIMARY KEY,
  username       VARCHAR(64)  NOT NULL UNIQUE,
  password_hash  VARCHAR(255) NOT NULL,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- 2. 會計類別表（全站共用五大類：資產、負債、權益、收入、支出）
CREATE TABLE account_types (
  type_id         INT AUTO_INCREMENT PRIMARY KEY,
  name            VARCHAR(100) NOT NULL UNIQUE,
  normal_balance  ENUM('DEBIT', 'CREDIT') NOT NULL
) ENGINE=InnoDB;

-- 3. 帳戶地契表（各使用者獨立帳戶；is_active 支援軟停用）
CREATE TABLE accounts (
  account_id  INT AUTO_INCREMENT PRIMARY KEY,
  type_id     INT          NOT NULL,
  user_id     INT          NOT NULL,
  name        VARCHAR(100) NOT NULL,
  is_active   BOOLEAN      NOT NULL DEFAULT TRUE,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_accounts_type
    FOREIGN KEY (type_id) REFERENCES account_types(type_id)
    ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT fk_accounts_user
    FOREIGN KEY (user_id) REFERENCES users(user_id)
    ON UPDATE CASCADE ON DELETE RESTRICT,
  INDEX idx_accounts_user (user_id),
  INDEX idx_accounts_type (type_id)
) ENGINE=InnoDB;

-- 4. 傳票主檔（不可變帳本：透過 Self-FK reversed_entry_id 關聯沖銷單）
CREATE TABLE journal_entries (
  entry_id           INT AUTO_INCREMENT PRIMARY KEY,
  user_id            INT          NOT NULL,
  entry_date         DATE         NOT NULL,
  description        VARCHAR(255) NOT NULL,
  reversed_entry_id  INT          NULL UNIQUE,
  created_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_entries_user
    FOREIGN KEY (user_id) REFERENCES users(user_id)
    ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT fk_entries_reversed
    FOREIGN KEY (reversed_entry_id) REFERENCES journal_entries(entry_id)
    ON UPDATE CASCADE ON DELETE RESTRICT,
  INDEX idx_entries_user_date (user_id, entry_date)
) ENGINE=InnoDB;

-- 5. 借貸分錄明細表（3NF：不重複儲存 user_id，透過 entry_id 關聯歸屬）
-- 規則：借方為正數 (+)、貸方為負數 (-)，同一 entry_id 下 SUM(amount) = 0
CREATE TABLE journal_lines (
  line_id     INT AUTO_INCREMENT PRIMARY KEY,
  entry_id    INT            NOT NULL,
  account_id  INT            NOT NULL,
  amount      DECIMAL(12, 2) NOT NULL,
  CONSTRAINT chk_lines_nonzero CHECK (amount <> 0),
  CONSTRAINT fk_lines_entry
    FOREIGN KEY (entry_id) REFERENCES journal_entries(entry_id)
    ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT fk_lines_account
    FOREIGN KEY (account_id) REFERENCES accounts(account_id)
    ON UPDATE CASCADE ON DELETE RESTRICT,
  INDEX idx_lines_entry (entry_id),
  INDEX idx_lines_account (account_id)
) ENGINE=InnoDB;

-- 常用檢視表：即時計算各帳戶餘額（供 F5 資產負債總覽與報表使用）
CREATE OR REPLACE VIEW v_account_balances AS
SELECT
  a.user_id,
  a.account_id,
  a.name AS account_name,
  t.type_id,
  t.name AS type_name,
  t.normal_balance,
  a.is_active,
  COALESCE(SUM(l.amount), 0.00) AS raw_balance,
  CASE
    WHEN t.name LIKE '%負債%' THEN -COALESCE(SUM(l.amount), 0.00)
    ELSE COALESCE(SUM(l.amount), 0.00)
  END AS display_balance
FROM accounts a
JOIN account_types t ON a.type_id = t.type_id
LEFT JOIN journal_lines l ON a.account_id = l.account_id
GROUP BY a.user_id, a.account_id, a.name, t.type_id, t.name, t.normal_balance, a.is_active;
