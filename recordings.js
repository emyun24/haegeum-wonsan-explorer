(() => {
  'use strict';

  const sampleRate = 22050;
  const minSeconds = 0.8;
  const maxSeconds = 60;
  const maxFileSize = 100 * 1024 * 1024;
  const takeCount = 5;
  const fileTypes = 'audio/*,.m4a,.wav,.mp3,.aac,.ogg,.oga,.flac,.webm,.mp4';

  function toInt16(value) {
    return Math.round(Math.max(-1, Math.min(1, value)) * (value < 0 ? 32768 : 32767));
  }

  function samplesToUrl(samples) {
    const bytes = new ArrayBuffer(44 + samples.length * 2);
    const view = new DataView(bytes);
    const tag = (at, text) => {
      for (let i = 0; i < text.length; i++) view.setUint8(at + i, text.charCodeAt(i));
    };
    tag(0, 'RIFF');
    view.setUint32(4, bytes.byteLength - 8, true);
    tag(8, 'WAVE');
    tag(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, 2 * sampleRate, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    tag(36, 'data');
    view.setUint32(40, samples.length * 2, true);
    for (let i = 0; i < samples.length; i++) view.setInt16(44 + 2 * i, toInt16(samples[i]), true);
    return URL.createObjectURL(new Blob([bytes], {type: 'audio/wav'}));
  }

  async function digestOf(bytes) {
    if (window.crypto?.subtle) {
      const result = await window.crypto.subtle.digest('SHA-256', bytes);
      return Array.from(new Uint8Array(result), b => b.toString(16).padStart(2, '0')).join('');
    }
    // Local HTTP can still accept files. Include length and two checksums there.
    let first = 2166136261, second = 5381;
    for (const value of new Uint8Array(bytes)) {
      first = Math.imul(first ^ value, 16777619);
      second = Math.imul(second, 33) ^ value;
    }
    return [bytes.byteLength, first >>> 0, second >>> 0].join('-');
  }

  async function decodeFile(file) {
    if (!file?.size || file.size > maxFileSize) {
      throw new Error('비어 있지 않은 100 MB 이하의 녹음 파일을 선택해 주세요.');
    }
    const OfflineContext = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!OfflineContext) throw new Error('이 브라우저에서 녹음을 열 수 없습니다. 다른 브라우저에서 다시 시도해 주세요.');
    const bytes = await file.arrayBuffer();
    const digest = await digestOf(bytes);
    let audio;
    try {
      const context = new OfflineContext(1, 1, sampleRate);
      audio = await context.decodeAudioData(bytes);
    } catch {
      throw new Error('녹음을 열 수 없습니다. WAV, M4A 등 이 브라우저에서 재생할 수 있는 파일을 선택해 주세요.');
    }
    if (audio.duration < minSeconds || audio.duration > maxSeconds || !audio.numberOfChannels) {
      throw new Error('한 번의 연주 길이는 0.8~60초여야 합니다.');
    }
    const samples = new Float32Array(audio.length);
    for (let ch = 0; ch < audio.numberOfChannels; ch++) {
      const channel = audio.getChannelData(ch);
      for (let i = 0; i < samples.length; i++) samples[i] += channel[i] / audio.numberOfChannels;
    }
    return {
      samples, name: file.name || '현장 녹음', digest,
      pcmDigest: await pcmDigest(samples), duration: audio.duration
    };
  }

  async function pcmDigest(samples) {
    let sum = 0, energy = 0;
    const pcm = new Int16Array(samples.length);
    for (let i = 0; i < samples.length; i++) {
      const value = samples[i];
      sum += value;
      energy += value * value;
      pcm[i] = toInt16(value);
    }
    const variance = energy / samples.length - (sum / samples.length) ** 2;
    if (!Number.isFinite(variance) || variance < 1e-10) {
      throw new Error('녹음에서 소리가 감지되지 않았습니다. 마이크 입력과 연주 소리를 확인해 주세요.');
    }
    return digestOf(pcm.buffer);
  }

  function compatibleRecorder(stream) {
    const Recorder = window.MediaRecorder;
    for (const mimeType of ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/webm']) {
      if (!Recorder.isTypeSupported?.(mimeType)) continue;
      try { return new Recorder(stream, {mimeType}); } catch { /* Try the next supported container. */ }
    }
    return new Recorder(stream);
  }

  function microphoneError(error) {
    if (['NotAllowedError', 'SecurityError'].includes(error.name)) {
      return '마이크 접근이 허용되지 않았습니다. 브라우저에서 마이크를 허용하거나 파일을 선택해 주세요.';
    }
    if (error.name === 'NotFoundError') return '연결된 마이크가 없습니다. 마이크를 연결하거나 파일을 선택해 주세요.';
    return '마이크로 녹음할 수 없습니다. 입력 장치를 확인하거나 파일을 선택해 주세요.';
  }

  const stopTracks = stream => stream?.getTracks().forEach(track => track.stop());

  function init(container, {onChange = () => {}} = {}) {
    const takes = Array(takeCount).fill(null);
    let selected = 0;
    let active = null;
    let enabled = true;
    const playerUrls = Array(takeCount).fill(null);
    container.classList.add('field-recordings');
    container.innerHTML = `
      <div class="fr-takes" role="list" aria-label="다섯 회차 녹음"></div>
      <div class="fr-message" role="status"></div>`;
    const trackRows = container.querySelector('.fr-takes');
    const message = container.querySelector('.fr-message');
    const rowViews = takes.map((_, index) => {
      const row = document.createElement('article');
      row.className = 'fr-take-row';
      row.setAttribute('role', 'listitem');
      row.innerHTML = `
        <div class="fr-take-top">
          <button type="button" class="fr-take-select" aria-pressed="false"><strong>${index + 1}회차</strong><span class="fr-take-state">녹음 전</span></button>
          <div class="fr-take-info"><strong class="fr-file-name">아직 등록된 녹음이 없습니다</strong><span class="fr-file-detail"></span></div>
        </div>
        <div class="fr-take-actions" role="group" aria-label="${index + 1}회차 파일 작업">
          <button type="button" data-action="record"><span class="fr-icon fr-disc" aria-hidden="true"></span><span>녹음</span></button>
          <button type="button" data-action="upload"><svg class="fr-action-svg" viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M10 13V3m0 0L6.5 6.5M10 3l3.5 3.5M4 12.5v4h12v-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg><span>파일 업로드</span></button>
          <input type="file" hidden>
          <button type="button" data-action="delete" hidden>삭제</button>
          <button type="button" data-action="next" hidden>다음 회차 →</button>
        </div>
        <div class="fr-playback" hidden><strong>듣기</strong><audio class="fr-player" controls preload="metadata"></audio></div>
        <div class="fr-console" data-phase="idle" hidden>
          <div class="fr-display">
            <div class="fr-title"><strong class="fr-heading">${index + 1}회차 녹음</strong><span class="fr-state" role="status"></span></div>
            <div class="fr-readout"><span class="fr-time" aria-label="녹음 경과 시간">00:00</span><canvas class="fr-wave" width="480" height="56" aria-hidden="true"></canvas></div>
          </div>
          <div class="fr-transport" role="group" aria-label="${index + 1}회차 녹음 조작">
            <button type="button" data-action="pause"><span class="fr-icon fr-pause" aria-hidden="true"></span><span>일시정지</span></button>
            <button type="button" data-action="stop"><span class="fr-icon fr-square" aria-hidden="true"></span><span>녹음 종료</span></button>
            <button type="button" data-action="cancel">취소</button>
          </div>
        </div>`;
      trackRows.append(row);
      const view = {
        row, select: row.querySelector('.fr-take-select'), state: row.querySelector('.fr-take-state'),
        fileName: row.querySelector('.fr-file-name'), detail: row.querySelector('.fr-file-detail'),
        record: row.querySelector('[data-action="record"]'), upload: row.querySelector('[data-action="upload"]'),
        fileInput: row.querySelector('input[type=file]'), remove: row.querySelector('[data-action="delete"]'),
        next: row.querySelector('[data-action="next"]'), playback: row.querySelector('.fr-playback'), player: row.querySelector('audio'),
        console: row.querySelector('.fr-console'), heading: row.querySelector('.fr-heading'),
        consoleState: row.querySelector('.fr-state'), time: row.querySelector('.fr-time'), waveform: row.querySelector('.fr-wave'),
        pause: row.querySelector('[data-action="pause"]'), stop: row.querySelector('[data-action="stop"]'), cancel: row.querySelector('[data-action="cancel"]'),
      };
      view.fileInput.accept = fileTypes;
      view.select.addEventListener('click', () => choose(index));
      view.record.addEventListener('click', () => startMic(index));
      view.upload.addEventListener('click', () => view.fileInput.click());
      view.fileInput.addEventListener('change', () => {
        const file = view.fileInput.files[0]; view.fileInput.value = '';
        if (file && enabled && !active) void read(begin(index, 'decoding'), file);
      });
      view.remove.addEventListener('click', () => {
        if (takes[index] && window.confirm((index + 1) + '회차 녹음을 삭제할까요?')) { discard(index); announce('녹음을 삭제했습니다.'); notify(); }
      });
      view.next.addEventListener('click', () => {
        const nextIndex = nextEmptyTake();
        if (nextIndex >= 0) { choose(nextIndex); rowViews[nextIndex]?.select.focus(); rowViews[nextIndex]?.row.scrollIntoView({block:'nearest',behavior:'smooth'}); }
      });
      view.pause.addEventListener('click', () => togglePause(index));
      view.stop.addEventListener('click', () => { if (active?.index === index) stopRecording(active); });
      view.cancel.addEventListener('click', () => { if (active?.index === index) cancelActive(); });
      return view;
    });
    function announce(text, error = false) {
      message.textContent = text;
      message.dataset.error = String(error);
    }

    function choose(index) {
      if (active || index === selected) return;
      selected = index;
      announce('');
      render();
    }

    function nextEmptyTake() {
      const following = takes.findIndex((take, index) => index > selected && !take);
      return following >= 0 ? following : takes.indexOf(null);
    }

    function elapsed(op) {
      return op ? (op.savedMs || 0) + (op.started == null ? 0 : performance.now() - op.started) : 0;
    }

    function drawWave() {
      const view = rowViews[active?.index >= 0 ? active.index : selected];
      if (!view) return;
      const waveform = view.waveform, brush = waveform.getContext('2d');
      const width = waveform.width, mid = waveform.height / 2;
      brush.clearRect(0, 0, width, mid * 2);
      brush.lineWidth = 1.5;
      if (active?.phase === 'recording' && active.analyser && active.audioContext.state === 'running') {
        active.analyser.getByteTimeDomainData(active.levels);
        brush.strokeStyle = '#a5353c';
        brush.beginPath();
        for (let i = 0; i < active.levels.length; i++) {
          const x = i * (width - 1) / (active.levels.length - 1);
          const y = mid - (active.levels[i] - 128) * mid / 128;
          if (i === 0) brush.moveTo(x, y); else brush.lineTo(x, y);
        }
        brush.stroke();
        return;
      }
      const peaks = !active && takes[selected]?.peaks;
      if (peaks) {
        brush.strokeStyle = '#4a5f81';
        brush.lineWidth = 3;
        brush.beginPath();
        peaks.forEach((peak, i) => {
          const x = (i + 0.5) * width / peaks.length;
          const height = Math.max(0.65, peak * (mid - 1));
          brush.moveTo(x, mid - height); brush.lineTo(x, mid + height);
        });
        brush.stroke();
      } else {
        brush.strokeStyle = '#798494';
        brush.beginPath(); brush.moveTo(0, mid); brush.lineTo(width, mid); brush.stroke();
      }
    }

    function drawDisplay() {
      const seconds = Math.floor(active ? elapsed(active) / 1000 : (takes[selected]?.duration || 0));
      const pad = n => String(n).padStart(2, '0');
      const value = pad(Math.floor(seconds / 60)) + ':' + pad(seconds % 60);
      const view = rowViews[active?.index >= 0 ? active.index : selected];
      if (view && view.time.textContent !== value) view.time.textContent = value;
      drawWave();
    }

    function summarize(samples) {
      const peaks = Array(80).fill(0);
      for (let i = 0; i < samples.length; i++) {
        const b = Math.floor(i * peaks.length / samples.length);
        peaks[b] = Math.max(peaks[b], Math.abs(samples[i]));
      }
      const max = Math.max(...peaks, 1e-6);
      return peaks.map(value => value / max);
    }

    function render() {
      const label = {permission:'마이크 권한 확인', recording:'녹음 중', paused:'일시정지', decoding:'녹음 확인 중', restoring:'불러오는 중'};
      const paused = active?.phase === 'paused', recording = active?.phase === 'recording';
      const nextIndex = nextEmptyTake();
      rowViews.forEach((view, i) => {
        const take = takes[i], activeHere = active?.index === i, phase = activeHere ? active.phase : 'idle';
        const stateText = activeHere ? label[phase] || '녹음 중' : take ? '파일 등록됨' : '녹음 전';
        view.row.dataset.selected = String(i === selected);
        view.row.dataset.filled = String(!!take);
        view.select.setAttribute('aria-pressed', String(i === selected));
        view.select.setAttribute('aria-label', (i + 1) + '회차 선택 · ' + stateText);
        view.select.disabled = !!active;
        view.state.textContent = stateText;
        view.fileName.textContent = take?.name || '아직 등록된 녹음이 없습니다';
        view.fileName.title = take?.name || '';
        view.detail.textContent = take ? take.duration.toFixed(1) + '초' : 'M4A, WAV, MP3 등';
        view.record.disabled = !enabled || !!active;
        view.record.lastElementChild.textContent = take ? '다시 녹음' : '녹음 시작';
        view.upload.disabled = view.fileInput.disabled = !enabled || !!active;
        view.upload.lastElementChild.textContent = take ? '파일 교체' : '파일 업로드';
        view.remove.hidden = !take;
        view.remove.disabled = !enabled || !!active;
        view.playback.hidden = !take;
        const source = take?.url || null;
        if (playerUrls[i] !== source) {
          view.player.pause();
          if (source) view.player.src = source;
          else { view.player.removeAttribute('src'); view.player.load(); }
          playerUrls[i] = source;
        }
        view.player.setAttribute('aria-label', (i + 1) + '회차 녹음 듣기');
        view.console.hidden = !activeHere || phase === 'restoring';
        view.console.dataset.phase = phase;
        view.consoleState.textContent = activeHere ? stateText : '';
        view.pause.disabled = !enabled || !activeHere || !(recording || paused) || !!active?.switching || !active?.recorder?.pause || !active.recorder.resume;
        view.pause.firstElementChild.classList.toggle('fr-resume', paused && activeHere);
        view.pause.lastElementChild.textContent = paused && activeHere ? '녹음 재개' : '일시정지';
        view.stop.disabled = !enabled || !activeHere || !(recording || paused);
        view.cancel.hidden = !activeHere || phase === 'restoring';
        view.cancel.disabled = !activeHere;
        view.next.hidden = !enabled || !take || nextIndex < 0 || !!active || i !== selected;
        if (!view.next.hidden) view.next.textContent = (nextIndex + 1) + '회차로 이동 →';
      });
      drawDisplay();
    }

    function notify() {
      render();
      onChange({count: takes.filter(Boolean).length, busy: !!active});
    }

    function begin(index, phase) {
      if (index >= 0) selected = index;
      const op = {index, phase, savedMs: 0, started: null};
      active = op;
      rowViews.forEach(view => view.player.pause());
      announce('');
      notify();
      return op;
    }

    function release(op) {
      clearTimeout(op.limit);
      clearInterval(op.ticker);
      if (op.audioContext && op.audioContext.state !== 'closed') {
        op.audioContext.close().catch(() => {});
        op.audioContext = null; op.analyser = null;
      }
      if (op.recorder && op.recorder.state !== 'inactive') {
        try { op.recorder.stop(); } catch { /* The microphone may already have stopped. */ }
      }
      stopTracks(op.stream);
    }

    function finish(op, text = '', error = false, update = true) {
      if (op !== active) return;
      active = null;
      release(op);
      announce(text, error);
      if (update) notify();
    }

    function cancelActive() {
      if (active) finish(active, '취소했습니다.');
    }

    function discard(index) {
      const take = takes[index];
      if (!take) return;
      if (playerUrls[index] === take.url) {
        const player = rowViews[index].player;
        player.pause(); player.removeAttribute('src'); player.load(); playerUrls[index] = null;
      }
      URL.revokeObjectURL(take.url);
      takes[index] = null;
    }

    async function read(op, file) {
      try {
        const take = await decodeFile(file);
        if (active !== op) return;
        const duplicate = takes.findIndex((other, i) => i !== op.index && other &&
          (other.digest === take.digest || other.pcmDigest === take.pcmDigest));
        if (duplicate !== -1) throw new Error((duplicate + 1) + '회차와 같은 녹음입니다. 따로 연주한 녹음을 선택해 주세요.');
        take.peaks = summarize(take.samples);
        take.name = file.name || ('현장 녹음 · ' + (op.index + 1) + '회차');
        take.url = samplesToUrl(take.samples);
        discard(op.index);
        takes[op.index] = take;
        // render() updates the recorder's live status and marks the completed take.
        finish(op);
      } catch (error) {
        finish(op, error.message || '녹음을 확인할 수 없습니다. 다른 파일을 선택해 주세요.', true);
      }
    }

    function freezeClock(op) {
      op.savedMs = elapsed(op);
      op.started = null;
      clearTimeout(op.limit);
    }

    function runClock(op) {
      op.started = performance.now();
      clearTimeout(op.limit);
      // Allow the encoder a short tail before the decoder's 60-second limit.
      const remaining = (maxSeconds - 0.4) * 1000 - op.savedMs;
      op.limit = setTimeout(() => stopRecording(op), Math.max(0, remaining));
    }

    function stopRecording(op) {
      if (!op || active !== op || !['recording','paused'].includes(op.phase)) return;
      freezeClock(op);
      op.phase = 'decoding';
      release(op);
      render();
    }

    function addWaveform(op) {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) return;
      try {
        op.audioContext = new Context();
        const source = op.audioContext.createMediaStreamSource(op.stream);
        op.analyser = op.audioContext.createAnalyser();
        op.analyser.fftSize = 1024;
        op.levels = new Uint8Array(op.analyser.fftSize);
        source.connect(op.analyser);
        if (op.audioContext.state === 'suspended') op.audioContext.resume().catch(() => {});
      } catch { op.analyser = null; }
    }

    async function startMic(index = selected) {
      if (!enabled || active) return;
      const op = begin(index, 'permission');
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
        finish(op, '마이크를 사용할 수 없습니다. HTTPS 주소에서 마이크 권한을 허용하거나 파일을 업로드해 주세요.', true);
        return;
      }
      try {
        document.querySelectorAll('audio').forEach(audio => audio.pause());
        const stream = await navigator.mediaDevices.getUserMedia({audio: {
          channelCount:{ideal:1}, autoGainControl:false, echoCancellation:false, noiseSuppression:false
        }});
        if (active !== op) { stopTracks(stream); return; }
        op.stream = stream;
        const recorder = compatibleRecorder(stream), chunks = [];
        op.recorder = recorder;
        recorder.ondataavailable = event => { if (event.data.size && active === op) chunks.push(event.data); };
        recorder.onerror = event => finish(op, microphoneError(event.error || {}), true);
        recorder.onpause = () => {
          if (active !== op || op.phase !== 'recording') return;
          freezeClock(op); op.phase = 'paused'; op.switching = false; render();
        };
        recorder.onresume = () => {
          if (active !== op || op.phase !== 'paused') return;
          runClock(op); op.phase = 'recording'; op.switching = false; render();
        };
        recorder.onstop = () => {
          stopTracks(stream);
          if (active !== op) return;
          freezeClock(op); op.phase = 'decoding'; clearInterval(op.ticker); render();
          void read(op, new Blob(chunks, {type:recorder.mimeType || chunks[0]?.type || ''}));
        };
        recorder.start();
        op.phase = 'recording'; runClock(op); addWaveform(op);
        op.ticker = setInterval(drawDisplay, 100);
        render();
      } catch (error) { finish(op, microphoneError(error), true); }
    }

    function togglePause(index) {
      const op = active;
      if (!op || op.index !== index || op.switching) return;
      try {
        op.switching = true;
        if (op.phase === 'paused') op.recorder.resume(); else op.recorder.pause();
        render();
      } catch { op.switching = false; announce('일시정지 상태를 바꾸지 못했습니다. 녹음을 종료한 뒤 다시 시도해 주세요.', true); render(); }
    }
    document.addEventListener('play', event => {
      if (active?.stream && event.target.tagName === 'AUDIO') event.target.pause();
    }, true);
    window.addEventListener('pagehide', cancelActive);
    notify();
    return {
      getTakes: () => takes.map(take => take?.samples || null),
      async setTakes(saved) {
        if (!Array.isArray(saved) || saved.length !== takeCount) throw new Error('다섯 회차의 녹음 상태가 필요합니다.');
        if (active) finish(active, '', false, false);
        const op = begin(-1, 'restoring');
        const replacements = [];
        try {
          const seen = new Set();
          for (const samples of saved) {
            if (active !== op) return false;
            if (samples == null) { replacements.push(null); continue; }
            if (!(samples instanceof Float32Array) || samples.length < sampleRate * minSeconds ||
                samples.length > sampleRate * maxSeconds) throw new Error('저장된 녹음을 열 수 없습니다.');
            const hash = await pcmDigest(samples);
            if (seen.has(hash)) throw new Error('저장된 회차에 같은 녹음이 두 번 들어 있습니다.');
            seen.add(hash);
            replacements.push({samples, name:'저장된 녹음', digest:null, pcmDigest:hash,
              duration:samples.length / sampleRate, peaks:summarize(samples)});
          }
          if (active !== op) return false;
          for (const take of replacements) if (take) take.url = samplesToUrl(take.samples);
          replacements.forEach((take, index) => { discard(index); takes[index] = take; });
          selected = 0; finish(op); return true;
        } catch (error) {
          for (const take of replacements) if (take?.url) URL.revokeObjectURL(take.url);
          if (active !== op) return false;
          finish(op); throw error;
        }
      },
      reset() {
        if (active) finish(active, '', false, false);
        takes.forEach((_, i) => discard(i));
        selected = 0; announce(''); notify();
      },
      setEnabled(value) {
        enabled = Boolean(value);
        if (!enabled && active?.phase !== 'restoring') cancelActive();
        render();
      }
    };
  }

  window.FieldRecordings = {init, decodeFile, samplesToUrl, sampleRate};
})();
