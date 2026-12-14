/* Haegeum Colab v2: mono 22,050-Hz PCM → two-note envelope transfer.
 * This is a numerical port of bridge_dsp.py from the uploaded notebook.
 * Runs as a classic script in a page, dedicated worker, or Node test.
 */
(() => {
  'use strict';
  const SR = 22050;
  const N = 2048;
  const HOP = 256;
  const HALF = N / 2;
  const BASELINE_TAKES = 5;
  const BASELINE_GAIN_LIMIT_DB = 6;
  const WIDTHS = [5, 6, 8, 9, 10];
  const GRID = Array.from({length: 96}, (_, i) => 70 * (9900 / 70) ** (i / 95));
  const NAMES = {Ed: ['E♭', 'A♭'], Ad: ['A♭', 'D♭']};
  const PITCH_CLASSES = {Ed: [3, 8], Ad: [8, 1]};
  const HANN = Float64Array.from({length: N}, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
  const BAND_BOUNDS = GRID.map(hz => {
    const width = Math.max(90, 0.115 * hz);
    return [Math.max(0, Math.ceil((hz - width) * N / SR)),
            Math.min(HALF + 1, Math.floor((hz + width) * N / SR) + 1)];
  });

  // In-place radix-2 FFT. Both forward and inverse use the same twiddle tables.
  function makeFFT(size) {
    const reverse = new Uint16Array(size);
    const cos = new Float64Array(size / 2);
    const sin = new Float64Array(size / 2);
    for (let i = 1; i < size; i++) {
      reverse[i] = (reverse[i >> 1] >> 1) | ((i & 1) * size / 2);
    }
    for (let i = 0; i < size / 2; i++) {
      const angle = -2 * Math.PI * i / size;
      cos[i] = Math.cos(angle);
      sin[i] = Math.sin(angle);
    }
    return (real, imag, inverse = false) => {
      for (let i = 1; i < size; i++) {
        const j = reverse[i];
        if (j <= i) continue;
        const r = real[i], m = imag[i];
        real[i] = real[j]; imag[i] = imag[j];
        real[j] = r; imag[j] = m;
      }
      for (let width = 2; width <= size; width *= 2) {
        const half = width / 2;
        const step = size / width;
        for (let offset = 0; offset < size; offset += width) {
          for (let k = 0; k < half; k++) {
            const a = offset + k, b = a + half, w = k * step;
            const c = cos[w], s = inverse ? -sin[w] : sin[w];
            const dr = c * real[b] - s * imag[b];
            const di = s * real[b] + c * imag[b];
            real[b] = real[a] - dr; imag[b] = imag[a] - di;
            real[a] += dr; imag[a] += di;
          }
        }
      }
      if (inverse) {
        for (let i = 0; i < size; i++) { real[i] /= size; imag[i] /= size; }
      }
    };
  }
  const fft = makeFFT(N);
  const acFFT = makeFFT(2 * N);
  const clip = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  const rounded = (x, n) => Number(x.toFixed(n));
  const frameCount = y => Math.ceil(y.length / HOP) + 1;
  function quantile(values, p) {
    const order = Float64Array.from(values).sort();
    const index = (order.length - 1) * p;
    const left = Math.floor(index), right = Math.ceil(index);
    return order[left] + (index - left) * (order[right] - order[left]);
  }
  function checkRecording(y, position) {
    if (!Object.hasOwn(NAMES, position)) throw new Error('운지 포지션을 선택해 주세요.');
    if (!y || y.length < SR * 0.8 || y.length > SR * 60) {
      throw new Error('유현과 중현 두 음이 담긴 0.8~60초 녹음을 선택해 주세요.');
    }
    let peak = 0;
    for (const x of y) {
      if (!Number.isFinite(x)) throw new Error('녹음에 분석할 수 없는 값이 있습니다.');
      peak = Math.max(peak, Math.abs(x));
    }
    if (peak <= 1e-6) throw new Error('분석할 수 있는 소리가 없습니다. 녹음 파일을 확인해 주세요.');
  }
  function trackNotes(y, position) {
    const count = frameCount(y);
    const pitches = new Float64Array(count), confidence = new Float64Array(count);
    const rms = new Float64Array(count);
    const real = new Float64Array(2 * N), imag = new Float64Array(2 * N);
    const squares = new Float64Array(N + 1);
    const lo = Math.floor(SR / 1200), hi = Math.floor(SR / 72);
    const ac = new Float64Array(hi + 2);
    for (let t = 0; t < count; t++) {
      const start = t * HOP - HALF;
      let sum = 0, energy = 0;
      real.fill(0); imag.fill(0);
      for (let j = Math.max(0, -start); j < Math.min(N, y.length - start); j++) {
        const value = y[start + j];
        real[j] = value; sum += value; energy += value * value;
      }
      rms[t] = Math.sqrt(energy / N);
      if (energy === 0) { pitches[t] = SR / lo; continue; }
      const mean = sum / N;
      for (let j = 0; j < N; j++) {
        real[j] -= mean;
        squares[j + 1] = squares[j] + real[j] ** 2;
      }
      acFFT(real, imag);
      for (let j = 0; j < real.length; j++) {
        real[j] = real[j] * real[j] + imag[j] * imag[j]; imag[j] = 0;
      }
      acFFT(real, imag, true);
      for (let j = lo - 1; j <= hi + 1; j++) {
        const norm = Math.sqrt(Math.max(1e-18, squares[N - j] * (squares[N] - squares[j])));
        ac[j] = clip(real[j] / norm, -1, 1);
      }
      let peak = -1;
      for (let j = lo; j <= hi; j++) {
        if (ac[j] > ac[j - 1] && ac[j] >= ac[j + 1]) peak = Math.max(peak, ac[j]);
      }
      let lag = lo;
      for (let j = lo; j <= hi; j++) {
        if (ac[j] > ac[j - 1] && ac[j] >= ac[j + 1] && ac[j] >= 0.975 * peak) {
          lag = j; break;
        }
      }
      const a = ac[lag - 1], b = ac[lag], c = ac[lag + 1];
      const shift = 0.5 * (a - c) / Math.min(a - 2 * b + c, -1e-9);
      pitches[t] = SR / (lag + clip(shift, -0.5, 0.5));
      confidence[t] = peak > 0 ? b : 0;
    }
    const threshold = Math.max(1e-6, quantile(rms, 0.94) * 0.115);
    const matches = [new Uint8Array(count), new Uint8Array(count)];
    const active = new Uint8Array(count);
    let bestIndex = 0, bestScore = 0, score = 0;
    for (let t = 0; t < count; t++) {
      if (rms[t] <= threshold || confidence[t] <= 0.48) continue;
      active[t] = 1;
      const midi = 69 + 12 * Math.log2(pitches[t] / 440);
      const distances = PITCH_CLASSES[position].map(pc => Math.abs(((midi - pc + 6) % 12 + 12) % 12 - 6));
      for (let s = 0; s < 2; s++) matches[s][t] = Number(distances[s] < 1.30);
      score += (Math.max(0, 1 - distances[0] / 1.50) - Math.max(0, 1 - distances[1] / 1.50)) * confidence[t];
      if (score > bestScore) { bestScore = score; bestIndex = t + 1; }
    }
    const accepted = [[], []];
    const notes = [];
    for (let s = 0; s < 2; s++) {
      let activeCount = 0;
      const first = s === 0 ? 0 : bestIndex, last = s === 0 ? bestIndex : count;
      for (let t = first; t < last; t++) {
        activeCount += active[t];
        if (matches[s][t]) accepted[s].push(t);
      }
      const list = accepted[s], consistency = list.length / Math.max(1, activeCount);
      if (list.length * HOP / SR < 0.23 || consistency < 0.48) {
        throw new Error(`${['유현','중현'][s]} 음(${NAMES[position][s]})을 구분하기 어렵습니다. 포지션과 연주 순서(유현 → 중현)를 확인해 주세요.`);
      }
      notes.push({
        string: ['유현', '중현'][s], label: NAMES[position][s],
        start_sec: rounded(list[0] * HOP / SR, 4),
        end_sec: rounded(Math.min(y.length, (list[list.length - 1] + 1) * HOP) / SR, 4),
        f0_hz: rounded(quantile(list.map(t => pitches[t]), 0.5), 2),
        confidence: rounded(consistency, 3)
      });
    }
    const outer = accepted[0], inner = accepted[1];
    const split = Math.floor((outer[outer.length - 1] + inner[0] + 1) / 2);
    return {split, accepted, notes};
  }
  function spectrum(y, t, real, imag) {
    const start = t * HOP - HALF;
    real.fill(0); imag.fill(0);
    for (let j = Math.max(0, -start); j < Math.min(N, y.length - start); j++) {
      real[j] = y[start + j] * HANN[j];
    }
    fft(real, imag);
  }
  function envelope(y, accepted) {
    const real = new Float64Array(N), imag = new Float64Array(N);
    const prefix = new Float64Array(HALF + 2);
    const values = GRID.map(() => new Float64Array(accepted.length));
    for (let i = 0; i < accepted.length; i++) {
      spectrum(y, accepted[i], real, imag);
      for (let k = 0; k <= HALF; k++) prefix[k + 1] = prefix[k] + real[k] ** 2 + imag[k] ** 2;
      const total = Math.max(1e-22, prefix[HALF + 1]);
      for (let b = 0; b < GRID.length; b++) {
        const [lo, hi] = BAND_BOUNDS[b];
        values[b][i] = 10 * Math.log10(Math.max(1e-12, (prefix[hi] - prefix[lo]) / total / (hi - lo)));
      }
    }
    const bands = values.map(samples => quantile(samples, 0.5));
    const smooth = bands.map((v, b) =>
      0.25 * bands[Math.max(0, b - 1)] + 0.5 * v + 0.25 * bands[Math.min(bands.length - 1, b + 1)]);
    const peak = Math.max(...smooth);
    return smooth.map(x => rounded(x - peak, 4));
  }
  function inspect(y, position) {
    checkRecording(y, position);
    const track = trackNotes(y, position);
    const notes = track.notes.map((note, s) => ({...note, envelope_db: envelope(y, track.accepted[s])}));
    const report = {position, split_sec: rounded(track.split * HOP / SR, 5),
                    freq_hz: GRID.map(f => rounded(f, 3)), notes};
    return {report, track};
  }
  function widthValue(value) {
    const w = Number(value);
    if (!Number.isFinite(w) || w < 5 || w > 10) throw new Error('원산 두께는 5~10 mm 범위에서 입력해 주세요.');
    return w;
  }
  function profile(bank, instrument, loc, position, value) {
    const prefix = [instrument, loc, position, ''].join('|');
    const available = WIDTHS.filter(w => bank[prefix + w]);
    const lower = available.filter(w => w <= value).pop();
    const upper = available.find(w => w >= value);
    if (lower === undefined || upper === undefined) throw new Error('이 조건을 추정할 수 있는 참조 녹음이 부족합니다.');
    const widths = lower === upper ? [lower] : [lower, upper];
    const weight = lower === upper ? 0 : (value - lower) / (upper - lower);
    const left = bank[prefix + lower].notes, right = bank[prefix + upper].notes;
    return {
      values: left.map((note, i) => note.map((x, b) => x + weight * (right[i][b] - x))),
      support: widths.map(w => ({mm: w, n: bank[prefix + w].n}))
    };
  }
  function binCurve(gain) {
    const x = [0, ...GRID, SR / 2], y = [0, ...gain, 0];
    const curve = new Float64Array(HALF + 1);
    let next = 1;
    for (let k = 0; k <= HALF; k++) {
      const f = k * SR / N;
      while (next < x.length - 1 && x[next] < f) next++;
      const portion = (f - x[next - 1]) / (x[next] - x[next - 1]);
      curve[k] = y[next - 1] + portion * (y[next] - y[next - 1]);
    }
    return curve;
  }
  function resynthesize(y, split, gains) {
    const bins = gains.map(binCurve);
    const real = new Float64Array(N), imag = new Float64Array(N);
    const result = new Float64Array(y.length), weights = new Float64Array(y.length);
    const factors = new Float64Array(HALF + 1);
    let lastMix = -1;
    for (let t = 0; t < frameCount(y); t++) {
      const mix = clip((t - split + 3) / 6, 0, 1);
      if (mix !== lastMix) {
        for (let k = 0; k <= HALF; k++) factors[k] = 10 ** (((1 - mix) * bins[0][k] + mix * bins[1][k]) / 20);
        lastMix = mix;
      }
      spectrum(y, t, real, imag);
      for (let k = 0; k < N; k++) {
        const multiplier = factors[k <= HALF ? k : N - k];
        real[k] *= multiplier; imag[k] *= multiplier;
      }
      fft(real, imag, true);
      const start = t * HOP - HALF;
      for (let j = Math.max(0, -start); j < Math.min(N, y.length - start); j++) {
        result[start + j] += HANN[j] * real[j];
        weights[start + j] += HANN[j] ** 2;
      }
    }
    let inputEnergy = 0, outputEnergy = 0, peak = 0;
    for (let i = 0; i < y.length; i++) {
      result[i] /= Math.max(weights[i], 1e-10);
      inputEnergy += y[i] ** 2; outputEnergy += result[i] ** 2;
      peak = Math.max(peak, Math.abs(result[i]));
    }
    const level = Math.sqrt(inputEnergy / Math.max(y.length * 1e-18, outputEnergy));
    const peakScale = Math.min(1, 0.995 / Math.max(1e-12, peak * level));
    for (let i = 0; i < y.length; i++) result[i] *= level * peakScale;
    return {result, level, peakScale};
  }
  function buildBaseline(takes, position) {
    if (!Object.hasOwn(NAMES, position)) throw new Error('운지 포지션을 선택해 주세요.');
    if (!Array.isArray(takes) || takes.length !== BASELINE_TAKES) {
      throw new Error('현재 두께 기준음을 만들려면 같은 조건에서 연주한 녹음 5개가 필요합니다.');
    }
    const analyses = Array.from(takes, (samples, index) => {
      try {
        if (!(samples instanceof Float32Array)) throw new Error('녹음 파일을 확인해 주세요.');
        return inspect(samples, position);
      } catch (cause) {
        const error = new Error(`${index + 1}번 녹음에서 기준음을 만들 수 없습니다. ${cause.message}`);
        error.takeIndex = index;
        throw error;
      }
    });
    // Each string has its own voiced-frame envelope. Every recording contributes
    // one peak-normalized dB value per band, regardless of note length or level.
    const means = NAMES[position].map((_, s) => GRID.map((_, band) =>
      analyses.reduce((sum, {report}) => sum + report.notes[s].envelope_db[band], 0) / BASELINE_TAKES
    ));
    const distances = analyses.map(({report}) => {
      let sumSquares = 0;
      for (let s = 0; s < means.length; s++) {
        for (let b = 0; b < GRID.length; b++) {
          sumSquares += (report.notes[s].envelope_db[b] - means[s][b]) ** 2;
        }
      }
      return Math.sqrt(sumSquares / (means.length * GRID.length));
    });
    const representativeIndex = distances.indexOf(Math.min(...distances));
    const {report, track} = analyses[representativeIndex];
    // Correct only the representative's spectral shape, with at most ±6 dB
    // per band. The overlap-add filter retains its complex phase and timing.
    const correctionDb = means.map((mean, s) => mean.map((target, b) =>
      clip(target - report.notes[s].envelope_db[b], -BASELINE_GAIN_LIMIT_DB, BASELINE_GAIN_LIMIT_DB)
    ));
    const {result} = resynthesize(takes[representativeIndex], track.split, correctionDb);
    return {
      samples: Float32Array.from(result), representativeIndex,
      meanEnvelopeDb: means, distancesDb: distances, correctionDb,
      correctionLimitDb: BASELINE_GAIN_LIMIT_DB, takeNotes: analyses.map(({track}) => track.notes)
    };
  }
  function predict(y, options, reference) {
    const {position, location, instrument = 'pooled'} = options;
    const current = widthValue(options.current), target = widthValue(options.target);
    const loc = Number(location);
    if (![1, 2].includes(loc)) throw new Error('원산 배치 위치를 확인해 주세요.');
    if (!Object.hasOwn(NAMES, position)) throw new Error('운지 포지션을 확인해 주세요.');
    if (!['pooled','A','B'].includes(instrument)) throw new Error('원산 참조 악기를 확인해 주세요.');
    const instruments = instrument === 'pooled' ? ['A', 'B'] : [instrument];
    const support = [];
    const gains = [new Float64Array(GRID.length), new Float64Array(GRID.length)];
    for (const id of instruments) {
      const src = profile(reference.profiles, id, loc, position, current);
      const dst = profile(reference.profiles, id, loc, position, target);
      support.push({instrument: id, source: src.support, target: dst.support});
      for (let s = 0; s < 2; s++) for (let i = 0; i < GRID.length; i++) {
        gains[s][i] += (dst.values[s][i] - src.values[s][i]) * 0.5 / instruments.length;
      }
    }
    for (const curve of gains) for (let i = 0; i < curve.length; i++) curve[i] = clip(curve[i], -6, 6);
    const {report, track} = inspect(y, position);
    const {result, level, peakScale} = current === target ? {result: y, level: 1, peakScale: 1} :
      resynthesize(y, track.split, gains);
    for (let i = 0; i < 2; i++) {
      const note = report.notes[i];
      note.input_db = note.envelope_db;
      delete note.envelope_db;
      note.output_db = current === target ? [...note.input_db] : envelope(result, track.accepted[i]);
      note.gain_db = Array.from(gains[i], x => rounded(x, 4));
    }
    Object.assign(report, {source_mm: current, target_mm: target, location: loc, instrument,
      sample_rate: SR, strength: 0.5, gain_limit_db: 6, support,
      rms_adjustment_db: rounded(20 * Math.log10(level), 4),
      peak_adjustment_db: rounded(20 * Math.log10(peakScale), 4)});
    return {samples: Float32Array.from(result), report};
  }
  globalThis.HaegeumDSP = Object.freeze({sampleRate: SR, buildBaseline, predict, analyze: (y, pos) => inspect(y, pos).report});
})();
