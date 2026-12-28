// Today, Applications and Insights.
import {
  $, $$, S, STATUS_NAME, SENT, OPEN, CHANNEL, ago, badge, country, daysUntil, dayName, due, esc, heardBack, icon, isoDay, jobById, lastEvent, logo, matches, needsFollowUp,
  openMenu, parseDay, place, plural, score, setStatus, shortDate, site, today, wasSent,
} from './lib.js';
import { exportJobs, followUpBox } from './forms.js';
import { bulkBar } from './jobs.js';

export const openJob = (id) => document.dispatchEvent(new CustomEvent('show-job', { detail: id }));

/* ================================================================ today */

const more = {};
function group(key, title, list, line, cap = 6) {
  if (!list.length) return '';
  const n = more[key] ? list.length : cap;
  return `<h3>${title} <span class="n">${list.length}</span></h3><ul class="rows">${list.slice(0, n).map(line).join('')}</ul>${list.length > n ? `<button class="link" data-more="${key}">Show ${list.length - n} more</button>` : ''}`;
}

export function renderToday() {
  const el = $('#view-today');
  const jobs = S.data.jobs;
  const now = today();
  const line = (right) => (j) => `<li data-id="${esc(j.id)}">${logo(j)}<div class="r-main"><b>${esc(j.title)}</b><span>${esc(j.company)}${place(j) ? ` · ${esc(place(j))}` : ''}</span></div>${right(j)}</li>`;
  // Someone to write to comes first: those can be done right away.
  const follow = jobs.filter(needsFollowUp).sort((a, b) => a.follow_up.localeCompare(b.follow_up) || !!b.contact_email - !!a.contact_email || a.company.localeCompare(b.company));
  const act = line((j) => `<span class="dim">${j.contact_email ? esc(j.contact_email) : 'No contact yet'}</span>${due(j)}<button class="btn small" data-follow="${esc(j.id)}">Write</button>`);
  const late = follow.filter((j) => j.follow_up <= now);
  const soon = follow.filter((j) => j.follow_up > now && daysUntil(j.follow_up) <= 14);
  const meet = jobs.filter((j) => j.interview_at && j.interview_at.slice(0, 10) >= now && !['rejected', 'archived'].includes(j.status)).sort((a, b) => a.interview_at.localeCompare(b.interview_at));
  const closing = jobs.filter((j) => j.deadline && ['new', 'saved', 'applying'].includes(j.status) && daysUntil(j.deadline) >= 0 && daysUntil(j.deadline) <= 14).sort((a, b) => a.deadline.localeCompare(b.deadline));
  const fresh = Date.now() / 1000 - 30 * 86400;
  const best = jobs.filter((j) => ['new', 'saved', 'applying'].includes(j.status) && (j.score ?? 0) >= 65 && (j.found_at > fresh || j.status !== 'new')).sort((a, b) => b.score - a.score);
  const week = Date.now() / 1000 - 7 * 86400;
  const sent = jobs.filter((j) => wasSent(j) && j.applied_at > 0);
  const back = sent.filter(heardBack);
  const stat = (n, t, go) => `<button class="stat" data-stat="${go}"><b>${n}</b><span>${t}</span></button>`;
  const k = S.data.disk || {};

  const plan = group('late', 'Follow up now', late, act, 8) + group('soon', 'Coming up in the next two weeks', soon, act);
  el.innerHTML = `<header class="head"><h1>Today</h1><span class="dim">${new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</span></header>
    <div class="stats">${stat(sent.filter((j) => j.applied_at > week).length, 'sent in the last 7 days', 'applied')}${stat(jobs.filter((j) => j.status === 'applied').length, 'waiting for an answer', 'applied')}${stat(jobs.filter((j) => j.status === 'interview').length, 'in interviews', 'interview')}${stat(sent.length ? `${Math.round((back.length / sent.length) * 100)}%` : '–', 'answered so far', 'insights')}</div>
    <div class="cols"><div>
      ${meet.length ? `<section class="card">${group('meet', 'Interviews', meet, line((j) => `<span class="due now">${dayName(j.interview_at)}</span>`))}</section>` : ''}
      <section class="card">${plan || '<h3>Follow-ups</h3><p class="hint">Nothing to follow up in the next two weeks. When you mark a job as applied, Shortlist plans one for you.</p>'}</section>
    </div><div>
      ${closing.length ? `<section class="card">${group('closing', 'Closing soon', closing, line((j) => `<span class="due">${dayName(j.deadline)}</span>`))}</section>` : ''}
      <section class="card">${group('best', 'Worth applying to', best, line((j) => `${j.status === 'new' ? '' : badge(j.status)}${score(j)}`), 8) || '<h3>Worth applying to</h3><p class="hint">Jobs scored 65 or more show here. Ask your assistant: “Use Shortlist to score my new jobs.”</p>'}</section>
      <button class="safe${k.error || k.warning ? ' bad' : ''}" data-stat="settings">${icon(k.error || k.warning ? 'warn' : 'shield')}<span>${k.error ? 'Your last change isn’t on disk yet' : k.warning ? 'The last backup didn’t work' : `Your data is saved and backed up${S.data.lastBackup ? `, last copy ${ago(S.data.lastBackup)}` : ''}`}</span></button>
    </div></div>`;
  $$('[data-more]', el).forEach((b) => (b.onclick = () => { more[b.dataset.more] = true; renderToday(); }));
  $$('[data-stat]', el).forEach((b) => (b.onclick = () => document.dispatchEvent(new CustomEvent('go', { detail: b.dataset.stat }))));
  $$('.rows li', el).forEach((li) => (li.onclick = (e) => { const f = e.target.closest('[data-follow]'); if (f) followUpBox(jobById(f.dataset.follow)); else openJob(li.dataset.id); }));
}

/* ================================================================ applications */

export const A = { q: '', status: 'open', follow: '', country: '', view: localStorage.getItem('apps.view') || 'table', sort: 'applied', desc: true };
const chosen = new Set();
let rows = 80;

const COLS = [
  ['title', 'Job', (j) => j.title.toLowerCase()], ['status', 'Status', (j) => SENT.indexOf(j.status)], ['country', 'Country', country], ['site', 'Site', site],
  ['applied', 'Applied', (j) => j.applied_at], ['follow', 'Follow up', (j) => (needsFollowUp(j) ? j.follow_up : '~')], ['contact', 'Contact', (j) => j.contact_email || j.contact_name || '~'],
];

function apps() {
  const now = today();
  return S.data.jobs.filter((j) => (A.view === 'board' ? ['saved', 'applying', ...SENT].includes(j.status) : A.status === 'open' ? OPEN.includes(j.status) : A.status === 'all' ? SENT.includes(j.status) && wasSent(j) : j.status === A.status)
    && (!A.country || country(j) === A.country)
    && (!A.follow || (A.follow === 'none' ? OPEN.includes(j.status) && !j.follow_up : needsFollowUp(j) && (A.follow === 'late' ? j.follow_up <= now : A.follow === 'email' ? !!j.contact_email : A.follow === 'nocontact' ? !j.contact_email && !j.contact_link : daysUntil(j.follow_up) <= 14)))
    && matches(j, A.q));
}

export function renderApps() {
  const el = $('#view-apps');
  if (!$('#a-body')) {
    el.innerHTML = `<header class="head"><h1>Applications</h1><label class="search">${icon('search')}<input id="a-q" placeholder="Search applications" spellcheck="false" autocomplete="off"></label>
      <div class="seg" id="a-view"><button data-v="table">Table</button><button data-v="board">Board</button></div><button class="btn" id="a-export">Export${icon('down')}</button></header><div class="chips" id="a-chips"></div><div id="a-body"></div>`;
    $('#a-q').oninput = (e) => { A.q = e.target.value; rows = 80; clearTimeout(renderApps.t); renderApps.t = setTimeout(renderApps, 120); };
    $$('#a-view button').forEach((b) => (b.onclick = () => { A.view = b.dataset.v; localStorage.setItem('apps.view', A.view); chosen.clear(); renderApps(); }));
    $('#a-export').onclick = (e) => openMenu(e.currentTarget, [{ label: 'What you see here' }, { text: 'Spreadsheet (CSV)', run: () => exportJobs(apps(), 'csv') }, { text: 'Everything about them (JSON)', run: () => exportJobs(apps(), 'json') }], true);
  }
  $('#a-q').value = A.q;
  $$('#a-view button').forEach((b) => b.classList.toggle('on', b.dataset.v === A.view));
  const places = [...S.data.jobs.filter((j) => SENT.includes(j.status)).reduce((m, j) => m.set(country(j), (m.get(country(j)) || 0) + 1), new Map())].sort((a, b) => b[1] - a[1]);
  const defs = [
    A.view === 'table' && ['status', 'Status', [['open', 'Waiting or in interviews'], ['all', 'Everything I sent'], ...SENT.map((s) => [s, STATUS_NAME[s]])]],
    A.view === 'table' && ['follow', 'Follow-up', [['', 'Any'], ['late', 'Due now'], ['soon', 'Due in two weeks'], ['email', 'Has an email address'], ['nocontact', 'Needs a contact'], ['none', 'None planned']]],
    ['country', 'Country', [['', 'Any country'], ...places.map(([c, n]) => [c, c, n])]],
  ].filter(Boolean);
  const box = $('#a-chips');
  box.innerHTML = '';
  for (const [k, label, options] of defs) {
    const on = A[k] !== '' && !(k === 'status' && A[k] === 'open');
    const b = document.createElement('button');
    b.className = 'chip' + (on ? ' on' : '');
    b.innerHTML = `${esc(on || k === 'status' ? options.find(([v]) => v === A[k])?.[1] || A[k] : label)}${icon('down')}`;
    b.onclick = () => openMenu(b, options.map(([v, text, n]) => ({ text, n, on: v === A[k], run: () => { A[k] = v; rows = 80; renderApps(); } })));
    box.appendChild(b);
  }
  (A.view === 'board' ? board : table)($('#a-body'));
}

function table(el) {
  const get = COLS.find(([k]) => k === A.sort)[2];
  const list = apps().sort((a, b) => { const x = get(a); const y = get(b); return (x < y ? -1 : x > y ? 1 : 0) * (A.desc ? -1 : 1); });
  for (const id of chosen) if (!list.some((j) => j.id === id)) chosen.delete(id);
  const scroll = $('.scroll', el)?.scrollTop || 0;
  el.innerHTML = list.length ? `<div class="scroll fill"><table class="table apps"><thead><tr><th class="c"><input type="checkbox" id="a-all" aria-label="Select all"${chosen.size && chosen.size === list.length ? ' checked' : ''}></th>${COLS.map(([k, t]) => `<th><button data-sort="${k}" class="${A.sort === k ? 'on' + (A.desc ? ' desc' : '') : ''}">${t}</button></th>`).join('')}</tr></thead>
    <tbody>${list.slice(0, rows).map((j) => `<tr data-id="${esc(j.id)}"><td class="c"><input type="checkbox"${chosen.has(j.id) ? ' checked' : ''} aria-label="Select ${esc(j.title)}"></td>
      <td class="who"><div>${logo(j)}<p><b>${esc(j.title)}</b><span>${esc(j.company)}</span></p></div></td><td>${badge(j.status)}</td><td>${esc(country(j))}</td><td>${esc(site(j))}</td>
      <td>${j.applied_at ? `${shortDate(j.applied_at)}` : '<span class="dim">Not noted</span>'}</td><td>${due(j) || '<span class="dim">–</span>'}</td><td class="mail">${esc(j.contact_email || j.contact_name) || '<span class="dim">–</span>'}</td></tr>`).join('')}</tbody></table>
    ${list.length > rows ? `<button class="link pad" id="a-more">Show ${Math.min(200, list.length - rows)} more of ${list.length - rows}</button>` : `<p class="hint pad">${plural(list.length, 'application')}</p>`}</div>` : '<div class="empty"><h3>Nothing here</h3><p>Change the filters, or mark a job as applied.</p></div>';
  const sc = $('.scroll', el);
  if (sc) sc.scrollTop = scroll;
  $$('[data-sort]', el).forEach((b) => (b.onclick = () => { if (A.sort === b.dataset.sort) A.desc = !A.desc; else { A.sort = b.dataset.sort; A.desc = A.sort === 'applied'; } renderApps(); }));
  const m = $('#a-more');
  if (m) m.onclick = () => { rows += 200; renderApps(); };
  const all = $('#a-all');
  if (all) all.onchange = () => { chosen.clear(); if (all.checked) list.forEach((j) => chosen.add(j.id)); renderApps(); };
  $$('tbody tr', el).forEach((tr) => (tr.onclick = (e) => {
    if (e.target.closest('.c')) { const c = $('input', tr); if (e.target !== c) c.checked = !c.checked; chosen[c.checked ? 'add' : 'delete'](tr.dataset.id); bulkBar(chosen, $('#view-apps')); return; }
    openJob(tr.dataset.id);
  }));
  bulkBar(chosen, $('#view-apps'));
}

const colCap = {};
function board(el) {
  chosen.clear();
  bulkBar(chosen, $('#view-apps'));
  const jobs = apps();
  el.innerHTML = `<div class="board">${['saved', 'applying', ...SENT].map((st) => {
    const list = jobs.filter((j) => j.status === st).sort((a, b) => (st === 'applied' ? (a.follow_up || '9').localeCompare(b.follow_up || '9') : 0) || b.updated_at - a.updated_at);
    const n = colCap[st] || 25;
    return `<section class="col" data-status="${st}"><h3>${STATUS_NAME[st]} <span class="n">${list.length}</span></h3>${list.slice(0, n).map((j) => `<article class="bcard" draggable="true" data-id="${esc(j.id)}" tabindex="0"><b>${esc(j.title)}</b><span>${esc(j.company)}</span><div class="jm">${score(j)}${due(j)}</div></article>`).join('')}${list.length > n ? `<button class="link" data-col="${st}">Show more</button>` : ''}</section>`;
  }).join('')}</div>`;
  $$('[data-col]', el).forEach((b) => (b.onclick = () => { colCap[b.dataset.col] = (colCap[b.dataset.col] || 25) + 50; renderApps(); }));
  $$('.bcard', el).forEach((c) => {
    c.ondragstart = (e) => e.dataTransfer.setData('text/plain', c.dataset.id);
    c.onclick = () => openJob(c.dataset.id);
    c.onkeydown = (e) => { if (e.key === 'Enter') openJob(c.dataset.id); };
  });
  $$('.col', el).forEach((col) => {
    col.ondragover = (e) => { e.preventDefault(); col.classList.add('drop'); };
    col.ondragleave = (e) => { if (!col.contains(e.relatedTarget)) col.classList.remove('drop'); };
    col.ondrop = async (e) => {
      e.preventDefault();
      col.classList.remove('drop');
      const j = jobById(e.dataTransfer.getData('text/plain'));
      if (j && j.status !== col.dataset.status) { await setStatus(j, col.dataset.status); renderApps(); }
    };
  });
}

/* ================================================================ insights */

let by = 'country';
let tab = 'numbers';
const WEEKS = 12;

export function renderInsights() {
  const el = $('#view-insights');
  el.innerHTML = `<header class="head"><h1>Insights</h1><div class="seg" id="i-tab"><button data-v="numbers">Numbers</button><button data-v="ideas">What employers ask for</button></div></header><div class="page" id="i-body"></div>`;
  $$('#i-tab button').forEach((b) => { b.classList.toggle('on', b.dataset.v === tab); b.onclick = () => { tab = b.dataset.v; renderInsights(); }; });
  (tab === 'ideas' ? ideas : numbers)($('#i-body'));
}

function numbers(el) {
  const jobs = S.data.jobs;
  const sent = jobs.filter((j) => wasSent(j) && j.applied_at > 0);
  const undated = jobs.filter((j) => SENT.includes(j.status) && !j.applied_at).length;
  if (!sent.length) { el.innerHTML = '<div class="empty"><h3>No applications yet</h3><p>Numbers show here once you mark jobs as applied.</p></div>'; return; }
  // Weeks start on Monday.
  const monday = parseDay(today());
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const weeks = [...Array(WEEKS)].map((_, i) => { const d = new Date(monday); d.setDate(d.getDate() - 7 * (WEEKS - 1 - i)); return { d, n: 0 }; });
  for (const j of sent) { const t = new Date(j.applied_at * 1000); for (let i = WEEKS - 1; i >= 0; i--) if (t >= weeks[i].d) { weeks[i].n++; break; } }
  const top = Math.max(...weeks.map((w) => w.n), 1);
  const label = (d) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

  const groups = new Map();
  const of = { country, site, channel: (j) => CHANNEL[j.channel] || 'Not noted' }[by];
  for (const j of sent) { const g = groups.get(of(j)) || { n: 0, back: 0, iv: 0 }; g.n++; g.back += heardBack(j); g.iv += ['interview', 'offer'].includes(j.status) || !!(j.events || []).find((e) => e.kind === 'interview' || e.text === 'interview'); groups.set(of(j), g); }
  const list = [...groups].sort((a, b) => b[1].n - a[1].n);
  const max = list[0][1].n;
  const back = sent.filter(heardBack).length;
  const waits = sent.map((j) => [j, (j.events || []).find((e) => e.kind === 'status' && ['interview', 'offer', 'rejected'].includes(e.text))]).filter(([, e]) => e).map(([j, e]) => (e.at - j.applied_at) / 86400).filter((d) => d >= 0).sort((a, b) => a - b);

  el.innerHTML = `<div class="stats"><div class="stat"><b>${sent.length}</b><span>applications sent</span></div><div class="stat"><b>${back}</b><span>answered (${Math.round((back / sent.length) * 100)}%)</span></div>
      <div class="stat"><b>${jobs.filter((j) => ['interview', 'offer'].includes(j.status)).length}</b><span>in interviews or offers</span></div>${waits.length > 4 ? `<div class="stat"><b>${Math.round(waits[Math.floor(waits.length / 2)])} days</b><span>typical wait for an answer</span></div>` : ''}</div>
    <section class="card"><h2>Applications per week</h2><div class="bars" role="list">${weeks.map((w) => `<div class="bar" role="listitem" title="Week of ${label(w.d)}: ${plural(w.n, 'application')}"><div>${w.n ? `<em>${w.n}</em><i style="height:${(w.n / top) * 86}%"></i>` : ''}</div><span>${label(w.d)}</span></div>`).join('')}</div></section>
    <section class="card"><div class="sec-h"><h2>Where answers come from</h2><div class="seg" id="i-by">${[['country', 'Country'], ['site', 'Site'], ['channel', 'Applied by']].map(([k, t]) => `<button data-v="${k}" class="${k === by ? 'on' : ''}">${t}</button>`).join('')}</div></div>
      <table class="table share"><thead><tr><th></th><th>Sent</th><th class="num">Answered</th><th class="num">Interviews</th></tr></thead><tbody>${list.slice(0, 14).map(([k, g]) => `<tr><td>${esc(k)}</td><td><div class="h"><i style="width:${(g.n / max) * 100}%"></i><span>${g.n}</span></div></td><td class="num">${g.back} <span class="dim">${Math.round((g.back / g.n) * 100)}%</span></td><td class="num">${g.iv}</td></tr>`).join('')}</tbody></table>
      <p class="hint">“Answered” counts interviews, offers and rejections you recorded.${undated ? ` ${plural(undated, 'job')} without an application date ${undated === 1 ? 'isn’t' : 'aren’t'} counted.` : ''}</p></section>`;
  $$('#i-by button', el).forEach((b) => (b.onclick = () => { by = b.dataset.v; renderInsights(); }));
}

let kind = 'build';
let cap = 40;
function ideas(el) {
  const list = S.data.jobs.filter((j) => (j.score ?? 0) >= 60 && !['archived', 'rejected'].includes(j.status)).sort((a, b) => b.score - a.score).flatMap((j) => (j.strengths || []).filter((s) => s.kind === kind).map((s) => ({ s, j })));
  const sub = { build: 'Jobs that want something built. A small version of it is a strong thing to show.', domain: 'Fields these employers care about. Mention work you’ve done in them.', experience: 'Things you’ve done before that these jobs ask for.' }[kind];
  el.innerHTML = `<section class="card"><div class="sec-h"><div class="seg" id="i-kind">${[['build', 'To build'], ['domain', 'Fields'], ['experience', 'Experience']].map(([k, t]) => `<button data-v="${k}" class="${k === kind ? 'on' : ''}">${t}</button>`).join('')}</div><span class="dim">From jobs scored 60 or more</span></div><p class="hint">${sub}</p>
    ${list.length ? `<ul class="ideas">${list.slice(0, cap).map(({ s, j }) => `<li><b>${esc(s.text)}</b>${s.action ? `<div class="do">${esc(s.action)}</div>` : ''}<a href="#" data-id="${esc(j.id)}">${esc(j.title)} · ${esc(j.company)}</a> ${score(j)}</li>`).join('')}</ul>${list.length > cap ? '<button class="link" id="i-more">Show more</button>' : ''}` : '<p class="hint">Nothing yet. These appear once your assistant scores jobs.</p>'}</section>`;
  $$('#i-kind button', el).forEach((b) => (b.onclick = () => { kind = b.dataset.v; cap = 40; renderInsights(); }));
  $$('[data-id]', el).forEach((a) => (a.onclick = (e) => { e.preventDefault(); openJob(a.dataset.id); }));
  const m = $('#i-more');
  if (m) m.onclick = () => { cap += 60; ideas(el); };
}
