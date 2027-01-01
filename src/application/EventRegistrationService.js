// ==================================================
// 【イベント登録サービス (EventRegistrationService)】
// Web UI および外部取込APIで共有するイベント・申込登録アプリケーション層
// ==================================================

const EventRegistrationService = {

  /**
   * イベントを新規登録する（シート登録 → カレンダー登録・ID書き戻し・通知 → Discordチャンネル3択）
   * シート登録に失敗した場合は外部リソースを作成せず失敗を返す。
   * シート登録成功後のカレンダー・Discordチャンネル・通知の失敗は warnings として継続する。
   * @param {RegisterEventParams} params - 登録パラメータ
   * @returns {RegisterEventResult} 登録結果
   */
  registerEvent({ event, discordChannel, notify = true, sharedChannelId = null } = {}) {
    const warnings = [];
    const discordChannelErrors = validateDiscordChannelOption(discordChannel, 'discordChannel');
    if (discordChannelErrors.length > 0) {
      const errorMsg = discordChannelErrors.join(' ');
      return {
        success: false,
        eventId: null,
        calendarEventId: null,
        discordChannelId: null,
        error: errorMsg,
        warnings: [errorMsg]
      };
    }

    const discordChannelOpt = normalizeDiscordChannelOption(discordChannel);
    let resolvedSharedChannelId = sharedChannelId ? String(sharedChannelId).trim() : null;

    if (discordChannelOpt.mode === 'share' && !resolvedSharedChannelId) {
      const existingEvents = EventRepository.fetchEvents();
      const shareResolution = resolveSharedDiscordChannel(discordChannelOpt, existingEvents);
      if (!shareResolution.valid) {
        return {
          success: false,
          eventId: null,
          calendarEventId: null,
          discordChannelId: null,
          error: shareResolution.error,
          warnings: [shareResolution.error]
        };
      }
      resolvedSharedChannelId = shareResolution.sharedChannelId;
    }

    const sheetEventDto = {
      brand: sanitizeSheetCellValue(event.brand || ''),
      eventName: sanitizeSheetCellValue(event.eventName || ''),
      startDate: event.startDate,
      endDate: event.endDate || event.startDate,
      location: sanitizeSheetCellValue(event.location || ''),
      description: sanitizeSheetCellValue(event.description || ''),
      discordChannelId: (discordChannelOpt.mode === 'share' && resolvedSharedChannelId) ? resolvedSharedChannelId : ''
    };

    // 1. イベントマスターシートへ先に挿入（失敗時に外部予定・チャンネルを残さない）
    let eventId = null;
    try {
      eventId = EventRepository.insertEvent(sheetEventDto, '');
    } catch (sheetErr) {
      logError('EventRegistrationService.registerEvent.insertEvent', sheetErr);
      warnings.push(`シートへのイベント書き込みが失敗しました: ${sheetErr.message}`);
      return {
        success: false,
        eventId: null,
        calendarEventId: null,
        discordChannelId: null,
        error: sheetErr.message,
        warnings: warnings
      };
    }

    const createdEvent = { ...sheetEventDto, id: eventId };

    // 2. Google カレンダー同期 & ID書き戻し & カレンダー通知
    let calendarEventId = null;
    try {
      const calId = CalendarClient.createAllDayEvent(createdEvent);
      if (!calId) {
        warnings.push(`Google カレンダーへの予定登録がスキップまたは失敗しました (${eventId})。`);
      } else {
        calendarEventId = calId;
        const updatedCal = EventRepository.updateCalendarEventId(eventId, calId);
        if (!updatedCal) {
          warnings.push(`Google カレンダー予定 (${calId}) のシート書き戻しに失敗しました (${eventId})。`);
        }
        if (notify) {
          DiscordClient.notifyNewCalendarEvent([createdEvent]);
        }
      }
    } catch (calErr) {
      logError('EventRegistrationService.registerEvent.calendarSync', calErr);
      warnings.push(`カレンダー同期または通知に失敗しました (${eventId}): ${calErr.message}`);
    }

    // 3. Discord チャンネルの扱い（create: 新規作成 / share: 既存共有 / none: 作成しない）
    let discordChannelId = null;
    if (discordChannelOpt.mode === 'share') {
      discordChannelId = resolvedSharedChannelId;
    } else if (discordChannelOpt.mode === 'create') {
      let createdChannelId = null;
      let createFailed = false;
      try {
        createdChannelId = DiscordClient.createEventChannel(createdEvent);
      } catch (chErr) {
        createFailed = true;
        logError('EventRegistrationService.registerEvent.createEventChannel', chErr);
        warnings.push(`Discord チャンネル作成に失敗しました (${eventId}): ${chErr.message}`);
      }

      if (!createFailed && !createdChannelId) {
        warnings.push(`Discord チャンネルの作成がスキップまたは失敗しました (${eventId})。`);
      } else if (createdChannelId) {
        discordChannelId = createdChannelId;
        createdEvent.discordChannelId = createdChannelId;
        try {
          const updatedCh = EventRepository.updateDiscordChannelId(eventId, createdChannelId);
          if (!updatedCh) {
            warnings.push(`Discord チャンネル (${createdChannelId}) のシート書き戻しに失敗しました (${eventId})。`);
          }
        } catch (writeBackErr) {
          logError('EventRegistrationService.registerEvent.updateDiscordChannelId', writeBackErr);
          warnings.push(`Discord チャンネル (${createdChannelId}) 作成後にシート書き戻しが失敗しました (${eventId}): ${writeBackErr.message}`);
        }
      }
    }

    return {
      success: true,
      eventId: eventId,
      calendarEventId: calendarEventId,
      discordChannelId: discordChannelId,
      event: createdEvent,
      warnings: warnings
    };
  },

  /**
   * イベント情報を更新し、Google カレンダー予定を同期する（予定がなければ再作成してIDを書き戻す）
   * カレンダー同期失敗時もシート更新自体は成功扱いとし、calendarSync='failed' を返す。
   * @param {{ event: EventDto }} params - 更新パラメータ
   * @returns {UpdateEventResult} 更新結果
   */
  updateEvent({ event } = {}) {
    const warnings = [];
    let savedCalendarEventId = '';

    try {
      const existingEvents = EventRepository.fetchEvents();
      const existingEvent = existingEvents.find(ev => String(ev.id || '').trim() === String(event.id).trim());
      savedCalendarEventId = existingEvent ? (existingEvent.calendarEventId || '') : '';

      EventRepository.updateEventRow(event);
    } catch (sheetErr) {
      logError('EventRegistrationService.updateEvent.updateEventRow', sheetErr);
      warnings.push(sheetErr.message);
      return {
        success: false,
        calendarSync: 'failed',
        calendarEventId: null,
        error: sheetErr.message,
        warnings: warnings
      };
    }

    let calendarSync = 'failed';
    let calendarEventId = null;
    try {
      const syncResult = CalendarClient.syncUpdatedEvent({
        ...event,
        calendarEventId: savedCalendarEventId
      });
      calendarSync = (syncResult && syncResult.status) ? syncResult.status : 'failed';
      calendarEventId = (syncResult && syncResult.calendarEventId) ? syncResult.calendarEventId : null;

      if (calendarSync === 'recreated' && calendarEventId) {
        const written = EventRepository.updateCalendarEventId(event.id, calendarEventId);
        if (!written) {
          logError('EventRegistrationService.updateEvent.updateCalendarEventId', new Error(`カレンダーID書き戻し失敗 (${event.id})`));
          warnings.push(`Google カレンダー予定 (${calendarEventId}) のシート書き戻しに失敗しました (${event.id})。`);
          calendarSync = 'failed';
        }
      }
    } catch (calErr) {
      logError('EventRegistrationService.updateEvent.calendarSync', calErr);
      warnings.push(`カレンダー同期に失敗しました (${event.id}): ${calErr.message}`);
      calendarSync = 'failed';
      calendarEventId = null;
    }

    return {
      success: true,
      calendarSync: calendarSync,
      calendarEventId: calendarEventId,
      warnings: warnings
    };
  },

  /**
   * 未登録イベントを Google カレンダーへ順次登録し、シートへのID書き戻しと完了通知を行う
   * 書き戻し・通知の失敗は警告として記録し、処理を継続する。
   * @param {EventDto[]} unregisteredEvents - 未登録イベントDTO配列
   * @returns {{ registeredCount: number, registeredEvents: EventDto[], warnings: string[] }}
   */
  syncUnregisteredCalendarEvents(unregisteredEvents) {
    const warnings = [];
    if (!unregisteredEvents || unregisteredEvents.length === 0) {
      Logger.log("新しく登録するカレンダーイベントはありませんでした。");
      return { registeredCount: 0, registeredEvents: [], warnings: warnings };
    }

    const registeredEvents = [];

    for (const ev of unregisteredEvents) {
      const calId = CalendarClient.createAllDayEvent(ev);

      if (calId) {
        const registeredEvent = { ...ev, calendarEventId: calId };
        try {
          EventRepository.updateCalendarEventIdByRow(ev.rowIndex, calId);
        } catch (writeBackErr) {
          const label = ev.eventName || ev.id || `row:${ev.rowIndex}`;
          logError('EventRegistrationService.syncUnregisteredCalendarEvents.updateCalendarEventIdByRow', writeBackErr);
          warnings.push(`Google カレンダー予定 (${calId}) のシート書き戻しに失敗しました (${label}): ${writeBackErr.message}`);
        }
        registeredEvents.push(registeredEvent);
      }
    }

    if (registeredEvents.length > 0) {
      try {
        DiscordClient.notifyNewCalendarEvent(registeredEvents);
        Logger.log(`Discordへ ${registeredEvents.length} 件のカレンダー登録完了通知を送信しました。`);
      } catch (notifyErr) {
        logError('EventRegistrationService.syncUnregisteredCalendarEvents.notifyNewCalendarEvent', notifyErr);
        warnings.push(`カレンダー登録完了の Discord 通知に失敗しました: ${notifyErr.message}`);
      }
    }

    return {
      registeredCount: registeredEvents.length,
      registeredEvents: registeredEvents,
      warnings: warnings
    };
  },

  /**
   * 申し込み情報を新規登録し、必要に応じて Discord 通知を行う
   * シート登録成功後の通知失敗は warnings として継続し、全体を失敗にしない。
   * @param {RegisterApplicationParams} params - 登録パラメータ
   * @returns {RegisterApplicationResult} 登録結果
   */
  registerApplication({ application, parentEvent, notify = true } = {}) {
    const warnings = [];
    const resolvedEventId = (parentEvent && parentEvent.id !== undefined)
      ? parentEvent.id
      : (application.eventId || '');
    const resolvedBrand = (parentEvent && parentEvent.brand !== undefined)
      ? (parentEvent.brand || '')
      : (application.brand || '');
    const resolvedEventName = (parentEvent && parentEvent.eventName !== undefined)
      ? (parentEvent.eventName || '')
      : (application.eventName || '');

    const baseAppDto = {
      eventId: resolvedEventId,
      brand: resolvedBrand,
      eventName: resolvedEventName,
      applyName: application.applyName,
      startDatetime: application.startDatetime || '',
      endDatetime: application.endDatetime || '',
      resultDatetime: application.resultDatetime || '',
      payEndDatetime: application.payEndDatetime || '',
      method: application.method || ''
    };

    const sheetAppDto = {
      ...baseAppDto,
      applyName: sanitizeSheetCellValue(baseAppDto.applyName),
      method: sanitizeSheetCellValue(baseAppDto.method)
    };

    let applyId = null;
    try {
      applyId = ApplicationRepository.insertApplication(sheetAppDto);
    } catch (insertErr) {
      logError('EventRegistrationService.registerApplication.insertApplication', insertErr);
      warnings.push(`申込「${baseAppDto.applyName}」の登録に失敗しました: ${insertErr.message}`);
      return {
        success: false,
        applyId: null,
        error: insertErr.message,
        warnings: warnings
      };
    }

    if (notify) {
      try {
        DiscordClient.notifyNewApplication(baseAppDto);
      } catch (notifyErr) {
        logError('EventRegistrationService.registerApplication.notifyDiscord', notifyErr);
        warnings.push(`申込「${baseAppDto.applyName}」(${applyId}) 登録後の Discord 通知に失敗しました: ${notifyErr.message}`);
      }
    }

    return {
      success: true,
      applyId: applyId,
      warnings: warnings
    };
  }
};
