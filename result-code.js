/* 끝난 실험 기록 <-> QR에 담는 주소.
 * 주소의 # 뒤에 숫자로만 적으므로 서버로는 전송되지 않는다. 한 장에 담고, 아주 길 때만 여러 장으로 나눈다.
 * 그래프 수치는 0.1 dB 단위로 반올림한다. 녹음과 생성한 소리는 담지 않는다. */
(() => {
  'use strict';
  const STEP = 0.1, MARK = '2', LIMIT = 2600;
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

  // 이웃한 대역의 차이(또는 차이의 차이)만 적는다(Golomb-Rice 부호).
  const quantize = values => values.map(v => Math.round(v / STEP));
  const value = q => Math.round(q * STEP * 100) / 100;
  function writeCurve(out, q) {
    const plans = [1, 2].map(order => {
      const codes = q.map((v, i) => {
        const guess = order === 1 || i < 2 ? (q[i - 1] ?? 0) : 2 * q[i - 1] - q[i - 2], d = v - guess;
        return d >= 0 ? d * 2 : -d * 2 - 1;
      });
      const cost = k => codes.reduce((sum, n) => { const h = Math.floor(n / 2 ** k); return sum + (h < 20 ? h + 1 + k : 40); }, 0);
      let k = 0;
      for (let i = 1; i < 15; i++) if (cost(i) < cost(k)) k = i;
      return {codes, k, cost: cost(k)};
    });
    const second = plans[1].cost < plans[0].cost, {codes, k} = plans[second ? 1 : 0];
    out.bit(second); out.put(k, 4);
    for (const n of codes) {
      const h = Math.floor(n / 2 ** k);
      if (h < 20) { for (let i = 0; i < h; i++) out.bit(1); out.bit(0); out.put(n % 2 ** k, k); }
      else { for (let i = 0; i < 20; i++) out.bit(1); out.put(n, 20); }
    }
  }
  function readCurve(input, count) {
    const second = input.bit(), k = input.get(4), q = [];
    for (let i = 0; i < count; i++) {
      let h = 0;
      while (h < 20 && input.bit()) h++;
      const n = h < 20 ? h * 2 ** k + input.get(k) : input.get(20), d = n % 2 ? -(n + 1) / 2 : n / 2;
      q.push(d + (!second || i < 2 ? (q[i - 1] ?? 0) : 2 * q[i - 1] - q[i - 2]));
    }
    return q;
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
      for (const n of g.notes) {
        const input = quantize(n.inputDb), gain = quantize(n.gainDb), output = quantize(n.outputDb);
        out.text(n.string); out.text(n.label);
        if (!known) writeCurve(out, input);
        writeCurve(out, gain);
        // 예측음은 '기준음 + 보정량'과의 차이만 적으면 짧다.
        writeCurve(out, output.map((v, i) => v - input[i] - gain[i]));
      }
    }
    const crc = crc32(out.bytes);
    return [...out.bytes, crc >>> 24, crc >>> 16 & 255, crc >>> 8 & 255, crc & 255];
  }

  function unpack(bytes) {
    const body = bytes.slice(0, -4), tail = bytes.slice(-4);
    if (crc32(body) !== ((tail[0] << 24 | tail[1] << 16 | tail[2] << 8 | tail[3]) >>> 0)) throw new Error('QR 내용이 손상되었습니다. 다시 읽어 주세요.');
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
      g.baselineId = 'B' + (from + 1);
      g.notes = Array.from({length: count}, (_, i) => {
        const string = input.text(), label = input.text();
        if (!known) sources[from][i] = readCurve(input, size);
        const base = sources[from][i], gain = readCurve(input, size), rest = readCurve(input, size);
        return {string, label, inputDb: base.map(value), outputDb: rest.map((v, k) => value(v + base[k] + gain[k])), gainDb: gain.map(value)};
      });
      return g;
    });
    return {version: 1, participant, targetProtocol, startedAt: new Date(start).toISOString(), phase: 'done', task: 2, pending: null, responses, predictions};
  }

  // 한 장의 숫자: 형식 1자리 + 결과 구분 5자리 + 몇 번째 1자리 + 모두 몇 장 1자리 + 내용
  function toParts(record) {
    const bytes = pack(record), text = toDigits(bytes), total = Math.ceil(text.length / LIMIT);
    if (total > 9) throw new Error('결과가 너무 커서 QR로 만들 수 없습니다.');
    const id = String(crc32(bytes) % 100000).padStart(5, '0'), size = Math.ceil(text.length / total);
    return Array.from({length: total}, (_, i) => MARK + id + (i + 1) + total + text.slice(i * size, (i + 1) * size));
  }
  function readPart(text) {
    const found = /(?:^|#)2(\d{5})([1-9])([1-9])(\d+)$/.exec(text || '');
    return found && +found[2] <= +found[3] ? {id: found[1], index: +found[2], total: +found[3], text: found[4]} : null;
  }
  const fromParts = texts => unpack(fromDigits(texts.join('')));

  window.ResultCode = Object.freeze({toParts, readPart, fromParts, step: STEP});
})();
