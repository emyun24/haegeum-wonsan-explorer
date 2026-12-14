/* Only a synthesized baseline is cached to continue an active, numbered study locally. */
(() => {
  const database = new Promise((resolve, reject) => {
    let req;
    try { req = indexedDB.open('haegeum.field.baseline.v1', 1); }
    catch (error) { reject(error); return; }
    req.onupgradeneeded = () => req.result.createObjectStore('baseline', {keyPath:'participant'});
    req.onerror = () => reject(req.error);
    req.onsuccess = () => resolve(req.result);
  });
  async function run(mode, action) {
    const db = await database;
    return new Promise((resolve, reject) => {
      const tx = db.transaction('baseline', mode);
      const req = action(tx.objectStore('baseline'));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = tx.onabort = () => reject(tx.error || Error('저장 공간을 사용할 수 없습니다.'));
    });
  }
  const ttl = 24 * 60 * 60 * 1000;
  const cleanup = run('readwrite', store => {
    const req = store.openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (cursor) { if (Date.now() - cursor.value.saved > ttl) cursor.delete(); cursor.continue(); }
    };
    return req;
  }).catch(() => {});
  window.FieldCache = {
    async get(state) {
      await cleanup;
      const record = await run('readonly', store => store.get(state.participant));
      return record?.sessionId === state.sessionId && Date.now() - record.saved <= ttl ? record : null;
    },
    save(state, settings, baseline) {
      return run('readwrite', store => store.put({participant:state.participant,sessionId:state.sessionId,
        saved:Date.now(), settings, baselineId:baseline.baselineId, samples:baseline.samples, digest:baseline.digest, takeDigests:baseline.takeDigests, representativeIndex:baseline.representativeIndex}));
    },
    remove(participant, sessionId) {
      return run('readwrite', store => {
        const req = store.get(participant);
        req.onsuccess = () => { if (req.result?.sessionId === sessionId) store.delete(participant); };
        return req;
      });
    }
  };
})();
