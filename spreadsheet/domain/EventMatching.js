// ==================================================
// 【イベント・申込照合ロジック】
// 重複判定・正規化・日付範囲判定の純粋関数群
// ==================================================

/** 同名イベントの近接判定しきい値（日数） */
const EVENT_NEAR_DATE_DIFF_DAYS = 3;

/**
 * 既存イベントとの一致判定を行う
 * @param {ImportEventInput} inputEvent
 * @param {EventDto[]} existingEvents
 * @returns {{ status: 'matched'|'ambiguous'|'none', event?: EventDto, candidates?: EventDto[], matchType?: 'name_date'|'name_near_date'|'date_location_overlap', reason?: string }}
 */
function matchExistingEvent(inputEvent, existingEvents) {
  const normInputName = normalizeEventMatchText(inputEvent.name);
  const normInputLocation = normalizeEventMatchText(inputEvent.location);

  // 第一候補: 正規化イベント名 + 開始日の一致
  const sameNameAndDate = existingEvents.filter(ev =>
    normalizeEventMatchText(ev.eventName) === normInputName &&
    ev.startDate === inputEvent.startDate
  );

  if (sameNameAndDate.length > 0) {
    // 会場が両方設定されていて明確に異なるものは別公演候補として曖昧扱い
    const locationConflicts = [];
    const compatibleMatches = [];

    sameNameAndDate.forEach(ev => {
      const normEvLocation = normalizeEventMatchText(ev.location);
      if (normInputLocation && normEvLocation && normInputLocation !== normEvLocation) {
        locationConflicts.push(ev);
      } else {
        compatibleMatches.push(ev);
      }
    });

    if (compatibleMatches.length === 1 && locationConflicts.length === 0) {
      return { status: 'matched', event: compatibleMatches[0] };
    }

    const allCandidates = compatibleMatches.concat(locationConflicts);
    return {
      status: 'ambiguous',
      candidates: allCandidates,
      matchType: 'name_date',
      reason: locationConflicts.length > 0
        ? `同名・同日ですが会場が異なる既存イベントが見つかりました (${allCandidates.map(e => e.id).join(', ')})。`
        : undefined
    };
  }

  // 第二候補: 正規化イベント名が一致し、開催日が近接（±3日以内または重複）する場合（会場空欄含む）
  const nearMatches = existingEvents.filter(ev => {
    if (normalizeEventMatchText(ev.eventName) !== normInputName) return false;
    const normEvLocation = normalizeEventMatchText(ev.location);
    if (normInputLocation && normEvLocation && normInputLocation !== normEvLocation) {
      return false;
    }
    return isNearOrOverlappingDate(ev.startDate, ev.endDate, inputEvent.startDate, inputEvent.endDate);
  });

  if (nearMatches.length > 0) {
    return {
      status: 'ambiguous',
      candidates: nearMatches,
      matchType: 'name_near_date',
      reason: `同名で開催日が近い既存イベントが見つかりました (${nearMatches.map(e => e.id).join(', ')})。`
    };
  }

  // 第三候補: 名前は一致しないが、開催期間が重なり、かつ正規化した会場が一致する既存イベント（会場空欄時は対象外）
  if (normInputLocation) {
    const overlapLocationMatches = existingEvents.filter(ev => {
      const normEvLocation = normalizeEventMatchText(ev.location);
      if (!normEvLocation || normEvLocation !== normInputLocation) return false;
      return isOverlappingDate(ev.startDate, ev.endDate, inputEvent.startDate, inputEvent.endDate);
    });

    if (overlapLocationMatches.length > 0) {
      return {
        status: 'ambiguous',
        candidates: overlapLocationMatches,
        matchType: 'date_location_overlap',
        reason: `イベント名は異なりますが、開催期間が重なり会場が一致する既存イベントが見つかりました (${overlapLocationMatches.map(e => e.id).join(', ')})。`
      };
    }
  }

  return { status: 'none' };
}

/**
 * 申込一覧を「新規追加」「重複スキップ」「更新候補」に分類する
 * @param {ImportApplicationInput[]} inputApps
 * @param {string} eventId
 * @param {ApplicationDto[]} existingApps
 * @returns {{ toAdd: ImportApplicationInput[], skippedApplications: Array<Object>, warnings: string[] }}
 */
function classifyApplications(inputApps, eventId, existingApps) {
  const toAdd = [];
  const skippedApplications = [];
  const warnings = [];
  const seenKeys = new Set();
  const seenUrlPeriodMap = new Map();

  for (let i = 0; i < inputApps.length; i++) {
    const entry = buildApplicationMatchEntry(inputApps[i], eventId);

    if (checkInRequestDuplicate(entry, seenKeys, seenUrlPeriodMap, skippedApplications, warnings)) {
      continue;
    }

    if (checkExistingApplicationMatch(entry, existingApps, seenKeys, seenUrlPeriodMap, skippedApplications, warnings)) {
      continue;
    }

    recordSeenApplication(entry, seenKeys, seenUrlPeriodMap);
    toAdd.push(entry.app);
  }

  return { toAdd, skippedApplications, warnings };
}

/**
 * 申込照合用の正規化済みキー一式を組み立てる（内部ヘルパー）
 * @param {ImportApplicationInput} app
 * @param {string} eventId
 * @returns {Object}
 */
function buildApplicationMatchEntry(app, eventId) {
  const normApplyName = normalizeEventMatchText(app.applyName);
  const normMethod = normalizeMethodForMatch(app.method);
  const urlSetKey = extractNormalizedUrlSetKey(app.method);
  const startDt = String(app.startDatetime || '').trim();
  const endDt = String(app.endDatetime || '').trim();
  const resultDt = String(app.resultDatetime || '').trim();
  const payEndDt = String(app.payEndDatetime || '').trim();
  const hasPeriod = Boolean(startDt && endDt);
  const urlPeriodKey = (urlSetKey && hasPeriod)
    ? [eventId || '', startDt, endDt, urlSetKey].join('|')
    : '';
  const reqKey = [
    eventId || '',
    normApplyName,
    startDt,
    endDt,
    resultDt,
    payEndDt,
    normMethod
  ].join('|');

  return { app, normApplyName, normMethod, urlSetKey, startDt, endDt, resultDt, payEndDt, hasPeriod, urlPeriodKey, reqKey };
}

/**
 * 同一リクエスト内の重複・更新候補を判定し、該当する場合は結果配列へ追記する（内部ヘルパー）
 * @returns {boolean} 該当してスキップすべき場合は true
 */
function checkInRequestDuplicate(entry, seenKeys, seenUrlPeriodMap, skippedApplications, warnings) {
  const { app, normApplyName, resultDt, payEndDt, urlPeriodKey, reqKey } = entry;

  if (seenKeys.has(reqKey)) {
    skippedApplications.push({
      applyName: app.applyName,
      reason: 'duplicate_in_request',
      existingId: null
    });
    return true;
  }

  if (!urlPeriodKey || !seenUrlPeriodMap.has(urlPeriodKey)) {
    return false;
  }

  const prev = seenUrlPeriodMap.get(urlPeriodKey);
  const sameDates = prev.resultDt === resultDt && prev.payEndDt === payEndDt;
  const sameName = normalizeEventMatchText(prev.applyName) === normApplyName;
  if (sameDates) {
    skippedApplications.push({
      applyName: app.applyName,
      reason: 'duplicate_in_request',
      existingId: null
    });
    if (!sameName) {
      warnings.push(
        `申込「${app.applyName}」は同一リクエスト内の「${prev.applyName}」とURLおよび申込期間が一致していますが、受付名が異なるため重複としてスキップしました。`
      );
    }
  } else {
    skippedApplications.push({
      applyName: app.applyName,
      reason: 'update_candidate',
      existingId: null
    });
    warnings.push(
      `受付「${app.applyName}」は同一リクエスト内の「${prev.applyName}」と申込URLおよび申込期間が一致しますが、当落発表日時または入金締切日時が異なります（更新候補のため自動追加をスキップしました）。`
    );
  }
  return true;
}

/**
 * 既存申込との重複・更新候補を判定し、該当する場合は結果配列へ追記する（内部ヘルパー）
 * @returns {boolean} 該当してスキップすべき場合は true
 */
function checkExistingApplicationMatch(entry, existingApps, seenKeys, seenUrlPeriodMap, skippedApplications, warnings) {
  const { app, normApplyName, normMethod, urlSetKey, startDt, endDt, resultDt, payEndDt, hasPeriod } = entry;

  // 1. 完全一致（正規化受付名 + 全日時 + 正規化method）
  const exactMatch = existingApps.find(ex =>
    normalizeEventMatchText(ex.applyName) === normApplyName &&
    String(ex.startDatetime || '').trim() === startDt &&
    String(ex.endDatetime || '').trim() === endDt &&
    String(ex.resultDatetime || '').trim() === resultDt &&
    String(ex.payEndDatetime || '').trim() === payEndDt &&
    normalizeMethodForMatch(ex.method) === normMethod
  );

  if (exactMatch) {
    skippedApplications.push({
      applyName: app.applyName,
      reason: 'duplicate',
      existingId: exactMatch.id
    });
    recordSeenApplication(entry, seenKeys, seenUrlPeriodMap);
    return true;
  }

  // 2. URL集合 + 申込期間（開始日時・締切日時）一致（URLなし時は対象外）
  const urlPeriodMatches = (urlSetKey && hasPeriod)
    ? existingApps.filter(ex =>
        extractNormalizedUrlSetKey(ex.method) === urlSetKey &&
        String(ex.startDatetime || '').trim() === startDt &&
        String(ex.endDatetime || '').trim() === endDt
      )
    : [];

  if (urlPeriodMatches.length > 0) {
    const fullDateMatch = urlPeriodMatches.find(ex =>
      String(ex.resultDatetime || '').trim() === resultDt &&
      String(ex.payEndDatetime || '').trim() === payEndDt
    );
    const matchedApp = fullDateMatch || urlPeriodMatches[0];
    const sameName = normalizeEventMatchText(matchedApp.applyName) === normApplyName;

    if (fullDateMatch) {
      skippedApplications.push({
        applyName: app.applyName,
        reason: 'duplicate',
        existingId: matchedApp.id
      });
      if (!sameName) {
        warnings.push(
          `申込「${app.applyName}」は既存申込 (${matchedApp.id}「${matchedApp.applyName}」) とURLおよび申込期間・当落・入金締切が一致していますが、受付名が異なるため重複としてスキップしました。`
        );
      }
      recordSeenApplication(entry, seenKeys, seenUrlPeriodMap);
      return true;
    }

    const nameNote = sameName ? '' : `（既存受付名「${matchedApp.applyName}」と受付名が異なります）`;
    skippedApplications.push({
      applyName: app.applyName,
      reason: 'update_candidate',
      existingId: matchedApp.id
    });
    warnings.push(
      `受付「${app.applyName}」は既存申込 (${matchedApp.id}) と申込URLおよび申込期間が一致しますが、当落発表日時または入金締切日時が異なります${nameNote}（更新候補のため自動追加をスキップしました）。`
    );
    return true;
  }

  // 3. 同一イベント・同一受付名だが日時またはURLが異なる場合（締切延長・当落/入金変更等の更新候補）
  const sameNameMatch = existingApps.find(ex =>
    normalizeEventMatchText(ex.applyName) === normApplyName
  );

  if (sameNameMatch) {
    skippedApplications.push({
      applyName: app.applyName,
      reason: 'update_candidate',
      existingId: sameNameMatch.id
    });
    warnings.push(
      `受付「${app.applyName}」は既存申込 (${sameNameMatch.id}) と日時または申込方法が異なります（更新候補のため自動追加をスキップしました）。`
    );
    return true;
  }

  return false;
}

/**
 * 重複判定用の既出集合へ登録する（内部ヘルパー）
 */
function recordSeenApplication(entry, seenKeys, seenUrlPeriodMap) {
  seenKeys.add(entry.reqKey);
  if (entry.urlPeriodKey) {
    seenUrlPeriodMap.set(entry.urlPeriodKey, {
      applyName: entry.app.applyName,
      resultDt: entry.resultDt,
      payEndDt: entry.payEndDt
    });
  }
}

/**
 * 2つの日付範囲が重複しているか判定する
 * @param {string} startA - yyyy-MM-dd
 * @param {string} endA - yyyy-MM-dd
 * @param {string} startB - yyyy-MM-dd
 * @param {string} endB - yyyy-MM-dd
 * @returns {boolean}
 */
function isOverlappingDate(startA, endA, startB, endB) {
  if (!isValidDateString(startA) || !isValidDateString(startB)) return false;
  const effEndA = isValidDateString(endA) ? endA : startA;
  const effEndB = isValidDateString(endB) ? endB : startB;

  return startA <= effEndB && startB <= effEndA;
}

/**
 * 2つの日付範囲が近接または重複しているか判定する
 * @param {string} startA - yyyy-MM-dd
 * @param {string} endA - yyyy-MM-dd
 * @param {string} startB - yyyy-MM-dd
 * @param {string} endB - yyyy-MM-dd
 * @returns {boolean}
 */
function isNearOrOverlappingDate(startA, endA, startB, endB) {
  if (!isValidDateString(startA) || !isValidDateString(startB)) return false;
  if (isOverlappingDate(startA, endA, startB, endB)) return true;

  const msPerDay = 86400000;
  const diffMs = Math.abs(new Date(`${startA}T00:00:00Z`).getTime() - new Date(`${startB}T00:00:00Z`).getTime());
  return (diffMs / msPerDay) <= EVENT_NEAR_DATE_DIFF_DAYS;
}

/**
 * イベント名・会場・受付名の重複判定用に文字列を正規化する
 * 全角・半角の統一（NFKC）、小文字化、空白と装飾記号の除去を行う。
 * 数字（Day1 / Day2 等）は保持する。
 * @param {string} text - 元の文字列
 * @returns {string} 正規化された文字列
 */
function normalizeEventMatchText(text) {
  if (!text) return '';
  return String(text)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\u3000]+/g, '')
    .replace(/[~〜～\-―‐−・･!！?？:：;；,、.。'"’”`´()（）\[\]［］{}｛｝【】『』「」<>＜＞/／\\|`^_*＋+＝=]/g, '');
}

/**
 * 申込方法 (method) の重複判定用に改行コード（LF/CRLF）と各行の前後空白を正規化する
 * @param {string} method - 元の申込方法テキスト
 * @returns {string} 正規化されたテキスト
 */
function normalizeMethodForMatch(method) {
  if (!method) return '';
  return String(method)
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(line => line.trim())
    .join('\n')
    .trim();
}

/**
 * URL の重複判定用正規化（スキーム・ホストの小文字化、末尾スラッシュの除去）を行う
 * @param {string} url - 元のURL文字列
 * @returns {string} 正規化されたURL文字列
 */
function normalizeUrlForMatch(url) {
  if (!url) return '';
  const trimmed = String(url).trim();
  const match = trimmed.match(/^(https?):\/\/([^/?#]+)(.*)$/i);
  if (!match) return trimmed.replace(/\/+$/, '');
  const scheme = match[1].toLowerCase();
  const host = match[2].toLowerCase();
  const rest = match[3].replace(/\/+$/, '');
  return `${scheme}://${host}${rest}`;
}

/**
 * 申込方法 (method) から行ごとに HTTP/HTTPS URL を抽出し、順序非依存・正規化済みのURL集合キーを生成する
 * URL が1件も含まれない場合は空文字を返す。
 * @param {string} method - 元の申込方法テキスト
 * @returns {string} ソート・改行連結した正規化URL集合キー（URLなし時は ''）
 */
function extractNormalizedUrlSetKey(method) {
  if (!method) return '';
  const lines = String(method).replace(/\r\n?/g, '\n').split('\n');
  const urlSet = new Set();

  lines.forEach(line => {
    const matches = line.match(/https?:\/\/[^\s<>"')\]」』]+/gi);
    if (!matches) return;
    matches.forEach(rawUrl => {
      const cleaned = rawUrl.replace(/[、。.,;；]+$/, '');
      const normalized = normalizeUrlForMatch(cleaned);
      if (normalized) urlSet.add(normalized);
    });
  });

  if (urlSet.size === 0) return '';
  return Array.from(urlSet).sort().join('\n');
}
