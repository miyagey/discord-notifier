import { describe, it, expect, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import vm from 'vm';

function createCalendarContext(options = {}) {
  const existingEvents = new Map();
  if (options.events) {
    Object.entries(options.events).forEach(([id, ev]) => {
      existingEvents.set(id, ev);
    });
  }

  const createdEvents = [];
  let nextCreatedId = 1;

  const calendar = {
    getEventById: vi.fn((id) => {
      if (options.throwOnGetEventById) {
        throw new Error('Calendar API error');
      }
      return existingEvents.get(id) || null;
    }),
    createAllDayEvent: vi.fn((title, startDate, endDate, opts) => {
      if (options.throwOnCreate) {
        throw new Error('Create failed');
      }
      const id = `new-cal-${nextCreatedId++}`;
      const record = { id, title, startDate, endDate, options: opts };
      createdEvents.push(record);
      return { getId: () => id };
    })
  };

  const CalendarApp = {
    getCalendarById: vi.fn(() => (options.noCalendar ? null : calendar))
  };

  const context = {
    CALENDAR_ID: options.calendarId !== undefined ? options.calendarId : 'test-calendar@group.calendar.google.com',
    CalendarApp,
    Logger: { log: vi.fn() },
    console,
    Date,
    String,
    Object,
    Array,
    Utilities: {
      sleep: vi.fn(),
      formatDate: (d) => String(d)
    }
  };

  const commonJs = fs.readFileSync(path.resolve(__dirname, '../spreadsheet/共通関数.js'), 'utf8');
  const calendarJs = fs.readFileSync(path.resolve(__dirname, '../spreadsheet/カレンダー操作.js'), 'utf8');

  vm.createContext(context);
  vm.runInContext(commonJs, context);
  const CalendarService = vm.runInContext(`${calendarJs};\nCalendarService;`, context);

  return { CalendarService, calendar, createdEvents };
}

describe('CalendarService.syncUpdatedEvent の単体テスト', () => {
  it('既存予定のタイトル（サフィックス付き）・終日日程（終了日は翌日）・会場・概要を更新すること', () => {
    const mockCalEvent = {
      setTitle: vi.fn(),
      setAllDayDates: vi.fn(),
      setLocation: vi.fn(),
      setDescription: vi.fn()
    };
    const env = createCalendarContext({
      events: { 'cal-123': mockCalEvent }
    });

    const result = env.CalendarService.syncUpdatedEvent({
      calendarEventId: 'cal-123',
      brand: '学マス',
      eventName: '初星学園ライブ',
      startDate: '2027-05-10',
      endDate: '2027-05-11',
      location: 'Kアリーナ横浜',
      description: '更新後の概要'
    });

    expect(result).toEqual({ status: 'updated', calendarEventId: 'cal-123' });
    expect(mockCalEvent.setTitle).toHaveBeenCalledWith('【学マス】初星学園ライブ(システム登録)');

    const [startArg, endArg] = mockCalEvent.setAllDayDates.mock.calls[0];
    const expectedStart = new Date('2027-05-10');
    const expectedEnd = new Date('2027-05-11');
    expectedEnd.setDate(expectedEnd.getDate() + 1);
    expect(startArg.getTime()).toBe(expectedStart.getTime());
    expect(endArg.getTime()).toBe(expectedEnd.getTime());

    expect(mockCalEvent.setLocation).toHaveBeenCalledWith('Kアリーナ横浜');
    expect(mockCalEvent.setDescription).toHaveBeenCalledWith('更新後の概要');
    expect(env.calendar.createAllDayEvent).not.toHaveBeenCalled();
  });

  it('カレンダーIDが未設定の場合は新規に再作成し recreated と新IDを返すこと', () => {
    const env = createCalendarContext();

    const result = env.CalendarService.syncUpdatedEvent({
      calendarEventId: '',
      brand: 'シャニ',
      eventName: '単日公演',
      startDate: '2027-08-15',
      endDate: '2027-08-15',
      location: '幕張メッセ',
      description: '説明文'
    });

    expect(result).toEqual({ status: 'recreated', calendarEventId: 'new-cal-1' });
    expect(env.calendar.getEventById).not.toHaveBeenCalled();
    expect(env.calendar.createAllDayEvent).toHaveBeenCalledTimes(1);
    expect(env.createdEvents[0].title).toBe('【シャニ】単日公演(システム登録)');
  });

  it('既存予定が見つからない（削除済み）場合は新規に再作成し recreated と新IDを返すこと', () => {
    const env = createCalendarContext({ events: {} });

    const result = env.CalendarService.syncUpdatedEvent({
      calendarEventId: 'deleted-cal-id',
      brand: 'デレ',
      eventName: '削除済み公演',
      startDate: '2027-09-01',
      location: '',
      description: ''
    });

    expect(result).toEqual({ status: 'recreated', calendarEventId: 'new-cal-1' });
    expect(env.calendar.getEventById).toHaveBeenCalledWith('deleted-cal-id');
    expect(env.calendar.createAllDayEvent).toHaveBeenCalledTimes(1);
  });

  it('カレンダー操作で例外が発生した場合は failed を返すこと', () => {
    const env = createCalendarContext({ throwOnGetEventById: true });

    const result = env.CalendarService.syncUpdatedEvent({
      calendarEventId: 'err-cal-id',
      brand: 'SideM',
      eventName: 'エラー公演',
      startDate: '2027-10-01'
    });

    expect(result).toEqual({ status: 'failed', calendarEventId: null });
  });
});
