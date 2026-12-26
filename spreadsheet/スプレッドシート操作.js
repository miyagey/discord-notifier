// ==================================================
// 【スプレッドシート操作】
// イベントマスター・申し込み管理シートのデータ読み書き・クエリ処理
// ==================================================
// ==================================================
// 【シート列インデックス定義（データアクセス層内部に隠蔽）】
// ==================================================

/** 「イベントマスター」シートの列インデックス（0始まり） */
const MASTER_COL = {
  ID: 0,                 // A列: イベントID
  BRAND: 1,              // B列: ブランド名
  EVENT_NAME: 2,         // C列: イベント名
  START_DATE: 3,         // D列: 開始日
  END_DATE: 4,           // E列: 終了日
  LOCATION: 5,           // F列: 会場
  SUMMARY: 6,            // G列: イベント概要
  CAL_ID: 7,             // H列: カレンダー登録ID
  STATUS: 8,             // I列: ステータス (数式)
  DISCORD_CHANNEL_ID: 9  // J列: Discord チャンネルID
};

/** 「申し込み管理」シートの列インデックス（0始まり） */
const APPLY_COL = {
  APPLY_ID: 0,       // A列: 申し込みID
  EVENT_ID: 1,       // B列: イベントID
  BRAND: 2,          // C列: ブランド名
  EVENT_NAME: 3,     // D列: イベント名
  APPLY_NAME: 4,     // E列: 受付区分/申し込み名称
  START_DATE: 5,     // F列: 申込開始日時
  END_DATE: 6,       // G列: 申込締切日時
  APPLY_METHOD: 7,   // H列: 申込方法
  RESULT_DATE: 8,    // I列: 当落発表日時
  PAY_END_DATE: 9,   // J列: 入金締切日時
  STATUS: 10         // K列: ステータス
};

/**
 * スプレッドシート操作サービスオブジェクト（SheetService）
 */
const SheetService = {

  // ==================================================
  // 1. 公開データ取得 API（Webアプリ & 定期通知バッチ）
  // ==================================================

  /**
   * イベントマスターシートからWebアプリ用のイベント一覧オブジェクト配列を生成
   * @param {GoogleAppsScript.Spreadsheet.Sheet} masterSheet 
   * @returns {Array<Object>}
   */
  fetchEvents(masterSheet) {
    const sheet = masterSheet || this.getMasterSheet();
    if (!sheet) return [];

    const data = sheet.getDataRange().getValues();
    if (data.length <= 1) return [];

    const events = [];
    for (let i = 1; i < data.length; i++) {
      const row = data[i];
      const id = String(row[MASTER_COL.ID] || '').trim();
      if (!id) continue;

      const startDateRaw = row[MASTER_COL.START_DATE];
      const endDateRaw = row[MASTER_COL.END_DATE];
      const sheetStatus = String(row[MASTER_COL.STATUS] || '').trim();

      const startDate = startDateRaw ? formatDateJST(startDateRaw, 'yyyy-MM-dd') : '';
      const endDate = endDateRaw ? formatDateJST(endDateRaw, 'yyyy-MM-dd') : startDate;
      const status = calculateEventStatus(startDateRaw, endDateRaw, sheetStatus);

      events.push({
        id: id,
        brand: String(row[MASTER_COL.BRAND] || '').trim(),
        eventName: String(row[MASTER_COL.EVENT_NAME] || '').trim(),
        startDate: startDate,
        endDate: endDate,
        location: String(row[MASTER_COL.LOCATION] || '').trim(),
        description: String(row[MASTER_COL.SUMMARY] || '').trim(),
        calendarEventId: String(row[MASTER_COL.CAL_ID] || '').trim(),
        status: status,
        discordChannelId: String(row[MASTER_COL.DISCORD_CHANNEL_ID] || '').trim()
      });
    }

    return events;
  },

  /**
   * 申し込み管理シートからWebアプリ用の申し込み一覧オブジェクト配列を生成
   * @param {GoogleAppsScript.Spreadsheet.Sheet} applySheet 
   * @param {Array<Object>} events 
   * @returns {Array<Object>}
   */
  fetchApplications(applySheet, events) {
    const sheet = applySheet || this.getApplySheet();
    if (!sheet) return [];

    const data = sheet.getDataRange().getValues();
    if (data.length <= 1) return [];

    const eventMap = {};
    (events || this.fetchEvents()).forEach(ev => { eventMap[ev.id] = ev; });

    const applications = [];
    for (let i = 1; i < data.length; i++) {
      const row = data[i];
      const applyId = String(row[APPLY_COL.APPLY_ID] || '').trim();
      if (!applyId) continue;

      const eventId = String(row[APPLY_COL.EVENT_ID] || '').trim();
      const parentEvent = eventMap[eventId] || null;

      const brand = String(row[APPLY_COL.BRAND] || (parentEvent ? parentEvent.brand : '')).trim();
      const eventName = String(row[APPLY_COL.EVENT_NAME] || (parentEvent ? parentEvent.eventName : '')).trim();

      const startRaw = row[APPLY_COL.START_DATE];
      const endRaw = row[APPLY_COL.END_DATE];
      const resultRaw = row[APPLY_COL.RESULT_DATE];
      const payEndRaw = row[APPLY_COL.PAY_END_DATE];
      const sheetStatus = String(row[APPLY_COL.STATUS] || '').trim();

      const calculatedStatus = calculateApplicationStatus(
        startRaw, endRaw, resultRaw, payEndRaw, sheetStatus
      );

      applications.push({
        id: applyId,
        eventId: eventId,
        brand: brand,
        eventName: eventName,
        applyName: String(row[APPLY_COL.APPLY_NAME] || '').trim(),
        startDatetime: startRaw ? formatDateJST(startRaw, 'yyyy-MM-dd HH:mm') : '',
        endDatetime: endRaw ? formatDateJST(endRaw, 'yyyy-MM-dd HH:mm') : '',
        resultDatetime: resultRaw ? formatDateJST(resultRaw, 'yyyy-MM-dd HH:mm') : '',
        payEndDatetime: payEndRaw ? formatDateJST(payEndRaw, 'yyyy-MM-dd HH:mm') : '',
        method: String(row[APPLY_COL.APPLY_METHOD] || '').trim(),
        status: calculatedStatus,
        parentEvent: parentEvent ? {
          startDate: parentEvent.startDate,
          endDate: parentEvent.endDate,
          location: parentEvent.location,
          status: parentEvent.status
        } : null
      });
    }

    return applications;
  },

  /**
   * 本日締切の通常申込アイテム（先着・リセール以外）を抽出
   * @param {Date} [baseDate=new Date()] - 基準日時（省略時は現在日時）
   * @returns {ApplicationDto[]}
   */
  fetchDeadlineApplyItems(baseDate = new Date()) {
    const applyData = this.getApplyData();
    if (applyData.length <= 1) return [];

    return applyData
      .slice(1)
      .map(row => this.extractApplyFilterItem(row))
      .filter(item => isDeadlineRemindTarget(item, baseDate))
      .map(item => ({
        id: item.id,
        eventId: item.eventId,
        brand: item.brand,
        eventName: item.eventName,
        applyName: item.applyName,
        endDatetime: formatDateJST(item.endDate, "yyyy-MM-dd HH:mm"),
        method: item.method
      }));
  },

  /**
   * 翌日開始の先着受付アイテムを抽出
   * @param {Date} [baseDate=new Date()] - 基準日時（省略時は現在日時）
   * @returns {ApplicationDto[]}
   */
  fetchFirstComeApplyItems(baseDate = new Date()) {
    const applyData = this.getApplyData();
    if (applyData.length <= 1) return [];

    return applyData
      .slice(1)
      .map(row => this.extractApplyFilterItem(row))
      .filter(item => isFirstComeRemindTarget(item, baseDate))
      .map(item => ({
        id: item.id,
        eventId: item.eventId,
        brand: item.brand,
        eventName: item.eventName,
        applyName: item.applyName,
        startDatetime: formatDateJST(item.startDate, "yyyy-MM-dd HH:mm"),
        method: item.method
      }));
  },

  /**
   * 現在受付期間中のリセールアイテムを抽出
   * @param {Date} [baseDate=new Date()] - 基準日時（省略時は現在日時）
   * @returns {ApplicationDto[]}
   */
  fetchResaleApplyItems(baseDate = new Date()) {
    const applyData = this.getApplyData();
    if (applyData.length <= 1) return [];

    return applyData
      .slice(1)
      .map(row => this.extractApplyFilterItem(row))
      .filter(item => isResaleRemindTarget(item, baseDate))
      .map(item => ({
        id: item.id,
        eventId: item.eventId,
        brand: item.brand,
        eventName: item.eventName,
        applyName: item.applyName,
        endDatetime: formatDateJST(item.endDate, "yyyy-MM-dd HH:mm"),
        method: item.method
      }));
  },

  /**
   * 本日締切の入金アイテムを抽出
   * @param {Date} [baseDate=new Date()] - 基準日時（省略時は現在日時）
   * @returns {ApplicationDto[]}
   */
  fetchPaymentApplyItems(baseDate = new Date()) {
    const applyData = this.getApplyData();
    if (applyData.length <= 1) return [];

    return applyData
      .slice(1)
      .map(row => this.extractApplyFilterItem(row))
      .filter(item => isPaymentRemindTarget(item, baseDate))
      .map(item => ({
        id: item.id,
        eventId: item.eventId,
        brand: item.brand,
        eventName: item.eventName,
        applyName: item.applyName,
        payEndDatetime: formatDateJST(item.payEndDate, "yyyy-MM-dd HH:mm"),
        method: item.method
      }));
  },

  /**
   * カレンダー未登録のイベントマスター行を取得
   * @returns {EventDto[]}
   */
  fetchUnregisteredCalendarEvents() {
    const masterSheet = this.getMasterSheet();
    if (!masterSheet) return [];

    const data = masterSheet.getDataRange().getValues();
    if (data.length <= 1) return [];

    return data
      .slice(1)
      .map((row, idx) => ({
        rowIndex: idx + 2, // 1始まりの行番号（ヘッダー行を除外しているため +2）
        calendarEventId: row[MASTER_COL.CAL_ID],
        brand: String(row[MASTER_COL.BRAND] || '').trim(),
        eventName: String(row[MASTER_COL.EVENT_NAME] || '').trim(),
        startDate: row[MASTER_COL.START_DATE],
        endDate: row[MASTER_COL.END_DATE],
        location: String(row[MASTER_COL.LOCATION] || '').trim(),
        description: String(row[MASTER_COL.SUMMARY] || '').trim()
      }))
      .filter(item => isUnregisteredCalendarEvent(item))
      .map(item => {
        const startDateStr = formatDateJST(item.startDate, 'yyyy-MM-dd');
        const endDateStr = item.endDate ? formatDateJST(item.endDate, 'yyyy-MM-dd') : startDateStr;
        return {
          rowIndex: item.rowIndex,
          brand: item.brand,
          eventName: item.eventName,
          startDate: startDateStr,
          endDate: endDateStr,
          location: item.location,
          description: item.description
        };
      });
  },

  // ==================================================
  // 2. 公開データ登録・更新 API（Webアプリ & 外部リソース書き戻し）
  // ==================================================

  /**
   * イベントマスターの指定行にカレンダーIDを保存する
   * @param {number} rowIndex - 1始まりの行番号
   * @param {string} calId - カレンダーイベントID
   */
  updateMasterCalendarId(rowIndex, calId) {
    const masterSheet = this.getMasterSheet();
    if (masterSheet && rowIndex > 1) {
      masterSheet.getRange(rowIndex, MASTER_COL.CAL_ID + 1).setValue(calId);
    }
  },

  /**
   * イベントマスターのイベントIDを指定してカレンダーIDを書き戻し更新する
   * @param {string} eventId - イベントID (EV-xxx)
   * @param {string} calId - カレンダーイベントID
   * @returns {boolean} 更新に成功した場合は true
   */
  updateCalendarEventId(eventId, calId) {
    if (!eventId || !calId) return false;
    const sheet = this.getMasterSheet();
    if (!sheet) return false;

    const values = sheet.getDataRange().getValues();
    for (let i = 1; i < values.length; i++) {
      if (String(values[i][MASTER_COL.ID]).trim() === String(eventId).trim()) {
        sheet.getRange(i + 1, MASTER_COL.CAL_ID + 1).setValue(calId);
        Logger.log(`イベント ${eventId} にカレンダーID (${calId}) を書き戻しました。`);
        return true;
      }
    }
    return false;
  },

  /**
   * イベントマスターの Discord チャンネルIDを書き戻し更新する
   * @param {string} eventId - イベントID (EV-xxx)
   * @param {string} discordChannelId - Discord チャンネルID
   * @returns {boolean} 更新に成功した場合は true
   */
  updateDiscordChannelId(eventId, discordChannelId) {
    if (!eventId || !discordChannelId) return false;
    const sheet = this.getMasterSheet();
    if (!sheet) return false;

    const values = sheet.getDataRange().getValues();
    for (let i = 1; i < values.length; i++) {
      if (String(values[i][MASTER_COL.ID]).trim() === String(eventId).trim()) {
        sheet.getRange(i + 1, MASTER_COL.DISCORD_CHANNEL_ID + 1).setValue(discordChannelId);
        Logger.log(`イベント ${eventId} に Discord チャンネルID (${discordChannelId}) を書き戻しました。`);
        return true;
      }
    }
    return false;
  },

  /**
   * イベントの新規追記（採番・数式設定含む）
   * @param {EventDto} data - イベントDTO
   * @param {string} [calId] - 連携カレンダーID
   * @returns {string} 発行されたイベントID (EV-xxx)
   */
  insertEvent(data, calId) {
    const sheet = this.getMasterSheet();
    if (!sheet) throw new Error("「イベントマスター」シートが見つかりません。");

    const values = sheet.getDataRange().getValues();
    const eventId = this.generateNextId(values, MASTER_COL.ID, 'EV');
    const nextRow = sheet.getLastRow() + 1;

    const masterIfsFormula = `=IFS(
      ISBLANK(D${nextRow}), "未設定",
      TODAY() < INT(D${nextRow}), "開催前",
      TODAY() <= INT(IF(ISBLANK(E${nextRow}), D${nextRow}, E${nextRow})), "開催期間",
      TRUE, "開催終了"
    )`;

    const startDate = data.startDate || '';
    const endDate = data.endDate || startDate;
    const eventName = data.eventName || '';
    const description = data.description || '';

    sheet.appendRow([
      eventId,
      data.brand || '',
      eventName,
      startDate,
      endDate,
      data.location || '',
      description,
      calId || '',
      masterIfsFormula,
      data.discordChannelId || ''
    ]);

    return eventId;
  },

  /**
   * イベント行の更新
   * @param {EventDto} data - イベントDTO
   */
  updateEventRow(data) {
    const masterSheet = this.getMasterSheet();
    if (!masterSheet) throw new Error("「イベントマスター」シートが見つかりません。");

    const values = masterSheet.getDataRange().getValues();
    let targetRow = -1;

    for (let i = 1; i < values.length; i++) {
      if (String(values[i][MASTER_COL.ID]) === String(data.id)) {
        targetRow = i + 1;
        break;
      }
    }

    if (targetRow === -1) {
      throw new Error(`イベントID「${data.id}」の行が見つかりません。`);
    }

    const startDate = data.startDate || '';
    const endDate = data.endDate || startDate;
    const eventName = data.eventName || '';
    const description = data.description || '';

    masterSheet.getRange(targetRow, MASTER_COL.BRAND + 1).setValue(data.brand || '');
    masterSheet.getRange(targetRow, MASTER_COL.EVENT_NAME + 1).setValue(eventName);
    masterSheet.getRange(targetRow, MASTER_COL.START_DATE + 1).setValue(startDate);
    masterSheet.getRange(targetRow, MASTER_COL.END_DATE + 1).setValue(endDate);
    masterSheet.getRange(targetRow, MASTER_COL.LOCATION + 1).setValue(data.location || '');
    masterSheet.getRange(targetRow, MASTER_COL.SUMMARY + 1).setValue(description);

    // 申し込み管理シート側のブランド・イベント名も同期更新
    const applySheet = this.getApplySheet();
    if (applySheet) {
      const applyValues = applySheet.getDataRange().getValues();
      for (let j = 1; j < applyValues.length; j++) {
        if (String(applyValues[j][APPLY_COL.EVENT_ID]) === String(data.id)) {
          applySheet.getRange(j + 1, APPLY_COL.BRAND + 1).setValue(data.brand || '');
          applySheet.getRange(j + 1, APPLY_COL.EVENT_NAME + 1).setValue(data.eventName || '');
        }
      }
    }
  },

  /**
   * 申し込み情報の新規追記
   * @param {ApplicationDto} data - 申込DTO
   * @returns {string} 発行された申し込みID (AP-xxx)
   */
  insertApplication(data) {
    const applySheet = this.getApplySheet();
    if (!applySheet) throw new Error("「申し込み管理」シートが見つかりません。");

    let eventId = data.eventId || '';
    let brand = data.brand || '';
    let eventName = data.eventName || '';

    // イベントマスターから補完
    if (eventId && (!brand || !eventName)) {
      const masterSheet = this.getMasterSheet();
      if (masterSheet) {
        const mValues = masterSheet.getDataRange().getValues();
        for (let i = 1; i < mValues.length; i++) {
          if (String(mValues[i][MASTER_COL.ID]) === eventId) {
            brand = brand || String(mValues[i][MASTER_COL.BRAND] || '');
            eventName = eventName || String(mValues[i][MASTER_COL.EVENT_NAME] || '');
            break;
          }
        }
      }
    }

    const values = applySheet.getDataRange().getValues();
    const applyId = this.generateNextId(values, APPLY_COL.APPLY_ID, 'AP');
    const nextRow = applySheet.getLastRow() + 1;

    const ifsFormula = `=IFS(
      AND(NOT(ISBLANK(F${nextRow})), NOW() < F${nextRow}), "開始前",
      AND(NOT(ISBLANK(G${nextRow})), NOW() <= G${nextRow}), "受付期間",
      AND(NOT(ISBLANK(I${nextRow})), NOW() < I${nextRow}), "抽選終了・当落確認前",
      AND(NOT(ISBLANK(J${nextRow})), NOW() <= J${nextRow}), "当落確認・入金期間",
      TRUE, "期間終了"
    )`;

    applySheet.appendRow([
      applyId,
      eventId,
      brand,
      eventName,
      data.applyName,
      data.startDatetime || '',
      data.endDatetime || '',
      data.method || '',
      data.resultDatetime || '',
      data.payEndDatetime || '',
      ifsFormula
    ]);

    return applyId;
  },

  /**
   * 申し込み行の更新
   * @param {ApplicationDto} data - 申込DTO
   */
  updateApplicationRow(data) {
    const applySheet = this.getApplySheet();
    if (!applySheet) throw new Error("「申し込み管理」シートが見つかりません。");

    const values = applySheet.getDataRange().getValues();
    let targetRow = -1;

    for (let i = 1; i < values.length; i++) {
      if (String(values[i][APPLY_COL.APPLY_ID]) === String(data.id)) {
        targetRow = i + 1;
        break;
      }
    }

    if (targetRow === -1) {
      throw new Error(`申し込みID「${data.id}」の行が見つかりません。`);
    }

    let brand = data.brand || '';
    let eventName = data.eventName || '';

    if (data.eventId && (!brand || !eventName)) {
      const masterSheet = this.getMasterSheet();
      if (masterSheet) {
        const mValues = masterSheet.getDataRange().getValues();
        for (let i = 1; i < mValues.length; i++) {
          if (String(mValues[i][MASTER_COL.ID]) === String(data.eventId)) {
            brand = brand || String(mValues[i][MASTER_COL.BRAND] || '');
            eventName = eventName || String(mValues[i][MASTER_COL.EVENT_NAME] || '');
            break;
          }
        }
      }
    }

    applySheet.getRange(targetRow, APPLY_COL.EVENT_ID + 1).setValue(data.eventId || '');
    if (brand) applySheet.getRange(targetRow, APPLY_COL.BRAND + 1).setValue(brand);
    if (eventName) applySheet.getRange(targetRow, APPLY_COL.EVENT_NAME + 1).setValue(eventName);
    applySheet.getRange(targetRow, APPLY_COL.APPLY_NAME + 1).setValue(data.applyName || '');
    applySheet.getRange(targetRow, APPLY_COL.START_DATE + 1).setValue(data.startDatetime || '');
    applySheet.getRange(targetRow, APPLY_COL.END_DATE + 1).setValue(data.endDatetime || '');
    applySheet.getRange(targetRow, APPLY_COL.APPLY_METHOD + 1).setValue(data.method || '');
    applySheet.getRange(targetRow, APPLY_COL.RESULT_DATE + 1).setValue(data.resultDatetime || '');
    applySheet.getRange(targetRow, APPLY_COL.PAY_END_DATE + 1).setValue(data.payEndDatetime || '');
  },

  // ==================================================
  // 3. データアクセス内部ヘルパー・シート取得・マッピング
  // ==================================================

  /**
   * 共通スプレッドシートオブジェクトを取得
   * @returns {GoogleAppsScript.Spreadsheet.Spreadsheet|null}
   */
  getSpreadsheet() {
    try {
      if (COMMON_SHEET_URL) {
        return SpreadsheetApp.openByUrl(COMMON_SHEET_URL);
      }
      return SpreadsheetApp.getActiveSpreadsheet();
    } catch (e) {
      logError("SheetService.getSpreadsheet", e);
      return null;
    }
  },

  /**
   * 「イベントマスター」シートを取得
   * @returns {GoogleAppsScript.Spreadsheet.Sheet|null}
   */
  getMasterSheet() {
    const ss = this.getSpreadsheet();
    return ss ? ss.getSheetByName("イベントマスター") : null;
  },

  /**
   * 「申し込み管理」シートを取得
   * @returns {GoogleAppsScript.Spreadsheet.Sheet|null}
   */
  getApplySheet() {
    const ss = this.getSpreadsheet();
    return ss ? ss.getSheetByName("申し込み管理") : null;
  },

  /**
   * 申し込み管理シートの行をドメイン抽出判定用オブジェクトへ変換する（内部ヘルパー）
   * @param {Array<any>} row - シート行配列
   * @returns {Object}
   */
  extractApplyFilterItem(row) {
    return {
      id: row[APPLY_COL.APPLY_ID],
      eventId: row[APPLY_COL.EVENT_ID],
      brand: String(row[APPLY_COL.BRAND] || '').trim(),
      eventName: String(row[APPLY_COL.EVENT_NAME] || '').trim(),
      applyName: row[APPLY_COL.APPLY_NAME] || '',
      startDate: row[APPLY_COL.START_DATE],
      endDate: row[APPLY_COL.END_DATE],
      payEndDate: row[APPLY_COL.PAY_END_DATE],
      method: row[APPLY_COL.APPLY_METHOD] || ''
    };
  },

  /**
   * 「申し込み管理」シートの全行データを取得
   * @returns {Array<Array<any>>}
   */
  getApplyData() {
    const sheet = this.getApplySheet();
    return sheet ? sheet.getDataRange().getValues() : [];
  },

  /**
   * シートデータから指定プレフィックスの連番IDを自動発行する
   * @param {Array<Array<any>>} values - シートデータ配列
   * @param {number} colIndex - ID列のインデックス
   * @param {string} prefix - IDプレフィックス (例: 'EV', 'AP')
   * @returns {string} 連番ID (例: 'EV-001')
   */
  generateNextId(values, colIndex, prefix) {
    let maxIdNum = 0;
    const regex = new RegExp(`^${prefix}-(\\d+)$`);
    for (let i = 1; i < values.length; i++) {
      const idStr = String(values[i][colIndex] || '');
      const match = idStr.match(regex);
      if (match) {
        const num = parseInt(match[1], 10);
        if (num > maxIdNum) maxIdNum = num;
      }
    }
    return `${prefix}-${String(maxIdNum + 1).padStart(3, '0')}`;
  }
};

