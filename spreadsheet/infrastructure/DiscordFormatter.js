// ==================================================
// 【Discord通知整形 (DiscordFormatter)】
// リマインド設定および Discord Embed カードの純粋フォーマット処理
// （外部通信やシート操作を行わないプレゼンテーション層）
// ==================================================

/**
 * Discord 通知フォーマットサービスオブジェクト
 */
const DiscordFormatter = {

  /**
   * リマインド種別ごとの設定マップ
   * （GASグローバル名前空間の読込順制約を回避するため、他ファイル定数は getter 内で参照）
   * @type {Object.<RemindType, RemindConfigDto>}
   */
  get REMIND_CONFIGS() {
    return {
      APPLY: {
        webhookUrl: WEBHOOK_APPLY,
        headerTitle: "## 🔔 本日締切のチケット申込があります！",
        color: 0xe67e22, // 鮮やかなオレンジ
        emptyMessage: "## 🔔 本日締切のチケット申込はありません！\n漏れがあれば教えてね！",
        withFooter: true,
        timeLabel: "締切時刻",
        getTimeStr: (item) => {
          const time = item.endDatetime || item.timeStr || "";
          return time && !time.includes("まで") ? `${time}まで` : time;
        }
      },
      FIRST_COME: {
        webhookUrl: WEBHOOK_APPLY,
        headerTitle: "## 🏃 明日から先着受付が始まります！忘れずに！",
        color: 0x3498db, // 爽やかなブルー
        withFooter: false,
        timeLabel: "開始日時",
        getTimeStr: (item) => {
          const time = item.startDatetime || item.timeStr || "";
          return time && !time.includes("から") ? `${time}から` : time;
        }
      },
      RESALE: {
        webhookUrl: WEBHOOK_APPLY,
        headerTitle: "## 🔄 受付中のリセールがあります！",
        color: 0x2ecc71, // エメラルドグリーン
        withFooter: false,
        timeLabel: "締切日時",
        getTimeStr: (item) => {
          const time = item.endDatetime || item.deadlineStr || item.timeStr || "";
          return time && !time.includes("まで") ? `${time}まで` : time;
        }
      },
      PAYMENT: {
        webhookUrl: WEBHOOK_PAYMENT,
        headerTitle: "## 💸 本日入金締切のチケットがあります！",
        color: 0xf1c40f, // 明るいイエローゴールド
        emptyLog: "本日入金締切のチケットはありませんでした。",
        withFooter: false,
        timeLabel: "入金締切",
        getTimeStr: (item) => {
          const time = item.payEndDatetime || item.timeStr || "";
          return time && !time.includes("まで") ? `${time}まで` : time;
        }
      }
    };
  },

  /**
   * 申込アイテムを独立した Embed カードオブジェクトに変換
   * @param {ApplicationDto} item - 申込アイテムDTO
   * @param {Object} [options={}] - フォーマットオプション（省略時は新規登録通知用の締切項目を出力）
   * @param {string} [options.timeLabel] - 時間ラベル（例: "締切時刻"）
   * @param {string} [options.timeStr] - 時間文字列（例: "23:59まで"）
   * @param {number} [options.color=0x3498db] - フォールバックの枠線カラー
   * @returns {Object|null} Discord Embed オブジェクト
   */
  formatRemindEmbed(item, { timeLabel, timeStr, color = 0x3498db } = {}) {
    if (!item) return null;
    const title = formatBrandEventTitle(item.brand, item.eventName || item.name || "");
    const applyName = item.applyName || "未指定";
    const method = item.method || item.applyMethod || "";
    const embedColor = (typeof getBrandColor === 'function' ? getBrandColor(item.brand) : null) || color;

    const fields = [
      { name: "受付区分", value: applyName, inline: true }
    ];

    if (timeLabel && timeStr) {
      fields.push({ name: timeLabel, value: `**${timeStr}**`, inline: true });
    } else {
      if (item.endDatetime) {
        const endStr = item.endDatetime.includes("まで") ? item.endDatetime : `${item.endDatetime}まで`;
        fields.push({ name: "申込締切", value: `**${endStr}**`, inline: true });
      }
      if (item.payEndDatetime) {
        const payStr = item.payEndDatetime.includes("まで") ? item.payEndDatetime : `${item.payEndDatetime}まで`;
        fields.push({ name: "入金締切", value: `**${payStr}**`, inline: true });
      }
    }

    let url = undefined;
    if (method) {
      const trimmed = String(method).replace(/\r\n?/g, '\n').trim();
      const isSingleLineUrl = !trimmed.includes('\n') &&
        !/\s/.test(trimmed) &&
        !trimmed.includes('<') &&
        !trimmed.includes('>') &&
        isValidHttpUrl(trimmed);
      if (isSingleLineUrl) {
        url = trimmed;
        fields.push({
          name: "申込方法",
          value: `[チケットページを開く](<${trimmed}>)`,
          inline: false
        });
      } else {
        fields.push({
          name: "申込方法",
          value: trimmed.substring(0, 1024),
          inline: false
        });
      }
    }

    const embed = {
      title: `📅 ${title}`,
      color: embedColor,
      fields: fields
    };

    if (url) {
      embed.url = url;
    }

    return embed;
  },

  /**
   * カレンダーイベントを独立した Embed カードオブジェクトに変換
   * 説明欄にURLが含まれる場合はタイトルリンク化 (embed.url) を行い、
   * ogpImageUrl が指定された場合は OGP画像 (embed.image) を設定する。
   * @param {EventDto} event - イベントDTO
   * @param {Object} [options={}] - フォーマットオプション
   * @param {string|null} [options.ogpImageUrl=null] - 取得済みOGP画像URL
   * @returns {Object|null} Discord Embed オブジェクト
   */
  formatCalendarEventEmbed(event, { ogpImageUrl = null } = {}) {
    if (!event) return null;

    const brandEventTitle = formatBrandEventTitle(event.brand, event.eventName || event.title || "");
    const periodStr = (event.startTime && event.endTime)
      ? formatEventTimeRange(event)
      : `${formatDateRange(event.startDate, event.endDate)} [終日]`;
    const location = event.location || "";
    const rawDescription = event.description || "";
    const cleanedDesc = cleanDescriptionText(rawDescription);
    const embedColor = (typeof getBrandColor === 'function' ? getBrandColor(event.brand) : null) || 0x3498db;

    const fields = [
      { name: "期間", value: periodStr, inline: true }
    ];

    if (location) {
      fields.push({ name: "会場", value: location, inline: true });
    }

    if (cleanedDesc) {
      fields.push({ name: "概要", value: cleanedDesc, inline: false });
    }

    const embed = {
      title: `📅 ${brandEventTitle}`,
      color: embedColor,
      fields: fields
    };

    const url = extractFirstUrl(rawDescription) || extractFirstUrl(cleanedDesc);
    if (url) {
      embed.url = url;
      if (ogpImageUrl) {
        embed.image = { url: ogpImageUrl };
      }
    }

    return embed;
  },

  /**
   * 新規作成イベントチャンネル向け初回メッセージ Embed を生成する
   * @param {EventDto} event - イベントDTO（dateStr / displayName を任意で含む）
   * @returns {Object} Discord Embed オブジェクト
   */
  formatFirstMessageEmbed(event) {
    const eventName = event.eventName || event.displayName || "未定";
    // ブランドに応じた枠線カラーの判定
    const embedColor = typeof getBrandColor === 'function' ? getBrandColor(event.brand) : 0x3498db;

    return {
      title: `🎉 ${eventName}`,
      color: embedColor,
      fields: [
        { name: "公演名", value: eventName, inline: false },
        { name: "開催日時", value: event.dateStr || "未定", inline: true },
        { name: "会場", value: event.location || "未定", inline: true },
        { name: "概要", value: event.description || "特記事項なし", inline: false }
      ],
      footer: { text: `Event ID: ${event.id || 'NEW'}` }
    };
  }
};
