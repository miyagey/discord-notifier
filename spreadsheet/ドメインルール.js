// ==================================================
// 【ドメインルール】
// ステータス計算および Discord チャンネルオプションの業務ルール群
// ==================================================

/** Discord チャンネル作成オプションで許可されるモード一覧 */
const DISCORD_CHANNEL_MODES = ['create', 'none', 'share'];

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
