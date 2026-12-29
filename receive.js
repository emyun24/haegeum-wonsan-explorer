/* 연구자 기기: 참여자 QR을 읽어 이 브라우저에 모으고 엑셀로 내보낸다. */
(() => {
  'use strict';
  const KEY = 'haegeum.received.v2', PARTS = KEY + '.parts', byId = id => document.getElementById(id);
  let records = [];

  const time = iso => iso ? new Date(new Date(iso).getTime() + 9 * 3600000).toISOString().replace('T', ' ').replace('Z', '+09:00') : '';
  const same = (a, b) => a.participant === b.participant && a.startedAt === b.startedAt;
  function status(text, kind = '') {
    byId('status').textContent = text; byId('status').dataset.kind = kind;
  }
  function save(next) {
    try { localStorage.setItem(KEY, JSON.stringify(next)); records = next; render(); return true; }
    catch { status('이 브라우저에 저장할 수 없습니다. 받은 결과를 엑셀로 내려받고 저장 공간을 확인해 주세요.', 'error'); return false; }
  }
  function valid(r) {
    return r && /^P\d{2,4}$/.test(r.participant) && typeof r.startedAt === 'string' && Array.isArray(r.responses) && r.responses.length === 2 && Array.isArray(r.predictions);
  }

  function download(name, data, type) {
    const link = document.createElement('a'), url = URL.createObjectURL(new Blob([data], {type}));
    link.href = url; link.download = name; document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  function render() {
    byId('total').textContent = records.length ? records.length + '건' : '';
    byId('empty').hidden = records.length > 0; byId('table').hidden = !records.length;
    byId('rows').replaceChildren(...[...records].reverse().map(r => {
      const row = document.createElement('tr');
      const score = t => { const a = r.responses.find(x => x.task === t); return a ? a.score + (a.outcome === 'incomplete' ? ' (미완료)' : '') : ''; };
      const names = ['참여자', '참여 시작', 'T1 SEQ', 'T2 SEQ', '예측음'];
      [r.participant, time(r.startedAt).slice(0, 16), score(1), score(2), r.predictions.length + '개'].forEach((value, i) => { const cell = document.createElement('td'); cell.textContent = value; cell.dataset.name = names[i]; row.append(cell); });
      const cell = document.createElement('td'), excel = document.createElement('button'), remove = document.createElement('button');
      excel.type = remove.type = 'button'; excel.textContent = '결과 엑셀 다운로드'; excel.className = 'primary'; remove.textContent = '삭제'; remove.dataset.remove = 'true';
      excel.setAttribute('aria-label', r.participant + ' 결과 엑셀 다운로드'); remove.setAttribute('aria-label', r.participant + ' 결과 삭제');
      excel.addEventListener('click', () => download('해금_청취결과_' + r.participant + '_' + time(r.responses[1].answeredAt).slice(0, 10) + '.xlsx', StudyWorkbook.build(r, time), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'));
      remove.addEventListener('click', () => {
        if (confirm(r.participant + '의 결과를 이 기기에서 삭제할까요? 되돌릴 수 없습니다.')) { reload(); if (save(records.filter(x => !same(x, r)))) status(''); }
      });
      cell.append(excel, remove); row.append(cell); return row;
    }));
  }

  // 다른 탭에서 받은 결과를 덮어쓰지 않도록, 저장 직전에 늘 최신 목록을 읽는다.
  function reload() { records = JSON.parse(localStorage.getItem(KEY) || '[]').filter(valid); }
  function waiting() { try { return JSON.parse(localStorage.getItem(PARTS) || 'null'); } catch { return null; } }
  function receive(text) {
    const part = ResultCode.readPart(text);
    if (!part) return status('이 실험의 결과 QR이 아닙니다.', 'error');
    let parts = waiting();
    if (!parts || parts.id !== part.id || parts.total !== part.total) parts = {id: part.id, total: part.total, got: Array(part.total).fill(null)};
    parts.got[part.index - 1] = part.text;
    const left = parts.got.map((t, i) => t ? 0 : i + 1).filter(Boolean);
    if (left.length) {
      try { localStorage.setItem(PARTS, JSON.stringify(parts)); } catch { return status('이 브라우저에 저장할 수 없습니다. 저장 공간을 확인해 주세요.', 'error'); }
      return status('QR ' + parts.total + '장 중 ' + (parts.total - left.length) + '장을 받았습니다. 참여자 화면에서 ' + left.join(', ') + '번째 QR을 이어서 찍어 주세요.');
    }
    try {
      const record = ResultCode.fromParts(parts.got);
      if (!valid(record)) throw new Error('결과 형식을 확인할 수 없습니다.');
      record.receivedAt = new Date().toISOString();
      reload();
      const known = records.some(r => same(r, record)), sameNumber = records.some(r => r.participant === record.participant && !same(r, record));
      if (!save([...records.filter(r => !same(r, record)), record])) return;
      status(record.participant + (known ? ' 결과는 이미 받았습니다. 같은 내용으로 다시 저장했습니다.' : ' 결과를 저장했습니다.') + (sameNumber ? ' 같은 번호의 다른 기록이 있으니 확인해 주세요.' : ''), sameNumber ? 'error' : 'done');
      navigator.vibrate?.(200);
    } catch (e) { status(e.message, 'error'); }
    localStorage.removeItem(PARTS);
  }
  // 기본 카메라로 찍으면 결과가 주소의 # 뒤에 실려 온다. 저장한 뒤 주소에서는 지운다.
  function receiveAddress() {
    if (location.hash.length < 2) return;
    const text = location.hash;
    history.replaceState(null, '', location.pathname);
    receive(text);
  }

  try { reload(); } catch { status('저장된 결과를 읽을 수 없습니다.', 'error'); }
  render();
  receiveAddress();
  window.addEventListener('hashchange', receiveAddress);
  window.addEventListener('storage', e => { if (e.key === KEY) { reload(); render(); } });
})();
