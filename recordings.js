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
    let playerUrl = null;
    container.classList.add('field-recordings');
    container.innerHTML = `
      <div class="fr-takes" role="group" aria-label="녹음 회차 선택"></div>
      <div class="fr-console" data-phase="idle">
        <div class="fr-display">
          <div class="fr-title"><strong class="fr-heading"></strong><span class="fr-state" role="status"></span></div>
          <div class="fr-readout"><span class="fr-time" aria-label="녹음 경과 시간">00:00</span>
            <canvas class="fr-wave" width="480" height="56" aria-hidden="true"></canvas></div>
        </div>
        <div class="fr-transport" role="group" aria-label="녹음 조작">
          <button type="button" data-action="record"><span class="fr-icon fr-disc" aria-hidden="true"></span><span>녹음 시작</span></button>
          <button type="button" data-action="pause"><span class="fr-icon fr-pause" aria-hidden="true"></span><span>일시정지</span></button>
          <button type="button" data-action="stop"><span class="fr-icon fr-square" aria-hidden="true"></span><span>녹음 종료</span></button>
        </div>
      </div>
      <div class="fr-access">
        <button type="button" data-action="upload">
          <svg aria-hidden="true" width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"><path d="M10 12V3m-3.5 3.5L10 3l3.5 3.5M3 12v4.5h14V12"/></svg><span>파일 업로드</span>
        </button>
        <small class="fr-formats">M4A, WAV, MP3 등</small>
        <input type="file" hidden>
        <button type="button" class="fr-cancel" data-action="cancel" hidden>취소</button>
      </div>
      <div class="fr-message" role="status"></div>
      <div class="fr-playback" hidden>
        <div><strong class="fr-player-title"></strong><span class="fr-detail"></span></div>
        <audio controls preload="metadata"></audio>
        <button type="button" data-action="next" hidden></button>
      </div>`;
    const find = selector => container.querySelector(selector);
    const control = action => find('[data-action="' + action + '"]');
    const trackButtons = find('.fr-takes');
    const consolePanel = find('.fr-console');
    const heading = find('.fr-heading');
    const state = find('.fr-state');
    const time = find('.fr-time');
    const waveform = find('.fr-wave');
    const brush = waveform.getContext('2d');
    const capture = control('record'), pause = control('pause'), stop = control('stop');
    const upload = control('upload'), cancel = control('cancel'), next = control('next');
    const fileInput = find('input[type=file]');
    fileInput.accept = fileTypes;
    const message = find('.fr-message');
    const playback = find('.fr-playback'), player = playback.querySelector('audio');
    const playerTitle = find('.fr-player-title'), detail = find('.fr-detail');
    const slots = takes.map((_, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.take = String(index + 1);
      button.innerHTML = '<span>' + (index + 1) + '회</span><i aria-hidden="true"></i>';
      button.addEventListener('click', () => choose(index));
      trackButtons.append(button);
      return button;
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
      if (!brush) return;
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
      if (time.textContent !== value) time.textContent = value;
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
      const take = takes[selected], phase = active?.phase || 'idle';
      const paused = phase === 'paused', recording = phase === 'recording';
      consolePanel.dataset.phase = phase;
      heading.textContent = (selected + 1) + '회차 녹음';
      const label = {permission:'마이크 권한 확인', recording:'녹음 중', paused:'일시정지', decoding:'녹음 확인 중', restoring:'불러오는 중'};
      const stateText = label[phase] || (take ? '녹음 등록됨' : '녹음 대기');
      if (state.textContent !== stateText) state.textContent = stateText;
      slots.forEach((button, i) => {
        button.setAttribute('aria-pressed', String(i === selected));
        button.setAttribute('aria-label', (i + 1) + '회차 · ' + (takes[i] ? '등록됨' : '비어 있음'));
        button.dataset.filled = String(!!takes[i]);
        button.disabled = !!active;
      });
      capture.lastElementChild.textContent = take ? '다시 녹음' : '녹음 시작';
      capture.disabled = !enabled || !!active;
      pause.disabled = !enabled || !(recording || paused) || !!active?.switching || !active?.recorder?.pause || !active.recorder.resume;
      pause.firstElementChild.classList.toggle('fr-resume', paused);
      pause.lastElementChild.textContent = paused ? '녹음 재개' : '일시정지';
      stop.disabled = !enabled || !(recording || paused);
      upload.disabled = fileInput.disabled = !enabled || !!active;
      upload.lastElementChild.textContent = take ? '파일 교체' : '파일 업로드';
      fileInput.setAttribute('aria-label', (selected + 1) + '회차 연주 파일');
      cancel.hidden = !active || phase === 'restoring';
      playback.hidden = !take || !!active;
      const source = take?.url || null;
      if (playerUrl !== source) {
        player.pause();
        if (source) player.src = source;
        else { player.removeAttribute('src'); player.load(); }
        playerUrl = source;
      }
      if (take) {
        playerTitle.textContent = (selected + 1) + '회차 원음';
        player.setAttribute('aria-label', playerTitle.textContent + ' 듣기');
        detail.textContent = take.name + ' · ' + take.duration.toFixed(1) + '초';
      }
      const nextIndex = nextEmptyTake();
      next.hidden = !enabled || !take || nextIndex < 0 || !!active;
      if (!next.hidden) next.textContent = (nextIndex + 1) + '회차로 이동 →';
      drawDisplay();
    }

    function notify() {
      render();
      onChange({count: takes.filter(Boolean).length, busy: !!active});
    }

    function begin(index, phase) {
      const op = {index, phase, savedMs: 0, started: null};
      active = op;
      player.pause();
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
      if (playerUrl === take.url) {
        player.pause(); player.removeAttribute('src'); player.load(); playerUrl = null;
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

    async function startMic() {
      if (!enabled || active) return;
      const op = begin(selected, 'permission');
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

    capture.addEventListener('click', startMic);
    pause.addEventListener('click', () => {
      const op = active;
      if (!op || op.switching) return;
      try {
        op.switching = true;
        if (op.phase === 'paused') op.recorder.resume(); else op.recorder.pause();
        render();
      } catch { op.switching = false; announce('일시정지 상태를 바꾸지 못했습니다. 녹음을 종료한 뒤 다시 시도해 주세요.', true); render(); }
    });
    stop.addEventListener('click', () => stopRecording(active));
    upload.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', () => {
      const file = fileInput.files[0]; fileInput.value = '';
      if (file && enabled && !active) void read(begin(selected, 'decoding'), file);
    });
    next.addEventListener('click', () => {
      const index = nextEmptyTake();
      if (index >= 0) { choose(index); capture.focus(); }
    });
    cancel.addEventListener('click', cancelActive);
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
