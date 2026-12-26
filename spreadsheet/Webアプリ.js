// ==================================================
// 【Webアプリ エントリーポイント & API】
// Webアプリ公開リクエスト (doGet) および フロントエンド SPA からの RPC API
// ==================================================

/**
 * Webアプリ公開時のHTTP GETリクエストハンドラ
 * @param {Object} e - イベントパラメータ
 * @returns {GoogleAppsScript.HTML.HtmlOutput}
 */
function doGet(e) {
  try {
    const template = HtmlService.createTemplateFromFile('index');
    template.initialData = JSON.stringify(getAppData());

    return template.evaluate()
      .setTitle('Event & Ticket Hub')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no')
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
  } catch (error) {
    logError('doGet', error);
    return HtmlService.createHtmlOutput(`<h3>エラーが発生しました</h3><p>${error.message}</p>`);
  }
}

/**
 * Webアプリ公開時のHTTP POSTリクエストハンドラ（外部取込API）
 * @param {Object} e - イベントパラメータ
 * @returns {GoogleAppsScript.Content.TextOutput}
 */
function doPost(e) {
  let responseBody;
  try {
    const queryToken = (e && e.parameter && typeof e.parameter.token === 'string')
      ? e.parameter.token
      : '';

    if (!ImportService.verifyToken(queryToken)) {
      responseBody = ImportService.buildResponse({
        success: false,
        dryRun: false,
        result: 'unauthorized',
        warnings: ['認証に失敗しました。']
      });
      return ContentService
        .createTextOutput(JSON.stringify(responseBody))
        .setMimeType(ContentService.MimeType.JSON);
    }

    const rawContents = (e && e.postData && typeof e.postData.contents === 'string')
      ? e.postData.contents
      : '';

    if (!rawContents) {
      responseBody = ImportService.buildResponse({
        success: false,
        dryRun: false,
        result: 'validation_error',
        warnings: ['リクエストボディが空です。']
      });
    } else {
      let payload;
      try {
        payload = JSON.parse(rawContents);
      } catch (parseErr) {
        responseBody = ImportService.buildResponse({
          success: false,
          dryRun: false,
          result: 'validation_error',
          warnings: ['リクエストボディの JSON 解析に失敗しました。']
        });
        return ContentService
          .createTextOutput(JSON.stringify(responseBody))
          .setMimeType(ContentService.MimeType.JSON);
      }

      responseBody = ImportService.handleUpsertEventApplications(payload, queryToken);
    }
  } catch (error) {
    logError('doPost', error);
    responseBody = ImportService.buildResponse({
      success: false,
      dryRun: false,
      result: 'internal_error',
      warnings: ['サーバー内部エラーが発生しました。']
    });
  }

  return ContentService
    .createTextOutput(JSON.stringify(responseBody))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * Webアプリに必要な全データ（イベントマスター＋申し込み管理）を取得する
 * @returns {Object}
 */
function getAppData() {
  try {
    const events = SheetService.fetchEvents();
    const applications = SheetService.fetchApplications(null, events);

    const brandSet = new Set();
    events.forEach(ev => { if (ev.brand) brandSet.add(ev.brand); });
    applications.forEach(ap => { if (ap.brand) brandSet.add(ap.brand); });

    return {
      success: true,
      events: events,
      applications: applications,
      brands: Array.from(brandSet),
      updatedAt: formatDateJST(new Date(), 'yyyy-MM-dd HH:mm:ss')
    };
  } catch (error) {
    logError('getAppData', error);
    return {
      success: false,
      error: error.message,
      events: [],
      applications: [],
      brands: [],
      updatedAt: formatDateJST(new Date(), 'yyyy-MM-dd HH:mm:ss')
    };
  }
}

/**
 * イベントの新規登録（シート登録 → カレンダー同期 → Discordチャンネル処理）
 * @param {EventDto & { discordChannel?: DiscordChannelOption }} data - イベント入力DTO（Discordチャンネル設定含む）
 * @returns {{ success: boolean, eventId?: string, discordChannelId?: string|null, error?: string }}
 */
function createEvent(data) {
  try {
    if (!data || !data.eventName || !data.startDate) {
      throw new Error('イベント名と開始日は必須項目です。');
    }

    const channelValidationErrors = validateDiscordChannelOption(data.discordChannel, 'discordChannel');
    if (channelValidationErrors.length > 0) {
      throw new Error(channelValidationErrors.join(' '));
    }

    const discordChannelOpt = normalizeDiscordChannelOption(data.discordChannel);
    let sharedChannelId = null;
    if (discordChannelOpt.mode === 'share') {
      const existingEvents = SheetService.fetchEvents();
      const shareResolution = resolveSharedDiscordChannel(discordChannelOpt, existingEvents);
      if (!shareResolution.valid) {
        throw new Error(shareResolution.error);
      }
      sharedChannelId = shareResolution.sharedChannelId;
    }

    const eventPayload = {
      ...data,
      discordChannelId: sharedChannelId || ''
    };

    // 1. シート登録（失敗時に予定やチャンネルだけ残らないように先に実行）
    const eventId = SheetService.insertEvent(eventPayload, '');
    const createdEvent = { ...eventPayload, id: eventId };

    // 2. Google カレンダー同期 & ID書き戻し & 通知
    try {
      const calId = CalendarService.createAllDayEvent(createdEvent) || '';
      if (calId) {
        SheetService.updateCalendarEventId(eventId, calId);
        DiscordService.notifyNewCalendarEvent([createdEvent]);
      }
    } catch (calErr) {
      logError('createEvent.calendarSync', calErr);
    }

    // 3. Discord チャンネル処理（create: 新規作成 / share: 共有済み / none: 作成しない）
    let discordChannelId = null;
    if (discordChannelOpt.mode === 'share') {
      discordChannelId = sharedChannelId;
    } else if (discordChannelOpt.mode === 'create') {
      try {
        discordChannelId = DiscordService.createEventChannel(createdEvent);
        if (discordChannelId) {
          SheetService.updateDiscordChannelId(eventId, discordChannelId);
        }
      } catch (chErr) {
        logError('createEvent.createEventChannel', chErr);
      }
    }

    return { success: true, eventId: eventId, discordChannelId: discordChannelId };
  } catch (error) {
    logError('createEvent', error);
    return { success: false, error: error.message };
  }
}

/**
 * イベント情報の更新（Google カレンダー予定も同期）
 * @param {EventDto} data - イベント更新DTO
 * @returns {{ success: boolean, calendarSync?: 'updated' | 'recreated' | 'failed', calendarEventId?: string|null, error?: string }}
 */
function updateEvent(data) {
  try {
    if (!data || !data.id) {
      throw new Error('イベントIDが指定されていません。');
    }

    const existingEvents = SheetService.fetchEvents();
    const existingEvent = existingEvents.find(ev => String(ev.id || '').trim() === String(data.id).trim());
    const savedCalendarEventId = existingEvent ? (existingEvent.calendarEventId || '') : '';

    SheetService.updateEventRow(data);

    let calendarSync = 'failed';
    let calendarEventId = null;
    try {
      const syncResult = CalendarService.syncUpdatedEvent({
        ...data,
        calendarEventId: savedCalendarEventId
      });
      calendarSync = (syncResult && syncResult.status) ? syncResult.status : 'failed';
      calendarEventId = (syncResult && syncResult.calendarEventId) ? syncResult.calendarEventId : null;

      if (calendarSync === 'recreated' && calendarEventId) {
        const written = SheetService.updateCalendarEventId(data.id, calendarEventId);
        if (!written) {
          logError('updateEvent.updateCalendarEventId', new Error(`カレンダーID書き戻し失敗 (${data.id})`));
          calendarSync = 'failed';
        }
      }
    } catch (calErr) {
      logError('updateEvent.calendarSync', calErr);
      calendarSync = 'failed';
      calendarEventId = null;
    }

    return { success: true, calendarSync: calendarSync, calendarEventId: calendarEventId };
  } catch (error) {
    logError('updateEvent', error);
    return { success: false, error: error.message };
  }
}

/**
 * 申し込み情報の新規登録（Discord通知付き）
 * @param {ApplicationDto} data - 申込入力DTO
 * @returns {Object}
 */
function createApplication(data) {
  try {
    if (!data || !data.applyName) {
      throw new Error('受付名は必須項目です。');
    }

    const applyId = SheetService.insertApplication(data);

    // Discord通知（申込DTOをそのまま渡す）
    try {
      DiscordService.notifyNewApplication(data);
    } catch (notifyErr) {
      logError('createApplication.notifyDiscord', notifyErr);
    }

    return { success: true, applyId: applyId };
  } catch (error) {
    logError('createApplication', error);
    return { success: false, error: error.message };
  }
}

/**
 * 申し込み情報の更新
 * @param {ApplicationDto} data - 申込更新DTO
 * @returns {Object}
 */
function updateApplication(data) {
  try {
    if (!data || !data.id) {
      throw new Error('申し込みIDが指定されていません。');
    }
    SheetService.updateApplicationRow(data);
    return { success: true };
  } catch (error) {
    logError('updateApplication', error);
    return { success: false, error: error.message };
  }
}
