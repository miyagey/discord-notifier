// ==================================================
// 【カレンダー操作】
// Google カレンダーへの終日イベント登録・予定取得処理
// ==================================================

/**
 * カレンダーサービスオブジェクト
 */
const CalendarService = {

  /**
   * 未登録イベントを Google カレンダーへ登録し、スプレッドシートへIDを書き戻す（一括同期処理）
   * @param {EventDto[]} unregisteredEvents - 未登録イベントDTO配列
   * @returns {number} 登録成功件数
   */
  syncEventsToSheet(unregisteredEvents) {
    if (!unregisteredEvents || unregisteredEvents.length === 0) {
      Logger.log("新しく登録するカレンダーイベントはありませんでした。");
      return 0;
    }

    const registeredEvents = [];

    for (const ev of unregisteredEvents) {
      const calId = this.createAllDayEvent(ev);

      if (calId) {
        ev.calendarEventId = calId;
        SheetService.updateMasterCalendarId(ev.rowIndex, calId);
        registeredEvents.push(ev);
      }
    }

    if (registeredEvents.length > 0) {
      DiscordService.notifyNewCalendarEvent(registeredEvents);
      Logger.log(`Discordへ ${registeredEvents.length} 件のカレンダー登録完了通知を送信しました。`);
    }

    return registeredEvents.length;
  },

  /**
   * 終日イベントを Google カレンダーに登録する
   * @param {EventDto} event - イベントDTO
   * @returns {string|null} 登録されたイベントID、失敗時は null
   */
  createAllDayEvent(event) {
    const calendar = this.getCalendar();
    if (!calendar || !event) return null;

    const params = this.buildAllDayEventParams(event);
    const options = {};
    if (params.location) options.location = params.location;
    if (params.description) options.description = params.description;

    const calEvent = calendar.createAllDayEvent(params.title, params.startDate, params.endDate, options);
    const eventId = calEvent.getId();
    Logger.log(`カレンダー登録成功: ${params.title} (ID: ${eventId})`);
    return eventId;
  },

  /**
   * 既存イベント更新に合わせて Google カレンダーの予定を同期する
   * カレンダーID未設定または予定が削除済みの場合は新規に再作成する
   * @param {EventDto} event - 更新後イベントDTO（calendarEventId を含む）
   * @returns {{ status: 'updated' | 'recreated' | 'failed', calendarEventId: string|null }}
   */
  syncUpdatedEvent(event) {
    const calendar = this.getCalendar();
    if (!calendar || !event) {
      return { status: 'failed', calendarEventId: null };
    }

    try {
      const calId = event.calendarEventId ? String(event.calendarEventId).trim() : "";
      if (calId) {
        const calEvent = calendar.getEventById(calId);
        if (calEvent) {
          const params = this.buildAllDayEventParams(event);
          calEvent.setTitle(params.title);
          calEvent.setAllDayDates(params.startDate, params.endDate);
          calEvent.setLocation(params.location);
          calEvent.setDescription(params.description);
          Logger.log(`カレンダー予定更新成功: ${params.title} (ID: ${calId})`);
          return { status: 'updated', calendarEventId: calId };
        }
        Logger.log(`カレンダー予定が見つからないため再作成します (旧ID: ${calId})`);
      }

      const newCalId = this.createAllDayEvent(event);
      if (!newCalId) {
        return { status: 'failed', calendarEventId: null };
      }
      return { status: 'recreated', calendarEventId: newCalId };
    } catch (err) {
      logError('CalendarService.syncUpdatedEvent', err);
      return { status: 'failed', calendarEventId: null };
    }
  },

  /**
   * 終日イベント登録・更新用のパラメータを構築する（内部ヘルパー）
   * @param {EventDto} event - イベントDTO
   * @returns {{ title: string, startDate: Date, endDate: Date, location: string, description: string }}
   */
  buildAllDayEventParams(event) {
    const title = formatCalendarEventTitle(event.brand, event.eventName);
    const startDate = new Date(event.startDate);
    const endDate = new Date(event.endDate || event.startDate);

    // Googleカレンダーの仕様上、終日イベントの終了日は翌日0:00を指定する
    endDate.setDate(endDate.getDate() + 1);

    return {
      title: title,
      startDate: startDate,
      endDate: endDate,
      location: event.location || "",
      description: event.description || ""
    };
  },

  /**
   * 明日の予定イベント一覧を取得する
   * @param {Date} [baseDate] - 基準日 (省略時は現在日時)
   * @returns {EventDto[]} イベントDTO配列
   */
  getTomorrowEvents(baseDate) {
    const calendar = this.getCalendar();
    if (!calendar) return [];

    const today = baseDate ? new Date(baseDate) : new Date();

    const tomorrowStart = new Date(today);
    tomorrowStart.setDate(today.getDate() + 1);
    tomorrowStart.setHours(0, 0, 0, 0);

    const tomorrowEnd = new Date(tomorrowStart);
    tomorrowEnd.setHours(23, 59, 59, 999);

    const calEvents = calendar.getEvents(tomorrowStart, tomorrowEnd);

    return calEvents.map(event => {
      const fullTitle = event.getTitle();
      const brandMatch = fullTitle.match(/^【(.*?)】(.*)$/);
      const brand = brandMatch ? brandMatch[1] : "";
      const eventName = brandMatch ? brandMatch[2].trim() : fullTitle;
      const start = event.getStartTime();
      const end = event.getEndTime();

      return {
        title: fullTitle,
        brand: brand,
        eventName: eventName,
        startDate: formatDateJST(start, "yyyy-MM-dd"),
        endDate: formatDateJST(end, "yyyy-MM-dd"),
        startTime: start,
        endTime: end,
        isAllDay: event.isAllDayEvent(),
        location: event.getLocation() || "",
        description: event.getDescription() || "",
        calendarEventId: event.getId()
      };
    });
  },

  /**
   * 既存の登録済みカレンダー予定について、タイトル末尾に「(システム登録)」が未付与のものに付与する
   * @param {EventDto[]} events - イベントDTO配列
   * @returns {{ totalWithCalId: number, updated: number, alreadySuffixed: number, notFound: number }} 処理結果サマリー
   */
  appendSystemSuffixToExistingEvents(events) {
    const summary = { totalWithCalId: 0, updated: 0, alreadySuffixed: 0, notFound: 0 };
    const calendar = this.getCalendar();
    if (!calendar || !events || events.length === 0) return summary;

    for (const ev of events) {
      const calId = ev.calendarEventId ? String(ev.calendarEventId).trim() : "";
      if (!calId) continue;

      summary.totalWithCalId++;

      try {
        const calEvent = calendar.getEventById(calId);
        if (!calEvent) {
          Logger.log(`カレンダー予定が見つかりません (ID: ${calId}, イベント: ${ev.eventName || ""})`);
          summary.notFound++;
          continue;
        }

        const currentTitle = calEvent.getTitle() || "";
        if (currentTitle.endsWith(CALENDAR_SYSTEM_SUFFIX)) {
          summary.alreadySuffixed++;
          continue;
        }

        const newTitle = appendCalendarSystemSuffix(currentTitle);
        if (!newTitle) {
          summary.notFound++;
          continue;
        }

        calEvent.setTitle(newTitle);
        summary.updated++;
        Logger.log(`タイトル更新: "${currentTitle}" -> "${newTitle}" (ID: ${calId})`);
        Utilities.sleep(100);
      } catch (err) {
        logError(`CalendarService.appendSystemSuffixToExistingEvents (${calId})`, err);
        summary.notFound++;
      }
    }

    return summary;
  },

  /**
   * カレンダーインスタンスを取得する（内部ヘルパー）
   * @returns {GoogleAppsScript.Calendar.Calendar|null}
   */
  getCalendar() {
    if (!CALENDAR_ID) {
      Logger.log("CALENDAR_ID が設定されていません。");
      return null;
    }
    const cal = CalendarApp.getCalendarById(CALENDAR_ID);
    if (!cal) {
      Logger.log(`カレンダーID「${CALENDAR_ID}」が見つかりません。`);
      return null;
    }
    return cal;
  }
};
