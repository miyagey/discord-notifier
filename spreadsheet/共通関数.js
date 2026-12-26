// ==================================================
// 【共通ユーティリティ関数】
// 日付フォーマット、エラーハンドリング、ステータス計算等の純粋関数群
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
 * イベントの開催期間と現在時刻からステータスを計算する
 * @param {Date|string} start - 開始日
 * @param {Date|string} end - 終了日
 * @param {string} sheetStatus - スプレッドシート数式側の計算値（フォールバック用）
 * @returns {string} '開催前' | '開催期間' | '開催終了'
 */
function calculateEventStatus(start, end, sheetStatus) {
  const now = new Date();
  now.setHours(0, 0, 0, 0); // 日付単位で比較

  const startDate = start ? new Date(start) : null;
  const endDate = end ? new Date(end) : startDate;

  if (startDate && !isNaN(startDate.getTime())) {
    startDate.setHours(0, 0, 0, 0);
    if (now < startDate) return '開催前';
  }

  if (endDate && !isNaN(endDate.getTime())) {
    endDate.setHours(23, 59, 59, 999);
    if (now <= endDate) return '開催期間';
    return '開催終了';
  }

  if (sheetStatus && ['開催前', '開催期間', '開催終了'].includes(sheetStatus)) {
    return sheetStatus;
  }

  return '開催終了';
}

/**
 * チケット申込の日程からステータスを計算する
 * @param {Date|string} start - 申込開始日時
 * @param {Date|string} end - 申込締切日時
 * @param {Date|string} result - 当落発表日時
 * @param {Date|string} payEnd - 入金締切日時
 * @param {string} sheetStatus - スプレッドシート数式側の計算値（フォールバック用）
 * @returns {string} '開始前' | '受付期間' | '当落待ち' | '入金期間' | '期間終了'
 */
function calculateApplicationStatus(start, end, result, payEnd, sheetStatus) {
  const now = new Date();

  const startDate = start ? new Date(start) : null;
  const endDate = end ? new Date(end) : null;
  const resultDate = result ? new Date(result) : null;
  const payEndDate = payEnd ? new Date(payEnd) : null;

  if (startDate && !isNaN(startDate.getTime()) && now < startDate) {
    return '開始前';
  }
  if (endDate && !isNaN(endDate.getTime()) && now <= endDate) {
    return '受付期間';
  }
  if (resultDate && !isNaN(resultDate.getTime()) && now < resultDate) {
    return '当落待ち';
  }
  if (payEndDate && !isNaN(payEndDate.getTime()) && now <= payEndDate) {
    return '入金期間';
  }
  if (endDate && !isNaN(endDate.getTime()) && now > endDate && !payEndDate) {
    return '期間終了';
  }

  // シート側の値があればマッピング
  if (sheetStatus) {
    if (sheetStatus.includes('開始前')) return '開始前';
    if (sheetStatus.includes('受付期間')) return '受付期間';
    if (sheetStatus.includes('当落')) return '当落待ち';
    if (sheetStatus.includes('入金')) return '入金期間';
    if (sheetStatus.includes('終了')) return '期間終了';
  }

  return '期間終了';
}

/**
 * イベント名・会場・受付名の重複判定用に文字列を正規化する
 * 全角・半角の統一（NFKC）、小文字化、空白と装飾記号の除去を行う。
 * 数字（Day1 / Day2 等）は保持する。
 * @param {string} text - 元の文字列
 * @returns {string} 正規化された文字列
 */
function normalizeEventMatchText(text) {
  if (!text) return '';
  return String(text)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\u3000]+/g, '')
    .replace(/[~〜～\-―‐−・･!！?？:：;；,、.。'"’”`´()（）\[\]［］{}｛｝【】『』「」<>＜＞/／\\|`^_*＋+＝=]/g, '');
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
 * 申込方法 (method) の重複判定用に改行コード（LF/CRLF）と各行の前後空白を正規化する
 * @param {string} method - 元の申込方法テキスト
 * @returns {string} 正規化されたテキスト
 */
function normalizeMethodForMatch(method) {
  if (!method) return '';
  return String(method)
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(line => line.trim())
    .join('\n')
    .trim();
}

/**
 * URL の重複判定用正規化（スキーム・ホストの小文字化、末尾スラッシュの除去）を行う
 * @param {string} url - 元のURL文字列
 * @returns {string} 正規化されたURL文字列
 */
function normalizeUrlForMatch(url) {
  if (!url) return '';
  const trimmed = String(url).trim();
  const match = trimmed.match(/^(https?):\/\/([^/?#]+)(.*)$/i);
  if (!match) return trimmed.replace(/\/+$/, '');
  const scheme = match[1].toLowerCase();
  const host = match[2].toLowerCase();
  const rest = match[3].replace(/\/+$/, '');
  return `${scheme}://${host}${rest}`;
}

/**
 * 申込方法 (method) から行ごとに HTTP/HTTPS URL を抽出し、順序非依存・正規化済みのURL集合キーを生成する
 * URL が1件も含まれない場合は空文字を返す。
 * @param {string} method - 元の申込方法テキスト
 * @returns {string} ソート・改行連結した正規化URL集合キー（URLなし時は ''）
 */
function extractNormalizedUrlSetKey(method) {
  if (!method) return '';
  const lines = String(method).replace(/\r\n?/g, '\n').split('\n');
  const urlSet = new Set();

  lines.forEach(line => {
    const matches = line.match(/https?:\/\/[^\s<>"')\]」』]+/gi);
    if (!matches) return;
    matches.forEach(rawUrl => {
      const cleaned = rawUrl.replace(/[、。.,;；]+$/, '');
      const normalized = normalizeUrlForMatch(cleaned);
      if (normalized) urlSet.add(normalized);
    });
  });

  if (urlSet.size === 0) return '';
  return Array.from(urlSet).sort().join('\n');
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

/** Discord チャンネル作成オプションで許可されるモード一覧 */
const DISCORD_CHANNEL_MODES = ['create', 'none', 'share'];

/**
 * Discord チャンネルオプションの形式を検証する
 * @param {DiscordChannelOption|undefined} option - 入力オプション
 * @param {string} [fieldPrefix='options.discordChannel'] - エラーメッセージ用フィールド名
 * @returns {string[]} エラーメッセージ配列
 */
function validateDiscordChannelOption(option, fieldPrefix = 'options.discordChannel') {
  const errors = [];
  if (option === undefined) return errors;

  if (!option || typeof option !== 'object' || Array.isArray(option)) {
    errors.push(`${fieldPrefix} はオブジェクトである必要があります。`);
    return errors;
  }

  if (option.mode !== undefined && !DISCORD_CHANNEL_MODES.includes(option.mode)) {
    errors.push(`${fieldPrefix}.mode は ${DISCORD_CHANNEL_MODES.join(' / ')} のいずれかである必要があります。`);
    return errors;
  }

  const mode = option.mode || 'create';
  if (mode === 'share') {
    if (typeof option.shareFromEventId !== 'string' || option.shareFromEventId.trim() === '') {
      errors.push(`${fieldPrefix}.shareFromEventId は mode="share" 時に必須です。`);
    }
  }

  return errors;
}

/**
 * Discord チャンネルオプションを正規化する
 * @param {DiscordChannelOption|undefined} option - 入力オプション
 * @returns {{ mode: 'create' | 'none' | 'share', shareFromEventId: string }}
 */
function normalizeDiscordChannelOption(option) {
  const mode = (option && option.mode) ? option.mode : 'create';
  const shareFromEventId = (mode === 'share' && option && typeof option.shareFromEventId === 'string')
    ? option.shareFromEventId.trim()
    : '';
  return { mode, shareFromEventId };
}

/**
 * 共有元イベントを既存イベント一覧から解決・検証する
 * @param {{ mode: 'create' | 'none' | 'share', shareFromEventId: string }} option - 正規化済みオプション
 * @param {EventDto[]} existingEvents - 既存イベント一覧
 * @returns {{ valid: boolean, sharedChannelId: string|null, error: string|null }}
 */
function resolveSharedDiscordChannel(option, existingEvents) {
  if (!option || option.mode !== 'share') {
    return { valid: true, sharedChannelId: null, error: null };
  }

  const targetId = String(option.shareFromEventId || '').trim();
  if (!targetId) {
    return { valid: false, sharedChannelId: null, error: '共有元イベントIDが指定されていません。' };
  }

  const list = Array.isArray(existingEvents) ? existingEvents : [];
  const sourceEvent = list.find(ev => String(ev.id || '').trim() === targetId);
  if (!sourceEvent) {
    return { valid: false, sharedChannelId: null, error: `共有元イベント (${targetId}) が見つかりません。` };
  }

  const channelId = sourceEvent.discordChannelId ? String(sourceEvent.discordChannelId).trim() : '';
  if (!channelId) {
    return { valid: false, sharedChannelId: null, error: `共有元イベント (${targetId}) に Discord チャンネルが設定されていません。` };
  }

  return { valid: true, sharedChannelId: channelId, error: null };
}
