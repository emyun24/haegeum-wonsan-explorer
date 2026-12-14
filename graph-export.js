/* Store only the numeric series used to draw the participant's prediction graphs. */
(() => {
  'use strict';

  function copySeries(values, length) {
    if (!values || values.length !== length) throw new Error('그래프 대역 수를 확인해 주세요.');
    const series = Array.from(values);
    if (!series.every(Number.isFinite)) throw new Error('그래프에 올바르지 않은 수치가 있습니다.');
    return series;
  }

  function capture(report, baselineId, task, generatedAt) {
    const count = report.freq_hz.length;
    if (count < 2 || report.notes.length !== 2) throw new Error('두 현의 그래프를 확인할 수 없습니다.');
    return {
      baselineId, task, generatedAt,
      sourceMm: report.source_mm, targetMm: report.target_mm,
      location: report.location, position: report.position,
      strength: report.strength, gainLimitDb: report.gain_limit_db,
      frequencies: copySeries(report.freq_hz, count),
      notes: report.notes.map(note => ({
        string: note.string, label: note.label,
        inputDb: copySeries(note.input_db, count),
        outputDb: copySeries(note.output_db, count),
        gainDb: copySeries(note.gain_db, count)
      }))
    };
  }

  function toCSV(record, formatTime) {
    const header = [
      '참여자 번호', '과업', '과업 완료 여부', 'SEQ 점수(1=매우 어려웠다, 7=매우 쉬웠다)',
      '참여 시작 시각(KST)', '과업 종료 시각(KST)', '설문 제출 시각(KST)',
      '녹음 원산 두께(mm)', '목표 원산 두께(mm)', '배치 위치', '운지 포지션', '과업 두께 배정 방식'
    ];
    const startedAt = formatTime(record.startedAt);
    const rows = record.responses.map(answer => [
      record.participant, 'T' + answer.task, answer.outcome === 'incomplete' ? '미완료' : '완료',
      answer.score, startedAt, formatTime(answer.completedAt), formatTime(answer.answeredAt),
      answer.sourceMm, answer.targetMm, answer.location, answer.position, record.targetProtocol
    ]);
    const lines = [header, ...rows].map(row =>
      row.map(value => '"' + String(value ?? '').replace(/"/g, '""') + '"').join(',')
    );
    return '\uFEFF' + lines.join('\r\n') + '\r\n';
  }

  window.StudyGraphs = Object.freeze({capture, toCSV});
})();
