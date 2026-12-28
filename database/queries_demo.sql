-- =====================================================================
-- 重要 SQL 查詢範例（對應專案規畫表 Q1～Q3 與系統功能 F2～F5）
-- =====================================================================

-- Q1：多條件與關鍵字交易明細篩選（F4）
SELECT
  e.entry_id,
  e.entry_date,
  e.description,
  a.name AS account_name,
  l.amount
FROM journal_entries e
JOIN journal_lines l ON e.entry_id = l.entry_id
JOIN accounts a ON l.account_id = a.account_id
WHERE e.user_id = 34
  AND e.entry_date BETWEEN '2026-10-01' AND '2026-12-31'
  AND e.description LIKE '%午餐%'
ORDER BY e.entry_date DESC, e.entry_id DESC;

-- Q2：跨四表 JOIN 並以自關聯 LEFT JOIN 標示沖銷狀態（F3 / F4）
SELECT
  e.entry_id,
  e.entry_date,
  e.description,
  t.name AS type_name,
  a.name AS account_name,
  l.amount,
  e.reversed_entry_id AS reverses_target,
  rev.entry_id AS reversed_by_entry_id
FROM journal_entries e
JOIN journal_lines l ON e.entry_id = l.entry_id
JOIN accounts a ON l.account_id = a.account_id
JOIN account_types t ON a.type_id = t.type_id
LEFT JOIN journal_entries rev ON rev.reversed_entry_id = e.entry_id
WHERE e.user_id = 34
ORDER BY e.entry_id DESC, l.line_id ASC;

-- Q3-A：即時總資產、總負債與個人淨值彙總（F5 首頁 KPI）
SELECT
  user_id,
  SUM(CASE WHEN type_name LIKE '%資產%' THEN raw_balance ELSE 0 END) AS total_assets,
  SUM(CASE WHEN type_name LIKE '%負債%' THEN -raw_balance ELSE 0 END) AS total_liabilities,
  SUM(CASE WHEN type_name LIKE '%資產%' THEN raw_balance ELSE 0 END)
    - SUM(CASE WHEN type_name LIKE '%負債%' THEN -raw_balance ELSE 0 END) AS net_worth
FROM v_account_balances
WHERE user_id = 34
GROUP BY user_id;

-- Q3-B：指定月份各類支出筆數、總額與佔比（F5 月度支出甜甜圈圖）
SELECT
  t.name AS expense_category,
  COUNT(*) AS line_count,
  SUM(l.amount) AS total_expense,
  ROUND(
    SUM(l.amount) * 100.0 / NULLIF(SUM(SUM(l.amount)) OVER (), 0),
    2
  ) AS pct_share
FROM journal_lines l
JOIN journal_entries e ON l.entry_id = e.entry_id
JOIN accounts a ON l.account_id = a.account_id
JOIN account_types t ON a.type_id = t.type_id
WHERE e.user_id = 34
  AND t.name LIKE '%支出%'
  AND DATE_FORMAT(e.entry_date, '%Y-%m') = '2026-10'
GROUP BY t.name
ORDER BY total_expense DESC;

-- 稽核驗證：檢查是否有任何不平衡的傳票（理想結果應為 0 列）
SELECT entry_id, SUM(amount) AS balance_sum
FROM journal_lines
GROUP BY entry_id
HAVING ABS(SUM(amount)) >= 0.001;
