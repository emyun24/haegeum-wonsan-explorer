/* Offline .xlsx export. Charts reference workbook cells and include cached data
 * for readers that render the chart before opening the source worksheet. */
(() => {
  'use strict';
  const sheetNS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const relNS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const drawingNS = 'http://schemas.openxmlformats.org/drawingml/2006/';
  const rawName = '그래프 수치';
  const declaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const escape = text => String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const pitchName = code => ({Ed:'E♭', Ad:'A♭'}[code] || code || '');
  const column = index => String.fromCharCode(65 + index); // Worksheets use columns A–Q.

  // The package contains UTF-8 XML only. Stored ZIP entries keep the
  // download synchronous, including inside mobile browser click handlers.
  function zip(parts) {
    const encode = new TextEncoder();
    const table = Uint32Array.from({length:256}, (_, i) => {
      let c = i;
      for (let bit = 0; bit < 8; bit++) c = (c >>> 1) ^ ((c & 1) ? 0xedb88320 : 0);
      return c;
    });
    const local = [], central = [];
    let offset = 0, centralSize = 0;
    function header(size) {
      const bytes = new Uint8Array(size), view = new DataView(bytes.buffer);
      return {bytes, u16:(i,v) => view.setUint16(i,v,true), u32:(i,v) => view.setUint32(i,v,true)};
    }
    for (const [path, xml] of parts) {
      const name = encode.encode(path), data = encode.encode(declaration + xml);
      let crc = 0xffffffff;
      for (const b of data) crc = (crc >>> 8) ^ table[(crc ^ b) & 255];
      crc = (crc ^ 0xffffffff) >>> 0;
      const file = header(30);
      file.u32(0,0x04034b50); file.u16(4,20); file.u16(6,0x0800); file.u16(12,33);
      file.u32(14,crc); file.u32(18,data.length); file.u32(22,data.length); file.u16(26,name.length);
      local.push(file.bytes,name,data);
      const dir = header(46);
      dir.u32(0,0x02014b50); dir.u16(4,20); dir.u16(6,20); dir.u16(8,0x0800); dir.u16(14,33);
      dir.u32(16,crc); dir.u32(20,data.length); dir.u32(24,data.length); dir.u16(28,name.length);
      dir.u32(42,offset);
      central.push(dir.bytes,name);
      offset += 30 + name.length + data.length;
      centralSize += 46 + name.length;
    }
    const end = header(22);
    end.u32(0,0x06054b50); end.u16(8,parts.size); end.u16(10,parts.size);
    end.u32(12,centralSize); end.u32(16,offset);
    const output = new Uint8Array(offset + centralSize + 22);
    let at = 0;
    for (const chunk of [...local,...central,end.bytes]) { output.set(chunk,at); at += chunk.length; }
    return output;
  }

  function relationships(items) {
    return '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      items.map(([type,target],i) => '<Relationship Id="rId'+(i+1)+'" Type="'+relNS+'/'+type+'" Target="'+target+'"/>').join('') +
      '</Relationships>';
  }

  const styles = '<styleSheet xmlns="'+sheetNS+'"><fonts count="3">'+
    '<font><sz val="11"/><color rgb="FF202C3C"/><name val="맑은 고딕"/></font>'+
    '<font><b/><sz val="17"/><color rgb="FF28456F"/><name val="맑은 고딕"/></font>'+
    '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="맑은 고딕"/></font></fonts>'+
    '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'+
    '<fill><patternFill patternType="solid"><fgColor rgb="FF354F80"/><bgColor indexed="64"/></patternFill></fill></fills>'+
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'+
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'+
    '<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'+
    '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>'+
    '<xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs>'+
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

  function row(n, values, style=0, height=0) {
    const cells = values.map((v,i) => {
      if (v == null || v === '') return '';
      const addr = ' r="'+column(i)+n+'" s="'+style+'"';
      if (typeof v === 'number' && Number.isFinite(v)) return '<c'+addr+'><v>'+v+'</v></c>';
      return '<c'+addr+' t="inlineStr"><is><t xml:space="preserve">'+escape(v)+'</t></is></c>';
    }).join('');
    return '<row r="'+n+'"'+(height ? ' ht="'+height+'" customHeight="1"' : '')+'>'+cells+'</row>';
  }
  function worksheet(rows, widths, raw=false, hasDrawing=false) {
    const pane = raw ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' : '';
    return '<worksheet xmlns="'+sheetNS+'" xmlns:r="'+relNS+'"><sheetViews><sheetView workbookViewId="0" showGridLines="'+Number(raw)+'">'+pane+
      '</sheetView></sheetViews><sheetFormatPr defaultRowHeight="17"/><cols>'+
      widths.map((w,i) => '<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+w+'" customWidth="1"/>').join('')+
      '</cols><sheetData>'+rows.join('')+'</sheetData>'+(hasDrawing ? '<drawing r:id="rId1"/>' : '')+'</worksheet>';
  }

  function title(text,size) {
    return '<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="ko-KR" sz="'+size+'"/>'+
      '<a:t>'+escape(text)+'</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>';
  }
  function valuesRef(col,start,values) {
    const range = "'"+rawName+"'!$"+col+'$'+start+':$'+col+'$'+(start+values.length-1);
    return '<c:numRef><c:f>'+range+'</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="'+values.length+'"/>'+
      values.map((v,i) => '<c:pt idx="'+i+'"><c:v>'+v+'</c:v></c:pt>').join('')+'</c:numCache></c:numRef>';
  }
  function chartSeries(index, name, color, columnY, frequencies, values, start) {
    return '<c:ser><c:idx val="'+index+'"/><c:order val="'+index+'"/><c:tx><c:v>'+escape(name)+'</c:v></c:tx>'+
      '<c:spPr><a:ln w="23000"><a:solidFill><a:srgbClr val="'+color+'"/></a:solidFill></a:ln></c:spPr>'+
      '<c:marker><c:symbol val="none"/></c:marker><c:xVal>'+valuesRef('K',start,frequencies)+'</c:xVal>'+
      '<c:yVal>'+valuesRef(columnY,start,values)+'</c:yVal><c:smooth val="0"/></c:ser>';
  }
  function axis(id,other,horizontal,scale,unit) {
    const scaleXML = (horizontal ? '<c:logBase val="10"/>' : '')+'<c:orientation val="minMax"/>'+
      '<c:max val="'+scale[1]+'"/><c:min val="'+scale[0]+'"/>';
    const grid = '<c:majorGridlines><c:spPr><a:ln w="7000"><a:solidFill><a:srgbClr val="DDE3EC"/></a:solidFill></a:ln></c:spPr></c:majorGridlines>';
    return '<c:valAx><c:axId val="'+id+'"/><c:scaling>'+scaleXML+'</c:scaling><c:delete val="0"/>'+
      '<c:axPos val="'+(horizontal ? 'b' : 'l')+'"/>'+(horizontal ? '' : grid)+title(unit,925)+
      '<c:numFmt formatCode="0" sourceLinked="0"/><c:majorTickMark val="out"/><c:minorTickMark val="none"/>'+
      '<c:tickLblPos val="low"/><c:crossAx val="'+other+'"/><c:crosses val="min"/></c:valAx>';
  }
  function chart(graph,note,start,gain,yRange) {
    const f = graph.frequencies;
    const kind = gain ? '예측에 적용한 보정량' : '주파수별 소리 분포';
    const label = graph.sourceMm+' → '+graph.targetMm+' mm · '+note.string+' '+note.label+' · '+kind;
    const series = gain ? chartSeries(0,'적용 보정량','157164','N',f,note.gainDb,start) :
      chartSeries(0,'기준음 '+graph.sourceMm+' mm','315889','L',f,note.inputDb,start)+
      chartSeries(1,'예측음 '+graph.targetMm+' mm','A34813','M',f,note.outputDb,start);
    return '<c:chartSpace xmlns:c="'+drawingNS+'chart" xmlns:a="'+drawingNS+'main" xmlns:r="'+relNS+'">'+
      '<c:lang val="ko-KR"/><c:roundedCorners val="0"/><c:chart>'+title(label,1250)+'<c:autoTitleDeleted val="0"/>'+
      '<c:plotArea><c:layout/><c:scatterChart><c:scatterStyle val="line"/><c:varyColors val="0"/>'+series+
      '<c:axId val="100"/><c:axId val="200"/></c:scatterChart>'+
      axis(100,200,true,[f[0],f[f.length-1]],'주파수 (Hz · 로그 눈금)')+
      axis(200,100,false,yRange,gain ? '보정량 (dB)' : '상대 세기 (dB)')+
      '</c:plotArea><c:legend><c:legendPos val="b"/><c:layout/><c:overlay val="0"/></c:legend>'+
      '<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>';
  }
  function drawing(charts) {
    const anchors = charts.map(({rowIndex,label},i) => {
      const id = i+1;
      return '<xdr:oneCellAnchor><xdr:from><xdr:col>0</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>'+rowIndex+
        '</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:ext cx="5334000" cy="2305050"/>'+
        '<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="'+id+'" name="'+escape(label)+'"/>'+
        '<xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm>'+
        '<a:graphic><a:graphicData uri="'+drawingNS+'chart"><c:chart xmlns:c="'+drawingNS+'chart" xmlns:r="'+relNS+
        '" r:id="rId'+id+'"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:oneCellAnchor>';
    });
    return '<xdr:wsDr xmlns:xdr="'+drawingNS+'spreadsheetDrawing" xmlns:a="'+drawingNS+'main">'+anchors.join('')+'</xdr:wsDr>';
  }

  function build(record,formatTime) {
    const parts = new Map(), overrides = [], sheetNames = [], workbookRels = [];
    function part(path,mime,xml) {
      parts.set(path,xml); overrides.push('<Override PartName="/'+path+'" ContentType="application/vnd.openxmlformats-officedocument.'+mime+'+xml"/>');
    }
    function addSheet(name,xml) {
      const id = sheetNames.push(name);
      workbookRels.push(['worksheet','worksheets/sheet'+id+'.xml']);
      part('xl/worksheets/sheet'+id+'.xml','spreadsheetml.worksheet',xml);
      return id;
    }
    function time(value) { return value ? formatTime(value) : ''; }
    const graphs = record.predictions ?? [], rawRows = [];
    rawRows.push(row(1,['참여자 번호','예측 번호','과업','생성 시각(KST)','현재 두께(mm)','목표 두께(mm)','배치 위치','운지 포지션','현','음','주파수(Hz)','기준음 상대 세기(dB)','예측음 상대 세기(dB)','적용 보정량(dB)','보정 강도','보정 한도(dB)'],2,26));
    function summary() {
      const rows = [row(1,[record.participant+(record.testOnly ? ' · 시험 기록' : '')+'  |  과업 결과'],1,30),
        row(2,['참여 시작 '+time(record.startedAt)+' · 예측음 '+graphs.length+'개']),
        row(3,['과업','SEQ (1~7)','완료 여부','현재 두께(mm)','목표 두께(mm)','배치 위치','운지 포지션','과업 종료(KST)','응답 시각(KST)','두께 배정 방식'],2,24)];
      record.responses.forEach((r,i) => rows.push(row(i+4,['T'+r.task,r.score,r.outcome==='incomplete'?'미완료':'완료',r.sourceMm,r.targetMm,r.location,pitchName(r.position),time(r.completedAt),time(r.answeredAt),record.targetProtocol])));
      return rows;
    }
    const widths=[13,14,14,17,17,13,14,32,32,21];
    let chartCount=0;
    if (!graphs.length) addSheet('과업 결과',worksheet([...summary(),row(7,['이 기록에 저장된 그래프 수치가 없습니다.'])],widths));
    graphs.forEach((g,index) => {
      const isFirst = index===0, rows = isFirst ? summary() : [];
      const headerRow = isFirst ? 7 : 1;
      rows.push(row(headerRow,['예측 '+(index+1)+'  |  '+g.sourceMm+' → '+g.targetMm+' mm'],1,26));
      rows.push(row(headerRow+1,['T'+g.task+' · 위치 '+g.location+' · '+pitchName(g.position)+' 포지션 · '+time(g.generatedAt)]));
      const name = (String(index+1).padStart(2,'0')+' '+g.sourceMm+'→'+g.targetMm+' mm').slice(0,31);
      const sheet = addSheet(name,worksheet(rows,widths,false,true)), anchors=[], chartRels=[];
      const min = Math.min(-20,...g.notes.flatMap(n => [...n.inputDb,...n.outputDb]));
      const step = Math.abs(min)>55 ? 20 : 10;
      const range = [step*Math.floor(min/step),0], limit = g.gainLimitDb || 6;
      for (const note of g.notes) {
        const start = rawRows.length+1;
        g.frequencies.forEach((f,i) => rawRows.push(row(rawRows.length+1,[record.participant,index+1,'T'+g.task,time(g.generatedAt),g.sourceMm,g.targetMm,g.location,pitchName(g.position),note.string,note.label,f,note.inputDb[i],note.outputDb[i],note.gainDb[i],g.strength,g.gainLimitDb])));
        for (const gain of [false,true]) {
          chartCount++;
          anchors.push({rowIndex:headerRow+1+12*anchors.length,label:note.string+' '+(gain?'보정량':'주파수 분포')});
          part('xl/charts/chart'+chartCount+'.xml','drawingml.chart',chart(g,note,start,gain,gain ? [-limit,limit] : range));
          chartRels.push(['chart','../charts/chart'+chartCount+'.xml']);
        }
      }
      part('xl/drawings/drawing'+sheet+'.xml','drawing',drawing(anchors));
      parts.set('xl/worksheets/_rels/sheet'+sheet+'.xml.rels',relationships([['drawing','../drawings/drawing'+sheet+'.xml']]));
      parts.set('xl/drawings/_rels/drawing'+sheet+'.xml.rels',relationships(chartRels));
    });
    if (graphs.length) addSheet(rawName,worksheet(rawRows,[15,13,10,34,19,19,12,16,10,10,18,24,24,20,14,20],true));
    const sheetList = sheetNames.map((name,i) => '<sheet name="'+escape(name)+'" sheetId="'+(i+1)+'" r:id="rId'+(i+1)+'"/>').join('');
    part('xl/workbook.xml','spreadsheetml.sheet.main','<workbook xmlns="'+sheetNS+'" xmlns:r="'+relNS+'"><bookViews><workbookView activeTab="0"/></bookViews><sheets>'+sheetList+'</sheets></workbook>');
    part('xl/styles.xml','spreadsheetml.styles',styles);
    workbookRels.push(['styles','styles.xml']);
    parts.set('_rels/.rels',relationships([['officeDocument','xl/workbook.xml']]));
    parts.set('xl/_rels/workbook.xml.rels',relationships(workbookRels));
    parts.set('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'+
      '<Default Extension="xml" ContentType="application/xml"/>'+overrides.join('')+'</Types>');
    return zip(parts);
  }
  window.StudyWorkbook=Object.freeze({build});
})();
