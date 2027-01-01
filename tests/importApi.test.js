import { describe, it, expect, beforeEach, vi } from 'vitest';
import { loadGasScripts } from './helpers/gasLoader.js';

function createImportContext(options = {}) {
  const eventsStore = (options.events || []).map(ev => ({ ...ev }));
  const appsStore = (options.applications || []).map(ap => ({ ...ap }));
  let nextEvNum = options.nextEvNum || (eventsStore.length + 1);
  let nextApNum = options.nextApNum || (appsStore.length + 1);

  const logs = [];
  const lockCalls = { waitLock: 0, releaseLock: 0 };

  const sheetMock = {
    fetchEvents: vi.fn(() => eventsStore.map(ev => ({ ...ev }))),
    fetchApplications: vi.fn((_sheet, evs) => appsStore.map(ap => ({ ...ap }))),
    insertEvent: vi.fn((data, calId) => {
      if (options.failInsertEvent) {
        throw new Error('Sheet insertEvent failed');
      }
      const id = `EV-${String(nextEvNum++).padStart(3, '0')}`;
      eventsStore.push({
        id,
        brand: data.brand || '',
        eventName: data.eventName,
        startDate: data.startDate,
        endDate: data.endDate || data.startDate,
        location: data.location || '',
        description: data.description || '',
        calendarEventId: calId || '',
        discordChannelId: data.discordChannelId || ''
      });
      return id;
    }),
    updateEventRow: vi.fn((data) => {
      const target = eventsStore.find(e => e.id === data.id);
      if (!target) {
        throw new Error(`イベントID「${data.id}」の行が見つかりません。`);
      }
      target.brand = data.brand || '';
      target.eventName = data.eventName || '';
      target.startDate = data.startDate || '';
      target.endDate = data.endDate || target.startDate;
      target.location = data.location || '';
      target.description = data.description || '';
    }),
    updateDiscordChannelId: vi.fn((eventId, channelId) => {
      if (options.failUpdateDiscordChannelId) {
        throw new Error('Sheet updateDiscordChannelId failed');
      }
      if (options.returnFalseUpdateDiscordChannelId) {
        return false;
      }
      const target = eventsStore.find(e => e.id === eventId);
      if (target) target.discordChannelId = channelId;
      return Boolean(target);
    }),
    updateCalendarEventId: vi.fn((eventId, calId) => {
      if (options.returnFalseUpdateCalendarEventId) {
        return false;
      }
      const target = eventsStore.find(e => e.id === eventId);
      if (target) target.calendarEventId = calId;
      return Boolean(target);
    }),
    insertApplication: vi.fn((data) => {
      if (typeof options.failInsertApplication === 'function' && options.failInsertApplication(data)) {
        throw new Error('Sheet insertApplication failed');
      }
      const id = `AP-${String(nextApNum++).padStart(3, '0')}`;
      appsStore.push({
        id,
        eventId: data.eventId,
        brand: data.brand || '',
        eventName: data.eventName || '',
        applyName: data.applyName,
        startDatetime: data.startDatetime || '',
        endDatetime: data.endDatetime || '',
        resultDatetime: data.resultDatetime || '',
        payEndDatetime: data.payEndDatetime || '',
        method: data.method || ''
      });
      return id;
    })
  };

  const CalendarClient = {
    createAllDayEvent: vi.fn((data) => {
      if (options.failCalendar) {
        throw new Error('Calendar error');
      }
      if (options.returnNullCalendar) {
        return null;
      }
      return `cal-${data.startDate}`;
    }),
    syncUpdatedEvent: vi.fn((data) => {
      if (options.syncUpdatedEventImpl) {
        return options.syncUpdatedEventImpl(data);
      }
      if (options.failSyncCalendar) {
        throw new Error('Calendar sync error');
      }
      if (data.calendarEventId) {
        return { status: 'updated', calendarEventId: data.calendarEventId };
      }
      return { status: 'recreated', calendarEventId: `cal-recreated-${data.startDate}` };
    })
  };

  const DiscordClient = {
    notifyNewCalendarEvent: vi.fn(),
    createEventChannel: vi.fn((data) => {
      if (options.failDiscordChannel) {
        throw new Error('Discord channel error');
      }
      if (options.returnNullDiscordChannel) {
        return null;
      }
      return `ch-${data.id}`;
    }),
    notifyNewApplication: vi.fn()
  };

  const LockService = {
    getScriptLock: vi.fn(() => ({
      waitLock: vi.fn(() => {
        if (options.failWaitLock) {
          throw new Error('Lock timeout');
        }
        lockCalls.waitLock++;
      }),
      releaseLock: vi.fn(() => { lockCalls.releaseLock++; })
    }))
  };

  const PropertiesService = {
    getScriptProperties: vi.fn(() => ({
      getProperty: vi.fn((key) => {
        if (key === 'IMPORT_API_TOKEN' && options.scriptPropertyToken !== undefined) {
          return options.scriptPropertyToken;
        }
        return '';
      })
    }))
  };

  const ContentService = {
    MimeType: { JSON: 'application/json' },
    createTextOutput: vi.fn((text) => {
      const out = {
        _content: text,
        _mimeType: null,
        setMimeType(mt) {
          out._mimeType = mt;
          return out;
        },
        getContent() {
          return out._content;
        }
      };
      return out;
    })
  };

  const context = {
    IMPORT_API_TOKEN: options.token !== undefined ? options.token : 'secret-token-123',
    PropertiesService,
    EventRepository: sheetMock,
    ApplicationRepository: sheetMock,
    CalendarClient,
    DiscordClient,
    LockService,
    ContentService,
    Logger: {
      log: vi.fn((msg) => logs.push(String(msg)))
    },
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
    Utilities: {
      formatDate: (d) => String(d)
    }
  };

  const ImportService = loadGasScripts(
    context,
    ['application/EventRegistrationService.js', 'application/ImportService.js', 'interface/WebApp.js'],
    'ImportService'
  );

  return {
    context,
    ImportService,
    doPost: context.doPost,
    createEvent: context.createEvent,
    updateEvent: context.updateEvent,
    createApplication: context.createApplication,
    EventRepository: sheetMock,
    ApplicationRepository: sheetMock,
    CalendarClient,
    DiscordClient,
    LockService,
    eventsStore,
    appsStore,
    logs,
    lockCalls
  };
}

const VALID_TOKEN = 'secret-token-123';

function createSamplePayload(overrides = {}) {
  return {
    action: 'upsertEventApplications',
    dryRun: false,
    event: {
      brand: 'SideM',
      name: 'THE IDOLM@STER SideM PRODUCER MEETING ～AJewelholIc!!!～',
      startDate: '2027-03-13',
      endDate: '2027-03-14',
      location: '京王アリーナTOKYO',
      summary: 'https://idolmaster-official.jp/live_event/sidem_pm2027/\n開場 16:00 / 開演 17:30'
    },
    applications: [
      {
        applyName: 'アソビストア一般会員先行',
        startDatetime: '2026-12-17 12:00',
        endDatetime: '2027-01-24 23:59',
        resultDatetime: '',
        payEndDatetime: '',
        method: 'https://asobiticket2.asobistore.jp/receptions/12345'
      }
    ],
    options: {
      newEventPolicy: 'require_approval',
      discordChannel: { mode: 'create' },
      notify: true
    },
    ...overrides
  };
}

describe('外部取込API (ImportService / doPost) の単体テスト', () => {
  it('トークン不一致で unauthorized になり、副作用やトークン漏洩がないこと', () => {
    const env = createImportContext({ token: 'correct-secret' });
    const payload = createSamplePayload();

    const res = env.ImportService.handleUpsertEventApplications(payload, 'wrong-secret');

    expect(res.success).toBe(false);
    expect(res.result).toBe('unauthorized');
    expect(env.EventRepository.fetchEvents).not.toHaveBeenCalled();
    expect(env.EventRepository.insertEvent).not.toHaveBeenCalled();
    expect(env.ApplicationRepository.insertApplication).not.toHaveBeenCalled();
    expect(env.CalendarClient.createAllDayEvent).not.toHaveBeenCalled();
    expect(env.DiscordClient.createEventChannel).not.toHaveBeenCalled();
    expect(env.LockService.getScriptLock).not.toHaveBeenCalled();
    expect(JSON.stringify(res)).not.toContain('correct-secret');
    expect(JSON.stringify(res)).not.toContain('wrong-secret');
    expect(env.logs.join('\n')).not.toContain('correct-secret');
    expect(env.logs.join('\n')).not.toContain('wrong-secret');
  });

  it('IMPORT_API_TOKEN 未設定時は安全側に倒して unauthorized になること', () => {
    const env = createImportContext({ token: '' });
    const payload = createSamplePayload();

    const res = env.ImportService.handleUpsertEventApplications(payload, '');

    expect(res.success).toBe(false);
    expect(res.result).toBe('unauthorized');
    expect(env.EventRepository.insertEvent).not.toHaveBeenCalled();
  });

  it('不正な日付や必須項目欠損で validation_error になり、副作用がないこと', () => {
    const env = createImportContext();
    const payload = createSamplePayload({
      event: {
        brand: 'SideM',
        name: 'テスト公演',
        startDate: '2027-02-30',
        endDate: '2027-03-14',
        location: '会場A',
        summary: ''
      }
    });

    const res = env.ImportService.handleUpsertEventApplications(payload, VALID_TOKEN);

    expect(res.success).toBe(false);
    expect(res.result).toBe('validation_error');
    expect(res.warnings.length).toBeGreaterThan(0);
    expect(env.EventRepository.insertEvent).not.toHaveBeenCalled();
    expect(env.ApplicationRepository.insertApplication).not.toHaveBeenCalled();
    expect(env.CalendarClient.createAllDayEvent).not.toHaveBeenCalled();
    expect(env.DiscordClient.createEventChannel).not.toHaveBeenCalled();
  });

  it('不正な申込日時や危険なURLスキームで validation_error になること', () => {
    const env = createImportContext();
    const payload = createSamplePayload({
      applications: [
        {
          applyName: '一般販売',
          startDatetime: '2027-01-24 25:00',
          endDatetime: '2027-01-25 23:59',
          method: 'javascript:alert(1)'
        }
      ]
    });

    const res = env.ImportService.handleUpsertEventApplications(payload, VALID_TOKEN);
    expect(res.success).toBe(false);
    expect(res.result).toBe('validation_error');
  });

  it('dryRun: true では判定結果のみを返し、シート・Discord・カレンダーを一切変更しないこと', () => {
    const env = createImportContext({
      events: [
        {
          id: 'EV-014',
          brand: 'SideM',
          eventName: 'THE IDOLM@STER SideM PRODUCER MEETING ～AJewelholIc!!!～',
          startDate: '2027-03-13',
          endDate: '2027-03-14',
          location: '京王アリーナTOKYO'
        }
      ]
    });
    const payload = createSamplePayload({ dryRun: true });

    const res = env.ImportService.handleUpsertEventApplications(payload, VALID_TOKEN);

    expect(res.success).toBe(true);
    expect(res.dryRun).toBe(true);
    expect(res.result).toBe('application_added');
    expect(res.eventId).toBe('EV-014');
    expect(res.createdEvent).toBe(false);
    expect(res.addedApplicationIds).toEqual([]);
    expect(env.EventRepository.insertEvent).not.toHaveBeenCalled();
    expect(env.ApplicationRepository.insertApplication).not.toHaveBeenCalled();
    expect(env.CalendarClient.createAllDayEvent).not.toHaveBeenCalled();
    expect(env.DiscordClient.createEventChannel).not.toHaveBeenCalled();
    expect(env.DiscordClient.notifyNewApplication).not.toHaveBeenCalled();
  });

  it('既存イベントに一致（記号・全角半角揺れ含む）し、新しい申込だけ追加されること', () => {
    const env = createImportContext({
      events: [
        {
          id: 'EV-014',
          brand: 'SideM',
          eventName: 'ＴＨＥ　ＩＤＯＬＭ＠ＳＴＥＲ SideM PRODUCER MEETING 〜AJewelholIc!〜',
          startDate: '2027-03-13',
          endDate: '2027-03-14',
          location: '京王アリーナTOKYO'
        }
      ],
      applications: [
        {
          id: 'AP-045',
          eventId: 'EV-014',
          brand: 'SideM',
          eventName: 'ＴＨＥ　ＩＤＯＬＭ＠ＳＴＥＲ SideM PRODUCER MEETING 〜AJewelholIc!〜',
          applyName: 'アソビストアプレミアム会員先行',
          startDatetime: '2026-12-01 12:00',
          endDatetime: '2026-12-15 23:59',
          method: 'https://asobiticket2.asobistore.jp/receptions/00001'
        }
      ],
      nextApNum: 46
    });
    const payload = createSamplePayload();

    const res = env.ImportService.handleUpsertEventApplications(payload, VALID_TOKEN);

    expect(res.success).toBe(true);
    expect(res.result).toBe('application_added');
    expect(res.eventId).toBe('EV-014');
    expect(res.createdEvent).toBe(false);
    expect(res.addedApplicationIds).toEqual(['AP-046']);
    expect(env.EventRepository.insertEvent).not.toHaveBeenCalled();
    expect(env.ApplicationRepository.insertApplication).toHaveBeenCalledTimes(1);
    expect(env.DiscordClient.notifyNewApplication).toHaveBeenCalledTimes(1);
    expect(env.lockCalls.waitLock).toBe(1);
    expect(env.lockCalls.releaseLock).toBe(1);
  });

  it('既存イベントに一致し、同じ申込は duplicate になり通知・登録されないこと', () => {
    const env = createImportContext({
      events: [
        {
          id: 'EV-014',
          brand: 'SideM',
          eventName: 'THE IDOLM@STER SideM PRODUCER MEETING ～AJewelholIc!!!～',
          startDate: '2027-03-13',
          endDate: '2027-03-14',
          location: '京王アリーナTOKYO'
        }
      ],
      applications: [
        {
          id: 'AP-046',
          eventId: 'EV-014',
          applyName: 'アソビストア一般会員先行',
          startDatetime: '2026-12-17 12:00',
          endDatetime: '2027-01-24 23:59',
          method: 'https://asobiticket2.asobistore.jp/receptions/12345'
        }
      ]
    });
    const payload = createSamplePayload();

    const res = env.ImportService.handleUpsertEventApplications(payload, VALID_TOKEN);

    expect(res.success).toBe(true);
    expect(res.result).toBe('duplicate');
    expect(res.eventId).toBe('EV-014');
    expect(res.addedApplicationIds).toEqual([]);
    expect(res.skippedApplications).toHaveLength(1);
    expect(res.skippedApplications[0].existingId).toBe('AP-046');
    expect(env.ApplicationRepository.insertApplication).not.toHaveBeenCalled();
    expect(env.DiscordClient.notifyNewApplication).not.toHaveBeenCalled();
  });

  it('新規イベント + require_approval で candidate_detected になり、登録されないこと', () => {
    const env = createImportContext();
    const payload = createSamplePayload({
      options: {
        newEventPolicy: 'require_approval',
        discordChannel: { mode: 'create' },
        notify: true
      }
    });

    const res = env.ImportService.handleUpsertEventApplications(payload, VALID_TOKEN);

    expect(res.success).toBe(true);
    expect(res.result).toBe('candidate_detected');
    expect(res.eventId).toBeNull();
    expect(res.createdEvent).toBe(false);
    expect(env.EventRepository.insertEvent).not.toHaveBeenCalled();
    expect(env.ApplicationRepository.insertApplication).not.toHaveBeenCalled();
    expect(env.CalendarClient.createAllDayEvent).not.toHaveBeenCalled();
    expect(env.DiscordClient.createEventChannel).not.toHaveBeenCalled();
  });

  it('新規イベント + create でイベントと申込が登録され、カレンダー・Discordチャンネル・通知が実行されること', () => {
    const env = createImportContext({ nextEvNum: 15, nextApNum: 50 });
    const payload = createSamplePayload({
      options: {
        newEventPolicy: 'create',
        discordChannel: { mode: 'create' },
        notify: true
      }
    });

    const res = env.ImportService.handleUpsertEventApplications(payload, VALID_TOKEN);

    expect(res.success).toBe(true);
    expect(res.result).toBe('event_created');
    expect(res.eventId).toBe('EV-015');
    expect(res.createdEvent).toBe(true);
    expect(res.addedApplicationIds).toEqual(['AP-050']);
    expect(env.CalendarClient.createAllDayEvent).toHaveBeenCalledTimes(1);
    expect(env.DiscordClient.notifyNewCalendarEvent).toHaveBeenCalledTimes(1);
    expect(env.EventRepository.insertEvent).toHaveBeenCalledTimes(1);
    expect(env.DiscordClient.createEventChannel).toHaveBeenCalledTimes(1);
    expect(env.EventRepository.updateDiscordChannelId).toHaveBeenCalledWith('EV-015', 'ch-EV-015');
    expect(env.ApplicationRepository.insertApplication).toHaveBeenCalledTimes(1);
    expect(env.DiscordClient.notifyNewApplication).toHaveBeenCalledTimes(1);
  });

  it('イベント候補が複数ある場合に ambiguous になり、登録されないこと', () => {
    const env = createImportContext({
      events: [
        {
          id: 'EV-010',
          brand: 'SideM',
          eventName: 'THE IDOLM@STER SideM PRODUCER MEETING ～AJewelholIc!!!～',
          startDate: '2027-03-13',
          location: '京王アリーナTOKYO'
        },
        {
          id: 'EV-011',
          brand: 'SideM',
          eventName: 'THE IDOLM@STER SideM PRODUCER MEETING ～AJewelholIc!!!～',
          startDate: '2027-03-13',
          location: '京王アリーナTOKYO'
        }
      ]
    });
    const payload = createSamplePayload();

    const res = env.ImportService.handleUpsertEventApplications(payload, VALID_TOKEN);

    expect(res.success).toBe(false);
    expect(res.result).toBe('ambiguous');
    expect(res.warnings[0]).toContain('EV-010');
    expect(res.warnings[0]).toContain('EV-011');
    expect(env.EventRepository.insertEvent).not.toHaveBeenCalled();
    expect(env.ApplicationRepository.insertApplication).not.toHaveBeenCalled();
  });

  it('同じペイロードを再送しても二重登録されず、2回目は duplicate になること', () => {
    const env = createImportContext({ nextEvNum: 20, nextApNum: 60 });
    const payload = createSamplePayload({
      options: {
        newEventPolicy: 'create',
        discordChannel: { mode: 'create' },
        notify: true
      }
    });

    const firstRes = env.ImportService.handleUpsertEventApplications(payload, VALID_TOKEN);
    expect(firstRes.result).toBe('event_created');
    expect(firstRes.eventId).toBe('EV-020');
    expect(firstRes.addedApplicationIds).toEqual(['AP-060']);

    const secondRes = env.ImportService.handleUpsertEventApplications(payload, VALID_TOKEN);
    expect(secondRes.success).toBe(true);
    expect(secondRes.result).toBe('duplicate');
    expect(secondRes.eventId).toBe('EV-020');
    expect(secondRes.createdEvent).toBe(false);
    expect(secondRes.addedApplicationIds).toEqual([]);
    expect(env.EventRepository.insertEvent).toHaveBeenCalledTimes(1);
    expect(env.ApplicationRepository.insertApplication).toHaveBeenCalledTimes(1);
    expect(env.CalendarClient.createAllDayEvent).toHaveBeenCalledTimes(1);
    expect(env.DiscordClient.createEventChannel).toHaveBeenCalledTimes(1);
  });

  it('Discord チャンネル作成後のシート書き戻し失敗時に warnings へ記録され、イベントIDは返却されること', () => {
    const env = createImportContext({
      nextEvNum: 30,
      nextApNum: 70,
      failUpdateDiscordChannelId: true
    });
    const payload = createSamplePayload({
      options: {
        newEventPolicy: 'create',
        discordChannel: { mode: 'create' },
        notify: true
      }
    });

    const res = env.ImportService.handleUpsertEventApplications(payload, VALID_TOKEN);

    expect(res.success).toBe(true);
    expect(res.result).toBe('event_created');
    expect(res.eventId).toBe('EV-030');
    expect(res.warnings.some(w => w.includes('書き戻しが失敗'))).toBe(true);
  });

  it('doPost(e) がクエリパラメータのトークンのみで認証し、JSON レスポンスを返すこと', () => {
    const env = createImportContext({
      options: {},
      nextEvNum: 1,
      nextApNum: 1
    });
    const payload = createSamplePayload();

    const output = env.doPost({
      parameter: { token: VALID_TOKEN },
      postData: { contents: JSON.stringify(payload) }
    });

    expect(output._mimeType).toBe('application/json');
    const parsed = JSON.parse(output.getContent());
    expect(parsed.success).toBe(true);
    expect(parsed.result).toBe('candidate_detected');
  });

  it('doPost(e) でクエリパラメータのトークンが不正・欠落している場合（本文に token があっても）unauthorized になり副作用がないこと', () => {
    const env = createImportContext({ token: VALID_TOKEN });
    const payloadWithBodyToken = createSamplePayload({ token: VALID_TOKEN });

    // 本文に正しい token があってもクエリパラメータがなければ unauthorized
    const noQueryRes = JSON.parse(env.doPost({
      postData: { contents: JSON.stringify(payloadWithBodyToken) }
    }).getContent());
    expect(noQueryRes.success).toBe(false);
    expect(noQueryRes.result).toBe('unauthorized');

    // クエリパラメータのトークンが不正なら unauthorized
    const wrongQueryRes = JSON.parse(env.doPost({
      parameter: { token: 'wrong-query-token' },
      postData: { contents: JSON.stringify(payloadWithBodyToken) }
    }).getContent());
    expect(wrongQueryRes.success).toBe(false);
    expect(wrongQueryRes.result).toBe('unauthorized');

    // トークンがどこにもない場合も unauthorized
    const emptyRes = JSON.parse(env.doPost({
      postData: { contents: JSON.stringify(createSamplePayload()) }
    }).getContent());
    expect(emptyRes.success).toBe(false);
    expect(emptyRes.result).toBe('unauthorized');

    expect(env.EventRepository.fetchEvents).not.toHaveBeenCalled();
    expect(env.EventRepository.insertEvent).not.toHaveBeenCalled();
  });

  it('doPost(e) で未認証かつボディ空・不正JSONの場合でも validation_error ではなく unauthorized を返すこと', () => {
    const env = createImportContext({ token: VALID_TOKEN });

    const emptyNoAuth = JSON.parse(env.doPost({}).getContent());
    expect(emptyNoAuth.success).toBe(false);
    expect(emptyNoAuth.result).toBe('unauthorized');

    const badJsonWrongAuth = JSON.parse(env.doPost({
      parameter: { token: 'wrong-token' },
      postData: { contents: '{invalid-json' }
    }).getContent());
    expect(badJsonWrongAuth.success).toBe(false);
    expect(badJsonWrongAuth.result).toBe('unauthorized');
  });

  it('doPost(e) に不正な JSON が渡された場合は validation_error を返すこと', () => {
    const env = createImportContext();
    const output = env.doPost({
      parameter: { token: VALID_TOKEN },
      postData: { contents: '{invalid-json' }
    });

    const parsed = JSON.parse(output.getContent());
    expect(parsed.success).toBe(false);
    expect(parsed.result).toBe('validation_error');
  });

  it('doPost(e) で postData 欠落時は validation_error、内部例外時は internal_error を返し内部詳細を露出しないこと', () => {
    const env = createImportContext();

    const emptyRes = JSON.parse(env.doPost({
      parameter: { token: VALID_TOKEN }
    }).getContent());
    expect(emptyRes.success).toBe(false);
    expect(emptyRes.result).toBe('validation_error');

    env.ImportService.handleUpsertEventApplications = () => {
      throw new Error('SENSITIVE_INTERNAL_DETAIL');
    };
    const errRes = JSON.parse(env.doPost({
      parameter: { token: VALID_TOKEN },
      postData: { contents: JSON.stringify(createSamplePayload()) }
    }).getContent());
    expect(errRes.success).toBe(false);
    expect(errRes.result).toBe('internal_error');
    expect(JSON.stringify(errRes)).not.toContain('SENSITIVE_INTERNAL_DETAIL');
  });

  it('新規イベント経路でもリクエスト内の重複申込を分類し、1件のみ登録・通知すること', () => {
    const env = createImportContext({ nextEvNum: 40, nextApNum: 80 });
    const app = {
      applyName: 'アソビストア一般会員先行',
      startDatetime: '2026-12-17 12:00',
      endDatetime: '2027-01-24 23:59',
      method: 'https://asobiticket2.asobistore.jp/receptions/12345'
    };
    const payload = createSamplePayload({
      applications: [app, { ...app }],
      options: { newEventPolicy: 'create', discordChannel: { mode: 'create' }, notify: true }
    });

    const res = env.ImportService.handleUpsertEventApplications(payload, VALID_TOKEN);

    expect(res.success).toBe(true);
    expect(res.result).toBe('event_created');
    expect(res.addedApplicationIds).toEqual(['AP-080']);
    expect(res.skippedApplications).toEqual([
      { applyName: 'アソビストア一般会員先行', reason: 'duplicate_in_request', existingId: null }
    ]);
    expect(env.ApplicationRepository.insertApplication).toHaveBeenCalledTimes(1);
    expect(env.DiscordClient.notifyNewApplication).toHaveBeenCalledTimes(1);
  });

  it('新規イベント経路で申込が一部失敗した場合は partial_success (success: true)、全件失敗した場合は partial_success (success: false) を返すこと', () => {
    const partialEnv = createImportContext({
      nextEvNum: 41,
      nextApNum: 81,
      failInsertApplication: (data) => data.applyName === '失敗する申込'
    });
    const partialRes = partialEnv.ImportService.handleUpsertEventApplications(createSamplePayload({
      applications: [
        { applyName: '成功する申込', method: 'https://example.com/1' },
        { applyName: '失敗する申込', method: 'https://example.com/2' }
      ],
      options: { newEventPolicy: 'create', discordChannel: { mode: 'none' }, notify: false }
    }), VALID_TOKEN);

    expect(partialRes.success).toBe(true);
    expect(partialRes.result).toBe('partial_success');
    expect(partialRes.createdEvent).toBe(true);
    expect(partialRes.addedApplicationIds).toEqual(['AP-081']);
    expect(partialRes.skippedApplications).toContainEqual({
      applyName: '失敗する申込',
      reason: 'insert_failed',
      existingId: null
    });

    const allFailEnv = createImportContext({
      nextEvNum: 42,
      failInsertApplication: () => true
    });
    const allFailRes = allFailEnv.ImportService.handleUpsertEventApplications(createSamplePayload({
      applications: [{ applyName: '失敗する申込', method: 'https://example.com/2' }],
      options: { newEventPolicy: 'create', discordChannel: { mode: 'none' }, notify: false }
    }), VALID_TOKEN);

    expect(allFailRes.success).toBe(false);
    expect(allFailRes.result).toBe('partial_success');
    expect(allFailRes.createdEvent).toBe(true);
    expect(allFailRes.addedApplicationIds).toEqual([]);
  });

  it('既存イベント経路で申込が一部失敗・全件失敗した場合に構造化された結果を返すこと', () => {
    const existingEv = {
      id: 'EV-014',
      brand: 'SideM',
      eventName: 'THE IDOLM@STER SideM PRODUCER MEETING ～AJewelholIc!!!～',
      startDate: '2027-03-13',
      location: '京王アリーナTOKYO'
    };

    const partialEnv = createImportContext({
      events: [existingEv],
      nextApNum: 90,
      failInsertApplication: (data) => data.applyName === '失敗申込'
    });
    const partialRes = partialEnv.ImportService.handleUpsertEventApplications(createSamplePayload({
      applications: [
        { applyName: '成功申込', method: 'https://example.com/ok' },
        { applyName: '失敗申込', method: 'https://example.com/ng' }
      ]
    }), VALID_TOKEN);
    expect(partialRes.success).toBe(true);
    expect(partialRes.result).toBe('partial_success');
    expect(partialRes.addedApplicationIds).toEqual(['AP-090']);
    expect(partialRes.skippedApplications).toContainEqual({
      applyName: '失敗申込',
      reason: 'insert_failed',
      existingId: null
    });

    const allFailEnv = createImportContext({
      events: [existingEv],
      failInsertApplication: () => true
    });
    const allFailRes = allFailEnv.ImportService.handleUpsertEventApplications(createSamplePayload({
      applications: [{ applyName: '失敗申込', method: 'https://example.com/ng' }]
    }), VALID_TOKEN);
    expect(allFailRes.success).toBe(false);
    expect(allFailRes.result).toBe('internal_error');
    expect(allFailRes.addedApplicationIds).toEqual([]);
  });

  it('シート登録失敗時にカレンダー予定・Discordチャンネル・通知が作成されず、internal_error になること', () => {
    const env = createImportContext({ failInsertEvent: true });
    const res = env.ImportService.handleUpsertEventApplications(createSamplePayload({
      options: { newEventPolicy: 'create', discordChannel: { mode: 'create' }, notify: true }
    }), VALID_TOKEN);

    expect(res.success).toBe(false);
    expect(res.result).toBe('internal_error');
    expect(res.createdEvent).toBe(false);
    expect(env.CalendarClient.createAllDayEvent).not.toHaveBeenCalled();
    expect(env.DiscordClient.notifyNewCalendarEvent).not.toHaveBeenCalled();
    expect(env.DiscordClient.createEventChannel).not.toHaveBeenCalled();
  });

  it('カレンダー・Discordチャンネル作成が null や false を返す場合に warnings へ記録されること', () => {
    const env = createImportContext({
      nextEvNum: 50,
      nextApNum: 95,
      returnNullCalendar: true,
      returnNullDiscordChannel: true
    });
    const res = env.ImportService.handleUpsertEventApplications(createSamplePayload({
      options: { newEventPolicy: 'create', discordChannel: { mode: 'create' }, notify: true }
    }), VALID_TOKEN);

    expect(res.success).toBe(true);
    expect(res.result).toBe('event_created');
    expect(res.warnings.some(w => w.includes('Google カレンダーへの予定登録'))).toBe(true);
    expect(res.warnings.some(w => w.includes('Discord チャンネルの作成'))).toBe(true);

    const envFalse = createImportContext({
      nextEvNum: 51,
      nextApNum: 96,
      returnFalseUpdateCalendarEventId: true,
      returnFalseUpdateDiscordChannelId: true
    });
    const resFalse = envFalse.ImportService.handleUpsertEventApplications(createSamplePayload({
      options: { newEventPolicy: 'create', discordChannel: { mode: 'create' }, notify: true }
    }), VALID_TOKEN);
    expect(resFalse.warnings.some(w => w.includes('Google カレンダー予定'))).toBe(true);
    expect(resFalse.warnings.some(w => w.includes('Discord チャンネル'))).toBe(true);
  });

  it('ロック取得タイムアウト時に lock_timeout を返し、例外発生時もロックを解放すること', () => {
    const timeoutEnv = createImportContext({ failWaitLock: true });
    const timeoutRes = timeoutEnv.ImportService.handleUpsertEventApplications(createSamplePayload(), VALID_TOKEN);
    expect(timeoutRes.success).toBe(false);
    expect(timeoutRes.result).toBe('lock_timeout');

    const errEnv = createImportContext();
    errEnv.EventRepository.fetchEvents = () => {
      throw new Error('Unexpected fetch error');
    };
    expect(() => errEnv.ImportService.handleUpsertEventApplications(createSamplePayload(), VALID_TOKEN)).toThrow('Unexpected fetch error');
    expect(errEnv.lockCalls.waitLock).toBe(1);
    expect(errEnv.lockCalls.releaseLock).toBe(1);
  });

  it('Script Properties のトークンがローカル設定より優先され、dryRun 新規時は wouldCreateEvent: true になること', () => {
    const env = createImportContext({
      token: 'local-config-token',
      scriptPropertyToken: 'script-prop-token'
    });

    const rejected = env.ImportService.handleUpsertEventApplications(createSamplePayload(), 'local-config-token');
    expect(rejected.result).toBe('unauthorized');

    const accepted = env.ImportService.handleUpsertEventApplications(createSamplePayload({
      dryRun: true,
      options: { newEventPolicy: 'create' }
    }), 'script-prop-token');
    expect(accepted.success).toBe(true);
    expect(accepted.result).toBe('event_created');
    expect(accepted.createdEvent).toBe(false);
    expect(accepted.wouldCreateEvent).toBe(true);
  });

  it('重複判定境界: 会場不一致や近接日付で ambiguous + candidateEventIds を返し、当落/入金変更は update_candidate になること', () => {
    const envConflictVenue = createImportContext({
      events: [{
        id: 'EV-001',
        eventName: 'THE IDOLM@STER SideM PRODUCER MEETING ～AJewelholIc!!!～',
        startDate: '2027-03-13',
        location: '幕張メッセ'
      }]
    });
    const resVenue = envConflictVenue.ImportService.handleUpsertEventApplications(createSamplePayload(), VALID_TOKEN);
    expect(resVenue.result).toBe('ambiguous');
    expect(resVenue.candidateEventIds).toEqual(['EV-001']);

    const envNearNoVenue = createImportContext({
      events: [{
        id: 'EV-002',
        eventName: 'THE IDOLM@STER SideM PRODUCER MEETING ～AJewelholIc!!!～',
        startDate: '2027-03-14',
        location: ''
      }]
    });
    const resNear = envNearNoVenue.ImportService.handleUpsertEventApplications(createSamplePayload(), VALID_TOKEN);
    expect(resNear.result).toBe('ambiguous');
    expect(resNear.candidateEventIds).toEqual(['EV-002']);

    const envUpdateCandidate = createImportContext({
      events: [{
        id: 'EV-014',
        eventName: 'THE IDOLM@STER SideM PRODUCER MEETING ～AJewelholIc!!!～',
        startDate: '2027-03-13',
        location: '京王アリーナTOKYO'
      }],
      applications: [{
        id: 'AP-046',
        eventId: 'EV-014',
        applyName: 'アソビストア一般会員先行',
        startDatetime: '2026-12-17 12:00',
        endDatetime: '2027-01-24 23:59',
        resultDatetime: '2027-02-01 13:00',
        payEndDatetime: '2027-02-05 23:59',
        method: 'https://asobiticket2.asobistore.jp/receptions/12345'
      }]
    });
    const resUpdate = envUpdateCandidate.ImportService.handleUpsertEventApplications(createSamplePayload(), VALID_TOKEN);
    expect(resUpdate.result).toBe('duplicate');
    expect(resUpdate.skippedApplications[0].reason).toBe('update_candidate');
    expect(resUpdate.warnings.length).toBeGreaterThan(0);
  });

  it('記号のみの名称・不正型・日時前後関係不正・data: URL を validation_error として弾くこと', () => {
    const env = createImportContext();

    const symbolRes = env.ImportService.handleUpsertEventApplications(createSamplePayload({
      event: { brand: {}, name: '！！！～～～', startDate: '2027-03-13' },
      applications: [{ applyName: '---', startDatetime: '2027-01-10 12:00', endDatetime: '2027-01-01 12:00', method: 'data:text/html,test' }]
    }), VALID_TOKEN);

    expect(symbolRes.result).toBe('validation_error');
    expect(symbolRes.warnings.some(w => w.includes('event.brand'))).toBe(true);
    expect(symbolRes.warnings.some(w => w.includes('event.name'))).toBe(true);
    expect(symbolRes.warnings.some(w => w.includes('applyName'))).toBe(true);
    expect(symbolRes.warnings.some(w => w.includes('endDatetime'))).toBe(true);
    expect(symbolRes.warnings.some(w => w.includes('method'))).toBe(true);
  });

  it('method の複数行ラベル付きURL・自由文・単一URL・空欄を受け付け、改行を保持して登録すること', () => {
    const env = createImportContext({
      events: [{
        id: 'EV-014',
        brand: 'SideM',
        eventName: 'THE IDOLM@STER SideM PRODUCER MEETING ～AJewelholIc!!!～',
        startDate: '2027-03-13',
        location: '京王アリーナTOKYO'
      }],
      nextApNum: 100
    });

    const multilineMethod = 'DAY1：https://asobiticket2.asobistore.jp/receptions/111\nDAY2：https://asobiticket2.asobistore.jp/receptions/222';
    const res = env.ImportService.handleUpsertEventApplications(createSamplePayload({
      applications: [
        { applyName: '公式リセール', method: multilineMethod },
        { applyName: 'ゲーム内応募', method: 'ゲームのお知らせから' },
        { applyName: '単一URL受付', method: 'https://example.com/ticket' },
        { applyName: '空欄受付', method: '' }
      ]
    }), VALID_TOKEN);

    expect(res.success).toBe(true);
    expect(res.result).toBe('application_added');
    expect(res.addedApplicationIds).toEqual(['AP-100', 'AP-101', 'AP-102', 'AP-103']);
    expect(env.appsStore[0].method).toBe(multilineMethod);
    expect(env.appsStore[1].method).toBe('ゲームのお知らせから');
    expect(env.appsStore[2].method).toBe('https://example.com/ticket');
    expect(env.appsStore[3].method).toBe('');
  });

  it('同じ複数行 method（LF/CRLF・前後空白の差を含む）の再送が duplicate になること', () => {
    const env = createImportContext({
      events: [{
        id: 'EV-014',
        brand: 'SideM',
        eventName: 'THE IDOLM@STER SideM PRODUCER MEETING ～AJewelholIc!!!～',
        startDate: '2027-03-13',
        location: '京王アリーナTOKYO'
      }],
      applications: [{
        id: 'AP-011',
        eventId: 'EV-014',
        applyName: '公式リセール',
        startDatetime: '2026-12-17 12:00',
        endDatetime: '2027-01-24 23:59',
        method: 'DAY1：https://asobiticket2.asobistore.jp/receptions/111\nDAY2：https://asobiticket2.asobistore.jp/receptions/222'
      }]
    });

    const res = env.ImportService.handleUpsertEventApplications(createSamplePayload({
      applications: [{
        applyName: '公式リセール',
        startDatetime: '2026-12-17 12:00',
        endDatetime: '2027-01-24 23:59',
        method: '  DAY1：https://asobiticket2.asobistore.jp/receptions/111  \r\n  DAY2：https://asobiticket2.asobistore.jp/receptions/222  '
      }]
    }), VALID_TOKEN);

    expect(res.success).toBe(true);
    expect(res.result).toBe('duplicate');
    expect(res.skippedApplications).toHaveLength(1);
    expect(res.skippedApplications[0].existingId).toBe('AP-011');
  });

  it('method の文字数上限超過・制御文字・壊れたURL・危険スキームが validation_error で弾かれること', () => {
    const env = createImportContext();

    const overLimit = env.ImportService.handleUpsertEventApplications(createSamplePayload({
      applications: [{ applyName: 'テスト', method: 'a'.repeat(1001) }]
    }), VALID_TOKEN);
    expect(overLimit.result).toBe('validation_error');

    const controlChar = env.ImportService.handleUpsertEventApplications(createSamplePayload({
      applications: [{ applyName: 'テスト', method: 'DAY1：https://example.com\x00' }]
    }), VALID_TOKEN);
    expect(controlChar.result).toBe('validation_error');

    const brokenUrl = env.ImportService.handleUpsertEventApplications(createSamplePayload({
      applications: [{ applyName: 'テスト', method: 'DAY1：https://' }]
    }), VALID_TOKEN);
    expect(brokenUrl.result).toBe('validation_error');

    const jsScheme = env.ImportService.handleUpsertEventApplications(createSamplePayload({
      applications: [{ applyName: 'テスト', method: 'DAY1：javascript:alert(1)' }]
    }), VALID_TOKEN);
    expect(jsScheme.result).toBe('validation_error');

    const dangerousSchemes = [
      '[x](javascript:alert(1))',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:msgbox(1)',
      'file:///etc/passwd'
    ];
    dangerousSchemes.forEach(method => {
      const res = env.ImportService.handleUpsertEventApplications(createSamplePayload({
        applications: [{ applyName: 'テスト', method }]
      }), VALID_TOKEN);
      expect(res.result).toBe('validation_error');
    });
  });

  it('先頭が = + - @ の method はシート書き込み時のみサニタイズされ、Discord 通知には元の値が渡されること', () => {
    const env = createImportContext({
      events: [{
        id: 'EV-014',
        brand: 'SideM',
        eventName: 'THE IDOLM@STER SideM PRODUCER MEETING ～AJewelholIc!!!～',
        startDate: '2027-03-13',
        location: '京王アリーナTOKYO'
      }],
      nextApNum: 110
    });

    const rawMethod = '- 公式サイトをご確認ください';
    const res = env.ImportService.handleUpsertEventApplications(createSamplePayload({
      applications: [{ applyName: '先頭ハイフン受付', method: rawMethod }],
      options: { notify: true }
    }), VALID_TOKEN);

    expect(res.success).toBe(true);
    expect(env.appsStore[0].method).toBe(`'${rawMethod}`);
    expect(env.DiscordClient.notifyNewApplication).toHaveBeenCalledWith(
      expect.objectContaining({ method: rawMethod })
    );
  });

  it('イベント名が異なっても開催期間が重なり正規化会場が一致する場合、require_approval / dryRun で ambiguous と候補IDを返し登録しないこと', () => {
    const existingEvent = {
      id: 'EV-030',
      brand: 'ミリオン',
      eventName: 'ミリシタ10thLIVE',
      startDate: '2027-05-15',
      endDate: '2027-05-16',
      location: 'Ｋアリーナ　横浜'
    };
    const payload = createSamplePayload({
      event: {
        brand: 'ミリオン',
        name: 'THE IDOLM@STER MILLION LIVE! 10th Anniversary LIVE',
        startDate: '2027-05-16',
        endDate: '2027-05-17',
        location: 'Kアリーナ横浜',
        summary: ''
      },
      options: {
        newEventPolicy: 'require_approval',
        discordChannel: { mode: 'none' },
        notify: false
      }
    });

    const envApproval = createImportContext({ events: [existingEvent] });
    const resApproval = envApproval.ImportService.handleUpsertEventApplications(payload, VALID_TOKEN);
    expect(resApproval.success).toBe(false);
    expect(resApproval.result).toBe('ambiguous');
    expect(resApproval.candidateEventIds).toEqual(['EV-030']);
    expect(resApproval.warnings.some(w => w.includes('EV-030'))).toBe(true);
    expect(envApproval.EventRepository.insertEvent).not.toHaveBeenCalled();
    expect(envApproval.ApplicationRepository.insertApplication).not.toHaveBeenCalled();

    const envDryRun = createImportContext({ events: [existingEvent] });
    const resDryRun = envDryRun.ImportService.handleUpsertEventApplications({
      ...payload,
      dryRun: true
    }, VALID_TOKEN);
    expect(resDryRun.success).toBe(false);
    expect(resDryRun.result).toBe('ambiguous');
    expect(resDryRun.candidateEventIds).toEqual(['EV-030']);
    expect(envDryRun.EventRepository.insertEvent).not.toHaveBeenCalled();

    const envDryRunCreate = createImportContext({ events: [existingEvent] });
    const resDryRunCreate = envDryRunCreate.ImportService.handleUpsertEventApplications({
      ...payload,
      dryRun: true,
      options: { newEventPolicy: 'create', discordChannel: { mode: 'none' }, notify: false }
    }, VALID_TOKEN);
    expect(resDryRunCreate.success).toBe(false);
    expect(resDryRunCreate.result).toBe('ambiguous');
    expect(resDryRunCreate.candidateEventIds).toEqual(['EV-030']);
    expect(envDryRunCreate.EventRepository.insertEvent).not.toHaveBeenCalled();
  });

  it('イベント名が異なり開催期間・会場が重なる既存イベントがあっても、newEventPolicy: "create" (dryRun: false) では登録でき warnings と candidateEventIds に候補が残ること', () => {
    const env = createImportContext({
      events: [{
        id: 'EV-030',
        brand: 'ミリオン',
        eventName: 'ミリシタ10thLIVE',
        startDate: '2027-05-15',
        endDate: '2027-05-16',
        location: 'Ｋアリーナ　横浜'
      }],
      nextEvNum: 31,
      nextApNum: 120
    });

    const res = env.ImportService.handleUpsertEventApplications(createSamplePayload({
      event: {
        brand: 'ミリオン',
        name: 'THE IDOLM@STER MILLION LIVE! 10th Anniversary LIVE',
        startDate: '2027-05-15',
        endDate: '2027-05-16',
        location: 'Kアリーナ横浜',
        summary: ''
      },
      options: {
        newEventPolicy: 'create',
        discordChannel: { mode: 'none' },
        notify: false
      }
    }), VALID_TOKEN);

    expect(res.success).toBe(true);
    expect(res.result).toBe('event_created');
    expect(res.createdEvent).toBe(true);
    expect(res.eventId).toBe('EV-031');
    expect(res.candidateEventIds).toEqual(['EV-030']);
    expect(res.warnings.some(w => w.includes('EV-030'))).toBe(true);
    expect(env.EventRepository.insertEvent).toHaveBeenCalledTimes(1);
    expect(env.ApplicationRepository.insertApplication).toHaveBeenCalledTimes(1);
  });

  it('会場が空欄、会場が異なる、または開催期間が重ならない場合は「開催日＋会場」判定で ambiguous にならないこと', () => {
    const makePayload = (location, startDate = '2027-05-15', endDate = '2027-05-15') => createSamplePayload({
      event: {
        brand: 'ミリオン',
        name: '別名のライブ公演',
        startDate,
        endDate,
        location,
        summary: ''
      },
      options: { newEventPolicy: 'require_approval', discordChannel: { mode: 'none' }, notify: false }
    });

    // 入力会場が空欄（既存会場あり）
    const envEmptyInput = createImportContext({
      events: [{ id: 'EV-030', eventName: 'ミリシタ10thLIVE', startDate: '2027-05-15', location: 'Kアリーナ横浜' }]
    });
    expect(envEmptyInput.ImportService.handleUpsertEventApplications(makePayload(''), VALID_TOKEN).result).toBe('candidate_detected');

    // 両方の会場が空欄
    const envBothEmpty = createImportContext({
      events: [{ id: 'EV-030', eventName: 'ミリシタ10thLIVE', startDate: '2027-05-15', location: '' }]
    });
    expect(envBothEmpty.ImportService.handleUpsertEventApplications(makePayload(''), VALID_TOKEN).result).toBe('candidate_detected');

    // 会場が異なる
    const envDiffVenue = createImportContext({
      events: [{ id: 'EV-030', eventName: 'ミリシタ10thLIVE', startDate: '2027-05-15', location: '幕張メッセ' }]
    });
    expect(envDiffVenue.ImportService.handleUpsertEventApplications(makePayload('Kアリーナ横浜'), VALID_TOKEN).result).toBe('candidate_detected');

    // 同会場だが開催期間が重ならない（Day1 と Day2 を別イベント管理しているケース）
    const envNonOverlap = createImportContext({
      events: [{ id: 'EV-030', eventName: 'ミリシタ10thLIVE Day1', startDate: '2027-05-15', endDate: '2027-05-15', location: 'Kアリーナ横浜' }]
    });
    expect(envNonOverlap.ImportService.handleUpsertEventApplications(makePayload('Kアリーナ横浜', '2027-05-16', '2027-05-16'), VALID_TOKEN).result).toBe('candidate_detected');
  });

  it('同じイベントでURL集合と申込期間・当落・入金が一致し、受付名だけ違う場合は duplicate で既存IDを返し warnings に記録すること', () => {
    const env = createImportContext({
      events: [{
        id: 'EV-020',
        brand: 'シャニ',
        eventName: 'SPARKLE SHOWDOWN',
        startDate: '2027-03-13',
        location: '京王アリーナTOKYO'
      }],
      applications: [{
        id: 'AP-049',
        eventId: 'EV-020',
        applyName: '一般会員先行',
        startDatetime: '2026-12-17 12:00',
        endDatetime: '2027-01-24 23:59',
        resultDatetime: '2027-02-01 13:00',
        payEndDatetime: '2027-02-05 23:59',
        method: 'https://asobiticket2.asobistore.jp/receptions/12345'
      }]
    });

    const res = env.ImportService.handleUpsertEventApplications(createSamplePayload({
      event: {
        brand: 'シャニ',
        name: 'SPARKLE SHOWDOWN',
        startDate: '2027-03-13',
        location: '京王アリーナTOKYO'
      },
      applications: [{
        applyName: 'アソビストア一般会員先行',
        startDatetime: '2026-12-17 12:00',
        endDatetime: '2027-01-24 23:59',
        resultDatetime: '2027-02-01 13:00',
        payEndDatetime: '2027-02-05 23:59',
        method: 'https://asobiticket2.asobistore.jp/receptions/12345/'
      }]
    }), VALID_TOKEN);

    expect(res.success).toBe(true);
    expect(res.result).toBe('duplicate');
    expect(res.addedApplicationIds).toEqual([]);
    expect(res.skippedApplications).toHaveLength(1);
    expect(res.skippedApplications[0]).toEqual({
      applyName: 'アソビストア一般会員先行',
      reason: 'duplicate',
      existingId: 'AP-049'
    });
    expect(res.warnings.some(w => w.includes('AP-049') && w.includes('一般会員先行') && w.includes('受付名が異なる'))).toBe(true);
    expect(env.ApplicationRepository.insertApplication).not.toHaveBeenCalled();
  });

  it('method が複数行・ラベル付きで、行の順序が入れ替わっていても同じURL集合なら duplicate になること', () => {
    const env = createImportContext({
      events: [{
        id: 'EV-020',
        brand: 'シャニ',
        eventName: 'SPARKLE SHOWDOWN',
        startDate: '2027-03-13',
        location: '京王アリーナTOKYO'
      }],
      applications: [{
        id: 'AP-055',
        eventId: 'EV-020',
        applyName: '公式先行',
        startDatetime: '2026-12-17 12:00',
        endDatetime: '2027-01-24 23:59',
        resultDatetime: '2027-02-01 13:00',
        payEndDatetime: '2027-02-05 23:59',
        method: 'DAY1：https://asobiticket2.asobistore.jp/receptions/111\nDAY2：https://asobiticket2.asobistore.jp/receptions/222'
      }]
    });

    const res = env.ImportService.handleUpsertEventApplications(createSamplePayload({
      event: {
        brand: 'シャニ',
        name: 'SPARKLE SHOWDOWN',
        startDate: '2027-03-13',
        location: '京王アリーナTOKYO'
      },
      applications: [{
        applyName: 'アソビストア公式先行',
        startDatetime: '2026-12-17 12:00',
        endDatetime: '2027-01-24 23:59',
        resultDatetime: '2027-02-01 13:00',
        payEndDatetime: '2027-02-05 23:59',
        method: 'DAY2：https://asobiticket2.asobistore.jp/receptions/222/\nDAY1：https://asobiticket2.asobistore.jp/receptions/111/'
      }]
    }), VALID_TOKEN);

    expect(res.success).toBe(true);
    expect(res.result).toBe('duplicate');
    expect(res.addedApplicationIds).toEqual([]);
    expect(res.skippedApplications[0]).toEqual({
      applyName: 'アソビストア公式先行',
      reason: 'duplicate',
      existingId: 'AP-055'
    });
    expect(res.warnings.some(w => w.includes('AP-055') && w.includes('公式先行'))).toBe(true);
    expect(env.ApplicationRepository.insertApplication).not.toHaveBeenCalled();
  });

  it('URL集合と申込期間は一致するが当落発表・入金締切だけが違う場合、追加されず更新候補として warnings に出ること', () => {
    const env = createImportContext({
      events: [{
        id: 'EV-020',
        brand: 'シャニ',
        eventName: 'SPARKLE SHOWDOWN',
        startDate: '2027-03-13',
        location: '京王アリーナTOKYO'
      }],
      applications: [{
        id: 'AP-049',
        eventId: 'EV-020',
        applyName: '一般会員先行',
        startDatetime: '2026-12-17 12:00',
        endDatetime: '2027-01-24 23:59',
        resultDatetime: '2027-02-01 13:00',
        payEndDatetime: '2027-02-05 23:59',
        method: 'https://asobiticket2.asobistore.jp/receptions/12345'
      }]
    });

    const res = env.ImportService.handleUpsertEventApplications(createSamplePayload({
      event: {
        brand: 'シャニ',
        name: 'SPARKLE SHOWDOWN',
        startDate: '2027-03-13',
        location: '京王アリーナTOKYO'
      },
      applications: [{
        applyName: 'アソビストア一般会員先行',
        startDatetime: '2026-12-17 12:00',
        endDatetime: '2027-01-24 23:59',
        resultDatetime: '2027-02-02 13:00',
        payEndDatetime: '2027-02-06 23:59',
        method: 'https://asobiticket2.asobistore.jp/receptions/12345'
      }]
    }), VALID_TOKEN);

    expect(res.success).toBe(true);
    expect(res.result).toBe('duplicate');
    expect(res.addedApplicationIds).toEqual([]);
    expect(res.skippedApplications[0]).toEqual({
      applyName: 'アソビストア一般会員先行',
      reason: 'update_candidate',
      existingId: 'AP-049'
    });
    expect(res.warnings.some(w => w.includes('AP-049') && w.includes('更新候補'))).toBe(true);
    expect(env.ApplicationRepository.insertApplication).not.toHaveBeenCalled();
  });

  it('method に URL が含まれない申込同士は、URL＋期間判定で duplicate にならないこと', () => {
    const env = createImportContext({
      events: [{
        id: 'EV-020',
        brand: 'シャニ',
        eventName: 'SPARKLE SHOWDOWN',
        startDate: '2027-03-13',
        location: '京王アリーナTOKYO'
      }],
      applications: [
        {
          id: 'AP-060',
          eventId: 'EV-020',
          applyName: '既存空欄受付',
          startDatetime: '2026-12-17 12:00',
          endDatetime: '2027-01-24 23:59',
          resultDatetime: '2027-02-01 13:00',
          payEndDatetime: '2027-02-05 23:59',
          method: ''
        },
        {
          id: 'AP-061',
          eventId: 'EV-020',
          applyName: '既存テキスト受付',
          startDatetime: '2026-12-17 12:00',
          endDatetime: '2027-01-24 23:59',
          resultDatetime: '2027-02-01 13:00',
          payEndDatetime: '2027-02-05 23:59',
          method: 'ゲームのお知らせから'
        }
      ],
      nextApNum: 62
    });

    const res = env.ImportService.handleUpsertEventApplications(createSamplePayload({
      event: {
        brand: 'シャニ',
        name: 'SPARKLE SHOWDOWN',
        startDate: '2027-03-13',
        location: '京王アリーナTOKYO'
      },
      applications: [
        {
          applyName: '新規空欄受付',
          startDatetime: '2026-12-17 12:00',
          endDatetime: '2027-01-24 23:59',
          resultDatetime: '2027-02-01 13:00',
          payEndDatetime: '2027-02-05 23:59',
          method: ''
        },
        {
          applyName: '新規テキスト受付',
          startDatetime: '2026-12-17 12:00',
          endDatetime: '2027-01-24 23:59',
          resultDatetime: '2027-02-01 13:00',
          payEndDatetime: '2027-02-05 23:59',
          method: 'ゲームのお知らせから'
        }
      ]
    }), VALID_TOKEN);

    expect(res.success).toBe(true);
    expect(res.result).toBe('application_added');
    expect(res.addedApplicationIds).toEqual(['AP-062', 'AP-063']);
    expect(res.skippedApplications).toEqual([]);
    expect(env.ApplicationRepository.insertApplication).toHaveBeenCalledTimes(2);
  });

  it('同一リクエスト内で受付名が異なっても同じURL集合＋申込期間の申込は重複防止されること', () => {
    const env = createImportContext({
      nextEvNum: 70,
      nextApNum: 130
    });

    const res = env.ImportService.handleUpsertEventApplications(createSamplePayload({
      applications: [
        {
          applyName: '一般会員先行',
          startDatetime: '2026-12-17 12:00',
          endDatetime: '2027-01-24 23:59',
          resultDatetime: '2027-02-01 13:00',
          payEndDatetime: '2027-02-05 23:59',
          method: 'DAY1：https://example.com/1\nDAY2：https://example.com/2'
        },
        {
          applyName: 'アソビストア一般会員先行',
          startDatetime: '2026-12-17 12:00',
          endDatetime: '2027-01-24 23:59',
          resultDatetime: '2027-02-01 13:00',
          payEndDatetime: '2027-02-05 23:59',
          method: 'DAY2：https://example.com/2/\nDAY1：https://example.com/1/'
        }
      ],
      options: { newEventPolicy: 'create', discordChannel: { mode: 'none' }, notify: false }
    }), VALID_TOKEN);

    expect(res.success).toBe(true);
    expect(res.result).toBe('event_created');
    expect(res.addedApplicationIds).toEqual(['AP-130']);
    expect(res.skippedApplications).toEqual([
      { applyName: 'アソビストア一般会員先行', reason: 'duplicate_in_request', existingId: null }
    ]);
    expect(res.warnings.some(w => w.includes('一般会員先行') && w.includes('受付名が異なる'))).toBe(true);
  });

  it('options.discordChannel.mode="none" でチャンネルを作らず、discordChannelId が null になること', () => {
    const env = createImportContext({ nextEvNum: 80, nextApNum: 140 });
    const res = env.ImportService.handleUpsertEventApplications(createSamplePayload({
      options: {
        newEventPolicy: 'create',
        discordChannel: { mode: 'none' },
        notify: false
      }
    }), VALID_TOKEN);

    expect(res.success).toBe(true);
    expect(res.result).toBe('event_created');
    expect(res.discordChannelId).toBeNull();
    expect(env.DiscordClient.createEventChannel).not.toHaveBeenCalled();
    expect(env.EventRepository.updateDiscordChannelId).not.toHaveBeenCalled();
    expect(env.eventsStore[0].discordChannelId).toBe('');
  });

  it('options.discordChannel.mode="share" で共有元のチャンネルIDが書き込まれ、新規作成せずカレンダーは通常作成されること', () => {
    const env = createImportContext({
      events: [{
        id: 'EV-025',
        brand: 'SideM',
        eventName: 'DAY1 公演',
        startDate: '2027-03-01',
        endDate: '2027-03-01',
        location: '幕張メッセ',
        discordChannelId: '123456789012345678'
      }],
      nextEvNum: 26,
      nextApNum: 150
    });

    const res = env.ImportService.handleUpsertEventApplications(createSamplePayload({
      event: {
        brand: 'SideM',
        name: 'DAY2 公演',
        startDate: '2027-04-01',
        endDate: '2027-04-01',
        location: 'Kアリーナ横浜',
        summary: ''
      },
      options: {
        newEventPolicy: 'create',
        discordChannel: { mode: 'share', shareFromEventId: 'EV-025' },
        notify: false
      }
    }), VALID_TOKEN);

    expect(res.success).toBe(true);
    expect(res.result).toBe('event_created');
    expect(res.eventId).toBe('EV-026');
    expect(res.discordChannelId).toBe('123456789012345678');
    expect(env.DiscordClient.createEventChannel).not.toHaveBeenCalled();
    expect(env.EventRepository.updateDiscordChannelId).not.toHaveBeenCalled();
    expect(env.CalendarClient.createAllDayEvent).toHaveBeenCalledTimes(1);
    const createdEvent = env.eventsStore.find(e => e.id === 'EV-026');
    expect(createdEvent.discordChannelId).toBe('123456789012345678');
  });

  it('discordChannel の不正な mode・share時の欠落・存在しないイベント・チャンネル未設定で validation_error になること（dryRun も同じ）', () => {
    const env = createImportContext({
      events: [{
        id: 'EV-030',
        brand: '学マス',
        eventName: 'チャンネルなしイベント',
        startDate: '2027-06-01',
        discordChannelId: ''
      }]
    });

    const invalidCases = [
      { discordChannel: 'create' },
      { discordChannel: { mode: 'unknown' } },
      { discordChannel: { mode: 'share' } },
      { discordChannel: { mode: 'share', shareFromEventId: 'EV-999' } },
      { discordChannel: { mode: 'share', shareFromEventId: 'EV-030' } }
    ];

    invalidCases.forEach(caseOpts => {
      [false, true].forEach(dryRun => {
        const res = env.ImportService.handleUpsertEventApplications(createSamplePayload({
          dryRun,
          options: { newEventPolicy: 'create', ...caseOpts }
        }), VALID_TOKEN);
        expect(res.success).toBe(false);
        expect(res.result).toBe('validation_error');
        expect(res.warnings.length).toBeGreaterThan(0);
      });
    });

    expect(env.EventRepository.insertEvent).not.toHaveBeenCalled();
    expect(env.CalendarClient.createAllDayEvent).not.toHaveBeenCalled();
    expect(env.DiscordClient.createEventChannel).not.toHaveBeenCalled();
  });

  it('options.discordChannel や mode を省略した場合は create 扱いになり、discordChannelId が返ること', () => {
    const envOmitObj = createImportContext({ nextEvNum: 90, nextApNum: 160 });
    const res1 = envOmitObj.ImportService.handleUpsertEventApplications(createSamplePayload({
      options: { newEventPolicy: 'create', notify: false }
    }), VALID_TOKEN);
    expect(res1.success).toBe(true);
    expect(res1.result).toBe('event_created');
    expect(res1.discordChannelId).toBe('ch-EV-090');
    expect(envOmitObj.DiscordClient.createEventChannel).toHaveBeenCalledTimes(1);

    const envOmitMode = createImportContext({ nextEvNum: 91, nextApNum: 161 });
    const res2 = envOmitMode.ImportService.handleUpsertEventApplications(createSamplePayload({
      options: { newEventPolicy: 'create', discordChannel: {}, notify: false }
    }), VALID_TOKEN);
    expect(res2.success).toBe(true);
    expect(res2.result).toBe('event_created');
    expect(res2.discordChannelId).toBe('ch-EV-091');
    expect(envOmitMode.DiscordClient.createEventChannel).toHaveBeenCalledTimes(1);
  });

  it('Webアプリ createEvent がシート登録 → カレンダー → Discord の順で実行し、3択と不正共有元を正しく扱うこと', () => {
    const callOrder = [];
    const env = createImportContext({
      events: [{
        id: 'EV-025',
        brand: 'シャニ',
        eventName: 'DAY1',
        startDate: '2027-07-01',
        discordChannelId: '987654321098765432'
      }],
      nextEvNum: 26
    });
    env.EventRepository.insertEvent.mockImplementationOnce((data) => {
      callOrder.push('sheet');
      const id = 'EV-026';
      env.eventsStore.push({ id, ...data, calendarEventId: '' });
      return id;
    });
    env.CalendarClient.createAllDayEvent.mockImplementationOnce((data) => {
      callOrder.push('calendar');
      return `cal-${data.id}`;
    });
    env.DiscordClient.createEventChannel.mockImplementationOnce((data) => {
      callOrder.push('discord');
      return `ch-${data.id}`;
    });

    const createRes = env.createEvent({
      brand: 'シャニ',
      eventName: '新イベント',
      startDate: '2027-08-01',
      discordChannel: { mode: 'create' }
    });
    expect(createRes).toEqual({ success: true, eventId: 'EV-026', discordChannelId: 'ch-EV-026' });
    expect(callOrder).toEqual(['sheet', 'calendar', 'discord']);

    const shareRes = env.createEvent({
      brand: 'シャニ',
      eventName: 'DAY2',
      startDate: '2027-09-01',
      discordChannel: { mode: 'share', shareFromEventId: 'EV-025' }
    });
    expect(shareRes.success).toBe(true);
    expect(shareRes.discordChannelId).toBe('987654321098765432');
    expect(env.DiscordClient.createEventChannel).toHaveBeenCalledTimes(1);

    const noneRes = env.createEvent({
      brand: 'シャニ',
      eventName: 'チャンネルなし',
      startDate: '2027-10-01',
      discordChannel: { mode: 'none' }
    });
    expect(noneRes.success).toBe(true);
    expect(noneRes.discordChannelId).toBeNull();
    expect(env.DiscordClient.createEventChannel).toHaveBeenCalledTimes(1);

    const invalidRes = env.createEvent({
      brand: 'シャニ',
      eventName: '不正共有',
      startDate: '2027-11-01',
      discordChannel: { mode: 'share', shareFromEventId: 'EV-999' }
    });
    expect(invalidRes.success).toBe(false);
    expect(invalidRes.error).toContain('EV-999');

    const failSheetEnv = createImportContext({ failInsertEvent: true });
    const failSheetRes = failSheetEnv.createEvent({
      brand: 'シャニ',
      eventName: 'シート失敗',
      startDate: '2027-12-01',
      discordChannel: { mode: 'create' }
    });
    expect(failSheetRes.success).toBe(false);
    expect(failSheetEnv.CalendarClient.createAllDayEvent).not.toHaveBeenCalled();
    expect(failSheetEnv.DiscordClient.createEventChannel).not.toHaveBeenCalled();
  });

  it('Webアプリ updateEvent がカレンダー同期・再作成時ID書き戻し・失敗時シート成功扱いを返すこと', () => {
    const envUpdate = createImportContext({
      events: [{
        id: 'EV-010',
        brand: 'デレ',
        eventName: '旧タイトル',
        startDate: '2027-05-01',
        calendarEventId: 'existing-cal-id'
      }]
    });
    const resUpdated = envUpdate.updateEvent({
      id: 'EV-010',
      brand: 'デレ',
      eventName: '新タイトル',
      startDate: '2027-05-02',
      endDate: '2027-05-03',
      location: '新会場',
      description: '新概要'
    });
    expect(resUpdated).toEqual({
      success: true,
      calendarSync: 'updated',
      calendarEventId: 'existing-cal-id'
    });
    expect(envUpdate.CalendarClient.syncUpdatedEvent).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'EV-010', calendarEventId: 'existing-cal-id', eventName: '新タイトル' })
    );

    const envRecreate = createImportContext({
      events: [{
        id: 'EV-011',
        brand: 'デレ',
        eventName: '未登録イベント',
        startDate: '2027-06-01',
        calendarEventId: ''
      }]
    });
    const resRecreated = envRecreate.updateEvent({
      id: 'EV-011',
      brand: 'デレ',
      eventName: '更新後イベント',
      startDate: '2027-06-02'
    });
    expect(resRecreated).toEqual({
      success: true,
      calendarSync: 'recreated',
      calendarEventId: 'cal-recreated-2027-06-02'
    });
    expect(envRecreate.EventRepository.updateCalendarEventId).toHaveBeenCalledWith('EV-011', 'cal-recreated-2027-06-02');
    expect(envRecreate.eventsStore[0].calendarEventId).toBe('cal-recreated-2027-06-02');

    const envFail = createImportContext({
      events: [{
        id: 'EV-012',
        brand: 'デレ',
        eventName: '失敗テスト',
        startDate: '2027-07-01',
        calendarEventId: 'old-cal'
      }],
      failSyncCalendar: true
    });
    const resFail = envFail.updateEvent({
      id: 'EV-012',
      brand: 'デレ',
      eventName: '更新後タイトル',
      startDate: '2027-07-02'
    });
    expect(resFail).toEqual({
      success: true,
      calendarSync: 'failed',
      calendarEventId: null
    });
    expect(envFail.eventsStore[0].eventName).toBe('更新後タイトル');
  });
});
