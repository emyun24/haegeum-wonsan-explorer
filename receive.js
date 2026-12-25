/* 연구자 기기: 참여자 QR을 읽어 이 브라우저에 모으고 엑셀·CSV로 내보낸다. */
(() => {
  'use strict';
  const KEY = 'haegeum.received.v1', PARTS = KEY + '.parts', byId = id => document.getElementById(id);
  const video = byId('video'), canvas = document.createElement('canvas'), brush = canvas.getContext('2d', {willReadFrequently: true});
  let records = [], stream = null, lastSaved = '', running = 0;

  ZXingWASM.prepareZXingModule({overrides: {locateFile: file => file}});

  const time = iso => iso ? new Date(new Date(iso).getTime() + 9 * 3600000).toISOString().replace('T', ' ').replace('Z', '+09:00') : '';
  const same = (a, b) => a.participant === b.participant && a.startedAt === b.startedAt;
  function status(id, text, kind = '') {
    byId(id).textContent = text; byId(id).dataset.error = String(kind === 'error'); byId(id).dataset.done = String(kind === 'done');
  }
  function save(next) {
    try { localStorage.setItem(KEY, JSON.stringify(next)); records = next; render(); return true; }
    catch { status('list-status', '이 브라우저에 저장할 수 없습니다. 전체 백업을 내려받고 저장 공간을 확인해 주세요.', 'error'); return false; }
  }
  function valid(r) {
    return r && /^P\d{2,4}$/.test(r.participant) && typeof r.startedAt === 'string' && Array.isArray(r.responses) && r.responses.length === 2 && Array.isArray(r.predictions);
  }

  function download(name, data, type) {
    const link = document.createElement('a'), url = URL.createObjectURL(new Blob([data], {type}));
    link.href = url; link.download = name; document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  const today = () => time(new Date().toISOString()).slice(0, 10);
  const csv = rows => '\uFEFF' + rows.map(row => row.map(v => '"' + String(v ?? '').replace(/"/g, '""') + '"').join(',')).join('\r\n') + '\r\n';
  const pitch = code => ({Ed: 'E♭', Ad: 'A♭'}[code] || code || '');
  function seqCSV() {
    return records.map((r, i) => { const text = StudyGraphs.toCSV(r, time); return i ? text.slice(text.indexOf('\r\n') + 2) : text; }).join('');
  }
  function graphCSV() {
    const rows = [['참여자 번호', '참여 시작 시각(KST)', '예측 번호', '과업', '생성 시각(KST)', '현재 두께(mm)', '목표 두께(mm)', '배치 위치', '운지 포지션', '현', '음', '주파수(Hz)', '기준음 상대 세기(dB)', '예측음 상대 세기(dB)', '적용 보정량(dB)']];
    for (const r of records) r.predictions.forEach((g, i) => g.notes.forEach(n => g.frequencies.forEach((f, k) =>
      rows.push([r.participant, time(r.startedAt), i + 1, 'T' + g.task, time(g.generatedAt), g.sourceMm, g.targetMm, g.location, pitch(g.position), n.string, n.label, f, n.inputDb[k], n.outputDb[k], n.gainDb[k]]))));
    return csv(rows);
  }

  function render() {
    byId('total').textContent = records.length ? records.length + '건' : '';
    byId('empty').hidden = records.length > 0; byId('table').hidden = byId('export-actions').hidden = !records.length;
    byId('rows').replaceChildren(...records.map(r => {
      const row = document.createElement('tr');
      const score = t => { const a = r.responses.find(x => x.task === t); return a ? a.score + (a.outcome === 'incomplete' ? ' (미완료)' : '') : ''; };
      const names = ['참여자', '참여 시작', 'T1 SEQ', 'T2 SEQ', '예측음'];
      [r.participant, time(r.startedAt).slice(0, 16), score(1), score(2), r.predictions.length + '개'].forEach((value, i) => { const cell = document.createElement('td'); cell.textContent = value; cell.dataset.name = names[i]; row.append(cell); });
      const cell = document.createElement('td'), excel = document.createElement('button'), remove = document.createElement('button');
      excel.type = remove.type = 'button'; excel.textContent = '엑셀'; remove.textContent = '삭제'; remove.dataset.remove = 'true';
      excel.setAttribute('aria-label', r.participant + ' 엑셀 내려받기'); remove.setAttribute('aria-label', r.participant + ' 결과 삭제');
      excel.addEventListener('click', () => download('해금_청취결과_' + r.participant + '_' + time(r.responses[1].answeredAt).slice(0, 10) + '.xlsx', StudyWorkbook.build(r, time), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'));
      remove.addEventListener('click', () => {
        if (confirm(r.participant + '의 결과를 이 기기에서 삭제할까요? 되돌릴 수 없습니다.')) { reload(); if (save(records.filter(x => !same(x, r)))) lastSaved = ''; }
      });
      cell.append(excel, remove); row.append(cell); return row;
    }));
  }

  // 다른 탭에서 받은 결과를 덮어쓰지 않도록, 저장 직전에 늘 최신 목록을 읽는다.
  function reload() { records = JSON.parse(localStorage.getItem(KEY) || '[]').filter(valid); }
  function waiting() { try { return JSON.parse(localStorage.getItem(PARTS) || 'null'); } catch { return null; } }
  function receive(text) {
    const part = ResultCode.readPart(text);
    if (!part) return status('scan-status', '이 실험의 결과 QR이 아닙니다.', 'error');
    if (part.id === lastSaved) return;
    let parts = waiting();
    if (!parts || parts.id !== part.id || parts.total !== part.total) parts = {id: part.id, total: part.total, got: Array(part.total).fill(null)};
    parts.got[part.index - 1] = part.text;
    const left = parts.got.map((t, i) => t ? 0 : i + 1).filter(Boolean);
    if (left.length) {
      try { localStorage.setItem(PARTS, JSON.stringify(parts)); } catch { return status('scan-status', '이 브라우저에 저장할 수 없습니다. 저장 공간을 확인해 주세요.', 'error'); }
      return status('scan-status', 'QR ' + parts.total + '장 중 ' + (parts.total - left.length) + '장을 받았습니다. 참여자 화면에서 ' + left.join(', ') + '번째 QR을 이어서 찍어 주세요.');
    }
    try {
      const record = ResultCode.fromParts(parts.got);
      if (!valid(record)) throw new Error('결과 형식을 확인할 수 없습니다.');
      record.receivedAt = new Date().toISOString();
      reload();
      const known = records.some(r => same(r, record)), sameNumber = records.some(r => r.participant === record.participant && !same(r, record));
      if (!save([...records.filter(r => !same(r, record)), record])) return status('scan-status', '결과를 저장하지 못했습니다.', 'error');
      lastSaved = part.id;
      status('scan-status', record.participant + (known ? ' 결과는 이미 받았습니다. 같은 내용으로 다시 저장했습니다.' : ' 결과를 저장했습니다.') + (sameNumber ? ' 같은 번호의 다른 기록이 있으니 확인해 주세요.' : ''), sameNumber ? 'error' : 'done');
      navigator.vibrate?.(200);
    } catch (e) { status('scan-status', e.message, 'error'); }
    localStorage.removeItem(PARTS);
  }
  // 기본 카메라로 찍으면 결과가 주소의 # 뒤에 실려 온다. 저장한 뒤 주소에서는 지운다.
  function receiveAddress() {
    if (location.hash.length < 2) return;
    const text = location.hash;
    history.replaceState(null, '', location.pathname);
    lastSaved = ''; receive(text);
  }

  async function read() {
    const scale = Math.min(1, 1920 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.round(video.videoWidth * scale); canvas.height = Math.round(video.videoHeight * scale);
    brush.drawImage(video, 0, 0, canvas.width, canvas.height);
    const found = await ZXingWASM.readBarcodes(brush.getImageData(0, 0, canvas.width, canvas.height), {formats: ['QRCode'], tryHarder: true, maxNumberOfSymbols: 1});
    return found.filter(f => f.isValid).map(f => f.text);
  }
  async function loop(token) {
    while (token === running && stream) {
      if (video.readyState >= 2) {
        try { (await read()).forEach(receive); }
        catch (e) { stop(); return status('scan-status', 'QR 판독기를 실행할 수 없습니다. 화면을 새로고침해 주세요. (' + e.message + ')', 'error'); }
      }
      await new Promise(next => setTimeout(next, 100));
    }
  }
  function stop() {
    running++; stream?.getTracks().forEach(t => t.stop()); stream = null; video.srcObject = null;
    byId('viewer').hidden = byId('device-field').hidden = true; byId('camera').textContent = '카메라 켜기';
  }
  async function start(deviceId) {
    stop();
    if (!navigator.mediaDevices?.getUserMedia) return status('scan-status', '카메라를 쓸 수 없습니다. https 주소로 열었는지 확인해 주세요.', 'error');
    try {
      stream = await navigator.mediaDevices.getUserMedia({audio: false, video: {width: {ideal: 1920}, height: {ideal: 1080}, ...(deviceId ? {deviceId: {exact: deviceId}} : {facingMode: {ideal: 'environment'}})}});
      video.srcObject = stream; byId('viewer').hidden = false; await video.play();
      byId('camera').textContent = '카메라 끄기'; status('scan-status', 'QR을 비춰 주세요.');
      const cameras = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput'), current = stream.getVideoTracks()[0].getSettings().deviceId;
      byId('device-field').hidden = cameras.length < 2;
      byId('device').replaceChildren(...cameras.map((c, i) => new Option(c.label || '카메라 ' + (i + 1), c.deviceId, false, c.deviceId === current)));
      loop(++running);
    } catch (e) { stop(); status('scan-status', e.name === 'NotAllowedError' ? '카메라 사용을 허용해 주세요.' : '카메라를 켤 수 없습니다. 다른 앱에서 쓰고 있는지 확인해 주세요.', 'error'); }
  }

  byId('camera').addEventListener('click', () => { if (stream) { stop(); status('scan-status', ''); } else start(); });
  byId('device').addEventListener('change', e => start(e.target.value));
  byId('export-seq').addEventListener('click', () => download('해금_SEQ_모음_' + today() + '.csv', seqCSV(), 'text/csv;charset=utf-8'));
  byId('export-graph').addEventListener('click', () => download('해금_그래프수치_모음_' + today() + '.csv', graphCSV(), 'text/csv;charset=utf-8'));
  byId('export-backup').addEventListener('click', () => download('해금_결과_백업_' + today() + '.json', JSON.stringify({format: KEY, records}), 'application/json'));
  byId('import').addEventListener('change', async e => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (data.format !== KEY || !Array.isArray(data.records) || !data.records.every(valid)) throw new Error();
      reload();
      const added = data.records.filter(r => !records.some(x => same(x, r)));
      if (save([...records, ...added])) status('list-status', added.length + '건을 불러왔습니다.' + (added.length < data.records.length ? ' 이미 있는 결과는 건너뛰었습니다.' : ''));
    } catch { status('list-status', '이 화면에서 만든 백업 파일이 아닙니다.', 'error'); }
  });
  try { reload(); } catch { status('list-status', '저장된 결과를 읽을 수 없습니다.', 'error'); }
  render();
  receiveAddress();
  window.addEventListener('hashchange', receiveAddress);
  window.addEventListener('storage', e => { if (e.key === KEY) { reload(); render(); } });
})();
