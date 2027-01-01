// ==================================================
// 【申込リポジトリ (ApplicationRepository)】
// ==================================================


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

const ApplicationRepository = {

  /**
   * 申し込み管理シートからWebアプリ用の申し込み一覧オブジェクト配列を生成
   * @param {GoogleAppsScript.Spreadsheet.Sheet} [applySheet]
   * @param {EventDto[]} [events]
   * @returns {ApplicationDto[]}
   */
  fetchApplications(applySheet, events) {
    const sheet = applySheet || this.getApplySheet();
    if (!sheet) return [];

    const data = sheet.getDataRange().getValues();
    if (data.length <= 1) return [];

    const eventMap = {};
    (events || EventRepository.fetchEvents()).forEach(ev => { eventMap[ev.id] = ev; });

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
    return this.fetchFilteredApplyItems(baseDate, isDeadlineRemindTarget, (item) => ({
      id: item.id,
      eventId: item.eventId,
      brand: item.brand,
      eventName: item.eventName,
      applyName: item.applyName,
      endDatetime: formatDateJST(item.endDatetime, "yyyy-MM-dd HH:mm"),
      method: item.method
    }));
  },

  /**
   * 翌日開始の先着受付アイテムを抽出
   * @param {Date} [baseDate=new Date()] - 基準日時（省略時は現在日時）
   * @returns {ApplicationDto[]}
   */
  fetchFirstComeApplyItems(baseDate = new Date()) {
    return this.fetchFilteredApplyItems(baseDate, isFirstComeRemindTarget, (item) => ({
      id: item.id,
      eventId: item.eventId,
      brand: item.brand,
      eventName: item.eventName,
      applyName: item.applyName,
      startDatetime: formatDateJST(item.startDatetime, "yyyy-MM-dd HH:mm"),
      method: item.method
    }));
  },

  /**
   * 現在受付期間中のリセールアイテムを抽出
   * @param {Date} [baseDate=new Date()] - 基準日時（省略時は現在日時）
   * @returns {ApplicationDto[]}
   */
  fetchResaleApplyItems(baseDate = new Date()) {
    return this.fetchFilteredApplyItems(baseDate, isResaleRemindTarget, (item) => ({
      id: item.id,
      eventId: item.eventId,
      brand: item.brand,
      eventName: item.eventName,
      applyName: item.applyName,
      endDatetime: formatDateJST(item.endDatetime, "yyyy-MM-dd HH:mm"),
      method: item.method
    }));
  },

  /**
   * 本日締切の入金アイテムを抽出
   * @param {Date} [baseDate=new Date()] - 基準日時（省略時は現在日時）
   * @returns {ApplicationDto[]}
   */
  fetchPaymentApplyItems(baseDate = new Date()) {
    return this.fetchFilteredApplyItems(baseDate, isPaymentRemindTarget, (item) => ({
      id: item.id,
      eventId: item.eventId,
      brand: item.brand,
      eventName: item.eventName,
      applyName: item.applyName,
      payEndDatetime: formatDateJST(item.payEndDatetime, "yyyy-MM-dd HH:mm"),
      method: item.method
    }));
  },

  /**
   * 申し込み情報の新規追記
   * @param {ApplicationDto} data - 申込DTO
   * @returns {string} 発行された申し込みID (AP-xxx)
   */
  insertApplication(data) {
    const applySheet = this.getApplySheet();
    if (!applySheet) throw new Error("「申し込み管理」シートが見つかりません。");

    const eventId = data.eventId || '';
    const { brand, eventName } = this.resolveParentEventInfo(eventId, data.brand || '', data.eventName || '');

    const values = applySheet.getDataRange().getValues();
    const applyId = generateNextId(values, APPLY_COL.APPLY_ID, 'AP');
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

    const { brand, eventName } = this.resolveParentEventInfo(
      data.eventId || '',
      data.brand || '',
      data.eventName || ''
    );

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

  /**
   * 親イベントのブランド名・イベント名変更を紐づく申し込み行へ同期反映する
   * @param {string} eventId - イベントID (EV-xxx)
   * @param {string} brand - 更新後ブランド名
   * @param {string} eventName - 更新後イベント名
   */
  syncParentEventInfo(eventId, brand, eventName) {
    const applySheet = this.getApplySheet();
    if (!applySheet) return;

    const targetId = String(eventId);
    const applyValues = applySheet.getDataRange().getValues();
    for (let j = 1; j < applyValues.length; j++) {
      if (String(applyValues[j][APPLY_COL.EVENT_ID]) === targetId) {
        applySheet.getRange(j + 1, APPLY_COL.BRAND + 1).setValue(brand || '');
        applySheet.getRange(j + 1, APPLY_COL.EVENT_NAME + 1).setValue(eventName || '');
      }
    }
  },

  /**
   * 判定関数・変換関数を使って対象申込アイテムを抽出する（内部ヘルパー）
   * @param {Date} baseDate - 基準日時
   * @param {function(Object, Date): boolean} predicate - 抽出判定関数
   * @param {function(Object): ApplicationDto} mapItem - DTO変換関数
   * @returns {ApplicationDto[]}
   */
  fetchFilteredApplyItems(baseDate, predicate, mapItem) {
    const applyData = this.fetchApplyData();
    if (applyData.length <= 1) return [];

    return applyData
      .slice(1)
      .map(row => this.extractApplyFilterItem(row))
      .filter(item => predicate(item, baseDate))
      .map(mapItem);
  },

  /**
   * イベントマスターから不足しているブランド名・イベント名を補完する（内部ヘルパー）
   * @param {string} eventId - イベントID
   * @param {string} brand - 指定ブランド名
   * @param {string} eventName - 指定イベント名
   * @returns {{ brand: string, eventName: string }}
   */
  resolveParentEventInfo(eventId, brand, eventName) {
    let resolvedBrand = brand || '';
    let resolvedEventName = eventName || '';

    if (eventId && (!resolvedBrand || !resolvedEventName)) {
      const parent = EventRepository.findEventBrandAndName(eventId);
      if (parent) {
        resolvedBrand = resolvedBrand || parent.brand;
        resolvedEventName = resolvedEventName || parent.eventName;
      }
    }

    return { brand: resolvedBrand, eventName: resolvedEventName };
  },

  /**
   * 「申し込み管理」シートを取得
   * @returns {GoogleAppsScript.Spreadsheet.Sheet|null}
   */
  getApplySheet() {
    const ss = getSpreadsheet();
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
      startDatetime: row[APPLY_COL.START_DATE],
      endDatetime: row[APPLY_COL.END_DATE],
      payEndDatetime: row[APPLY_COL.PAY_END_DATE],
      method: row[APPLY_COL.APPLY_METHOD] || ''
    };
  },

  /**
   * 「申し込み管理」シートの全行データを取得
   * @returns {Array<Array<any>>}
   */
  fetchApplyData() {
    const sheet = this.getApplySheet();
    return sheet ? sheet.getDataRange().getValues() : [];
  }
};
