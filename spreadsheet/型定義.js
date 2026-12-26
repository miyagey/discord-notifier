// ==================================================
// 【共通型定義 (JSDoc Type Definitions)】
// システム全体で共有される DTO (Data Transfer Object) の型スキーマ
// ==================================================

/**
 * イベント情報 DTO
 * @typedef {Object} EventDto
 * @property {string} [id] - イベントマスターID (例: "EV-202611-001")
 * @property {string} [brand] - ブランド名 (例: "シャニ", "学マス", "デレ")
 * @property {string} eventName - イベント名
 * @property {string} startDate - 開始日 (yyyy-MM-dd)
 * @property {string} [endDate] - 終了日 (yyyy-MM-dd)
 * @property {string} [location] - 会場名
 * @property {string} [description] - 概要・特記事項
 * @property {string} [title] - カレンダー上の完全タイトル (例: "【学マス】初星学園フェスティバル")
 * @property {Date} [startTime] - 開始日時
 * @property {Date} [endTime] - 終了日時
 * @property {boolean} [isAllDay] - 終日イベントかどうか
 * @property {string} [calendarEventId] - GoogleカレンダーイベントID
 * @property {string} [discordChannelId] - DiscordチャンネルID
 * @property {string} [status] - 開催ステータス ('開催前' | '開催期間' | '開催終了')
 * @property {number} [rowIndex] - スプレッドシート上の行番号 (カレンダー同期用)
 */

/**
 * チケット申込情報 DTO
 * @typedef {Object} ApplicationDto
 * @property {string} [id] - 申込管理ID (例: "AP-202611-001")
 * @property {string} [eventId] - 紐づくイベントID (EV-xxx)
 * @property {string} [brand] - ブランド名
 * @property {string} [eventName] - イベント名
 * @property {string} applyName - 受付区分名 (例: "CD先行抽選", "一般発売", "リセール")
 * @property {string} [startDatetime] - 受付開始日時 (yyyy-MM-dd HH:mm)
 * @property {string} [endDatetime] - 申込締切日時 (yyyy-MM-dd HH:mm)
 * @property {string} [resultDatetime] - 当落発表日時 (yyyy-MM-dd HH:mm)
 * @property {string} [payEndDatetime] - 入金締切日時 (yyyy-MM-dd HH:mm)
 * @property {string} [method] - 申込方法 / 案内URL
 * @property {string} [status] - 申込ステータス
 */

/**
 * リマインド通知種別の列挙型
 * @typedef {'APPLY' | 'FIRST_COME' | 'RESALE' | 'PAYMENT'} RemindType
 */

/**
 * リマインド設定 DTO
 * @typedef {Object} RemindConfigDto
 * @property {string} webhookUrl - 送信先 Webhook URL
 * @property {string} headerTitle - メッセージ見出しタイトル
 * @property {string} [emptyMessage] - 0件時の通知メッセージ（指定時は送信）
 * @property {string} [emptyLog] - 0件時のログメッセージ（指定時はログ出力）
 * @property {boolean} [withFooter] - 登録フッターを含めるかどうか
 * @property {string} timeLabel - 時間表示ラベル（例: "締切時刻", "開始日時"）
 * @property {function(ApplicationDto): string} getTimeStr - アイテムから時間文字列を抽出する関数
 */

/**
 * 外部取込API リクエスト内イベント入力 DTO
 * @typedef {Object} ImportEventInput
 * @property {string} [brand] - ブランド名
 * @property {string} name - イベント名
 * @property {string} startDate - 開催開始日 (yyyy-MM-dd)
 * @property {string} [endDate] - 開催終了日 (yyyy-MM-dd)。省略・空文字時は startDate と同日
 * @property {string} [location] - 会場名
 * @property {string} [summary] - イベント概要（公式特設サイトURL + 開場・開演時刻）
 */

/**
 * 外部取込API リクエスト内申込入力 DTO
 * @typedef {Object} ImportApplicationInput
 * @property {string} applyName - 受付名/区分
 * @property {string} [startDatetime] - 申込開始日時 (yyyy-MM-dd HH:mm)
 * @property {string} [endDatetime] - 申込締切日時 (yyyy-MM-dd HH:mm)
 * @property {string} [resultDatetime] - 当落発表日時 (yyyy-MM-dd HH:mm)
 * @property {string} [payEndDatetime] - 入金締切日時 (yyyy-MM-dd HH:mm)
 * @property {string} [method] - 申込URLまたは応募手順
 */

/**
 * Discord チャンネル作成・共有オプション DTO
 * @typedef {Object} DiscordChannelOption
 * @property {'create' | 'none' | 'share'} [mode='create'] - Discordチャンネルの扱い ('create': 新規作成 / 'none': 作成しない / 'share': 既存イベントと共有)
 * @property {string} [shareFromEventId] - mode='share' 時に必須となる共有元イベントID (例: "EV-025")
 */

/**
 * 外部取込API オプション DTO
 * @typedef {Object} ImportOptions
 * @property {'require_approval' | 'create' | 'skip'} [newEventPolicy='require_approval'] - 新規イベント時の動作ポリシー
 * @property {DiscordChannelOption} [discordChannel] - 新規イベント登録時のDiscordチャンネル設定（省略時は mode='create'）
 * @property {boolean} [notify=true] - 登録時にDiscord通知を送信するか
 */

/**
 * 外部取込API リクエスト DTO
 * @typedef {Object} UpsertEventApplicationsRequest
 * @property {string} action - 'upsertEventApplications'
 * @property {boolean} [dryRun=false] - true の場合は判定結果のみ返し副作用を起こさない
 * @property {ImportEventInput} event - イベント情報
 * @property {ImportApplicationInput[]} [applications] - 申込情報配列
 * @property {ImportOptions} [options] - 実行オプション
 */

/**
 * 外部取込API レスポンス DTO
 * @typedef {Object} UpsertEventApplicationsResponse
 * @property {boolean} success - 処理成否
 * @property {boolean} dryRun - dryRun フラグ
 * @property {'application_added' | 'candidate_detected' | 'event_created' | 'partial_success' | 'duplicate' | 'ambiguous' | 'skipped' | 'validation_error' | 'unauthorized' | 'lock_timeout' | 'internal_error'} result - 判定・処理結果コード
 * @property {string|null} eventId - 一致または作成されたイベントID (EV-xxx)
 * @property {string|null} discordChannelId - 作成または共有されたDiscordチャンネルID（none時や未作成時は null）
 * @property {boolean} createdEvent - イベントを実際に新規作成したかどうか（dryRun時は常に false）
 * @property {boolean} wouldCreateEvent - dryRun: true 時に新規イベントを作成する予定かどうか
 * @property {string[]} candidateEventIds - ambiguous 時（および開催期間＋会場一致候補ありで newEventPolicy="create" 続行時）に一致候補となったイベントID一覧
 * @property {string[]} addedApplicationIds - 新規追加された申込ID一覧 (AP-xxx)
 * @property {Array<Object>} skippedApplications - 重複・更新候補・登録失敗でスキップされた申込情報一覧
 * @property {string[]} warnings - 警告・エラーメッセージ一覧
 */

/**
 * イベント登録サービス: イベント新規登録パラメータ
 * @typedef {Object} RegisterEventParams
 * @property {EventDto} event - 登録対象イベントDTO
 * @property {DiscordChannelOption} [discordChannel] - Discordチャンネル作成・共有オプション
 * @property {boolean} [notify=true] - カレンダー登録後にDiscord通知を行うか
 * @property {string|null} [sharedChannelId=null] - 呼び出し元で解決済みの共有元DiscordチャンネルID
 */

/**
 * イベント登録サービス: イベント新規登録結果
 * @typedef {Object} RegisterEventResult
 * @property {boolean} success - シート登録および事前検証の成否
 * @property {string|null} eventId - 作成されたイベントID (EV-xxx)
 * @property {string|null} calendarEventId - 作成されたGoogleカレンダーイベントID
 * @property {string|null} discordChannelId - 作成または共有されたDiscordチャンネルID
 * @property {EventDto} [event] - 採番ID・チャンネルIDを反映した登録後イベントDTO
 * @property {string} [error] - 失敗時のエラーメッセージ
 * @property {string[]} warnings - カレンダー・チャンネル・通知等の警告メッセージ一覧
 */

/**
 * イベント登録サービス: イベント更新結果
 * @typedef {Object} UpdateEventResult
 * @property {boolean} success - シート更新の成否
 * @property {'updated' | 'recreated' | 'failed'} calendarSync - Googleカレンダー同期結果
 * @property {string|null} calendarEventId - 同期・再作成されたGoogleカレンダーイベントID
 * @property {string} [error] - 失敗時のエラーメッセージ
 * @property {string[]} warnings - 同期失敗等の警告メッセージ一覧
 */

/**
 * イベント登録サービス: 申込新規登録パラメータ
 * @typedef {Object} RegisterApplicationParams
 * @property {ApplicationDto|ImportApplicationInput} application - 登録対象申込情報
 * @property {EventDto} [parentEvent] - 紐づく親イベントDTO（指定時は eventId / brand / eventName を優先）
 * @property {boolean} [notify=true] - 登録後にDiscord通知を行うか
 */

/**
 * イベント登録サービス: 申込新規登録結果
 * @typedef {Object} RegisterApplicationResult
 * @property {boolean} success - シート登録の成否
 * @property {string|null} applyId - 作成された申込ID (AP-xxx)
 * @property {string} [error] - 失敗時のエラーメッセージ
 * @property {string[]} warnings - 登録・通知失敗等の警告メッセージ一覧
 */

