/* Two-task, browser-local SEQ collection. No audio or filenames enter storage. */
(() => {
  'use strict';
  const prefix = 'haegeum.bridge-study.field.v1.';
  const activeKey = prefix + 'active';
  const memory = new Map();
  let storage;
  let storageScope;
  let state;
  let host;
  let participantButton;
  let changed;
  let preparedPredictions;
  let ready = false;
  let reason = '';
  let identityRequired = false;
  let conditions = {};
  let ui;

  function chooseStorage() {
    for (const name of ['localStorage', 'sessionStorage']) {
      try {
        const target = window[name];
        target.setItem(prefix + 'probe', '1');
        target.removeItem(prefix + 'probe');
        return [target, name];
      } catch { /* Storage is optional in restricted or local-file environments. */ }
    }
    return [{
      getItem: key => memory.get(key) ?? null,
      setItem: (key, value) => memory.set(key, value),
      removeItem: key => memory.delete(key),
      get length() { return memory.size; },
      key: index => Array.from(memory.keys())[index],
    }, 'memory'];
  }

  function idFrom(raw) {
    const found = /^P(\d{1,4})$/i.exec(String(raw ?? '').trim());
    if (!found || Number(found[1]) < 1) return null;
    return 'P' + String(Number(found[1])).padStart(2, '0');
  }

  function fresh(participant = null) {
    return {
      version: 1, participant, targetProtocol: 'endpoints-v2',
      sessionId: participant ? (globalThis.crypto?.randomUUID?.() || String(Date.now()) + '-' + Math.random().toString(36).slice(2)) : null,
      startedAt: participant ? new Date().toISOString() : null,
      rev: 0, task: 1, phase: 'task', responses: [], pending: null, predictions: [],
    };
  }

  // Remove legacy completed snapshots only when the researcher resets this exact ID.
  function legacyKeys(id) {
    const stem = prefix + id + '.completed.';
    const keys = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key?.startsWith(stem) && /^\d+$/.test(key.slice(stem.length))) keys.push(key);
    }
    return keys;
  }

  function withParticipantLock(id, action) {
    if (storageScope === 'localStorage' && location.protocol !== 'file:' && navigator.locks) {
      return navigator.locks.request(prefix + id, action);
    }
    return action();
  }

  function readRecord(id) {
    const raw = storage.getItem(prefix + id);
    if (!raw) return null;
    const record = JSON.parse(raw);
    if (!record || record.version !== 1 || record.participant !== id || !record.sessionId ||
        !Number.isInteger(record.rev) || !Array.isArray(record.responses) ||
        ![1, 2].includes(record.task) || !['task', 'survey', 'done'].includes(record.phase) ||
        (record.phase === 'survey' && !record.pending) ||
        record.responses.length !== (record.phase === 'done' ? 2 : record.task - 1)) {
      throw new Error('참여 기록을 읽을 수 없습니다. 연구자에게 알려 주세요.');
    }
    // Untagged sessions began before the task targets changed.
    record.targetProtocol ??= 'legacy-v1';
    record.predictions ??= [];
    delete record.run;
    return record;
  }

  function currentId() {
    try {
      // Per-tab active pointer allows a second tab to use a different participant.
      return idFrom(window.sessionStorage.getItem(activeKey) || storage.getItem(activeKey));
    } catch { return idFrom(storage.getItem(activeKey)); }
  }

  function selectId(id) {
    storage.setItem(activeKey, id);
    try { window.sessionStorage.setItem(activeKey, id); } catch { /* optional pointer */ }
  }

  function showIssue(text) {
    ui.issue.textContent = text;
    if (ui.identity.open) ui.idError.textContent = text;
    if (ui.survey.open) ui.surveyError.textContent = text;
  }

  async function update(transform) {
    // A response opened before a reset must never be written into the new session.
    const expected = state;
    try {
      return await withParticipantLock(expected.participant, () => {
        if (expected !== state) return false;
        const saved = readRecord(expected.participant);
        if (!saved || saved.sessionId !== expected.sessionId || saved.rev !== expected.rev) {
          if (saved) {
            state = saved;
            ready = false;
            conditions = {};
            refresh(true, saved.sessionId !== expected.sessionId);
          }
          showIssue('다른 화면에서 기록이 변경되었습니다. 현재 과업을 확인해 주세요.');
          return false;
        }
        const next = transform(saved);
        if (!next) return false;
        next.rev += 1;
        storage.setItem(prefix + next.participant, JSON.stringify(next));
        state = next;
        ui.issue.textContent = '';
        return true;
      });
    } catch {
      showIssue('응답을 저장할 수 없습니다. 이 창을 유지하고 브라우저 저장 공간을 확인한 뒤 다시 시도해 주세요.');
      return false;
    }
  }

  function safeConditions(metadata) {
    const number = value => {
      if (value === '' || value === null || value === undefined) return null;
      const n = Number(value);
      return Number.isFinite(n) && n >= 5 && n <= 10 ? n : null;
    };
    const loc = /^([12])$/.exec(String(metadata.location ?? '').replace(/^위치\s*/, ''));
    const pitch = { Ed: 'E♭', Ad: 'A♭', 'E♭': 'E♭', 'A♭': 'A♭' };
    return {
      sourceMm: number(metadata.sourceMm ?? metadata.current),
      sourceDigest: /^[0-9a-f]{64}$/.test(metadata.sourceDigest || '') ? metadata.sourceDigest : null,
      targetMm: number(metadata.targetMm ?? metadata.target),
      location: loc ? Number(loc[1]) : null,
      position: Object.hasOwn(pitch, metadata.position) ? pitch[metadata.position] : null,
    };
  }

  // A result revisited in another task or rebuilt after a reload is the same
  // chart when both its baseline and requested thickness are unchanged.
  async function savePrediction(sessionId, prediction) {
    if (!state.participant || state.sessionId !== sessionId || state.phase !== 'task' ||
        state.task !== prediction.task) return false;
    const existing = state.predictions.findIndex(p => p.baselineId === prediction.baselineId &&
        p.targetMm === prediction.targetMm);
    if (existing >= 0) return existing + 1;
    const ok = await update(saved => {
      saved.predictions.push(prediction);
      return saved;
    });
    return ok ? state.predictions.length : 0;
  }

  const style = `
    #study-controls {font:inherit}
    .study-actions {display:flex;flex-wrap:wrap;gap:.45rem;align-items:center}
    .study-button {font:inherit;font-weight:650;cursor:pointer;min-height:44px;padding:.4rem .85rem;border-radius:7px;background:#fff;color:var(--accent,#354f80);border:1px solid #788394}
    .study-button:disabled {opacity:.5;cursor:not-allowed}
    .study-hint,.study-note,.study-error {font-size:.875rem;line-height:1.5;margin:.3rem 0 .45rem;overflow-wrap:anywhere}
    .study-hint:empty,.study-note:empty,.study-error:empty {display:none}
    .study-error {color:#a92312}
    .study-dialog {box-sizing:border-box;width:min(31rem,calc(100vw - 1rem));max-width:none;max-height:calc(100dvh - 1rem);margin:auto;padding:1.25rem;border:1px solid var(--rule,#d6dae1);border-radius:12px;background:#fff;color:var(--ink,#202c3c);font-family:inherit;text-align:left;box-shadow:0 16px 56px #26314b38;color-scheme:light}
    .study-dialog::backdrop {background:rgba(29,37,52,.47)}
    .study-dialog h2 {color:inherit;margin:0 0 .7rem;font-size:1.25rem;font-weight:750}
    .study-dialog p,.study-dialog label {line-height:1.55}
    .study-dialog .study-label {display:block;font-weight:650;margin:.45rem 0 .25rem}
    .study-dialog input[type=text] {box-sizing:border-box;width:100%;min-height:44px;border:1px solid #788394;border-radius:7px;background:#fff;color:inherit;font:inherit;padding:.45rem .65rem}
    #study-reset {margin-right:auto;color:#913c32}
    .study-dialog .study-actions {justify-content:flex-end;margin-top:.85rem}
    .study-dialog .study-primary {background:var(--accent,#354f80);border-color:var(--accent,#354f80);color:white}
    .study-dialog .study-button:focus-visible,.study-dialog input:focus-visible,#study-controls button:focus-visible {outline:3px solid var(--accent,#354f80);outline-offset:3px}
    .study-dialog fieldset {border:0;margin:0;padding:0}
    .study-dialog legend {font-size:1.03rem;margin:0 0 .6rem;font-weight:650}
    .study-scale {display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:.3rem}
    .study-scale label {position:relative;cursor:pointer;display:block}
    .study-scale span {display:grid;place-items:center;min-height:44px;border:1px solid #788394;border-radius:7px;font-weight:650}
    .study-scale input {position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer}
    .study-scale input:focus-visible + span {outline:3px solid var(--accent,#354f80);outline-offset:2px}
    .study-scale input:checked + span {color:#fff;background:var(--accent,#354f80);border-color:var(--accent,#354f80);box-shadow:inset 0 0 0 2px var(--accent,#354f80),inset 0 0 0 3px #fff}
    .study-scale-ends {display:flex;justify-content:space-between;color:var(--muted,#596575);font-size:.875rem;margin-top:.3rem}
    @media(max-width:560px){.study-button{min-height:46px;padding:.4rem .8rem;font-size:.9375rem}.study-dialog{padding:1rem}.study-dialog h2{font-size:1.15rem}.study-dialog input[type=text]{min-height:46px}.study-scale span{min-height:48px}}
    @media(max-width:400px){.study-dialog{padding:.9rem}.study-scale{gap:.2rem}}
    @media(max-width:375px){
      #study-seq-dialog {width:calc(100vw - 4px);padding-inline:.75rem}
      .study-scale {gap:1px;margin-inline:min(0px,calc(50vw - 172px))}
    }
  `;

  function installMarkup() {
    const radios = Array.from({length: 7}, (_, index) => {
      const n = index + 1;
      const label = n === 1 ? '1점 매우 어려웠다' : n === 7 ? '7점 매우 쉬웠다' : n + '점';
      return `<label><input type="radio" name="seq" value="${n}" aria-label="${label}"><span>${n}</span></label>`;
    }).join('');
    host.innerHTML = `
      <p id="study-hint" class="study-hint"></p>
      <div class="study-actions"><button id="study-finish" type="button" class="study-button"></button>
      <button id="study-stop" type="button" class="study-button" hidden>미완료로 과업 종료</button>
      <button id="study-qr" type="button" class="study-button study-primary" hidden>결과 QR 보기</button>
      <button id="study-download" type="button" class="study-button" hidden>그래프 엑셀 다운로드</button>
      <button id="study-csv" type="button" class="study-button" hidden>과업별 SEQ 요약 CSV 다운로드</button></div>
      <p id="study-notice" class="study-note" role="status"></p>
      <p id="study-issue" class="study-error" role="alert"></p>
      <dialog class="study-dialog" id="study-id-dialog" aria-labelledby="study-id-title">
        <form id="study-id-form" novalidate>
          <h2 id="study-id-title">참여자 번호 입력</h2>
          <p id="study-id-intro">연구자가 안내한 참여자 번호를 입력해 주세요. 번호를 입력해야 실험을 시작할 수 있습니다.</p>
          <label for="study-id-input" class="study-label">참여자 번호</label>
          <input id="study-id-input" type="text" placeholder="P01" autocomplete="off" maxlength="5" spellcheck="false" autocapitalize="characters" aria-describedby="study-id-intro study-id-summary study-id-error" required>
          <p id="study-id-summary" class="study-note"></p>
          <p id="study-id-error" class="study-error" role="alert"></p>
          <div class="study-actions"><button id="study-reset" class="study-button" type="button" disabled>과업 초기화</button><button class="study-button" type="button" id="study-id-close">닫기</button><button id="study-id-apply" class="study-button study-primary" type="submit">실험 시작</button></div>
        </form>
      </dialog>
      <dialog class="study-dialog" id="study-stop-dialog" aria-labelledby="study-stop-title">
        <h2 id="study-stop-title">이 과업을 미완료로 종료할까요?</h2>
        <p>지금까지 시도한 과업을 미완료로 기록하고 난이도 설문으로 이동합니다.</p>
        <div class="study-actions"><button class="study-button" type="button" id="study-keep">과업 계속하기</button>
        <button class="study-button study-primary" type="button" id="study-confirm-stop">미완료로 종료</button></div>
      </dialog>
      <dialog class="study-dialog" id="study-seq-dialog" aria-labelledby="study-seq-title">
        <form id="study-seq-form" novalidate>
          <h2 id="study-seq-title">과업 난이도 설문</h2>
          <fieldset><legend>방금 수행한 과업은 전반적으로 얼마나 어렵거나 쉬웠나요?</legend>
            <div class="study-scale">${radios}</div>
            <div class="study-scale-ends" aria-hidden="true"><span>매우 어려웠다</span><span>매우 쉬웠다</span></div>
          </fieldset>
          <p id="study-seq-error" class="study-error" role="alert"></p>
          <div class="study-actions"><button class="study-button" type="button" id="study-seq-close">나중에 응답</button><button class="study-button study-primary" type="submit" id="study-seq-submit"></button></div>
        </form>
      </dialog>`;
    const sheet = document.createElement('style');
    sheet.textContent = style;
    document.head.append(sheet);
    const byId = id => host.querySelector('#study-' + id);
    ui = {
      issue: byId('issue'), hint: byId('hint'), notice: byId('notice'), finish: byId('finish'), download: byId('download'), csv: byId('csv'), qr: byId('qr'),
      stop: byId('stop'), stopDialog: byId('stop-dialog'),
      identity: byId('id-dialog'), idForm: byId('id-form'), idInput: byId('id-input'), idError: byId('id-error'), idSummary: byId('id-summary'),
      apply: byId('id-apply'), reset: byId('reset'), idClose: byId('id-close'),
      survey: byId('seq-dialog'), surveyForm: byId('seq-form'), surveyTitle: byId('seq-title'), surveyButton: byId('seq-submit'), surveyError: byId('seq-error'),
    };
    ui.idClose.addEventListener('click', () => ui.identity.close());
    ui.identity.addEventListener('close', () => {
      if (participantButton) participantButton.hidden = !state?.participant;
    });
    ui.identity.addEventListener('cancel', event => { if (identityRequired) event.preventDefault(); });
    byId('seq-close').addEventListener('click', () => ui.survey.close());
    ui.finish.addEventListener('click', () => finishTask('completed'));
    ui.stop.addEventListener('click', () => {
      if (state.participant && state.phase === 'task' && !ready && conditions.attempted) ui.stopDialog.showModal();
    });
    byId('keep').addEventListener('click', () => ui.stopDialog.close());
    byId('confirm-stop').addEventListener('click', () => {
      ui.stopDialog.close();
      finishTask('incomplete');
    });
    ui.qr.addEventListener('click', showQR);
    ui.download.addEventListener('click', () => downloadResults('xlsx'));
    ui.csv.addEventListener('click', downloadCSV);
    ui.idInput.addEventListener('input', describeParticipant);
    ui.reset.addEventListener('click', resetParticipant);
    ui.idForm.addEventListener('submit', assign);
    ui.surveyForm.addEventListener('submit', submitAnswer);
  }

  function render() {
    const done = state.phase === 'done';
    ui.csv.hidden = ui.download.hidden = ui.qr.hidden = !done;
    ui.finish.hidden = done;
    ui.finish.textContent = state.phase === 'survey' ? `T${state.task} 설문 계속하기` : `T${state.task} 과업 완료`;
    ui.stop.hidden = !(state.participant && state.phase === 'task' && !ready && conditions.attempted === true);
    ui.finish.disabled = !state.participant || done || (state.phase === 'task' && !ready);
    ui.hint.textContent = done ? '두 과업의 응답을 저장했습니다. 결과 QR을 연구자에게 보여 주세요.' : state.phase === 'survey' ?
      '과업을 종료했습니다. 난이도 설문에 응답해 주세요.' : !state.participant ?
      '실험을 시작하려면 참여자 번호를 입력해 주세요.' : reason;
    ui.notice.textContent = storageScope === 'memory' ?
      '이 브라우저는 응답을 임시 보관합니다. 결과 파일을 받을 때까지 창을 유지해 주세요.' :
      storageScope === 'sessionStorage' ? '이 브라우저는 현재 탭에서만 응답을 보관합니다.' : '';
  }

  function snapshot() {
    return JSON.parse(JSON.stringify(state));
  }

  function refresh(restoreSurvey = false, resetAudio = false, adoptPrepared = false) {
    render();
    changed(snapshot(), resetAudio, adoptPrepared);
    if (ui.survey.open && state.phase !== 'survey') ui.survey.close();
    if (ui.stopDialog.open && ui.stop.hidden) ui.stopDialog.close();
    if (restoreSurvey && state.phase === 'survey') openSurvey();
  }

  function openParticipant(required = false) {
    if (!ui || ui.identity.open) return;
    if (participantButton) participantButton.hidden = true;
    identityRequired = !!required;
    ui.idClose.hidden = identityRequired;
    ui.reset.hidden = identityRequired;
    if (ui.survey.open) ui.survey.close();
    ui.idInput.value = state.participant || '';
    describeParticipant();
    ui.identity.showModal();
    ui.idInput.focus();
    ui.idInput.select();
  }

  function describeParticipant() {
    const id = idFrom(ui.idInput.value);
    ui.idError.textContent = '';
    ui.reset.disabled = true;
    ui.apply.textContent = '실험 시작';
    ui.idSummary.textContent = '연구자가 안내한 참여자 번호를 입력해 주세요.';
    if (!id) return;
    try {
      const saved = readRecord(id);
      ui.reset.disabled = !saved && !legacyKeys(id).length;
      if (!saved) return;
      ui.apply.textContent = saved.phase === 'done' ? '완료 기록 열기' : '실험 이어하기';
      ui.idSummary.textContent = saved.phase === 'done'
        ? id + '의 두 과업이 완료되었습니다.'
        : id + '의 T' + saved.task + ' 진행 기록이 있습니다.';
    } catch { ui.idError.textContent = '저장된 실험을 확인할 수 없습니다.'; }
  }

  async function applyParticipant(reset) {
    const id = idFrom(ui.idInput.value);
    if (!id) {
      ui.idError.textContent = 'P01과 같이 P와 참여자 번호를 입력해 주세요.';
      ui.idInput.focus();
      return;
    }
    if (ui.apply.disabled || (reset && ui.reset.disabled)) return;
    try {
      const expected = storage.getItem(prefix + id);
      if (reset && !window.confirm(id + '의 과업 기록, SEQ 응답과 예측음 그래프 수치를 모두 지우고 T1부터 시작할까요?')) return;
      ui.apply.disabled = true;
      ui.reset.disabled = true;
      await withParticipantLock(id, () => {
        if (!ui.identity.open || idFrom(ui.idInput.value) !== id) return;
        if (reset && expected !== storage.getItem(prefix + id)) {
          describeParticipant();
          ui.idError.textContent = '다른 화면에서 기록이 변경되었습니다. 확인 후 다시 눌러 주세요.';
          return;
        }
        const saved = reset ? null : readRecord(id);
        const next = saved || fresh(id);
        if (reset) {
          if (expected) window.FieldCache.remove(id, JSON.parse(expected).sessionId).catch(() => {});
          for (const key of legacyKeys(id)) storage.removeItem(key);
        }
        const adopt = !reset && !state.participant && next.task === 1 && next.rev === 0;
        const prepared = adopt ? preparedPredictions() : [];
        if (prepared.length) {
          next.predictions = prepared;
          next.rev++;
        }
        if (!saved || prepared.length) storage.setItem(prefix + id, JSON.stringify(next));
        selectId(id);
        if (state.sessionId !== next.sessionId) {
          ready = false;
          reason = '';
          conditions = {};
        }
        state = next;
        identityRequired = false;
        ui.identity.close();
        ui.issue.textContent = '';
        refresh(true, reset, adopt);
      });
    } catch {
      ui.idError.textContent = '참여 기록을 변경할 수 없습니다. 브라우저 저장 공간을 확인해 주세요.';
    } finally {
      ui.apply.disabled = false;
      if (ui.identity.open) {
        const error = ui.idError.textContent;
        describeParticipant();
        if (error) ui.idError.textContent = error;
      }
    }
  }

  function assign(event) {
    event.preventDefault();
    return applyParticipant(false);
  }

  function resetParticipant() {
    return applyParticipant(true);
  }

  async function finishTask(outcome) {
    if (!state.participant || state.phase === 'done') return;
    if (state.phase === 'survey') return openSurvey();
    if (outcome === 'completed' ? !ready : ready || conditions.attempted !== true) return;
    const metadata = safeConditions(conditions);
    const ok = await update(saved => {
      if (saved.phase !== 'task') return null;
      saved.pending = {task: saved.task, outcome, completedAt: new Date().toISOString(), ...metadata};
      saved.phase = 'survey';
      return saved;
    });
    if (ok) refresh(true);
  }

  function openSurvey() {
    if (state.phase !== 'survey' || ui.identity.open) return;
    const token = state.sessionId + '-' + state.task;
    if (ui.survey.dataset.token !== token) {
      ui.surveyForm.reset();
      ui.survey.dataset.token = token;
    }
    ui.surveyTitle.textContent = `T${state.task} 과업 난이도`;
    ui.surveyButton.textContent = state.task === 1 ? '응답 저장 · 다음 과업' : '완료 · 결과 QR 보기';
    ui.surveyError.textContent = '';
    if (!ui.survey.open) ui.survey.showModal();
  }

  async function submitAnswer(event) {
    event.preventDefault();
    if (state.phase !== 'survey') return;
    const selection = ui.surveyForm.querySelector('input[name="seq"]:checked');
    if (!selection) {
      ui.surveyError.textContent = '1점부터 7점 중 하나를 선택해 주세요.';
      ui.surveyForm.querySelector('input').focus();
      return;
    }
    const score = Number(selection.value);
    if (!Number.isInteger(score) || score < 1 || score > 7) return;
    const ok = await update(saved => {
      if (saved.phase !== 'survey' || saved.pending?.task !== saved.task || saved.responses.length !== saved.task - 1) return null;
      saved.responses.push({...saved.pending, score, answeredAt: new Date().toISOString()});
      saved.pending = null;
      saved.phase = saved.task === 1 ? 'task' : 'done';
      saved.task = 2;
      return saved;
    });
    if (!ok) return;
    ready = false;
    reason = '';
    conditions = {};
    ui.survey.close();
    refresh();
    if (state.phase === 'done') { ui.qr.focus(); showQR(); }
  }

  // 결과는 QR로 연구자에게 넘긴다. QR을 만들 수 없으면 엑셀 파일로 대신한다.
  function showQR() {
    if (state?.phase !== 'done') return;
    try { window.ResultQR.open(snapshot()); }
    catch { showIssue('결과 QR을 만들 수 없습니다. 그래프 엑셀 다운로드를 눌러 주세요.'); }
  }

  function koreanTime(iso) {
    return new Date(new Date(iso).getTime() + 9 * 3600000).toISOString().replace('T', ' ').replace('Z', '+09:00');
  }

  function downloadCSV() {
    return downloadResults('csv');
  }

  function downloadResults(format) {
    const record = state;
    if (!record || record.phase !== 'done' || record.responses.length !== 2) return false;
    const workbook = format === 'xlsx';
    try {
      const data = workbook ? window.StudyWorkbook.build(record, koreanTime) : window.StudyGraphs.toCSV(record, koreanTime);
      const type = workbook ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv;charset=utf-8;';
      const url = URL.createObjectURL(new Blob([data], {type}));
      const anchor = document.createElement('a');
      anchor.href = url;
      const name = workbook ? '해금_청취결과' : '해금_SEQ';
      anchor.download = `${name}_${record.participant}_${koreanTime(record.responses[1].answeredAt).slice(0, 10)}.${format}`;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      ui.issue.textContent = '';
      return true;
    } catch {
      showIssue('응답은 저장되었습니다. ' + (workbook ? '그래프 엑셀 다운로드' : '과업별 SEQ 요약 CSV 다운로드') + '를 눌러 주세요.');
      return false;
    }
  }

  function init({onChange = () => {}, getPreparedPredictions = () => []} = {}) {
    if (host) return snapshot();
    host = document.getElementById('study-controls');
    if (!host) throw new Error('연구 진행 영역을 찾을 수 없습니다.');
    participantButton = document.getElementById('participant');
    changed = onChange;
    preparedPredictions = getPreparedPredictions;
    [storage, storageScope] = chooseStorage();
    state = fresh();
    installMarkup();
    try {
      const id = currentId();
      if (id) state = readRecord(id) || fresh();
    } catch { showIssue('이전 기록을 열 수 없습니다. 참여자 번호를 확인해 주세요.'); }
    window.addEventListener('storage', event => {
      if (state.participant && event.key === prefix + state.participant) {
        try {
          const other = readRecord(state.participant);
          if (!other || (other.sessionId === state.sessionId && other.rev === state.rev)) return;
          const reset = state.sessionId !== other.sessionId;
          state = other;
          ready = false;
          conditions = {};
          refresh(true, reset);
          if (ui.identity.open) describeParticipant();
        } catch { showIssue('다른 창의 응답을 불러올 수 없습니다.'); }
      }
    });
    refresh(true);
    openParticipant(true);
    return snapshot();
  }

  function setReady(value, hint = '', metadata = {}) {
    ready = !!value;
    reason = String(hint || '');
    conditions = metadata || {};
    if (ui) render();
  }

  window.StudySession = {init, setReady, openParticipant, downloadCSV, savePrediction};
})();
