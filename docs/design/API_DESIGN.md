# API・登録フロー詳細設計書 (`docs/design/API_DESIGN.md`)

本ドキュメントは、外部取込 API（`src/application/ImportService.js`）、重複照合ロジック（`src/domain/EventMatching.js`）、および Webアプリ・外部取込 API 共通の登録フロー本体（`src/application/EventRegistrationService.js`）の詳細設計を管理します。

> 📖 **利用者向け API 契約・JSON 例**: [docs/API_SPEC.md](../API_SPEC.md)  
> 🖥️ **Webアプリ画面側の呼び出しフロー**: [docs/design/WEBAPP_DESIGN.md](WEBAPP_DESIGN.md)  
> 📊 **データエンティティ・DTO 定義**: [docs/SYSTEM_SPEC.md](../SYSTEM_SPEC.md)  
> 🏗️ **全体レイヤー構造**: [docs/ARCHITECTURE.md](../ARCHITECTURE.md)

---

## 1. 登録フロー全体（シーケンス図）

外部取込 API（新規イベント登録・既存イベント一致時の申込追加）および Webアプリ RPC からのイベント・申込登録は、いずれも実登録処理を `EventRegistrationService` へ集約しています。

```mermaid
sequenceDiagram
    participant Caller as "呼出元 (外部エージェント / Web UI)"
    participant WebApp as "WebApp.js (doPost / RPC)"
    participant Import as "ImportService"
    participant Match as "EventMatching.js"
    participant Reg as "EventRegistrationService"
    participant EventRepo as "EventRepository"
    participant AppRepo as "ApplicationRepository"
    participant Cal as "CalendarClient"
    participant Discord as "DiscordClient"

    Caller->>WebApp: "POST /exec?token=<TOKEN>"
    WebApp->>Import: "handleUpsertEventApplications(payload, queryToken, meta)"
    Import->>Import: "トークン照合 / 入力検証 / 正規化"
    alt dryRun が false
        Import->>Import: "LockService 取得 (30秒タイムアウト)"
    end
    Import->>EventRepo: "fetchEvents()"
    Import->>Import: "discordChannel 共有元解決"
    Import->>Match: "matchExistingEvent(req.event, existingEvents)"

    alt 新規イベント (none または承認済み date_location_overlap)
        Import->>Reg: "registerEvent({ event, discordChannel, notify, sharedChannelId })"
        Reg->>EventRepo: "insertEvent(sheetEventDto)"
        EventRepo-->>Reg: "eventId (EV-xxx)"
        Reg->>Cal: "createAllDayEvent(createdEvent)"
        Cal-->>Reg: "calendarEventId"
        Reg->>EventRepo: "updateCalendarEventId(eventId, calId)"
        opt notify が true
            Reg->>Discord: "notifyNewCalendarEvent([createdEvent])"
        end
        opt discordChannel.mode が create
            Reg->>Discord: "createEventChannel(createdEvent)"
            Discord-->>Reg: "discordChannelId"
            Reg->>EventRepo: "updateDiscordChannelId(eventId, channelId)"
        end
        Reg-->>Import: "RegisterEventResult (eventId, discordChannelId, warnings)"
        Import->>Match: "classifyApplications(req.applications, eventId, [])"
        loop toAdd の各申込
            Import->>Reg: "registerApplication({ application, parentEvent, notify })"
            Reg->>AppRepo: "insertApplication(sheetAppDto)"
            AppRepo-->>Reg: "applyId (AP-xxx)"
            opt notify が true
                Reg->>Discord: "notifyNewApplication(baseAppDto)"
            end
        end
    else 既存イベント一致 (matched)
        Import->>AppRepo: "fetchApplications(null, existingEvents)"
        Import->>Match: "classifyApplications(req.applications, matchedEvent.id, eventApps)"
        loop toAdd の各申込
            Import->>Reg: "registerApplication({ application, parentEvent, notify })"
            Reg->>AppRepo: "insertApplication(sheetAppDto)"
            AppRepo-->>Reg: "applyId (AP-xxx)"
            opt notify が true
                Reg->>Discord: "notifyNewApplication(baseAppDto)"
            end
        end
    end

    Import-->>WebApp: "UpsertEventApplicationsResponse"
    WebApp-->>Caller: "JSON レスポンス"
```

---

## 2. 登録フロー本体 (`src/application/EventRegistrationService.js`)

Web UI (`WebApp.js`)、外部取込 API (`ImportService.js`)、および定期バッチ (`NotificationBatch.js`) から共有されるユースケース層です。

### 2.1 `registerEvent({ event, discordChannel, notify = true, sharedChannelId = null })`

外部リソースの孤立作成を防ぐため、**必ずスプレッドシートへの挿入を先に行い、成功後に外部連携を実行**します。

1. **Discord チャンネルオプション検証**: `validateDiscordChannelOption` を実行し、不正時は副作用なしで `success: false` を返却。
2. **共有元解決（`mode === 'share'` かつ `sharedChannelId` 未指定時）**: `EventRepository.fetchEvents()` から `resolveSharedDiscordChannel` で対象イベントの `discordChannelId` を解決。失敗時は副作用なしで `success: false` を返却。
3. **シート挿入（`EventRepository.insertEvent`）**: 文字列項目に `sanitizeSheetCellValue` を適用して挿入。失敗時は外部リソースを作成せず `success: false` を返却。
4. **Google カレンダー作成・ID 書き戻し・通知**:
   - `CalendarClient.createAllDayEvent` を呼び出し、成功時に `EventRepository.updateCalendarEventId` でシートへ書き戻し。
   - `notify: true` の場合は `DiscordClient.notifyNewCalendarEvent` を送信。
5. **Discord チャンネル処理**:
   - `mode === 'create'`: `DiscordClient.createEventChannel` でチャンネル作成後、`EventRepository.updateDiscordChannelId` でシートへ書き戻し。
   - `mode === 'share'`: 解決済み `sharedChannelId` をそのまま使用（新規作成しない）。
   - `mode === 'none'`: 何もしない（`discordChannelId: null`）。

### 2.2 `updateEvent({ event })`

1. 既存イベントの `calendarEventId` を取得し、`EventRepository.updateEventRow` で「イベントマスター」更新＋「申し込み管理」側の親イベント情報（ブランド名・イベント名）を同期更新。
2. `CalendarClient.syncUpdatedEvent` で予定を更新または再作成。
3. 結果が `'recreated'` の場合は `EventRepository.updateCalendarEventId` で新 ID をシートへ書き戻し。書き戻し失敗時は `calendarSync` を `'failed'` に変更して警告を記録。
4. カレンダー同期失敗時もシート更新自体は `success: true` として返却。

### 2.3 `registerApplication({ application, parentEvent, notify = true })`

1. `parentEvent` が渡された場合は `eventId` / `brand` / `eventName` を親イベントの値で上書き。
2. `applyName` と `method` に `sanitizeSheetCellValue` を適用し、`ApplicationRepository.insertApplication` で挿入（通知用 `baseAppDto` にはサニタイズ前の文字列を渡す）。
3. 挿入成功かつ `notify: true` の場合、`DiscordClient.notifyNewApplication` を送信。通知失敗は `warnings` に記録し全体を失敗扱いにしない。

### 2.4 `syncUnregisteredCalendarEvents(unregisteredEvents)`

定期バッチ `registerEventsToCalendar` から利用されます（バッチ側の詳細は [docs/design/BATCH_DESIGN.md](BATCH_DESIGN.md) を参照）。

- 0 件時はログ出力のみで `{ registeredCount: 0, registeredEvents: [], warnings: [] }` を返却。
- 各イベントに対して `CalendarClient.createAllDayEvent` → `EventRepository.updateCalendarEventIdByRow` を順次実行し、書き戻し失敗は警告化して継続。
- 1 件以上登録できた場合は `DiscordClient.notifyNewCalendarEvent` で一括通知。

---

## 3. 部分成功・`warnings` の発生条件

### 3.1 シート登録後の外部連携失敗（`EventRegistrationService`）

シート登録が成功した後の外部リソース作成・書き戻し・通知の失敗は、処理を中断せず `warnings` へ記録して継続します。

| 処理箇所 | `warnings` が記録される条件 |
| :--- | :--- |
| カレンダー作成 | `CalendarClient.createAllDayEvent` が `null` 返却、または例外送出 |
| カレンダー ID 書き戻し | `EventRepository.updateCalendarEventId` / `updateCalendarEventIdByRow` が `false` 返却、または例外送出 |
| カレンダー登録完了通知 | `DiscordClient.notifyNewCalendarEvent` が例外送出 |
| Discord チャンネル作成 | `DiscordClient.createEventChannel` が `null` 返却、または例外送出 |
| Discord チャンネル ID 書き戻し | `EventRepository.updateDiscordChannelId` が `false` 返却、または例外送出 |
| 申込登録後の Discord 通知 | `DiscordClient.notifyNewApplication` が例外送出 |
| イベント更新時のカレンダー同期 | `CalendarClient.syncUpdatedEvent` が例外送出、または再作成後の ID 書き戻し失敗 |

### 3.2 外部取込 API における部分成功・警告（`ImportService`）

| 経路・状況 | `result` | `success` | `warnings` / `skippedApplications` の内容 |
| :--- | :--- | :---: | :--- |
| 既存イベント一致・一部申込の挿入失敗 | `partial_success` | `true` | 失敗申込を `skippedApplications` に `reason: "insert_failed"` で記録、`warnings` に失敗理由を追記 |
| 既存イベント一致・全件申込の挿入失敗 | `internal_error` | `false` | 全失敗申込を `skippedApplications` に `reason: "insert_failed"` で記録 |
| 新規イベント作成成功・一部申込の挿入失敗 | `partial_success` | `true` | `createdEvent: true`、失敗申込を `skippedApplications` に `reason: "insert_failed"` で記録 |
| 新規イベント作成成功・全件申込の挿入失敗 | `partial_success` | `false` | `createdEvent: true`、失敗申込を `skippedApplications` に `reason: "insert_failed"` で記録 |
| `date_location_overlap` 候補ありで承認後続行（`newEventPolicy: "create"` かつ `dryRun: false`） | `event_created` 等 | `true`（申込全失敗時は `false`） | `candidateEventIds` に候補 ID を格納し、続行した旨を `warnings` に記録 |
| 申込が URL＋期間一致で受付名違いの重複／`update_candidate` | 処理結果に従う | 処理結果に従う | 該当申込をスキップし、`warnings` に既存 ID または同一リクエスト内受付名との差異を記録 |

---

## 4. 重複判定の詳細 (`src/domain/EventMatching.js`)

### 4.1 文字列・URL 正規化

| 関数名 | 対象 | 正規化ルール |
| :--- | :--- | :--- |
| `normalizeEventMatchText(text)` | イベント名・会場・受付名 | `NFKC` 正規化（全角/半角統一）→ 小文字化 → 空白・全角スペース除去 → 記号（`~〜～-―‐−・･!！?？:：;；,、.。'"’”`´()（）[]［］{}｛｝【】『』「」<>＜＞/／\|`^_*＋+＝=`）除去。**数字（Day1 / Day2 等）は保持** |
| `normalizeMethodForMatch(method)` | 申込方法 | 改行コード（`\r\n` / `\r`）を `\n` に統一し、各行の前後空白をトリム |
| `normalizeUrlForMatch(url)` | 個別 URL | スキームとホストを小文字化、末尾スラッシュを除去 |
| `extractNormalizedUrlSetKey(method)` | 申込方法の URL 集合 | 行単位で `http(s)://` URL を抽出（末尾句読点 `、。.,;；` を除去）→ `normalizeUrlForMatch` → 重複除去・ソートして改行連結。**URL が 1 件もない場合は空文字 `""` を返す** |

### 4.2 イベント照合ルール (`matchExistingEvent`)

定数 `EVENT_NEAR_DATE_DIFF_DAYS = 3`。以下の優先順で既存イベントと照合します。

| 優先順 | 条件 | `matchType` | 判定結果 (`status`) | 備考 |
| :---: | :--- | :--- | :--- | :--- |
| 1 | 正規化イベント名一致 かつ `startDate` 一致（1 件のみ、かつ会場が両方非空で不一致でない） | - | `matched` | 既存イベントとして確定 |
| 1b | 正規化イベント名一致 かつ `startDate` 一致だが、複数候補あり、または会場が両方非空で明確に異なる | `name_date` | `ambiguous` | `candidateEventIds` を返却（自動登録ブロック） |
| 2 | 正規化イベント名一致 かつ 会場が非空同士で不一致でなく、開催日が重複または開始日差が ±3 日以内（`isNearOrOverlappingDate`） | `name_near_date` | `ambiguous` | `candidateEventIds` を返却（自動登録ブロック） |
| 3 | 名前は不一致だが、正規化した会場が非空で一致し、開催期間が重なる（`isOverlappingDate`） | `date_location_overlap` | `ambiguous` | `require_approval` / `dryRun` / `skip` 時は `ambiguous` でブロック。<br>承認後の `newEventPolicy: "create"` かつ `dryRun: false` 時のみ新規登録を続行し、候補 ID を `candidateEventIds` と `warnings` に記録 |
| 4 | 上記いずれにも該当しない | - | `none` | 新規イベントとして `newEventPolicy` に従う |

> ※ `isOverlappingDate` は `endDate` 未設定時に `startDate` と同日として扱い、`startA <= effEndB && startB <= effEndA` で判定します。`isNearOrOverlappingDate` は期間重複に加えて開始日同士の絶対差が 3 日以内（`EVENT_NEAR_DATE_DIFF_DAYS`）の場合も `true` を返します。

### 4.3 申込照合ルール (`classifyApplications`)

各申込入力について、**① 同一リクエスト内チェック（`checkInRequestDuplicate`）→ ② 既存申込チェック（`checkExistingApplicationMatch`）** の順で判定し、新規追加（`toAdd`）・スキップ（`skippedApplications`）・警告（`warnings`）へ分類します。

- `reqKey`: `eventId | normApplyName | startDatetime | endDatetime | resultDatetime | payEndDatetime | normMethod`
- `urlPeriodKey`: `urlSetKey` と `startDatetime` / `endDatetime` がすべて非空の場合のみ生成（`eventId | startDatetime | endDatetime | urlSetKey`）。**URL なし、または開始/締切日時のどちらかが欠けている場合は URL 集合判定の対象外**。

#### 申込判定テーブル

| 判定対象 | 一致条件 | 分類 / `reason` | `existingId` | `warnings` 出力 |
| :--- | :--- | :--- | :--- | :--- |
| 同一リクエスト内 | `reqKey` が既出 | `duplicate_in_request` | `null` | なし |
| 同一リクエスト内 | `urlPeriodKey` が既出 かつ `resultDatetime`・`payEndDatetime` も一致 | `duplicate_in_request` | `null` | 受付名が異なる場合のみ記録 |
| 同一リクエスト内 | `urlPeriodKey` が既出 かつ `resultDatetime` または `payEndDatetime` が異なる | `update_candidate` | `null` | あり |
| 既存申込 | `normApplyName` + 全 4 日時 + `normMethod` が完全一致 | `duplicate` | 既存 ID | なし |
| 既存申込 | URL 集合 + 申込期間（`startDatetime`・`endDatetime`）一致 かつ 当落・入金締切も一致 | `duplicate` | 既存 ID | 受付名が異なる場合のみ記録 |
| 既存申込 | URL 集合 + 申込期間（`startDatetime`・`endDatetime`）一致 かつ 当落・入金締切のみ異なる | `update_candidate` | 既存 ID | あり（受付名違い時はその旨も追記） |
| 既存申込 | 同一イベント内で `normApplyName` が一致するが、日時または `method` が異なる | `update_candidate` | 既存 ID | あり |
| いずれも不一致 | — | `toAdd`（新規登録対象） | — | — |

> ※ 新規イベント作成経路でも `classifyApplications(req.applications, eventResult.eventId, [])` を通すため、同一リクエスト内の重複・更新候補は同様にスキップされます。

---

## 5. 入力検証の詳細

利用者向けの制約一覧は [docs/API_SPEC.md](../API_SPEC.md#22-リクエストフィールド一覧) に記載しています。検証実装の担当モジュールは以下のとおりです。

| 検証項目 | 実装箇所 | 内容 |
| :--- | :--- | :--- |
| アクション・`dryRun`・文字数・必須・日時順序 | `ImportService.validate*` | `IMPORT_LIMITS` / `IMPORT_MAX_APPLICATIONS = 50`。`startDatetime <= endDatetime <= resultDatetime <= payEndDatetime` および `endDatetime <= payEndDatetime` の前後関係を検証 |
| 日付・日時形式（実在性含む） | `Utilities.js` (`isValidDateString`, `isValidDatetimeString`) | `Date.UTC` でカレンダー上の実在日（うるう年・月末日等）を確認 |
| URL 形式・禁止制御文字 | `Utilities.js` (`isValidHttpUrl`, `hasDisallowedControlChars`) | 改行（`\r`, `\n`）以外の制御文字を拒否し、`method` 内の `http(s)://` 文字列を形式検証。`javascript:` / `data:` / `vbscript:` / `file:` スキームを拒否 |
| Discord チャンネルオプション | `DomainRules.js` (`validateDiscordChannelOption`, `resolveSharedDiscordChannel`) | `mode` が `'create' \| 'none' \| 'share'` であること、`share` 時の `shareFromEventId` 必須、既存イベント存在確認、`discordChannelId` 保持確認（`dryRun: true` でも実行） |

---

## 6. 排他制御・採番・数式インジェクション対策

### 6.1 排他制御 (`LockService`)

- 外部取込 API（`ImportService.handleUpsertEventApplications`）で `dryRun: false` の場合のみ、`LockService.getScriptLock().waitLock(30000)`（`IMPORT_LOCK_TIMEOUT_MS = 30000`）で登録処理全体を直列化します。
- ロック取得タイムアウト時は `result: "lock_timeout"` を返却し、`finally` ブロックで必ず `releaseLock()` を実行します。
- ※ Webアプリ RPC（`createEvent` / `updateEvent` / `createApplication` / `updateApplication`）は現在 `LockService` を使用していません。

### 6.2 連番採番 (`EV-xxx` / `AP-xxx`)

- `src/shared/Utilities.js` の `generateNextId(values, colIndex, prefix)` を使用します。
- 既存シートの ID 列から `^${prefix}-(\d+)$` に一致する最大数値を走査し、`最大値 + 1` を 3 桁ゼロ埋め（例: `EV-001`, `AP-001`）で発行します。

### 6.3 数式インジェクション対策

- `src/shared/Utilities.js` の `sanitizeSheetCellValue(value)` により、セルへ書き込む文字列の先頭が `/^[\s]*[=+\-@\t\r]/` に一致する場合、先頭にシングルクォート `'` を付与して数式として解釈されることを防ぎます。
- `EventRegistrationService.registerEvent` では `brand` / `eventName` / `location` / `description` に、`registerApplication` では `applyName` / `method` に適用してからリポジトリへ渡します。
