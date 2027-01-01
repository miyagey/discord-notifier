import { describe, it, expect, vi } from 'vitest';
import { loadGasScripts } from './helpers/gasLoader.js';

function createRegistrationContext(options = {}) {
  const eventsStore = (options.events || []).map(ev => ({ ...ev }));
  const appsStore = (options.applications || []).map(ap => ({ ...ap }));
  let nextEvNum = options.nextEvNum || (eventsStore.length + 1);
  let nextApNum = options.nextApNum || (appsStore.length + 1);
  const logs = [];

  const sheetMock = {
    fetchEvents: vi.fn(() => eventsStore.map(ev => ({ ...ev }))),
    insertEvent: vi.fn((data, calId) => {
      if (options.failInsertEvent) throw new Error('insertEvent boom');
      const id = `EV-${String(nextEvNum++).padStart(3, '0')}`;
      eventsStore.push({
        id,
        ...data,
        calendarEventId: calId || ''
      });
      return id;
    }),
    updateEventRow: vi.fn((data) => {
      if (options.failUpdateEventRow) throw new Error('updateEventRow boom');
      const target = eventsStore.find(e => e.id === data.id);
      if (!target) throw new Error(`イベントID「${data.id}」が見つかりません。`);
      Object.assign(target, data);
    }),
    updateCalendarEventIdByRow: vi.fn((rowIndex, calId) => {
      if (options.failUpdateCalendarEventIdByRow && options.failUpdateCalendarEventIdByRow === rowIndex) {
        throw new Error(`writeBack boom row ${rowIndex}`);
      }
      const target = eventsStore.find(e => e.rowIndex === rowIndex);
      if (target) target.calendarEventId = calId;
    }),
    updateCalendarEventId: vi.fn((eventId, calId) => {
      if (options.failUpdateCalendarEventId) throw new Error('updateCalId boom');
      if (options.returnFalseUpdateCalendarEventId) return false;
      const target = eventsStore.find(e => e.id === eventId);
      if (target) target.calendarEventId = calId;
      return Boolean(target);
    }),
    updateDiscordChannelId: vi.fn((eventId, channelId) => {
      if (options.failUpdateDiscordChannelId) throw new Error('updateChannelId boom');
      if (options.returnFalseUpdateDiscordChannelId) return false;
      const target = eventsStore.find(e => e.id === eventId);
      if (target) target.discordChannelId = channelId;
      return Boolean(target);
    }),
    insertApplication: vi.fn((data) => {
      if (options.failInsertApplication) throw new Error('insertApplication boom');
      const id = `AP-${String(nextApNum++).padStart(3, '0')}`;
      appsStore.push({ id, ...data });
      return id;
    })
  };

  const CalendarClient = {
    createAllDayEvent: vi.fn((data) => {
      if (options.failCalendar) throw new Error('calendar boom');
      if (options.returnNullCalendar) return null;
      return `cal-${data.id}`;
    }),
    syncUpdatedEvent: vi.fn((data) => {
      if (options.failSyncCalendar) throw new Error('sync boom');
      if (data.calendarEventId) {
        return { status: 'updated', calendarEventId: data.calendarEventId };
      }
      return { status: 'recreated', calendarEventId: `cal-recreated-${data.id}` };
    })
  };

  const DiscordClient = {
    notifyNewCalendarEvent: vi.fn(() => {
      if (options.failNotifyCalendar) throw new Error('notifyCal boom');
    }),
    createEventChannel: vi.fn((data) => {
      if (options.failDiscordChannel) throw new Error('channel boom');
      if (options.returnNullDiscordChannel) return null;
      return `ch-${data.id}`;
    }),
    notifyNewApplication: vi.fn(() => {
      if (options.failNotifyApplication) throw new Error('notifyApp boom');
    })
  };

  const context = {
    EventRepository: sheetMock,
    ApplicationRepository: sheetMock,
    CalendarClient,
    DiscordClient,
    Logger: { log: vi.fn((msg) => logs.push(String(msg))) },
    console,
    Date,
    String,
    Array,
    Object,
    Set,
    JSON,
    Boolean,
    Math,
    isNaN,
    Utilities: { formatDate: (d) => String(d) }
  };

  const EventRegistrationService = loadGasScripts(
    context,
    ['application/EventRegistrationService.js', 'interface/WebApp.js'],
    'EventRegistrationService'
  );

  return {
    EventRegistrationService,
    createEvent: context.createEvent,
    updateEvent: context.updateEvent,
    createApplication: context.createApplication,
    EventRepository: sheetMock,
    ApplicationRepository: sheetMock,
    CalendarClient,
    DiscordClient,
    eventsStore,
    appsStore,
    logs
  };
}

describe('EventRegistrationService 単体テスト', () => {
  describe('registerEvent', () => {
    it('シート → カレンダー → ID書き戻し → 通知 → Discordチャンネル → ID書き戻し の順で実行すること', () => {
      const order = [];
      const env = createRegistrationContext({ nextEvNum: 10 });
      env.EventRepository.insertEvent.mockImplementationOnce((data) => {
        order.push('insertEvent');
        const id = 'EV-010';
        env.eventsStore.push({ id, ...data, calendarEventId: '' });
        return id;
      });
      env.CalendarClient.createAllDayEvent.mockImplementationOnce((ev) => {
        order.push('createAllDayEvent');
        return `cal-${ev.id}`;
      });
      env.EventRepository.updateCalendarEventId.mockImplementationOnce((id, calId) => {
        order.push('updateCalendarEventId');
        return true;
      });
      env.DiscordClient.notifyNewCalendarEvent.mockImplementationOnce(() => {
        order.push('notifyNewCalendarEvent');
      });
      env.DiscordClient.createEventChannel.mockImplementationOnce((ev) => {
        order.push('createEventChannel');
        return `ch-${ev.id}`;
      });
      env.EventRepository.updateDiscordChannelId.mockImplementationOnce(() => {
        order.push('updateDiscordChannelId');
        return true;
      });

      const res = env.EventRegistrationService.registerEvent({
        event: {
          brand: 'シャニ',
          eventName: 'テスト公演',
          startDate: '2027-05-01',
          endDate: '2027-05-02',
          location: '幕張メッセ',
          description: '概要'
        },
        discordChannel: { mode: 'create' },
        notify: true
      });

      expect(res.success).toBe(true);
      expect(res.eventId).toBe('EV-010');
      expect(res.calendarEventId).toBe('cal-EV-010');
      expect(res.discordChannelId).toBe('ch-EV-010');
      expect(res.warnings).toEqual([]);
      expect(order).toEqual([
        'insertEvent',
        'createAllDayEvent',
        'updateCalendarEventId',
        'notifyNewCalendarEvent',
        'createEventChannel',
        'updateDiscordChannelId'
      ]);
    });

    it('シート登録失敗時は外部APIを呼ばず success: false と warnings を返すこと', () => {
      const env = createRegistrationContext({ failInsertEvent: true });

      const res = env.EventRegistrationService.registerEvent({
        event: { brand: '学マス', eventName: '失敗テスト', startDate: '2027-06-01' },
        discordChannel: { mode: 'create' },
        notify: true
      });

      expect(res.success).toBe(false);
      expect(res.eventId).toBeNull();
      expect(res.calendarEventId).toBeNull();
      expect(res.discordChannelId).toBeNull();
      expect(res.error).toBe('insertEvent boom');
      expect(res.warnings[0]).toContain('シートへのイベント書き込みが失敗しました');
      expect(env.CalendarClient.createAllDayEvent).not.toHaveBeenCalled();
      expect(env.DiscordClient.createEventChannel).not.toHaveBeenCalled();
    });

    it('カレンダー・Discordチャンネル・通知が失敗しても警告として継続し success: true を返すこと', () => {
      const env = createRegistrationContext({
        nextEvNum: 20,
        failCalendar: true,
        failDiscordChannel: true
      });

      const res = env.EventRegistrationService.registerEvent({
        event: { brand: 'デレ', eventName: '部分失敗', startDate: '2027-07-01' },
        discordChannel: { mode: 'create' },
        notify: true
      });

      expect(res.success).toBe(true);
      expect(res.eventId).toBe('EV-020');
      expect(res.calendarEventId).toBeNull();
      expect(res.discordChannelId).toBeNull();
      expect(res.warnings.some(w => w.includes('カレンダー同期または通知に失敗しました'))).toBe(true);
      expect(res.warnings.some(w => w.includes('Discord チャンネル作成に失敗しました'))).toBe(true);
    });

    it('share / none / 不正オプション・事前解決済み sharedChannelId を正しく扱うこと', () => {
      const env = createRegistrationContext({
        events: [{
          id: 'EV-001',
          brand: 'シャニ',
          eventName: '共有元',
          startDate: '2027-05-01',
          discordChannelId: '111222333444'
        }],
        nextEvNum: 2
      });

      const shareRes = env.EventRegistrationService.registerEvent({
        event: { brand: 'シャニ', eventName: '共有先', startDate: '2027-05-02' },
        discordChannel: { mode: 'share', shareFromEventId: 'EV-001' },
        notify: false
      });
      expect(shareRes.success).toBe(true);
      expect(shareRes.discordChannelId).toBe('111222333444');
      expect(env.DiscordClient.notifyNewCalendarEvent).not.toHaveBeenCalled();
      expect(env.DiscordClient.createEventChannel).not.toHaveBeenCalled();

      env.EventRepository.fetchEvents.mockClear();
      const preResolvedRes = env.EventRegistrationService.registerEvent({
        event: { brand: 'シャニ', eventName: '事前解決共有', startDate: '2027-05-03' },
        discordChannel: { mode: 'share', shareFromEventId: 'EV-001' },
        notify: false,
        sharedChannelId: '999888777666'
      });
      expect(preResolvedRes.success).toBe(true);
      expect(preResolvedRes.discordChannelId).toBe('999888777666');
      expect(env.EventRepository.fetchEvents).not.toHaveBeenCalled();

      const noneRes = env.EventRegistrationService.registerEvent({
        event: { brand: 'シャニ', eventName: '作成なし', startDate: '2027-05-04' },
        discordChannel: { mode: 'none' },
        notify: false
      });
      expect(noneRes.success).toBe(true);
      expect(noneRes.discordChannelId).toBeNull();

      const invalidModeRes = env.EventRegistrationService.registerEvent({
        event: { brand: 'シャニ', eventName: '不正モード', startDate: '2027-05-05' },
        discordChannel: { mode: 'invalid' }
      });
      expect(invalidModeRes.success).toBe(false);
      expect(invalidModeRes.warnings[0]).toContain('discordChannel.mode');
    });

    it('数式インジェクション対策としてシート書き込み時に先頭記号をエスケープすること', () => {
      const env = createRegistrationContext({ nextEvNum: 30 });

      const res = env.EventRegistrationService.registerEvent({
        event: {
          brand: '=BRAND',
          eventName: '+EVENT',
          startDate: '2027-08-01',
          location: '@LOC',
          description: '-DESC'
        },
        discordChannel: { mode: 'none' },
        notify: false
      });

      expect(res.success).toBe(true);
      expect(env.eventsStore[0].brand).toBe("'=BRAND");
      expect(env.eventsStore[0].eventName).toBe("'+EVENT");
      expect(env.eventsStore[0].location).toBe("'@LOC");
      expect(env.eventsStore[0].description).toBe("'-DESC");
    });
  });

  describe('updateEvent', () => {
    it('既存予定の更新・再作成ID書き戻し・書き戻し失敗・シート失敗を正しく返すこと', () => {
      const envUpdated = createRegistrationContext({
        events: [{ id: 'EV-001', eventName: '旧', startDate: '2027-05-01', calendarEventId: 'cal-1' }]
      });
      const resUpdated = envUpdated.EventRegistrationService.updateEvent({
        event: { id: 'EV-001', eventName: '新', startDate: '2027-05-02' }
      });
      expect(resUpdated).toEqual({
        success: true,
        calendarSync: 'updated',
        calendarEventId: 'cal-1',
        warnings: []
      });

      const envWriteBackFail = createRegistrationContext({
        events: [{ id: 'EV-002', eventName: '旧', startDate: '2027-05-01', calendarEventId: '' }],
        returnFalseUpdateCalendarEventId: true
      });
      const resWriteBackFail = envWriteBackFail.EventRegistrationService.updateEvent({
        event: { id: 'EV-002', eventName: '新', startDate: '2027-05-02' }
      });
      expect(resWriteBackFail.success).toBe(true);
      expect(resWriteBackFail.calendarSync).toBe('failed');
      expect(resWriteBackFail.calendarEventId).toBe('cal-recreated-EV-002');
      expect(resWriteBackFail.warnings.some(w => w.includes('書き戻しに失敗'))).toBe(true);

      const envSheetFail = createRegistrationContext({
        events: [{ id: 'EV-003', eventName: '旧', startDate: '2027-05-01' }],
        failUpdateEventRow: true
      });
      const resSheetFail = envSheetFail.EventRegistrationService.updateEvent({
        event: { id: 'EV-003', eventName: '新', startDate: '2027-05-02' }
      });
      expect(resSheetFail.success).toBe(false);
      expect(resSheetFail.calendarSync).toBe('failed');
      expect(resSheetFail.error).toBe('updateEventRow boom');
    });
  });

  describe('syncUnregisteredCalendarEvents', () => {
    it('未登録イベントが空または null の場合はログ出力のみで終了し外部APIを呼ばないこと', () => {
      const env = createRegistrationContext();

      const resEmpty = env.EventRegistrationService.syncUnregisteredCalendarEvents([]);
      expect(resEmpty).toEqual({ registeredCount: 0, registeredEvents: [], warnings: [] });
      expect(env.logs).toContain('新しく登録するカレンダーイベントはありませんでした。');
      expect(env.CalendarClient.createAllDayEvent).not.toHaveBeenCalled();
      expect(env.EventRepository.updateCalendarEventIdByRow).not.toHaveBeenCalled();
      expect(env.DiscordClient.notifyNewCalendarEvent).not.toHaveBeenCalled();

      const resNull = env.EventRegistrationService.syncUnregisteredCalendarEvents(null);
      expect(resNull).toEqual({ registeredCount: 0, registeredEvents: [], warnings: [] });
    });

    it('カレンダー登録成功ごとにIDを書き戻し、完了後に一括で Discord 通知すること', () => {
      const order = [];
      const events = [
        { id: 'EV-001', rowIndex: 2, brand: '学マス', eventName: '公演1', startDate: '2027-05-01' },
        { id: 'EV-002', rowIndex: 3, brand: 'シャニ', eventName: '公演2', startDate: '2027-05-02' }
      ];
      const env = createRegistrationContext({ events });

      env.CalendarClient.createAllDayEvent.mockImplementation((ev) => {
        order.push(`create:${ev.id}`);
        return `cal-${ev.id}`;
      });
      env.EventRepository.updateCalendarEventIdByRow.mockImplementation((rowIndex, calId) => {
        order.push(`writeBack:${rowIndex}:${calId}`);
      });
      env.DiscordClient.notifyNewCalendarEvent.mockImplementation((evs) => {
        order.push(`notify:${evs.length}`);
      });

      const res = env.EventRegistrationService.syncUnregisteredCalendarEvents(events);

      expect(res.registeredCount).toBe(2);
      expect(res.warnings).toEqual([]);
      expect(res.registeredEvents.map(e => e.calendarEventId)).toEqual(['cal-EV-001', 'cal-EV-002']);
      expect(order).toEqual([
        'create:EV-001',
        'writeBack:2:cal-EV-001',
        'create:EV-002',
        'writeBack:3:cal-EV-002',
        'notify:2'
      ]);
    });

    it('ID書き戻しが失敗しても警告を記録して残りの登録と Discord 通知を継続すること', () => {
      const events = [
        { id: 'EV-001', rowIndex: 2, brand: '学マス', eventName: '公演1', startDate: '2027-05-01' },
        { id: 'EV-002', rowIndex: 3, brand: 'シャニ', eventName: '公演2', startDate: '2027-05-02' }
      ];
      const env = createRegistrationContext({ events, failUpdateCalendarEventIdByRow: 2 });

      const res = env.EventRegistrationService.syncUnregisteredCalendarEvents(events);

      expect(res.registeredCount).toBe(2);
      expect(res.warnings).toHaveLength(1);
      expect(res.warnings[0]).toContain('シート書き戻しに失敗しました (公演1)');
      expect(env.EventRepository.updateCalendarEventIdByRow).toHaveBeenCalledWith(2, 'cal-EV-001');
      expect(env.EventRepository.updateCalendarEventIdByRow).toHaveBeenCalledWith(3, 'cal-EV-002');
      expect(env.DiscordClient.notifyNewCalendarEvent).toHaveBeenCalledTimes(1);
    });

    it('createAllDayEvent が null を返したイベントは書き戻し・通知対象から除外すること', () => {
      const events = [
        { id: 'EV-001', rowIndex: 2, brand: '学マス', eventName: 'スキップ公演', startDate: '2027-05-01' }
      ];
      const env = createRegistrationContext({ events, returnNullCalendar: true });

      const res = env.EventRegistrationService.syncUnregisteredCalendarEvents(events);

      expect(res.registeredCount).toBe(0);
      expect(res.registeredEvents).toEqual([]);
      expect(env.EventRepository.updateCalendarEventIdByRow).not.toHaveBeenCalled();
      expect(env.DiscordClient.notifyNewCalendarEvent).not.toHaveBeenCalled();
    });
  });

  describe('registerApplication', () => {
    it('シートへはサニタイズ済み値を書き込み、通知へは元の文字列を渡すこと', () => {
      const env = createRegistrationContext({ nextApNum: 1 });
      const res = env.EventRegistrationService.registerApplication({
        application: {
          applyName: '=先行受付',
          method: '+https://example.com'
        },
        parentEvent: { id: 'EV-010', brand: 'SideM', eventName: 'ライブ' },
        notify: true
      });

      expect(res).toEqual({ success: true, applyId: 'AP-001', warnings: [] });
      expect(env.appsStore[0].eventId).toBe('EV-010');
      expect(env.appsStore[0].brand).toBe('SideM');
      expect(env.appsStore[0].applyName).toBe("'=先行受付");
      expect(env.appsStore[0].method).toBe("'+https://example.com");
      expect(env.DiscordClient.notifyNewApplication).toHaveBeenCalledWith(
        expect.objectContaining({
          eventId: 'EV-010',
          brand: 'SideM',
          eventName: 'ライブ',
          applyName: '=先行受付',
          method: '+https://example.com'
        })
      );
    });

    it('シート失敗時は success: false で通知せず、通知失敗時は warnings を返して success: true を維持すること', () => {
      const failSheetEnv = createRegistrationContext({ failInsertApplication: true });
      const failSheetRes = failSheetEnv.EventRegistrationService.registerApplication({
        application: { eventId: 'EV-001', applyName: '一般' },
        notify: true
      });
      expect(failSheetRes.success).toBe(false);
      expect(failSheetRes.applyId).toBeNull();
      expect(failSheetRes.warnings[0]).toContain('登録に失敗しました');
      expect(failSheetEnv.DiscordClient.notifyNewApplication).not.toHaveBeenCalled();

      const failNotifyEnv = createRegistrationContext({ failNotifyApplication: true, nextApNum: 5 });
      const failNotifyRes = failNotifyEnv.EventRegistrationService.registerApplication({
        application: { eventId: 'EV-001', applyName: '一般' },
        notify: true
      });
      expect(failNotifyRes.success).toBe(true);
      expect(failNotifyRes.applyId).toBe('AP-005');
      expect(failNotifyRes.warnings[0]).toContain('Discord 通知に失敗しました');
    });
  });

  describe('Webアプリ createApplication 入口経由', () => {
    it('必須検証・登録成功・通知失敗時の成功維持・シート失敗時のエラー返却を行うこと', () => {
      const env = createRegistrationContext({ nextApNum: 12, failNotifyApplication: true });

      const missingRes = env.createApplication({ eventId: 'EV-001', applyName: '' });
      expect(missingRes.success).toBe(false);
      expect(missingRes.error).toContain('受付名');

      const okRes = env.createApplication({
        eventId: 'EV-001',
        brand: '学マス',
        eventName: '初星公演',
        applyName: 'CD先行',
        endDatetime: '2027-01-10 23:59',
        method: 'https://example.com'
      });
      expect(okRes).toEqual({ success: true, applyId: 'AP-012' });

      const failEnv = createRegistrationContext({ failInsertApplication: true });
      const failRes = failEnv.createApplication({
        eventId: 'EV-001',
        applyName: 'CD先行'
      });
      expect(failRes).toEqual({ success: false, error: 'insertApplication boom' });
    });
  });
});
