import { describe, it, expect, beforeAll, vi } from 'vitest';
import { loadGasScripts } from './helpers/gasLoader.js';

let DiscordService;
let DiscordFormatter;
let testContext;

beforeAll(() => {
  testContext = {
    WEBAPP_URL: 'https://ticket.example.com',
    WEBHOOK_APPLY: 'https://discord.com/api/webhooks/test-apply',
    WEBHOOK_PAYMENT: 'https://discord.com/api/webhooks/test-payment',
    WEBHOOK_CALENDAR: 'https://discord.com/api/webhooks/test-calendar',
    PROXY_BASE_URL: '',
    DISCORD_BOT_TOKEN: 'mock-bot-token',
    DISCORD_GUILD_ID: 'mock-guild-id',
    DISCORD_CATEGORY_ID: 'mock-category-id',
    UrlFetchApp: {
      fetch: () => {}
    },
    Logger: {
      log: () => {}
    },
    console: console,
    Date: Date,
    String: String,
    JSON: JSON,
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
      },
      sleep: () => {}
    }
  };

  [DiscordService, DiscordFormatter] = loadGasScripts(
    testContext,
    ['Discord通知整形.js', 'Discord操作.js'],
    '[DiscordService, DiscordFormatter]'
  );
});

describe('Discord操作.js (フォーマッター・メッセージ生成) の単体テスト', () => {
  describe('notifyNewCalendarEvent', () => {
    it('イベントDTO配列を受け取り、正しく Embed 形式でカレンダー通知を送信すること', () => {
      let sentWebhook = '';
      let sentPayload = null;
      DiscordService.sendNotification = (webhook, payload) => {
        sentWebhook = webhook;
        sentPayload = payload;
      };

      const events = [
        {
          brand: '学マス',
          eventName: '初星学園フェスティバル',
          startDate: '2026-12-01',
          endDate: '2026-12-02',
          location: '幕張メッセ',
          description: 'イベント概要1'
        },
        {
          brand: 'デレ',
          eventName: 'CINDERELLA GIRLS LIVE',
          startDate: '2026-12-10',
          endDate: '2026-12-10',
          location: 'Kアリーナ横浜',
          description: 'イベント概要2'
        }
      ];

      DiscordService.notifyNewCalendarEvent(events);

      expect(sentWebhook).toBe('https://discord.com/api/webhooks/test-calendar');
      expect(sentPayload.content).toBe('## 🆕 Googleカレンダーに新しいイベントを登録したよ！');
      expect(sentPayload.embeds).toHaveLength(2);
      expect(sentPayload.embeds[0]).toEqual(expect.objectContaining({
        title: '📅 【学マス】初星学園フェスティバル',
        fields: expect.arrayContaining([
          { name: '期間', value: '2026-12-01 〜 2026-12-02 [終日]', inline: true },
          { name: '会場', value: '幕張メッセ', inline: true },
          { name: '概要', value: 'イベント概要1', inline: false }
        ])
      }));
      expect(sentPayload.embeds[1]).toEqual(expect.objectContaining({
        title: '📅 【デレ】CINDERELLA GIRLS LIVE',
        fields: expect.arrayContaining([
          { name: '期間', value: '2026-12-10 [終日]', inline: true },
          { name: '会場', value: 'Kアリーナ横浜', inline: true }
        ])
      }));
    });

    it('10件を超えるイベントがある場合、10件ごとにチャンク分割され2回目以降のcontentに「(続き)」が付くこと', () => {
      const spySend = vi.spyOn(DiscordService, 'sendNotification').mockImplementation(() => {});

      const events = Array.from({ length: 15 }, (_, i) => ({
        brand: '学マス',
        eventName: `イベント ${i + 1}`,
        startDate: '2026-12-01',
        endDate: '2026-12-01'
      }));

      DiscordService.notifyNewCalendarEvent(events);

      expect(spySend).toHaveBeenCalledTimes(2);

      const firstCall = spySend.mock.calls[0][1];
      expect(firstCall.content).toBe('## 🆕 Googleカレンダーに新しいイベントを登録したよ！');
      expect(firstCall.embeds).toHaveLength(10);

      const secondCall = spySend.mock.calls[1][1];
      expect(secondCall.content).toBe('## 🆕 Googleカレンダーに新しいイベントを登録したよ！ (続き)');
      expect(secondCall.embeds).toHaveLength(5);

      spySend.mockRestore();
    });

    it('説明欄にURLが含まれる場合、notifyNewCalendarEvent が OGP画像を取得して embed.image に展開すること', () => {
      let sentPayload = null;
      DiscordService.sendNotification = (webhook, payload) => {
        sentPayload = payload;
      };
      testContext.UrlFetchApp.fetch = () => ({
        getResponseCode: () => 200,
        getContentText: () => '<html><head><meta property="og:image" content="https://example.com/ogp-banner.jpg"></head></html>'
      });

      DiscordService.notifyNewCalendarEvent([
        {
          brand: '学マス',
          eventName: '初星フェス',
          startDate: '2026-11-01',
          description: '詳細はこちら<br><a href="https://example.com/live">https://example.com/live</a>'
        }
      ]);

      expect(sentPayload.embeds[0].url).toBe('https://example.com/live');
      expect(sentPayload.embeds[0].image).toEqual({ url: 'https://example.com/ogp-banner.jpg' });

      testContext.UrlFetchApp.fetch = () => {};
    });

    it('event が null または空配列の場合は送信をスキップすること', () => {
      let called = false;
      DiscordService.sendNotification = () => {
        called = true;
      };

      DiscordService.notifyNewCalendarEvent(null);
      expect(called).toBe(false);

      DiscordService.notifyNewCalendarEvent([]);
      expect(called).toBe(false);
    });
  });

  describe('notifyNewApplication', () => {
    it('申込DTOを受け取り、正しくEmbed形式でDiscordへ通知すること', () => {
      let sentWebhook = '';
      let sentPayload = null;
      DiscordService.sendNotification = (webhook, payload) => {
        sentWebhook = webhook;
        sentPayload = payload;
      };

      const appData = {
        brand: 'シャニ',
        eventName: 'LIVE TOUR 2026',
        applyName: 'CD先行抽選',
        endDatetime: '2026-11-20 23:59',
        payEndDatetime: '2026-11-25 21:00',
        method: 'https://example.com/apply'
      };

      DiscordService.notifyNewApplication(appData);

      expect(sentWebhook).toBe('https://discord.com/api/webhooks/test-apply');
      expect(sentPayload.content).toBe('## 🆕 新しいチケット申込が登録されたよ！');
      expect(sentPayload.embeds).toHaveLength(1);
      expect(sentPayload.embeds[0]).toEqual({
        title: '📅 【シャニ】LIVE TOUR 2026',
        color: expect.any(Number),
        url: 'https://example.com/apply',
        fields: [
          { name: '受付区分', value: 'CD先行抽選', inline: true },
          { name: '申込締切', value: '**2026-11-20 23:59まで**', inline: true },
          { name: '入金締切', value: '**2026-11-25 21:00まで**', inline: true },
          { name: '申込方法', value: '[チケットページを開く](<https://example.com/apply>)', inline: false }
        ]
      });
    });

    it('application が null または未指定の場合は送信をスキップすること', () => {
      let called = false;
      DiscordService.sendNotification = () => {
        called = true;
      };

      DiscordService.notifyNewApplication(null);
      expect(called).toBe(false);
    });
  });

  describe('formatCalendarEventEmbed', () => {
    it('イベントDTOを受け取り、Embedオブジェクトを正しく生成すること', () => {
      const event = {
        brand: '学マス',
        eventName: '初星フェス',
        startDate: '2026-11-01',
        endDate: '2026-11-02',
        location: '武道館',
        description: '特記事項メモ'
      };

      const embed = DiscordFormatter.formatCalendarEventEmbed(event);
      expect(embed).toEqual({
        title: '📅 【学マス】初星フェス',
        color: expect.any(Number),
        fields: [
          { name: '期間', value: '2026-11-01 〜 2026-11-02 [終日]', inline: true },
          { name: '会場', value: '武道館', inline: true },
          { name: '概要', value: '特記事項メモ', inline: false }
        ]
      });
    });

    it('説明欄にURLが含まれる場合、embed.url に設定され、ogpImageUrl 指定時は embed.image に展開されること', () => {
      const event = {
        brand: '学マス',
        eventName: '初星フェス',
        startDate: '2026-11-01',
        description: '詳細はこちら<br><a href="https://example.com/live">https://example.com/live</a>'
      };

      const embed = DiscordFormatter.formatCalendarEventEmbed(event, {
        ogpImageUrl: 'https://example.com/ogp-banner.jpg'
      });
      expect(embed.url).toBe('https://example.com/live');
      expect(embed.image).toEqual({ url: 'https://example.com/ogp-banner.jpg' });
      expect(embed.fields).toContainEqual({
        name: '概要',
        value: '詳細はこちら\nhttps://example.com/live',
        inline: false
      });
    });

    it('会場や説明がない場合でも正しくEmbedを生成すること', () => {
      const event = {
        brand: 'シャニ',
        eventName: 'LIVE',
        startDate: '2026-11-01'
      };

      const embed = DiscordFormatter.formatCalendarEventEmbed(event);
      expect(embed).toEqual({
        title: '📅 【シャニ】LIVE',
        color: expect.any(Number),
        fields: [
          { name: '期間', value: '2026-11-01 [終日]', inline: true }
        ]
      });
    });

    it('event が null または未指定の場合は null を返すこと', () => {
      expect(DiscordFormatter.formatCalendarEventEmbed(null)).toBeNull();
      expect(DiscordFormatter.formatCalendarEventEmbed(undefined)).toBeNull();
    });
  });

  describe('REMIND_CONFIGS', () => {
    it('全リマインド種別の設定が正しく定義されていること', () => {
      const configs = DiscordFormatter.REMIND_CONFIGS;
      expect(configs.APPLY).toBeDefined();
      expect(configs.FIRST_COME).toBeDefined();
      expect(configs.RESALE).toBeDefined();
      expect(configs.PAYMENT).toBeDefined();

      expect(configs.APPLY.timeLabel).toBe('締切時刻');
      expect(configs.FIRST_COME.timeLabel).toBe('開始日時');
      expect(configs.RESALE.timeLabel).toBe('締切日時');
      expect(configs.PAYMENT.timeLabel).toBe('入金締切');
    });

    it('FIRST_COME の getTimeStr で「から」が適切に補完されること', () => {
      const getTimeStr = DiscordFormatter.REMIND_CONFIGS.FIRST_COME.getTimeStr;
      expect(getTimeStr({ startDatetime: '12:00' })).toBe('12:00から');
      expect(getTimeStr({ timeStr: '12:00から' })).toBe('12:00から');
    });

    it('RESALE の getTimeStr で「まで」が適切に補完されること', () => {
      const getTimeStr = DiscordFormatter.REMIND_CONFIGS.RESALE.getTimeStr;
      expect(getTimeStr({ endDatetime: '23:59' })).toBe('23:59まで');
      expect(getTimeStr({ deadlineStr: '23:59まで' })).toBe('23:59まで');
    });

    it('各リマインド種別に適切なカラーコードが設定されていること', () => {
      const configs = DiscordFormatter.REMIND_CONFIGS;
      expect(configs.APPLY.color).toBe(0xe67e22);
      expect(configs.FIRST_COME.color).toBe(0x3498db);
      expect(configs.RESALE.color).toBe(0x2ecc71);
      expect(configs.PAYMENT.color).toBe(0xf1c40f);
    });
  });

  describe('formatRemindEmbed', () => {
    it('申込アイテムDTOから正しく独立したEmbedカードオブジェクトを生成すること', () => {
      const item = {
        brand: '学マス',
        eventName: '初星公演',
        applyName: '先行抽選',
        method: 'https://asobistore.jp/ticket'
      };

      const embed = DiscordFormatter.formatRemindEmbed(item, {
        timeLabel: '締切時刻',
        timeStr: '23:59まで',
        color: 0xe67e22
      });

      expect(embed).toEqual({
        title: '📅 【学マス】初星公演',
        color: 0xe67e22, // options.color
        url: 'https://asobistore.jp/ticket',
        fields: [
          { name: '受付区分', value: '先行抽選', inline: true },
          { name: '締切時刻', value: '**23:59まで**', inline: true },
          { name: '申込方法', value: '[チケットページを開く](<https://asobistore.jp/ticket>)', inline: false }
        ]
      });
    });

    it('getBrandColor が定義されている場合はブランドカラーを優先すること', () => {
      testContext.getBrandColor = (brand) => (brand === '学マス' ? 0xffd700 : null);

      const item = {
        brand: '学マス',
        eventName: '初星公演',
        applyName: '先行'
      };

      const embed = DiscordFormatter.formatRemindEmbed(item, {
        timeLabel: '締切時刻',
        timeStr: '23:59まで',
        color: 0xe67e22
      });

      expect(embed.color).toBe(0xffd700);

      delete testContext.getBrandColor;
    });

    it('申込方法がURL以外（テキスト）の場合はそのままフィールドに表示され、embed.url は設定されないこと', () => {
      const item = {
        brand: 'シャニ',
        eventName: 'LIVE TOUR',
        applyName: '一般販売',
        method: '店頭端末にて購入'
      };

      const embed = DiscordFormatter.formatRemindEmbed(item, {
        timeLabel: '開始日時',
        timeStr: '10:00から',
        color: 0x3498db
      });

      expect(embed.url).toBeUndefined();
      expect(embed.fields).toContainEqual({
        name: '申込方法',
        value: '店頭端末にて購入',
        inline: false
      });
    });

    it('申込方法がない場合は申込方法フィールドが含まれないこと', () => {
      const item = {
        brand: 'デレ',
        eventName: '7th LIVE',
        applyName: '一般'
      };

      const embed = DiscordFormatter.formatRemindEmbed(item, {
        timeLabel: '入金締切',
        timeStr: '21:00まで',
        color: 0xf1c40f
      });

      expect(embed.url).toBeUndefined();
      expect(embed.fields.some(f => f.name === '申込方法')).toBe(false);
    });

    it('item が null または未指定の場合は null を返すこと', () => {
      expect(DiscordFormatter.formatRemindEmbed(null, {})).toBeNull();
    });

    it('複数行の申込方法（URLで始まる場合を含む）が単一URLリンクとして崩れず改行を保持すること', () => {
      const multilineLabelMethod = 'DAY1：https://asobiticket2.asobistore.jp/receptions/111\nDAY2：https://asobiticket2.asobistore.jp/receptions/222';
      const embed1 = DiscordFormatter.formatRemindEmbed({
        brand: 'SideM',
        eventName: 'LIVE',
        applyName: '公式リセール',
        method: multilineLabelMethod
      });
      expect(embed1.url).toBeUndefined();
      expect(embed1.fields.find(f => f.name === '申込方法').value).toBe(multilineLabelMethod);

      const multilineUrls = 'https://example.com/day1\nhttps://example.com/day2';
      const embed2 = DiscordFormatter.formatRemindEmbed({
        brand: 'SideM',
        eventName: 'LIVE',
        applyName: '公式リセール',
        method: multilineUrls
      });
      expect(embed2.url).toBeUndefined();
      expect(embed2.fields.find(f => f.name === '申込方法').value).toBe(multilineUrls);
    });

    it('単一行でもURL＋後続テキストや > を含むURLはMarkdownリンク化せずそのまま表示すること', () => {
      const urlWithText = 'https://example.com 詳細はこちら';
      const embed1 = DiscordFormatter.formatRemindEmbed({
        brand: 'SideM',
        eventName: 'LIVE',
        applyName: '一般',
        method: urlWithText
      });
      expect(embed1.url).toBeUndefined();
      expect(embed1.fields.find(f => f.name === '申込方法').value).toBe(urlWithText);

      const urlWithAngleBracket = 'https://example.com/a>b';
      const embed2 = DiscordFormatter.formatRemindEmbed({
        brand: 'SideM',
        eventName: 'LIVE',
        applyName: '一般',
        method: urlWithAngleBracket
      });
      expect(embed2.url).toBeUndefined();
      expect(embed2.fields.find(f => f.name === '申込方法').value).toBe(urlWithAngleBracket);
    });
  });

  describe('sendRemindNotification', () => {
    it('未定義の種別が渡された場合に例外を投げること', () => {
      expect(() => {
        DiscordService.sendRemindNotification('UNKNOWN_TYPE', []);
      }).toThrow('未定義のリマインド種別です');
    });

    it('0件の場合に空メッセージ通知またはログ出力が正しく実行されること', () => {
      const spySend = vi.spyOn(DiscordService, 'sendNotification').mockImplementation(() => {});
      const spyLog = vi.spyOn(testContext.Logger, 'log').mockImplementation(() => {});

      // APPLY: emptyMessage あり
      DiscordService.sendRemindNotification('APPLY', []);
      expect(spySend).toHaveBeenCalledWith(expect.any(String), expect.stringContaining('本日締切のチケット申込はありません！'));

      // PAYMENT: emptyLog あり
      DiscordService.sendRemindNotification('PAYMENT', []);
      expect(spyLog).toHaveBeenCalledWith('本日入金締切のチケットはありませんでした。');

      // FIRST_COME: 0件時は何もしない
      spySend.mockClear();
      spyLog.mockClear();
      DiscordService.sendRemindNotification('FIRST_COME', []);
      expect(spySend).not.toHaveBeenCalled();
      expect(spyLog).not.toHaveBeenCalled();

      spySend.mockRestore();
      spyLog.mockRestore();
    });

    it('アイテムが存在する場合に各アイテムが独立したEmbedカードになり、contentにタイトルとWebアプリリンクが配置されること', () => {
      const spySend = vi.spyOn(DiscordService, 'sendNotification').mockImplementation(() => {});

      const items = [
        {
          brand: '学マス',
          eventName: '初星公演',
          applyName: '先行',
          endDatetime: '2026-11-20 23:59'
        },
        {
          brand: 'シャニ',
          eventName: 'LIVE TOUR',
          applyName: 'CD先行',
          endDatetime: '2026-11-20 23:59'
        }
      ];

      DiscordService.sendRemindNotification('APPLY', items);

      expect(spySend).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          content: expect.stringContaining('本日締切のチケット申込があります！'),
          embeds: [
            expect.objectContaining({ title: expect.stringContaining('初星公演') }),
            expect.objectContaining({ title: expect.stringContaining('LIVE TOUR') })
          ]
        })
      );
      expect(spySend.mock.calls[0][1].content).toContain('Webアプリ');

      spySend.mockRestore();
    });

    it('10件を超える場合、10件ごとにチャンク分割され2回目以降のcontentに「(続き)」が付くこと', () => {
      const spySend = vi.spyOn(DiscordService, 'sendNotification').mockImplementation(() => {});

      const items = Array.from({ length: 15 }, (_, i) => ({
        brand: '学マス',
        eventName: `公演 ${i + 1}`,
        applyName: '先行',
        endDatetime: '2026-11-20 23:59'
      }));

      DiscordService.sendRemindNotification('APPLY', items);

      expect(spySend).toHaveBeenCalledTimes(2);

      const firstCall = spySend.mock.calls[0][1];
      expect(firstCall.content).toContain('本日締切のチケット申込があります！');
      expect(firstCall.content).not.toContain('(続き)');
      expect(firstCall.embeds.length).toBe(10);

      const secondCall = spySend.mock.calls[1][1];
      expect(secondCall.content).toBe('## 🔔 本日締切のチケット申込があります！ (続き)');
      expect(secondCall.embeds.length).toBe(5);

      spySend.mockRestore();
    });
  });

  describe('notifyTomorrowEvents', () => {
    it('EventDto[] 配列を受け取り、正しくEmbed形式でメッセージ送信を呼び出すこと', () => {
      let sentWebhook = '';
      let sentPayload = null;
      DiscordService.sendNotification = (webhook, payload) => {
        sentWebhook = webhook;
        sentPayload = payload;
      };

      const events = [
        {
          title: '【学マス】初星学園フェスティバル',
          isAllDay: true,
          startTime: new Date('2026-10-18T00:00:00+09:00'),
          endTime: new Date('2026-10-19T00:00:00+09:00'),
          location: '幕張メッセ',
          description: '開場 10:00'
        }
      ];

      DiscordService.notifyTomorrowEvents(events);

      const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
      const expectedTitle = `## 📅 明日 ${testContext.formatDateJST(tomorrow, 'MM/dd(E)')} の予定リスト`;

      expect(sentWebhook).toBe('https://discord.com/api/webhooks/test-calendar');
      expect(sentPayload.content).toBe(expectedTitle);
      expect(sentPayload.embeds).toHaveLength(1);
      expect(sentPayload.embeds[0]).toEqual({
        title: '📅 【学マス】初星学園フェスティバル',
        color: expect.any(Number),
        fields: [
          { name: '期間', value: '[終日]', inline: true },
          { name: '会場', value: '幕張メッセ', inline: true },
          { name: '概要', value: '開場 10:00', inline: false }
        ]
      });
    });

    it('イベント配列が空の場合は「明日の予定はありません。」とテキスト送信すること', () => {
      let sentMessage = '';
      DiscordService.sendNotification = (webhook, message) => {
        sentMessage = message;
      };

      DiscordService.notifyTomorrowEvents([]);
      expect(sentMessage).toContain('## 📅 明日');
      expect(sentMessage).toContain('明日の予定はありません。');
    });

    it('events が null または未指定の場合は送信をスキップすること', () => {
      let called = false;
      DiscordService.sendNotification = () => {
        called = true;
      };

      DiscordService.notifyTomorrowEvents(null);
      expect(called).toBe(false);

      DiscordService.notifyTomorrowEvents();
      expect(called).toBe(false);
    });
  });

  describe('sanitizeChannelName', () => {
    it('ブランド名とイベント名から安全な小文字ハイフン区切りのチャンネル名を生成すること', () => {
      const raw = '【学マス】LIVE TOUR -標-';
      const result = DiscordService.sanitizeChannelName(raw);
      expect(result).toBe('学マス-live-tour-標');
    });

    it('スペース、スラッシュ、アンダースコアがハイフンに置換されること', () => {
      const raw = 'ミリオン 10th / Act_4';
      const result = DiscordService.sanitizeChannelName(raw);
      expect(result).toBe('ミリオン-10th-act-4');
    });

    it('記号（! ? 「」『』等）が除去・ハイフン区切りされること', () => {
      const raw = '【シャニ】春爛漫!?「夢見草」ツアー!!';
      const result = DiscordService.sanitizeChannelName(raw);
      expect(result).toBe('シャニ-春爛漫-夢見草-ツアー');
    });

    it('先頭・末尾のハイフンおよび連続ハイフンが集約・除去されること', () => {
      const raw = '---【SideM】--3rd--LIVE---';
      const result = DiscordService.sanitizeChannelName(raw);
      expect(result).toBe('sidem-3rd-live');
    });

    it('100文字を超える場合は99文字以内にトリミングされること', () => {
      const longName = 'a'.repeat(120);
      const result = DiscordService.sanitizeChannelName(longName);
      expect(result.length).toBeLessThanOrEqual(99);
    });

    it('空文字列やnullが渡された場合はデフォルトチャンネル名を返すこと', () => {
      expect(DiscordService.sanitizeChannelName('')).toBe('event-channel');
      expect(DiscordService.sanitizeChannelName(null)).toBe('event-channel');
    });
  });

  describe('fetchDiscordApi (Discord Bot API 共通クライアント)', () => {
    it('相対パスのエンドポイントにベースURLを付与し、Botトークン認証ヘッダー付きでリクエストすること', () => {
      let requestedUrl = '';
      let requestedOptions = null;

      testContext.UrlFetchApp.fetch = (url, options) => {
        requestedUrl = url;
        requestedOptions = options;
        return {
          getResponseCode: () => 200,
          getContentText: () => JSON.stringify({ ok: true })
        };
      };

      const result = DiscordService.fetchDiscordApi('/users/@me', { method: 'get' });

      expect(requestedUrl).toBe('https://discord.com/api/v10/users/@me');
      expect(requestedOptions.method).toBe('get');
      expect(requestedOptions.headers.Authorization).toBe('Bot mock-bot-token');
      expect(requestedOptions.headers['User-Agent']).toBe('DiscordBot (https://github.com/miyagey/discord-notifier, 1.0.0)');
      expect(requestedOptions.contentType).toBe('application/json');
      expect(result).toEqual({ success: true, status: 200, data: { ok: true } });
    });

    it('PROXY_BASE_URL が設定されている場合、URLをプロキシベースURLに置換すること', () => {
      let requestedUrl = '';
      const originalProxy = testContext.PROXY_BASE_URL;
      testContext.PROXY_BASE_URL = 'https://my-proxy.example.com';

      testContext.UrlFetchApp.fetch = (url) => {
        requestedUrl = url;
        return {
          getResponseCode: () => 200,
          getContentText: () => '{}'
        };
      };

      DiscordService.fetchDiscordApi('/guilds/123');
      expect(requestedUrl).toBe('https://my-proxy.example.com/api/v10/guilds/123');

      testContext.PROXY_BASE_URL = originalProxy;
    });

    it('payload が渡された場合、JSON文字列化されて送信されること', () => {
      let requestedOptions = null;

      testContext.UrlFetchApp.fetch = (url, options) => {
        requestedOptions = options;
        return {
          getResponseCode: () => 200,
          getContentText: () => '{"created":true}'
        };
      };

      const res = DiscordService.fetchDiscordApi('/channels', {
        method: 'post',
        payload: { name: 'test-channel' }
      });

      expect(requestedOptions.method).toBe('post');
      expect(JSON.parse(requestedOptions.payload)).toEqual({ name: 'test-channel' });
      expect(res.success).toBe(true);
      expect(res.data).toEqual({ created: true });
    });

    it('HTTPエラーステータス（例: 400）の場合、success: false を返すこと', () => {
      testContext.UrlFetchApp.fetch = () => ({
        getResponseCode: () => 400,
        getContentText: () => JSON.stringify({ message: 'Invalid Form Body', code: 50035 })
      });

      const res = DiscordService.fetchDiscordApi('/guilds/123/channels', { method: 'post' });

      expect(res.success).toBe(false);
      expect(res.status).toBe(400);
      expect(res.data.code).toBe(50035);
    });

    it('DISCORD_BOT_TOKEN が未設定の場合はリクエストを行わず null を返すこと', () => {
      const originalToken = testContext.DISCORD_BOT_TOKEN;
      testContext.DISCORD_BOT_TOKEN = '';

      let called = false;
      testContext.UrlFetchApp.fetch = () => {
        called = true;
      };

      const res = DiscordService.fetchDiscordApi('/users/@me');
      expect(res).toBeNull();
      expect(called).toBe(false);

      testContext.DISCORD_BOT_TOKEN = originalToken;
    });
  });

  describe('createEventChannel (トピック設定 & チャンネル作成)', () => {
    it('正しいペイロード（サニタイズされたname, topic）でDiscord APIを呼び出し、チャンネルIDを返すこと', () => {
      let requestedUrl = '';
      let requestedOptions = null;
      let firstMessagePayload = null;

      testContext.UrlFetchApp.fetch = (url, options) => {
        if (url.includes('/channels') && !url.includes('/messages')) {
          requestedUrl = url;
          requestedOptions = options;
          return {
            getResponseCode: () => 201,
            getContentText: () => JSON.stringify({ id: '987654321012345678', name: '学マス-初星公演' })
          };
        } else if (url.includes('/messages')) {
          firstMessagePayload = JSON.parse(options.payload);
          return {
            getResponseCode: () => 200,
            getContentText: () => '{}'
          };
        }
        return { getResponseCode: () => 200, getContentText: () => '{}' };
      };

      const eventObj = {
        id: 'EV-001',
        brand: '学マス',
        eventName: '初星公演',
        startDate: '2027-03-27',
        endDate: '2027-03-28',
        location: 'ゼビオアリーナ仙台',
        description: '出演：浅倉 透/樋口円香/福丸 小糸/市川 雛菜'
      };

      const channelId = DiscordService.createEventChannel(eventObj);

      expect(channelId).toBe('987654321012345678');
      expect(requestedUrl).toContain('/guilds/mock-guild-id/channels');

      const payload = JSON.parse(requestedOptions.payload);
      expect(payload.name).toBe('学マス-初星公演');
      expect(payload.type).toBe(0);
      expect(payload.parent_id).toBe('mock-category-id');
      expect(payload.topic).toContain('公演名: 初星公演');
      expect(payload.topic).toContain('開催日時: 2027-03-27 〜 2027-03-28');
      expect(payload.topic).toContain('会場: ゼビオアリーナ仙台');
      expect(payload.topic).toContain('概要: 出演：浅倉 透/樋口円香/福丸 小糸/市川 雛菜');

      // 初回メッセージも送信されたこと
      expect(firstMessagePayload).not.toBeNull();
      expect(firstMessagePayload.embeds[0].title).toBe('🎉 初星公演');
    });

    it('Bot Token または Guild ID が未設定の場合はチャンネル作成をスキップして null を返すこと', () => {
      const originalToken = testContext.DISCORD_BOT_TOKEN;
      testContext.DISCORD_BOT_TOKEN = '';

      const result = DiscordService.createEventChannel({ brand: '学マス', eventName: '初星公演' });
      expect(result).toBeNull();

      testContext.DISCORD_BOT_TOKEN = originalToken;
    });
  });

  describe('sendFirstMessageToChannel (初回Embed投稿)', () => {
    it('正しいEmbedフォーマットで初回メッセージを投稿すること', () => {
      let sentUrl = '';
      let sentPayload = null;

      testContext.UrlFetchApp.fetch = (url, options) => {
        sentUrl = url;
        sentPayload = JSON.parse(options.payload);
        return { getResponseCode: () => 200, getContentText: () => '{}' };
      };

      const eventData = {
        id: 'EV-002',
        brand: 'シャニ',
        displayName: '283 Production LIVE',
        dateStr: '2027-04-01 〜 2027-04-02',
        location: '幕張メッセ',
        description: '特記事項メモ'
      };

      DiscordService.sendFirstMessageToChannel('112233445566778899', eventData);

      expect(sentUrl).toContain('/channels/112233445566778899/messages');
      expect(sentPayload).not.toBeNull();
      const embed = sentPayload.embeds[0];
      expect(embed.title).toBe('🎉 283 Production LIVE');
      expect(embed.footer.text).toBe('Event ID: EV-002');

      const fieldMap = {};
      embed.fields.forEach(f => { fieldMap[f.name] = f.value; });
      expect(fieldMap['公演名']).toBe('283 Production LIVE');
      expect(fieldMap['開催日時']).toBe('2027-04-01 〜 2027-04-02');
      expect(fieldMap['会場']).toBe('幕張メッセ');
      expect(fieldMap['概要']).toBe('特記事項メモ');
    });
  });

  describe('sendEmbedsNotification', () => {
    it('10件以下のEmbedを一度で送信し、タイトルとサブタイトルをcontentに設定すること', () => {
      const spySend = vi.spyOn(DiscordService, 'sendNotification').mockImplementation(() => {});

      const embeds = [{ title: 'Embed 1' }, { title: 'Embed 2' }];
      DiscordService.sendEmbedsNotification('https://example.com/webhook', {
        headerTitle: '## タイトル',
        subTitle: '補足テキスト',
        embeds
      });

      expect(spySend).toHaveBeenCalledTimes(1);
      expect(spySend).toHaveBeenCalledWith('https://example.com/webhook', {
        content: '## タイトル\n補足テキスト',
        embeds
      });

      spySend.mockRestore();
    });

    it('10件を超える場合に10件ずつ分割送信し、2回目以降に (続き) が付くこと', () => {
      const spySend = vi.spyOn(DiscordService, 'sendNotification').mockImplementation(() => {});

      const embeds = Array.from({ length: 12 }, (_, i) => ({ title: `Embed ${i + 1}` }));
      DiscordService.sendEmbedsNotification('https://example.com/webhook', {
        headerTitle: '## タイトル',
        embeds
      });

      expect(spySend).toHaveBeenCalledTimes(2);
      expect(spySend.mock.calls[0][1]).toEqual({
        content: '## タイトル',
        embeds: embeds.slice(0, 10)
      });
      expect(spySend.mock.calls[1][1]).toEqual({
        content: '## タイトル (続き)',
        embeds: embeds.slice(10, 12)
      });

      spySend.mockRestore();
    });

    it('embeds が空または null の場合は何もしないこと', () => {
      const spySend = vi.spyOn(DiscordService, 'sendNotification').mockImplementation(() => {});

      DiscordService.sendEmbedsNotification('https://example.com/webhook', {
        headerTitle: '## タイトル',
        embeds: []
      });
      DiscordService.sendEmbedsNotification('https://example.com/webhook', {
        headerTitle: '## タイトル',
        embeds: null
      });

      expect(spySend).not.toHaveBeenCalled();
      spySend.mockRestore();
    });
  });

  describe('resolveProxyUrl', () => {
    it('PROXY_BASE_URL がある場合に discord.com をプロキシURLに置換すること', () => {
      const originalProxy = testContext.PROXY_BASE_URL;
      testContext.PROXY_BASE_URL = 'https://proxy.example.workers.dev';

      const result = DiscordService.resolveProxyUrl('https://discord.com/api/webhooks/123/xyz');
      expect(result).toBe('https://proxy.example.workers.dev/api/webhooks/123/xyz');

      testContext.PROXY_BASE_URL = originalProxy;
    });

    it('PROXY_BASE_URL が空の場合はそのままのURLを返すこと', () => {
      const originalProxy = testContext.PROXY_BASE_URL;
      testContext.PROXY_BASE_URL = '';

      const result = DiscordService.resolveProxyUrl('https://discord.com/api/webhooks/123/xyz');
      expect(result).toBe('https://discord.com/api/webhooks/123/xyz');

      testContext.PROXY_BASE_URL = originalProxy;
    });
  });
});
