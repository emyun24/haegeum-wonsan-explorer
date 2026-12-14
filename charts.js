/* Graphs for the two note-wise spectral envelopes produced by the Colab model. */
(() => {
  "use strict";

  const mounted = new WeakMap();
  const svgNamespace = "http://www.w3.org/2000/svg";
  const seriesStyle = {
    baseline: { color: "#315889", marker: "circle", width: 1.5 },
    predicted: { color: "#a34813", marker: "triangle", width: 1.5 },
    measured: { color: "#0b7366", marker: "square", width: 1.5 },
    gain: { color: "#157164", width: 2.5 }
  };
  const number = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 2 });

  function element(tag, cls, value) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (value !== undefined) el.textContent = value;
    return el;
  }

  function svgElement(tag, attributes, value) {
    const el = document.createElementNS(svgNamespace, tag);
    for (const [key, val] of Object.entries(attributes)) el.setAttribute(key, val);
    if (value !== undefined) el.textContent = value;
    return el;
  }

  function finiteSeries(data, count) {
    return data != null && data.length === count && Array.prototype.every.call(data, Number.isFinite);
  }

  function comparable(report, other) {
    if (!other || other.notes?.length !== report.notes.length ||
        (other.position && report.position && other.position !== report.position) ||
        !finiteSeries(other.freq_hz, report.freq_hz.length)) return false;
    return other.freq_hz.every((f, i) => Math.abs(f - report.freq_hz[i]) < 0.01) &&
      other.notes.every((n, i) => finiteSeries(n.envelope_db, report.freq_hz.length) &&
        (!n.label || !report.notes[i].label || n.label === report.notes[i].label) &&
        (!n.string || !report.notes[i].string || n.string === report.notes[i].string));
  }

  function meanAbsDifference(a, b) {
    return a.reduce((sum, value, i) => sum + Math.abs(value - b[i]), 0) / a.length;
  }

  function bandDifference(label, value) {
    const item = element("div", "hc-stat");
    item.append(element("dt", "", label), element("dd", "", value.toFixed(2) + " dB"));
    return item;
  }

  function makeMarker(style, x, y) {
    const attrs = { class: "hc-marker", fill: "#fff", stroke: style.color, "stroke-width": 1.25 };
    if (style.marker === "circle") return svgElement("circle", { ...attrs, cx: x, cy: y, r: 2.5 });
    if (style.marker === "square") return svgElement("rect", { ...attrs, x: x - 2.4, y: y - 2.4, width: 4.8, height: 4.8 });
    return svgElement("polygon", { ...attrs, points: `${x},${y-3.1} ${x-3},${y+2.3} ${x+3},${y+2.3}` });
  }

  function makeFigure(title, yLabel, values, caption) {
    const figure = element("figure", "hc-figure");
    const header = element("div", "hc-figure-header");
    const heading = element("h4", "hc-heading", title);
    const legend = element("ul", "hc-legend");
    for (const serie of values) {
      const li = element("li");
      const style = seriesStyle[serie.kind];
      const swatch = svgElement("svg", { class: "hc-swatch", viewBox: "0 0 26 12", "aria-hidden": "true" });
      swatch.append(svgElement("line", { x1: 1, x2: 25, y1: 6, y2: 6, stroke: style.color, "stroke-width": style.width }));
      if (style.marker) swatch.append(makeMarker(style, 13, 6));
      li.append(swatch, document.createTextNode(serie.label));
      legend.append(li);
    }
    const chart = svgElement("svg", { class: "hc-plot", role: "img",
      "aria-label": [title, values.map(serie => serie.label).join(", "), caption].join(". ") });
    header.append(heading, legend);
    figure.append(header, element("div", "hc-ylabel", yLabel), chart,
      element("div", "hc-xlabel", "주파수 (Hz · 로그 눈금)"), element("figcaption", "hc-caption", caption));
    return { figure, chart };
  }

  function draw(chart, width, frequencies, values, low, high, tick, isGain) {
    width = Math.max(210, Math.round(width));
    const compact = width < 420;
    const height = isGain ? (compact ? 135 : 146) : (compact ? 170 : 190);
    const margin = { left: 36, right: 14, top: 9, bottom: 23 };
    const xEnd = width - margin.right;
    const yEnd = height - margin.bottom;
    const first = Math.log(frequencies[0]);
    const span = Math.log(frequencies[frequencies.length - 1]) - first;
    const x = f => margin.left + (Math.log(f) - first) / span * (xEnd - margin.left);
    const y = level => margin.top + (high - level) / (high - low) * (yEnd - margin.top);
    const layers = document.createDocumentFragment();
    const frequencyTicks = compact ? [100, 500, 2000, 8000] : [100, 200, 500, 1000, 2000, 5000, 9000];
    for (const f of frequencyTicks) {
      if (f < frequencies[0] || f > frequencies[frequencies.length - 1]) continue;
      layers.append(svgElement("line", { x1: x(f), y1: margin.top, x2: x(f), y2: yEnd, class: "hc-grid-v" }));
      const last = x(f) > xEnd - 12;
      layers.append(svgElement("text", { x: x(f), y: height - 4, "text-anchor": last ? "end" : "middle",
        class: "hc-tick" }, number.format(f)));
    }
    for (let level = low; level <= high; level += tick) {
      layers.append(svgElement("line", { x1: margin.left, y1: y(level), x2: xEnd, y2: y(level),
        class: isGain && level === 0 ? "hc-zero" : "hc-grid" }));
      const prefix = isGain && level > 0 ? "+" : "";
      layers.append(svgElement("text", { x: margin.left - 6, y: y(level) + 4,
        "text-anchor": "end", class: "hc-tick" }, prefix + level));
    }
    // Put all symbols above all paths and stagger their band indices so each
    // curve can still be identified when two or three traces exactly coincide.
    const symbols = document.createDocumentFragment();
    const markerGroups = Math.max(2, Math.min(7, Math.floor((xEnd - margin.left) / 100)));
    values.forEach((serie, index) => {
      const style = seriesStyle[serie.kind];
      const path = Array.from(serie.data, (v, i) =>
        (i ? "L" : "M") + x(frequencies[i]).toFixed(2) + " " + y(v).toFixed(2)).join(" ");
      const attrs = { d: path, fill: "none", stroke: style.color, "stroke-width": style.width,
        "stroke-linecap": "round", "stroke-linejoin": "round" };
      layers.append(svgElement("path", attrs));
      if (!style.marker) return;
      const step = Math.max(1, Math.ceil(frequencies.length / markerGroups));
      const offset = Math.min(step - 1, Math.floor((index + 0.5) * step / values.length));
      for (let i = offset; i < frequencies.length; i += step) {
        symbols.append(makeMarker(style, x(frequencies[i]), y(serie.data[i])));
      }
    });
    layers.append(symbols);
    chart.setAttribute("viewBox", "0 0 " + width + " " + height);
    chart.setAttribute("height", height);
    chart.replaceChildren(layers);
  }

  function render(container, result, comparison = null) {
    const previous = mounted.get(container);
    previous?.observer?.disconnect();
    const report = result?.report;
    const frequencies = report?.freq_hz;
    container.replaceChildren();
    if (!frequencies?.length || !report.notes?.length) return;
    const count = frequencies.length;
    if (count < 2 || !finiteSeries(frequencies, count) ||
        !frequencies.every((v, i) => v > 0 && (!i || v > frequencies[i - 1])) ||
        report.notes.some(note => ["input_db", "output_db", "gain_db"].some(field => !finiteSeries(note[field], count)))) {
      container.append(element("p", "hc-caption", "그래프에 필요한 주파수별 분석값을 읽을 수 없습니다."));
      return;
    }
    const actual = comparable(report, comparison) ? comparison : null;
    const root = element("div", "hc-charts");
    const switches = element("div", "hc-switch");
    switches.setAttribute("role", "group");
    switches.setAttribute("aria-label", "분석할 현 선택");
    const body = element("div", "hc-body");
    root.append(switches, body);
    container.append(root);
    const state = { index: Math.min(previous?.index || 0, report.notes.length - 1), observer: null };
    mounted.set(container, state);
    const controls = report.notes.map((note, i) => {
      const button = element("button", "hc-string", note.string + " · " + note.label);
      button.type = "button";
      button.addEventListener("click", () => {
        if (state.index === i) return;
        state.index = i;
        showNote();
      });
      switches.append(button);
      return button;
    });

    const levels = report.notes.flatMap((note, i) => [
      ...note.input_db, ...note.output_db, ...(actual?.notes[i].envelope_db || [])
    ]);
    // Keep the vertical scale identical when switching between strings.
    const minLevel = Math.min(-20, ...levels);
    const dbStep = Math.abs(minLevel) > 55 ? 20 : 10;
    const axisFloor = Math.floor(minLevel / dbStep) * dbStep;
    const gainMax = Math.max(6, ...report.notes.flatMap(note => Array.from(note.gain_db, Math.abs)));
    const gainStep = Math.ceil(gainMax / 2);
    let redraw = () => {};

    function showNote() {
      const i = state.index;
      const note = report.notes[i];
      controls.forEach((button, index) => button.setAttribute("aria-pressed", String(index === i)));
      const baseline = { kind: "baseline", label: "현재 두께 기준음 · " + number.format(report.source_mm) + " mm", data: note.input_db };
      const prediction = { kind: "predicted", label: "예측음 · " + number.format(report.target_mm) + " mm", data: note.output_db };
      const series = [baseline, prediction];
      if (actual) series.push({ kind: "measured", label: "목표 두께 실측음 · " + number.format(report.target_mm) + " mm",
        data: actual.notes[i].envelope_db });
      const context = note.string + " " + note.label + " 음에서 ";
      const envelope = makeFigure("주파수별 소리 분포", "상대 세기 (dB)", series,
        context + "각 소리의 가장 강한 대역을 0 dB로 맞췄습니다. 선이 높을수록 그 소리에서 해당 대역이 상대적으로 강합니다. 현재 두께 기준음은 같은 두께로 연주한 다섯 녹음의 평균 음색을 반영합니다.");
      const metrics = element("dl", "hc-stats");
      if (actual) {
        metrics.append(bandDifference("현재 두께 기준음과 목표 두께 실측음의 평균 차이", meanAbsDifference(note.input_db, actual.notes[i].envelope_db)),
          bandDifference("예측음과 목표 두께 실측음의 평균 차이", meanAbsDifference(note.output_db, actual.notes[i].envelope_db)));
      } else {
        metrics.append(bandDifference("현재 두께 기준음과 예측음의 평균 차이", meanAbsDifference(note.input_db, note.output_db)));
      }
      const distanceText = actual
        ? count + "개 대역에서 상대 세기 차이의 절댓값을 평균했습니다. 예측음의 값이 현재 두께 기준음의 값보다 작으면, 이 현에서는 예측음의 주파수 분포가 목표 두께 실측음에 더 가깝습니다."
        : count + "개 대역에서 현재 두께 기준음과 예측음의 상대 세기 차이를 절댓값으로 평균했습니다. 목표 두께로 연주한 실측 녹음을 추가하면 두 소리 각각이 실측음에 얼마나 가까운지 비교할 수 있습니다.";
      const gainSeries = [{ kind: "gain", label: note.string + " 보정량", data: note.gain_db }];
      const adjustment = makeFigure("예측에 적용한 보정량", "보정량 (dB)", gainSeries,
        "현재 두께 기준음(" + number.format(report.source_mm) + " mm)으로 " + number.format(report.target_mm) +
        " mm 예측음을 만들 때 적용한 값입니다. 양수는 키운 대역, 음수는 줄인 대역이고 0 dB는 그대로 둔 대역입니다. 전체 음량을 맞추기 전의 보정량을 표시합니다.");
      body.replaceChildren(envelope.figure, metrics, element("p", "hc-distance-note", distanceText), adjustment.figure);
      if (comparison && !actual) body.append(element("p", "hc-caption", "실측 녹음과 주파수 또는 음 조건이 달라 실측 비교를 표시할 수 없습니다."));
      redraw = () => {
        const w = envelope.chart.getBoundingClientRect().width || body.clientWidth || 640;
        draw(envelope.chart, w, frequencies, series, axisFloor, 0, dbStep, false);
        draw(adjustment.chart, w, frequencies, gainSeries, -2 * gainStep, 2 * gainStep, gainStep, true);
      };
      redraw();
    }
    showNote();
    if (typeof ResizeObserver !== "undefined") {
      let lastWidth = 0;
      state.observer = new ResizeObserver(entries => {
        const width = Math.round(entries[0].contentRect.width);
        if (width > 0 && lastWidth !== width) {
          lastWidth = width;
          redraw();
        }
      });
      state.observer.observe(body);
    }
  }

  globalThis.HaegeumCharts = { render };
})();
