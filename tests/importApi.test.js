import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import vm from 'vm';

function createImportContext(options = {}) {
  const eventsStore = (options.events || []).map(ev => ({ ...ev }));
  const appsStore = (options.applications || []).map(ap => ({ ...ap }));
  let nextEvNum = options.nextEvNum || (eventsStore.length + 1);
  let nextApNum = options.nextApNum || (appsStore.length + 1);

  const logs = [];
  const lockCalls = { waitLock: 0, releaseLock: 0 };

  const SheetService = {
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
        discordChannelId: ''
      });
      return id;
    }),
    updateDiscordChannelId: vi.fn((eventId, channelId) => {
      if (options.failUpdateDiscordChannelId) {
        throw new Error('Sheet updateDiscordChannelId failed');
      }
      const target = eventsStore.find(e => e.id === eventId);
      if (target) target.discordChannelId = channelId;
    }),
    insertApplication: vi.fn((data) => {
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

  const CalendarService = {
    createAllDayEvent: vi.fn((data) => {
      if (options.failCalendar) {
        throw new Error('Calendar error');
      }
      return `cal-${data.startDate}`;
    })
  };

  const DiscordService = {
    notifyNewCalendarEvent: vi.fn(),
    createEventChannel: vi.fn((data) => {
      if (options.failDiscordChannel) {
        throw new Error('Discord channel error');
      }
      return `ch-${data.id}`;
    }),
    notifyNewApplication: vi.fn()
  };

  const LockService = {
    getScriptLock: vi.fn(() => ({
      waitLock: vi.fn(() => { lockCalls.waitLock++; }),
      releaseLock: vi.fn(() => { lockCalls.releaseLock++; })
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
    SheetService,
    CalendarService,
    DiscordService,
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

  const commonJs = fs.readFileSync(path.resolve(__dirname, '../spreadsheet/共通関数.js'), 'utf8');
  const importJs = fs.readFileSync(path.resolve(__dirname, '../spreadsheet/外部取込API.js'), 'utf8');
  const webAppJs = fs.readFileSync(path.resolve(__dirname, '../spreadsheet/Webアプリ.js'), 'utf8');

  vm.createContext(context);
  vm.runInContext(commonJs, context);
  const ImportService = vm.runInContext(`${importJs};\nImportService;`, context);
  vm.runInContext(webAppJs, context);

  return {
    context,
    ImportService,
    doPost: context.doPost,
    SheetService,
    CalendarService,
    DiscordService,
    LockService,
    eventsStore,
    appsStore,
    logs,
    lockCalls
  };
}

function createSamplePayload(overrides = {}) {
  return {
    action: 'upsertEventApplications',
    token: 'secret-token-123',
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
      createDiscordChannel: true,
      notify: true
    },
    ...overrides
  };
}

describe('外部取込API (ImportService / doPost) の単体テスト', () => {
  it('トークン不一致で unauthorized になり、副作用やトークン漏洩がないこと', () => {
    const env = createImportContext({ token: 'correct-secret' });
    const payload = createSamplePayload({ token: 'wrong-secret' });

    const res = env.ImportService.handleUpsertEventApplications(payload);

    expect(res.success).toBe(false);
    expect(res.result).toBe('unauthorized');
    expect(env.SheetService.fetchEvents).not.toHaveBeenCalled();
    expect(env.SheetService.insertEvent).not.toHaveBeenCalled();
    expect(env.SheetService.insertApplication).not.toHaveBeenCalled();
    expect(env.CalendarService.createAllDayEvent).not.toHaveBeenCalled();
    expect(env.DiscordService.createEventChannel).not.toHaveBeenCalled();
    expect(env.LockService.getScriptLock).not.toHaveBeenCalled();
    expect(JSON.stringify(res)).not.toContain('correct-secret');
    expect(JSON.stringify(res)).not.toContain('wrong-secret');
    expect(env.logs.join('\n')).not.toContain('correct-secret');
    expect(env.logs.join('\n')).not.toContain('wrong-secret');
  });

  it('IMPORT_API_TOKEN 未設定時は安全側に倒して unauthorized になること', () => {
    const env = createImportContext({ token: '' });
    const payload = createSamplePayload({ token: '' });

    const res = env.ImportService.handleUpsertEventApplications(payload);

    expect(res.success).toBe(false);
    expect(res.result).toBe('unauthorized');
    expect(env.SheetService.insertEvent).not.toHaveBeenCalled();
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

    const res = env.ImportService.handleUpsertEventApplications(payload);

    expect(res.success).toBe(false);
    expect(res.result).toBe('validation_error');
    expect(res.warnings.length).toBeGreaterThan(0);
    expect(env.SheetService.insertEvent).not.toHaveBeenCalled();
    expect(env.SheetService.insertApplication).not.toHaveBeenCalled();
    expect(env.CalendarService.createAllDayEvent).not.toHaveBeenCalled();
    expect(env.DiscordService.createEventChannel).not.toHaveBeenCalled();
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

    const res = env.ImportService.handleUpsertEventApplications(payload);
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

    const res = env.ImportService.handleUpsertEventApplications(payload);

    expect(res.success).toBe(true);
    expect(res.dryRun).toBe(true);
    expect(res.result).toBe('application_added');
    expect(res.eventId).toBe('EV-014');
    expect(res.createdEvent).toBe(false);
    expect(res.addedApplicationIds).toEqual([]);
    expect(env.SheetService.insertEvent).not.toHaveBeenCalled();
    expect(env.SheetService.insertApplication).not.toHaveBeenCalled();
    expect(env.CalendarService.createAllDayEvent).not.toHaveBeenCalled();
    expect(env.DiscordService.createEventChannel).not.toHaveBeenCalled();
    expect(env.DiscordService.notifyNewApplication).not.toHaveBeenCalled();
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

    const res = env.ImportService.handleUpsertEventApplications(payload);

    expect(res.success).toBe(true);
    expect(res.result).toBe('application_added');
    expect(res.eventId).toBe('EV-014');
    expect(res.createdEvent).toBe(false);
    expect(res.addedApplicationIds).toEqual(['AP-046']);
    expect(env.SheetService.insertEvent).not.toHaveBeenCalled();
    expect(env.SheetService.insertApplication).toHaveBeenCalledTimes(1);
    expect(env.DiscordService.notifyNewApplication).toHaveBeenCalledTimes(1);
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

    const res = env.ImportService.handleUpsertEventApplications(payload);

    expect(res.success).toBe(true);
    expect(res.result).toBe('duplicate');
    expect(res.eventId).toBe('EV-014');
    expect(res.addedApplicationIds).toEqual([]);
    expect(res.skippedApplications).toHaveLength(1);
    expect(res.skippedApplications[0].existingId).toBe('AP-046');
    expect(env.SheetService.insertApplication).not.toHaveBeenCalled();
    expect(env.DiscordService.notifyNewApplication).not.toHaveBeenCalled();
  });

  it('新規イベント + require_approval で candidate_detected になり、登録されないこと', () => {
    const env = createImportContext();
    const payload = createSamplePayload({
      options: {
        newEventPolicy: 'require_approval',
        createDiscordChannel: true,
        notify: true
      }
    });

    const res = env.ImportService.handleUpsertEventApplications(payload);

    expect(res.success).toBe(true);
    expect(res.result).toBe('candidate_detected');
    expect(res.eventId).toBeNull();
    expect(res.createdEvent).toBe(false);
    expect(env.SheetService.insertEvent).not.toHaveBeenCalled();
    expect(env.SheetService.insertApplication).not.toHaveBeenCalled();
    expect(env.CalendarService.createAllDayEvent).not.toHaveBeenCalled();
    expect(env.DiscordService.createEventChannel).not.toHaveBeenCalled();
  });

  it('新規イベント + create でイベントと申込が登録され、カレンダー・Discordチャンネル・通知が実行されること', () => {
    const env = createImportContext({ nextEvNum: 15, nextApNum: 50 });
    const payload = createSamplePayload({
      options: {
        newEventPolicy: 'create',
        createDiscordChannel: true,
        notify: true
      }
    });

    const res = env.ImportService.handleUpsertEventApplications(payload);

    expect(res.success).toBe(true);
    expect(res.result).toBe('event_created');
    expect(res.eventId).toBe('EV-015');
    expect(res.createdEvent).toBe(true);
    expect(res.addedApplicationIds).toEqual(['AP-050']);
    expect(env.CalendarService.createAllDayEvent).toHaveBeenCalledTimes(1);
    expect(env.DiscordService.notifyNewCalendarEvent).toHaveBeenCalledTimes(1);
    expect(env.SheetService.insertEvent).toHaveBeenCalledTimes(1);
    expect(env.DiscordService.createEventChannel).toHaveBeenCalledTimes(1);
    expect(env.SheetService.updateDiscordChannelId).toHaveBeenCalledWith('EV-015', 'ch-EV-015');
    expect(env.SheetService.insertApplication).toHaveBeenCalledTimes(1);
    expect(env.DiscordService.notifyNewApplication).toHaveBeenCalledTimes(1);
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

    const res = env.ImportService.handleUpsertEventApplications(payload);

    expect(res.success).toBe(false);
    expect(res.result).toBe('ambiguous');
    expect(res.warnings[0]).toContain('EV-010');
    expect(res.warnings[0]).toContain('EV-011');
    expect(env.SheetService.insertEvent).not.toHaveBeenCalled();
    expect(env.SheetService.insertApplication).not.toHaveBeenCalled();
  });

  it('同じペイロードを再送しても二重登録されず、2回目は duplicate になること', () => {
    const env = createImportContext({ nextEvNum: 20, nextApNum: 60 });
    const payload = createSamplePayload({
      options: {
        newEventPolicy: 'create',
        createDiscordChannel: true,
        notify: true
      }
    });

    const firstRes = env.ImportService.handleUpsertEventApplications(payload);
    expect(firstRes.result).toBe('event_created');
    expect(firstRes.eventId).toBe('EV-020');
    expect(firstRes.addedApplicationIds).toEqual(['AP-060']);

    const secondRes = env.ImportService.handleUpsertEventApplications(payload);
    expect(secondRes.success).toBe(true);
    expect(secondRes.result).toBe('duplicate');
    expect(secondRes.eventId).toBe('EV-020');
    expect(secondRes.createdEvent).toBe(false);
    expect(secondRes.addedApplicationIds).toEqual([]);
    expect(env.SheetService.insertEvent).toHaveBeenCalledTimes(1);
    expect(env.SheetService.insertApplication).toHaveBeenCalledTimes(1);
    expect(env.CalendarService.createAllDayEvent).toHaveBeenCalledTimes(1);
    expect(env.DiscordService.createEventChannel).toHaveBeenCalledTimes(1);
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
        createDiscordChannel: true,
        notify: true
      }
    });

    const res = env.ImportService.handleUpsertEventApplications(payload);

    expect(res.success).toBe(true);
    expect(res.result).toBe('event_created');
    expect(res.eventId).toBe('EV-030');
    expect(res.warnings.some(w => w.includes('書き戻しが失敗'))).toBe(true);
  });

  it('doPost(e) が JSON リクエストを受け取り JSON レスポンスを返すこと', () => {
    const env = createImportContext({
      options: {},
      nextEvNum: 1,
      nextApNum: 1
    });
    const payload = createSamplePayload();

    const output = env.doPost({
      postData: { contents: JSON.stringify(payload) }
    });

    expect(output._mimeType).toBe('application/json');
    const parsed = JSON.parse(output.getContent());
    expect(parsed.success).toBe(true);
    expect(parsed.result).toBe('candidate_detected');
  });

  it('doPost(e) に不正な JSON が渡された場合は validation_error を返すこと', () => {
    const env = createImportContext();
    const output = env.doPost({
      postData: { contents: '{invalid-json' }
    });

    const parsed = JSON.parse(output.getContent());
    expect(parsed.success).toBe(false);
    expect(parsed.result).toBe('validation_error');
  });
});
