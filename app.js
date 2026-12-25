(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const conditionsForm = byId('conditions-form');
  const locationChoice = conditionsForm.elements.namedItem('location-choice');
  const positionChoice = conditionsForm.elements.namedItem('position-choice');
  function setConditionChoices(c) {
    locationChoice.value = String(c.location);
    positionChoice.value = c.position;
    byId('current').value = c.current;
  }
  function revealStage(section, focusTarget, block = 'start') {
    focusTarget.focus({preventScroll:true});
    section.scrollIntoView({block, behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
  }
  const make = (tag, text, cls) => {
    const e = document.createElement(tag);
    if (text != null) e.textContent = text;
    if (cls) e.className = cls;
    return e;
  };
  let config = null, baseline = null, baselineUrl = null, originalUrl = null, study = null, recorder;
  let epoch = 0, job = false, captureBusy = false, count = 0, attempted = false, restored = false;
  let previousSlots = [], restoration = 0, cancelCompute = null;
  const results = new Map(), heard = new Set();
  const pitch = code => code === 'Ed' ? 'E♭' : 'A♭';
  function taskTargets(source) {
    if (study?.targetProtocol === 'legacy-v1') return [source === 6 ? 5 : 6, source === 9 ? 10 : 9];
    return [source === 5 ? 6 : 5, source === 10 ? 9 : 10];
  }
  const allowed = x => Number.isFinite(x) && x >= 5 && x <= 10;
  const setStatus = (id, value, error = false) => { const e=byId(id); e.textContent=value; e.dataset.error=String(error); };
  function player(url, title) {
    const p = document.createElement('audio');
    p.src = url; p.controls = true; p.preload = 'metadata'; p.setAttribute('aria-label',title);
    return p;
  }
  document.addEventListener('play', event => {
    if (event.target.tagName === 'AUDIO') document.querySelectorAll('audio').forEach(a => { if (a !== event.target) a.pause(); });
  }, true);
  function toggleControls() {
    const first = study?.responses[0];
    const locked = study?.phase === 'survey' || (baseline && study?.task === 2 && !!first?.sourceDigest && first.sourceDigest === baseline.digest && config?.current === first.sourceMm && config?.location === first.location && pitch(config.position) === first.position);
    recorder?.setEnabled(!!config && !restored && !job && !locked);
    byId('edit-settings').disabled = Boolean(locked || job || captureBusy);
    byId('build').disabled = Boolean(!config || count !== 5 || job || captureBusy || locked || baseline);
    byId('generate').disabled = !baseline || job || captureBusy || study?.phase === 'survey';
    byId('confirm-settings').disabled = job;
  }
  function updateStudy() {
    if (!study) return;
    const current = config?.current ?? study.responses[0]?.sourceMm;
    const targets = taskTargets(current);
    const second = study.task === 2;
    byId('taskbar').hidden = !baseline || byId('target-panel').hidden;
    // 완료 버튼과 안내는 예측 단계부터 보인다. 녹음 단계에는 미완료 종료만 남긴다.
    byId('study-panel').dataset.mode = !study.participant && !config ? 'none' :
      baseline || study.phase !== 'task' ? 'full' : second ? 'resume' : 'stop';
    byId('step').textContent = study.phase === 'done' ? '완료' : '과업 '+ study.task +' / 2';
    byId('task-text').textContent = study.phase === 'done' ? '두 과업의 응답을 저장했습니다.' :
      !allowed(current) ? '현재 원산 조건을 입력하고 현재 두께 기준음을 만들어 주세요.' :
      second ? targets[1]+'\u00a0mm 소리를 생성하고, '+targets[0]+'\u00a0mm와 '+targets[1]+'\u00a0mm 소리를 번갈아 들어보세요.' :
      targets[0]+'\u00a0mm 소리를 생성해서 원본과 비교해 들어보세요.';
    const first = study.responses[0];
    const compatible = !second || !first?.sourceDigest || (baseline?.digest === first.sourceDigest &&
      current === first.sourceMm && config.location === first.location && pitch(config.position) === first.position);
    const ready = !!baseline && compatible && heard.has(targets[0]) && (!second || heard.has(targets[1]));
    const hint = ready ? '청취를 마치면 과업 완료를 눌러 주세요.' : !baseline ? (second ? '과업 2를 이어가려면 과업 1과 같은 조건과 다섯 녹음으로 현재 두께 기준음을 다시 만들어 주세요.' : '먼저 현재 두께 기준음을 만들어 주세요.') :
      !compatible ? '첫 과업에서 사용한 다섯 녹음과 조건으로 기준음을 다시 만들어 주세요.' :
      second ? '생성한 '+targets[0]+' mm와 '+targets[1]+' mm 소리를 각각 재생해 주세요.' : '생성한 '+targets[0]+' mm 소리를 재생해 주세요.';
    StudySession.setReady(ready && !job,hint,{...config,target:targets[second ? 1 : 0],sourceDigest:baseline?.digest,attempted:attempted && !job});
    for (const item of results.values()) item.research.hidden=!!study.participant && study.phase!=='done';
    toggleControls();
  }
  function clearOutputs() {
    epoch++; cancelCompute?.(); job=false;
    if (baselineUrl) URL.revokeObjectURL(baselineUrl);
    if (originalUrl) URL.revokeObjectURL(originalUrl);
    for (const item of results.values()) {
      HaegeumCharts.render(item.graph,null); URL.revokeObjectURL(item.url);
      if (item.actualUrl) URL.revokeObjectURL(item.actualUrl);
    }
    baseline=null; baselineUrl=null; originalUrl=null; restored=false; results.clear(); heard.clear();
    for (const id of ['baseline','results','original-extra','graphs']) byId(id).replaceChildren();
    byId('target-panel').hidden=byId('listening-panel').hidden=true;
    setStatus('base-status',''); setStatus('status','');
  }
  function clearAll() {
    restoration++; config=null; attempted=false; clearOutputs(); recorder?.reset(); previousSlots=[];
    byId('record-panel').hidden=byId('settings-summary').hidden=true; byId('conditions-form').hidden=false;
    conditionsForm.reset(); byId('takes').hidden=false; byId('build').hidden=false;
    toggleControls();
  }
  function showSettings(c) {
    config=c;
    setConditionChoices(c);
    byId('conditions-form').hidden=true; byId('settings-summary').hidden=byId('record-panel').hidden=false;
    byId('conditions-value').textContent='박 원산 '+c.current+' mm · 위치 '+c.location+' · '+pitch(c.position)+' 포지션';
    byId('note-instruction').textContent='유현 '+pitch(c.position)+' → 중현 '+(c.position==='Ed'?'A♭':'D♭')+
      ' 순서로 1지를 연주하세요. 조용한 곳에서 마이크와의 거리를 일정하게 유지해 주세요.';
    updateStudy();
  }
  byId('conditions-form').addEventListener('submit', e => {
    e.preventDefault(); restoration++;
    showSettings({location:Number(locationChoice.value),position:positionChoice.value,current:byId('current').valueAsNumber});
    revealStage(byId('record-panel'),byId('record-heading'));
  });
  byId('edit-settings').addEventListener('click',() => {
    if ((count || baseline) && !confirm(
      '기존 녹음 '+count+'회는 유지되고 기준음과 예측 결과는 초기화됩니다. 녹음 당시 조건이 수정할 조건과 다르면 해당 회차를 다시 녹음해 주세요. 조건을 변경할까요?'
    )) return;
    const old=config;
    if (study?.participant) FieldCache.remove(study.participant,study.sessionId).catch(()=>{});
    clearOutputs();
    config=null;
    // 새로고침 뒤 불러온 상태에서 조건을 바꿔도 다시 녹음할 수 있어야 한다.
    byId('takes').hidden=byId('build').hidden=false;
    byId('take-progress').textContent=count+' / 5회';
    byId('record-panel').hidden=byId('settings-summary').hidden=true;
    byId('conditions-form').hidden=false;
    setConditionChoices(old);
    updateStudy(); revealStage(byId('conditions-panel'),conditionsForm.querySelector('input:checked'));
  });
  recorder = FieldRecordings.init(byId('takes'),{onChange(info) {
    count=info.count; captureBusy=info.busy; byId('take-progress').textContent=count+' / 5회';
    const slots=recorder?.getTakes() || [];
    const changed=previousSlots.some((v,i)=>v!==slots[i]) || (slots.length && previousSlots.length!==slots.length);
    previousSlots=slots.slice();
    if (changed && baseline && !restored) {
      clearOutputs();
      if (study?.participant) FieldCache.remove(study.participant,study.sessionId).catch(()=>{});
    }
    if (info.count && !restored) attempted=true;
    updateStudy();
  }});
  async function compute(action,payload) {
    const bank=byId('bank-script'), engine=byId('engine-script');
    const libs = bank.src ? 'importScripts('+JSON.stringify(bank.src)+','+JSON.stringify(engine.src)+');' : bank.textContent+'\n'+engine.textContent;
    const handler="\nself.onmessage=({data})=>{try{const p=data.payload;const r=data.action==='baseline'?HaegeumDSP.buildBaseline(p.takes,p.position):HaegeumDSP.predict(p.samples,p.options,HaegeumBank);self.postMessage({result:r},[r.samples.buffer]);}catch(e){self.postMessage({error:e.message});}};";
    let url,worker, stop;
    try {
      let response;
      try {
        url=URL.createObjectURL(new Blob([libs,handler],{type:'text/javascript'}));
        worker=new Worker(url);
        response=await new Promise((resolve,reject)=>{
          stop=()=>reject(new DOMException('조건 변경','AbortError')); cancelCompute=stop;
          worker.onmessage=e=>resolve(e.data); worker.onerror=e=>{e.preventDefault();reject(Error('worker'));};
          worker.postMessage({action,payload});
        });
      } catch(err) {
        if (err.name==='AbortError') throw err;
        return action==='baseline'?HaegeumDSP.buildBaseline(payload.takes,payload.position):HaegeumDSP.predict(payload.samples,payload.options,HaegeumBank);
      }
      if (response.error) throw Error(response.error);
      return response.result;
    } finally {worker?.terminate(); if(url)URL.revokeObjectURL(url); if(cancelCompute===stop)cancelCompute=null;}
  }
  async function hash(samples) {
    if(!globalThis.crypto?.subtle) return null;
    const bytes=await crypto.subtle.digest('SHA-256',samples);
    return Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
  }
  // 원본과 생성을 같은 모양의 글로 적는다: 제목 + 조건 + 재생기.
  function soundRow(title, condition, audio) {
    const row=make('article',null,'sound'), heading=make('h4',title);
    heading.tabIndex=-1;
    row.append(heading,make('p',condition,'result-meta'),audio);
    return row;
  }
  function installBaseline(record,fromCache=false) {
    // The same baseline must keep its identity across a reload. Older cache
    // entries have no ID, but there can only be one such entry per session.
    record.baselineId ??= fromCache ? 'restored-baseline' :
      (globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + '-' + Math.random().toString(36).slice(2));
    baseline=record; restored=fromCache; byId('take-progress').textContent='5 / 5회'; baselineUrl=FieldRecordings.samplesToUrl(record.samples);
    byId('takes').hidden=byId('build').hidden=fromCache;
    const takeNumber=record.representativeIndex+1;
    const title='원본 · '+config.current+' mm', place='위치 '+config.location+' · '+pitch(config.position)+' 포지션';
    byId('baseline').replaceChildren(soundRow(title,place,player(baselineUrl,title)));
    const panel=byId('original-extra');
    panel.replaceChildren(make('p','원본은 다섯 번의 녹음에서 구한 유현·중현의 평균 음향 특성을 반영해 만든 기준음입니다.','result-meta'));
    const original=fromCache ? null : recorder.getTakes()[record.representativeIndex];
    if (original) {
      const disclosure=make('details',null,'original-take');
      const name='대표 연주의 원녹음 듣기 · '+takeNumber+'회차';
      disclosure.append(make('summary',name));
      disclosure.addEventListener('toggle',()=>{
        if (disclosure.open && !originalUrl && baseline===record) {
          originalUrl=FieldRecordings.samplesToUrl(original);
          disclosure.append(player(originalUrl,name));
        }
        if (!disclosure.open) disclosure.querySelector('audio')?.pause();
      });
      panel.append(disclosure);
    }
    byId('target-panel').hidden=false;
    setStatus('base-status',fromCache?'저장한 기준음을 불러왔습니다.':'현재 두께 기준음을 만들었습니다.');
    const goal=taskTargets(config.current)[study?.task===2?1:0];
    setTarget(goal);
    updateStudy();
    if (!fromCache) revealStage(byId('target-panel'),byId('target-heading'));
  }
  byId('build').addEventListener('click',async()=>{
    if(job || count!==5 || !config) return;
    const token=epoch, takes=recorder.getTakes();
    job=true; attempted=true; toggleControls(); setStatus('base-status','유현과 중현을 구분하고 다섯 연주의 특성을 계산하고 있습니다…');
    try {
      const record=await compute('baseline',{takes,position:config.position});
      record.digest=await hash(record.samples);
      record.takeDigests=await Promise.all(takes.map(hash));
      if(token!==epoch) return;
      installBaseline(record);
      if(study?.participant && study.phase!=='done') {
        try{await FieldCache.save(study,config,record);}catch{if(token===epoch)setStatus('base-status','이 브라우저는 기준음을 임시 저장할 수 없습니다. 실험이 끝날 때까지 이 탭을 열어 두세요.');}
      }
    }catch(e){if(token===epoch)setStatus('base-status',e.message,true);}
    finally{if(token===epoch){job=false;updateStudy();}}
  });
  function nameGenerate() {
    const mm=byId('target').valueAsNumber;
    byId('generate').textContent=(allowed(mm)?mm+' mm ':'')+'소리 생성하기';
    setStatus('status','');
  }
  function setTarget(mm) { byId('target').value=mm; byId('slider').value=mm; nameGenerate(); }
  byId('slider').addEventListener('input',e=>{byId('target').value=e.target.value;nameGenerate();});
  byId('target').addEventListener('input',e=>{if(allowed(e.target.valueAsNumber))byId('slider').value=e.target.value;nameGenerate();});
  function addResult(mm, predicted, generatedAt, order) {
    const c=config, refBase=baseline;
    const title=order+'. 생성된 예측음 · '+mm+' mm', url=FieldRecordings.samplesToUrl(predicted.samples);
    const audio=player(url,title), root=soundRow(title,c.current+' → '+mm+' mm · 위치 '+c.location+' · '+pitch(c.position)+' 포지션',audio);
    root.classList.add('result');root.dataset.mm=mm;root.dataset.order=order;
    audio.addEventListener('playing',()=>{if(study?.participant && study.phase==='task'){heard.add(mm);updateStudy();}});
    const details=make('details',null,'graph-panel'), graph=make('div'), summary=make('summary',order+'. 생성된 예측음 그래프 보기 · '+mm+' mm');
    details.dataset.order=order;
    const research=make('details',null,'research'); research.hidden=!!study?.participant && study.phase!=='done';
    const explanation=make('p','같은 악기, 같은 연주자, 위치 '+c.location+' · '+pitch(c.position)+' 포지션에서 실제로 '+mm+' mm 박 원산을 끼워 연주한 별도 녹음을 선택하세요.','result-meta');
    const file=make('input'); file.type='file'; file.accept='audio/*,.wav,.m4a,.mp3,.aac,.ogg,.webm,.flac';file.setAttribute('aria-label',mm+' mm 실제 목표 녹음');
    const feedback=make('p',null,'status'),actualPlayer=make('div'); feedback.setAttribute('role','status');
    research.append(make('summary','연구자용 · 실제 목표 녹음과 비교'),explanation,file,feedback,actualPlayer);
    const item={report:predicted.report,generatedAt,url,actual:null,graph,research,root};
    results.set(mm,item); byId('listening-panel').hidden=false;
    const draw=()=>HaegeumCharts.render(graph,item,item.actual);
    details.append(summary,graph,research);
    details.addEventListener('toggle',()=>{if(details.open)draw();});
    let attempt=0;
    file.addEventListener('change',async()=>{
      const f=file.files[0], turn=++attempt;
      if(!f)return;
      item.actual=null; actualPlayer.replaceChildren(); if(item.actualUrl)URL.revokeObjectURL(item.actualUrl); item.actualUrl=null; draw();
      feedback.textContent='실제 목표 녹음을 분석하고 있습니다…';
      try {
        const actual=await FieldRecordings.decodeFile(f);
        if(turn!==attempt || results.get(mm)!==item) return;
        const id=await hash(actual.samples);
        if(id && (refBase.takeDigests?.includes(id) || refBase.digest===id) && mm!==c.current)throw Error('원본에 사용한 녹음입니다. 실제 목표 두께에서 연주한 별도 녹음을 선택하세요.');
        const known=HaegeumBank.recordings[actual.digest];
        if(known && (known.current!==mm || known.position!==c.position || known.location!==c.location))throw Error('선택한 연구 녹음의 조건이 목표 조건과 다릅니다.');
        if(turn!==attempt || results.get(mm)!==item)return;
        item.actual=HaegeumDSP.analyze(actual.samples,c.position);
        item.actualUrl=FieldRecordings.samplesToUrl(actual.samples);
        actualPlayer.append(player(item.actualUrl,'실제 목표 녹음 '+mm+' mm')); draw();
        feedback.textContent='실제 목표 녹음을 그래프에 추가했습니다.';
      }catch(e){if(turn===attempt && results.get(mm)===item)feedback.textContent=e.message;}
    });
    // 생성한 소리를 순서대로 모으고 그래프는 그 아래에 같은 순서로 둔다.
    for (const [list,node] of [[byId('results'),root],[byId('graphs'),details]]) {
      const later=Array.from(list.children).find(item=>Number(item.dataset.order)>order);
      list.insertBefore(node,later || null);
    }
    return root;
  }
  // 새 소리가 보일 만큼만 내려, 위쪽의 원본도 되도록 화면에 남긴다.
  function showComparison(card) {
    revealStage(card,card.querySelector('h4'),'nearest');
  }
  byId('generate-form').addEventListener('submit',async e=>{
    e.preventDefault();if(!baseline || job || study?.phase==='survey')return;
    const mm=byId('target').valueAsNumber, token=epoch;
    if(!allowed(mm))return;
    if(results.has(mm)){
      const root=results.get(mm).root;
      setStatus('status',mm+' mm 소리는 이미 생성했습니다. 아래에서 들어보세요.');
      showComparison(root);return;
    }
    attempted=true; job=true;updateStudy();setStatus('status',mm+' mm 소리를 생성하고 있습니다…');
    try{
      const sessionAtStart = study?.sessionId, taskAtStart = study?.task, phaseAtStart = study?.phase;
      const r=await compute('predict',{samples:baseline.samples,options:{...config,target:mm,instrument:'pooled'}});
      if(token!==epoch)return;
      if (sessionAtStart && (study.sessionId !== sessionAtStart || study.task !== taskAtStart || study.phase !== phaseAtStart)) return;
      const generatedAt = new Date().toISOString();
      let order = Math.max(0,...Array.from(results.values(), item=>Number(item.root.dataset.order))) + 1;
      if (study?.participant && study.phase === 'task') {
        const entry = StudyGraphs.capture(r.report, baseline.baselineId, study.task, generatedAt);
        order = await StudySession.savePrediction(study.sessionId, entry);
        if (token !== epoch) return;
        if (!order) throw Error('그래프를 저장하지 못했습니다. 참여자 번호와 현재 과업을 확인한 뒤 다시 생성해 주세요.');
      }
      const card=addResult(mm,r,generatedAt,order); setStatus('status',mm+' mm 소리를 생성했습니다.');
      showComparison(card);
    }catch(err){if(token===epoch)setStatus('status',err.message,true);}
    finally{if(token===epoch){job=false;updateStudy();}}
  });
  byId('participant').addEventListener('click',()=>StudySession.openParticipant());
  StudySession.init({getPreparedPredictions() {
    return Array.from(results.values(), item => StudyGraphs.capture(item.report, baseline.baselineId, 1, item.generatedAt));
  }, onChange(next,reset,adoptPrepared) {
    const old=study; study=next;
    const switchSession=old?.sessionId!==next.sessionId;
    const adopt = adoptPrepared && config;
    if(reset || (old && switchSession && !adopt)) clearAll();
    if(adopt && baseline) FieldCache.save(next,config,baseline).catch(()=>setStatus('base-status','기준음을 임시 저장할 수 없습니다. 이 탭에서 실험을 계속해 주세요.'));
    if(!old || switchSession || old.task!==next.task){heard.clear();attempted=false;}
    document.querySelectorAll('audio').forEach(a=>a.pause());
    byId('participant').textContent=next.participant?'참여자 '+next.participant:'참여자 번호 설정';
    if(next.phase==='done' && next.participant) FieldCache.remove(next.participant,next.sessionId).catch(()=>{});
    if(next.participant && next.phase!=='done' && (switchSession || !old) && !reset) {
      const turn=++restoration;
      FieldCache.get(next).then(record=>{
        if(turn!==restoration || study.sessionId!==next.sessionId || config || study.phase==='done')return;
        if(record && record.samples instanceof Float32Array){
          showSettings(record.settings);installBaseline(record,true);
        } else if (next.task===2 && next.responses[0]?.sourceDigest) {
          byId('task-text').textContent='이 기기에 임시 기준음이 없습니다. 첫 과업과 같은 조건 및 다섯 녹음을 다시 선택하거나, 참여자 번호 설정에서 과업을 초기화하세요.';
        }
      }).catch(()=>{});
    }
    if(old?.task===1 && next.task===2 && baseline) {
      setTarget(taskTargets(config.current)[1]);
      if (next.phase === 'task') revealStage(byId('target-panel'),byId('target'));
    }
    updateStudy();
  }});
})();
