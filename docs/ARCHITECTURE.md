# システムアーキテクチャ & 設計方針書 (`docs/ARCHITECTURE.md`)

本ドキュメントは、`discord-notifier` システムの全体レイヤー構造、責務分担、設計原則、および共通の制約対策について定義・解説します。

---

## 1. 全体レイヤー構造 & 責務分担

本システムは、責務の混在を防ぎ高い保守性を維持するため、以下の 5 層構造で構成されています。

```mermaid
flowchart TD
    subgraph OrchestrationLayer ["1. オーケストレーション層 (制御フロー)"]
        Batch["NotificationBatch.js<br>（一本道のフロー制御・DTO受渡）"]
        WebApp["WebApp.js<br>（doGet / doPost / RPC ハンドラー）"]
    end

    subgraph ApplicationLayer ["2. アプリケーション層 (登録フロー一元化)"]
        EventReg["EventRegistrationService (EventRegistrationService.js)<br>イベント・申込登録 / 更新同期 / 警告集約"]
    end

    subgraph ServiceLayer ["3. サービス層 (外部連携・取込制御)"]
        ImportService["ImportService (ImportApi.js)<br>認証・検証・ポリシー分岐・排他制御"]
        EventRepository["EventRepository (infrastructure/EventRepository.js)<br>イベント永続化・列隠蔽・DTO生成"]
        ApplicationRepository["ApplicationRepository (infrastructure/ApplicationRepository.js)<br>申込永続化・列隠蔽・DTO生成"]
        CalendarClient["CalendarClient (CalendarClient.js)<br>カレンダー同期・予定取得"]
        DiscordClient["DiscordClient (DiscordClient.js)<br>チャンネル自動生成・送信"]
        DiscordFormatter["DiscordFormatter (DiscordFormatter.js)<br>Embed整形・リマインド設定"]
    end

    subgraph DomainLayer ["4. ドメイン層 (純粋業務ロジック)"]
        EventMatch["EventMatching.js<br>重複判定・照合用正規化・日付範囲判定"]
        DomainRules["DomainRules.js<br>ステータス計算・チャンネルオプション規則・リマインド抽出判定"]
    end

    subgraph ExternalLayer ["5. 外部連携・データストア層"]
        GSheet["Google スプレッドシート<br>(イベントマスター / 申し込み管理)"]
        GCal["Google カレンダー API"]
        Discord["Discord (Webhook / Bot REST API)"]
    end

    Batch -->|"データ取得・更新要求"| EventRepository
    Batch -->|"データ取得・更新要求"| ApplicationRepository
    Batch -->|"予定同期・取得要求"| CalendarClient
    Batch -->|"DTO通知要求"| DiscordClient

    WebApp -->|"参照・申込更新"| EventRepository
    WebApp -->|"参照・申込更新"| ApplicationRepository
    WebApp -->|"登録・更新フロー委譲"| EventReg
    WebApp -->|"外部取込 (doPost)"| ImportService

    ImportService -->|"登録フロー委譲"| EventReg
    ImportService -->|"既存データ参照"| EventRepository
    ImportService -->|"既存データ参照"| ApplicationRepository
    ImportService -->|"重複照合・正規化"| EventMatch
    ImportService -->|"オプション検証・解決"| DomainRules

    EventReg -->|"データ登録・更新・ID書き戻し"| EventRepository
    EventReg -->|"データ登録・更新・ID書き戻し"| ApplicationRepository
    EventReg -->|"予定登録・更新同期"| CalendarClient
    EventReg -->|"チャンネル作成・通知"| DiscordClient
    EventReg -->|"チャンネルオプション検証・解決"| DomainRules

    EventRepository -->|"ステータス計算"| DomainRules
    ApplicationRepository -->|"ステータス計算"| DomainRules

    EventRepository <-->|"SpreadsheetApp API"| GSheet
    ApplicationRepository <-->|"SpreadsheetApp API"| GSheet
    CalendarClient <-->|"CalendarApp API"| GCal
    DiscordClient -->|"HTTP POST リクエスト"| Discord
```

### 1.1 各層の役割とファイル対応

| レイヤー | 主要ファイル / オブジェクト | 責務・役割 |
| :--- | :--- | :--- |
| **オーケストレーション層** | `spreadsheet/interface/NotificationBatch.js`<br>`spreadsheet/interface/WebApp.js`<br>`spreadsheet/Maintenance.js` | 処理全体のフロー制御に専念する。<br>・定期バッチ: データの抽出指示 ➔ フォーマット指示 ➔ 送信指示<br>・Webアプリ: リクエスト受付 (`doGet` / `doPost`)、入力検証、`EventRegistrationService` / `ImportService` への委譲、画面・JSON レスポンス整形（外部取込APIのトークン認証は `ImportService.handleUpsertEventApplications` へ集約）<br>・メンテナンス: 手動実行用のデータ移行・一括補正フロー制御 |
| **アプリケーション層 (Application)** | `spreadsheet/application/EventRegistrationService.js`<br>(`EventRegistrationService`) | Web UI と外部取込APIで共通利用する登録・更新ユースケースを一元化する。<br>・`registerEvent`: シート登録 ➔ カレンダー登録・ID書き戻し・通知 ➔ Discord チャンネル3択（作成 / 作成しない / 既存共有）<br>・`updateEvent`: シート更新 ➔ カレンダー同期（予定未登録・削除時は再作成して ID 書き戻し）<br>・`registerApplication`: 申込登録 ➔ 任意の Discord 通知（シート書込時のみ数式インジェクション対策を実施）<br>・シート登録成功後の外部連携・通知失敗は警告 (`warnings`) として記録し、全体を失敗させない。 |
| **外部取込制御層** | `spreadsheet/application/ImportApi.js`<br>(`ImportService`) | 外部監視エージェントからの `upsertEventApplications` リクエストに対し、トークン認証（一元実施）・入力検証・ポリシー分岐（`require_approval` / `create` / `ambiguous` / `duplicate`）・`LockService` 排他制御・レスポンス整形を担当し、実登録は `EventRegistrationService` へ委譲する（重複判定は `EventMatching.js` へ委譲）。 |
| **ドメイン層 (Domain)** | `spreadsheet/domain/EventMatching.js`<br>`spreadsheet/domain/DomainRules.js` | 外部APIに依存しない純粋な業務ルールを担当。<br>・`EventMatching.js`: 既存イベント・申込の重複判定（`matchExistingEvent`, `classifyApplications`）、日付範囲判定（`isOverlappingDate`, `isNearOrOverlappingDate`）、照合用正規化（`normalizeEventMatchText`, `normalizeMethodForMatch`, `normalizeUrlForMatch`, `extractNormalizedUrlSetKey`）<br>・`DomainRules.js`: ステータス計算（`calculateEventStatus`, `calculateApplicationStatus`）、Discord チャンネルオプション規則（`DISCORD_CHANNEL_MODES`, `validateDiscordChannelOption`, `normalizeDiscordChannelOption`, `resolveSharedDiscordChannel`）、リマインド抽出判定（`isDeadlineRemindTarget`, `isFirstComeRemindTarget`, `isResaleRemindTarget`, `isPaymentRemindTarget`, `isUnregisteredCalendarEvent`） |
| **データアクセス層** | `spreadsheet/infrastructure/EventRepository.js / ApplicationRepository.js`<br>(`EventRepository / ApplicationRepository`) | スプレッドシートのシート構造・列インデックス（`MASTER_COL`, `APPLY_COL`）を隠蔽し、データの取得・保存を行う。<br>外部層に対しては名前付きプロパティのモデルオブジェクト（DTO）を返す。 |
| **メッセージ / プレゼンテーション層** | `spreadsheet/infrastructure/DiscordClient.js`<br>(`DiscordClient`)<br>`spreadsheet/infrastructure/DiscordFormatter.js`<br>(`DiscordFormatter`) | ・Discord Webhook へのメッセージ送信（整形は `DiscordFormatter.js` の `DiscordFormatter` が担当）。<br>・設定駆動（`REMIND_CONFIGS`）によるリマインド通知（締切・先着・リセール・入金）の一元送信（`sendRemindNotification`）、新規申込・カレンダー登録・明日の予定通知における Embed カード生成（`formatRemindEmbed`, `formatCalendarEventEmbed`）、および説明欄 URL からの OGP 画像取得・展開（`fetchOgpImage`）。<br>・Discord Bot REST API によるイベントテキストチャンネル動的生成（サニタイズ・トピック設定・初回Embed投稿）。<br>・Bot REST API 汎用クライアント（`fetchDiscordApi`）による安全なHTTP通信・プロキシ対応・認証ヘッダーカプセル化。 |
| **外部リソース連携層** | `spreadsheet/infrastructure/CalendarClient.js`<br>(`CalendarClient`) | Google カレンダー等の外部サービスへの接続・イベント作成（末尾 `(システム登録)` 付与）・予定取得・イベント更新時の予定同期（削除済みや未設定時は再作成）・既存予定タイトル更新を担当する。 |
| **共通関数層 (Utilities / Formatters)** | `spreadsheet/shared/Utilities.js` | 特定の外部APIおよび業務ドメインに依存しない、基礎的なデータ変換・フォーマット・検証部品（`formatDateJST`, `formatDateRange`, `formatBrandEventTitle`, `appendCalendarSystemSuffix`, `formatCalendarEventTitle`, `formatEventTimeRange`, `cleanDescriptionText`, `extractFirstUrl`, `extractOgpImageUrl`, `isValidDateString`, `isValidDatetimeString`, `isValidHttpUrl`, `sanitizeSheetCellValue`, `hasDisallowedControlChars`, `logError`）を担当。<br>オーケストレーション層・サービス層・ドメイン層から共通して参照される。 |
| **型定義層 (Type Definitions)** | `spreadsheet/shared/Types.js` | JSDoc の `@typedef` を用いて、システム全体で受け渡される DTO（`EventDto`, `ApplicationDto`, `DiscordChannelOption`, `RemindType`, `RemindConfigDto` 等）のスキーマを一元管理する。 |
| **共通設定・定数** | `spreadsheet/shared/Config.js` | 環境変数・Webhook URL・Bot トークンなどの設定値やプロパティ取得を集中管理する。 |

---

## 2. 設計原則

### 2.1 関心の分離 (Separation of Concerns)
- バッチ処理関数（`remindEndDate`, `remindPaymentEndDate` 等）の中に、スプレッドシートの列インデックス参照、文字列結合によるメッセージ整形、Discord 送信ロジックを直書きしない。
- 各関数は「データ取得」「メッセージ整形」「送信」の独立したステップで構成し、個別に単体テストや仕様変更が可能な状態を保つ。

### 2.2 カプセル化 & 列インデックスの隠蔽
- スプレッドシートの列定義（`MASTER_COL`, `APPLY_COL`）は `infrastructure/EventRepository.js / ApplicationRepository.js` 内に閉じた定数とし、外部ファイル（`Config.js` やバッチファイル）へ露出させない。
- 呼び出し側（オーケストレーション層等）は、配列のインデックス（`row[0]` や `row[MASTER_COL.BRAND]`）を直接扱わず、必ず `EventRepository / ApplicationRepository` から返却される名前付きプロパティを持つオブジェクト配列（DTO）を扱う。
  ```javascript
  // ⭕ 良い例: DTOのプロパティを参照
  items.forEach(item => {
    Logger.log(`${item.brandEvent}: ${item.timeStr}`);
  });

  // ❌ 悪い例: 配列インデックスへの直接アクセス
  items.forEach(row => {
    Logger.log(row[2] + ": " + row[6]);
  });
  ```

### 2.3 DTO (Data Transfer Object) / Parameter Object パターン
- 3つ以上の引数やオプション項目を持つ関数・メソッドは、単一のオブジェクト引数形式とし、JSDoc で構造を明示する。
- **共通型定義ファイル (`spreadsheet/shared/Types.js`) の活用**:
  - DTO の詳細プロパティ（キー名・型・説明）は `Types.js` 内の `@typedef` で集中定義する。
  - 各サービスの関数側では `@param {EventDto} event` や `@param {ApplicationDto} application` のように簡潔に型参照を行い、重複した長大 JSDoc によるコード可読性の低下を防ぐ。
  ```javascript
  /**
   * 終日イベントを Google カレンダーに登録する
   * @param {EventDto} event - イベントDTO
   * @returns {string|null}
   */
  CalendarClient.createAllDayEvent(event);
  ```

### 2.4 オーケストレーション層の一本道フロー規約
- **早期リターン (ガード節) の禁止**:
  - `NotificationBatch.js` などのオーケストレーション層では、取得件数による `if (items.length === 0) return;` などの条件分岐を記述しない。
  - 0件時のログ出力や送信スキップ処理は、呼び出されるサービス層（`DiscordClient` や `CalendarClient`）の内部で完結させる。
  - メイン関数は必ず末尾の完了ログ（`Logger.log("=== ...が正常終了しました ===")`) まで到達する「一本道フロー」を保つ。
- **日付生成・フォーマットのカプセル化**:
  - 実行時の「現在日付」に依存する処理において、メイン関数側で `new Date()` やフォーマット変換を行ってサービス層へ渡さない。
  - 日付計算やデフォルト値生成は `EventRepository / ApplicationRepository` や `CalendarClient` 内部で自動算出する。
- **DTO バケツリレーの徹底**:
  - サービス層から取得したオブジェクト・配列は、オーケストレーション層で分解・加工せず、そのまま次のサービス層へ受け渡す。

### 2.5 サービス層および共通関数の設計規約
- **共通関数の配置基準**:
  - 特定の外部API（Discord, Calendar, Spreadsheet）に依存しない、純粋なデータ変換・フォーマット処理（日付のフォーマット `formatDateRange`、タイトルの文字列結合 `formatBrandEventTitle` など）は必ず `Utilities.js` に配置する。
  - `DiscordClient` や `CalendarClient` などの外部サービス用モジュール内に、汎用的な文字列整形関数を持たせてはならない。
- **イベントDTO受け渡しの原則**:
  - オーケストレーション層（`WebApp.js`, `NotificationBatch.js`）でタイトル文字列や日付範囲文字列（`dateStr`）などの表示用データを事前生成してはならない。
  - サービス層（`CalendarClient`, `DiscordClient`）は、基本情報を持つイベントオブジェクト（DTO: `{ id, brand, eventName, startDate, endDate, location, description }`）を引数として直接受け取り、必要な加工は各サービス内部で共通関数を用いて行う。

### 2.6 関数の配置ルール（トップダウン設計）
コードの可読性を最大化し、新規参画者や保守者がコードの全体像を即座に把握できるよう、全ファイルで**トップダウン配置（新聞記事スタイル）**を徹底する：
1. **最上部（高レベル）**: 外部から呼び出される公開エントリーポイント・メイン処理関数（例: `sendRemindNotification`, `syncEventsToSheet`, `fetchEvents`）
2. **中盤（中レベル）**: 業務固有のテンプレート生成、フォーマッター、設定マップ（例: `REMIND_CONFIGS`, `formatRemindEmbed`）
3. **末尾（低レベル・インフラ）**: 内部ヘルパー、基底通信クライアント、シートインスタンス取得（例: `getSpreadsheet`, `fetchDiscordApi`, `sendNotification`, `getCalendar`）

---

## 3. 共通エラー処理 & 制限対策

### 3.1 Discord API レートリミット (HTTP 429) 自動リトライ
Discord Webhook へのリクエストが短時間に集中した場合、Discord から HTTP 429 (Too Many Requests) が返却されます。  
`DiscordClient.sendNotification` では以下のリトライ戦略を標準装備しています：
1. レスポンスヘッダーの `Retry-After` または JSON ボディの `retry_after` 値を解析。
2. 指示された待機時間（ミリ秒）+ 500ms スリープして最大 3 回まで自動再試行。
3. すべて失敗した場合はエラーログを記録し、例外をスロー。

### 3.2 Discord メッセージおよび Embed 制限 (10 Embeds / 2000文字) 対策
Discord Webhook では 1 メッセージあたり最大 10 個の Embed、および 2,000 文字の上限が定められています。  
`DiscordClient.sendEmbedsNotification` では、通知対象の Embed 群を安全に分割送信します：
- 10 件を超える場合は 10 件ずつのチャンクに自動分割し、順次送信（`Utilities.sleep(500)` でレートリミットを回避）。
- 初回チャンクに見出しメッセージやタイトルを付与し、2回目以降のチャンクには `(続き)` を付与。
- `sendRemindNotification`、`notifyNewApplication`、`notifyNewCalendarEvent`、`notifyTomorrowEvents` の全 Embed 通知でこの共通メソッドを活用。

### 3.3 リマインド通知の設定駆動 (Config-driven) アーキテクチャ
複数のリマインド種別（申込締切、翌日先着、受付中リセール、入金締切）におけるコード重複と 1:1 メソッドの乱立を防ぐため、設定駆動設計（Strategy パターン）を採用しています：
- **設定マップ (`REMIND_CONFIGS`)**: 送信先 Webhook URL、見出しタイトル、時間ラベル名、時間文字列抽出関数、テーマカラー（`color`）、0件時挙動（空メッセージ送信 / ログ出力 / スキップ）、フッター有無を種別ごとに集中定義。
- **共通 Embed フォーマッター (`formatRemindEmbed`)**: 共通の Embed カードレイアウト（ブランド・イベント名タイトル、受付区分、時間ラベル・値、申込方法フィールド）にパラメータを流し込んで整形。
- **共通送信メソッド (`sendRemindNotification`)**: 指定された種別の設定に基づき、件数判定・Embed 化・10件分割送信を一元実行。新規リマインド種別の追加時は設定を追記するだけで対応可能。

### 3.4 Discord API 通信と Cloudflare WAF (40333 エラー) 対策
GAS (Google Apps Script) の IP アドレス帯域や User-Agent が Discord 側（Cloudflare WAF）でブロックされる問題への恒久対策として、以下のアーキテクチャを採用しています：

1. **プロキシ URL 自動置換 (`resolveProxyUrl`)**:
   - `PROXY_BASE_URL` が設定されている場合、送信先 URL（Webhook および Bot API）を自動でリバースプロキシ（Cloudflare Workers 等）宛に置換します。
   ```javascript
   resolveProxyUrl(url) {
     if (PROXY_BASE_URL && url && url.includes("https://discord.com")) {
       return url.replace("https://discord.com", PROXY_BASE_URL);
     }
     return url;
   }
   ```
2. **Cloudflare WAF (HTTP 403 / code: 40333) 回避と User-Agent 上書き**:
   - GAS の `UrlFetchApp` は `User-Agent` を独自設定できず、強制的に `Mozilla/5.0 (compatible; Google-Apps-Script; ...)` に固定されます。
   - Discord の Bot API は Google の UA や共有 IP を検知すると `code: 40333: internal network error` で遮断するため、**中継する Cloudflare Workers 側で `User-Agent: DiscordBot (https://github.com/..., 1.0.0)` に上書きして Discord へ転送する構成** を必須としています。
3. **汎用クライアント `fetchDiscordApi` の集約**:
   - Bot REST API へのリクエストは `DiscordClient.fetchDiscordApi` に一元化し、認証ヘッダー付与、URL 解決、JSON パース、例外ロギングをカプセル化しています。

### 3.5 統一ロギング
例外発生時は `Utilities.js` の `logError(contextName, error)` を介して、コンテキスト名・エラーメッセージ・スタックトレースを GAS ログに出力します。

### 3.6 Discord 連携の棲み分け（Webhook vs Bot REST API）
システム内の Discord 連携は、以下の指針に基づいて明確に棲み分けます：

| 種別 | 主な用途 | 採用理由 |
| :--- | :--- | :--- |
| **Discord Webhook** | 締切リマインド、予定リスト等の定期通知バッチ（全体周知） | 送信先が固定、レートリミットが独立、障害時の影響局所化、極めて軽量で安定 |
| **Discord Bot REST API** | イベント個別チャンネル作成、トピック設定、個別アナウンス、アーカイブ | 動的な Discord サーバー構成変更、スプレッドシートレコードとの 1対1 ライフサイクル管理 |

### 3.7 動的リソースのサニタイズおよび外部 ID の永続化
1. **チャンネル名サニタイズ**:
   - Discord チャンネル名生成時は、HTTP 400 エラーを防ぐため `DiscordClient.sanitizeChannelName` を経由し、英小文字化・記号除去・ハイフン集約・99文字以内へのトリミングを徹底します。
2. **外部リソース ID の即時永続化（書き戻し）**:
   - カレンダーイベント (`calendarEventId`) や Discord チャンネル (`discordChannelId`) など、外部 API で生成したリソース ID は、作成成功直後に必ずスプレッドシートの該当レコード（専用列）へ書き戻します。これにより、後続の個別リマインドや将来的なチャンネル管理・アーカイブ処理が可能となります。
