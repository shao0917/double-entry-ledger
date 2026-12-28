/**
- 大富翁 · 複式記帳帝國 — Google Apps Script 全端後端 (程式碼.gs)
- 對應前端檔案名稱：記帳.html
- 對應試算表分頁：users, account_types, accounts, journal_entries, journal_lines
 */

const SHEET_NAMES = {
  USERS: 'users',
  ACCOUNT_TYPES: 'account_types',
  ACCOUNTS: 'accounts',
  ENTRIES: 'journal_entries',
  LINES: 'journal_lines'
};

// 若前端 HTML 檔案名稱改名，請同步修改這裡（不含 .html）
const FRONTEND_HTML_FILE = '記帳';

// 若你的舊版密碼有加自訂鹽值 (salt)，請填在這裡；沒有就維持空字串
const PASSWORD_SALT = '';

// ==================== 1. GET 入口：網頁畫面 / 讀取資料分流 ====================
function doGet(e) {
  try {
    const params = (e && e.parameter) ? e.parameter : {};
    const action = String(params.action || '').trim();

    // 沒帶 action 參數 → 直接回傳滿版前端網頁（記帳.html）
    if (!action) {
      return HtmlService.createHtmlOutputFromFile(FRONTEND_HTML_FILE)
        .setTitle('大富翁 · 複式記帳帝國')
        .addMetaTag('viewport', 'width=device-width, initial-scale=1')
        .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
    }

    // 讀取指定使用者的全部資料表
    if (action === 'getAll') {
      const userId = requireUserId_(params.user_id);
      const ss = getSpreadsheet_();
      const data = handleGetAll_(ss, userId);
      return jsonResponse_(Object.assign({ status: 'success' }, data));
    }

    return jsonError_('未知的查詢類型：' + action);
  } catch (err) {
    return jsonError_(err.message || String(err));
  }
}

// ==================== 2. POST 入口：會員驗證與帳本寫入 ====================
function doPost(e) {
  const lock = LockService.getScriptLock();
  let lockAcquired = false;

  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonError_('請求內容為空');
    }

    const payload = JSON.parse(e.postData.contents);
    const action = String(payload.action || '').trim();
    if (!action) {
      return jsonError_('缺少操作類型 (action)');
    }

    // 登入不需寫入鎖定，其他寫入操作一律上鎖避免並發覆蓋
    if (action !== 'login') {
      lock.waitLock(15000);
      lockAcquired = true;
    }

    const ss = getSpreadsheet_();

    switch (action) {
      case 'register':
        return jsonResponse_(handleRegister_(ss, payload));
      case 'login':
        return jsonResponse_(handleLogin_(ss, payload));
      case 'add_account':
        return jsonResponse_(handleAddAccount_(ss, payload));
      case 'edit_account':
        return jsonResponse_(handleEditAccount_(ss, payload));
      case 'toggle_account':
        return jsonResponse_(handleToggleAccount_(ss, payload));
      case 'delete_account':
        return jsonResponse_(handleDeleteAccount_(ss, payload));
      case 'add_entry':
        return jsonResponse_(handleAddEntry_(ss, payload));
      case 'reverse_entry':
        return jsonResponse_(handleReverseEntry_(ss, payload));
      default:
        return jsonError_('未知的操作類型：' + action);
    }
  } catch (err) {
    return jsonError_(err.message || String(err));
  } finally {
    if (lockAcquired) {
      try { lock.releaseLock(); } catch (ignore) {}
    }
  }
}

// ==================== 3. 核心業務邏輯 ====================

function handleGetAll_(ss, userId) {
  const typesSheet = getRequiredSheet_(ss, SHEET_NAMES.ACCOUNT_TYPES);
  const accSheet = getRequiredSheet_(ss, SHEET_NAMES.ACCOUNTS);
  const entrySheet = getRequiredSheet_(ss, SHEET_NAMES.ENTRIES);
  const lineSheet = getRequiredSheet_(ss, SHEET_NAMES.LINES);

  const accountTypes = readSheetAsObjects_(typesSheet);

  // 僅回傳該 user_id 的帳戶
  const allAccounts = readSheetAsObjects_(accSheet);
  const userAccounts = allAccounts.filter(function (a) {
    return String(a.user_id).trim() === userId;
  });

  // 僅回傳該 user_id 的傳票
  const allEntries = readSheetAsObjects_(entrySheet);
  const userEntries = allEntries.filter(function (en) {
    return String(en.user_id).trim() === userId;
  });

  const userEntryIdSet = {};
  userEntries.forEach(function (en) {
    userEntryIdSet[String(en.entry_id).trim()] = true;
  });

  // 僅回傳屬於該使用者傳票的分錄明細
  const allLines = readSheetAsObjects_(lineSheet);
  const userLines = allLines.filter(function (l) {
    return Boolean(userEntryIdSet[String(l.entry_id).trim()]);
  });

  return {
    account_types: accountTypes,
    accounts: userAccounts,
    journal_entries: userEntries,
    journal_lines: userLines
  };
}

function handleRegister_(ss, payload) {
  const username = String(payload.username || '').trim();
  const password = String(payload.password || '');

  if (!username || !password) {
    throw new Error('帳號與密碼不得為空');
  }
  if (password.length < 4) {
    throw new Error('密碼長度至少需要 4 碼');
  }

  const usersSheet = getRequiredSheet_(ss, SHEET_NAMES.USERS);
  const users = readSheetAsObjects_(usersSheet);

  const exists = users.some(function (u) {
    return String(u.username).trim() === username;
  });
  if (exists) {
    throw new Error('此帳號已被註冊，請改用其他帳號');
  }

  const newUserId = getNextId_(users, 'user_id');
  const nowStr = formatNow_();

  appendObjectRow_(
    usersSheet,
    {
      user_id: newUserId,
      username: username,
      password_hash: hashPassword_(password),
      created_at: nowStr
    },
    ['username', 'password_hash', 'created_at']
  );

  // 為新註冊帳號自動建立基礎預設帳戶
  seedDefaultAccountsForUser_(ss, newUserId);

  return {
    status: 'success',
    message: '註冊成功',
    user_id: newUserId,
    username: username
  };
}

function handleLogin_(ss, payload) {
  const username = String(payload.username || '').trim();
  const password = String(payload.password || '');

  if (!username || !password) {
    throw new Error('請輸入帳號與密碼');
  }

  const usersSheet = getRequiredSheet_(ss, SHEET_NAMES.USERS);
  const users = readSheetAsObjects_(usersSheet);

  const target = users.find(function (u) {
    return String(u.username).trim() === username;
  });
  if (!target) {
    throw new Error('帳號或密碼錯誤');
  }

  const inputHash = hashPassword_(password);
  const storedHash = String(target.password_hash || '').trim().toLowerCase();
  if (inputHash !== storedHash) {
    throw new Error('帳號或密碼錯誤');
  }

  return {
    status: 'success',
    message: '登入成功',
    user_id: target.user_id,
    username: String(target.username).trim()
  };
}

function handleAddAccount_(ss, payload) {
  const userId = requireUserId_(payload.user_id);
  const typeId = String(payload.type_id || '').trim();
  const name = String(payload.name || '').trim();

  if (!typeId || !name) {
    throw new Error('會計類別與帳戶名稱不得為空');
  }

  const typesSheet = getRequiredSheet_(ss, SHEET_NAMES.ACCOUNT_TYPES);
  const types = readSheetAsObjects_(typesSheet);
  const typeExists = types.some(function (t) {
    return String(t.type_id).trim() === typeId;
  });
  if (!typeExists) {
    throw new Error('無效的會計類別 (type_id: ' + typeId + ')');
  }

  const accSheet = getRequiredSheet_(ss, SHEET_NAMES.ACCOUNTS);
  const allAccounts = readSheetAsObjects_(accSheet);
  const newAccId = getNextId_(allAccounts, 'account_id');

  appendObjectRow_(
    accSheet,
    {
      account_id: newAccId,
      type_id: Number(typeId),
      name: name,
      is_active: true,
      created_at: formatNow_(),
      user_id: Number(userId)
    },
    ['name', 'created_at']
  );

  return {
    status: 'success',
    message: '新增帳戶成功',
    data: { account_id: newAccId }
  };
}

function handleEditAccount_(ss, payload) {
  const userId = requireUserId_(payload.user_id);
  const accountId = String(payload.account_id || '').trim();
  const newName = String(payload.name || '').trim();

  if (!accountId || !newName) {
    throw new Error('缺少帳戶編號或新帳戶名稱');
  }

  const accSheet = getRequiredSheet_(ss, SHEET_NAMES.ACCOUNTS);
  const meta = getHeaderMeta_(accSheet);
  const rowIndex = findRowIndexByKeys_(accSheet, meta, {
    account_id: accountId,
    user_id: userId
  });

  if (rowIndex === -1) {
    throw new Error('找不到此帳戶或無權限修改');
  }

  const nameCol = meta.indexMap['name'];
  if (!nameCol) throw new Error('accounts 表缺少 name 欄位');

  const cell = accSheet.getRange(rowIndex, nameCol);
  cell.setNumberFormat('@');
  cell.setValue(newName);

  return { status: 'success', message: '帳戶名稱已更新' };
}

function handleToggleAccount_(ss, payload) {
  const userId = requireUserId_(payload.user_id);
  const accountId = String(payload.account_id || '').trim();
  if (!accountId) {
    throw new Error('缺少帳戶編號 (account_id)');
  }

  const accSheet = getRequiredSheet_(ss, SHEET_NAMES.ACCOUNTS);
  const meta = getHeaderMeta_(accSheet);
  const rowIndex = findRowIndexByKeys_(accSheet, meta, {
    account_id: accountId,
    user_id: userId
  });

  if (rowIndex === -1) {
    throw new Error('找不到此帳戶或無權限操作');
  }

  const activeCol = meta.indexMap['is_active'];
  if (!activeCol) throw new Error('accounts 表缺少 is_active 欄位');

  const nextActive = normalizeBoolean_(payload.is_active);
  accSheet.getRange(rowIndex, activeCol).setValue(nextActive);

  return { status: 'success', message: nextActive ? '帳戶已啟用' : '帳戶已停用' };
}

function handleDeleteAccount_(ss, payload) {
  const userId = requireUserId_(payload.user_id);
  const accountId = String(payload.account_id || '').trim();
  if (!accountId) {
    throw new Error('缺少帳戶編號 (account_id)');
  }

  const accSheet = getRequiredSheet_(ss, SHEET_NAMES.ACCOUNTS);
  const meta = getHeaderMeta_(accSheet);
  const rowIndex = findRowIndexByKeys_(accSheet, meta, {
    account_id: accountId,
    user_id: userId
  });

  if (rowIndex === -1) {
    throw new Error('找不到此帳戶或無權限刪除');
  }

  // 外鍵關聯保護：檢查 journal_lines 是否已引用此 account_id
  const lineSheet = getRequiredSheet_(ss, SHEET_NAMES.LINES);
  const allLines = readSheetAsObjects_(lineSheet);
  const hasHistory = allLines.some(function (l) {
    return String(l.account_id).trim() === accountId;
  });

  if (hasHistory) {
    throw new Error('此帳戶已有歷史記帳分錄，依外鍵保護原則禁止刪除，請改用「停用」功能。');
  }

  accSheet.deleteRow(rowIndex);
  return { status: 'success', message: '帳戶已安全刪除' };
}

function handleAddEntry_(ss, payload) {
  const userId = requireUserId_(payload.user_id);
  const entryDate = String(payload.entry_date || '').trim();
  const description = String(payload.description || '').trim();
  const reqLines = payload.lines;

  if (!entryDate || !description) {
    throw new Error('交易日期與摘要不得為空');
  }
  if (!Array.isArray(reqLines) || reqLines.length < 2) {
    throw new Error('複式記帳至少需要兩筆分錄');
  }

  // 驗證帳戶歸屬與啟用狀態
  const accSheet = getRequiredSheet_(ss, SHEET_NAMES.ACCOUNTS);
  const userAccMap = {};
  readSheetAsObjects_(accSheet).forEach(function (a) {
    if (String(a.user_id).trim() === userId) {
      userAccMap[String(a.account_id).trim()] = a;
    }
  });

  let sum = 0;
  const cleanLines = reqLines.map(function (l) {
    const accId = String(l.account_id || '').trim();
    const amt = Number(l.amount);
    if (!accId || !userAccMap[accId]) {
      throw new Error('分錄包含無效或非本人的帳戶 (account_id: ' + accId + ')');
    }
    if (!isActiveFlag_(userAccMap[accId].is_active)) {
      throw new Error('帳戶「' + userAccMap[accId].name + '」已停用，無法入帳');
    }
    if (!isFinite(amt) || amt === 0) {
      throw new Error('分錄金額必須為非零數值');
    }
    sum += amt;
    return { account_id: Number(accId), amount: amt };
  });

  // 後端強制借貸平衡檢查
  if (Math.abs(sum) >= 0.001) {
    throw new Error('借貸不平衡（目前加總為 ' + sum.toFixed(2) + '），必須等於 0.00 才能入帳');
  }

  const entrySheet = getRequiredSheet_(ss, SHEET_NAMES.ENTRIES);
  const lineSheet = getRequiredSheet_(ss, SHEET_NAMES.LINES);

  const allEntries = readSheetAsObjects_(entrySheet);
  const newEntryId = getNextId_(allEntries, 'entry_id');

  appendObjectRow_(
    entrySheet,
    {
      entry_id: newEntryId,
      entry_date: entryDate,
      description: description,
      reversed_entry_id: '',
      created_at: formatNow_(),
      user_id: Number(userId)
    },
    ['entry_date', 'description', 'created_at']
  );

  const allLines = readSheetAsObjects_(lineSheet);
  let nextLineId = getNextId_(allLines, 'line_id');
  const rowsToInsert = cleanLines.map(function (l) {
    return {
      line_id: nextLineId++,
      entry_id: newEntryId,
      account_id: l.account_id,
      amount: l.amount
    };
  });
  appendObjectRowsBatch_(lineSheet, rowsToInsert, []);

  return {
    status: 'success',
    message: '記帳成功',
    data: { entry_id: newEntryId }
  };
}

function handleReverseEntry_(ss, payload) {
  const userId = requireUserId_(payload.user_id);
  const targetEntryId = String(payload.entry_id || '').trim();
  if (!targetEntryId) {
    throw new Error('缺少傳票編號 (entry_id)');
  }

  const entrySheet = getRequiredSheet_(ss, SHEET_NAMES.ENTRIES);
  const lineSheet = getRequiredSheet_(ss, SHEET_NAMES.LINES);

  const allEntries = readSheetAsObjects_(entrySheet);
  const targetEntry = allEntries.find(function (en) {
    return String(en.entry_id).trim() === targetEntryId && String(en.user_id).trim() === userId;
  });

  if (!targetEntry) {
    throw new Error('找不到此傳票或無權限沖銷');
  }
  if (String(targetEntry.reversed_entry_id || '').trim() !== '') {
    throw new Error('此筆本身即為沖銷傳票，不可再次沖銷');
  }

  const alreadyReversed = allEntries.some(function (en) {
    return String(en.reversed_entry_id || '').trim() === targetEntryId;
  });
  if (alreadyReversed) {
    throw new Error('傳票 #' + targetEntryId + ' 已經沖銷過，禁止重複沖銷');
  }

  const allLines = readSheetAsObjects_(lineSheet);
  const origLines = allLines.filter(function (l) {
    return String(l.entry_id).trim() === targetEntryId;
  });
  if (origLines.length < 2) {
    throw new Error('找不到原傳票的分錄明細，無法執行沖銷');
  }

  const newEntryId = getNextId_(allEntries, 'entry_id');
  const todayStr = Utilities.formatDate(new Date(), getTimeZone_(), 'yyyy-MM-dd');
  const revDesc = '沖銷傳票#' + targetEntryId + ' (' + String(targetEntry.description || '') + ')';

  appendObjectRow_(
    entrySheet,
    {
      entry_id: newEntryId,
      entry_date: todayStr,
      description: revDesc,
      reversed_entry_id: Number(targetEntryId),
      created_at: formatNow_(),
      user_id: Number(userId)
    },
    ['entry_date', 'description', 'created_at']
  );

  let nextLineId = getNextId_(allLines, 'line_id');
  const reversedRows = origLines.map(function (l) {
    return {
      line_id: nextLineId++,
      entry_id: newEntryId,
      account_id: Number(l.account_id),
      amount: -Number(l.amount)
    };
  });
  appendObjectRowsBatch_(lineSheet, reversedRows, []);

  return {
    status: 'success',
    message: '沖銷成功',
    data: { entry_id: newEntryId }
  };
}

// ==================== 4. 新用戶預設帳戶初始化 ====================

function seedDefaultAccountsForUser_(ss, userId) {
  const typesSheet = getRequiredSheet_(ss, SHEET_NAMES.ACCOUNT_TYPES);
  const accSheet = getRequiredSheet_(ss, SHEET_NAMES.ACCOUNTS);

  const types = readSheetAsObjects_(typesSheet);
  if (!types.length) return;

  function pickTypeId(keywords, fallbackIdx) {
    for (var i = 0; i < keywords.length; i++) {
      var found = types.find(function (t) {
        return String(t.name || '').indexOf(keywords[i]) !== -1;
      });
      if (found) return Number(found.type_id);
    }
    return Number(types[Math.min(fallbackIdx, types.length - 1)].type_id);
  }

  const allAccounts = readSheetAsObjects_(accSheet);
  let nextId = getNextId_(allAccounts, 'account_id');
  const nowStr = formatNow_();

  const defaults = [
    { type_id: pickTypeId(['現金', '資產'], 0), name: '隨身現金錢包' },
    { type_id: pickTypeId(['銀行', '活存', '資產'], 0), name: '銀行活存帳戶' },
    { type_id: pickTypeId(['信用卡', '負債'], 1), name: '信用卡應付款' },
    { type_id: pickTypeId(['權益', '淨值'], 2), name: '期初資產餘額' },
    { type_id: pickTypeId(['薪資', '收入'], 3), name: '薪資與零用收入' },
    { type_id: pickTypeId(['餐飲', '伙食', '支出'], 4), name: '日常三餐與外食' }
  ];

  const rows = defaults.map(function (d) {
    return {
      account_id: nextId++,
      type_id: d.type_id,
      name: d.name,
      is_active: true,
      created_at: nowStr,
      user_id: Number(userId)
    };
  });

  appendObjectRowsBatch_(accSheet, rows, ['name', 'created_at']);
}

// ==================== 5. 試算表與通用工具函式 ====================

function getSpreadsheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    throw new Error('找不到綁定的試算表，請確認此專案是從 Google 試算表的「擴充功能 → Apps Script」開啟。');
  }
  return ss;
}

function getRequiredSheet_(ss, name) {
  const sheet = ss.getSheetByName(name);
  if (!sheet) {
    throw new Error('試算表缺少必要工作表：' + name);
  }
  return sheet;
}

function getTimeZone_() {
  return Session.getScriptTimeZone() || 'Asia/Taipei';
}

function formatNow_() {
  return Utilities.formatDate(new Date(), getTimeZone_(), 'yyyy-MM-dd HH:mm:ss');
}

function requireUserId_(val) {
  const uid = String(val === undefined || val === null ? '' : val).trim();
  if (!uid) {
    throw new Error('缺少有效的使用者識別碼 (user_id)');
  }
  return uid;
}

function hashPassword_(password) {
  const rawBytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(password) + PASSWORD_SALT,
    Utilities.Charset.UTF_8
  );
  return rawBytes
    .map(function (b) {
      const v = b < 0 ? b + 256 : b;
      return ('0' + v.toString(16)).slice(-2);
    })
    .join('');
}

function normalizeBoolean_(val) {
  if (typeof val === 'boolean') return val;
  const s = String(val || '').trim().toUpperCase();
  return s === 'TRUE' || s === '1';
}

function isActiveFlag_(val) {
  if (val === false || val === 0) return false;
  return String(val === undefined || val === null ? 'TRUE' : val).trim().toUpperCase() !== 'FALSE';
}

function getHeaderMeta_(sheet) {
  const lastCol = sheet.getLastColumn();
  if (lastCol === 0) throw new Error('工作表「' + sheet.getName() + '」尚未建立標題列');
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) {
    return String(h || '').trim();
  });
  const indexMap = {};
  headers.forEach(function (h, idx) {
    if (h) indexMap[h] = idx + 1; // 1-based column index
  });
  return { headers: headers, indexMap: indexMap };
}

function readSheetAsObjects_(sheet) {
  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (lastRow < 2 || lastCol === 0) return [];

  const values = sheet.getRange(1, 1, lastRow, lastCol).getValues();
  const headers = values[0].map(function (h) { return String(h || '').trim(); });
  const tz = getTimeZone_();
  const result = [];

  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    var isEmpty = row.every(function (v) { return v === '' || v === null || v === undefined; });
    if (isEmpty) continue;

    var obj = {};
    for (var c = 0; c < headers.length; c++) {
      var key = headers[c];
      if (!key) continue;
      var val = row[c];
      if (val instanceof Date) {
        val = (key === 'entry_date')
          ? Utilities.formatDate(val, tz, 'yyyy-MM-dd')
          : Utilities.formatDate(val, tz, 'yyyy-MM-dd HH:mm:ss');
      }
      obj[key] = val;
    }
    result.push(obj);
  }
  return result;
}

function findRowIndexByKeys_(sheet, meta, keyValueMap) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return -1;

  const data = sheet.getRange(2, 1, lastRow - 1, meta.headers.length).getValues();
  const keys = Object.keys(keyValueMap);

  for (var i = 0; i < data.length; i++) {
    var matched = true;
    for (var k = 0; k < keys.length; k++) {
      var colName = keys[k];
      var colIdx = meta.indexMap[colName];
      if (!colIdx) {
        matched = false;
        break;
      }
      if (String(data[i][colIdx - 1]).trim() !== String(keyValueMap[colName]).trim()) {
        matched = false;
        break;  
      }
    }
    if (matched) return i + 2; // 1-based sheet row index
  }
  return -1;
}

function getNextId_(records, idField) {
  let maxId = 0;
  records.forEach(function (r) {
    const n = Number(r[idField]);
    if (isFinite(n) && n > maxId) maxId = n;
  });
  return maxId + 1;
}

function appendObjectRow_(sheet, obj, textColumns) {
  appendObjectRowsBatch_(sheet, [obj], textColumns);
}

function appendObjectRowsBatch_(sheet, objList, textColumns) {
  if (!objList || !objList.length) return;
  const meta = getHeaderMeta_(sheet);
  const startRow = sheet.getLastRow() + 1;
  const textSet = {};
  (textColumns || []).forEach(function (c) { textSet[c] = true; });

  const matrix = objList.map(function (obj) {
    return meta.headers.map(function (h) {
      return obj.hasOwnProperty(h) ? obj[h] : '';
    });
  });

  // 先把需要保留原字串格式的欄位設為純文字 (@)，再寫入值
  meta.headers.forEach(function (h, colZeroIdx) {
    if (textSet[h]) {
      sheet.getRange(startRow, colZeroIdx + 1, objList.length, 1).setNumberFormat('@');
    }
  });

  sheet.getRange(startRow, 1, objList.length, meta.headers.length).setValues(matrix);
}

function jsonResponse_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function jsonError_(message) {
  return jsonResponse_({
    status: 'error',
    message: message || '發生未知錯誤'
  });
}
