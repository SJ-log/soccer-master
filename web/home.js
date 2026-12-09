// ① 영상 고르기: 종류·경기장 크기와 함께 올리고, 준비(검사·재생용 변환)가 끝나면 경기장 맞추기로 넘어간다.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const STATE = { queued: '대기 중', running: '처리 중', ready: '맞추기·설정 대기', done: '완료', error: '오류' };
  let limits = { max_sec: 600, max_mb: 2048 }, waitFor = null, samples = null;
  // 여러 사람이 쓰는 서버: 서버에 있는 영상으로 바로 시작한다. 직접 올릴 때는 준비된 영상인지만 확인하고, 종류와 경기장 크기는 서버가 정한다
  function setupPublic(list) {
    samples = list; const ready = list.filter(s => s.has_video), box = $('sampleList'); box.textContent = '';
    $('sampleCard').hidden = !ready.length;
    for (const s of ready) {
      const row = el('div', 'item'), left = el('div'), b = el('button', 'btn green', '이 영상으로 시작'); b.type = 'button';
      left.appendChild(el('h3', null, s.label));
      left.appendChild(el('p', null, (s.kind === 'panorama' ? '파노라마' : '스마트폰') + ' · 경기장 ' + s.pitch.length + '×' + s.pitch.width + 'm' + (s.note ? ' · ' + s.note : '')));
      b.addEventListener('click', async () => {
        document.querySelectorAll('#sampleList button').forEach(x => { x.disabled = true; }); $('sampleMsg').textContent = '영상을 준비하는 중이에요.';
        try {
          const r = await fetch('/api/samples', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: s.name }) }), j = await r.json();
          if (!r.ok) throw new Error(j.error || r.status);
          waitFor = j.id; refresh();
        } catch (e) { $('sampleMsg').textContent = '시작하지 못했어요: ' + e.message; document.querySelectorAll('#sampleList button').forEach(x => { x.disabled = false; }); }
      });
      row.appendChild(left); row.appendChild(b); box.appendChild(row);
    }
    $('uploadTitle').textContent = '받은 영상 파일 올리기'; $('kindGrid').hidden = true; $('lengthField').hidden = true; $('widthField').hidden = true;
  }
  const isSample = (file) => samples.some(s => s.size === file.size || s.name === file.name.replace(/\.[^.]+$/, ''));
  // 올리기 전에 브라우저에서 영상 길이를 읽는다(읽지 못하는 형식이면 null: 그때는 서버가 확인한다)
  const durationOf = (file) => new Promise((res) => { const v = document.createElement('video'), url = URL.createObjectURL(file), done = (d) => { URL.revokeObjectURL(url); res(d); }; v.preload = 'metadata'; v.onloadedmetadata = () => done(isFinite(v.duration) ? v.duration : null); v.onerror = () => done(null); setTimeout(() => done(null), 5000); v.src = url; });
  const q = (v) => '?v=' + encodeURIComponent(v.id);

  function item(v) {
    const job = v.job || {}, box = el('div', 'item'), left = el('div'), links = el('div', 'links');
    const h = el('h3', null, v.name + ' '); h.appendChild(el('span', 'badge ' + (job.state || ''), STATE[job.state] || '준비 중')); left.appendChild(h);
    const info = v.video ? v.video.width + '×' + v.video.height + ' · ' + Math.round(v.video.duration) + '초 · ' : '';
    let line = info + (v.kind === 'panorama' ? '파노라마' : '스마트폰') + ' · 경기장 ' + v.pitch.length + '×' + v.pitch.width + 'm' + (v.calibrated ? ' · 경기장 맞춤' : '');
    if (job.state === 'running') line = (job.step_label || '') + ' ' + Math.round((job.progress || 0) * 100) + '% · ' + line;
    if (job.state === 'error') line = '오류: ' + job.error;
    if (job.demo) line += ' · 시연용 결과 사용';
    left.appendChild(el('p', null, line));
    box.appendChild(left);
    const add = (href, text) => { const a = el('a', 'tab', text); a.href = href + q(v); links.appendChild(a); };
    if (job.state === 'ready' || (job.state === 'error' && job.phase === 'analyze')) { add('calibrate.html', '경기장 맞추기'); add('settings.html', '분석 설정'); }
    if (job.state === 'running' && job.phase === 'analyze') add('settings.html', '진행 보기');
    if (job.state === 'done') { add('watch.html', '복기 화면'); add('calibrate.html', '경기장 맞추기'); add('stitch.html', '기록 잇기'); }
    box.appendChild(links); return box;
  }
  async function refresh() {
    try {
      const r = await fetch('/api/videos'); const { videos, limits: lim, public: pub, samples: smp } = await r.json(); const list = $('videoList'); list.textContent = '';
      if (lim) { limits = lim; $('uploadHint').textContent = pub ? '이 사이트는 준비된 영상만 분석해요 · 종류와 경기장 크기는 자동으로 맞춰져요' : '고정된 카메라로 찍은 영상 · mp4, mov · ' + Math.round(lim.max_sec / 60) + '분 이내'; }
      if (pub && !samples) setupPublic(smp || []);
      if (!videos.length) list.appendChild(el('p', 'empty', '아직 올린 영상이 없어요.'));
      for (const v of videos) list.appendChild(item(v));
      if (waitFor) {      // 방금 올린 영상: 준비가 끝나면 경기장 맞추기로
        const v = videos.find(x => x.id === waitFor), job = (v && v.job) || {};
        if (job.state === 'ready') { location.href = 'calibrate.html?v=' + encodeURIComponent(waitFor); return true; }
        const msg = $('upProgress').hidden && samples ? $('sampleMsg') : $('uploadMsg');      // 준비된 영상으로 시작했으면 그 칸에 알린다
        if (job.state === 'error') { msg.textContent = '영상을 준비하지 못했어요: ' + job.error; waitFor = null; $('upProgress').hidden = true; document.querySelectorAll('#sampleList button').forEach(x => { x.disabled = false; }); }
        else if (msg === $('sampleMsg')) msg.textContent = (job.step_label || '준비') + ' 중이에요. 끝나면 경기장 맞추기로 넘어갑니다.';
        else { msg.textContent = (job.step_label || '준비') + ' 중이에요. 끝나면 경기장 맞추기로 넘어갑니다.'; $('upProgress').hidden = false; }
      }
      return waitFor || videos.some(v => v.job && (v.job.state === 'running' || v.job.state === 'queued'));
    } catch (e) { $('uploadMsg').textContent = '서버에 연결하지 못했어요.'; return false; }
  }
  async function loop() { const busy = await refresh(); setTimeout(loop, busy ? 1000 : 6000); }

  $('uploadForm').addEventListener('submit', async (e) => {
    e.preventDefault(); const btn = $('uploadBtn'), file = $('file').files[0]; if (!file) return;
    btn.disabled = true; $('uploadMsg').textContent = '영상을 확인하는 중이에요.';
    if (samples && !isSample(file)) { $('uploadMsg').textContent = '이 사이트에서는 준비된 영상만 분석할 수 있어요. 위의 "준비된 영상"에서 고르거나, 받은 파일을 그대로 올려 주세요.'; btn.disabled = false; return; }
    if (file.size > limits.max_mb * 1e6) { $('uploadMsg').textContent = '파일이 ' + Math.round(file.size / 1e6) + 'MB예요. ' + Math.round(limits.max_mb) + 'MB까지 올릴 수 있어요.'; btn.disabled = false; return; }
    const dur = await durationOf(file);
    if (dur != null && dur > limits.max_sec) { $('uploadMsg').textContent = '영상이 ' + Math.floor(dur / 60) + '분 ' + Math.round(dur % 60) + '초예요. ' + Math.round(limits.max_sec / 60) + '분 이내로 잘라서 올려 주세요.'; btn.disabled = false; return; }
    $('uploadMsg').textContent = '올리는 중이에요. 파일이 크면 시간이 걸려요.';
    // 올리는 진행을 보이려고 fetch 대신 XMLHttpRequest를 쓴다
    const xhr = new XMLHttpRequest(), bar = $('upProgress'), fill = bar.querySelector('i'); bar.hidden = false; fill.style.width = '0%';
    xhr.upload.onprogress = (ev) => { if (ev.lengthComputable) { fill.style.width = Math.round(ev.loaded / ev.total * 100) + '%'; $('uploadMsg').textContent = '올리는 중이에요. ' + Math.round(ev.loaded / ev.total * 100) + '%'; } };
    xhr.onload = () => {
      let j = {}; try { j = JSON.parse(xhr.responseText); } catch (err) { /* 빈 응답 */ }
      if (xhr.status === 201) { waitFor = j.id; fill.style.width = '100%'; $('uploadMsg').textContent = '올렸어요. 영상을 준비하는 중이에요.'; refresh(); }
      else { $('uploadMsg').textContent = '올리지 못했어요: ' + (j.error || xhr.status); bar.hidden = true; btn.disabled = false; }
    };
    xhr.onerror = () => { $('uploadMsg').textContent = '올리지 못했어요. 서버 연결을 확인해 주세요.'; bar.hidden = true; btn.disabled = false; };
    xhr.open('POST', '/api/videos'); xhr.send(new FormData($('uploadForm')));
  });
  loop();
})();
