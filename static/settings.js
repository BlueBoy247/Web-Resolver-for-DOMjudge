import { parseFeed, buildModel, computeAwards, mergeConfig, DEFAULT_CONFIG } from './feed.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const toHex = (c) => {
  if (!c || !/^#?[0-9a-f]{6}$/i.test(c)) return '#cccccc';
  if (c.startsWith('#')) return c;
  return '#' + c;
};

let cfg = mergeConfig({});
let store = null;   // parsed feed
let model = null;   // model built with current cfg

// ---------------------------------------------------------------- data
async function loadStatus() {
  const st = await (await fetch('/api/status')).json();
  const parts = [`DomJudge：${esc(st.url || '(未設定)')}`, `競賽 ID：${esc(st.contestId || '(未設定)')}`];
  if (st.hasFeed) parts.push(`event-feed：${(st.feedSize / 1024).toFixed(1)} KB，更新於 ${new Date(st.feedMtime * 1000).toLocaleString()}`);
  else parts.push('尚未下載 event-feed');
  $('feed-status').innerHTML = parts.join(' · ');
  return st;
}

async function loadFeed() {
  const r = await fetch('/api/feed');
  if (!r.ok) { store = null; model = null; return; }
  store = parseFeed(await r.text());
}

function rebuildModel() {
  model = store ? buildModel(store, cfg) : null;
}

// ---------------------------------------------------------------- form
function bindSimple() {
  const simple = ['title', 'freezeOverrideMinutes', 'revealDelay', 'moveDuration', 'jumpRank'];
  for (const k of simple) {
    $(k).value = cfg[k] ?? '';
    $(k).oninput = () => { cfg[k] = $(k).type === 'number' && $(k).value !== '' ? +$(k).value : $(k).value; refresh(k === 'freezeOverrideMinutes'); };
  }
  for (const k of ['showLogos', 'showOrganization']) {
    $(k).checked = !!cfg[k];
    $(k).onchange = () => { cfg[k] = $(k).checked; };
  }
  $('fs-markCells').checked = !!cfg.firstSolve.markCells;
  $('fs-popup').checked = !!cfg.firstSolve.popup;
  $('fs-name').value = cfg.firstSolve.name || '';
  $('fs-markCells').onchange = () => { cfg.firstSolve.markCells = $('fs-markCells').checked; refresh(); };
  $('fs-popup').onchange = () => { cfg.firstSolve.popup = $('fs-popup').checked; refresh(); };
  $('fs-name').oninput = () => { cfg.firstSolve.name = $('fs-name').value; refresh(); };

  const gw = cfg.groupWinners;
  $('gw-count').value = gw.count;
  $('gw-suffix').value = gw.suffix;
  $('gw-color').value = toHex(gw.color);
  $('gw-popup').checked = !!gw.popup;
  $('gw-count').oninput = () => { gw.count = +$('gw-count').value || 1; refresh(); };
  $('gw-suffix').oninput = () => { gw.suffix = $('gw-suffix').value; refresh(); };
  $('gw-color').oninput = () => { gw.color = $('gw-color').value; };
  $('gw-popup').onchange = () => { gw.popup = $('gw-popup').checked; refresh(); };
}

function renderGroups() {
  if (!store) { $('groups').innerHTML = $('gw-groups').innerHTML = '<span class="hint">（需先載入 event-feed）</span>'; return; }
  const groups = [...(store.groups?.values() || [])].sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const allTeams = [...(store.teams?.values() || [])];
  const count = (gid) => allTeams.filter((t) => (t.group_ids || []).map(String).includes(String(gid))).length;
  const inc = new Set(cfg.includeGroups.map(String));
  $('groups').innerHTML = groups.map((g) => `<label><input type="checkbox" data-g="${esc(g.id)}" ${inc.has(String(g.id)) ? 'checked' : ''}>
    ${esc(g.name)} <span class="hint">(${count(g.id)} 隊${g.hidden ? '，隱藏' : ''})</span></label>`).join('');
  $('groups').querySelectorAll('input').forEach((el) => el.onchange = () => {
    cfg.includeGroups = [...$('groups').querySelectorAll('input:checked')].map((x) => x.dataset.g);
    refresh(true);
  });
  const gws = new Set(cfg.groupWinners.groups.map(String));
  $('gw-groups').innerHTML = groups.map((g) => `<label><input type="checkbox" data-g="${esc(g.id)}" ${gws.has(String(g.id)) ? 'checked' : ''}> ${esc(g.name)}</label>`).join('');
  $('gw-groups').querySelectorAll('input').forEach((el) => el.onchange = () => {
    cfg.groupWinners.groups = [...$('gw-groups').querySelectorAll('input:checked')].map((x) => x.dataset.g);
    refresh();
  });
}

function renderRankAwards() {
  const t = $('rank-awards');
  t.innerHTML = '<tr><th>獎項名稱</th><th>名次從</th><th>到</th><th>顏色</th><th>彈出</th><th></th></tr>' +
    cfg.rankAwards.map((a, i) => `<tr data-i="${i}">
      <td><input type="text" data-k="name" value="${esc(a.name)}"></td>
      <td><input type="number" data-k="from" min="1" value="${esc(a.from)}"></td>
      <td><input type="number" data-k="to" min="1" value="${esc(a.to)}"></td>
      <td><input type="color" data-k="color" value="${toHex(a.color)}"></td>
      <td><input type="checkbox" data-k="popup" ${a.popup ? 'checked' : ''}></td>
      <td><button data-del>刪除</button></td></tr>`).join('');
  t.querySelectorAll('tr[data-i]').forEach((tr) => {
    const a = cfg.rankAwards[+tr.dataset.i];
    tr.querySelectorAll('input').forEach((el) => {
      el.oninput = el.onchange = () => {
        if (el.type === 'checkbox') a[el.dataset.k] = el.checked;
        else if (el.type === 'number') a[el.dataset.k] = +el.value;
        else a[el.dataset.k] = el.value;
        refresh();
      };
    });
    tr.querySelector('[data-del]').onclick = () => { cfg.rankAwards.splice(+tr.dataset.i, 1); renderRankAwards(); refresh(); };
  });
}

function renderCustom() {
  const t = $('custom-awards');
  const teams = model ? [...model.teams].sort((a, b) => a.name.localeCompare(b.name)) : [];
  t.innerHTML = '<tr><th>獎項名稱</th><th>隊伍</th><th>顏色</th><th>彈出</th><th></th></tr>' +
    cfg.customAwards.map((a, i) => {
      const sel = new Set((a.teamIds || []).map(String));
      return `<tr data-i="${i}">
      <td><input type="text" data-k="name" value="${esc(a.name)}"></td>
      <td><select multiple data-k="teamIds">${teams.map((tm) => `<option value="${esc(tm.id)}" ${sel.has(tm.id) ? 'selected' : ''}>${esc(tm.name)}${tm.orgName ? ' — ' + esc(tm.orgName) : ''}</option>`).join('')}</select></td>
      <td><input type="color" data-k="color" value="${toHex(a.color)}"></td>
      <td><input type="checkbox" data-k="popup" ${a.popup ? 'checked' : ''}></td>
      <td><button data-del>刪除</button></td></tr>`;
    }).join('');
  t.querySelectorAll('tr[data-i]').forEach((tr) => {
    const a = cfg.customAwards[+tr.dataset.i];
    tr.querySelectorAll('input,select').forEach((el) => {
      el.oninput = el.onchange = () => {
        if (el.tagName === 'SELECT') a.teamIds = [...el.selectedOptions].map((o) => o.value);
        else if (el.type === 'checkbox') a[el.dataset.k] = el.checked;
        else a[el.dataset.k] = el.value;
        refresh();
      };
    });
    tr.querySelector('[data-del]').onclick = () => { cfg.customAwards.splice(+tr.dataset.i, 1); renderCustom(); refresh(); };
  });
}

function renderPreview() {
  if (!model) { $('fs-list').textContent = ''; $('preview').innerHTML = ''; $('freeze-hint').textContent = ''; return; }
  const fmt = (s) => (Number.isFinite(s) ? `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}` : '-');
  $('freeze-hint').textContent = model.frozenEnabled
    ? `競賽長度 ${fmt(model.duration)}，封榜於 ${fmt(model.freezeStart)}`
    : `競賽長度 ${fmt(model.duration)}，目前沒有封榜（不會有待揭曉的提交）`;
  const info = computeAwards(model, cfg);
  $('fs-list').innerHTML = '首解：' + model.problems.map((p) => {
    const who = [...model.firstSolve[p.id]].map((id) => model.teamMap.get(id)?.name);
    return `<b>${esc(p.label)}</b> ${who.length ? esc(who.join('、')) : '（無人解出）'}`;
  }).join(' · ');
  const pend = (tid) => model.problems.filter((p) => model.frozen[tid][p.id].status === 'pending').length;
  $('preview').innerHTML = '<tr><th>名次</th><th>隊伍</th><th>單位</th><th>解題</th><th>罰時</th><th>封榜後待揭曉</th><th>獎項</th></tr>' +
    info.finalStandings.map((r) => {
      const t = model.teamMap.get(r.teamId);
      const aw = info.awards.get(r.teamId).map((a) => `<span class="badge" style="background:${toHex(a.color)}">${esc(a.name)}${a.popup ? '' : '（不彈出）'}</span>`).join(' ');
      return `<tr><td>${r.rank}</td><td>${esc(t.name)}</td><td>${esc(t.orgName)}</td><td>${r.solved}</td><td>${r.penalty}</td><td>${pend(r.teamId) || ''}</td><td>${aw}</td></tr>`;
    }).join('');
}

function refresh(rebuild = false) {
  if (rebuild) rebuildModel();
  renderPreview();
}

function renderAll() {
  bindSimple();
  rebuildModel();
  renderGroups();
  renderRankAwards();
  renderCustom();
  renderPreview();
}

// ---------------------------------------------------------------- actions
$('add-rank').onclick = () => {
  const last = cfg.rankAwards.at(-1);
  const from = last ? +last.to + 1 : 1;
  cfg.rankAwards.push({ name: '獎項', from, to: from, color: '#4fa3ff', popup: true });
  renderRankAwards(); refresh();
};
$('preset-icpc').onclick = () => { cfg.rankAwards = structuredClone(DEFAULT_CONFIG.rankAwards); renderRankAwards(); refresh(); };
$('preset-top3').onclick = () => {
  cfg.rankAwards = [
    { name: '冠軍', from: 1, to: 1, color: '#e6b422', popup: true },
    { name: '亞軍', from: 2, to: 2, color: '#b8c2cc', popup: true },
    { name: '季軍', from: 3, to: 3, color: '#c77b3b', popup: true },
  ];
  renderRankAwards(); refresh();
};
$('add-custom').onclick = () => { cfg.customAwards.push({ name: '特別獎', teamIds: [], color: '#ff6fa8', popup: true }); renderCustom(); refresh(); };
$('btn-preview').onclick = () => { const p = $('preview'); p.style.display = p.style.display === 'none' ? '' : 'none'; };

$('btn-save').onclick = async () => {
  const r = await fetch('/api/config', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cfg) });
  $('save-msg').className = r.ok ? 'toast' : 'err';
  $('save-msg').textContent = r.ok ? `已儲存（${new Date().toLocaleTimeString()}）` : '儲存失敗';
};
$('btn-reset').onclick = () => {
  if (!confirm('確定還原為預設設定？（需按「儲存設定」才會生效）')) return;
  cfg = mergeConfig({});
  renderAll();
};

async function afterFeedChange(r) {
  const body = await r.json().catch(() => ({}));
  if (!r.ok) { $('feed-msg').innerHTML = `<span class="err">${esc(body.error || r.statusText)}</span>`; return; }
  $('feed-msg').innerHTML = '<span class="toast">完成</span>';
  await loadStatus();
  await loadFeed();
  renderAll();
}
$('btn-download').onclick = async () => {
  $('feed-msg').textContent = '下載中…';
  await afterFeedChange(await fetch('/api/download', { method: 'POST' }));
};
$('upload').onchange = async () => {
  const f = $('upload').files[0];
  if (!f) return;
  const fd = new FormData();
  fd.append('file', f);
  $('feed-msg').textContent = '上傳中…';
  await afterFeedChange(await fetch('/api/upload', { method: 'POST', body: fd }));
};
$('btn-clear-logo').onclick = async () => {
  await fetch('/api/logo-cache/clear', { method: 'POST' });
  $('feed-msg').innerHTML = '<span class="toast">已清除 logo 快取</span>';
};

cfg = mergeConfig(await (await fetch('/api/config')).json());
await loadStatus();
await loadFeed();
renderAll();
