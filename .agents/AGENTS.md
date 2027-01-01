# AI エージェント行動規範 & 制約ルール (`AGENTS.md`)

本ドキュメントは、AI コーディングアシスタント（Antigravity, GitHub Copilot, Cursor, Claude 等）がコード生成・リファクタリング・修正を行う際の**絶対ルール・プロンプト制約および行動規範**を定義します。

---

## 1. 必読コンテキストポインタ（正本の参照指示）

タスク着手前に、必ず以下のドキュメントを参照して仕様および設計方針を厳守してください。設計・仕様の詳細は各正本を参照し、本ファイルでは行動制約のみを定めます。

| ドキュメント | 参照すべき目的・内容 |
| :--- | :--- |
| **[`docs/ARCHITECTURE.md`](../docs/ARCHITECTURE.md)** | **【最重要】アーキテクチャ・5層ディレクトリ構造・モジュール依存関係・設計原則・外部API制約対策の正本** |
| **[`docs/SYSTEM_SPEC.md`](../docs/SYSTEM_SPEC.md)** | 全体データフロー、用語集、データエンティティ（DTO）、共通 Discord 通知仕様の正本 |
| **[`docs/API_SPEC.md`](../docs/API_SPEC.md)** | 外部取込 API（`upsertEventApplications`）・Webアプリ RPC の入出力・制約・副作用・エラーの正本 |
| **[`docs/design/BATCH_DESIGN.md`](../docs/design/BATCH_DESIGN.md)** | 定期通知バッチ・抽出条件・0 件時挙動・通知文面・カレンダー登録・メンテナンスの詳細設計 |
| **[`docs/design/API_DESIGN.md`](../docs/design/API_DESIGN.md)** | 登録フロー・イベント照合・申込分類・検証・排他制御・採番の詳細設計 |
| **[`docs/design/WEBAPP_DESIGN.md`](../docs/design/WEBAPP_DESIGN.md)** | Webアプリ画面構成・アーカイブ・初期データ注入・個別チャンネル 3 択フロー・単一ファイル構成制約の詳細設計 |
| **[`docs/DOCUMENTATION_GUIDE.md`](../docs/DOCUMENTATION_GUIDE.md)** | ドキュメント役割分担、記述方針（ドメイン用語化・入出力化）、Mermaid 図の描き分け基準 |
| **[`README.md`](../README.md)** | 開発環境セットアップ、クレデンシャル設定、`npm` / `clasp` 操作、CI/CD 運用手順 |

---

## 2. 設計原則とコード生成制約

### 2.1 レイヤー分離とオーケストレーションの徹底
- `src/interface/NotificationBatch.js` や `src/interface/WebApp.js` では、**「データ取得」「処理呼出（委譲）」「レスポンス / ログ制御」のみ** を記述する。
- バッチ処理関数内に、直接 Discord メッセージの Markdown を長文連結したり、スプレッドシートの生データを加工するロジックを混在させてはならない。

### 2.2 定期通知バッチ (`src/interface/NotificationBatch.js`) のコーディング規約
1. **オーケストレーション層の単一責任原則**:
   - メイン関数内で以下を行ってはならない：
     - メッセージ（Discord Embed）の組み立てや文字列整形
     - シートの二次元配列に対するフィルタリングや直接ループ処理
     - `new Date()` や日付フォーマット処理（`yyyy-MM-dd` 変換等）の呼び出し
2. **ガード節（早期 return）の禁止と一本道フローの維持**:
   - メイン関数内で `if (items.length === 0) return;` のようなガード節を記述してはならない。
   - 0 件時のログ出力や通知送信スキップ処理は、**呼び出し先のサービス層（`DiscordClient` や `EventRegistrationService`）の内部で実装**する。
   - メイン関数は必ず `try...catch` を通して、末尾の完了ログ（`Logger.log("=== ...が正常終了しました ===")`) まで到達する一本道の構造に保つ。
3. **引数の暗黙的カプセル化と DTO パターン**:
   - バッチ処理で実行時の「現在日付」が必要な場合、メイン関数で生成してサービス層へ引数として渡さない。日付生成はサービス層内部で完結させる。
   - サービス層間で受け渡すデータは生配列ではなく、DTO オブジェクト（またはその配列）として扱う。

### 2.3 データアクセス層の完全カプセル化
- `MASTER_COL` は `src/infrastructure/EventRepository.js` 内、`APPLY_COL` は `src/infrastructure/ApplicationRepository.js` 内に閉じた定数とする。他ファイル（リポジトリ間を含む）から直接参照してはならない。
- リポジトリ同士の参照・同期はカプセル化されたメソッド（`EventRepository.findEventBrandAndName`、`ApplicationRepository.syncParentEventInfo` 等）経由で行う。
- 呼び出し側は配列インデックス（`row[0]` 等）を直接参照せず、必ずリポジトリから返却される DTO を扱う。

### 2.4 DTO / Parameter Object パターンと型定義
- 3 つ以上の引数や省略可能オプションを持つ関数・メソッドは、単一のオブジェクト引数形式で受け取り、JSDoc コメントを付与する。
- 主要な DTO 構造（`EventDto`, `ApplicationDto`, `DiscordChannelOption`, `RemindConfigDto` 等）は `src/shared/Types.js` に `@typedef` として集約し、各ファイルから型名を参照する。

### 2.5 マジックナンバー・直インデックスの禁止
- シートの列番号や設定値は直接数値で記述せず、内部定数やオブジェクト定数を経由する。

### 2.6 関数の配置ルール（トップダウン記述）
- エントリーポイントとなる公開・メイン処理関数をファイルの最上部に配置し、内部ヘルパー関数や低レベル I/O 処理を下部に配置する。

### 2.7 ドキュメント内の図・ダイアグラム表現（Mermaid 規約）
- `docs/` 配下や README で図解を用いる場合は**必ず Mermaid 記法（` ```mermaid `）を使用**する。
- ノード ID には英数字とアンダースコアのみを使用し、空白・スラッシュ `/` を含む複合ノード参照を作らない。
- 括弧 `()` などの記号を含むラベルは必ずダブルクォートで囲む（例: `-->|"データ操作 (EventRepository)"|`）。
- 描き分け基準（`docs/SYSTEM_SPEC.md` は 3 階層機能データフロー、`docs/ARCHITECTURE.md` は 5 層ディレクトリ構成・モジュール依存関係）の詳細は [`docs/DOCUMENTATION_GUIDE.md`](../docs/DOCUMENTATION_GUIDE.md) に従う。

### 2.8 テスト適用範囲
- オーケストレーション層（`NotificationBatch.js` のメイン関数等）に対する単体テストは作成しない。
- 単体テスト（Vitest）は `Utilities.js`、`DomainRules.js`、`EventMatching.js`、`DiscordFormatter.js`、`DiscordClient.js`、`CalendarClient.js`、`EventRegistrationService.js`、`ImportService.js`、`EventRepository.js`、`ApplicationRepository.js` に集中して作成する。

### 2.9 ドキュメント自動更新手順
- コード変更・リファクタリングを実施した場合は、必ず対になる `docs/ARCHITECTURE.md` または `docs/SYSTEM_SPEC.md`（必要に応じて `docs/API_SPEC.md`・`docs/design/*.md`・`README.md`）を同時に更新する。
- ドキュメント更新時は [`docs/DOCUMENTATION_GUIDE.md`](../docs/DOCUMENTATION_GUIDE.md) の記述方針（設計書はドメイン用語＋末尾の対応表、API 仕様は入出力のみ、用語集統一）に従う。

### 2.10 Discord 連携の棲み分け（Webhook vs Bot REST API）
- **全体ブロードキャスト・定期通知バッチ**: **Discord Webhook** を使用する。
- **動的リソース作成・個別チャンネル管理・ライフサイクル操作**: **Bot REST API (`DiscordClient.fetchDiscordApi`)** を使用する。

### 2.11 GAS × Discord Bot REST API のプロキシ & User-Agent 規約（40333 対策）
- Bot REST API 呼び出しは直接 `UrlFetchApp` を叩かず、必ず `DiscordClient.fetchDiscordApi` を経由する。
- `PROXY_BASE_URL`（Cloudflare Workers 等）経由で `User-Agent` を `DiscordBot (...)` に上書き転送する構成を前提とする（詳細は `docs/ARCHITECTURE.md`）。

### 2.12 動的リソース生成時のサニタイズおよび外部 ID 永続化
- Discord チャンネル作成時は必ず `DiscordClient.sanitizeChannelName` を通す。
- `calendarEventId` や `discordChannelId` 等の外部リソース ID を動的作成した場合は、成功直後に必ずスプレッドシートへ書き戻す。

### 2.13 配置基準と GAS グローバル制約
- **配置基準**（`src/` 配下 5 ディレクトリ）:
  - `shared/Utilities.js`: 外部 API・業務ドメインに依存しない純粋関数、基礎検証、エラーログ、共通シート取得・採番。
  - `domain/DomainRules.js`: ステータス計算、定期バッチ抽出判定、Discord チャンネルオプション規則。
  - `domain/EventMatching.js`: イベント・申込の重複照合、日付範囲判定、照合用正規化。
  - `infrastructure/DiscordFormatter.js`: Discord Embed 整形および `REMIND_CONFIGS`（I/O を含めない）。
  - `infrastructure/EventRepository.js`・`ApplicationRepository.js`・`CalendarClient.js`・`DiscordClient.js`: 各自の外部リソース操作・通信のみに限定。
- **イベント DTO 受け渡し**: オーケストレーション層・アプリケーション層で表示用タイトルや日付範囲文字列を事前生成せず、DTO を直接サービス層・整形層へ渡す。
- **GAS グローバル名前空間制約**: ファイルトップレベルでは他ファイルの定数を参照せず、関数内または getter 内で参照する。

### 2.14 後方互換用エイリアス・不要なフォールバックの原則禁止
- リファクタリングや仕様変更の際、**後方互換用のエイリアスメソッドや旧仕様向けフォールバック分岐を原則として追加しない**。
- 呼び出し元（コード・テスト・ドキュメント）を一括更新し、不要になった旧インターフェースは削除する。

---

## 3. セキュリティ & クレデンシャル管理

### 3.1 機密情報の直接記述の禁止
- Discord Webhook URL、スプレッドシート ID、カレンダー ID、API トークン等の機密情報はソースコードにハードコードしない。
- **ローカル環境**: `src/config.local.js` で定義する（`.gitignore` 対象）。
- **本番環境 (GAS)**: スクリプトのプロパティ（`PropertiesService.getScriptProperties()`）から取得する。

### 3.2 Git 管理対象外ファイル
- 以下は絶対に Git にコミットしない：
  - `config.local.js`（ルートおよび `src/config.local.js`）
  - `.clasprc.json`
  - `node_modules/`

---

## 4. Git ブランチ & コミット規約

### 4.1 ブランチ運用
1. `main` を最新化し、マージ済みブランチを整理する（`git checkout main && git pull origin main && git fetch --prune`）。
2. 目的に応じた専用ブランチを作成する：
   - `feature/*`: 機能追加
   - `fix/*`: バグ修正
   - `refactor/*`: リファクタリング
   - `docs/*`: ドキュメント修正

### 4.2 コミットメッセージ接頭辞
- `feat:` 新機能追加
- `fix:` バグ修正
- `refactor:` リファクタリング
- `docs:` ドキュメント修正
- `style:` フォーマット等、意味に影響しない変更

---

## 5. エージェントの作業範囲とデプロイ権限

### 5.1 エージェントが自律的に実施してよい操作
- `main` 最新化・作業ブランチの作成と切り替え
- ローカルファイルの編集・作成・削除、`git add` / `git commit`
- `clasp pull`（GAS からの取得）
- **作業ブランチ（`main` 以外）のリモートへの `git push`** および **GitHub Pull Request 作成**

### 5.2 ユーザーが手動で実施する操作（エージェントは実行しない）
- `main` ブランチへの直接 push、および Pull Request のマージ操作
  - ※ PR が `main` へマージされると、GitHub Actions により本番 GAS へ自動デプロイされます。
