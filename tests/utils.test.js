import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'fs';
import path from 'path';
import vm from 'vm';

let formatDateJST;
let formatDateRange;
let formatBrandEventTitle;
let appendCalendarSystemSuffix;
let formatCalendarEventTitle;
let formatEventTimeRange;
let cleanDescriptionText;
let extractFirstUrl;
let extractOgpImageUrl;
let calculateEventStatus;
let calculateApplicationStatus;
let normalizeEventMatchText;
let isValidDateString;
let isValidDatetimeString;
let isValidHttpUrl;
let sanitizeSheetCellValue;
let normalizeUrlForMatch;
let extractNormalizedUrlSetKey;

beforeAll(() => {
  const context = {
    Logger: {
      log: () => {}
    },
    console: console,
    Date: Date,
    String: String,
    isNaN: isNaN,
    Utilities: {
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
        const days = ['日', '月', '火', '水', '木', '金', '土'];
        const dayOfWeek = days[jstDate.getDay()];

        return formatStr
          .replace(/yyyy/g, String(year))
          .replace(/MM/g, month)
          .replace(/dd/g, day)
          .replace(/HH/g, hours)
          .replace(/mm/g, minutes)
          .replace(/E/g, dayOfWeek);
      }
    }
  };

  const commonJsPath = path.resolve(__dirname, '../spreadsheet/共通関数.js');
  const commonJsContent = fs.readFileSync(commonJsPath, 'utf8');

  vm.createContext(context);
  vm.runInContext(commonJsContent, context);

  formatDateJST = context.formatDateJST;
  formatDateRange = context.formatDateRange;
  formatBrandEventTitle = context.formatBrandEventTitle;
  appendCalendarSystemSuffix = context.appendCalendarSystemSuffix;
  formatCalendarEventTitle = context.formatCalendarEventTitle;
  formatEventTimeRange = context.formatEventTimeRange;
  cleanDescriptionText = context.cleanDescriptionText;
  extractFirstUrl = context.extractFirstUrl;
  extractOgpImageUrl = context.extractOgpImageUrl;
  calculateEventStatus = context.calculateEventStatus;
  calculateApplicationStatus = context.calculateApplicationStatus;
  normalizeEventMatchText = context.normalizeEventMatchText;
  isValidDateString = context.isValidDateString;
  isValidDatetimeString = context.isValidDatetimeString;
  isValidHttpUrl = context.isValidHttpUrl;
  sanitizeSheetCellValue = context.sanitizeSheetCellValue;
  normalizeUrlForMatch = context.normalizeUrlForMatch;
  extractNormalizedUrlSetKey = context.extractNormalizedUrlSetKey;
});

describe('共通関数.js (ユーティリティ・フォーマッター) の単体テスト', () => {
  describe('formatDateJST', () => {
    it('有効な Date オブジェクトが yyyy-MM-dd 形式に変換されること', () => {
      const inputDate = new Date('2026-11-07T00:00:00Z');
      const result = formatDateJST(inputDate, 'yyyy-MM-dd');
      expect(result).toBe('2026-11-07');
    });

    it('日付文字列から HH:mm 形式に正しくフォーマットされること', () => {
      const inputDate = new Date('2026-11-07T12:30:00Z'); // 21:30 JST
      const result = formatDateJST(inputDate, 'HH:mm');
      expect(result).toBe('21:30');
    });

    it('null または不正な日付の場合は空文字が返ること', () => {
      expect(formatDateJST(null, 'yyyy-MM-dd')).toBe('');
      expect(formatDateJST('invalid-date', 'yyyy-MM-dd')).toBe('');
    });
  });

  describe('formatBrandEventTitle', () => {
    it('ブランド名とイベント名がある場合、プレフィックスが付与されること', () => {
      const result = formatBrandEventTitle('シャニ', 'LIVE TOUR');
      expect(result).toBe('【シャニ】LIVE TOUR');
    });

    it('ブランド名が空の場合はイベント名のみ返却すること', () => {
      const result = formatBrandEventTitle('', 'LIVE TOUR');
      expect(result).toBe('LIVE TOUR');
    });

    it('イベント名に既に【】が含まれる場合、二重付与しないこと', () => {
      const result = formatBrandEventTitle('シャニ', '【シャニ】LIVE TOUR');
      expect(result).toBe('【シャニ】LIVE TOUR');
    });

    it('イベント名が未指定でブランド名のみの場合、ブランド括弧を返すこと', () => {
      expect(formatBrandEventTitle('デレ', '')).toBe('【デレ】');
      expect(formatBrandEventTitle('デレ', null)).toBe('【デレ】');
    });

    it('両方空の場合は空文字を返すこと', () => {
      expect(formatBrandEventTitle('', '')).toBe('');
    });
  });

  describe('appendCalendarSystemSuffix', () => {
    it('タイトル末尾に「(システム登録)」が付与されること', () => {
      expect(appendCalendarSystemSuffix('【シャニ】LIVE TOUR')).toBe('【シャニ】LIVE TOUR(システム登録)');
    });

    it('既に末尾に「(システム登録)」がある場合は二重付与しないこと', () => {
      expect(appendCalendarSystemSuffix('【シャニ】LIVE TOUR(システム登録)')).toBe('【シャニ】LIVE TOUR(システム登録)');
    });

    it('前後の空白をトリミングした上で付与すること', () => {
      expect(appendCalendarSystemSuffix('  LIVE TOUR  ')).toBe('LIVE TOUR(システム登録)');
    });

    it('空文字・null・undefined の場合は空文字を返すこと', () => {
      expect(appendCalendarSystemSuffix('')).toBe('');
      expect(appendCalendarSystemSuffix(null)).toBe('');
      expect(appendCalendarSystemSuffix(undefined)).toBe('');
    });
  });

  describe('formatCalendarEventTitle', () => {
    it('ブランド名・イベント名からカレンダー登録用のタイトルが生成されること', () => {
      expect(formatCalendarEventTitle('シャニ', 'LIVE TOUR')).toBe('【シャニ】LIVE TOUR(システム登録)');
    });

    it('既にブランド括弧とサフィックスがある場合も二重付与しないこと', () => {
      expect(formatCalendarEventTitle('シャニ', '【シャニ】LIVE TOUR(システム登録)')).toBe('【シャニ】LIVE TOUR(システム登録)');
    });

    it('両方空の場合は空文字を返すこと', () => {
      expect(formatCalendarEventTitle('', '')).toBe('');
    });
  });

  describe('formatDateRange', () => {
    it('開始日と終了日が異なる場合、YYYY-MM-DD 〜 YYYY-MM-DD 形式で返却すること', () => {
      const result = formatDateRange('2026-11-07', '2026-11-08');
      expect(result).toBe('2026-11-07 〜 2026-11-08');
    });

    it('開始日と終了日が同日の場合、単一の日付を返却すること', () => {
      const result = formatDateRange('2026-11-07', '2026-11-07');
      expect(result).toBe('2026-11-07');
    });

    it('終了日が省略またはnullの場合、単一の開始日を返却すること', () => {
      expect(formatDateRange('2026-11-07', null)).toBe('2026-11-07');
      expect(formatDateRange('2026-11-07')).toBe('2026-11-07');
    });

    it('Date オブジェクトが渡された場合も正しくフォーマットされること', () => {
      const start = new Date('2026-11-07T00:00:00Z');
      const end = new Date('2026-11-08T00:00:00Z');
      expect(formatDateRange(start, end)).toBe('2026-11-07 〜 2026-11-08');
    });

    it('開始日が存在しないまたは不正な場合は空文字を返却すること', () => {
      expect(formatDateRange(null, '2026-11-08')).toBe('');
      expect(formatDateRange('', '')).toBe('');
      expect(formatDateRange('invalid-date', '2026-11-08')).toBe('');
    });
  });

  describe('formatEventTimeRange', () => {
    it('isAllDay が true で単日の場合、"[終日]" を返却すること', () => {
      const event = {
        isAllDay: true,
        startTime: new Date('2026-11-07T00:00:00+09:00'),
        endTime: new Date('2026-11-08T00:00:00+09:00')
      };
      expect(formatEventTimeRange(event)).toBe('[終日]');
    });

    it('isAllDay が true で連日の場合、"MM/dd 〜 MM/dd [連日終日]" を返却すること', () => {
      const event = {
        isAllDay: true,
        startTime: new Date('2026-11-07T00:00:00+09:00'),
        endTime: new Date('2026-11-09T00:00:00+09:00')
      };
      expect(formatEventTimeRange(event)).toBe('11/07 〜 11/08 [連日終日]');
    });

    it('時間指定イベントの場合、"HH:mm 〜 HH:mm" を返却すること', () => {
      const event = {
        isAllDay: false,
        startTime: new Date('2026-11-07T18:00:00+09:00'),
        endTime: new Date('2026-11-07T20:30:00+09:00')
      };
      expect(formatEventTimeRange(event)).toBe('18:00 〜 20:30');
    });

    it('event が未指定の場合は空文字を返却すること', () => {
      expect(formatEventTimeRange(null)).toBe('');
    });
  });

  describe('calculateEventStatus', () => {
    it('未来の日付の場合は「開催前」を返すこと', () => {
      const futureStart = new Date(Date.now() + 86400000 * 10);
      const futureEnd = new Date(Date.now() + 86400000 * 12);
      expect(calculateEventStatus(futureStart, futureEnd)).toBe('開催前');
    });

    it('過去の日付の場合は「開催終了」を返すこと', () => {
      const pastStart = new Date(Date.now() - 86400000 * 10);
      const pastEnd = new Date(Date.now() - 86400000 * 5);
      expect(calculateEventStatus(pastStart, pastEnd)).toBe('開催終了');
    });
  });

  describe('calculateApplicationStatus', () => {
    it('現在が申込開始前の場合は「開始前」を返すこと', () => {
      const futureStart = new Date(Date.now() + 86400000 * 2);
      const futureEnd = new Date(Date.now() + 86400000 * 5);
      expect(calculateApplicationStatus(futureStart, futureEnd)).toBe('開始前');
    });

    it('現在が受付期間中の場合は「受付期間」を返すこと', () => {
      const pastStart = new Date(Date.now() - 86400000 * 2);
      const futureEnd = new Date(Date.now() + 86400000 * 2);
      expect(calculateApplicationStatus(pastStart, futureEnd)).toBe('受付期間');
    });
  });

  describe('cleanDescriptionText', () => {
    it('GoogleカレンダーのHTMLタグ（<br>, <a>等）やエンティティを適切に除去・整形すること', () => {
      const html = '開場 16:00<br>開演 17:00<br><a href="https://idolmaster-official.jp/live">公式サイト</a>&amp;詳細';
      expect(cleanDescriptionText(html)).toBe('開場 16:00\n開演 17:00\n[公式サイト](https://idolmaster-official.jp/live)&詳細');
    });

    it('<a>タグのテキストとhrefが同一の場合はURL文字列のみに整形すること', () => {
      const html = '詳細: <a href="https://example.com/event">https://example.com/event</a>';
      expect(cleanDescriptionText(html)).toBe('詳細: https://example.com/event');
    });

    it('空または未指定の場合は空文字を返すこと', () => {
      expect(cleanDescriptionText('')).toBe('');
      expect(cleanDescriptionText(null)).toBe('');
    });
  });

  describe('extractFirstUrl', () => {
    it('テキスト内の最初のURLを抽出すること', () => {
      const text = '公式サイトはこちら https://example.com/live?id=123 ご確認ください';
      expect(extractFirstUrl(text)).toBe('https://example.com/live?id=123');
    });

    it('URLが含まれない場合は null を返すこと', () => {
      expect(extractFirstUrl('特記事項なし')).toBeNull();
      expect(extractFirstUrl('')).toBeNull();
    });
  });

  describe('extractOgpImageUrl', () => {
    it('og:image メタタグから画像URLを抽出すること', () => {
      const html = '<html><head><meta property="og:image" content="https://example.com/images/ogp.jpg"></head></html>';
      expect(extractOgpImageUrl(html)).toBe('https://example.com/images/ogp.jpg');
    });

    it('content属性が先にある og:image メタタグや相対パスも解決できること', () => {
      const html = '<meta content="/assets/banner.png" property="og:image">';
      expect(extractOgpImageUrl(html, 'https://example.com/events/1')).toBe('https://example.com/assets/banner.png');
    });

    it('OGP画像タグが存在しない場合は null を返すこと', () => {
      expect(extractOgpImageUrl('<html><head><title>Test</title></head></html>')).toBeNull();
      expect(extractOgpImageUrl(null)).toBeNull();
    });
  });

  describe('normalizeEventMatchText', () => {
    it('全角・半角、空白、記号の揺れを吸収しつつ大文字小文字を統一すること', () => {
      const a = 'ＴＨＥ　ＩＤＯＬＭ＠ＳＴＥＲ　ＳｉｄｅＭ ～AJewelholIc!!!～';
      const b = 'THE IDOLM@STER SideM 〜ajewelholic!〜';
      expect(normalizeEventMatchText(a)).toBe(normalizeEventMatchText(b));
    });

    it('Day1 と Day2 は区別されること', () => {
      expect(normalizeEventMatchText('ライブ公演 Day1')).not.toBe(
        normalizeEventMatchText('ライブ公演 Day2')
      );
    });
  });

  describe('isValidDateString / isValidDatetimeString / isValidHttpUrl', () => {
    it('yyyy-MM-dd の妥当性を正しく検証すること', () => {
      expect(isValidDateString('2027-03-13')).toBe(true);
      expect(isValidDateString('2027-02-29')).toBe(false);
      expect(isValidDateString('2027-02-30')).toBe(false);
      expect(isValidDateString('2027/03/13')).toBe(false);
      expect(isValidDateString('')).toBe(false);
    });

    it('yyyy-MM-dd HH:mm の妥当性を正しく検証すること', () => {
      expect(isValidDatetimeString('2026-12-17 12:00')).toBe(true);
      expect(isValidDatetimeString('2027-01-24 23:59')).toBe(true);
      expect(isValidDatetimeString('2027-01-24 24:00')).toBe(false);
      expect(isValidDatetimeString('2027-01-24')).toBe(false);
    });

    it('HTTP/HTTPS URL の妥当性を正しく検証すること', () => {
      expect(isValidHttpUrl('https://eplus.jp/sf/detail/12345')).toBe(true);
      expect(isValidHttpUrl('http://example.com')).toBe(true);
      expect(isValidHttpUrl('javascript:alert(1)')).toBe(false);
      expect(isValidHttpUrl('https://invalid url')).toBe(false);
    });

    it('sanitizeSheetCellValue が数式インジェクションの先頭文字をエスケープすること', () => {
      expect(sanitizeSheetCellValue('=HYPERLINK("http://evil")')).toBe('\'=HYPERLINK("http://evil")');
      expect(sanitizeSheetCellValue('+1+2')).toBe('\'+1+2');
      expect(sanitizeSheetCellValue(' -cmd')).toBe('\' -cmd');
      expect(sanitizeSheetCellValue('@SUM(A1)')).toBe('\'@SUM(A1)');
      expect(sanitizeSheetCellValue('通常のイベント名')).toBe('通常のイベント名');
    });
  });

  describe('normalizeUrlForMatch / extractNormalizedUrlSetKey', () => {
    it('スキーム・ホストの小文字化と末尾スラッシュ除去を行うこと', () => {
      expect(normalizeUrlForMatch('HTTPS://Example.COM/receptions/12345/')).toBe('https://example.com/receptions/12345');
      expect(normalizeUrlForMatch('https://example.com/receptions/12345')).toBe('https://example.com/receptions/12345');
      expect(normalizeUrlForMatch('https://example.com/')).toBe('https://example.com');
    });

    it('複数行・ラベル付き method から順序非依存・正規化済みのURL集合キーを生成すること', () => {
      const a = 'DAY1：https://asobiticket2.asobistore.jp/receptions/111\nDAY2：https://asobiticket2.asobistore.jp/receptions/222/';
      const b = 'DAY2：https://asobiticket2.asobistore.jp/receptions/222\r\nDAY1：https://asobiticket2.asobistore.jp/receptions/111/';
      expect(extractNormalizedUrlSetKey(a)).toBe(extractNormalizedUrlSetKey(b));
      expect(extractNormalizedUrlSetKey('DAY1：https://example.com/1\nDAY2：https://example.com/1')).toBe('https://example.com/1');
    });

    it('URLが含まれない場合は空文字を返すこと', () => {
      expect(extractNormalizedUrlSetKey('')).toBe('');
      expect(extractNormalizedUrlSetKey('ゲームのお知らせから')).toBe('');
      expect(extractNormalizedUrlSetKey(null)).toBe('');
    });
  });
});
