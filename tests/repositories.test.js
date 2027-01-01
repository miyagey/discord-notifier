import { describe, it, expect, vi } from 'vitest';
import { loadGasScripts } from './helpers/gasLoader.js';

function createMockSheet(rows) {
  const data = rows.map(row => row.slice());
  return {
    rows: data,
    getDataRange: () => ({
      getValues: () => data.map(row => row.slice())
    }),
    getLastRow: () => data.length,
    appendRow: (row) => {
      data.push(row.slice());
    },
    getRange: (row1Based, col1Based) => ({
      setValue: (val) => {
        while (data.length < row1Based) {
          data.push([]);
        }
        data[row1Based - 1][col1Based - 1] = val;
      }
    })
  };
}

function loadRepositories(masterRows, applyRows) {
  const masterSheet = createMockSheet(masterRows);
  const applySheet = createMockSheet(applyRows);
  const spreadsheet = {
    getSheetByName: (name) => {
      if (name === 'イベントマスター') return masterSheet;
      if (name === '申し込み管理') return applySheet;
      return null;
    }
  };

  const context = {
    COMMON_SHEET_URL: 'https://docs.google.com/spreadsheets/d/test/edit',
    SpreadsheetApp: {
      openByUrl: () => spreadsheet,
      getActiveSpreadsheet: () => spreadsheet
    },
    Utilities: {
      formatDate: (d, tz, fmt) => {
        const dt = d instanceof Date ? d : new Date(d);
        // GASの Utilities.formatDate は指定タイムゾーンで整形するため、モックもJSTで整形する
        const parts = Object.fromEntries(
          new Intl.DateTimeFormat('en-CA', {
            timeZone: tz === 'JST' ? 'Asia/Tokyo' : tz,
            year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
          }).formatToParts(dt).map(part => [part.type, part.value])
        );
        const y = parts.year;
        const m = parts.month;
        const day = parts.day;
        const hh = parts.hour;
        const mm = parts.minute;
        return fmt
          .replace('yyyy', y)
          .replace('MM', m)
          .replace('dd', day)
          .replace('HH', hh)
          .replace('mm', mm);
      }
    },
    Logger: { log: vi.fn() },
    console: { error: vi.fn(), warn: vi.fn(), log: vi.fn() }
  };

  const repos = loadGasScripts(
    context,
    [
      'infrastructure/EventRepository.js',
      'infrastructure/ApplicationRepository.js'
    ],
    '({ EventRepository, ApplicationRepository })'
  );

  return {
    EventRepository: repos.EventRepository,
    ApplicationRepository: repos.ApplicationRepository,
    masterSheet,
    applySheet
  };
}

describe('EventRepository / ApplicationRepository 単体テスト', () => {
  const MASTER_HEADER = ['イベントID', 'ブランド名', 'イベント名', '開始日', '終了日', '会場', '概要', 'カレンダーID', 'ステータス', 'DiscordチャンネルID'];
  const APPLY_HEADER = ['申込ID', 'イベントID', 'ブランド名', 'イベント名', '受付名', '開始日時', '締切日時', '申込方法', '当落日時', '入金締切日時', 'ステータス'];

  it('updateCalendarEventId / updateDiscordChannelId / updateCalendarEventIdByRow が該当列を更新すること', () => {
    const { EventRepository, masterSheet } = loadRepositories(
      [
        MASTER_HEADER,
        ['EV-001', '学マス', '初星公演', '2027-01-10', '2027-01-11', '幕張メッセ', '概要', '', '開催前', '']
      ],
      [APPLY_HEADER]
    );

    expect(EventRepository.updateCalendarEventId('EV-001', 'cal-1')).toBe(true);
    expect(EventRepository.updateDiscordChannelId('EV-001', 'ch-1')).toBe(true);
    expect(EventRepository.updateCalendarEventId('EV-999', 'cal-x')).toBe(false);
    expect(masterSheet.rows[1][7]).toBe('cal-1');
    expect(masterSheet.rows[1][9]).toBe('ch-1');

    EventRepository.updateCalendarEventIdByRow(2, 'cal-2');
    expect(masterSheet.rows[1][7]).toBe('cal-2');
  });

  it('findEventBrandAndName がイベントマスターからブランド名・イベント名を返すこと', () => {
    const { EventRepository } = loadRepositories(
      [
        MASTER_HEADER,
        ['EV-001', 'デレ', 'シンデレラ公演', '2027-02-01', '2027-02-02', 'ドーム', '', '', '開催前', '']
      ],
      [APPLY_HEADER]
    );

    expect(EventRepository.findEventBrandAndName('EV-001')).toEqual({
      brand: 'デレ',
      eventName: 'シンデレラ公演'
    });
    expect(EventRepository.findEventBrandAndName('EV-404')).toBeNull();
  });

  it('insertApplication / updateApplicationRow が EventRepository 経由でブランド名・イベント名を補完すること', () => {
    const { ApplicationRepository, applySheet } = loadRepositories(
      [
        MASTER_HEADER,
        ['EV-001', 'シャニ', '283 LIVE', '2027-03-01', '2027-03-02', 'Kアリーナ', '', '', '開催前', '']
      ],
      [APPLY_HEADER]
    );

    const appId = ApplicationRepository.insertApplication({
      eventId: 'EV-001',
      applyName: '先行抽選',
      startDatetime: '2027-01-01 12:00',
      endDatetime: '2027-01-10 23:59',
      method: 'https://example.com'
    });

    expect(appId).toBe('AP-001');
    expect(applySheet.rows[1][2]).toBe('シャニ');
    expect(applySheet.rows[1][3]).toBe('283 LIVE');

    ApplicationRepository.updateApplicationRow({
      id: 'AP-001',
      eventId: 'EV-001',
      applyName: '二次先行',
      startDatetime: '2027-01-11 12:00',
      endDatetime: '2027-01-20 23:59',
      method: 'https://example.com/2'
    });

    expect(applySheet.rows[1][2]).toBe('シャニ');
    expect(applySheet.rows[1][3]).toBe('283 LIVE');
    expect(applySheet.rows[1][4]).toBe('二次先行');
  });

  it('updateEventRow が ApplicationRepository.syncParentEventInfo を通じて子申込のブランド・イベント名を同期すること', () => {
    const { EventRepository, applySheet } = loadRepositories(
      [
        MASTER_HEADER,
        ['EV-001', '学マス', '旧イベント名', '2027-04-01', '2027-04-02', '武道館', '', '', '開催前', '']
      ],
      [
        APPLY_HEADER,
        ['AP-001', 'EV-001', '学マス', '旧イベント名', '先行', '', '', '', '', '', ''],
        ['AP-002', 'EV-002', '他', '別イベント', '先行', '', '', '', '', '', '']
      ]
    );

    EventRepository.updateEventRow({
      id: 'EV-001',
      brand: '学マス新',
      eventName: '新イベント名',
      startDate: '2027-04-01',
      endDate: '2027-04-02',
      location: '武道館',
      description: '更新済み'
    });

    expect(applySheet.rows[1][2]).toBe('学マス新');
    expect(applySheet.rows[1][3]).toBe('新イベント名');
    expect(applySheet.rows[2][2]).toBe('他');
    expect(applySheet.rows[2][3]).toBe('別イベント');
  });

  it('fetchDeadlineApplyItems / fetchFirstComeApplyItems / fetchResaleApplyItems / fetchPaymentApplyItems が正しく抽出すること', () => {
    const baseDate = new Date('2027-01-10T08:00:00+09:00');
    const { ApplicationRepository } = loadRepositories(
      [MASTER_HEADER],
      [
        APPLY_HEADER,
        ['AP-001', 'EV-001', '学マス', '公演A', '先行抽選', '2027-01-01T12:00:00+09:00', '2027-01-10T23:59:00+09:00', 'https://a.example', '', '', ''],
        ['AP-002', 'EV-001', '学マス', '公演A', '一般先着', '2027-01-11T10:00:00+09:00', '2027-01-20T23:59:00+09:00', 'https://b.example', '', '', ''],
        ['AP-003', 'EV-001', '学マス', '公演A', '公式リセール', '2027-01-05T12:00:00+09:00', '2027-01-12T23:59:00+09:00', 'https://c.example', '', '', ''],
        ['AP-004', 'EV-001', '学マス', '公演A', '当選分', '2027-01-01T12:00:00+09:00', '2027-01-05T23:59:00+09:00', 'https://d.example', '2027-01-08T15:00:00+09:00', '2027-01-10T21:00:00+09:00', '']
      ]
    );

    expect(ApplicationRepository.fetchDeadlineApplyItems(baseDate).map(i => i.id)).toEqual(['AP-001']);
    expect(ApplicationRepository.fetchFirstComeApplyItems(baseDate).map(i => i.id)).toEqual(['AP-002']);
    expect(ApplicationRepository.fetchResaleApplyItems(baseDate).map(i => i.id)).toEqual(['AP-003']);
    expect(ApplicationRepository.fetchPaymentApplyItems(baseDate).map(i => i.id)).toEqual(['AP-004']);
  });
});
