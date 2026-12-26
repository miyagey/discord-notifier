// ==================================================
// 【外部取込 API サービス (ImportService)】
// 外部監視エージェントからのイベント・申込一括登録 (doPost) 処理
// ==================================================

const IMPORT_ALLOWED_POLICIES = ['require_approval', 'create', 'skip'];
const IMPORT_LOCK_TIMEOUT_MS = 30000;

const IMPORT_MAX_APPLICATIONS = 50;
const IMPORT_LIMITS = {
  BRAND: 100,
  EVENT_NAME: 200,
  LOCATION: 100,
  SUMMARY: 2000,
  APPLY_NAME: 200,
  METHOD: 1000
};

const ImportService = {

  // ==================================================
  // 1. 公開エントリーポイント
  // ==================================================

  /**
   * 外部取込API (upsertEventApplications) のメイン処理
   * 認証はクエリパラメータ等から渡される authToken のみで行い、payload.token は参照しない。
   * @param {UpsertEventApplicationsRequest} payload - リクエストJSONオブジェクト
   * @param {string} [authToken] - クエリパラメータから取得した認証トークン
   * @returns {UpsertEventApplicationsResponse}
   */
  handleUpsertEventApplications(payload, authToken) {
    const dryRun = Boolean(payload && payload.dryRun === true);

    if (!this.verifyToken(authToken)) {
      return this.buildResponse({
        success: false,
        dryRun: dryRun,
        result: 'unauthorized',
        warnings: ['認証に失敗しました。']
      });
    }

    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return this.buildResponse({
        success: false,
        dryRun: false,
        result: 'validation_error',
        warnings: ['リクエストボディは JSON オブジェクトである必要があります。']
      });
    }

    const validationErrors = this.validateUpsertRequest(payload);
    if (validationErrors.length > 0) {
      return this.buildResponse({
        success: false,
        dryRun: dryRun,
        result: 'validation_error',
        warnings: validationErrors
      });
    }

    const normalizedReq = this.normalizeRequest(payload);

    if (normalizedReq.dryRun) {
      return this.executeUpsert(normalizedReq);
    }

    const lock = LockService.getScriptLock();
    try {
      lock.waitLock(IMPORT_LOCK_TIMEOUT_MS);
    } catch (lockErr) {
      logError('ImportService.handleUpsertEventApplications.waitLock', lockErr);
      return this.buildResponse({
        success: false,
        dryRun: false,
        result: 'lock_timeout',
        warnings: ['排他ロックの取得がタイムアウトしました。時間をおいて再試行してください。']
      });
    }

    try {
      return this.executeUpsert(normalizedReq);
    } finally {
      try {
        lock.releaseLock();
      } catch (releaseErr) {
        logError('ImportService.handleUpsertEventApplications.releaseLock', releaseErr);
      }
    }
  },

  // ==================================================
  // 2. オーケストレーション・判定処理
  // ==================================================

  /**
   * 正規化済みリクエストに対する重複判定・登録実行
   * @param {UpsertEventApplicationsRequest} req - 正規化済みリクエスト
   * @returns {UpsertEventApplicationsResponse}
   */
  executeUpsert(req) {
    const existingEvents = SheetService.fetchEvents();
    const shareResolution = resolveSharedDiscordChannel(req.options.discordChannel, existingEvents);
    if (!shareResolution.valid) {
      return this.buildResponse({
        success: false,
        dryRun: req.dryRun,
        result: 'validation_error',
        warnings: [shareResolution.error]
      });
    }

    const matchResult = matchExistingEvent(req.event, existingEvents);

    if (matchResult.status === 'ambiguous') {
      const candidateEventIds = matchResult.candidates.map(ev => ev.id).filter(Boolean);
      const reason = matchResult.reason ||
        `既存イベントの候補が複数または曖昧なため自動判定できませんでした (${candidateEventIds.join(', ')})。`;

      // 開催期間＋会場一致による ambiguous は、承認後の本実行 (newEventPolicy: "create" かつ dryRun: false) のみ続行を許可する
      const canProceedWithCreate =
        matchResult.matchType === 'date_location_overlap' &&
        req.options.newEventPolicy === 'create' &&
        !req.dryRun;

      if (canProceedWithCreate) {
        return this.handleNewEvent(req, {
          candidateEventIds: candidateEventIds,
          initialWarnings: [`${reason} newEventPolicy="create" のため新規登録を続行しました。`],
          sharedChannelId: shareResolution.sharedChannelId
        });
      }

      return this.buildResponse({
        success: false,
        dryRun: req.dryRun,
        result: 'ambiguous',
        candidateEventIds: candidateEventIds,
        warnings: [reason]
      });
    }

    if (matchResult.status === 'matched') {
      return this.handleMatchedEvent(req, matchResult.event, existingEvents);
    }

    return this.handleNewEvent(req, { sharedChannelId: shareResolution.sharedChannelId });
  },

  /**
   * 既存イベント一致時の処理
   * @param {UpsertEventApplicationsRequest} req
   * @param {EventDto} matchedEvent
   * @param {EventDto[]} existingEvents
   * @returns {UpsertEventApplicationsResponse}
   */
  handleMatchedEvent(req, matchedEvent, existingEvents) {
    const allApps = SheetService.fetchApplications(null, existingEvents);
    const eventApps = allApps.filter(ap => ap.eventId === matchedEvent.id);

    const { toAdd, skippedApplications, warnings } = classifyApplications(
      req.applications,
      matchedEvent.id,
      eventApps
    );

    if (toAdd.length === 0) {
      return this.buildResponse({
        success: true,
        dryRun: req.dryRun,
        result: 'duplicate',
        eventId: matchedEvent.id,
        createdEvent: false,
        skippedApplications: skippedApplications,
        warnings: warnings
      });
    }

    if (req.dryRun) {
      return this.buildResponse({
        success: true,
        dryRun: true,
        result: 'application_added',
        eventId: matchedEvent.id,
        createdEvent: false,
        addedApplicationIds: [],
        skippedApplications: skippedApplications,
        warnings: warnings
      });
    }

    const { addedIds, failedCount } = this.registerApplications(
      toAdd,
      matchedEvent,
      req.options.notify,
      skippedApplications,
      warnings
    );

    let result = 'application_added';
    let success = true;
    if (failedCount > 0 && addedIds.length > 0) {
      result = 'partial_success';
      success = true;
    } else if (failedCount > 0 && addedIds.length === 0) {
      result = 'internal_error';
      success = false;
    }

    return this.buildResponse({
      success: success,
      dryRun: false,
      result: result,
      eventId: matchedEvent.id,
      createdEvent: false,
      addedApplicationIds: addedIds,
      skippedApplications: skippedApplications,
      warnings: warnings
    });
  },

  /**
   * 新規イベント時の処理（ポリシー分岐）
   * @param {UpsertEventApplicationsRequest} req
   * @param {{ candidateEventIds?: string[], initialWarnings?: string[], sharedChannelId?: string|null }} [context]
   * @returns {UpsertEventApplicationsResponse}
   */
  handleNewEvent(req, context) {
    const policy = req.options.newEventPolicy;

    if (policy === 'require_approval') {
      return this.buildResponse({
        success: true,
        dryRun: req.dryRun,
        result: 'candidate_detected',
        eventId: null,
        createdEvent: false,
        wouldCreateEvent: false
      });
    }

    if (policy === 'skip') {
      return this.buildResponse({
        success: true,
        dryRun: req.dryRun,
        result: 'skipped',
        eventId: null,
        createdEvent: false,
        wouldCreateEvent: false
      });
    }

    if (req.dryRun) {
      return this.buildResponse({
        success: true,
        dryRun: true,
        result: 'event_created',
        eventId: null,
        createdEvent: false,
        wouldCreateEvent: true
      });
    }

    return this.registerNewEventAndApplications(req, context);
  },

  // ==================================================
  // 3. 既存サービス層を利用した登録処理
  // ==================================================

  /**
   * 新規イベントと申込一式を登録する
   * 二重化防止のため、シート書き込みを先に行い、成功後にカレンダー・Discord連携を行う。
   * @param {UpsertEventApplicationsRequest} req
   * @param {{ candidateEventIds?: string[], initialWarnings?: string[], sharedChannelId?: string|null }} [context]
   * @returns {UpsertEventApplicationsResponse}
   */
  registerNewEventAndApplications(req, context) {
    const candidateEventIds = (context && Array.isArray(context.candidateEventIds)) ? context.candidateEventIds : [];
    const warnings = (context && Array.isArray(context.initialWarnings)) ? context.initialWarnings.slice() : [];
    const discordChannelOpt = req.options.discordChannel;
    const sharedChannelId = (discordChannelOpt.mode === 'share' && context && context.sharedChannelId)
      ? context.sharedChannelId
      : null;

    const sanitizedEventDto = {
      brand: sanitizeSheetCellValue(req.event.brand),
      eventName: sanitizeSheetCellValue(req.event.name),
      startDate: req.event.startDate,
      endDate: req.event.endDate,
      location: sanitizeSheetCellValue(req.event.location),
      description: sanitizeSheetCellValue(req.event.summary),
      discordChannelId: sharedChannelId || ''
    };

    // 1. イベントマスターシートへ先に挿入（失敗時に外部予定・チャンネルを残さない）
    let eventId = null;
    try {
      eventId = SheetService.insertEvent(sanitizedEventDto, '');
    } catch (sheetErr) {
      logError('ImportService.registerNewEvent.insertEvent', sheetErr);
      warnings.push(`シートへのイベント書き込みが失敗しました: ${sheetErr.message}`);
      return this.buildResponse({
        success: false,
        dryRun: false,
        result: 'internal_error',
        eventId: null,
        discordChannelId: null,
        createdEvent: false,
        candidateEventIds: candidateEventIds,
        warnings: warnings
      });
    }

    const createdEventDto = { ...sanitizedEventDto, id: eventId };

    // 2. Google カレンダー同期 & ID書き戻し & カレンダー通知
    try {
      const calId = CalendarService.createAllDayEvent(createdEventDto);
      if (!calId) {
        warnings.push(`Google カレンダーへの予定登録がスキップまたは失敗しました (${eventId})。`);
      } else {
        const updatedCal = SheetService.updateCalendarEventId(eventId, calId);
        if (!updatedCal) {
          warnings.push(`Google カレンダー予定 (${calId}) のシート書き戻しに失敗しました (${eventId})。`);
        }
        if (req.options.notify) {
          DiscordService.notifyNewCalendarEvent([createdEventDto]);
        }
      }
    } catch (calErr) {
      logError('ImportService.registerNewEvent.calendarSync', calErr);
      warnings.push(`カレンダー同期または通知に失敗しました (${eventId}): ${calErr.message}`);
    }

    // 3. Discord チャンネルの扱い（create: 新規作成 / share: 既存共有 / none: 作成しない）
    let resultDiscordChannelId = null;
    if (discordChannelOpt.mode === 'share') {
      resultDiscordChannelId = sharedChannelId;
    } else if (discordChannelOpt.mode === 'create') {
      let createdChannelId = null;
      let createFailed = false;
      try {
        createdChannelId = DiscordService.createEventChannel(createdEventDto);
      } catch (chErr) {
        createFailed = true;
        logError('ImportService.registerNewEvent.createEventChannel', chErr);
        warnings.push(`Discord チャンネル作成に失敗しました (${eventId}): ${chErr.message}`);
      }

      if (!createFailed && !createdChannelId) {
        warnings.push(`Discord チャンネルの作成がスキップまたは失敗しました (${eventId})。`);
      } else if (createdChannelId) {
        resultDiscordChannelId = createdChannelId;
        createdEventDto.discordChannelId = createdChannelId;
        try {
          const updatedCh = SheetService.updateDiscordChannelId(eventId, createdChannelId);
          if (!updatedCh) {
            warnings.push(`Discord チャンネル (${createdChannelId}) のシート書き戻しに失敗しました (${eventId})。`);
          }
        } catch (writeBackErr) {
          logError('ImportService.registerNewEvent.updateDiscordChannelId', writeBackErr);
          warnings.push(`Discord チャンネル (${createdChannelId}) 作成後にシート書き戻しが失敗しました (${eventId}): ${writeBackErr.message}`);
        }
      }
    }

    // 4. 申込のリクエスト内重複分類と登録
    const classified = classifyApplications(req.applications, eventId, []);
    classified.warnings.forEach(w => warnings.push(w));

    const { addedIds, failedCount } = this.registerApplications(
      classified.toAdd,
      createdEventDto,
      req.options.notify,
      classified.skippedApplications,
      warnings
    );

    let result = 'event_created';
    let success = true;
    if (failedCount > 0) {
      result = 'partial_success';
      success = addedIds.length > 0;
    }

    return this.buildResponse({
      success: success,
      dryRun: false,
      result: result,
      eventId: eventId,
      discordChannelId: resultDiscordChannelId,
      createdEvent: true,
      candidateEventIds: candidateEventIds,
      addedApplicationIds: addedIds,
      skippedApplications: classified.skippedApplications,
      warnings: warnings
    });
  },

  /**
   * 申込配列を順次登録し、必要に応じて Discord 通知を行う
   * @param {ImportApplicationInput[]} applications
   * @param {EventDto} parentEvent
   * @param {boolean} shouldNotify
   * @param {Array<Object>} skippedApplications
   * @param {string[]} warnings
   * @returns {{ addedIds: string[], failedCount: number }}
   */
  registerApplications(applications, parentEvent, shouldNotify, skippedApplications, warnings) {
    const addedIds = [];
    let failedCount = 0;

    for (let i = 0; i < applications.length; i++) {
      const app = applications[i];
      const sheetAppDto = {
        eventId: parentEvent.id,
        brand: parentEvent.brand || '',
        eventName: parentEvent.eventName || '',
        applyName: sanitizeSheetCellValue(app.applyName),
        startDatetime: app.startDatetime || '',
        endDatetime: app.endDatetime || '',
        resultDatetime: app.resultDatetime || '',
        payEndDatetime: app.payEndDatetime || '',
        method: sanitizeSheetCellValue(app.method || '')
      };

      const notifyAppDto = {
        ...sheetAppDto,
        applyName: app.applyName,
        method: app.method || ''
      };

      let applyId = '';
      try {
        applyId = SheetService.insertApplication(sheetAppDto);
        addedIds.push(applyId);
      } catch (insertErr) {
        failedCount++;
        logError('ImportService.registerApplications.insertApplication', insertErr);
        warnings.push(`申込「${app.applyName}」の登録に失敗しました: ${insertErr.message}`);
        skippedApplications.push({
          applyName: app.applyName,
          reason: 'insert_failed',
          existingId: null
        });
        continue;
      }

      if (shouldNotify) {
        try {
          DiscordService.notifyNewApplication(notifyAppDto);
        } catch (notifyErr) {
          logError('ImportService.registerApplications.notifyDiscord', notifyErr);
          warnings.push(`申込「${app.applyName}」(${applyId}) 登録後の Discord 通知に失敗しました: ${notifyErr.message}`);
        }
      }
    }

    return { addedIds, failedCount };
  },

  // ==================================================
  // 4. 認証・入力検証・正規化ヘルパー
  // ==================================================

  /**
   * 期待される秘密トークンを取得する（Script Properties を最優先）
   * @returns {string}
   */
  getExpectedToken() {
    if (typeof PropertiesService !== 'undefined' && PropertiesService.getScriptProperties) {
      const propToken = PropertiesService.getScriptProperties().getProperty('IMPORT_API_TOKEN');
      if (typeof propToken === 'string' && propToken.length > 0) {
        return propToken;
      }
    }
    return (typeof IMPORT_API_TOKEN === 'string') ? IMPORT_API_TOKEN : '';
  },

  /**
   * Script Properties の IMPORT_API_TOKEN と照合する（未設定時は拒否）
   * @param {string} token
   * @returns {boolean}
   */
  verifyToken(token) {
    const expected = this.getExpectedToken();
    if (!expected || typeof token !== 'string' || token.length === 0) {
      return false;
    }
    return token === expected;
  },

  /**
   * リクエストパラメータのバリデーションを実行する
   * @param {Object} payload
   * @returns {string[]} エラーメッセージ配列
   */
  validateUpsertRequest(payload) {
    const errors = [];

    if (payload.action !== 'upsertEventApplications') {
      errors.push('action は "upsertEventApplications" である必要があります。');
    }

    if (payload.dryRun !== undefined && typeof payload.dryRun !== 'boolean') {
      errors.push('dryRun は boolean である必要があります。');
    }

    this.validateEventInput(payload.event, errors);
    this.validateApplicationsInput(payload.applications, errors);
    this.validateOptionsInput(payload.options, errors);

    return errors;
  },

  /**
   * event 入力オブジェクトを検証する
   * @param {Object} ev
   * @param {string[]} errors
   */
  validateEventInput(ev, errors) {
    if (!ev || typeof ev !== 'object' || Array.isArray(ev)) {
      errors.push('event オブジェクトは必須です。');
      return;
    }

    const optionalStrings = [
      { key: 'brand', max: IMPORT_LIMITS.BRAND },
      { key: 'location', max: IMPORT_LIMITS.LOCATION },
      { key: 'summary', max: IMPORT_LIMITS.SUMMARY }
    ];
    optionalStrings.forEach(({ key, max }) => {
      const val = ev[key];
      if (val !== undefined && val !== null) {
        if (typeof val !== 'string') {
          errors.push(`event.${key} は文字列である必要があります。`);
        } else if (val.length > max) {
          errors.push(`event.${key} は ${max} 文字以内である必要があります。`);
        }
      }
    });

    if (typeof ev.name !== 'string' || ev.name.trim() === '') {
      errors.push('event.name は必須です。');
    } else if (ev.name.trim().length > IMPORT_LIMITS.EVENT_NAME) {
      errors.push(`event.name は ${IMPORT_LIMITS.EVENT_NAME} 文字以内である必要があります。`);
    } else if (normalizeEventMatchText(ev.name) === '') {
      errors.push('event.name に記号以外の有効な文字を含める必要があります。');
    }

    if (!isValidDateString(ev.startDate)) {
      errors.push('event.startDate は yyyy-MM-dd 形式の有効な日付である必要があります。');
    }

    if (ev.endDate !== undefined && ev.endDate !== null && ev.endDate !== '') {
      if (!isValidDateString(ev.endDate)) {
        errors.push('event.endDate は yyyy-MM-dd 形式の有効な日付である必要があります。');
      } else if (isValidDateString(ev.startDate) && ev.endDate < ev.startDate) {
        errors.push('event.endDate は event.startDate 以降の日付である必要があります。');
      }
    }
  },

  /**
   * applications 入力配列を検証する
   * @param {Array} apps
   * @param {string[]} errors
   */
  validateApplicationsInput(apps, errors) {
    if (apps === undefined) return;
    if (!Array.isArray(apps)) {
      errors.push('applications は配列である必要があります。');
      return;
    }
    if (apps.length > IMPORT_MAX_APPLICATIONS) {
      errors.push(`applications は最大 ${IMPORT_MAX_APPLICATIONS} 件までです。`);
      return;
    }

    apps.forEach((app, idx) => {
      const prefix = `applications[${idx}]`;
      if (!app || typeof app !== 'object' || Array.isArray(app)) {
        errors.push(`${prefix} はオブジェクトである必要があります。`);
        return;
      }

      if (typeof app.applyName !== 'string' || app.applyName.trim() === '') {
        errors.push(`${prefix}.applyName は必須です。`);
      } else if (app.applyName.trim().length > IMPORT_LIMITS.APPLY_NAME) {
        errors.push(`${prefix}.applyName は ${IMPORT_LIMITS.APPLY_NAME} 文字以内である必要があります。`);
      } else if (normalizeEventMatchText(app.applyName) === '') {
        errors.push(`${prefix}.applyName に記号以外の有効な文字を含める必要があります。`);
      }

      const dtFields = ['startDatetime', 'endDatetime', 'resultDatetime', 'payEndDatetime'];
      dtFields.forEach(field => {
        const val = app[field];
        if (val !== undefined && val !== null && val !== '') {
          if (!isValidDatetimeString(val)) {
            errors.push(`${prefix}.${field} は yyyy-MM-dd HH:mm 形式の有効な日時である必要があります。`);
          }
        }
      });

      if (isValidDatetimeString(app.startDatetime) && isValidDatetimeString(app.endDatetime)) {
        if (app.startDatetime > app.endDatetime) {
          errors.push(`${prefix}.endDatetime は startDatetime 以降である必要があります。`);
        }
      }
      if (isValidDatetimeString(app.endDatetime) && isValidDatetimeString(app.resultDatetime)) {
        if (app.endDatetime > app.resultDatetime) {
          errors.push(`${prefix}.resultDatetime は endDatetime 以降である必要があります。`);
        }
      }
      if (isValidDatetimeString(app.resultDatetime) && isValidDatetimeString(app.payEndDatetime)) {
        if (app.resultDatetime > app.payEndDatetime) {
          errors.push(`${prefix}.payEndDatetime は resultDatetime 以降である必要があります。`);
        }
      }
      if (isValidDatetimeString(app.endDatetime) && isValidDatetimeString(app.payEndDatetime)) {
        if (app.endDatetime > app.payEndDatetime) {
          errors.push(`${prefix}.payEndDatetime は endDatetime 以降である必要があります。`);
        }
      }

      if (app.method !== undefined && app.method !== null && app.method !== '') {
        if (typeof app.method !== 'string') {
          errors.push(`${prefix}.method は文字列である必要があります。`);
        } else {
          const normalizedMethod = app.method.replace(/\r\n?/g, '\n').trim();
          if (normalizedMethod.length > IMPORT_LIMITS.METHOD) {
            errors.push(`${prefix}.method は ${IMPORT_LIMITS.METHOD} 文字以内である必要があります。`);
          } else if (hasDisallowedControlChars(app.method)) {
            errors.push(`${prefix}.method に不正な制御文字が含まれています。`);
          } else if (/\b(?:javascript|data|vbscript|file):/i.test(normalizedMethod)) {
            errors.push(`${prefix}.method に許可されていないURLスキームが含まれています。`);
          } else {
            const urlMatches = normalizedMethod.match(/https?:\/\/[^\s]*/gi) || [];
            const hasInvalidUrl = urlMatches.some(u => !isValidHttpUrl(u));
            if (hasInvalidUrl) {
              errors.push(`${prefix}.method 内の http(s) URL 形式が不正です。`);
            }
          }
        }
      }
    });
  },

  /**
   * options 入力オブジェクトを検証する
   * @param {Object} opts
   * @param {string[]} errors
   */
  validateOptionsInput(opts, errors) {
    if (opts === undefined) return;
    if (!opts || typeof opts !== 'object' || Array.isArray(opts)) {
      errors.push('options はオブジェクトである必要があります。');
      return;
    }
    if (opts.newEventPolicy !== undefined && !IMPORT_ALLOWED_POLICIES.includes(opts.newEventPolicy)) {
      errors.push(`options.newEventPolicy は ${IMPORT_ALLOWED_POLICIES.join(' / ')} のいずれかである必要があります。`);
    }
    validateDiscordChannelOption(opts.discordChannel, 'options.discordChannel').forEach(e => errors.push(e));
    if (opts.notify !== undefined && typeof opts.notify !== 'boolean') {
      errors.push('options.notify は boolean である必要があります。');
    }
  },

  /**
   * 検証済みリクエストをデフォルト値補完・トリミングして正規化する
   * @param {UpsertEventApplicationsRequest} payload
   * @returns {UpsertEventApplicationsRequest}
   */
  normalizeRequest(payload) {
    const ev = payload.event;
    const opts = payload.options || {};
    const apps = Array.isArray(payload.applications) ? payload.applications : [];

    return {
      action: payload.action,
      dryRun: payload.dryRun === true,
      event: {
        brand: String(ev.brand || '').trim(),
        name: String(ev.name || '').trim(),
        startDate: ev.startDate,
        endDate: (ev.endDate && String(ev.endDate).trim()) ? String(ev.endDate).trim() : ev.startDate,
        location: String(ev.location || '').trim(),
        summary: String(ev.summary || '').trim()
      },
      applications: apps.map(app => ({
        applyName: String(app.applyName || '').trim(),
        startDatetime: app.startDatetime ? String(app.startDatetime).trim() : '',
        endDatetime: app.endDatetime ? String(app.endDatetime).trim() : '',
        resultDatetime: app.resultDatetime ? String(app.resultDatetime).trim() : '',
        payEndDatetime: app.payEndDatetime ? String(app.payEndDatetime).trim() : '',
        method: app.method ? String(app.method).replace(/\r\n?/g, '\n').trim() : ''
      })),
      options: {
        newEventPolicy: opts.newEventPolicy || 'require_approval',
        discordChannel: normalizeDiscordChannelOption(opts.discordChannel),
        notify: opts.notify !== false
      }
    };
  },

  /**
   * 統一フォーマットのレスポンスオブジェクトを生成する
   * @param {Partial<UpsertEventApplicationsResponse>} params
   * @returns {UpsertEventApplicationsResponse}
   */
  buildResponse(params) {
    return {
      success: Boolean(params.success),
      dryRun: Boolean(params.dryRun),
      result: params.result,
      eventId: params.eventId !== undefined ? params.eventId : null,
      discordChannelId: params.discordChannelId !== undefined ? params.discordChannelId : null,
      createdEvent: Boolean(params.createdEvent),
      wouldCreateEvent: Boolean(params.wouldCreateEvent),
      candidateEventIds: Array.isArray(params.candidateEventIds) ? params.candidateEventIds : [],
      addedApplicationIds: Array.isArray(params.addedApplicationIds) ? params.addedApplicationIds : [],
      skippedApplications: Array.isArray(params.skippedApplications) ? params.skippedApplications : [],
      warnings: Array.isArray(params.warnings) ? params.warnings : []
    };
  }
};
