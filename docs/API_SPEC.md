# API インターフェース仕様書 (`docs/API_SPEC.md`)

本ドキュメントは、外部監視エージェントおよび Webアプリ画面向けに公開する API 契約の正本です。リクエスト・レスポンス形式、制約、副作用、エラー時の振る舞いのみを記載します。

- **内部設計（照合・検証・登録フロー・実装との対応）**: [API・登録フロー詳細設計](design/API_DESIGN.md)
- **用語集・データモデル・通知仕様**: [システム構造 & データ仕様書](SYSTEM_SPEC.md)
- **Webアプリ画面側フロー**: [Webアプリ詳細設計](design/WEBAPP_DESIGN.md)
- **レイヤー構造**: [システムアーキテクチャ](ARCHITECTURE.md)

---

## 1. 共通仕様（外部取込 API）

### 1.1 エンドポイント・HTTP 形式

| 項目 | 仕様 |
| :--- | :--- |
| HTTP メソッド | `POST` |
| エンドポイント | `https://script.google.com/macros/s/<DEPLOYMENT_ID>/exec?token=<TOKEN>` |
| リクエスト `Content-Type` | `application/json` |
| レスポンス `Content-Type` | `application/json` |
| 対応アクション | `action: "upsertEventApplications"` |

> `<DEPLOYMENT_ID>` と `<TOKEN>` は環境ごとのプレースホルダです。実値はリポジトリやドキュメントに含めません。

### 1.2 認証

- 認証は **URL クエリパラメータ `token` のみ** で行います。
- JSON 本文内の `token` フィールドは無視します。
- サーバー側トークン未設定、クエリ未指定、不一致の場合は、副作用なしで `result: "unauthorized"` を返します。
- トークン値およびクエリ付き URL は、ログ・保存先・レスポンスへ出力しません。

### 1.3 同時実行の振る舞い

- 登録を伴う実行（`dryRun: false`）は直列化されます。
- 待機時間（30 秒）内に実行権を取得できない場合は、副作用なしで `result: "lock_timeout"` を返します。
- `lock_timeout` 時は時間をおいて再試行が必要です。
- ドライラン（`dryRun: true`）は待機・直列化の対象外です。

### 1.4 エラーレスポンス形式

正常・異常を問わず、常に同一の JSON 構造で返します。異常時は `success: false`、`result` に原因コード、`warnings` に詳細メッセージを格納します。

```json
{
  "success": false,
  "dryRun": false,
  "result": "validation_error",
  "eventId": null,
  "discordChannelId": null,
  "createdEvent": false,
  "wouldCreateEvent": false,
  "candidateEventIds": [],
  "addedApplicationIds": [],
  "skippedApplications": [],
  "warnings": [
    "event.name は必須です。"
  ]
}
```

### 1.5 互換性方針

- 後方互換用の別名や旧キーの自動読み替えは行いません。
- 契約変更時は利用側と同時更新します。

---

## 2. 外部取込 API (`upsertEventApplications`)

外部監視エージェントからイベントと申込（最大 50 件）を一括登録・判定するエンドポイントです。

### 2.1 リクエスト JSON 例

```json
{
  "action": "upsertEventApplications",
  "dryRun": false,
  "event": {
    "brand": "学マス",
    "name": "初星学園フェスティバル 2027",
    "startDate": "2027-05-01",
    "endDate": "2027-05-02",
    "location": "東京ドーム",
    "summary": "https://example.com/event\n開場 16:00 / 開演 18:00"
  },
  "applications": [
    {
      "applyName": "アソビストア会員先行",
      "startDatetime": "2027-02-01 12:00",
      "endDatetime": "2027-02-14 23:59",
      "resultDatetime": "2027-02-21 13:00",
      "payEndDatetime": "2027-02-24 23:59",
      "method": "https://example.com/tickets/entry"
    }
  ],
  "options": {
    "newEventPolicy": "require_approval",
    "discordChannel": {
      "mode": "create"
    },
    "notify": true
  }
}
```

### 2.2 リクエストフィールド制約

#### トップレベル

| フィールド | 型 | 必須 | 制約・既定値 |
| :--- | :--- | :---: | :--- |
| `action` | `string` | 必須 | `"upsertEventApplications"` 固定 |
| `dryRun` | `boolean` | 任意 | 既定 `false`。`true` 時は副作用なしで判定結果のみ返す |
| `event` | `object` | 必須 | イベント情報（下表） |
| `applications` | `array` | 任意 | 最大 50 件。省略時は空配列扱い |
| `options` | `object` | 任意 | 実行オプション（[2.3](#23-options-仕様)） |

#### `event`

> データ仕様上の `EventDto` とは異なり、API 入力では `name`（DTO: `eventName`）および `summary`（DTO: `description`）を使用します。

| フィールド | 型 | 必須 | 制約 |
| :--- | :--- | :---: | :--- |
| `event.brand` | `string` | 任意 | 100 文字以内。`null` / 省略時は空文字扱い |
| `event.name` | `string` | 必須 | 空白のみ不可・記号のみ不可・200 文字以内 |
| `event.startDate` | `string` | 必須 | `yyyy-MM-dd` 形式の実在日付 |
| `event.endDate` | `string` | 任意 | `yyyy-MM-dd` 形式の実在日付。省略・`null`・空文字時は `startDate` と同日。`startDate` 以降 |
| `event.location` | `string` | 任意 | 100 文字以内。`null` / 省略時は空文字扱い |
| `event.summary` | `string` | 任意 | 2000 文字以内。`null` / 省略時は空文字扱い |

#### `applications[]`

| フィールド | 型 | 必須 | 制約 |
| :--- | :--- | :---: | :--- |
| `applyName` | `string` | 必須 | 空白のみ不可・記号のみ不可・200 文字以内 |
| `startDatetime` | `string` | 任意 | `yyyy-MM-dd HH:mm` 形式の実在日時（空文字・`null`・省略可） |
| `endDatetime` | `string` | 任意 | 同上。`startDatetime` 指定時は以降 |
| `resultDatetime` | `string` | 任意 | 同上。`endDatetime` 指定時は以降 |
| `payEndDatetime` | `string` | 任意 | 同上。`resultDatetime` および `endDatetime` 指定時はそれぞれ以降 |
| `method` | `string` | 任意 | 1000 文字以内。空欄、単一 `http(s)://` URL、URL を含む複数行テキスト、または手順テキスト。改行（`\r`, `\n`）以外の制御文字不可。`javascript:` / `data:` / `vbscript:` / `file:` 不可。含む `http(s)://` URL の形式を検証 |

### 2.3 `options` 仕様

| フィールド | 型 | 既定値 | 説明 |
| :--- | :--- | :--- | :--- |
| `options.newEventPolicy` | `string` | `"require_approval"` | 新規イベント検出時の動作（下表） |
| `options.discordChannel` | `object` | `{ mode: "create" }` | 新規イベント時の個別チャンネルの扱い（下表） |
| `options.notify` | `boolean` | `true` | `true` 時は通知を送信、`false` 時は通知をスキップ |

#### `options.newEventPolicy`

| 値 | 出力・副作用 |
| :--- | :--- |
| `"require_approval"` | 登録せず `result: "candidate_detected"` を返す（承認後に `"create"` で再送） |
| `"create"` | 新規イベント・カレンダー予定・個別チャンネル（`discordChannel` 設定に従う）・申込を登録 |
| `"skip"` | 登録せず `result: "skipped"` を返す |

#### `options.discordChannel`

| フィールド | 型 | 必須条件 | 動作 |
| :--- | :--- | :--- | :--- |
| `mode` | `'create' \| 'none' \| 'share'` | 任意（既定 `'create'`） | `'create'`: 個別チャンネルを新規作成し ID を返す<br>`'none'`: 作成しない（`discordChannelId: null`）<br>`'share'`: 共有元の個別チャンネル ID を流用し、新規作成しない（カレンダー予定は通常作成。`discordChannelId` に共有 ID を返す） |
| `shareFromEventId` | `string` | `mode: "share"` 時必須 | 共有元イベント ID（例: `"EV-025"`） |

- 不正な `mode`、`shareFromEventId` 欠落、共有元が存在しない、共有元に個別チャンネル ID が未設定の場合は、副作用なしで `result: "validation_error"` を返します（`dryRun: true` でも同じ）。
- 既存イベント一致時はチャンネル処理を行わず、`discordChannelId: null` を返します。

### 2.4 レスポンス JSON 例

新規イベントと申込 1 件を正常登録した場合の例です。

```json
{
  "success": true,
  "dryRun": false,
  "result": "event_created",
  "eventId": "EV-042",
  "discordChannelId": "123456789012345678",
  "createdEvent": true,
  "wouldCreateEvent": false,
  "candidateEventIds": [],
  "addedApplicationIds": [
    "AP-108"
  ],
  "skippedApplications": [],
  "warnings": []
}
```

#### レスポンスフィールド一覧

| フィールド | 型 | 説明 |
| :--- | :--- | :--- |
| `success` | `boolean` | 処理成否 |
| `dryRun` | `boolean` | リクエストの `dryRun`（JSON 解析失敗・非オブジェクト時は `false`） |
| `result` | `string` | 結果コード（[2.5](#25-result-一覧と副作用)） |
| `eventId` | `string \| null` | 一致または作成されたイベント ID（`EV-xxx`） |
| `discordChannelId` | `string \| null` | 作成または共有された個別チャンネル ID（未作成・`none`・既存一致時は `null`） |
| `createdEvent` | `boolean` | イベントを新規作成したか（`dryRun: true` 時は常に `false`） |
| `wouldCreateEvent` | `boolean` | `dryRun: true` かつ新規イベント作成予定のとき `true` |
| `candidateEventIds` | `string[]` | 曖昧一致時の候補イベント ID 一覧（開催期間＋会場一致ありで `"create"` 続行時にも格納） |
| `addedApplicationIds` | `string[]` | 新規追加された申込 ID 一覧（`AP-xxx`） |
| `skippedApplications` | `Array<{ applyName, reason, existingId }>` | スキップ申込一覧。`reason` は `"duplicate"` / `"duplicate_in_request"` / `"update_candidate"` / `"insert_failed"` |
| `warnings` | `string[]` | 警告・エラーメッセージ一覧 |

### 2.5 `result` 一覧と副作用

| `result` | `success` | 入力条件・意味 | 副作用（登録・通知） |
| :--- | :---: | :--- | :--- |
| `application_added` | `true` | 既存イベントに一致し、未登録申込あり | 対象申込を登録し、申込通知を送信（`notify: false` 時は通知なし）。`dryRun: true` 時は副作用なし（`addedApplicationIds: []`） |
| `candidate_detected` | `true` | 新規イベント検出 かつ `newEventPolicy: "require_approval"` | なし |
| `event_created` | `true` | 新規イベントと対象申込を登録（全件成功） | イベント・カレンダー予定・個別チャンネル（設定に従う）・対象申込を登録。カレンダー登録通知・申込通知を送信（`notify: false` 時は通知なし）。`dryRun: true` 時は副作用なし（`createdEvent: false`, `wouldCreateEvent: true`） |
| `partial_success` | `true` / `false` | 既存経路: 一部申込が登録成功し一部失敗（`success: true`）<br>新規経路: イベント作成成功後、申込が一部失敗（`success: true`）または全件失敗（`success: false`） | 成功分のみ登録・通知。失敗申込は `skippedApplications` に `reason: "insert_failed"` で出力 |
| `duplicate` | `true` | 既存イベントに一致し、追加対象申込が 0 件 | なし（すべて `skippedApplications` へ出力） |
| `ambiguous` | `false` | 既存イベント候補が複数または曖昧で自動判定不可 | なし（候補 ID を `candidateEventIds` に出力） |
| `skipped` | `true` | 新規イベント検出 かつ `newEventPolicy: "skip"` | なし |
| `validation_error` | `false` | JSON 解析失敗、フィールド制約違反、共有元不備 | なし |
| `unauthorized` | `false` | トークン未指定・不一致、サーバー側未設定 | なし |
| `lock_timeout` | `false` | 直列化の待機上限（30 秒）超過 | なし（再試行が必要） |
| `internal_error` | `false` | 新規イベント保存失敗、既存経路で全申込保存失敗、または予期しない例外 | 失敗時点までに完了した副作用以外の追加変更なし |

### 2.6 重複・曖昧判定の入出力対応

#### イベント入力に対する結果

| 入力と既存イベントの関係 | `result`（`dryRun: false`） | `result`（`dryRun: true`） | 備考 |
| :--- | :--- | :--- | :--- |
| 名前・開始日が一致する 1 件（会場の明確な不一致なし） | 既存イベント経路（`application_added` / `duplicate` / `partial_success` / `internal_error`） | 既存イベント経路（副作用なし） | `eventId` に一致 ID を返却 |
| 名前・開始日一致が複数、または会場が明確に不一致 | `ambiguous` | `ambiguous` | `candidateEventIds` を返却 |
| 名前一致・会場の明確な不一致なし・開催日重複または開始日差 3 日以内 | `ambiguous` | `ambiguous` | `candidateEventIds` を返却 |
| 名前不一致・会場一致（両方非空）・開催期間重複 | `newEventPolicy: "create"` 時のみ新規登録続行（`candidateEventIds` と `warnings` に記録）。それ以外は `ambiguous` | `ambiguous` | 確認・承認用の候補返却 |
| いずれにも該当しない | `newEventPolicy` に従う（`candidate_detected` / `event_created` / `skipped`） | 同左（`createdEvent: false`） | 新規イベント扱い |

#### 申込入力に対するスキップ理由（`skippedApplications[].reason`）

| 入力条件 | `reason` | `existingId` | `warnings` |
| :--- | :--- | :--- | :--- |
| 同一リクエスト内で受付名・4 日時・申込方法が完全一致 | `duplicate_in_request` | `null` | なし |
| 同一リクエスト内で URL 集合・申込期間・当落・入金締切が一致 | `duplicate_in_request` | `null` | 受付名が異なる場合のみ記録 |
| 同一リクエスト内で URL 集合・申込期間が一致し、当落または入金締切が異なる | `update_candidate` | `null` | あり |
| 既存申込と受付名・4 日時・申込方法が完全一致 | `duplicate` | 既存 ID | なし |
| 既存申込と URL 集合・申込期間・当落・入金締切が一致 | `duplicate` | 既存 ID | 受付名が異なる場合のみ記録 |
| 既存申込と URL 集合・申込期間が一致し、当落または入金締切が異なる | `update_candidate` | 既存 ID | あり |
| 同一イベント内で受付名が一致し、日時または申込方法が異なる | `update_candidate` | 既存 ID | あり |
| 保存処理に失敗 | `insert_failed` | `null` | あり |

### 2.7 `dryRun: true` の振る舞い

- データストア・Google カレンダー・Discord を一切変更しません。
- 認証・入力検証・共有元検証・重複判定・曖昧判定は本番と同様に実行します。
- 開催期間＋会場一致の候補がある場合は、`newEventPolicy: "create"` でも `result: "ambiguous"` を返します。
- 新規イベント作成予定時は `result: "event_created"`, `createdEvent: false`, `wouldCreateEvent: true` を返します。
- 既存イベント一致かつ追加対象あり時は `result: "application_added"`, `createdEvent: false`, `addedApplicationIds: []` を返します。

---

## 3. Webアプリ RPC API

Webアプリ画面からサーバーへ呼び出す公開インターフェース一覧です。

| 関数名 | 入力 | 正常時出力 | エラー時出力 | 副作用・通知 |
| :--- | :--- | :--- | :--- | :--- |
| `doGet(e)` | HTTP GET リクエスト | 初期データ埋込済み HTML | エラー HTML | なし（最新データ読取のみ） |
| `doPost(e)` | HTTP POST リクエスト | [外部取込 API](#2-外部取込-api-upserteventapplications) の JSON 応答 | 同左（`success: false`） | [2.5](#25-result-一覧と副作用) に従う |
| `getAppData()` | なし | `{ success: true, events: EventDto[], applications: ApplicationDto[], brands: string[], updatedAt: string }` | `{ success: false, error: string, events: [], applications: [], brands: [], updatedAt: string }` | なし（`updatedAt` は `yyyy-MM-dd HH:mm:ss`） |
| `createEvent(data)` | `{ brand, eventName, startDate, endDate, location, description, discordChannel }` | `{ success: true, eventId: string, discordChannelId: string \| null }` | `{ success: false, error: string }`（必須欠落・`discordChannel` 不備・共有元不備・保存失敗時） | イベント保存 → カレンダー予定作成・ID 保存・カレンダー通知 → 個別チャンネル処理（`create` / `none` / `share`） |
| `updateEvent(data)` | `{ id, brand, eventName, startDate, endDate, location, description }` | `{ success: true, calendarSync: 'updated' \| 'recreated' \| 'failed', calendarEventId: string \| null }` | `{ success: false, error: string }`（`id` 未指定・対象なし・保存失敗時） | イベント更新、紐付く申込のブランド・イベント名同期、カレンダー予定更新（未登録・削除済み時は再作成して ID 保存）。カレンダー同期失敗でも `success: true`（`calendarSync: 'failed'`） |
| `createApplication(data)` | `{ eventId, brand, eventName, applyName, startDatetime, endDatetime, resultDatetime, payEndDatetime, method }` | `{ success: true, applyId: string }` | `{ success: false, error: string }`（`applyName` 未指定・保存失敗時） | 申込保存、申込通知送信 |
| `updateApplication(data)` | `{ id, eventId, applyName, startDatetime, endDatetime, resultDatetime, payEndDatetime, method }` | `{ success: true }` | `{ success: false, error: string }`（`id` 未指定・対象なし・保存失敗時） | 申込更新（ステータス計算列は維持） |
