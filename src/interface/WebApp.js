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
    const template = HtmlService.createTemplateFromFile('interface/index');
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
    const rawContents = (e && e.postData && typeof e.postData.contents === 'string')
      ? e.postData.contents
      : '';

    let payload;
    let parseError = '';
    if (!rawContents) {
      parseError = 'リクエストボディが空です。';
    } else {
      try {
        payload = JSON.parse(rawContents);
      } catch (parseErr) {
        parseError = 'リクエストボディの JSON 解析に失敗しました。';
      }
    }

    responseBody = parseError
      ? ImportService.handleUpsertEventApplications(payload, queryToken, { parseError: parseError })
      : ImportService.handleUpsertEventApplications(payload, queryToken);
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
    const events = EventRepository.fetchEvents();
    const applications = ApplicationRepository.fetchApplications(null, events);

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

    const res = EventRegistrationService.registerEvent({
      event: data,
      discordChannel: data.discordChannel,
      notify: true
    });

    if (!res.success) {
      return { success: false, error: res.error };
    }

    return {
      success: true,
      eventId: res.eventId,
      discordChannelId: res.discordChannelId
    };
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

    const res = EventRegistrationService.updateEvent({ event: data });
    if (!res.success) {
      return { success: false, error: res.error };
    }

    return {
      success: true,
      calendarSync: res.calendarSync,
      calendarEventId: res.calendarEventId
    };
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

    const res = EventRegistrationService.registerApplication({
      application: data,
      notify: true
    });

    if (!res.success) {
      return { success: false, error: res.error };
    }

    return { success: true, applyId: res.applyId };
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
    ApplicationRepository.updateApplicationRow(data);
    return { success: true };
  } catch (error) {
    logError('updateApplication', error);
    return { success: false, error: error.message };
  }
}
