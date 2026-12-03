import { parseFeed, buildModel, standings, cellOf, computeAwards, buildSteps, mergeConfig } from './feed.js';

const $ = (id) => document.getElementById(id);
const board = $('board'), viewport = $('viewport');

let cfg, model, awardInfo, steps = [], reveals = [], finOrder = [];
let idx = 0, anim = null, rows = new Map(), rowH = 58, showInfo = true;

// ---------------------------------------------------------------- loading
function message(html) {
  $('message-text').innerHTML = html;
  $('message').classList.toggle('hidden', !html);
}

async function load() {
  message('載入中…');
  try {
    const [cfgRes, stRes] = await Promise.all([fetch('/api/config'), fetch('/api/status')]);
    cfg = mergeConfig(await cfgRes.json());
    const status = await stRes.json();
    if (!status.hasFeed) {
      if (!status.configured) {
        message('尚未設定 DomJudge，也沒有 event-feed。<br>請編輯 <code>.env</code>，或到 <a href="/settings">設定頁</a> 上傳 ndjson 檔。');
        return;
      }
      message('正在從 DomJudge 下載 event-feed…');
      const r = await fetch('/api/download', { method: 'POST' });
      if (!r.ok) throw new Error((await r.json()).error || r.statusText);
    }
    const text = await (await fetch('/api/feed')).text();
    model = buildModel(parseFeed(text), cfg);
    if (!model.teams.length) throw new Error('找不到任何隊伍，請檢查設定頁中的群組篩選。');
    awardInfo = computeAwards(model, cfg);
    ({ steps, reveals, finOrder } = buildSteps(model, awardInfo));
    build();
    const saved = Number.parseInt(location.hash.slice(1), 10);
    idx = 0;
    go(Number.isFinite(saved) ? saved : 0, false);
    message('');
  } catch (e) {
    console.error(e);
    message(`載入失敗：${escapeHtml(e.message)}<br><a href="/settings">前往設定頁</a>`);
  }
}

// ---------------------------------------------------------------- building DOM
function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function textColor(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return '#111';
  const n = Number.parseInt(m[1], 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#111' : '#fff';
}

function normColor(c) {
  if (!c) return null;
  return c.startsWith('#') ? c : '#' + c;
}

function layout() {
  const root = document.documentElement.style;
  const np = model.problems.length;
  const logoW = cfg.showLogos ? 52 : 0;
  const fixed = 76 + logoW + 70 + 86 + 32 + 6 * (4 + np);
  const avail = window.innerWidth - fixed - 220;
  const pw = Math.max(40, Math.min(92, Math.floor(avail / Math.max(np, 1))));
  root.setProperty('--np', np);
  root.setProperty('--pw', pw + 'px');
  root.setProperty('--cols', `76px ${logoW}px minmax(160px, 1fr) 70px 86px`);
  root.setProperty('--move', (+cfg.moveDuration || 900) + 'ms');
  rowH = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--rowh')) || 58;
}

function build() {
  document.title = cfg.title || model.title;
  $('title').textContent = cfg.title || model.title;
  layout();

  const head = $('colhead');
  const rgbSpanExpr = (c) => `<span class="balloon" style="background:${escapeHtml(normColor(c))}"></span>`;
  head.innerHTML = `<div class="c-rank">名次</div><div></div><div>隊伍</div><div class="c-solved">解題</div><div class="c-pen">罰時</div>` +
    model.problems.map((p) => `<div class="c-prob" title="${escapeHtml(p.name)}">${p.rgb ? rgbSpanExpr(p.rgb) : ''}<span class="prob-label">${escapeHtml(p.label)}</span></div>`).join('');

  board.innerHTML = '';
  rows = new Map();
  board.style.height = model.teams.length * rowH + 'px';
  for (const t of model.teams) {
    const el = document.createElement('div');
    el.className = 'row team';
    const logo = cfg.showLogos && t.orgId && t.hasLogo ? `<img src="/api/logo/${encodeURIComponent(t.orgId)}" onerror="this.remove()" alt="">` : '';
    el.innerHTML = `<div class="medal-stripe"></div><div class="c-rank"></div><div class="c-logo">${logo}</div>
      <div class="c-name"><div class="tname">${escapeHtml(t.name)}</div><div class="tsub"><span class="org">${cfg.showOrganization ? escapeHtml(t.orgName) : ''}</span><span class="badges"></span></div></div>
      <div class="c-solved"></div><div class="c-pen"></div>`;
    const cells = new Map();
    for (const p of model.problems) {
      const c = document.createElement('div');
      c.className = 'cell';
      c.addEventListener('animationend', () => c.classList.remove('just'));
      el.appendChild(c);
      cells.set(p.id, c);
    }
    board.appendChild(el);
    rows.set(t.id, {
      el, cells,
      rank: el.querySelector('.c-rank'), solved: el.querySelector('.c-solved'), pen: el.querySelector('.c-pen'),
      badges: el.querySelector('.badges'), stripe: el.querySelector('.medal-stripe'),
    });
  }
}

// ---------------------------------------------------------------- rendering
function viewAt(i) {
  const st = steps[i];
  return {
    st,
    revealed: new Set(reveals.slice(0, st.k)),
    fin: new Set(st.type === 'end' ? model.teams.map((t) => t.id) : finOrder.slice(0, st.fin)),
    order: null,
  };
}

function renderCell(el, c, first) {
  let cls = 'cell ' + c.status, html = '';
  const tries = (n) => `${n} ${n === 1 ? 'try' : 'tries'}`;
  if (c.status === 'solved') {
    if (first) cls += ' first';
    html = `<span class="big">${c.time}</span><span class="small">${tries(c.tries)}</span>`;
  } else if (c.status === 'failed') {
    html = `<span class="big">✕</span><span class="small">${tries(c.tries)}</span>`;
  } else if (c.status === 'pending') {
    html = `<span class="big">?</span><span class="small">${c.tries} + ${c.pending}</span>`;
  }
  if (el.dataset.cls !== cls || el.dataset.html !== html) {
    const keep = el.classList.contains('just') ? ' just' : '';
    el.className = cls + keep;
    el.innerHTML = html;
    el.dataset.cls = cls;
    el.dataset.html = html;
  }
}

function applyView(v, positions = true) {
  v.order ??= standings(model, v.revealed);
  const markFirst = cfg.firstSolve?.markCells;
  for (const r of v.order) {
    const row = rows.get(r.teamId);
    for (const p of model.problems) {
      const c = cellOf(model, v.revealed, r.teamId, p.id);
      renderCell(row.cells.get(p.id), c, markFirst && c.status === 'solved' && model.firstSolve[p.id].has(r.teamId));
    }
    row.solved.textContent = r.solved;
    row.pen.textContent = r.penalty;
  }
  if (!positions) return;

  const cursor = v.st.cursor;
  for (const r of v.order) {
    const row = rows.get(r.teamId);
    const y = r.pos * rowH;
    const old = row.y;
    row.y = y;
    row.el.style.transform = `translateY(${y}px)`;
    row.el.classList.toggle('moving', old != null && old !== y);
    row.el.classList.toggle('alt', r.pos % 2 === 1);
    row.el.classList.toggle('cursor', r.teamId === cursor);
    row.rank.textContent = r.rank;

    const isFin = v.fin.has(r.teamId);
    row.el.classList.toggle('final', isFin);
    const aw = isFin ? awardInfo.awards.get(r.teamId) || [] : [];
    const html = aw.map((a) => `<span class="badge" style="background:${escapeHtml(normColor(a.color) || '#ccc')};color:${textColor(normColor(a.color))}">${escapeHtml(a.name)}</span>`).join('');
    if (row.badges.innerHTML !== html) row.badges.innerHTML = html;
    const medal = aw.find((a) => a.kind === 'rank');
    row.stripe.style.background = medal ? normColor(medal.color) : 'transparent';
  }
  scrollTo(v.st);
}

function scrollTo(st) {
  const vh = viewport.clientHeight;
  const total = model.teams.length * rowH;
  let off = 0;
  if (st.pos != null) off = st.pos * rowH - vh * 0.7 + rowH;
  off = Math.max(0, Math.min(off, Math.max(0, total - vh)));
  board.style.transform = `translateY(${-off}px)`;
}

function showAward(st) {
  const t = model.teamMap.get(st.cursor);
  const r = awardInfo.rankOf.get(st.cursor);
  $('award-rank').textContent = r ? `第 ${r.rank} 名 · 解 ${r.solved} 題 · ${r.penalty} 分鐘` : '';
  $('award-team').textContent = t.name;
  $('award-org').textContent = cfg.showOrganization ? t.orgName : '';
  const logo = $('award-logo');
  if (cfg.showLogos && t.orgId && t.hasLogo) {
    logo.classList.remove('hidden');
    logo.onerror = () => logo.classList.add('hidden');
    logo.src = `/api/logo/${encodeURIComponent(t.orgId)}`;
  } else {
    logo.classList.add('hidden');
    logo.removeAttribute('src');
  }
  $('award-list').innerHTML = st.awards.map((a) => {
    const c = normColor(a.color) || '#ddd';
    return `<div class="award-item" style="background:${escapeHtml(c)};color:${textColor(c)}">${escapeHtml(a.name)}</div>`;
  }).join('');
  $('award').classList.remove('hidden');
}

function updateStatus() {
  const st = steps[idx];
  const frozen = model.frozenEnabled && st.k < reveals.length;
  const team = st.cursor ? model.teamMap.get(st.cursor)?.name : '';
  const label = { start: '開始', select: '選取', reveal: '揭曉', award: '頒獎', end: '結束' }[st.type];
  const teamLabel = team ? ` · ${escapeHtml(team)}` : '';
  $('status').innerHTML = (showInfo ? `步驟 ${idx}/${steps.length - 1} · ${label}${teamLabel}` : '') +
    (frozen ? '<span class="frozen-badge">封榜中</span>' : '');
}

// ---------------------------------------------------------------- navigation
function finishAnim() {
  if (!anim) return;
  anim.timers.forEach(clearTimeout);
  anim.cell?.classList.remove('revealing');
  applyView(anim.view, true);
  anim = null;
}

function go(i, animate) {
  if (!steps.length) return;
  if (anim) {
    finishAnim();
    if (animate) return; // 動畫中按鍵 = 立即完成動畫
  }
  i = Math.max(0, Math.min(steps.length - 1, i));
  const prev = idx;
  idx = i;
  const v = viewAt(i);
  const st = v.st;
  if (st.type !== 'award') $('award').classList.add('hidden');

  if (animate && st.type === 'reveal' && i === prev + 1) {
    const cell = rows.get(st.cursor).cells.get(st.problem);
    cell.classList.add('revealing');
    anim = { view: v, cell, timers: [] };
    anim.timers.push(setTimeout(() => {
      cell.classList.remove('revealing');
      applyView(v, false);
      cell.classList.add('just');
      anim.timers.push(setTimeout(() => { const a = anim; anim = null; applyView(a.view, true); }, 500));
    }, +cfg.revealDelay || 900));
  } else {
    applyView(v, true);
    if (st.type === 'award') showAward(st);
  }
  history.replaceState(null, '', '#' + idx);
  updateStatus();
}

function jumpToRank() {
  const n = Math.max(1, +cfg.jumpRank || 1);
  const target = steps.findIndex((s, i) => i > idx && s.pos != null && s.pos <= n - 1);
  if (target >= 0) go(target, false);
}

document.addEventListener('keydown', async (e) => {
  if (e.ctrlKey || e.altKey || e.metaKey) return;
  const k = e.key;
  if (!$('help').classList.contains('hidden') && k !== '?' && k.toLowerCase() !== 'h') { $('help').classList.add('hidden'); e.preventDefault(); return; }
  if (['ArrowRight', 'ArrowDown', ' ', 'Enter', 'PageDown'].includes(k)) { go(idx + 1, true); e.preventDefault(); }
  else if (['ArrowLeft', 'ArrowUp', 'Backspace', 'PageUp'].includes(k)) { go(idx - 1, false); e.preventDefault(); }
  else if (k === 'Home') go(0, false);
  else if (k === 'End') go(steps.length - 1, false);
  else if (k === 'j' || k === 'J') jumpToRank();
  else if (k === 'f' || k === 'F') { document.fullscreenElement ? await document.exitFullscreen() : await document.documentElement.requestFullscreen(); }
  else if (k === 'i' || k === 'I') { showInfo = !showInfo; updateStatus(); }
  else if (k === 'r' || k === 'R') await load();
  else if (k === 's' || k === 'S') window.open('/settings', '_blank');
  else if (k === '?' || k === 'h' || k === 'H') $('help').classList.toggle('hidden');
});

window.addEventListener('resize', () => {
  if (!model) return;
  layout();
  board.style.height = model.teams.length * rowH + 'px';
  finishAnim();
  applyView(viewAt(idx), true);
});

await load();
