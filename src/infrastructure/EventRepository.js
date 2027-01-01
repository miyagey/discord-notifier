// ==================================================
// 【イベントリポジトリ (EventRepository)】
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

const EventRepository = {

  /**
   * イベントマスターシートからWebアプリ用のイベント一覧オブジェクト配列を生成
   * @param {GoogleAppsScript.Spreadsheet.Sheet} [masterSheet]
   * @returns {EventDto[]}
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

  /**
   * イベントマスターの指定行にカレンダーIDを保存する
   * @param {number} rowIndex - 1始まりの行番号
   * @param {string} calId - カレンダーイベントID
   */
  updateCalendarEventIdByRow(rowIndex, calId) {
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
    return this.updateFieldByEventId(eventId, MASTER_COL.CAL_ID, calId, 'カレンダーID');
  },

  /**
   * イベントマスターの Discord チャンネルIDを書き戻し更新する
   * @param {string} eventId - イベントID (EV-xxx)
   * @param {string} discordChannelId - Discord チャンネルID
   * @returns {boolean} 更新に成功した場合は true
   */
  updateDiscordChannelId(eventId, discordChannelId) {
    return this.updateFieldByEventId(eventId, MASTER_COL.DISCORD_CHANNEL_ID, discordChannelId, 'Discord チャンネルID');
  },

  /**
   * イベントIDからブランド名・イベント名を検索して返す（他リポジトリ向けカプセル化参照）
   * @param {string} eventId - イベントID (EV-xxx)
   * @returns {{ brand: string, eventName: string }|null}
   */
  findEventBrandAndName(eventId) {
    if (!eventId) return null;
    const masterSheet = this.getMasterSheet();
    if (!masterSheet) return null;

    const targetId = String(eventId);
    const values = masterSheet.getDataRange().getValues();
    for (let i = 1; i < values.length; i++) {
      if (String(values[i][MASTER_COL.ID]) === targetId) {
        return {
          brand: String(values[i][MASTER_COL.BRAND] || ''),
          eventName: String(values[i][MASTER_COL.EVENT_NAME] || '')
        };
      }
    }
    return null;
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
    const eventId = generateNextId(values, MASTER_COL.ID, 'EV');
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
    ApplicationRepository.syncParentEventInfo(data.id, data.brand || '', data.eventName || '');
  },

  /**
   * イベントIDに一致する行の指定列を更新する（内部ヘルパー）
   * @param {string} eventId - イベントID (EV-xxx)
   * @param {number} colIndex - 0始まりの列インデックス
   * @param {string} value - 書き込む値
   * @param {string} fieldLabel - ログ表示用の項目名
   * @returns {boolean} 更新に成功した場合は true
   */
  updateFieldByEventId(eventId, colIndex, value, fieldLabel) {
    if (!eventId || !value) return false;
    const sheet = this.getMasterSheet();
    if (!sheet) return false;

    const values = sheet.getDataRange().getValues();
    const targetId = String(eventId).trim();
    for (let i = 1; i < values.length; i++) {
      if (String(values[i][MASTER_COL.ID]).trim() === targetId) {
        sheet.getRange(i + 1, colIndex + 1).setValue(value);
        Logger.log(`イベント ${eventId} に ${fieldLabel} (${value}) を書き戻しました。`);
        return true;
      }
    }
    return false;
  },

  /**
   * 「イベントマスター」シートを取得
   * @returns {GoogleAppsScript.Spreadsheet.Sheet|null}
   */
  getMasterSheet() {
    const ss = getSpreadsheet();
    return ss ? ss.getSheetByName("イベントマスター") : null;
  }
};
