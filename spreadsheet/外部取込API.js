// ==================================================
// 【外部取込 API サービス (ImportService)】
// 外部監視エージェントからのイベント・申込一括登録 (doPost) 処理
// ==================================================

const IMPORT_ALLOWED_POLICIES = ['require_approval', 'create', 'skip'];
const IMPORT_LOCK_TIMEOUT_MS = 30000;
const EVENT_NEAR_DATE_DIFF_DAYS = 3;

const ImportService = {

  // ==================================================
  // 1. 公開エントリーポイント
  // ==================================================

  /**
   * 外部取込API (upsertEventApplications) のメイン処理
   * @param {UpsertEventApplicationsRequest} payload - リクエストJSONオブジェクト
   * @returns {UpsertEventApplicationsResponse}
   */
  handleUpsertEventApplications(payload) {
    const dryRun = Boolean(payload && payload.dryRun === true);

    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return this.buildResponse({
        success: false,
        dryRun: false,
        result: 'validation_error',
        warnings: ['リクエストボディは JSON オブジェクトである必要があります。']
      });
    }

    if (!this.verifyToken(payload.token)) {
      return this.buildResponse({
        success: false,
        dryRun: dryRun,
        result: 'unauthorized',
        warnings: ['認証に失敗しました。']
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
        result: 'validation_error',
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
    const matchResult = this.matchExistingEvent(req.event, existingEvents);

    if (matchResult.status === 'ambiguous') {
      const candidateIds = matchResult.candidates.map(ev => ev.id).filter(Boolean).join(', ');
      return this.buildResponse({
        success: false,
        dryRun: req.dryRun,
        result: 'ambiguous',
        warnings: [`既存イベントの候補が複数または曖昧なため自動判定できませんでした (${candidateIds})。`]
      });
    }

    if (matchResult.status === 'matched') {
      return this.handleMatchedEvent(req, matchResult.event, existingEvents);
    }

    return this.handleNewEvent(req);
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

    const { toAdd, skippedApplications, warnings } = this.classifyApplications(
      req.applications,
      matchedEvent,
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

    const addedApplicationIds = this.registerApplications(
      toAdd,
      matchedEvent,
      req.options.notify,
      warnings
    );

    return this.buildResponse({
      success: addedApplicationIds.length > 0,
      dryRun: false,
      result: 'application_added',
      eventId: matchedEvent.id,
      createdEvent: false,
      addedApplicationIds: addedApplicationIds,
      skippedApplications: skippedApplications,
      warnings: warnings
    });
  },

  /**
   * 新規イベント時の処理（ポリシー分岐）
   * @param {UpsertEventApplicationsRequest} req
   * @returns {UpsertEventApplicationsResponse}
   */
  handleNewEvent(req) {
    const policy = req.options.newEventPolicy;

    if (policy === 'require_approval') {
      return this.buildResponse({
        success: true,
        dryRun: req.dryRun,
        result: 'candidate_detected',
        eventId: null,
        createdEvent: false
      });
    }

    if (policy === 'skip') {
      return this.buildResponse({
        success: true,
        dryRun: req.dryRun,
        result: 'skipped',
        eventId: null,
        createdEvent: false
      });
    }

    if (req.dryRun) {
      return this.buildResponse({
        success: true,
        dryRun: true,
        result: 'event_created',
        eventId: null,
        createdEvent: true
      });
    }

    return this.registerNewEventAndApplications(req);
  },

  // ==================================================
  // 3. 既存サービス層を利用した登録処理
  // ==================================================

  /**
   * 新規イベントと申込一式を登録する
   * @param {UpsertEventApplicationsRequest} req
   * @returns {UpsertEventApplicationsResponse}
   */
  registerNewEventAndApplications(req) {
    const warnings = [];
    const eventDto = {
      brand: req.event.brand,
      eventName: req.event.name,
      startDate: req.event.startDate,
      endDate: req.event.endDate,
      location: req.event.location,
      description: req.event.summary
    };

    // 1. Google カレンダー同期 & カレンダー通知
    let calId = '';
    try {
      calId = CalendarService.createAllDayEvent(eventDto) || '';
      if (calId && req.options.notify) {
        DiscordService.notifyNewCalendarEvent([eventDto]);
      }
    } catch (calErr) {
      logError('ImportService.registerNewEvent.calendarSync', calErr);
      warnings.push(`カレンダー同期または通知に失敗しました: ${calErr.message}`);
    }

    // 2. イベントマスターシートへ挿入
    let eventId = null;
    try {
      eventId = SheetService.insertEvent(eventDto, calId);
    } catch (sheetErr) {
      logError('ImportService.registerNewEvent.insertEvent', sheetErr);
      const partialMsg = calId
        ? `カレンダー予定 (${calId}) 作成後にシートへのイベント書き込みが失敗しました: ${sheetErr.message}`
        : `シートへのイベント書き込みが失敗しました: ${sheetErr.message}`;
      warnings.push(partialMsg);
      return this.buildResponse({
        success: false,
        dryRun: false,
        result: 'validation_error',
        eventId: null,
        createdEvent: false,
        warnings: warnings
      });
    }

    const createdEventDto = { ...eventDto, id: eventId };

    // 3. Discord テキストチャンネル自動作成 & ID 書き戻し
    if (req.options.createDiscordChannel) {
      let discordChannelId = null;
      try {
        discordChannelId = DiscordService.createEventChannel(createdEventDto);
      } catch (chErr) {
        logError('ImportService.registerNewEvent.createEventChannel', chErr);
        warnings.push(`Discord チャンネル作成に失敗しました (${eventId}): ${chErr.message}`);
      }

      if (discordChannelId) {
        try {
          SheetService.updateDiscordChannelId(eventId, discordChannelId);
        } catch (writeBackErr) {
          logError('ImportService.registerNewEvent.updateDiscordChannelId', writeBackErr);
          warnings.push(`Discord チャンネル (${discordChannelId}) 作成後にシート書き戻しが失敗しました (${eventId}): ${writeBackErr.message}`);
        }
      }
    }

    // 4. 申込登録
    const addedApplicationIds = this.registerApplications(
      req.applications,
      createdEventDto,
      req.options.notify,
      warnings
    );

    return this.buildResponse({
      success: true,
      dryRun: false,
      result: 'event_created',
      eventId: eventId,
      createdEvent: true,
      addedApplicationIds: addedApplicationIds,
      skippedApplications: [],
      warnings: warnings
    });
  },

  /**
   * 申込配列を順次登録し、必要に応じて Discord 通知を行う
   * @param {ImportApplicationInput[]} applications
   * @param {EventDto} parentEvent
   * @param {boolean} shouldNotify
   * @param {string[]} warnings
   * @returns {string[]} 発行された申込ID配列
   */
  registerApplications(applications, parentEvent, shouldNotify, warnings) {
    const addedIds = [];

    for (let i = 0; i < applications.length; i++) {
      const app = applications[i];
      const appDto = {
        eventId: parentEvent.id,
        brand: parentEvent.brand || '',
        eventName: parentEvent.eventName || '',
        applyName: app.applyName,
        startDatetime: app.startDatetime || '',
        endDatetime: app.endDatetime || '',
        resultDatetime: app.resultDatetime || '',
        payEndDatetime: app.payEndDatetime || '',
        method: app.method || ''
      };

      let applyId = '';
      try {
        applyId = SheetService.insertApplication(appDto);
        addedIds.push(applyId);
      } catch (insertErr) {
        logError('ImportService.registerApplications.insertApplication', insertErr);
        warnings.push(`申込「${app.applyName}」の登録に失敗しました: ${insertErr.message}`);
        continue;
      }

      if (shouldNotify) {
        try {
          DiscordService.notifyNewApplication(appDto);
        } catch (notifyErr) {
          logError('ImportService.registerApplications.notifyDiscord', notifyErr);
          warnings.push(`申込「${app.applyName}」(${applyId}) 登録後の Discord 通知に失敗しました: ${notifyErr.message}`);
        }
      }
    }

    return addedIds;
  },

  // ==================================================
  // 4. 重複判定ロジック
  // ==================================================

  /**
   * 既存イベントとの一致判定を行う
   * @param {ImportEventInput} inputEvent
   * @param {EventDto[]} existingEvents
   * @returns {{ status: 'matched'|'ambiguous'|'none', event?: EventDto, candidates?: EventDto[] }}
   */
  matchExistingEvent(inputEvent, existingEvents) {
    const normInputName = normalizeEventMatchText(inputEvent.name);
    const normInputLocation = normalizeEventMatchText(inputEvent.location);

    // 第一候補: 正規化イベント名 + 開始日の一致
    const exactMatches = existingEvents.filter(ev =>
      normalizeEventMatchText(ev.eventName) === normInputName &&
      ev.startDate === inputEvent.startDate
    );

    if (exactMatches.length === 1) {
      return { status: 'matched', event: exactMatches[0] };
    }
    if (exactMatches.length > 1) {
      return { status: 'ambiguous', candidates: exactMatches };
    }

    // 第二候補: 正規化イベント名 + 会場一致 + 開催日が近い場合（日付違いの無条件同一視を避け ambiguous 扱い）
    if (normInputLocation) {
      const nearMatches = existingEvents.filter(ev => {
        if (normalizeEventMatchText(ev.eventName) !== normInputName) return false;
        if (normalizeEventMatchText(ev.location) !== normInputLocation) return false;
        return this.isNearOrOverlappingDate(ev.startDate, ev.endDate, inputEvent.startDate, inputEvent.endDate);
      });

      if (nearMatches.length > 0) {
        return { status: 'ambiguous', candidates: nearMatches };
      }
    }

    return { status: 'none' };
  },

  /**
   * 申込一覧を「新規追加」「重複スキップ」「更新候補」に分類する
   * @param {ImportApplicationInput[]} inputApps
   * @param {EventDto} matchedEvent
   * @param {ApplicationDto[]} existingApps
   * @returns {{ toAdd: ImportApplicationInput[], skippedApplications: Array<Object>, warnings: string[] }}
   */
  classifyApplications(inputApps, matchedEvent, existingApps) {
    const toAdd = [];
    const skippedApplications = [];
    const warnings = [];
    const seenKeys = new Set();

    for (let i = 0; i < inputApps.length; i++) {
      const app = inputApps[i];
      const normApplyName = normalizeEventMatchText(app.applyName);
      const normMethod = String(app.method || '').trim();

      // リクエスト内の重複も防止
      const reqKey = [
        matchedEvent.id,
        normApplyName,
        app.startDatetime || '',
        app.endDatetime || '',
        normMethod
      ].join('|');

      if (seenKeys.has(reqKey)) {
        skippedApplications.push({
          applyName: app.applyName,
          reason: 'duplicate_in_request',
          existingId: null
        });
        continue;
      }

      const exactMatch = existingApps.find(ex =>
        normalizeEventMatchText(ex.applyName) === normApplyName &&
        (ex.startDatetime || '') === (app.startDatetime || '') &&
        (ex.endDatetime || '') === (app.endDatetime || '') &&
        String(ex.method || '').trim() === normMethod
      );

      if (exactMatch) {
        skippedApplications.push({
          applyName: app.applyName,
          reason: 'duplicate',
          existingId: exactMatch.id
        });
        seenKeys.add(reqKey);
        continue;
      }

      // 同一イベント・同一受付名だが日時またはURLが異なる場合（締切延長等の更新候補）
      const sameNameMatch = existingApps.find(ex =>
        normalizeEventMatchText(ex.applyName) === normApplyName
      );

      if (sameNameMatch) {
        skippedApplications.push({
          applyName: app.applyName,
          reason: 'update_candidate',
          existingId: sameNameMatch.id
        });
        warnings.push(
          `受付「${app.applyName}」は既存申込 (${sameNameMatch.id}) と日時または申込方法が異なります（更新候補のため自動追加をスキップしました）。`
        );
        continue;
      }

      seenKeys.add(reqKey);
      toAdd.push(app);
    }

    return { toAdd, skippedApplications, warnings };
  },

  // ==================================================
  // 5. 認証・入力検証・正規化ヘルパー
  // ==================================================

  /**
   * Script Properties の IMPORT_API_TOKEN と照合する（未設定時は拒否）
   * @param {string} token
   * @returns {boolean}
   */
  verifyToken(token) {
    const expected = (typeof IMPORT_API_TOKEN === 'string') ? IMPORT_API_TOKEN : '';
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

    // event 検証
    if (!payload.event || typeof payload.event !== 'object' || Array.isArray(payload.event)) {
      errors.push('event オブジェクトは必須です。');
    } else {
      const ev = payload.event;
      if (typeof ev.name !== 'string' || ev.name.trim() === '') {
        errors.push('event.name は必須です。');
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
    }

    // applications 検証
    if (payload.applications !== undefined) {
      if (!Array.isArray(payload.applications)) {
        errors.push('applications は配列である必要があります。');
      } else {
        payload.applications.forEach((app, idx) => {
          const prefix = `applications[${idx}]`;
          if (!app || typeof app !== 'object' || Array.isArray(app)) {
            errors.push(`${prefix} はオブジェクトである必要があります。`);
            return;
          }
          if (typeof app.applyName !== 'string' || app.applyName.trim() === '') {
            errors.push(`${prefix}.applyName は必須です。`);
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
          if (app.method !== undefined && app.method !== null && app.method !== '') {
            if (typeof app.method !== 'string') {
              errors.push(`${prefix}.method は文字列である必要があります。`);
            } else {
              const trimmedMethod = app.method.trim();
              if (/^javascript:/i.test(trimmedMethod)) {
                errors.push(`${prefix}.method に不正なURLスキームが含まれています。`);
              } else if (/^https?:\/\//i.test(trimmedMethod) && !isValidHttpUrl(trimmedMethod)) {
                errors.push(`${prefix}.method の URL 形式が不正です。`);
              }
            }
          }
        });
      }
    }

    // options 検証
    if (payload.options !== undefined) {
      if (!payload.options || typeof payload.options !== 'object' || Array.isArray(payload.options)) {
        errors.push('options はオブジェクトである必要があります。');
      } else {
        const opts = payload.options;
        if (opts.newEventPolicy !== undefined && !IMPORT_ALLOWED_POLICIES.includes(opts.newEventPolicy)) {
          errors.push(`options.newEventPolicy は ${IMPORT_ALLOWED_POLICIES.join(' / ')} のいずれかである必要があります。`);
        }
        if (opts.createDiscordChannel !== undefined && typeof opts.createDiscordChannel !== 'boolean') {
          errors.push('options.createDiscordChannel は boolean である必要があります。');
        }
        if (opts.notify !== undefined && typeof opts.notify !== 'boolean') {
          errors.push('options.notify は boolean である必要があります。');
        }
      }
    }

    return errors;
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
        method: app.method ? String(app.method).trim() : ''
      })),
      options: {
        newEventPolicy: opts.newEventPolicy || 'require_approval',
        createDiscordChannel: opts.createDiscordChannel !== false,
        notify: opts.notify !== false
      }
    };
  },

  /**
   * 2つの日付範囲が近接または重複しているか判定する
   * @param {string} startA - yyyy-MM-dd
   * @param {string} endA - yyyy-MM-dd
   * @param {string} startB - yyyy-MM-dd
   * @param {string} endB - yyyy-MM-dd
   * @returns {boolean}
   */
  isNearOrOverlappingDate(startA, endA, startB, endB) {
    if (!isValidDateString(startA) || !isValidDateString(startB)) return false;
    const effEndA = isValidDateString(endA) ? endA : startA;
    const effEndB = isValidDateString(endB) ? endB : startB;

    if (startA <= effEndB && startB <= effEndA) return true;

    const msPerDay = 86400000;
    const diffMs = Math.abs(new Date(`${startA}T00:00:00Z`).getTime() - new Date(`${startB}T00:00:00Z`).getTime());
    return (diffMs / msPerDay) <= EVENT_NEAR_DATE_DIFF_DAYS;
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
      createdEvent: Boolean(params.createdEvent),
      addedApplicationIds: Array.isArray(params.addedApplicationIds) ? params.addedApplicationIds : [],
      skippedApplications: Array.isArray(params.skippedApplications) ? params.skippedApplications : [],
      warnings: Array.isArray(params.warnings) ? params.warnings : []
    };
  }
};
