# システムアーキテクチャ & 設計方針書 (`docs/ARCHITECTURE.md`)

本ドキュメントは、`discord-notifier` システムのレイヤー構造、モジュール依存関係、設計原則、および共通の制約対策に関する**正本**です。

> 📖 **共通データ仕様・用語集・Discord 通知仕様**: [docs/SYSTEM_SPEC.md](SYSTEM_SPEC.md)  
> 🔌 **API インターフェース仕様**: [docs/API_SPEC.md](API_SPEC.md)  
> ⚙️ **機能別詳細設計**: [API・登録フロー](design/API_DESIGN.md) / [定期バッチ・メンテナンス](design/BATCH_DESIGN.md) / [Webアプリ画面](design/WEBAPP_DESIGN.md)  
> 📝 **記述方針・Mermaid 基準**: [docs/DOCUMENTATION_GUIDE.md](DOCUMENTATION_GUIDE.md)  
> 🛠️ **セットアップ・コマンド・CI/CD**: [README.md](../README.md)

---

## 1. 全体レイヤー構造 & モジュール依存関係

`src/` 配下は、責務の混在を防ぎ高い保守性を維持するため、以下の 5 ディレクトリ構成（`interface` / `application` / `domain` / `infrastructure` / `shared`）と外部連携リソースで設計されています。

```mermaid
flowchart TD
    subgraph InterfaceLayer ["1. interface/ (入口・オーケストレーション)"]
        IndexHtml["index.html<br>SPA UI (Glassmorphism)"]
        WebApp["WebApp.js<br>doGet / doPost / RPC API"]
        Batch["NotificationBatch.js<br>定期バッチ制御 (一本道フロー)"]
    end

    subgraph ApplicationLayer ["2. application/ (ユースケース・取込制御)"]
        ImportService["ImportService<br>(ImportService.js)<br>認証 / 検証 / ポリシー分岐 / 排他制御"]
        EventReg["EventRegistrationService<br>(EventRegistrationService.js)<br>登録・更新同期 / 警告集約"]
    end

    subgraph InfrastructureLayer ["3. infrastructure/ (外部連携・永続化・整形)"]
        EventRepo["EventRepository<br>(EventRepository.js)<br>イベント永続化 / MASTER_COL 隠蔽"]
        AppRepo["ApplicationRepository<br>(ApplicationRepository.js)<br>申込永続化 / APPLY_COL 隠蔽"]
        CalendarClient["CalendarClient<br>(CalendarClient.js)<br>カレンダー作成・同期・取得"]
        DiscordClient["DiscordClient<br>(DiscordClient.js)<br>Webhook / Bot REST API 送信"]
        DiscordFormatter["DiscordFormatter<br>(DiscordFormatter.js)<br>Embed 整形 / REMIND_CONFIGS"]
    end

    subgraph DomainLayer ["4. domain/ (純粋業務ルール)"]
        DomainRules["DomainRules.js<br>ステータス計算 / チャンネル規則 / 抽出判定"]
        EventMatch["EventMatching.js<br>重複判定 / 照合用正規化 / 日付範囲判定"]
    end

    subgraph SharedLayer ["5. shared/ (共通基盤・手動実行)"]
        Maintenance["Maintenance.js<br>手動データ移行 (migrateCalendarEventTitles)"]
        SharedCore["Config.js / Types.js / Utilities.js<br>設定 / DTO型定義 / 純粋ユーティリティ"]
    end

    subgraph ExternalLayer ["6. 外部リソース"]
        GSheet["Google スプレッドシート<br>(イベントマスター / 申し込み管理)"]
        GCal["Google カレンダー API"]
        Discord["Discord (Webhook / Bot REST API)"]
    end

    IndexHtml <-->|"google.script.run / 初期データ注入"| WebApp
    WebApp -->|"参照・申込更新"| EventRepo
    WebApp -->|"参照・申込更新"| AppRepo
    WebApp -->|"登録・更新委譲"| EventReg
    WebApp -->|"外部取込委譲 (doPost)"| ImportService

    Batch -->|"抽出データ取得"| EventRepo
    Batch -->|"抽出データ取得"| AppRepo
    Batch -->|"予定取得"| CalendarClient
    Batch -->|"未登録同期委譲"| EventReg
    Batch -->|"リマインド・予定通知"| DiscordClient

    Maintenance -->|"イベント取得"| EventRepo
    Maintenance -->|"タイトル一括更新"| CalendarClient

    ImportService -->|"登録委譲"| EventReg
    ImportService -->|"既存データ参照"| EventRepo
    ImportService -->|"既存データ参照"| AppRepo
    ImportService -->|"重複照合"| EventMatch
    ImportService -->|"オプション解決"| DomainRules

    EventReg -->|"登録・更新・ID書き戻し"| EventRepo
    EventReg -->|"申込登録"| AppRepo
    EventReg -->|"予定登録・同期"| CalendarClient
    EventReg -->|"チャンネル作成・通知"| DiscordClient
    EventReg -->|"オプション検証・解決"| DomainRules

    EventRepo <-->|"カプセル化参照・同期"| AppRepo
    EventRepo -->|"ステータス・未登録判定"| DomainRules
    AppRepo -->|"ステータス・抽出判定"| DomainRules
    DiscordClient -->|"Embed整形・設定参照"| DiscordFormatter

    EventRepo <-->|"SpreadsheetApp"| GSheet
    AppRepo <-->|"SpreadsheetApp"| GSheet
    CalendarClient <-->|"CalendarApp"| GCal
    DiscordClient -->|"UrlFetchApp (プロキシ経由)"| Discord
```

> ※ `shared/Config.js`、`shared/Types.js`、`shared/Utilities.js` は複数層から横断参照される基盤ファイルのため、交差防止のため図中では個別エッジを省略しています。

### 1.1 各ディレクトリ・ファイルの責務

| レイヤー | ファイル / 主要オブジェクト | 責務・役割 |
| :--- | :--- | :--- |
| **`interface/`** | `NotificationBatch.js`<br>`WebApp.js`<br>`index.html` | 外部からの入口と高レベルなフロー制御に専念する。<br>・`NotificationBatch.js`: 定期トリガー用メイン関数（一本道フロー、ガード節なし）。<br>・`WebApp.js`: `doGet` / `doPost` およびフロントエンド向け RPC API（外部取込 API の認証は `ImportService.handleUpsertEventApplications` に集約）。<br>・`index.html`: 単一ファイル構成の SPA UI（GAS `HtmlService` テンプレート変数 `initialData` の注入およびローカル単独プレビュー両対応のため分割しない）。 |
| **`application/`** | `EventRegistrationService.js` (`EventRegistrationService`)<br>`ImportService.js` (`ImportService`) | ユースケースのオーケストレーションを担当する。<br>・`EventRegistrationService`: Web UI と外部取込 API で共通利用する登録・更新フローを一元化（`registerEvent` / `updateEvent` / `syncUnregisteredCalendarEvents` / `registerApplication`）。シート登録後の外部連携失敗は警告 (`warnings`) として継続する。<br>・`ImportService`: 外部取込リクエストのトークン認証・入力検証・ポリシー分岐（`require_approval` / `create` / `skip`）・`LockService` 排他制御・レスポンス整形を担当し、実登録を `EventRegistrationService` へ委譲する。 |
| **`domain/`** | `DomainRules.js`<br>`EventMatching.js` | 外部 API に依存しない純粋な業務ルールを担当する。<br>・`DomainRules.js`: ステータス計算、リマインド抽出判定、Discord チャンネルオプション規則（`DISCORD_CHANNEL_MODES` 等）。<br>・`EventMatching.js`: イベント重複判定（`matchExistingEvent`）、申込分類（`classifyApplications`）、日付範囲判定、照合用正規化。 |
| **`infrastructure/`** | `EventRepository.js` (`EventRepository`)<br>`ApplicationRepository.js` (`ApplicationRepository`)<br>`CalendarClient.js` (`CalendarClient`)<br>`DiscordClient.js` (`DiscordClient`)<br>`DiscordFormatter.js` (`DiscordFormatter`) | 外部リソース操作・永続化・通知整形を担当する。<br>・`EventRepository`: 「イベントマスター」シート操作と `MASTER_COL` の完全隠蔽。他リポジトリ向けには `findEventBrandAndName` のみ公開。行番号指定のカレンダーID更新は `updateCalendarEventIdByRow`、ID指定の更新は `updateCalendarEventId` / `updateDiscordChannelId`（内部で `updateFieldByEventId` を共有）。<br>・`ApplicationRepository`: 「申し込み管理」シート操作と `APPLY_COL` の完全隠蔽。リマインド抽出は内部ヘルパー `fetchFilteredApplyItems` に集約。親イベント更新同期は `syncParentEventInfo` で提供。<br>・`CalendarClient`: Google カレンダー予定作成・同期・再作成・翌日予定取得・既存予定サフィックス移行。<br>・`DiscordClient`: Webhook 送信（429 リトライ・10 Embed 分割）、Bot REST API 汎用クライアント（`fetchDiscordApi`）、チャンネル作成・サニタイズ、OGP 画像取得。<br>・`DiscordFormatter`: 設定駆動の `REMIND_CONFIGS` および Embed 整形（I/O を持たない純粋層）。 |
| **`shared/`** | `Config.js`<br>`Types.js`<br>`Utilities.js`<br>`Maintenance.js` | 横断利用する基盤および手動メンテナンス用エントリーポイント。<br>・`Config.js`: `config.local.js` または Script Properties からの設定値取得。<br>・`Types.js`: JSDoc `@typedef` による DTO 型スキーマの一元管理。<br>・`Utilities.js`: 日付整形、タイトル整形、HTML除去、URL抽出、基礎バリデーション、数式インジェクション対策、エラーログ、スプレッドシート取得 (`getSpreadsheet`)、連番採番 (`generateNextId`)。<br>・`Maintenance.js`: 手動実行用データ移行スクリプト（`migrateCalendarEventTitles`）。 |

---

## 2. 設計原則

### 2.1 関心の分離 (Separation of Concerns)
- オーケストレーション層（`NotificationBatch.js`、`WebApp.js`）に、列インデックス参照・メッセージ組み立て・シート配列の直接加工を記述しない。
- 各処理は「取得」「判定/整形」「永続化/送信」に分離し、サービス層・ドメイン層を単体テスト（Vitest）可能な状態に保つ。

### 2.2 カプセル化 & 列インデックスの隠蔽
- `MASTER_COL` は `infrastructure/EventRepository.js` 内、`APPLY_COL` は `infrastructure/ApplicationRepository.js` 内に完全に閉じる。
- リポジトリ同士の参照であっても相手の列定数を直接読まず、`EventRepository.findEventBrandAndName` および `ApplicationRepository.syncParentEventInfo` のようなカプセル化されたメソッド経由で連携する。
- 呼び出し側は配列インデックス（`row[0]` 等）を直接参照せず、DTO の名前付きプロパティのみを参照する。

### 2.3 DTO / Parameter Object パターンと型定義
- 3 つ以上の引数や省略可能オプションを持つ関数・メソッドは、単一のオブジェクト引数形式で受け取る。
- 主要 DTO スキーマは `src/shared/Types.js` に JSDoc `@typedef` として集約し、各ファイルは型名を参照して記述の重複を防ぐ。

### 2.4 オーケストレーション層の一本道フロー
- `NotificationBatch.js` のメイン関数では `if (items.length === 0) return;` のような早期リターンを行わず、0 件時のログ出力・スキップ処理は呼び出し先のサービス層に委譲する。
- 実行時の現在日付生成や日付フォーマットはメイン関数ではなく呼び出し先の層で完結させる。

### 2.5 トップダウン配置 & GAS グローバル制約
- 各ファイルは「公開エントリーポイント（上部）→ 業務固有ヘルパー・設定（中盤）→ 低レベルヘルパー・基底 I/O（末尾）」の順で記述する。
- 新規ファイルのトップレベルでは他ファイルの定数を参照せず、関数内または getter 内で参照する（`DiscordFormatter.REMIND_CONFIGS` など）。

### 2.6 命名規約
- ファイル名とオブジェクト名を一致させる（例: `ImportService.js` / `ImportService`）。
- 取得系メソッドは、DTO・行データの取得を `fetch*`（リポジトリ）、基盤リソースや外部 API の取得を `get*`（シート取得・カレンダー取得）とする。
- 通知系メソッドは、公開用途の通知イベントを `notify*`、低レベル送信を `send*` とする。
- リポジトリの行単位更新は `update*Row` とし、追加（`insert*`）と区別する。

---

## 3. 共通エラー処理 & 外部 API 制約対策

### 3.1 Discord API レートリミット (HTTP 429) 自動リトライ
`DiscordClient.sendNotification` は HTTP 429 応答時に `retry_after`（JSON ボディ）または `Retry-After` ヘッダーを解釈し、指定時間 + 500ms 待機して最大 3 回まで自動再試行します。

### 3.2 Discord Embed 制限 (10 Embeds / 2000 文字) 対策
`DiscordClient.sendEmbedsNotification` は Embed 配列を 10 件ずつのチャンクに分割して順次送信し（チャンク間 500ms 待機）、2 チャンク目以降の見出しには `(続き)` を付与します。

### 3.3 リマインド通知の設定駆動設計
`DiscordFormatter.REMIND_CONFIGS`（getter）でリマインド種別ごとの送信先・文面・色・0 件時挙動・フッター・時間抽出を集中管理し、`DiscordClient.sendRemindNotification` が一元送信します。種別ごとの詳細は [docs/design/BATCH_DESIGN.md](design/BATCH_DESIGN.md) を参照してください。

### 3.4 Cloudflare WAF (40333) 対策とプロキシ構成
- GAS (`UrlFetchApp`) は `User-Agent` が `Google-Apps-Script` に固定されるため、Discord Bot REST API が Cloudflare WAF により `40333` で遮断されることがあります。
- `DiscordClient.resolveProxyUrl` が `PROXY_BASE_URL` 設定時に `https://discord.com` をリバースプロキシ（Cloudflare Workers 等）へ置換し、プロキシ側で `User-Agent` を `DiscordBot (...)` に上書きして転送する構成を前提とします。
- Bot REST API 呼び出しはすべて `DiscordClient.fetchDiscordApi` に一元化します。

### 3.5 Webhook vs Bot REST API の棲み分け

| 種別 | 主な用途 | 採用理由 |
| :--- | :--- | :--- |
| **Discord Webhook** | 締切リマインド、カレンダー登録・明日の予定通知（全体周知） | 送信先固定・レートリミット独立・軽量で安定 |
| **Discord Bot REST API** | イベント個別チャンネル作成、トピック設定、初回 Embed 投稿 | 動的なサーバー構成変更とレコードの 1 対 1 管理 |

### 3.6 サニタイズと外部リソース ID の即時永続化
- Discord チャンネル名は `DiscordClient.sanitizeChannelName`（小文字化・記号除去・ハイフン集約・99 文字制限）を必ず経由します。
- カレンダー予定（`calendarEventId`）および Discord チャンネル（`discordChannelId`）を作成した直後に、必ずスプレッドシートの該当列へ書き戻します。
- シートへ書き込むユーザー入力文字列は `sanitizeSheetCellValue` による数式インジェクション対策を行います。
- 例外ログは `Utilities.js` の `logError(context, error)` に統一します。
