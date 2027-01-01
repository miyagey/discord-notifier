# Webアプリ詳細設計書 (`docs/design/WEBAPP_DESIGN.md`)

本ドキュメントは、GAS Webアプリ（`src/interface/WebApp.js` および `src/interface/index.html`）の画面構成・表示仕様、初期データ注入と RPC の使い分け、フォーム連携フロー、および単一ファイル構成の制約を管理します。

> 📖 **RPC API インターフェース仕様**: [docs/API_SPEC.md](../API_SPEC.md#3-webアプリ-rpc-api-srcinterfacewebappjs)  
> 🔄 **登録・更新処理本体 (`EventRegistrationService`)**: [docs/design/API_DESIGN.md](API_DESIGN.md#2-登録フロー本体-srcapplicationeventregistrationservicejs)  
> 📊 **データエンティティ・DTO 定義**: [docs/SYSTEM_SPEC.md](../SYSTEM_SPEC.md)

---

## 1. 画面構成・表示仕様 (`src/interface/index.html`)

Glassmorphism UI を採用したモバイルファーストの Single Page Application (SPA) です。チケット申込ビュー（カンバン／タイムライン）とイベントビューを切り替えられます。

### 1.1 ファーストビューとアーカイブの分離

- イベント終了（または申込締切：`payEndDatetime` 優先、なければ `endDatetime`）から **90 日以上経過した過去データ** は、ファーストビュー（通常タブ）の一覧から自動除外して一覧性を維持します（`isEventArchived` / `isApplicationArchived`）。
- 申込は、紐づく親イベントがアーカイブ対象である場合も自動的にアーカイブ扱いになります。
- 「📦 アーカイブ」タブを選択することで、開催年（`YYYY`、不明時は `その他`）ごとにグループ化されたアコーディオン形式で過去イベント・申込を閲覧可能です（降順ソート、最新年は初期展開）。

### 1.2 カードの視認性向上と URL 短縮

- 長大な URL（トラッキングパラメータ付き等）は、共通関数 `formatTextWithUrls`（既定上限 **35 文字**。申込方法欄の `formatMethodText` では **45 文字**）で短縮し、`https://...` の外部リンクタグ（`target="_blank" rel="noopener noreferrer"`、全文 `title` 属性付き）として表示します。
- 概要（`description`）は CSS `-webkit-line-clamp: 3` で 3 行までの省略表示とし、クリックで全文展開（`.expanded` トグル）可能です。

### 1.3 新規登録フォームの選択肢最適化

- チケット新規登録モーダル（`openTicketFormModal`）では、**アーカイブ済みおよび終了済み（`status === '開催終了'`）のイベントを候補から除外**します。
- 編集モーダルでは、現在選択中のイベントが終了済み・アーカイブ済みであっても選択肢に保持します。

### 1.4 イベント新規登録・編集フォームの連携表示

- 新規登録フォームでは、Discord チャンネルの扱いを **新規作成 (`create`) / 作成しない (`none`) / 既存と共有 (`share`)** の 3 択（デフォルト: 新規作成）から選択できます。
- 「既存と共有」選択時のみ共有元イベント選択欄（`#efShareSourceGroup`）を表示し、**`discordChannelId` を持つイベントのみ**を「`【ブランド】イベント名（開催日）`」形式（当日からの距離が近い順、同距離なら未来イベント優先）で列挙します（`populateShareSourceOptions`）。
- 新規登録・編集フォームともに **「保存すると」欄（`#efSaveSummaryList`）** で保存時の動作を表示します：
  - **新規登録時**: イベント登録・カレンダー予定登録・選択中モードに応じた Discord チャンネルの扱い（新規作成 / 作成しない / 選んだイベントと共有）。
  - **編集時**: イベントと申込の情報を更新・カレンダー予定を同期（ない場合は再作成）・**Discord チャンネル名は変更されないこと**。

---

## 2. 初期データ注入 (`doGet`) と RPC の使い分け

| 手段 | タイミング・用途 | 実装箇所 |
| :--- | :--- | :--- |
| **`doGet` 初期データ注入** | 初回画面表示の高速化。サーバー側で `template.initialData = JSON.stringify(getAppData())` を生成し、HTML 内のスクリプトレット `<?= (typeof initialData !== 'undefined') ? initialData : 'null' ?>` へ直接埋め込む | `WebApp.js` `doGet` / `index.html` |
| **RPC `getAppData()`** | 初期データが空だった場合のフォールバック取得、手動更新ボタン（`#refreshBtn`）押下時、および登録・更新成功後の再取得 | `index.html` `fetchDataFromServer` |
| **RPC `createEvent` / `updateEvent`** | イベントフォーム（`#eventFormModal`）送信時 | `index.html` `handleEventFormSubmit` |
| **RPC `createApplication` / `updateApplication`** | チケット申込フォーム（`#ticketFormModal`）送信時 | `index.html` `handleTicketFormSubmit` |

> ※ `typeof google !== 'undefined' && google.script && google.script.run` が偽の場合（モック動作確認モード）は、ローカルのモックデータ生成（`generateMockData`）およびインメモリ更新で動作します。

---

## 3. カレンダー同期・Discord チャンネル 3 択の画面側フロー

サーバー側の登録・更新処理本体（`EventRegistrationService`）の詳細は [docs/design/API_DESIGN.md](API_DESIGN.md#2-登録フロー本体-srcapplicationeventregistrationservicejs) を、各 RPC の引数・戻り値契約は [docs/API_SPEC.md](../API_SPEC.md#3-webアプリ-rpc-api-srcinterfacewebappjs) を参照してください。

### 3.1 新規イベント登録時 (`handleEventFormSubmit` → `createEvent`)

1. 選択中の Discord モード（`create` / `none` / `share`）を取得。
2. `share` 選択時のみ `shareFromEventId` の未選択チェックを行い、未選択ならアラートを出して送信を中断。
3. `payload.discordChannel` を付与して `google.script.run.createEvent(payload)` を呼び出し。
4. 成功応答を受けたらモードと `res.discordChannelId` に応じてトースト表示し、`fetchDataFromServer()` で一覧を更新：
   - `share`: 「イベントを登録し、Discordチャンネルを共有しました」
   - `none`: 「イベントを登録しました」
   - `create`: `discordChannelId` が返れば作成完了（success）、空なら「Discordチャンネルは未作成」（warning）

### 3.2 イベント編集時 (`handleEventFormSubmit` → `updateEvent`)

1. 編集時は `payload.discordChannel` を送らず、`google.script.run.updateEvent(payload)` を呼び出し（Discord チャンネルの作り直しや名前変更は行わない）。
2. 成功応答の `res.calendarSync` に応じてトースト通知を切り替え、`fetchDataFromServer()` で一覧を更新：
   - `'updated'`（その他）: 「イベントを更新し、カレンダー予定を同期しました」
   - `'recreated'`: 「イベントを更新し、カレンダー予定を再作成しました」
   - `'failed'`: 「イベントは更新しましたが、カレンダー予定の同期に失敗しました」（warning）

---

## 4. `index.html` 単一ファイル構成の理由と制約

- `src/interface/index.html` は HTML・CSS・JavaScript を 1 ファイルにまとめた構成としています。
- **GAS `HtmlService` の制約**: 初期データ注入のためにサーバー側テンプレート評価（`HtmlService.createTemplateFromFile('interface/index')` と `<?= ... ?>` スクリプトレット）を使用しており、静的ファイル配信サーバーを持たない GAS 環境では外部 CSS/JS ファイルへ分割して直接読み込むことができません。
- **スクリプトレット評価と単独プレビューの両立不可**: `index.html` 内の `const serverData = <?= (typeof initialData !== 'undefined') ? initialData : 'null' ?>;` は GAS 側で評価される前提のテンプレート記法です。GAS を経由せずにローカルブラウザで直接開くとスクリプトレット文字列がそのまま残り、純粋な静的 HTML としてはスクリプトレット評価と単独プレビューを完全に両立できません（現状の `try...catch` は実行時例外向けであり、未評価テンプレート構文の吸収には限度がある点に注意）。
- ローカル単独での UI 確認時はモック分岐（`google.script.run` 非定義時の `generateMockData()`）を使う設計ですが、本番では必ず GAS テンプレート評価経由で配信されます。
