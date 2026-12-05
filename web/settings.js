// ③ 분석 설정과 ④ 분석 진행. 분석이 끝나면 ⑤ 복기 화면으로 넘어간다.
(async function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const fail = (t) => { $('loadError').hidden = false; $('loadError').textContent = t; };
  const id = new URLSearchParams(location.search).get('v');
  if (!id) return fail('영상이 지정되지 않았어요. 첫 화면에서 다시 열어 주세요.');
  const api = '/api/videos/' + encodeURIComponent(id), enc = encodeURIComponent(id);
  const mmss = (s) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
  const secOf = (t) => { const m = /^\s*(\d+):([0-5]\d)\s*$/.exec(t); return m ? +m[1] * 60 + +m[2] : null; };
  $('backCalib').href = 'calibrate.html?v=' + enc;
  let v;
  async function load() { const r = await fetch(api); v = await r.json(); if (!r.ok) throw new Error(v.error || r.status); return v; }
  try { await load(); } catch (e) { return fail('영상 정보를 읽지 못했어요: ' + e.message); }
  $('videoName').textContent = v.name;
  const dur = v.video ? v.video.frames / v.video.fps : 0;

  function showSetup() {
    TLFlow.set(3, v.job.state === 'done' ? 5 : 3); $('setupCard').hidden = false; $('runCard').hidden = true;
    $('sumVideo').textContent = v.name + ' · ' + (v.kind === 'panorama' ? '파노라마' : '스마트폰') + (v.video ? ' · ' + v.video.width + '×' + v.video.height + ' · ' + mmss(dur) : '');
    $('sumPitch').textContent = v.pitch.length + '×' + v.pitch.width + 'm · ' + (v.calibrated ? '경기장 맞춤 완료' : '맞추지 않음 (거리·속도 없이 복기만)');
    $('sumModel').textContent = v.model_label + ' (영상 종류로 자동 선택)';
    const st = v.settings || {};
    $('startAt').value = mmss(st.start_sec || 0); $('endAt').value = mmss(st.end_sec != null ? st.end_sec : dur);
    $('stabilize').checked = v.calibrated && (st.stabilize != null ? st.stabilize : v.kind === 'phone'); $('stabilize').disabled = !v.calibrated;
    $('stabNote').textContent = '손으로 들고 찍은 영상에서 카메라가 움직인 것을 되돌립니다(교내 영상에서 경기장 선 어긋남 평균 1.53m → 0.12m). ' + (!v.calibrated ? '경기장을 맞춘 뒤에 쓸 수 있어요.' : v.kind === 'phone' ? '스마트폰 영상은 켜 두기를 권해요.' : '고정된 파노라마 영상은 꺼도 돼요.');
    if (v.job.state === 'error') $('startMsg').textContent = '지난 분석이 실패했어요: ' + v.job.error;
    if (v.job.state === 'done') $('startMsg').textContent = '이미 분석했어요. 다시 시작하면 결과를 새로 만듭니다(이은 기록은 남아요).';
  }

  function showRun() {
    const job = v.job; TLFlow.set(4, 4); $('setupCard').hidden = true; $('runCard').hidden = false;
    const keys = (job.steps || []).map(s => s.key).filter(k => !['probe', 'prepare'].includes(k) && (k !== 'stabilize' || (v.settings || {}).stabilize));
    const labels = Object.fromEntries((job.steps || []).map(s => [s.key, s.label])), cur = keys.indexOf(job.step), list = $('stepList'); list.textContent = '';
    keys.forEach((k, i) => {
      const done = job.state === 'done' || (cur >= 0 && i < cur), now = i === cur;
      const li = el('li', done ? 'st-done' : now ? 'st-now' : 'st-todo', labels[k] + (done ? ' — 완료' : now ? ' — ' + Math.round((job.progress || 0) * 100) + '%' : ''));
      list.appendChild(li);
    });
    const frac = job.state === 'done' ? 1 : cur < 0 ? 0 : (cur + (job.progress || 0)) / keys.length;
    $('runBar').style.width = Math.round(frac * 100) + '%';
    if (job.analyze_started) $('runTime').textContent = Math.round(Date.now() / 1000 - job.analyze_started) + '초 지남' + (job.demo ? ' · 시연용으로 미리 돌린 결과 사용' : '');
  }

  async function poll() {
    try { await load(); } catch (e) { $('runMsg').textContent = '서버에 연결하지 못했어요. 다시 시도하는 중이에요.'; return setTimeout(poll, 2000); }
    const job = v.job || {};
    if (job.phase === 'analyze' && (job.state === 'queued' || job.state === 'running')) { showRun(); return setTimeout(poll, 700); }
    if (job.phase === 'analyze' && job.state === 'done' && running) { showRun(); $('runMsg').textContent = '끝났어요. 복기 화면으로 넘어갑니다.'; return setTimeout(() => { location.href = 'watch.html?v=' + enc; }, 800); }
    if (job.phase === 'prepare' && (job.state === 'queued' || job.state === 'running')) { $('startMsg').textContent = '영상을 준비하는 중이에요.'; showSetup(); $('startBtn').disabled = true; return setTimeout(poll, 1000); }
    running = false; $('startBtn').disabled = false; showSetup();
  }
  let running = false;

  $('startBtn').addEventListener('click', async () => {
    const t0 = secOf($('startAt').value), t1 = secOf($('endAt').value);
    if (t0 == null || t1 == null) { $('startMsg').textContent = '구간은 4:30처럼 분:초로 적어 주세요.'; return; }
    if (t1 - t0 < 5) { $('startMsg').textContent = '분석 구간은 5초 이상이어야 해요.'; return; }
    $('startBtn').disabled = true; $('startMsg').textContent = '시작하는 중이에요.';
    try {
      const r = await fetch(api + '/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ start_sec: t0, end_sec: Math.min(t1, dur), stabilize: $('stabilize').checked }) }), j = await r.json();
      if (!r.ok) throw new Error(j.error || r.status);
      running = true; v = j; showRun(); setTimeout(poll, 500);
    } catch (e) { $('startMsg').textContent = '시작하지 못했어요: ' + e.message; $('startBtn').disabled = false; }
  });
  running = v.job.phase === 'analyze' && (v.job.state === 'queued' || v.job.state === 'running');
  poll();
})();
