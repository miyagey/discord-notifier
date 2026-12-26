// ==================================================
// 【共通ユーティリティ関数】
// 日付フォーマット、URL抽出、基礎バリデーション、エラーハンドリング等の純粋関数群
// ==================================================

/**
 * 日本標準時 (JST) で指定のフォーマットに日付文字列を変換
 * @param {Date|string} date - 対象の日付オブジェクトまたは文字列
 * @param {string} formatStr - フォーマット文字列 (例: "yyyy-MM-dd", "HH:mm", "MM/dd")
 * @returns {string} フォーマットされた日付文字列
 */
function formatDateJST(date, formatStr) {
  if (!date) return "";
  const d = (date instanceof Date) ? date : new Date(date);
  if (isNaN(d.getTime())) return "";
  return Utilities.formatDate(d, "JST", formatStr);
}

/**
 * 開始日と終了日を受け取り、期間文字列を生成する
 * 同日なら単一日付、異なれば YYYY-MM-DD 〜 YYYY-MM-DD
 * @param {Date|string} startDate - 開始日
 * @param {Date|string} [endDate] - 終了日
 * @returns {string} フォーマットされた日付範囲文字列
 */
function formatDateRange(startDate, endDate) {
  if (!startDate) return "";
  const startStr = formatDateJST(startDate, "yyyy-MM-dd");
  if (!startStr) return "";

  const endStr = endDate ? formatDateJST(endDate, "yyyy-MM-dd") : "";
  if (!endStr || startStr === endStr) {
    return startStr;
  }
  return `${startStr} 〜 ${endStr}`;
}

/**
 * ブランド名とイベント名からタイトル文字列を生成する（二重付与防止）
 * @param {string} brand - ブランド名 (例: "デレ", "シャニ")
 * @param {string} eventName - イベント名 (例: "LIVE TOUR", "【デレ】THE IDOLM@STER...")
 * @returns {string} 整形されたタイトル文字列
 */
function formatBrandEventTitle(brand, eventName) {
  const name = eventName ? String(eventName).trim() : "";
  if (!name) return brand ? `【${brand}】` : "";
  if (name.startsWith("【")) return name;
  const brandStr = brand ? `【${brand}】` : "";
  return `${brandStr}${name}`;
}

/** カレンダー予定タイトル末尾に付与するシステム登録識別用サフィックス */
const CALENDAR_SYSTEM_SUFFIX = "(システム登録)";

/**
 * カレンダー予定のタイトル末尾に「(システム登録)」を付与する（二重付与防止）
 * @param {string} title - 元のタイトル文字列
 * @returns {string} サフィックス付与後のタイトル文字列
 */
function appendCalendarSystemSuffix(title) {
  const trimmed = title ? String(title).trim() : "";
  if (!trimmed) return "";
  if (trimmed.endsWith(CALENDAR_SYSTEM_SUFFIX)) return trimmed;
  return `${trimmed}${CALENDAR_SYSTEM_SUFFIX}`;
}

/**
 * ブランド名とイベント名からカレンダー登録用のタイトル文字列を生成する（末尾サフィックス付与・二重付与防止）
 * @param {string} brand - ブランド名 (例: "デレ", "シャニ")
 * @param {string} eventName - イベント名 (例: "LIVE TOUR", "【デレ】THE IDOLM@STER...")
 * @returns {string} カレンダー登録用のタイトル文字列
 */
function formatCalendarEventTitle(brand, eventName) {
  const baseTitle = formatBrandEventTitle(brand, eventName);
  return appendCalendarSystemSuffix(baseTitle);
}

/**
 * イベントの時間表示文字列を生成する
 * 終日の場合は "[終日]" または "MM/dd 〜 MM/dd [連日終日]"、時間指定の場合は "HH:mm 〜 HH:mm"
 * @param {EventDto} event - イベントDTO
 * @returns {string} フォーマットされた時間帯文字列 (例: "[終日]", "18:00 〜 20:00")
 */
function formatEventTimeRange(event) {
  if (!event) return "";

  if (event.isAllDay) {
    if (event.startTime && event.endTime) {
      const startDateStr = formatDateJST(event.startTime, "MM/dd");
      const actualEnd = new Date(event.endTime.getTime() - 1);
      const endDateStr = formatDateJST(actualEnd, "MM/dd");
      return (startDateStr === endDateStr) ? "[終日]" : `${startDateStr} 〜 ${endDateStr} [連日終日]`;
    }
    return "[終日]";
  }

  if (event.startTime && event.endTime) {
    return `${formatDateJST(event.startTime, "HH:mm")} 〜 ${formatDateJST(event.endTime, "HH:mm")}`;
  }

  return "[終日]";
}

/**
 * Googleカレンダー等の説明欄に含まれるHTMLタグ・エンティティを除去・整形する
 * @param {string} text - 元の説明テキスト
 * @returns {string} 整形されたプレーン/Markdownテキスト
 */
function cleanDescriptionText(text) {
  if (!text) return "";
  let s = String(text);

  // 改行系タグを改行コードへ変換
  s = s.replace(/<br\s*\/?>/gi, "\n");
  s = s.replace(/<\/(?:p|div|li)>/gi, "\n");

  // <a href="...">テキスト</a> の変換
  s = s.replace(/<a\s+[^>]*href=["']([^"']+)["'][^>]*>(.*?)<\/a>/gi, (_, href, inner) => {
    const cleanInner = inner.replace(/<[^>]+>/g, "").trim();
    const cleanHref = href.trim();
    if (!cleanInner || cleanInner === cleanHref) {
      return cleanHref;
    }
    return `[${cleanInner}](${cleanHref})`;
  });

  // 残りのHTMLタグを除去
  s = s.replace(/<[^>]+>/g, "");

  // 主要なHTMLエンティティのデコード
  s = s
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&amp;/gi, "&");

  return s.replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * テキスト内から最初に出現する http/https URL を抽出する
 * @param {string} text - 検索対象テキスト
 * @returns {string|null} 抽出されたURL（存在しない場合は null）
 */
function extractFirstUrl(text) {
  if (!text) return null;
  const match = String(text).match(/https?:\/\/[^\s<>"')\]」』]+/i);
  return match ? match[0] : null;
}

/**
 * HTML文字列から OGP 画像 (og:image / twitter:image) のURLを抽出する
 * @param {string} html - HTML文字列
 * @param {string} [baseUrl] - 相対パス解決用のベースURL
 * @returns {string|null} OGP画像URL（見つからない場合は null）
 */
function extractOgpImageUrl(html, baseUrl) {
  if (!html) return null;
  const str = String(html);

  const metaRegex = /<meta\s+[^>]*?(?:(?:property|name)=["'](?:og:image|twitter:image)["'][^>]*?content=["']([^"']+)["']|content=["']([^"']+)["'][^>]*?(?:property|name)=["'](?:og:image|twitter:image)["'])[^>]*?>/i;
  const match = str.match(metaRegex);
  if (!match) return null;

  let imgUrl = (match[1] || match[2] || "").trim().replace(/&amp;/gi, "&");
  if (!imgUrl) return null;

  if (imgUrl.startsWith("//")) {
    imgUrl = `https:${imgUrl}`;
  } else if (imgUrl.startsWith("/") && baseUrl) {
    const originMatch = String(baseUrl).match(/^(https?:\/\/[^/]+)/i);
    if (originMatch) {
      imgUrl = `${originMatch[1]}${imgUrl}`;
    }
  }

  return /^https?:\/\//i.test(imgUrl) ? imgUrl : null;
}


/**
 * エラーログを統一形式で出力する
 * @param {string} context - エラーが発生した処理・関数名
 * @param {Error|any} error - キャッチされたエラーオブジェクト
 */
function logError(context, error) {
  const message = (error && error.toString) ? error.toString() : String(error);
  console.error(`[ERROR] ${context} でエラーが発生しました: ${message}`);
  Logger.log(`[ERROR] ${context}: ${message}`);
}

/**
 * 文字列が yyyy-MM-dd 形式かつ実在する日付であるかを検証する
 * @param {string} dateStr - 検証する日付文字列
 * @returns {boolean}
 */
function isValidDateString(dateStr) {
  if (typeof dateStr !== 'string') return false;
  const match = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;

  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const day = parseInt(match[3], 10);

  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && (d.getUTCMonth() + 1) === month && d.getUTCDate() === day;
}

/**
 * 文字列が yyyy-MM-dd HH:mm 形式かつ実在する日時であるかを検証する
 * @param {string} datetimeStr - 検証する日時文字列
 * @returns {boolean}
 */
function isValidDatetimeString(datetimeStr) {
  if (typeof datetimeStr !== 'string') return false;
  const match = datetimeStr.match(/^(\d{4}-\d{2}-\d{2}) (\d{2}):(\d{2})$/);
  if (!match) return false;

  if (!isValidDateString(match[1])) return false;
  const hour = parseInt(match[2], 10);
  const minute = parseInt(match[3], 10);
  return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59;
}

/**
 * 文字列が有効な HTTP/HTTPS URL 形式であるかを検証する
 * @param {string} urlStr - 検証するURL文字列
 * @returns {boolean}
 */
function isValidHttpUrl(urlStr) {
  if (typeof urlStr !== 'string') return false;
  return /^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(urlStr.trim());
}

/**
 * スプレッドシートの数式インジェクション対策として危険な先頭文字をエスケープする
 * @param {string} value - セルに書き込む文字列
 * @returns {string} サニタイズされた文字列
 */
function sanitizeSheetCellValue(value) {
  if (typeof value !== 'string') return '';
  if (/^[\s]*[=+\-@\t\r]/.test(value)) {
    return `'${value}`;
  }
  return value;
}

/**
 * 改行（\r, \n）以外の制御文字が含まれているかを判定する
 * @param {string} str - 検証する文字列
 * @returns {boolean} 禁止制御文字が含まれていれば true
 */
function hasDisallowedControlChars(str) {
  if (typeof str !== 'string') return false;
  return /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(str);
}

// ==================================================
// 【スプレッドシート取得・採番（リポジトリ共通）】
// ==================================================

/**
 * 共通スプレッドシートオブジェクトを取得
 * @returns {GoogleAppsScript.Spreadsheet.Spreadsheet|null}
 */
function getSpreadsheet() {
  try {
    if (COMMON_SHEET_URL) {
      return SpreadsheetApp.openByUrl(COMMON_SHEET_URL);
    }
    return SpreadsheetApp.getActiveSpreadsheet();
  } catch (e) {
    logError("getSpreadsheet", e);
    return null;
  }
}

/**
 * シートデータから指定プレフィックスの連番IDを自動発行する
 * @param {Array<Array<any>>} values - シートデータ配列
 * @param {number} colIndex - ID列のインデックス
 * @param {string} prefix - IDプレフィックス (例: 'EV', 'AP')
 * @returns {string} 連番ID (例: 'EV-001')
 */
function generateNextId(values, colIndex, prefix) {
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
