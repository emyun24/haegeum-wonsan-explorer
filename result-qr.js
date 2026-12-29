/* 참여자 휴대폰: 끝난 기록을 QR로 보여 준다. 휴대폰 기본 카메라로 찍으면 결과 받기 화면이 열린다. */
(() => {
  'use strict';
  let dialog, images = [], at = 0, saved = null, address = '';
  const part = id => dialog.querySelector('#result-qr-' + id);
  const testOnly = () => location.protocol === 'file:' || /^(localhost|127\.|\[::1\])/.test(location.hostname);

  function draw(address, digits) {
    const code = window.qrcode(0, 'L');
    code.addData(address, 'Byte'); code.addData(digits, 'Numeric');
    code.make();
    const count = code.getModuleCount(), quiet = 1, size = count + quiet * 2;
    const canvas = document.createElement('canvas'), scale = Math.max(4, Math.ceil(1200 / size));
    canvas.width = canvas.height = size * scale;
    const brush = canvas.getContext('2d');
    brush.fillStyle = '#fff'; brush.fillRect(0, 0, canvas.width, canvas.height);
    brush.fillStyle = '#000';
    for (let y = 0; y < count; y++) for (let x = 0; x < count; x++) if (code.isDark(y, x)) brush.fillRect((x + quiet) * scale, (y + quiet) * scale, scale, scale);
    return canvas;
  }
  function show(index) {
    at = (index + images.length) % images.length;
    images.forEach((image, i) => { image.hidden = i !== at; });
    part('count').textContent = 'QR ' + (at + 1) + ' / ' + images.length;
  }
  function install() {
    dialog = document.createElement('dialog');
    dialog.id = 'result-qr'; dialog.className = 'study-dialog';
    dialog.setAttribute('aria-labelledby', 'result-qr-title');
    dialog.innerHTML = '<h2 id="result-qr-title">실험이 끝났습니다</h2><p>이 화면을 연구자에게 보여 주세요. 연구자가 확인할 때까지 닫지 말아 주세요.</p>' +
      '<div id="result-qr-image" role="img" aria-label="실험 결과가 담긴 QR 코드"></div>' +
      '<div id="result-qr-pages"><button type="button" class="study-button" id="result-qr-previous">이전</button><span id="result-qr-count" role="status"></span><button type="button" class="study-button" id="result-qr-next">다음</button></div>' +
      '<p id="result-qr-test" class="study-note">지금은 이 컴퓨터에서만 열리는 시험용 주소라 휴대폰으로 찍어도 열리지 않습니다. 인터넷에 올린 주소에서 열면 됩니다. <a target="_blank" rel="noopener">결과 받기 화면 열어 보기</a></p>' +
      '<div class="study-actions"><button type="button" class="study-button" id="result-qr-split">안 찍히면 나눠서 보기</button><button type="button" class="study-button" id="result-qr-close">닫기</button></div>';
    document.body.append(dialog);
    part('close').addEventListener('click', () => dialog.close());
    part('previous').addEventListener('click', () => show(at - 1));
    part('next').addEventListener('click', () => show(at + 1));
    part('split').addEventListener('click', () => fill(images.length + 1));
    dialog.addEventListener('close', () => { images = []; saved = null; part('image').replaceChildren(); });
  }
  function fill(least) {
    const parts = window.ResultCode.toParts(saved, least);
    images = parts.map(digits => draw(address, digits));
    part('image').replaceChildren(...images);
    part('pages').hidden = images.length < 2;
    part('split').hidden = least > 1;
    part('test').querySelector('a').href = address + parts[0];
    show(0);
  }
  function open(record) {
    if (!dialog) install();
    if (dialog.open) return;
    address = new URL('receive.html', location.href).href.replace(/[?#].*$/, '') + '#'; saved = record;
    part('test').hidden = !testOnly();
    fill(1);
    dialog.showModal();
  }
  window.ResultQR = Object.freeze({open});
})();
