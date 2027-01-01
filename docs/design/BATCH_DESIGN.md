# 定期通知バッチ・メンテナンス詳細設計書 (`docs/design/BATCH_DESIGN.md`)

本ドキュメントは、GAS の時間主導型トリガーで定期実行されるバッチ処理（`src/interface/NotificationBatch.js`）、抽出判定ロジック（`src/domain/DomainRules.js`）、リマインド設定（`src/infrastructure/DiscordFormatter.js`）、および手動メンテナンススクリプト（`src/shared/Maintenance.js`）の詳細設計を管理します。

> 📊 **Discord 通知全体仕様・Embed 構造**: [docs/SYSTEM_SPEC.md](../SYSTEM_SPEC.md#5-discord-通知仕様)  
> 🏗️ **一本道フロー規約・モジュール依存関係**: [docs/ARCHITECTURE.md](../ARCHITECTURE.md)  
> 🔄 **カレンダー未登録イベント同期の登録本体**: [docs/design/API_DESIGN.md](API_DESIGN.md#24-syncunregisteredcalendareventsunregisteredevents)

---

## 1. バッチジョブ / トリガー一覧

GAS エディタの「トリガー」（時間主導型）から定期実行されるメイン関数群です。`NotificationBatch.js` はデータ取得・サービス呼出・ログ出力のみの一本道フロー（ガード節なし）で構成され、0 件時判定や基準日生成は呼び出し先層へ委譲します。

| 関数名 | 実行頻度 / 推奨タイミング | 抽出条件 | 通知先 Webhook | 対象なし時の挙動（サービス層内部判定） |
| :--- | :--- | :--- | :--- | :--- |
| `remindEndDate` | 毎日 午前 (08:00〜09:00) | ① 本日締切の通常申込（先着・リセール除く、締切時刻考慮）<br>② 翌日開始の先着受付<br>③ 現在受付期間中のリセール | `WEBHOOK_APPLY` | 通常申込なし時は「本日締切のチケット申込はありません」と案内通知。<br>先着・リセールは対象なし時は通知をスキップ |
| `remindPaymentEndDate` | 毎日 午前 (08:00〜09:00) | 本日入金締切のチケット（締切時刻考慮） | `WEBHOOK_PAYMENT` | **対象なし時は通知を送信せず、ログ出力のみで終了** |
| `registerEventsToCalendar` | 1時間おき推奨 | カレンダー未登録（`calendarEventId` が空）かつ開始日が入っているイベント | `WEBHOOK_CALENDAR` | 対象なし時はログ出力のみで終了。<br>登録成功時はカレンダー ID を更新し一括で Discord 通知 |
| `notifyTomorrowEvents` | 毎日 夕方〜夜 (20:00〜21:00) | Google カレンダーの翌日終日・時間指定イベント | `WEBHOOK_CALENDAR` | 予定なし時は「明日の予定はありません」と通知 |

> ※ `remindEndDate` では 3 種別（通常・先着・リセール）の連続送信の間に `Utilities.sleep(500)` を挿入しています。

---

## 2. 抽出条件の詳細（`DomainRules.js` 対応表）

各リポジトリの抽出メソッドは `src/domain/DomainRules.js` の純粋判定関数へ委譲しています。

| バッチ関数 | リポジトリメソッド | 判定関数 (`DomainRules.js`) | 判定ロジック詳細 |
| :--- | :--- | :--- | :--- |
| `remindEndDate` (①) | `ApplicationRepository.fetchDeadlineApplyItems` | `isDeadlineRemindTarget(item, baseDate)` | ・`id` と `endDatetime` が存在<br>・`applyName` に `'先着'` および `'リセール'` を含まない<br>・`endDatetime` の JST 日付が当日と一致<br>・`new Date(item.endDatetime) > baseDate`（すでに締切時刻を過ぎたものは除外） |
| `remindEndDate` (②) | `ApplicationRepository.fetchFirstComeApplyItems` | `isFirstComeRemindTarget(item, baseDate)` | ・`id` と `startDatetime` が存在<br>・`applyName` に `'先着'` を含む<br>・`startDatetime` の JST 日付が `baseDate + 1日`（翌日）と一致 |
| `remindEndDate` (③) | `ApplicationRepository.fetchResaleApplyItems` | `isResaleRemindTarget(item, baseDate)` | ・`id`、`startDatetime`、`endDatetime` が存在<br>・`applyName` に `'リセール'` を含む<br>・当日（JST `yyyy-MM-dd`）が開始日以上かつ終了日以下 |
| `remindPaymentEndDate` | `ApplicationRepository.fetchPaymentApplyItems` | `isPaymentRemindTarget(item, baseDate)` | ・`id` と `payEndDatetime` が存在<br>・`payEndDatetime` の JST 日付が当日と一致<br>・`new Date(item.payEndDatetime) > baseDate`（すでに締切時刻を過ぎたものは除外） |
| `registerEventsToCalendar` | `EventRepository.fetchUnregisteredCalendarEvents` | `isUnregisteredCalendarEvent(item)` | ・`calendarEventId` が空（falsy）かつ `startDate` が存在 |
| `notifyTomorrowEvents` | —（`CalendarClient.getTomorrowEvents`） | — | ・`baseDate` の翌日 `00:00:00.000` 〜 `23:59:59.999` の範囲で `calendar.getEvents()` を実行し、`EventDto[]` に変換 |

> ※ `ApplicationRepository` の 4 つのリマインド抽出メソッドは内部ヘルパー `fetchFilteredApplyItems(baseDate, predicate, mapItem)` に集約されています。

---

## 3. 対象なし時の挙動と通知処理の委譲先

| バッチ関数 / 種別 | 判定・処理箇所 | 対象 0 件時の動作 |
| :--- | :--- | :--- |
| `remindEndDate` / `APPLY` | `DiscordClient.sendRemindNotification`（`REMIND_CONFIGS.APPLY.emptyMessage`） | `WEBHOOK_APPLY` へ「本日締切のチケット申込はありません」＋ Webアプリ URL フッターを送信 |
| `remindEndDate` / `FIRST_COME` | `DiscordClient.sendRemindNotification` | 通知もログ出力も行わず return |
| `remindEndDate` / `RESALE` | `DiscordClient.sendRemindNotification` | 通知もログ出力も行わず return |
| `remindPaymentEndDate` / `PAYMENT` | `DiscordClient.sendRemindNotification`（`REMIND_CONFIGS.PAYMENT.emptyLog`） | Discord 送信なし。`Logger.log("本日入金締切のチケットはありませんでした。")` のみ出力 |
| `registerEventsToCalendar` | `EventRegistrationService.syncUnregisteredCalendarEvents` | Discord 送信なし。`Logger.log("新しく登録するカレンダーイベントはありませんでした。")` のみ出力 |
| `notifyTomorrowEvents` | `DiscordClient.notifyTomorrowEvents` | `events === null/undefined` 時はログ出力のみ。<br>`events.length === 0` 時は `WEBHOOK_CALENDAR` へ見出し＋「明日の予定はありません。」を送信 |

---

## 4. リマインド種別ごとの設定と通知文面 (`REMIND_CONFIGS`)

`src/infrastructure/DiscordFormatter.js` の getter `REMIND_CONFIGS` が種別ごとの通知設定を一元管理し、`DiscordClient.sendRemindNotification` が Embed 構築・分割送信（最大 10 Embed / チャンク）を行います。

| `RemindType` | 送信先 Webhook | `headerTitle` | `color` | `withFooter` | `timeLabel` | 時間取得元 (`getTimeStr`) | 0 件時設定 |
| :--- | :--- | :--- | :--- | :---: | :--- | :--- | :--- |
| `APPLY` | `WEBHOOK_APPLY` | `## 🔔 本日締切のチケット申込があります！` | `0xe67e22` | `true` | `締切時刻` | `item.endDatetime`（末尾に `まで` 補完） | `emptyMessage`: `## 🔔 本日締切のチケット申込はありません！\n漏れがあれば教えてね！` |
| `FIRST_COME` | `WEBHOOK_APPLY` | `## 🏃 明日から先着受付が始まります！忘れずに！` | `0x3498db` | `false` | `開始日時` | `item.startDatetime`（末尾に `から` 補完） | なし（スキップ） |
| `RESALE` | `WEBHOOK_APPLY` | `## 🔄 受付中のリセールがあります！` | `0x2ecc71` | `false` | `締切日時` | `item.endDatetime`（末尾に `まで` 補完） | なし（スキップ） |
| `PAYMENT` | `WEBHOOK_PAYMENT` | `## 💸 本日入金締切のチケットがあります！` | `0xf1c40f` | `false` | `入金締切` | `item.payEndDatetime`（末尾に `まで` 補完） | `emptyLog`: `本日入金締切のチケットはありませんでした。` |

> ※ `withFooter: true` の場合、`WEBAPP_URL` が設定されていればリンク付き、未設定時はプレーンテキストの案内行を付与します。Embed の構造（`embed.url` / `embed.image` 展開等）は [docs/SYSTEM_SPEC.md](../SYSTEM_SPEC.md#52-embed-通知カード仕様) を参照してください。

---

## 5. Google カレンダー登録・翌日予定通知・メンテナンス仕様

### 5.1 登録タイトル形式と終日イベント仕様 (`CalendarClient`)

- **登録タイトル形式**: Webアプリ (`createEvent`) および定期バッチ (`registerEventsToCalendar`) から Google カレンダーへ新規登録される予定タイトルは、`【ブランド名】イベント名(システム登録)` 形式で登録されます（末尾に `(システム登録)` を自動付与、`appendCalendarSystemSuffix` で二重付与を防止）。
- **終日イベント終了日補正**: Google カレンダーの仕様上、終日イベントの終了日は翌日 0:00 を指定するため、`CalendarClient.buildAllDayEventParams` で `endDate` に +1 日を加算します。
- **翌日予定のタイトル解析**: `CalendarClient.getTomorrowEvents` は `^【(.*?)】(.*)$` でブランド名とイベント名を抽出し、終日／時間指定・場所・説明文・ID を含む `EventDto` 配列を返却します。

### 5.2 既存予定メンテナンス (`src/shared/Maintenance.js`)

- **`migrateCalendarEventTitles()`**: スプレッドシート上にカレンダー ID が登録されている全イベントを対象に、Google カレンダー上の予定タイトル末尾に `(システム登録)` が未付与のもののみ追記更新する手動実行用スクリプトです。
- 内部で `EventRepository.fetchEvents()` → `CalendarClient.appendSystemSuffixToExistingEvents(events)` を呼び出します。
- **冪等性・レート配慮**: 付与済みの予定や見つからない予定は安全にスキップし、更新時は 1 件ごとに `Utilities.sleep(100)` を挿入します。実行ログに `totalWithCalId` / `updated` / `alreadySuffixed` / `notFound` の集計を出力します。
