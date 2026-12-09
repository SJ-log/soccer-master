// 시연 흐름의 단계 표시줄: ① 영상 고르기 → ② 경기장 맞추기 → ③ 분석 설정 → ④ 분석 → ⑤ 복기
// <nav class="flow" data-step="2"></nav>를 채운다. 주소의 ?v=<영상 id>를 다른 단계의 주소에 이어 붙인다.
(function () {
  'use strict';
  const STEPS = [['index.html', '영상 고르기'], ['calibrate.html', '경기장 맞추기'], ['settings.html', '분석 설정'], ['settings.html', '분석'], ['watch.html', '복기']];
  const id = new URLSearchParams(location.search).get('v');
  function render(nav) {
    const cur = +nav.dataset.step, reach = +(nav.dataset.reach || cur); nav.textContent = '';
    STEPS.forEach(([href, label], i) => {
      const n = i + 1, text = '①②③④⑤'[i] + ' ' + label, can = n === 1 || (id && n <= reach && n !== cur);
      const e = document.createElement(can ? 'a' : 'span'); e.textContent = text;
      e.className = 'flow-step' + (n === cur ? ' now' : n < cur ? ' done' : '');
      if (can) e.href = href + (n > 1 ? '?v=' + encodeURIComponent(id) : '');
      if (n === cur) e.setAttribute('aria-current', 'step');
      nav.appendChild(e);
    });
    const now = nav.querySelector('.now'); if (now && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = now.offsetLeft - nav.offsetLeft - (nav.clientWidth - now.offsetWidth) / 2;      // 휴대폰: 한 줄로 넘기되 지금 단계가 가운데 오게
  }
  window.TLFlow = { set(step, reach) { const nav = document.querySelector('nav.flow'); if (!nav) return; nav.dataset.step = step; if (reach) nav.dataset.reach = reach; render(nav); } };
  document.querySelectorAll('nav.flow').forEach(render);
})();
