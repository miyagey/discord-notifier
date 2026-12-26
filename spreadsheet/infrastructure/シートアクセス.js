// ==================================================
// 【シートアクセス（内部ヘルパー）】
// リポジトリ共通のシート取得・列定義・採番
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
 * シートアクセス内部ヘルパー（SheetAccess）
 */

const SheetAccess = {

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
      logError("SheetAccess.getSpreadsheet", e);
      return null;
    }
  },

  /**
   * 「イベントマスター」シートを取得
   * @returns {GoogleAppsScript.Spreadsheet.Sheet|null}
   */
  getMasterSheet() {
    const ss = SheetAccess.getSpreadsheet();
    return ss ? ss.getSheetByName("イベントマスター") : null;
  },

  /**
   * 「申し込み管理」シートを取得
   * @returns {GoogleAppsScript.Spreadsheet.Sheet|null}
   */
  getApplySheet() {
    const ss = SheetAccess.getSpreadsheet();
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
    const sheet = SheetAccess.getApplySheet();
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
