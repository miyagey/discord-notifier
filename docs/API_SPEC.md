# API インターフェース仕様書 (`docs/API_SPEC.md`)

本ドキュメントは、`discord-notifier` が外部監視エージェントおよび Webアプリフロントエンド向けに公開する API インターフェース仕様の**正本**です。API 利用者が参照すべき入出力契約・認証・エラー形式をまとめます。

> 📖 **内部設計（重複判定・検証・排他制御・登録フロー本体）**: [docs/design/API_DESIGN.md](design/API_DESIGN.md)  
> 📊 **データエンティティ・Discord 通知仕様**: [docs/SYSTEM_SPEC.md](SYSTEM_SPEC.md)  
> 🖥️ **Webアプリ画面・RPC 呼び出し側設計**: [docs/design/WEBAPP_DESIGN.md](design/WEBAPP_DESIGN.md)  
> 🏗️ **全体レイヤー構造**: [docs/ARCHITECTURE.md](ARCHITECTURE.md)

---

## 1. 共通仕様（外部取込 API）

### 1.1 エンドポイントと HTTP 形式

| 項目 | 仕様 |
| :--- | :--- |
| **HTTP メソッド** | `POST` |
| **エンドポイント** | `https://script.google.com/macros/s/<DEPLOYMENT_ID>/exec?token=<TOKEN>` |
| **リクエスト `Content-Type`** | `application/json`（`e.postData.contents` を `JSON.parse`） |
| **レスポンス `Content-Type`** | `application/json`（`ContentService.MimeType.JSON`） |
| **対応アクション** | `action: "upsertEventApplications"` |

> ※ `<DEPLOYMENT_ID>` および `<TOKEN>` はデプロイ環境ごとのプレースホルダです。実際の値はドキュメント・リポジトリに含めず、スクリプトプロパティ等で管理します。

### 1.2 認証

- 認証は **URL クエリパラメータ `token`（`e.parameter.token`）のみ** で行います。
- **JSON リクエスト本文内の `token` フィールドは使用せず無視します。**
- サーバー側では Script Properties の `IMPORT_API_TOKEN`（最優先。未設定時のみローカル設定 `CONFIG.IMPORT_API_TOKEN` を参照）と完全一致で照合します。
- `IMPORT_API_TOKEN` が未設定、クエリパラメータが空、または不一致の場合は、シート・カレンダー・Discord への副作用なしで `result: "unauthorized"` を返却します。
- トークン値およびクエリパラメータ付き URL は、ログ・スプレッドシート・レスポンスへ出力しません。

### 1.3 エラーレスポンス形式

外部取込 API (`doPost`) は、正常・異常を問わず常に統一 JSON 構造（`UpsertEventApplicationsResponse`）を返却します。エラー時は `success: false`、`result` に原因コード、`warnings` にメッセージ配列が格納されます。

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

### 1.4 互換性方針

- 後方互換用のエイリアスメソッド、旧キー名への自動読み替え、旧仕様向けフォールバック分岐は原則として残しません。
- API 契約を変更する場合は、利用側（外部監視エージェント・フロントエンド）と同時更新します。

---

## 2. 外部取込 API (`upsertEventApplications`)

外部監視エージェントからイベントおよび申込情報（最大 50 件）を一括で登録・判定する HTTP POST エンドポイントです（`doPost` → `ImportService.handleUpsertEventApplications`）。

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

### 2.2 リクエストフィールド一覧

型定義の正本は [`src/shared/Types.js`](../src/shared/Types.js)（`UpsertEventApplicationsRequest` / `ImportEventInput` / `ImportApplicationInput`）です。

#### トップレベル

| フィールド | 型 | 必須 | 制約・デフォルト |
| :--- | :--- | :---: | :--- |
| `action` | `string` | 必須 | `"upsertEventApplications"` 固定 |
| `dryRun` | `boolean` | 任意 | 省略時 `false`。`true` の場合は副作用を起こさず判定結果のみ返却 |
| `event` | `object` | 必須 | イベント情報オブジェクト（下表） |
| `applications` | `array` | 任意 | 最大 50 件（`IMPORT_MAX_APPLICATIONS`）。省略時は空配列扱い |
| `options` | `object` | 任意 | 実行オプション（[2.3](#23-options-仕様) 参照） |

#### `event` (`ImportEventInput`)

> ※ スプレッドシート / `EventDto` とは異なり、外部取込 API 入力のキーは `name`（DTO: `eventName`）および `summary`（DTO: `description`）です。

| フィールド | 型 | 必須 | 制約 |
| :--- | :--- | :---: | :--- |
| `event.brand` | `string` | 任意 | 100 文字以内。`null` / 省略時は空文字扱い |
| `event.name` | `string` | 必須 | 空白のみ不可・記号のみ不可（正規化後に空文字不可）・200 文字以内 |
| `event.startDate` | `string` | 必須 | `yyyy-MM-dd` 形式の実在する日付 |
| `event.endDate` | `string` | 任意 | `yyyy-MM-dd` 形式の実在する日付。省略・`null`・空文字時は `startDate` と同日。`startDate` 以降であること |
| `event.location` | `string` | 任意 | 100 文字以内。`null` / 省略時は空文字扱い |
| `event.summary` | `string` | 任意 | 2000 文字以内。`null` / 省略時は空文字扱い（公式特設サイト URL + 開場・開演時刻等） |

#### `applications[]` (`ImportApplicationInput`)

| フィールド | 型 | 必須 | 制約 |
| :--- | :--- | :---: | :--- |
| `applyName` | `string` | 必須 | 空白のみ不可・記号のみ不可（正規化後に空文字不可）・200 文字以内 |
| `startDatetime` | `string` | 任意 | `yyyy-MM-dd HH:mm` 形式の実在する日時（空文字・`null`・省略可） |
| `endDatetime` | `string` | 任意 | 同上。`startDatetime` 指定時は `startDatetime` 以降 |
| `resultDatetime` | `string` | 任意 | 同上。`endDatetime` 指定時は `endDatetime` 以降 |
| `payEndDatetime` | `string` | 任意 | 同上。`resultDatetime` および `endDatetime` 指定時はそれぞれ以降 |
| `method` | `string` | 任意 | 空欄、単一 `http(s)://` URL、ラベル付き URL を含む複数行テキスト、または応募手順テキスト。1000 文字以内。改行（`\r`, `\n`）以外の制御文字不可。`javascript:` / `data:` / `vbscript:` / `file:` スキーム不可。含む `http(s)://` URL の形式を検証 |

> ※ 不正入力時は副作用なしで `result: "validation_error"` を返却します。入力検証の詳細および数式インジェクション対策は [docs/design/API_DESIGN.md](design/API_DESIGN.md) を参照してください。

### 2.3 `options` 仕様

| フィールド | 型 | 既定値 | 指定可能値・動作 |
| :--- | :--- | :--- | :--- |
| `options.newEventPolicy` | `string` | `"require_approval"` | 新規イベント検出時の動作ポリシー（下表） |
| `options.discordChannel` | `object` | `{ mode: "create" }` | 新規イベント登録時の Discord チャンネルの扱い（下表） |
| `options.notify` | `boolean` | `true` | `true`: 登録時に Discord 通知を送信 / `false`: 通知をスキップ |

#### `options.newEventPolicy`

| 値 | 動作 |
| :--- | :--- |
| `"require_approval"` | 新規イベントを登録せず `result: "candidate_detected"` を返却（承認後に `"create"` で再送） |
| `"create"` | 新規イベント・カレンダー予定・Discord チャンネル（`discordChannel` 設定に従う）・申込を一貫登録 |
| `"skip"` | 新規イベントを登録せず `result: "skipped"` を返却 |

#### `options.discordChannel` (`DiscordChannelOption`)

| フィールド | 型 | 必須条件 | 説明 |
| :--- | :--- | :--- | :--- |
| `mode` | `'create' \| 'none' \| 'share'` | 任意（省略時 `'create'`） | `'create'`: 新規イベント登録後に Discord テキストチャンネルを作成し ID を書き戻す<br>`'none'`: Discord チャンネルを作成しない（レスポンスの `discordChannelId` は `null`）<br>`'share'`: 既存イベントの Discord チャンネル ID を新規イベント行へ書き込み、チャンネルは新規作成せずカレンダー予定は通常どおり作成する（レスポンスの `discordChannelId` に共有した ID を返却） |
| `shareFromEventId` | `string` | `mode: "share"` 時必須 | 共有元イベント ID（例: `"EV-025"`） |

- 不正な `mode`、`share` 時の `shareFromEventId` 欠落、存在しない共有元イベント、共有元イベントに `discordChannelId` が未設定の場合は、登録前に `result: "validation_error"` を返却します（`dryRun: true` でも同一判定）。
- 既存イベントに一致した場合は新規チャンネル処理を行わないため、レスポンスの `discordChannelId` は `null` になります。

### 2.4 レスポンス JSON 例

新規イベントと申込 1 件を正常登録した場合（`result: "event_created"`）：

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

#### レスポンスフィールド一覧 (`UpsertEventApplicationsResponse`)

| フィールド | 型 | 説明 |
| :--- | :--- | :--- |
| `success` | `boolean` | 処理成否 |
| `dryRun` | `boolean` | リクエストの `dryRun` フラグ（ボディ解析エラー・非オブジェクト時は `false`） |
| `result` | `string` | 判定・処理結果コード（[2.5](#25-result-一覧と意味) 参照） |
| `eventId` | `string \| null` | 一致または作成されたイベント ID（`EV-xxx`） |
| `discordChannelId` | `string \| null` | 作成または共有された Discord チャンネル ID（`none` 時や未作成時は `null`） |
| `createdEvent` | `boolean` | イベントを実際に新規作成したかどうか（`dryRun: true` 時は常に `false`） |
| `wouldCreateEvent` | `boolean` | `dryRun: true` かつ `newEventPolicy: "create"` 時に新規イベント作成予定かどうか |
| `candidateEventIds` | `string[]` | `ambiguous` 時（および開催期間＋会場一致候補ありで `newEventPolicy: "create"` 続行時）に候補となったイベント ID 一覧 |
| `addedApplicationIds` | `string[]` | 新規追加された申込 ID 一覧（`AP-xxx`） |
| `skippedApplications` | `Array<{ applyName: string, reason: string, existingId: string \| null }>` | スキップされた申込情報一覧。`reason` は `"duplicate"` / `"duplicate_in_request"` / `"update_candidate"` / `"insert_failed"` |
| `warnings` | `string[]` | 警告・エラーメッセージ一覧 |

### 2.5 `result` 一覧と意味

| `result` | `success` | 発生条件・意味 |
| :--- | :---: | :--- |
| `application_added` | `true` | 既存イベントに一致し、未登録の申込を追加（`dryRun: true` 時は追加予定のみ判定し `addedApplicationIds: []`） |
| `candidate_detected` | `true` | 新規イベント検出かつ `newEventPolicy: "require_approval"` のため未登録で返却 |
| `event_created` | `true` | 新規イベントと対象申込（重複なし・全件成功）を登録（`dryRun: true` 時は `createdEvent: false`, `wouldCreateEvent: true`） |
| `partial_success` | `true` / `false` | **既存イベント経路**: 一部申込が登録成功し一部が失敗（`success: true`）。<br>**新規イベント経路**: イベント作成は成功したが、一部または全件の申込登録が失敗（1 件以上成功時は `success: true`、0 件成功時は `success: false`）。失敗申込は `skippedApplications` に `reason: "insert_failed"` で記録 |
| `duplicate` | `true` | 既存イベントに一致し、追加対象となる申込が 0 件（すべて重複または更新候補としてスキップ） |
| `ambiguous` | `false` | 既存イベントの候補が複数または曖昧なため自動判定不可。`candidateEventIds` を参照（判定ルール詳細は [docs/design/API_DESIGN.md](design/API_DESIGN.md)） |
| `skipped` | `true` | 新規イベント検出かつ `newEventPolicy: "skip"` のため未登録で返却 |
| `validation_error` | `false` | JSON 解析失敗、リクエスト形式・項目制約・`discordChannel` 共有元の検証エラー（副作用なし） |
| `unauthorized` | `false` | クエリパラメータ `token` 未指定・不一致、または `IMPORT_API_TOKEN` 未設定（副作用なし） |
| `lock_timeout` | `false` | `LockService` 排他ロック取得がタイムアウト（30 秒）。時間をおいて再試行が必要 |
| `internal_error` | `false` | 新規イベントのシート挿入失敗、既存イベント経路で全件の申込挿入が失敗、または `doPost` での予期しないサーバー内部例外 |

### 2.6 `dryRun: true` の扱い

- スプレッドシート・Google カレンダー・Discord を**一切変更しません**。
- `LockService` による排他ロックも取得しません。
- 認証・入力検証・`options.discordChannel` の共有元解決・イベント重複判定・申込重複判定は本番実行と同様に実行します。
- 新規イベント作成予定時（`newEventPolicy: "create"`）は `result: "event_created"`, `createdEvent: false`, `wouldCreateEvent: true` を返却します。
- 既存イベント一致かつ追加対象申込あり時は `result: "application_added"`, `createdEvent: false`, `addedApplicationIds: []` を返却し、スキップ対象は `skippedApplications` と `warnings` に出力します。
- 開催期間＋会場一致による `ambiguous` 候補がある場合は、`newEventPolicy: "create"` であっても `dryRun: true` の段階では登録続行せず `result: "ambiguous"` を返却します。

---

## 3. Webアプリ RPC API (`src/interface/WebApp.js`)

Google Apps Script Webアプリ（`HtmlService`）のフロントエンドから `google.script.run` 経由で呼び出すサーバー関数群です。

| 関数名 | 引数 | 正常時戻り値 | エラー時戻り値 | 処理内容 |
| :--- | :--- | :--- | :--- | :--- |
| `doGet(e)` | `e` (HTTP GET イベント) | `HtmlOutput`（初期データ注入済み） | エラー HTML (`<h3>エラーが発生しました</h3>...`) | Webアプリ画面を返却。`getAppData()` の結果を `initialData` としてテンプレートに注入 |
| `doPost(e)` | `e` (HTTP POST イベント) | `TextOutput` (`UpsertEventApplicationsResponse` JSON) | `TextOutput`（`success: false`, `result: "validation_error" \| "unauthorized" \| "internal_error"` 等） | 外部取込 API の入口。`ImportService.handleUpsertEventApplications` へ委譲 |
| `getAppData()` | なし | `{ success: true, events: EventDto[], applications: ApplicationDto[], brands: string[], updatedAt: string }` | `{ success: false, error: string, events: [], applications: [], brands: [], updatedAt: string }` | 最新のイベント・申込一覧とブランド一覧、更新日時（`yyyy-MM-dd HH:mm:ss`）を取得 |
| `createEvent(data)` | `{ brand, eventName, startDate, endDate, location, description, discordChannel }` | `{ success: true, eventId: string, discordChannelId: string \| null }` | `{ success: false, error: string }`（必須項目欠落・`discordChannel` 検証失敗・共有元不備・シート書込失敗時） | イベント新規登録。**シート登録 → カレンダー作成（ID 書き戻し・通知） → Discord チャンネル処理**の順で実行。`discordChannel.mode` は `create`（省略時既定）/ `none` / `share`（`shareFromEventId` 必須） |
| `updateEvent(data)` | `{ id, brand, eventName, startDate, endDate, location, description }` | `{ success: true, calendarSync: 'updated' \| 'recreated' \| 'failed', calendarEventId: string \| null }` | `{ success: false, error: string }`（`id` 未指定・対象行なし・シート更新失敗時） | イベント情報更新。申し込み管理シートのブランド名・イベント名を同期更新し、Google カレンダー予定も同期（未登録または削除済みの場合は再作成して ID を書き戻し）。**カレンダー同期失敗時もシート更新自体は `success: true` 扱い（`calendarSync: 'failed'`）** |
| `createApplication(data)` | `{ eventId, brand, eventName, applyName, startDatetime, endDatetime, resultDatetime, payEndDatetime, method }` | `{ success: true, applyId: string }` | `{ success: false, error: string }`（`applyName` 未指定・シート書込失敗時） | 申込新規登録。Discord 通知（`WEBHOOK_APPLY`）を実行 |
| `updateApplication(data)` | `{ id, eventId, applyName, startDatetime, endDatetime, resultDatetime, payEndDatetime, method }` | `{ success: true }` | `{ success: false, error: string }`（`id` 未指定・対象行なし・シート更新失敗時） | 申込情報更新（ステータス数式列は維持） |

> ※ `createEvent` / `updateEvent` / `createApplication` の登録・更新処理本体は `EventRegistrationService` に集約されています。内部フローと警告処理は [docs/design/API_DESIGN.md](design/API_DESIGN.md) を参照してください。
