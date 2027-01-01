# システム構造 & データ仕様書 (`docs/SYSTEM_SPEC.md`)

本ドキュメントは、`discord-notifier` システムの全体データフロー、データエンティティ（スプレッドシート / DTO / 数式）、および全機能共通の Discord 通知仕様の**正本**です。機能別仕様・詳細設計は以下の各正本を参照してください。

> 🔌 **API インターフェース仕様（外部取込 API / Webアプリ RPC）**: [docs/API_SPEC.md](API_SPEC.md)  
> ⚙️ **機能別詳細設計**: [API・登録フロー](design/API_DESIGN.md) / [定期バッチ・メンテナンス](design/BATCH_DESIGN.md) / [Webアプリ画面](design/WEBAPP_DESIGN.md)  
> 🏗️ **レイヤー構造・設計原則・エラー処理**: [docs/ARCHITECTURE.md](ARCHITECTURE.md)  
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

## 3. Webアプリ & 外部取込 API 仕様（概要）

- **Webアプリ (`doGet` / `src/interface/index.html`)**: GAS の `HtmlService` を用いた単一ファイル構成の SPA です。イベント・申込の閲覧／登録／更新／90 日アーカイブ分離、新規イベント登録時の Discord チャンネル 3 択（新規作成 / 作成しない / 既存と共有）、編集時のカレンダー自動同期に対応します。
- **外部取込 API (`doPost` / `src/application/ImportService.js`)**: 外部監視エージェントから JSON でイベント・申込を一括登録する HTTP POST エンドポイントです（クエリパラメータ `token` 認証、`dryRun`、重複判定、`LockService` 排他制御、`options.newEventPolicy` / `options.discordChannel` 対応）。

詳細仕様・設計は以下を参照してください（旧 §3.1〜§3.4 の移設先）：

| 旧節 | 内容 | 移設先 |
| :--- | :--- | :--- |
| §3.1 / §3.3 | 画面構成・表示仕様・アーカイブ分離・フォーム連携・`doGet` 初期注入・単一ファイル構成の制約 | [docs/design/WEBAPP_DESIGN.md](design/WEBAPP_DESIGN.md) |
| §3.2 | サーバー側 RPC API（`doGet` / `doPost` / `getAppData` / `createEvent` / `updateEvent` / `createApplication` / `updateApplication`） | [docs/API_SPEC.md](API_SPEC.md#3-webアプリ-rpc-api-srcinterfacewebappjs) |
| §3.4（契約・制約） | 外部取込 API `upsertEventApplications` の認証・リクエスト／レスポンス JSON・`options`・`result` 一覧・`dryRun` | [docs/API_SPEC.md](API_SPEC.md#2-外部取込-api-upserteventapplications) |
| §3.4（内部設計） | 登録フロー（`EventRegistrationService`）・重複判定（`EventMatching.js`）・部分成功／`warnings`・排他制御／採番／数式インジェクション対策 | [docs/design/API_DESIGN.md](design/API_DESIGN.md) |

---

## 4. 定期通知バッチ & トリガー仕様（概要）

GAS エディタの「トリガー」（時間主導型）から、`src/interface/NotificationBatch.js` の 4 関数（`remindEndDate` / `remindPaymentEndDate` / `registerEventsToCalendar` / `notifyTomorrowEvents`）を定期実行します。既存カレンダー予定のタイトル移行用として手動スクリプト `migrateCalendarEventTitles`（`src/shared/Maintenance.js`）を備えます。

詳細仕様・設計は以下を参照してください（旧 §4.1〜§4.2 の移設先）：

| 旧節 | 内容 | 移設先 |
| :--- | :--- | :--- |
| §4.1 | バッチジョブ / トリガー一覧・`DomainRules.js` 抽出条件・0 件時挙動・`REMIND_CONFIGS` 文面対応 | [docs/design/BATCH_DESIGN.md](design/BATCH_DESIGN.md) |
| §4.2 | Google カレンダー登録タイトル形式 `(システム登録)`・メンテナンススクリプト `migrateCalendarEventTitles` | [docs/design/BATCH_DESIGN.md](design/BATCH_DESIGN.md#5-google-カレンダー登録翌日予定通知メンテナンス仕様) |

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
