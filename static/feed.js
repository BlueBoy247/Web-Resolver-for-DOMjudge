// 共用：解析 event-feed、計算記分板、產生獎項與滾榜步驟

export const DEFAULT_CONFIG = {
  title: '',                 // 空白則使用競賽名稱
  includeGroups: [],         // 空陣列 = 所有非隱藏群組
  freezeOverrideMinutes: '', // 空白 = 使用競賽設定的封榜時間
  revealDelay: 900,          // 揭曉題目時的閃爍時間 (ms)
  moveDuration: 900,         // 隊伍移動動畫時間 (ms)
  jumpRank: 20,              // 按 J 直接跳到游標抵達此名次
  showLogos: true,
  showOrganization: true,
  rankAwards: [
    { name: '金牌', from: 1, to: 4, color: '#e6b422', popup: true },
    { name: '銀牌', from: 5, to: 8, color: '#b8c2cc', popup: true },
    { name: '銅牌', from: 9, to: 12, color: '#c77b3b', popup: true },
  ],
  firstSolve: { markCells: true, popup: true, name: '首解' },
  groupWinners: { groups: [], count: 1, popup: true, color: '#7c5cff', suffix: '第一名' },
  customAwards: [],          // { name, teamIds: [], color, popup }
};

export function mergeConfig(cfg) {
  const out = structuredClone(DEFAULT_CONFIG);
  for (const [k, v] of Object.entries(cfg || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k])) {
      out[k] = { ...out[k], ...v };
    } else if (v !== undefined) {
      out[k] = v;
    }
  }
  return out;
}

// "1:23:45.678"、"-0:00:05"、"PT1H23M" 或數字(秒) → 秒
export function parseRelTime(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v;
  let s = String(v).trim();
  let neg = false;
  if (s.startsWith('-')) { neg = true; s = s.slice(1); }
  let sec;
  if (s.startsWith('P')) {
    const parts = s.slice(1).split('T');
    if (parts.length > 2) return null;
    const parsePart = (part, units, weights) => {
      let total = 0;
      let lastUnit = -1;
      while (part) {
        const number = part.match(/^\d+(?:\.\d+)?/);
        if (!number) return null;
        part = part.slice(number[0].length);
        const unit = units.indexOf(part[0]);
        if (unit <= lastUnit) return null;
        total += Number(number[0]) * weights[unit];
        part = part.slice(1);
        lastUnit = unit;
      }
      return total;
    };
    const days = parsePart(parts[0], ['D'], [86400]);
    const time = parts.length === 2 ? parsePart(parts[1], ['H', 'M', 'S'], [3600, 60, 1]) : 0;
    if (days === null || time === null) return null;
    sec = days + time;
  } else {
    const parts = s.split(':').map(Number);
    if (parts.some(Number.isNaN)) return null;
    sec = parts.reduce((a, p) => a * 60 + p, 0);
  }
  return neg ? -sec : sec;
}

// 支援 CCS 2020/2021 (op 欄位) 與 2022+ (data 為 null 表示刪除) 格式
export function parseFeed(text) {
  const store = {};
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    let ev;
    try { ev = JSON.parse(line); } catch { continue; }
    let type = ev.type;
    if (!type) continue;
    if (type === 'contest') type = 'contests';
    const coll = (store[type] ??= new Map());
    const data = ev.data;
    if (ev.op === 'delete' || data == null) {
      const id = ev.id ?? data?.id;
      if (id != null) coll.delete(String(id));
      continue;
    }
    if (Array.isArray(data)) {
      coll.clear();
      for (const d of data) if ((d?.id ?? null) != null) coll.set(String(d.id), d);
      continue;
    }
    coll.set(String(data.id ?? ev.id ?? '_'), data);
  }
  return store;
}

const values = (store, t) => (store[t] ? [...store[t].values()] : []);

// 依照提交紀錄計算某一格；cutoff 之後(含)的提交視為未揭曉
function computeCell(subs, cutoff) {
  let tries = 0, pending = 0, solveT = null;
  for (const s of subs) {
    if (s.t >= cutoff || !s.verdict) { pending++; continue; }
    if (s.verdict.solved) { solveT = s.t; break; }
    if (s.verdict.penalty) tries++;
  }
  if (solveT != null) return { status: 'solved', tries: tries + 1, time: Math.floor(solveT / 60), solveT };
  if (pending > 0) return { status: 'pending', tries, pending };
  if (tries > 0) return { status: 'failed', tries };
  return { status: 'none', tries: 0 };
}

export function buildModel(store, config) {
  const contest = values(store, 'contests')[0] || {};
  const duration = parseRelTime(contest.duration) ?? Infinity;
  let freezeDur = parseRelTime(contest.scoreboard_freeze_duration) ?? 0;
  if (config.freezeOverrideMinutes !== '' && config.freezeOverrideMinutes != null && !Number.isNaN(+config.freezeOverrideMinutes)) {
    freezeDur = +config.freezeOverrideMinutes * 60;
  }
  const freezeStart = freezeDur > 0 ? duration - freezeDur : Infinity;
  const penaltySec = typeof contest.penalty_time === 'number'
    ? contest.penalty_time * 60
    : (parseRelTime(contest.penalty_time) ?? 1200);
  const penaltyMin = penaltySec / 60;

  const problems = values(store, 'problems')
    .sort((a, b) => (a.ordinal ?? 0) - (b.ordinal ?? 0) || String(a.label).localeCompare(String(b.label)));
  const problemIds = new Set(problems.map((p) => String(p.id)));

  const groups = new Map(values(store, 'groups').map((g) => [String(g.id), g]));
  const orgs = new Map(values(store, 'organizations').map((o) => [String(o.id), o]));
  const jtypes = new Map(values(store, 'judgement-types').map((j) => [String(j.id), j]));

  const include = new Set((config.includeGroups || []).map(String));
  const allTeams = values(store, 'teams');
  const teams = allTeams.filter((t) => {
    if (t.hidden) return false;
    const gids = (t.group_ids || []).map(String);
    if (include.size) return gids.some((g) => include.has(g));
    return !gids.some((g) => groups.get(g)?.hidden);
  }).map((t) => {
    const org = orgs.get(String(t.organization_id));
    return {
      id: String(t.id),
      name: t.display_name || t.name || String(t.id),
      orgId: t.organization_id != null ? String(t.organization_id) : null,
      orgName: org ? (org.formal_name || org.name || '') : '',
      hasLogo: !!(org && (org.logo?.length || org.logo?.href)),
      groupIds: (t.group_ids || []).map(String),
    };
  });
  const teamMap = new Map(teams.map((t) => [t.id, t]));

  // 每個提交的最終判決 (取最後一個有效且已判完的 judgement)
  const verdictOf = new Map();
  for (const j of values(store, 'judgements')) {
    if (j.valid === false || !j.judgement_type_id) continue;
    const jt = jtypes.get(String(j.judgement_type_id))
      || { id: j.judgement_type_id, solved: j.judgement_type_id === 'AC', penalty: !['AC', 'CE'].includes(j.judgement_type_id) };
    verdictOf.set(String(j.submission_id), jt);
  }

  const subsBy = new Map(); // teamId|problemId -> [{t, verdict}]
  for (const s of values(store, 'submissions')) {
    const tid = String(s.team_id), pid = String(s.problem_id);
    if (!teamMap.has(tid) || !problemIds.has(pid)) continue;
    const t = parseRelTime(s.contest_time);
    if (t == null || t < 0 || t >= duration) continue;
    const key = tid + '|' + pid;
    if (!subsBy.has(key)) subsBy.set(key, []);
    subsBy.get(key).push({ t, verdict: verdictOf.get(String(s.id)) || null, id: String(s.id) });
  }

  const frozen = {}, final = {};
  for (const t of teams) {
    frozen[t.id] = {}; final[t.id] = {};
    for (const p of problems) {
      const subs = (subsBy.get(t.id + '|' + p.id) || []).sort((a, b) => a.t - b.t);
      frozen[t.id][p.id] = computeCell(subs, freezeStart);
      final[t.id][p.id] = computeCell(subs, Infinity);
    }
  }

  // 首解 (以最終結果、精確到毫秒的提交時間計算；同時間並列皆算)
  const firstSolve = {};
  for (const p of problems) {
    let best = Infinity, who = [];
    for (const t of teams) {
      const c = final[t.id][p.id];
      if (c.status !== 'solved') continue;
      if (c.solveT < best) { best = c.solveT; who = [t.id]; } else if (c.solveT === best) who.push(t.id);
    }
    firstSolve[p.id] = new Set(who);
  }

  return {
    contest, title: contest.formal_name || contest.name || 'Contest',
    duration, freezeStart, penaltyMin, frozenEnabled: freezeStart < duration,
    problems: problems.map((p) => ({ id: String(p.id), label: p.label ?? p.short_name ?? p.id, name: p.name, rgb: p.rgb || p.color_rgb || null })),
    groups, orgs, teams, teamMap, frozen, final, firstSolve,
  };
}

// revealed: Set("teamId|problemId")，回傳排序後的 [{teamId, solved, penalty, last, rank}]
export function standings(model, revealed) {
  const rows = model.teams.map((t) => {
    let solved = 0, penalty = 0, last = 0;
    for (const p of model.problems) {
      const c = cellOf(model, revealed, t.id, p.id);
      if (c.status === 'solved') {
        solved++;
        penalty += c.time + model.penaltyMin * (c.tries - 1);
        if (c.time > last) last = c.time;
      }
    }
    return { teamId: t.id, name: t.name, solved, penalty, last };
  });
  rows.sort((a, b) => b.solved - a.solved || a.penalty - b.penalty || a.last - b.last || a.name.localeCompare(b.name));
  rows.forEach((r, i) => {
    const prev = rows[i - 1];
    r.rank = prev && prev.solved === r.solved && prev.penalty === r.penalty && prev.last === r.last ? prev.rank : i + 1;
    r.pos = i;
  });
  return rows;
}

export function cellOf(model, revealed, teamId, problemId) {
  if (revealed === true || revealed?.has(teamId + '|' + problemId)) return model.final[teamId][problemId];
  return model.frozen[teamId][problemId];
}

// 計算每隊得到的獎項（以最終排名為準）
export function computeAwards(model, config) {
  const fin = standings(model, true);
  const rankOf = new Map(fin.map((r) => [r.teamId, r]));
  const awards = new Map(model.teams.map((t) => [t.id, []]));
  const add = (tid, a) => awards.get(tid)?.push(a);

  for (const ra of config.rankAwards || []) {
    const from = +ra.from, to = +ra.to;
    for (const r of fin) if (r.solved > 0 && r.rank >= from && r.rank <= to) {
      add(r.teamId, { name: ra.name, color: ra.color, popup: !!ra.popup, kind: 'rank' });
    }
  }
  const fs = config.firstSolve || {};
  if (fs.popup || fs.markCells) {
    for (const p of model.problems) for (const tid of model.firstSolve[p.id]) {
      add(tid, { name: `${fs.name || '首解'} ${p.label}`, color: p.rgb || '#1f8f4e', popup: !!fs.popup, kind: 'first', problemId: p.id });
    }
  }
  const gw = config.groupWinners || {};
  for (const gid of gw.groups || []) {
    const g = model.groups.get(String(gid));
    const members = fin.filter((r) => r.solved > 0 && model.teamMap.get(r.teamId).groupIds.includes(String(gid)));
    const n = Math.max(1, +gw.count || 1);
    const cutRank = members[n - 1]?.rank;
    for (const r of members) if (cutRank != null && r.rank <= cutRank) {
      add(r.teamId, { name: `${g?.name || gid} ${gw.suffix || '第一名'}`, color: gw.color, popup: !!gw.popup, kind: 'group' });
    }
  }
  for (const ca of config.customAwards || []) {
    for (const tid of ca.teamIds || []) add(String(tid), { name: ca.name, color: ca.color, popup: !!ca.popup, kind: 'custom' });
  }
  return { awards, finalStandings: fin, rankOf };
}

// 產生滾榜步驟。每一步可完整由 (k 個已揭曉, fin 個已定案) 重建畫面，因此可任意前進/後退。
// step: { type: 'start'|'select'|'reveal'|'award'|'end', k, fin, cursor, pos, problem?, awards? }
export function buildSteps(model, awardInfo) {
  const revealed = new Set();
  const reveals = [];
  const finOrder = [];
  const steps = [{ type: 'start', k: 0, fin: 0, cursor: null, pos: null }];
  let pos = model.teams.length - 1;
  let lastCursor = null;
  let guard = 0;
  while (pos >= 0 && guard++ < 1e6) {
    const order = standings(model, revealed);
    const tid = order[pos].teamId;
    const pend = model.problems.filter((p) => model.frozen[tid][p.id].status === 'pending' && !revealed.has(tid + '|' + p.id));

    if (lastCursor !== tid) {
      steps.push({ type: 'select', k: reveals.length, fin: finOrder.length, cursor: tid, pos });
      lastCursor = tid;
    }

    if (pend.length === 0) {
      finOrder.push(tid);
      const pops = (awardInfo.awards.get(tid) || []).filter((a) => a.popup);
      if (pops.length) {
        steps.push({ type: 'award', k: reveals.length, fin: finOrder.length, cursor: tid, pos, awards: pops });
      }
      lastCursor = null;
      pos--;
      continue;
    }

    const p = pend[0];
    const key = tid + '|' + p.id;
    revealed.add(key);
    reveals.push(key);
    steps.push({ type: 'reveal', k: reveals.length, fin: finOrder.length, cursor: tid, pos, problem: p.id });
  }
  steps.push({ type: 'end', k: reveals.length, fin: finOrder.length, cursor: null, pos: null });
  return { steps, reveals, finOrder };
}
