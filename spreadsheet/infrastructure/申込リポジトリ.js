// ==================================================
// 【申込リポジトリ (ApplicationRepository)】
// ==================================================


const ApplicationRepository = {

  /**
   * 申し込み管理シートからWebアプリ用の申し込み一覧オブジェクト配列を生成
   * @param {GoogleAppsScript.Spreadsheet.Sheet} applySheet 
   * @param {Array<Object>} events 
   * @returns {Array<Object>}
   */
  fetchApplications(applySheet, events) {
    const sheet = applySheet || SheetAccess.getApplySheet();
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
    const applyData = SheetAccess.getApplyData();
    if (applyData.length <= 1) return [];

    return applyData
      .slice(1)
      .map(row => SheetAccess.extractApplyFilterItem(row))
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
    const applyData = SheetAccess.getApplyData();
    if (applyData.length <= 1) return [];

    return applyData
      .slice(1)
      .map(row => SheetAccess.extractApplyFilterItem(row))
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
    const applyData = SheetAccess.getApplyData();
    if (applyData.length <= 1) return [];

    return applyData
      .slice(1)
      .map(row => SheetAccess.extractApplyFilterItem(row))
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
    const applyData = SheetAccess.getApplyData();
    if (applyData.length <= 1) return [];

    return applyData
      .slice(1)
      .map(row => SheetAccess.extractApplyFilterItem(row))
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
   * 申し込み情報の新規追記
   * @param {ApplicationDto} data - 申込DTO
   * @returns {string} 発行された申し込みID (AP-xxx)
   */
  insertApplication(data) {
    const applySheet = SheetAccess.getApplySheet();
    if (!applySheet) throw new Error("「申し込み管理」シートが見つかりません。");

    let eventId = data.eventId || '';
    let brand = data.brand || '';
    let eventName = data.eventName || '';

    // イベントマスターから補完
    if (eventId && (!brand || !eventName)) {
      const masterSheet = SheetAccess.getMasterSheet();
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
    const applyId = SheetAccess.generateNextId(values, APPLY_COL.APPLY_ID, 'AP');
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
    const applySheet = SheetAccess.getApplySheet();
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
      const masterSheet = SheetAccess.getMasterSheet();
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
  }

};
