/* 끝난 실험 기록 <-> QR에 담는 주소.
 * 주소의 # 뒤에 숫자로만 적으므로 서버로는 전송되지 않는다. 한 장에 담고, 아주 길 때만 여러 장으로 나눈다.
 * 그래프 수치는 앱이 기록한 소수 넷째 자리까지 그대로 담는다(반올림 없음). 녹음과 생성한 소리는 담지 않는다.
 * 적용 보정량은 bank.js와 조건만으로 정해지므로, 같은 식으로 다시 계산해 쓴다. */
(() => {
  'use strict';
  const UNIT = 10000, MARK = '3', LIMIT = 3300;
  const WORDS = ['', 'endpoints-v2', 'legacy-v1', 'Ed', 'Ad', 'E♭', 'A♭', 'D♭', '유현', '중현'];
  const GRID = Array.from({length: 96}, (_, i) => Math.round(70 * (9900 / 70) ** (i / 95) * 1000) / 1000);
  const DIGITS = [0, 3, 5, 8, 10, 13, 15, 17]; // n바이트를 적는 데 드는 숫자 개수
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (const b of bytes) {
      crc ^= b;
      for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  class Writer {
    constructor() { this.bytes = []; this.used = 8; }
    bit(b) {
      if (this.used === 8) { this.bytes.push(0); this.used = 0; }
      if (b) this.bytes[this.bytes.length - 1] |= 128 >> this.used;
      this.used++;
    }
    put(value, count) { for (let i = count - 1; i >= 0; i--) this.bit(Math.floor(value / 2 ** i) % 2); }
    // 4비트씩 끊어 적는 0 이상의 정수
    whole(value) { do { const next = Math.floor(value / 16); this.bit(next > 0); this.put(value % 16, 4); value = next; } while (value > 0); }
    number(value) {
      if (value == null) return this.put(7, 3);
      for (let d = 0; d < 6; d++) {
        const n = Math.round(value * 10 ** d);
        if (n / 10 ** d === value && Math.abs(n) < 2 ** 50) { this.put(d, 3); this.bit(n < 0); return this.whole(Math.abs(n)); }
      }
      this.put(6, 3);
      for (const b of new Uint8Array(new Float64Array([value]).buffer)) this.put(b, 8);
    }
    text(value) {
      const found = WORDS.indexOf(value ?? '');
      this.put(found < 0 ? 15 : value == null ? 14 : found, 4);
      if (found < 0) { const bytes = new TextEncoder().encode(value); this.whole(bytes.length); for (const b of bytes) this.put(b, 8); }
    }
  }
  class Reader {
    constructor(bytes) { this.bytes = bytes; this.at = 0; }
    bit() {
      if (this.at >= this.bytes.length * 8) throw new Error('QR 내용이 부족합니다.');
      const b = this.bytes[this.at >> 3] >> (7 - (this.at & 7)) & 1; this.at++; return b;
    }
    get(count) { let value = 0; while (count--) value = value * 2 + this.bit(); return value; }
    whole() { let value = 0, unit = 1, more; do { more = this.bit(); value += this.get(4) * unit; unit *= 16; } while (more); return value; }
    number() {
      const d = this.get(3);
      if (d === 7) return null;
      if (d === 6) return new Float64Array(Uint8Array.from({length: 8}, () => this.get(8)).buffer)[0];
      const minus = this.bit(), n = this.whole() / 10 ** d;
      return minus ? -n : n;
    }
    text() {
      const at = this.get(4);
      if (at === 14) return null;
      if (at < 14) return WORDS[at];
      return new TextDecoder().decode(Uint8Array.from({length: this.whole()}, () => this.get(8)));
    }
  }

  // 이웃한 대역의 차이(또는 차이의 차이)를 적는다. 부호 길이는 앞선 값들의 크기에 맞춘다(Rice 부호).
  const quantize = values => values.map(v => Math.round(v * UNIT));
  const value = q => q / UNIT || 0;
  const guess = (q, i, order) => order === 0 || i === 0 ? 0 : order === 1 || i === 1 ? q[i - 1] : 2 * q[i - 1] - q[i - 2];
  class Pace {
    constructor(k) { this.sum = 2 ** k * 2; this.count = 2; }
    get k() { let k = 0; while (this.count * 2 ** k < this.sum) k++; return k; }
    add(n) { this.sum += n; if (++this.count > 12) { this.sum = Math.floor(this.sum / 2); this.count = Math.floor(this.count / 2); } }
  }
  function putCurve(out, q, order, first) {
    const pace = new Pace(first);
    q.forEach((v, i) => {
      const d = v - guess(q, i, order), n = d >= 0 ? d * 2 : -d * 2 - 1, k = Math.max(0, pace.k - 1), h = Math.floor(n / 2 ** k);
      if (h < 16) { for (let j = 0; j < h; j++) out.bit(1); out.bit(0); out.put(n % 2 ** k, k); }
      else { for (let j = 0; j < 16; j++) out.bit(1); out.put(n, 24); }
      pace.add(n);
    });
  }
  function writeCurve(out, q) {
    let best;
    for (const order of [0, 1, 2]) for (let first = 0; first < 16; first++) {
      const trial = new Writer(); putCurve(trial, q, order, first);
      const size = trial.bytes.length * 8 - 8 + trial.used;
      if (!best || size < best.size) best = {order, first, size};
    }
    out.put(best.order, 2); out.put(best.first, 4); putCurve(out, q, best.order, best.first);
  }
  function readCurve(input, count) {
    const order = input.get(2), pace = new Pace(input.get(4)), q = [];
    for (let i = 0; i < count; i++) {
      const k = Math.max(0, pace.k - 1);
      let h = 0;
      while (h < 16 && input.bit()) h++;
      const n = h < 16 ? h * 2 ** k + input.get(k) : input.get(24);
      pace.add(n);
      q.push((n % 2 ? -(n + 1) / 2 : n / 2) + guess(q, i, order));
    }
    return q;
  }

  // dsp.js의 predict()가 적용 보정량을 구하는 식과 같다. 결과가 기록과 다르면 기록한 값을 그대로 담는다.
  const POSITIONS = {'E♭': 'Ed', 'A♭': 'Ad'};
  function knownGains(g) {
    const bank = window.HaegeumBank?.profiles, position = POSITIONS[g.position] ?? g.position;
    if (!bank || g.strength !== 0.5) return null;
    const total = [Array(GRID.length).fill(0), Array(GRID.length).fill(0)];
    for (const id of ['A', 'B']) {
      const prefix = [id, g.location, position, ''].join('|');
      const widths = [5, 6, 8, 9, 10].filter(w => bank[prefix + w]);
      const at = mm => {
        const lower = widths.filter(w => w <= mm).pop(), upper = widths.find(w => w >= mm);
        if (lower === undefined || upper === undefined) return null;
        const weight = lower === upper ? 0 : (mm - lower) / (upper - lower), left = bank[prefix + lower].notes, right = bank[prefix + upper].notes;
        return left.map((note, i) => note.map((x, b) => x + weight * (right[i][b] - x)));
      };
      const from = at(g.sourceMm), to = at(g.targetMm);
      if (!from || !to) return null;
      for (let s = 0; s < 2; s++) for (let i = 0; i < GRID.length; i++) total[s][i] += (to[s][i] - from[s][i]) * 0.5 / 2;
    }
    return total.map(curve => curve.map(v => Math.round(Number(Math.min(g.gainLimitDb, Math.max(-g.gainLimitDb, v)).toFixed(4)) * UNIT)));
  }

  function toDigits(bytes) {
    let text = '';
    for (let i = 0; i < bytes.length; i += 7) {
      const part = bytes.slice(i, i + 7);
      text += part.reduce((n, b) => n * 256n + BigInt(b), 0n).toString().padStart(DIGITS[part.length], '0');
    }
    return text;
  }
  function fromDigits(text) {
    const bytes = [];
    for (let i = 0; i < text.length; i += 17) {
      const part = text.slice(i, i + 17), size = DIGITS.indexOf(part.length);
      let n = BigInt(part);
      if (size < 1 || n >= 256n ** BigInt(size)) throw new Error('QR 내용을 읽을 수 없습니다.');
      const block = [];
      for (let j = 0; j < size; j++) { block.unshift(Number(n % 256n)); n /= 256n; }
      bytes.push(...block);
    }
    return Uint8Array.from(bytes);
  }

  function pack(record) {
    const out = new Writer(), start = Date.parse(record.startedAt), graphs = record.predictions ?? [];
    const moment = iso => out.number(iso ? Date.parse(iso) - start : null);
    out.text(record.participant); out.number(start); out.text(record.targetProtocol);
    out.whole(record.responses.length);
    for (const r of record.responses) {
      out.number(r.task); out.bit(r.outcome !== 'incomplete'); moment(r.completedAt); moment(r.answeredAt);
      out.number(r.score); out.number(r.sourceMm); out.number(r.targetMm); out.number(r.location); out.text(r.position);
    }
    out.whole(graphs.length);
    const sources = [];
    for (const g of graphs) {
      out.number(g.task); moment(g.generatedAt);
      for (const v of [g.sourceMm, g.targetMm, g.location, g.strength, g.gainLimitDb]) out.number(v);
      out.text(g.position);
      const grid = same(g.frequencies, GRID);
      out.bit(grid);
      if (!grid) { out.whole(g.frequencies.length); g.frequencies.forEach(f => out.number(f)); }
      out.whole(g.notes.length);
      // 같은 기준음에서 만든 예측음은 기준음 수치를 한 번만 적는다.
      let from = sources.findIndex(s => s.notes.length === g.notes.length && s.notes.every((n, i) => same(n.inputDb, g.notes[i].inputDb)));
      const known = from >= 0;
      if (!known) from = sources.push(g) - 1;
      out.whole(from);
      const gains = knownGains(g), sameGain = !!gains && grid && g.notes.length === 2 && g.notes.every((n, i) => same(quantize(n.gainDb), gains[i]));
      out.bit(sameGain);
      for (const n of g.notes) {
        const input = quantize(n.inputDb), gain = quantize(n.gainDb), output = quantize(n.outputDb);
        out.text(n.string); out.text(n.label);
        if (!known) writeCurve(out, input);
        if (!sameGain) writeCurve(out, gain);
        // 예측음은 '기준음 + 보정량'과의 차이만 적으면 짧다.
        writeCurve(out, output.map((v, i) => v - input[i] - gain[i]));
      }
    }
    const crc = crc32(out.bytes), exact = mark(record);
    out.used = 8; // 바이트 경계
    return [...out.bytes, ...[exact, crc].flatMap(c => [c >>> 24, c >>> 16 & 255, c >>> 8 & 255, c & 255])];
  }

  function unpack(bytes) {
    const body = bytes.slice(0, -8), tail = bytes.slice(-4), exact = bytes.slice(-8, -4);
    const join = b => (b[0] << 24 | b[1] << 16 | b[2] << 8 | b[3]) >>> 0;
    if (crc32(body) !== join(tail)) throw new Error('QR 내용이 손상되었습니다. 다시 읽어 주세요.');
    const input = new Reader(body), participant = input.text(), start = input.number(), targetProtocol = input.text();
    const moment = () => { const n = input.number(); return n == null ? null : new Date(start + n).toISOString(); };
    const responses = Array.from({length: input.whole()}, () => ({
      task: input.number(), outcome: input.bit() ? 'completed' : 'incomplete', completedAt: moment(), answeredAt: moment(),
      score: input.number(), sourceMm: input.number(), targetMm: input.number(), location: input.number(), position: input.text(),
    }));
    const sources = [];
    const predictions = Array.from({length: input.whole()}, () => {
      const g = {task: input.number(), generatedAt: moment(), sourceMm: input.number(), targetMm: input.number(), location: input.number(),
        strength: input.number(), gainLimitDb: input.number(), position: input.text()};
      g.frequencies = input.bit() ? [...GRID] : Array.from({length: input.whole()}, () => input.number());
      const count = input.whole(), from = input.whole(), known = !!sources[from], size = g.frequencies.length;
      if (!known) sources[from] = [];
      const gains = input.bit() ? knownGains(g) ?? fail() : null;
      g.baselineId = 'B' + (from + 1);
      g.notes = Array.from({length: count}, (_, i) => {
        const string = input.text(), label = input.text();
        if (!known) sources[from][i] = readCurve(input, size);
        const base = sources[from][i], gain = gains ? gains[i] : readCurve(input, size), rest = readCurve(input, size);
        return {string, label, inputDb: base.map(value), outputDb: rest.map((v, k) => value(v + base[k] + gain[k])), gainDb: gain.map(value)};
      });
      return g;
    });
    const record = {version: 1, participant, targetProtocol, startedAt: new Date(start).toISOString(), phase: 'done', task: 2, pending: null, responses, predictions};
    if (mark(record) !== join(exact)) fail();
    return record;
  }

  function fail() { throw new Error('참여자 화면과 이 화면의 앱 버전이 다릅니다. 두 화면을 새로고침한 뒤 QR을 다시 찍어 주세요.'); }
  // 엑셀과 CSV에 쓰이는 모든 값. 담기 전과 읽은 뒤가 한 글자도 다르지 않은지 확인하는 데 쓴다.
  const essence = r => JSON.stringify([r.participant, r.targetProtocol, Date.parse(r.startedAt),
    r.responses.map(a => [a.task, a.outcome === 'incomplete', a.completedAt, a.answeredAt, a.score, a.sourceMm, a.targetMm, a.location, a.position ?? null].map(v => v ?? null)),
    (r.predictions ?? []).map(g => [g.task, g.generatedAt, g.sourceMm, g.targetMm, g.location, g.position, g.strength, g.gainLimitDb, g.frequencies,
      g.notes.map(n => [n.string, n.label, n.inputDb, n.outputDb, n.gainDb])])]);
  const mark = record => crc32(new TextEncoder().encode(essence(record)));

  // 한 장의 숫자: 형식 1자리 + 결과 구분 5자리 + 몇 번째 1자리 + 모두 몇 장 1자리 + 내용
  function toParts(record, least = 1) {
    const bytes = pack(record);
    if (essence(unpack(Uint8Array.from(bytes))) !== essence(record)) throw new Error('결과를 그대로 담을 수 없습니다.');
    const text = toDigits(bytes), total = Math.max(least, Math.ceil(text.length / LIMIT));
    if (total > 9) throw new Error('결과가 너무 커서 QR로 만들 수 없습니다.');
    const id = String(crc32(bytes) % 100000).padStart(5, '0'), size = Math.ceil(text.length / total);
    return Array.from({length: total}, (_, i) => MARK + id + (i + 1) + total + text.slice(i * size, (i + 1) * size));
  }
  function readPart(text) {
    const found = /(?:^|#)3(\d{5})([1-9])([1-9])(\d+)$/.exec(text || '');
    return found && +found[2] <= +found[3] ? {id: found[1], index: +found[2], total: +found[3], text: found[4]} : null;
  }
  const fromParts = texts => unpack(fromDigits(texts.join('')));

  window.ResultCode = Object.freeze({toParts, readPart, fromParts});
})();
