# API・登録フロー詳細設計書 (`docs/design/API_DESIGN.md`)

本ドキュメントは、外部取込の受付制御、イベント照合・申込分類、および Webアプリと外部取込で共有する登録フローの詳細設計です。本文はドメイン用語で記述し、実装との対応は末尾の [実装との対応](#7-実装との対応) に集約します。

- **利用者向け入出力契約**: [API インターフェース仕様書](../API_SPEC.md)
- **Webアプリ画面側フロー**: [Webアプリ詳細設計](WEBAPP_DESIGN.md)
- **用語集・データエンティティ**: [システム構造 & データ仕様書](../SYSTEM_SPEC.md)
- **層構造・コーディング規約**: [システムアーキテクチャ](../ARCHITECTURE.md)

---

## 1. 登録フロー全体（シーケンス図）

外部取込と Webアプリからのイベント・申込登録は、共通の登録フローに集約します。

```mermaid
sequenceDiagram
    participant Caller as "呼出元 (外部エージェント / Web UI)"
    participant Entry as "取込受付"
    participant Import as "取込制御"
    participant Match as "イベント照合・申込分類"
    participant Reg as "登録"
    participant Store as "データ保存"
    participant Cal as "カレンダー連携"
    participant Channel as "通知・チャンネル連携"

    Caller->>Entry: "POST /exec?token=<TOKEN>"
    Entry->>Import: "一括取込リクエスト"
    Import->>Import: "認証 / 入力検証 / 正規化"
    alt ドライランでない場合
        Import->>Import: "排他取得 (30秒待機)"
    end
    Import->>Store: "既存イベント取得"
    Import->>Import: "共有元の個別チャンネル解決"
    Import->>Match: "既存イベント照合"

    alt 新規イベント (該当なし、または承認済みの開催期間・会場一致)
        Import->>Reg: "イベント登録"
        Reg->>Store: "イベント保存"
        Store-->>Reg: "イベントID (EV-xxx)"
        Reg->>Cal: "終日予定作成"
        Cal-->>Reg: "カレンダー予定ID"
        Reg->>Store: "カレンダー予定ID保存"
        opt 通知有効
            Reg->>Channel: "カレンダー登録通知"
        end
        opt 個別チャンネル作成モード
            Reg->>Channel: "個別チャンネル作成"
            Channel-->>Reg: "個別チャンネルID"
            Reg->>Store: "個別チャンネルID保存"
        end
        Reg-->>Import: "イベント登録結果・警告"
        Import->>Match: "申込分類 (既存申込なし)"
        loop 追加対象の申込
            Import->>Reg: "申込登録"
            Reg->>Store: "申込保存"
            Store-->>Reg: "申込ID (AP-xxx)"
            opt 通知有効
                Reg->>Channel: "新規申込通知"
            end
        end
    else 既存イベント一致
        Import->>Store: "既存申込取得"
        Import->>Match: "申込分類 (既存申込あり)"
        loop 追加対象の申込
            Import->>Reg: "申込登録"
            Reg->>Store: "申込保存"
            Store-->>Reg: "申込ID (AP-xxx)"
            opt 通知有効
                Reg->>Channel: "新規申込通知"
            end
        end
    end

    Import-->>Entry: "取込レスポンス"
    Entry-->>Caller: "JSON 応答"
```

---

## 2. 登録フロー本体

Webアプリ、外部取込、定期バッチの 3 箇所から共有する登録・更新フローです。

### 2.1 イベント新規登録フロー

外部リソースの孤立作成を防ぐため、必ずデータ保存を先に行い、成功後のみ外部連携を実行します。

| 順序 | 処理内容 | 失敗時の振る舞い |
| :---: | :--- | :--- |
| 1 | 個別チャンネル設定の検証（`create` / `none` / `share`） | 副作用なしで失敗返却 |
| 2 | 共有モードかつ共有 ID 未解決時、既存イベントから共有元の個別チャンネル ID を解決 | 副作用なしで失敗返却 |
| 3 | 文字列項目に数式無害化を適用し、イベントを保存 | 外部連携せず失敗返却 |
| 4 | Google カレンダーへ終日予定を作成し、予定 ID を保存 | 警告を記録して継続 |
| 5 | 通知有効時、カレンダー登録完了通知を送信 | 警告を記録して継続 |
| 6 | 個別チャンネル処理を実行（`create`: 作成して ID 保存 / `share`: 共有 ID を返却 / `none`: 何もしない） | 警告を記録して継続 |

### 2.2 イベント更新フロー

| 順序 | 処理内容 | 失敗時の振る舞い |
| :---: | :--- | :--- |
| 1 | 既存イベントのカレンダー予定 ID を取得し、イベント情報を更新（親イベントのブランド・イベント名を申込側へ同期） | 失敗返却 |
| 2 | Google カレンダー予定を更新（未登録・削除済み時は再作成） | 警告を記録し、更新自体は成功扱い |
| 3 | 再作成時、新しいカレンダー予定 ID を保存 | 保存失敗時は同期結果を `failed` に変更し警告記録 |

### 2.3 申込新規登録フロー

| 順序 | 処理内容 | 失敗時の振る舞い |
| :---: | :--- | :--- |
| 1 | 親イベント指定時、イベント ID・ブランド・イベント名を親イベントの値で上書き | — |
| 2 | 受付名・申込方法に数式無害化を適用して保存（通知本文には無害化前の値を使用） | 失敗返却 |
| 3 | 挿入成功かつ通知有効時、新規申込通知を送信 | 警告を記録し、登録自体は成功扱い |

### 2.4 未登録カレンダー同期フロー

定期バッチから呼び出す一括同期フローです（バッチ仕様は [定期バッチ詳細設計](BATCH_DESIGN.md) を参照）。

- 対象 0 件時はログ出力のみで終了します。
- 各イベントに対して終日予定を作成し、予定 ID を該当行へ保存します。
- 予定 ID 保存失敗は警告を記録して後続イベントを継続します。
- 1 件以上登録できた場合は、カレンダー登録完了通知を一括送信します。

---

## 3. 部分成功・警告の発生条件

### 3.1 登録フローでの警告発生条件

データ保存成功後の外部連携・ID 保存・通知の失敗は、処理を中断せず警告として記録します。

| 処理箇所 | 警告を記録する条件 |
| :--- | :--- |
| カレンダー予定作成 | 作成結果が空、または例外発生 |
| カレンダー予定 ID 保存 | 更新結果が偽、または例外発生 |
| カレンダー登録通知 | 送信時に例外発生 |
| 個別チャンネル作成 | 作成結果が空、または例外発生 |
| 個別チャンネル ID 保存 | 更新結果が偽、または例外発生 |
| 新規申込通知 | 送信時に例外発生 |
| イベント更新時のカレンダー同期 | 同期時に例外発生、または再作成後の ID 保存失敗 |

### 3.2 外部取込での部分成功・警告

| 経路・状況 | `result` | `success` | 出力・警告内容 |
| :--- | :--- | :---: | :--- |
| 既存イベント一致・一部申込の保存失敗 | `partial_success` | `true` | 失敗分をスキップ（`insert_failed`）と警告に記録 |
| 既存イベント一致・全申込の保存失敗 | `internal_error` | `false` | 全失敗分をスキップ（`insert_failed`）に記録 |
| 新規イベント作成成功・一部申込の保存失敗 | `partial_success` | `true` | `createdEvent: true`。失敗分を `insert_failed` に記録 |
| 新規イベント作成成功・全申込の保存失敗 | `partial_success` | `false` | `createdEvent: true`。失敗分を `insert_failed` に記録 |
| 開催期間・会場一致候補ありで承認後続行（`newEventPolicy: "create"` かつドライランなし） | `event_created` 等 | `true`（申込全失敗時は `false`） | 候補 ID 一覧と続行した旨を警告に記録 |
| URL 集合・申込期間一致で受付名違いの重複／更新候補 | 処理結果に従う | 処理結果に従う | 該当申込をスキップし、既存 ID または受付名差異を警告に記録 |

---

## 4. イベント照合・申込分類の詳細

### 4.1 照合用正規化ルール

| 対象 | 正規化ルール |
| :--- | :--- |
| イベント名・会場・受付名 | 互換分解正規化（全角・半角統一）→ 小文字化 → 空白・全角スペース除去 → 記号（`~〜～-―‐−・･!！?？:：;；,、.。'"’”`´()（）[]［］{}｛｝【】『』「」<>＜＞/／\|`^_*＋+＝=`）除去。数字（Day1 / Day2 等）は保持 |
| 申込方法 | 改行コードを統一し、各行の前後空白を除去 |
| 個別 URL | スキームとホストを小文字化し、末尾スラッシュを除去 |
| 申込方法の URL 集合キー | 行単位で `http(s)://` URL を抽出（末尾句読点 `、。.,;；` を除去）→ 正規化 → 重複除去・ソートして改行連結。URL なしの場合は空文字 |

### 4.2 イベント照合の優先順

近接日付の閾値は **3 日** です。

| 優先順 | 照合条件 | 照合区分 | 判定 | 備考 |
| :---: | :--- | :--- | :--- | :--- |
| 1 | 正規化イベント名一致 かつ 開始日一致（1 件のみ、かつ会場が両方非空で不一致でない） | — | 一致 | 既存イベントとして確定 |
| 1b | 正規化イベント名一致 かつ 開始日一致だが、複数件あり、または会場が両方非空で不一致 | `name_date` | 曖昧 | 候補 ID を返却してブロック |
| 2 | 正規化イベント名一致 かつ 会場の明確な不一致なし かつ 開催期間重複または開始日差が ±3 日以内 | `name_near_date` | 曖昧 | 候補 ID を返却してブロック |
| 3 | イベント名不一致 かつ 正規化会場が両方非空で一致 かつ 開催期間が重複 | `date_location_overlap` | 曖昧 | 承認待ち・ドライラン・スキップ時はブロック。承認後の新規登録（`newEventPolicy: "create"` かつドライランなし）のみ続行し、候補 ID と警告を記録 |
| 4 | 上記いずれにも該当しない | — | なし | 新規イベントとして作成ポリシーに従う |

> 終了日未設定のイベントは開始日と同日扱いとし、`開始A <= 終了B かつ 開始B <= 終了A` で期間重複を判定します。

### 4.3 申込分類の判定手順

各申込について、**① 同一リクエスト内チェック → ② 既存申込チェック** の順で判定し、追加対象・スキップ・警告に分類します。

- **完全照合キー**: `イベントID | 正規化受付名 | 開始日時 | 締切日時 | 当落発表日時 | 入金締切日時 | 正規化申込方法`
- **URL 期間キー**: `イベントID | 開始日時 | 締切日時 | URL集合キー`（URL なし、または開始・締切のどちらかが空の場合は判定対象外）

| 比較対象 | 一致条件 | 分類 / 理由 | 既存 ID | 警告 |
| :--- | :--- | :--- | :--- | :--- |
| 同一リクエスト内 | 完全照合キーが既出 | `duplicate_in_request` | `null` | なし |
| 同一リクエスト内 | URL 期間キーが既出 かつ 当落・入金締切も一致 | `duplicate_in_request` | `null` | 受付名違い時のみ |
| 同一リクエスト内 | URL 期間キーが既出 かつ 当落または入金締切が異なる | `update_candidate` | `null` | あり |
| 既存申込 | 正規化受付名 + 4 日時 + 正規化申込方法が完全一致 | `duplicate` | 既存 ID | なし |
| 既存申込 | URL 期間キー一致 かつ 当落・入金締切も一致 | `duplicate` | 既存 ID | 受付名違い時のみ |
| 既存申込 | URL 期間キー一致 かつ 当落または入金締切が異なる | `update_candidate` | 既存 ID | あり（受付名違いも追記） |
| 既存申込 | 同一イベント内で正規化受付名が一致し、日時または申込方法が異なる | `update_candidate` | 既存 ID | あり |
| いずれも不一致 | — | 追加対象 | — | — |

> 新規イベント作成経路でも同一リクエスト内の重複・更新候補をスキップするため、同じ分類処理を通します。

---

## 5. 入力検証の担当整理

制約値の一覧は [API 仕様書](../API_SPEC.md#22-リクエストフィールド制約) を正本とします。

| 検証領域 | 内容 |
| :--- | :--- |
| 形式・必須・件数・文字数・日時順序 | アクション名、ドライラン型、申込最大 50 件、各文字数上限、`開始 <= 締切 <= 当落 <= 入金締切` および `締切 <= 入金締切` |
| 日付・日時の実在性 | カレンダー上の実在日（うるう年・月末日を含む）を検証 |
| URL 形式・禁止制御文字 | 改行（`\r`, `\n`）以外の制御文字を拒否。`http(s)://` の形式を検証。`javascript:` / `data:` / `vbscript:` / `file:` を拒否 |
| 個別チャンネル設定 | モードが `create` / `none` / `share`、`share` 時の共有元指定、共有元の存在、個別チャンネル ID の保持を確認（ドライランでも実行） |

---

## 6. 排他制御・採番・数式無害化

### 6.1 排他制御

- 外部取込でドライランでない場合のみ、登録処理全体を直列化します。
- 待機上限は **30 秒** です。タイムアウト時は `lock_timeout` を返します。
- 処理終了時は必ず排他を解放します。
- Webアプリからの個別登録・更新は現在、直列化を行っていません。

### 6.2 連番採番

- 既存 ID 列から `^<接頭辞>-(\d+)$` に一致する最大値を走査します。
- `最大値 + 1` を 3 桁ゼロ埋めで採番します（例: `EV-001`, `AP-001`）。

### 6.3 数式無害化

- セルへ保存する文字列の先頭が `/^[\s]*[=+\-@\t\r]/` に一致する場合、先頭に `'` を付与して数式解釈を防ぎます。
- 適用対象はイベントの「ブランド・イベント名・会場・概要」および申込の「受付名・申込方法」です。

---

## 7. 実装との対応

| ドメイン概念・役割 | 実装ファイル / オブジェクト・関数・定数 |
| :--- | :--- |
| 取込受付 | `src/interface/WebApp.js`（`doPost`） |
| 取込制御 | `src/application/ImportService.js`（`ImportService.handleUpsertEventApplications`, `validate*`, `IMPORT_LIMITS`, `IMPORT_MAX_APPLICATIONS = 50`） |
| 排他制御 | `src/application/ImportService.js`（`LockService.getScriptLock().waitLock(30000)`, `IMPORT_LOCK_TIMEOUT_MS = 30000`, `releaseLock()`） |
| 登録フロー本体 | `src/application/EventRegistrationService.js`（`registerEvent`, `updateEvent`, `registerApplication`, `syncUnregisteredCalendarEvents`） |
| イベント照合・申込分類 | `src/domain/EventMatching.js`（`matchExistingEvent`, `classifyApplications`, `checkInRequestDuplicate`, `checkExistingApplicationMatch`, `isOverlappingDate`, `isNearOrOverlappingDate`, `EVENT_NEAR_DATE_DIFF_DAYS = 3`） |
| 照合用正規化 | `src/domain/EventMatching.js`（`normalizeEventMatchText`, `normalizeMethodForMatch`, `normalizeUrlForMatch`, `extractNormalizedUrlSetKey`） |
| 個別チャンネル設定規則 | `src/domain/DomainRules.js`（`validateDiscordChannelOption`, `resolveSharedDiscordChannel`, `DISCORD_CHANNEL_MODES`） |
| イベント保存 | `src/infrastructure/EventRepository.js`（`fetchEvents`, `insertEvent`, `updateEventRow`, `updateCalendarEventId`, `updateCalendarEventIdByRow`, `updateDiscordChannelId`） |
| 申込保存 | `src/infrastructure/ApplicationRepository.js`（`fetchApplications`, `insertApplication`, `syncParentEventInfo`） |
| カレンダー連携 | `src/infrastructure/CalendarClient.js`（`createAllDayEvent`, `syncUpdatedEvent`） |
| 通知・チャンネル連携 | `src/infrastructure/DiscordClient.js`（`notifyNewCalendarEvent`, `createEventChannel`, `notifyNewApplication`） |
| 日付・URL・制御文字検証 | `src/shared/Utilities.js`（`isValidDateString`, `isValidDatetimeString`, `isValidHttpUrl`, `hasDisallowedControlChars`） |
| 連番採番 | `src/shared/Utilities.js`（`generateNextId`） |
| 数式無害化 | `src/shared/Utilities.js`（`sanitizeSheetCellValue`） |
