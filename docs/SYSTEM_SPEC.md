# システム構造 & データ仕様書 (`docs/SYSTEM_SPEC.md`)

本ドキュメントは、`discord-notifier` システムのデータエンティティ、Webアプリ API、外部取込 API、定期通知バッチ、トリガー、および Discord 通知仕様の**正本**です。

> 📖 **レイヤー構造・設計原則・エラー処理**: [docs/ARCHITECTURE.md](ARCHITECTURE.md)  
> 🛠️ **セットアップ・コマンド・CI/CD**: [README.md](../README.md)  
> 💡 **旧 Google フォーム連携**: 廃止済み（過去仕様・コードは [Release: legacy-form-final](https://github.com/miyagey/discord-notifier/releases/tag/legacy-form-final) を参照）

---

## 1. システム全体データフロー

本システムは **Webアプリ**（ブラウザ操作）、**外部監視エージェント**（HTTP POST 取込）、および **定期通知バッチ**（時間主導型トリガー）を入口としています。

```mermaid
flowchart TB
    subgraph InputLayer ["1. 入力 / トリガー層"]
        User["👤 ユーザー (ブラウザ)"]
        Agent["🤖 外部監視エージェント"]
        Trigger["⏰ 時間主導型トリガー (GAS)"]
    end

    subgraph ProcessLayer ["2. アプリケーション処理層"]
        WebApp["🌐 Web アプリケーション<br>閲覧 / 登録 / 更新 / 外部取込受付"]
        Batch["⚙️ 定期実行バッチ<br>締切抽出 / カレンダー同期 / 予定通知"]
    end

    subgraph ResourceLayer ["3. データストア・外部連携層"]
        GSheet["📊 Google スプレッドシート<br>イベントマスター / 申し込み管理"]
        GCal["📅 Google カレンダー<br>イベント予定の同期・取得"]
        Discord["💬 Discord チャンネル<br>申込 / 入金 / 予定通知 / 個別ch"]
    end

    User -->|"閲覧 / 登録 / 更新"| WebApp
    Agent -->|"一括取込 (HTTP POST)"| WebApp
    Trigger -->|"定期スケジュール起動"| Batch

    WebApp <-->|"データの取得・更新"| GSheet
    WebApp -->|"予定作成・更新同期"| GCal
    WebApp -->|"チャンネル3択処理 & 即時通知"| Discord

    Batch -->|"締切・未同期データの参照"| GSheet
    Batch <-->|"イベント同期・明日の予定取得"| GCal
    Batch -->|"リマインド・予定通知"| Discord
```

---

## 2. データエンティティ定義（スプレッドシート）

スプレッドシートはデータストアとして機能し、データアクセス層（`EventRepository.js`、`ApplicationRepository.js`）が列構造を隠蔽して DTO を返却します。列インデックス（0 始まり）は各ファイル内の `MASTER_COL` / `APPLY_COL` に閉じ込められています。

### 2.1 イベントエンティティ (`EventDto`)
「イベントマスター」シートで管理されるイベント基本情報です。

| 項目名 (DTO プロパティ) | 表示列名 | データ型 | 説明・仕様 |
| :--- | :--- | :--- | :--- |
| `id` | イベントID | 文字列 | `EV-001`, `EV-002` ... 形式で自動採番 |
| `brand` | ブランド名 | 文字列 | ブランド表記（例: `学マス`, `デレ`, `シャニ`） |
| `eventName` | イベント名 | 文字列 | イベントの正式名称（※外部取込 API 入力のキーは `name`） |
| `startDate` | 開始日 | 日付 | 開催開始日 (`yyyy-MM-dd`) |
| `endDate` | 終了日 | 日付 | 開催終了日 (`yyyy-MM-dd`)。単日の場合は開始日と同日 |
| `location` | 会場 | 文字列 | 開催場所・会場名 |
| `description` | イベント概要 | 文字列 | 補足説明・メモ（※外部取込 API 入力のキーは `summary`） |
| `calendarEventId` | カレンダー登録ID | 文字列 | Google カレンダー同期時の Event ID |
| `status` | ステータス | 文字列 | 計算ステータス (`開催前` / `開催期間` / `開催終了`) |
| `discordChannelId` | Discord チャンネルID | 文字列 | Discord チャンネルID（新規作成または既存イベントから共有） |

#### ステータス自動計算ルール (数式)
```excel
=IFS(
  ISBLANK(D2), "未設定",
  TODAY() < INT(D2), "開催前",
  TODAY() <= INT(IF(ISBLANK(E2), D2, E2)), "開催期間",
  TRUE, "開催終了"
)
```

---

### 2.2 申し込みエンティティ (`ApplicationDto`)
「申し込み管理」シートで管理されるチケット申し込み・抽選・入金スケジュールです。

| 項目名 (DTO プロパティ) | 表示列名 | データ型 | 説明・仕様 |
| :--- | :--- | :--- | :--- |
| `id` | 申し込みID | 文字列 | `AP-001`, `AP-002` ... 形式で自動採番 |
| `eventId` | イベントID | 文字列 | 紐付く「イベントマスター」の `id` (`EV-xxx`) |
| `brand` | ブランド名 | 文字列 | 表示用ブランド名（親イベントと同期） |
| `eventName` | イベント名 | 文字列 | 表示用イベント名（親イベントと同期） |
| `applyName` | 受付名/区分 | 文字列 | 受付区分（例: `アソビストア限定先行`, `一般先着`, `公式リセール`） |
| `startDatetime` | 申込開始日時 | 日時 | `yyyy-MM-dd HH:mm` |
| `endDatetime` | 申込締切日時 | 日時 | `yyyy-MM-dd HH:mm` |
| `method` | 申込方法 | 文字列 | チケット申込 URL または応募手順などのテキスト |
| `resultDatetime` | 当落発表日時 | 日時 | `yyyy-MM-dd HH:mm` |
| `payEndDatetime` | 入金締切日時 | 日時 | `yyyy-MM-dd HH:mm` |
| `status` | ステータス | 文字列 | 計算ステータス（`開始前` / `受付期間` / `当落待ち` / `入金期間` / `期間終了`） |
| `parentEvent` | 親イベント情報 | オブジェクト | 紐付くイベントの日程・会場・ステータスのオブジェクト |

#### ステータス自動計算ルール (数式)
```excel
=IFS(
  AND(NOT(ISBLANK(F2)), NOW() < F2), "開始前",
  AND(NOT(ISBLANK(G2)), NOW() <= G2), "受付期間",
  AND(NOT(ISBLANK(I2)), NOW() < I2), "抽選終了・当落確認前",
  AND(NOT(ISBLANK(J2)), NOW() <= J2), "当落確認・入金期間",
  TRUE, "期間終了"
)
```

---

## 3. Webアプリ仕様 (`spreadsheet/interface/WebApp.js`)

Google Apps Script の Webアプリ機能（`HtmlService`）を用いた Single Page Application (SPA) です。

### 3.1 構成とアクセス
- **エントリーポイント**: `doGet(e)` / `doPost(e)`
- **フロントエンド**: `spreadsheet/interface/index.html`（Glassmorphism UI / モバイルファースト / 単一ファイル構成）
- **公開URL**: `WEBAPP_URL`（Cloudflare 経由の短縮ドメイン等）

### 3.2 サーバー側 RPC API インターフェース

| 関数名 | 引数 | 戻り値 | 処理内容 |
| :--- | :--- | :--- | :--- |
| `doGet(e)` | `e` (イベント) | `HtmlOutput` | Webアプリ画面を返却。初期データ（`events`, `applications`, `brands`）を HTML に直接注入して高速表示 |
| `doPost(e)` | `e` (HTTP POSTイベント) | `TextOutput` (JSON) | 外部監視エージェントからの JSON リクエストを受け取り、`ImportService.handleUpsertEventApplications` へ委譲 |
| `getAppData()` | なし | `{ success, events, applications, brands, updatedAt }` | 最新のイベント・申込一覧を取得 |
| `createEvent(data)` | `{ brand, eventName, startDate, endDate, location, description, discordChannel }` | `{ success, eventId, discordChannelId }` | イベント新規登録。**シート登録 → カレンダー作成（ID書き戻し・通知） → Discord チャンネル処理**の順で実行。`discordChannel.mode` に応じて新規作成 (`create`、省略時デフォルト) / 作成しない (`none`) / 既存共有 (`share` + `shareFromEventId`) を行う |
| `updateEvent(data)` | `{ id, brand, eventName, startDate, endDate, location, description }` | `{ success, calendarSync, calendarEventId }` | イベント情報更新。申し込み管理シートのブランド名・イベント名を同期更新した上で、Google カレンダーの予定も同期（タイトル・日程・会場・概要。未登録または削除済みの場合は再作成して ID を書き戻し）。`calendarSync` は `'updated'` / `'recreated'` / `'failed'` を返却（同期失敗時もシート更新自体は成功扱い） |
| `createApplication(data)` | `{ eventId, brand, eventName, applyName, startDatetime, endDatetime, resultDatetime, payEndDatetime, method }` | `{ success, applyId }` | 申込新規登録。Discord 通知（`WEBHOOK_APPLY`）を実行 |
| `updateApplication(data)` | `{ id, eventId, applyName, startDatetime, endDatetime, resultDatetime, payEndDatetime, method }` | `{ success }` | 申込情報更新（数式列は維持） |

### 3.3 フロントエンド表示・アーカイブ仕様 (`spreadsheet/interface/index.html`)

- **ファーストビューとアーカイブの分離**:
  - イベント終了（または申込締切）から 90 日以上経過した過去データは、ファーストビュー（通常タブ）の一覧から自動除外して一覧性を維持。
  - 「📦 アーカイブ」タブを選択することで、開催年（YYYY）ごとにグループ化されたアコーディオン形式で過去イベント・申込を閲覧可能（最新年は初期展開）。
- **カードの視認性向上と URL 短縮**:
  - 長大な URL（トラッキングパラメータ付き等）は 35 文字程度に短縮し、`https://...` の外部リンクタグとして表示。
  - 概要（`description`）は 3 行までの省略表示とし、クリックで全文展開可能。
- **新規登録フォームの選択肢最適化**:
  - チケット新規登録モーダル（`openTicketFormModal`）では、アーカイブ済みおよび終了済みのイベントを候補から除外。
- **イベント新規登録・編集フォームの連携表示**:
  - 新規登録フォームでは、Discord チャンネルの扱いを **新規作成 / 作成しない / 既存と共有** の 3 択（デフォルト: 新規作成）から選択可能。
  - 「既存と共有」選択時のみ共有元イベント選択欄を表示し、Discord チャンネル付きのイベントのみを「`【ブランド】イベント名（開催日）`」形式（開催日の近い順）で列挙。
  - 新規登録・編集フォームともに「保存すると」欄で保存時の動作（登録／更新・カレンダー同期・Discord チャンネルの扱い、編集時は Discord チャンネル名が変更されないこと）を表示。
  - 編集保存後はカレンダー同期結果（同期完了・再作成・同期失敗）をトーストで通知。

### 3.4 外部取込 API 仕様 (`doPost` / `spreadsheet/application/ImportService.js`)

外部の監視エージェントから JSON リクエストでイベント・申込を一括登録する HTTP POST エンドポイントです（ハイブリッド方式）。

- **エンドポイント**: `POST https://script.google.com/macros/s/<デプロイID>/exec?token=<token>`
- **認証**: クエリパラメータ `token`（`e.parameter.token`）のみを Script Properties の `IMPORT_API_TOKEN`（最優先）と照合。JSON 本文の `token` は使用せず無視する。未設定時または不一致時は副作用なしで `unauthorized` を返却（トークンおよびクエリ付き URL はログ・シート・レスポンスに出力しない）。
- **サポートアクション**: `action: "upsertEventApplications"`
- **入力検証・安全性**:
  - `event.name`（必須・記号のみ不可・200 文字以内）、`event.brand` / `event.location`（文字列・100 文字以内）、`event.summary`（文字列・2000 文字以内）、`event.startDate` (`yyyy-MM-dd`)、`event.endDate` (`yyyy-MM-dd`、空なら `startDate` と同日、`startDate` 以降)。
  - `applications`（最大 50 件）の各項目：`applyName`（必須・記号のみ不可・200 文字以内）、各種日時 (`yyyy-MM-dd HH:mm` かつ前後関係整合)、`method`（空欄、単一 `http(s)://` URL、ラベル付き URL を含む複数行テキスト、または応募手順テキスト。1000 文字以内・制御文字/危険スキーム不可・含む `http(s)://` URL 形式を検証）。
  - 不正時は副作用なしで `validation_error` を返却。またシートへ書き込む文字列は数式インジェクション対策（先頭 `=`, `+`, `-`, `@` 等への `'` 付与）を実施。
- **排他制御**: `dryRun: false` の場合、`LockService.getScriptLock()` により登録処理全体を直列化し、`EV-xxx` / `AP-xxx` の採番競合を防止（タイムアウト時は `lock_timeout` を返却）。
- **重複判定（自然キー）**:
  - **イベント**: 正規化イベント名（全角/半角・空白・記号揺れ吸収、Day1/Day2 等の数値は維持）+ `startDate` の一致を第一候補とする。同名・同日でも会場が明確に異なる場合、複数候補がある場合、または会場一致・空欄で近接日付（±3 日以内または重複）の既存イベントがある場合は自動登録せず `ambiguous` と `candidateEventIds` を返却。また名前が一致しなくても、会場が非空で正規化一致し、かつ開催期間が重なる既存イベントがある場合は `ambiguous` と `candidateEventIds` を返却する（`require_approval` / `dryRun` / `skip` 段階でブロック。承認後の `newEventPolicy: "create"` かつ `dryRun: false` では登録を続行し、候補 ID を `candidateEventIds` と `warnings` に記録）。
  - **申込**: `eventId` + 正規化受付名 + 全 4 日時 + 正規化 `method` の完全一致、または同一イベント内で `method` から抽出した URL 集合（行単位抽出・順序非依存・末尾スラッシュ吸収・URL なし時は対象外）と `startDatetime` / `endDatetime` / `resultDatetime` / `payEndDatetime` が一致する場合は受付名が異なっても `duplicate` として既存 ID を返却（受付名が異なる場合は `warnings` に記録。新規イベント経路のリクエスト内重複も含む）。URL 集合と申込期間（開始・締切）が一致し当落発表・入金締切のみ異なる場合、または同一受付名で日時/URL が異なる場合は更新候補（`update_candidate`）として `warnings` に出力し自動追加をスキップ。
- **ハイブリッド登録フロー (`options.newEventPolicy` / `options.discordChannel`)**:
  - `options.discordChannel`: `{ mode: "create" | "none" | "share", shareFromEventId?: string }`（省略時・`mode` 省略時は `"create"`）。
    - `"create"`: 新規イベント登録後に Discord テキストチャンネルを作成し ID を書き戻す。
    - `"none"`: Discord チャンネルを作成しない（レスポンスの `discordChannelId` は `null`）。
    - `"share"`: `shareFromEventId` の指定が必須。既存イベントの Discord チャンネル ID を新規イベント行へ書き込み、チャンネルは新規作成せずカレンダー予定は通常どおり作成する（レスポンスの `discordChannelId` に共有した ID を返却）。
    - 不正な `mode`、`share` 時の `shareFromEventId` 欠落、存在しない共有元、共有元に Discord チャンネル ID がない場合は、登録前に `validation_error` を返却（`dryRun: true` でも同一判定）。
  - **既存イベント一致時**: 未登録の申込のみ自動追加（`application_added`）。すべて重複時は `duplicate`。一部申込の登録失敗時は `partial_success`、全件失敗時は `internal_error`（失敗申込は `skippedApplications` に `insert_failed` として記録）。
  - **新規イベント時**:
    - `require_approval`（デフォルト）: 登録せず `candidate_detected` を返却（承認後に `create` で再送）。
    - `create`: 二重化防止のため先に `EventRepository` へイベント挿入を実行し（失敗時は外部リソースを作らず `internal_error`）、成功後に `CalendarClient`（予定作成・ID 書き戻し・通知）、`DiscordClient`（`options.discordChannel.mode` に応じたチャンネル作成・共有・スキップ）、申込登録を一貫実行。外部 API の `null` / `false` 返却時は `warnings` へ記録。申込一部または全件失敗時は `partial_success` を返却。
    - `skip`: 登録せず `skipped` を返却。
- **`dryRun: true`**: シート・Discord・カレンダーを一切変更せず、判定結果のみを返却（新規イベント作成予定時は `createdEvent: false`, `wouldCreateEvent: true`）。
- **レスポンス `discordChannelId`**: 作成または共有された Discord チャンネル ID（`none` 時や未作成時は `null`）。
- **レスポンス `result` 一覧**: `application_added` / `candidate_detected` / `event_created` / `partial_success` / `duplicate` / `ambiguous` / `skipped` / `validation_error` / `unauthorized` / `lock_timeout` / `internal_error`

---

## 4. 定期通知バッチ & トリガー仕様 (`spreadsheet/interface/NotificationBatch.js`)

GAS エディタの「トリガー」（時間主導型）から定期実行されるバッチ処理群です。

### 4.1 バッチジョブ / トリガー一覧

| 関数名 | 実行頻度 / 推奨タイミング | 抽出条件 | 通知先 Webhook | 対象なし時の挙動（サービス層内部判定） |
| :--- | :--- | :--- | :--- | :--- |
| `remindEndDate` | 毎日 午前 (08:00〜09:00) | ① 本日締切の通常申込（先着・リセール除く、締切時刻考慮）<br>② 翌日開始の先着受付<br>③ 現在受付期間中のリセール | `WEBHOOK_APPLY` | 通常申込なし時は「本日締切のチケット申込はありません」と案内通知。<br>先着・リセールは対象なし時は通知をスキップ |
| `remindPaymentEndDate` | 毎日 午前 (08:00〜09:00) | 本日入金締切のチケット（締切時刻考慮） | `WEBHOOK_PAYMENT` | **対象なし時は通知を送信せず、ログ出力のみで終了** |
| `registerEventsToCalendar` | 1時間おき推奨 | カレンダー未登録（`calendarEventId` が空）かつ開始日が入っているイベント | `WEBHOOK_CALENDAR` | 対象なし時はログ出力のみで終了。<br>登録成功時はカレンダー ID を更新し一括で Discord 通知 |
| `notifyTomorrowEvents` | 毎日 夕方〜夜 (20:00〜21:00) | Google カレンダーの翌日終日・時間指定イベント | `WEBHOOK_CALENDAR` | 予定なし時は「明日の予定はありません」と通知 |

### 4.2 Google カレンダー登録・メンテナンス仕様
- **登録タイトル形式**: Webアプリ (`createEvent`) および定期バッチ (`registerEventsToCalendar`) から Google カレンダーへ新規登録される予定タイトルは、`【ブランド名】イベント名(システム登録)` 形式で登録されます（末尾に `(システム登録)` を自動付与、二重付与は防止）。
- **既存予定メンテナンス (`spreadsheet/shared/Maintenance.js`)**:
  - `migrateCalendarEventTitles()`: スプレッドシート上にカレンダー ID が登録されている全イベントを対象に、Google カレンダー上の予定タイトル末尾に `(システム登録)` が未付与のもののみ追記更新する手動実行用スクリプトです（冪等性を持ち、付与済みの予定や見つからない予定は安全にスキップします）。

---

## 5. Discord 通知仕様

### 5.1 チャンネル別の通知送信・フッター要件

| チャンネル / Webhook | 送信トリガー | フッター有無 | 備考 |
| :--- | :--- | :--- | :--- |
| `WEBHOOK_APPLY` | 申込締切リマインド（通常） | **あり** (Webアプリ URL 案内) | 対象 0 件時も案内通知 |
| `WEBHOOK_APPLY` | 翌日先着リマインド / リセールリマインド | **なし** | 該当がある場合のみ送信 |
| `WEBHOOK_APPLY` | Webアプリ・外部取込 API からの新規申込登録 | **なし** | 即時通知（`notify: false` 時はスキップ） |
| `WEBHOOK_PAYMENT` | 本日入金締切リマインド | **なし** | **対象 0 件時は送信せずスキップ** |
| `WEBHOOK_CALENDAR` | Google カレンダー同期完了通知 | **なし** | バッチ / Webアプリ / 外部取込 API 共通 |
| `WEBHOOK_CALENDAR` | 明日の予定一覧通知 | **なし** | 予定サマリー |

### 5.2 Embed 通知カード仕様

全通知（申込リマインド・新規申込登録・カレンダー新規登録・明日の予定一覧）は Discord Embed カード形式で送信されます（対象 0 件時のテキスト案内を除く）。

- **申込系 Embed (`DiscordFormatter.formatRemindEmbed`)**:
  - **タイトル**: `📅 【ブランド】イベント名`（申込方法が単一行 URL の場合は `embed.url` に設定されタイトル自体がリンク化）
  - **フィールド**: `受付区分`、時間項目（`締切時刻` / `開始日時` / `締切日時` / `入金締切`、または新規登録時は `申込締切`・`入金締切`）、`申込方法`（単一行 URL 時は `[チケットページを開く](<URL>)`）
- **カレンダー・予定系 Embed (`DiscordFormatter.formatCalendarEventEmbed`)**:
  - **タイトル**: `📅 【ブランド】イベント名`
  - **フィールド**: `期間`（日付範囲または時間帯）、`会場`、`概要`（Google カレンダーの HTML タグを自動除去・整形）
  - **URL・OGP 画像展開**: `概要`（`description`）内に URL が含まれる場合、最初の URL を `embed.url` に設定してタイトルをリンク化し、遷移先ページの `og:image`（または `twitter:image`）を取得できた場合は `embed.image` にバナー展開します。
