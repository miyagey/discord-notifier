import { describe, it, expect, beforeAll } from 'vitest';
import { loadGasScripts } from './helpers/gasLoader.js';

function createUtilities() {
  return {
    formatDate(date, timeZone, formatStr) {
      if (!date || isNaN(new Date(date).getTime())) return '';
      const d = new Date(date);
      const utc = d.getTime() + (d.getTimezoneOffset() * 60000);
      const jstOffset = 9 * 60 * 60000;
      const jstDate = new Date(utc + jstOffset);

      const year = jstDate.getFullYear();
      const month = String(jstDate.getMonth() + 1).padStart(2, '0');
      const day = String(jstDate.getDate()).padStart(2, '0');
      const hours = String(jstDate.getHours()).padStart(2, '0');
      const minutes = String(jstDate.getMinutes()).padStart(2, '0');

      return formatStr
        .replace(/yyyy/g, String(year))
        .replace(/MM/g, month)
        .replace(/dd/g, day)
        .replace(/HH/g, hours)
        .replace(/mm/g, minutes);
    }
  };
}

let isDeadlineRemindTarget;
let isFirstComeRemindTarget;
let isResaleRemindTarget;
let isPaymentRemindTarget;
let isUnregisteredCalendarEvent;
let EventRepository;
let ApplicationRepository;
let applyRows;
let masterRows;

beforeAll(() => {
  applyRows = [];
  masterRows = [];

  const mockApplySheet = {
    getDataRange: () => ({ getValues: () => applyRows })
  };
  const mockMasterSheet = {
    getDataRange: () => ({ getValues: () => masterRows })
  };
  const mockSpreadsheet = {
    getSheetByName: (name) => {
      if (name === '申し込み管理') return mockApplySheet;
      if (name === 'イベントマスター') return mockMasterSheet;
      return null;
    }
  };

  const context = {
    COMMON_SHEET_URL: '',
    SpreadsheetApp: {
      getActiveSpreadsheet: () => mockSpreadsheet,
      openByUrl: () => mockSpreadsheet
    },
    Logger: { log: () => {} },
    console,
    Date,
    String,
    Array,
    Object,
    Boolean,
    isNaN,
    Utilities: createUtilities()
  };

  [
    isDeadlineRemindTarget,
    isFirstComeRemindTarget,
    isResaleRemindTarget,
    isPaymentRemindTarget,
    isUnregisteredCalendarEvent,
    EventRepository,
    ApplicationRepository
  ] = loadGasScripts(
    context,
    ['infrastructure/EventRepository.js', 'infrastructure/ApplicationRepository.js'],
    '[isDeadlineRemindTarget, isFirstComeRemindTarget, isResaleRemindTarget, isPaymentRemindTarget, isUnregisteredCalendarEvent, EventRepository, ApplicationRepository]'
  );
});

describe('DomainRules.js (抽出判定条件) の単体テスト', () => {
  // 2026-11-10 10:00 JST
  const baseDate = new Date('2026-11-10T10:00:00+09:00');

  describe('isDeadlineRemindTarget', () => {
    it('本日締切かつ基準時刻より後の通常申込のみ true を返すこと', () => {
      expect(isDeadlineRemindTarget({
        id: 'AP-001',
        applyName: 'CD先行抽選',
        endDatetime: '2026-11-10T23:59:00+09:00'
      }, baseDate)).toBe(true);
    });

    it('先着・リセールを含む受付名は除外すること', () => {
      expect(isDeadlineRemindTarget({
        id: 'AP-002',
        applyName: '一般先着',
        endDatetime: '2026-11-10T23:59:00+09:00'
      }, baseDate)).toBe(false);

      expect(isDeadlineRemindTarget({
        id: 'AP-003',
        applyName: '公式リセール',
        endDatetime: '2026-11-10T23:59:00+09:00'
      }, baseDate)).toBe(false);
    });

    it('締切時刻が基準時刻以前、または別日・欠損時は false を返すこと', () => {
      expect(isDeadlineRemindTarget({
        id: 'AP-004',
        applyName: 'CD先行抽選',
        endDatetime: '2026-11-10T10:00:00+09:00'
      }, baseDate)).toBe(false);

      expect(isDeadlineRemindTarget({
        id: 'AP-005',
        applyName: 'CD先行抽選',
        endDatetime: '2026-11-11T23:59:00+09:00'
      }, baseDate)).toBe(false);

      expect(isDeadlineRemindTarget({ id: '', applyName: 'CD先行', endDatetime: '2026-11-10T23:59:00+09:00' }, baseDate)).toBe(false);
      expect(isDeadlineRemindTarget({ id: 'AP-006', applyName: 'CD先行', endDatetime: '' }, baseDate)).toBe(false);
      expect(isDeadlineRemindTarget(null, baseDate)).toBe(false);
    });
  });

  describe('isFirstComeRemindTarget', () => {
    it('翌日開始の先着受付のみ true を返すこと', () => {
      expect(isFirstComeRemindTarget({
        id: 'AP-010',
        applyName: '一般先着受付',
        startDatetime: '2026-11-11T12:00:00+09:00'
      }, baseDate)).toBe(true);
    });

    it('先着以外・当日開始・翌々日開始・欠損時は false を返すこと', () => {
      expect(isFirstComeRemindTarget({
        id: 'AP-011',
        applyName: 'CD先行抽選',
        startDatetime: '2026-11-11T12:00:00+09:00'
      }, baseDate)).toBe(false);

      expect(isFirstComeRemindTarget({
        id: 'AP-012',
        applyName: '一般先着',
        startDatetime: '2026-11-10T12:00:00+09:00'
      }, baseDate)).toBe(false);

      expect(isFirstComeRemindTarget({
        id: 'AP-013',
        applyName: '一般先着',
        startDatetime: '2026-11-12T12:00:00+09:00'
      }, baseDate)).toBe(false);

      expect(isFirstComeRemindTarget({ id: 'AP-014', applyName: '一般先着', startDatetime: null }, baseDate)).toBe(false);
      expect(isFirstComeRemindTarget(null, baseDate)).toBe(false);
    });
  });

  describe('isResaleRemindTarget', () => {
    it('リセール受付期間中（開始日・中間日・終了日）に true を返すこと', () => {
      expect(isResaleRemindTarget({
        id: 'AP-020',
        applyName: '公式リセール',
        startDatetime: '2026-11-10T12:00:00+09:00',
        endDatetime: '2026-11-15T23:59:00+09:00'
      }, baseDate)).toBe(true);

      expect(isResaleRemindTarget({
        id: 'AP-021',
        applyName: '公式リセール',
        startDatetime: '2026-11-05T12:00:00+09:00',
        endDatetime: '2026-11-15T23:59:00+09:00'
      }, baseDate)).toBe(true);

      expect(isResaleRemindTarget({
        id: 'AP-022',
        applyName: '公式リセール',
        startDatetime: '2026-11-05T12:00:00+09:00',
        endDatetime: '2026-11-10T09:00:00+09:00'
      }, baseDate)).toBe(true);
    });

    it('リセール以外・期間外・日時欠損時は false を返すこと', () => {
      expect(isResaleRemindTarget({
        id: 'AP-023',
        applyName: '一般先着',
        startDatetime: '2026-11-05T12:00:00+09:00',
        endDatetime: '2026-11-15T23:59:00+09:00'
      }, baseDate)).toBe(false);

      expect(isResaleRemindTarget({
        id: 'AP-024',
        applyName: '公式リセール',
        startDatetime: '2026-11-11T12:00:00+09:00',
        endDatetime: '2026-11-15T23:59:00+09:00'
      }, baseDate)).toBe(false);

      expect(isResaleRemindTarget({
        id: 'AP-025',
        applyName: '公式リセール',
        startDatetime: '2026-11-05T12:00:00+09:00',
        endDatetime: '2026-11-09T23:59:00+09:00'
      }, baseDate)).toBe(false);

      expect(isResaleRemindTarget({
        id: 'AP-026',
        applyName: '公式リセール',
        startDatetime: '2026-11-05T12:00:00+09:00',
        endDatetime: ''
      }, baseDate)).toBe(false);
    });
  });

  describe('isPaymentRemindTarget', () => {
    it('本日入金締切かつ基準時刻より後の申込に true を返すこと（先着・リセールも対象）', () => {
      expect(isPaymentRemindTarget({
        id: 'AP-030',
        payEndDatetime: '2026-11-10T21:00:00+09:00'
      }, baseDate)).toBe(true);
    });

    it('入金締切時刻が基準時刻以前・別日・欠損時は false を返すこと', () => {
      expect(isPaymentRemindTarget({
        id: 'AP-031',
        payEndDatetime: '2026-11-10T10:00:00+09:00'
      }, baseDate)).toBe(false);

      expect(isPaymentRemindTarget({
        id: 'AP-032',
        payEndDatetime: '2026-11-11T21:00:00+09:00'
      }, baseDate)).toBe(false);

      expect(isPaymentRemindTarget({ id: 'AP-033', payEndDatetime: '' }, baseDate)).toBe(false);
      expect(isPaymentRemindTarget(null, baseDate)).toBe(false);
    });
  });

  describe('isUnregisteredCalendarEvent', () => {
    it('カレンダーID未設定かつ開始日ありのみ true を返すこと', () => {
      expect(isUnregisteredCalendarEvent({ calendarEventId: '', startDate: '2026-12-01' })).toBe(true);
      expect(isUnregisteredCalendarEvent({ calendarEventId: 'cal-1', startDate: '2026-12-01' })).toBe(false);
      expect(isUnregisteredCalendarEvent({ calendarEventId: '', startDate: '' })).toBe(false);
      expect(isUnregisteredCalendarEvent(null)).toBe(false);
    });
  });
});

describe('リポジトリ抽出メソッド（ドメインルール連携・DTO形式維持）の単体テスト', () => {
  const baseDate = new Date('2026-11-10T10:00:00+09:00');

  it('fetchDeadline/FirstCome/Resale/PaymentApplyItems が従来どおりの DTO 配列を返すこと', () => {
    applyRows = [
      ['申込ID', 'イベントID', 'ブランド', 'イベント名', '受付名', '開始日時', '締切日時', '方法', '当落日時', '入金締切日時', 'ステータス'],
      ['AP-1', 'EV-1', ' 学マス ', ' 初星公演 ', 'CD先行', '2026-11-01T12:00:00+09:00', '2026-11-10T23:59:00+09:00', 'https://example.com/1', '', '2026-11-15T21:00:00+09:00', ''],
      ['AP-2', 'EV-2', 'シャニ', 'LIVE', '一般先着', '2026-11-11T10:00:00+09:00', '2026-11-10T23:59:00+09:00', 'https://example.com/2', '', '', ''],
      ['AP-3', 'EV-3', 'デレ', 'TOUR', '公式リセール', '2026-11-09T12:00:00+09:00', '2026-11-12T23:59:00+09:00', 'https://example.com/3', '', '2026-11-10T21:00:00+09:00', ''],
      ['AP-4', 'EV-4', 'SideM', 'FES', '抽選終了', '2026-11-01T12:00:00+09:00', '2026-11-10T09:00:00+09:00', 'https://example.com/4', '', '2026-11-10T09:59:00+09:00', '']
    ];

    expect(ApplicationRepository.fetchDeadlineApplyItems(baseDate)).toEqual([
      {
        id: 'AP-1',
        eventId: 'EV-1',
        brand: '学マス',
        eventName: '初星公演',
        applyName: 'CD先行',
        endDatetime: '2026-11-10 23:59',
        method: 'https://example.com/1'
      }
    ]);

    expect(ApplicationRepository.fetchFirstComeApplyItems(baseDate)).toEqual([
      {
        id: 'AP-2',
        eventId: 'EV-2',
        brand: 'シャニ',
        eventName: 'LIVE',
        applyName: '一般先着',
        startDatetime: '2026-11-11 10:00',
        method: 'https://example.com/2'
      }
    ]);

    expect(ApplicationRepository.fetchResaleApplyItems(baseDate)).toEqual([
      {
        id: 'AP-3',
        eventId: 'EV-3',
        brand: 'デレ',
        eventName: 'TOUR',
        applyName: '公式リセール',
        endDatetime: '2026-11-12 23:59',
        method: 'https://example.com/3'
      }
    ]);

    expect(ApplicationRepository.fetchPaymentApplyItems(baseDate)).toEqual([
      {
        id: 'AP-3',
        eventId: 'EV-3',
        brand: 'デレ',
        eventName: 'TOUR',
        applyName: '公式リセール',
        payEndDatetime: '2026-11-10 21:00',
        method: 'https://example.com/3'
      }
    ]);
  });

  it('fetchUnregisteredCalendarEvents が未登録行のみ正しい rowIndex 付き DTO で返すこと', () => {
    masterRows = [
      ['イベントID', 'ブランド', 'イベント名', '開始日', '終了日', '会場', '概要', 'カレンダーID', 'ステータス', 'DiscordチャンネルID'],
      ['EV-1', '学マス', '登録済み公演', '2026-12-01T00:00:00+09:00', '', '武道館', '概要1', 'cal-1', '', ''],
      ['EV-2', 'シャニ', '未登録公演', '2026-12-10T00:00:00+09:00', '', '幕張メッセ', '概要2', '', '', ''],
      ['EV-3', 'デレ', '日付なし公演', '', '', 'ドーム', '概要3', '', '', '']
    ];

    expect(EventRepository.fetchUnregisteredCalendarEvents()).toEqual([
      {
        rowIndex: 3,
        brand: 'シャニ',
        eventName: '未登録公演',
        startDate: '2026-12-10',
        endDate: '2026-12-10',
        location: '幕張メッセ',
        description: '概要2'
      }
    ]);
  });
});
