// The Jobs page: a list on the left, everything about one job on the right.
import {
  $, $$, S, STATUS, STATUS_NAME, SENT, CHANNEL, EVENT, addDays, ago, api, attempt, badge, closeMenu, copy, country, dayName, due, esc, icon, isoDay, jobById,
  logo, matches, money, needsFollowUp, openMenu, patch, place, plural, related, score, setStatus, shortDate, site, toast, today, workplace, dialog,
} from './lib.js';
import { followUpBox, jobForm } from './forms.js';

const EMPTY = { q: '', status: 'todo', score: '', country: '', site: '', workplace: '', salary: '', tag: '', starred: false, sort: 'match' };
export const F = { ...EMPTY, ...read('jobs.filters') };
const PAGE = 60;
let shown = PAGE;
let watcher;
const picked = new Set();

function read(k) { try { return JSON.parse(localStorage.getItem(k)) || {}; } catch { return {}; } }

const count = (list, by) => {
  const m = new Map();
  for (const j of list) { const k = by(j); if (k) m.set(k, (m.get(k) || 0) + 1); }
  return [...m].sort((a, b) => b[1] - a[1]);
};
const inStatus = (j, st) => (st === 'active' ? !['archived', 'rejected'].includes(j.status) : st === 'todo' ? ['new', 'saved', 'applying'].includes(j.status) : st === 'all' || j.status === st);

export function filtered() {
  const list = S.data.jobs.filter((j) => inStatus(j, F.status)
    && (F.score === '' || (F.score === 'none' ? j.score == null : (j.score ?? -1) >= F.score))
    && (!F.country || country(j) === F.country) && (!F.site || site(j) === F.site) && (!F.workplace || workplace(j) === F.workplace)
    && (F.salary === '' || (F.salary === 'has' ? j.salary_max != null : (j.salary_max ?? 0) >= F.salary))
    && (!F.tag || (j.tags || []).includes(F.tag)) && (!F.starred || j.starred) && matches(j, F.q));
  const by = {
    match: (a, b) => (b.score ?? -1) - (a.score ?? -1) || b.found_at - a.found_at,
    newest: (a, b) => b.found_at - a.found_at,
    changed: (a, b) => b.updated_at - a.updated_at,
    salary: (a, b) => (b.salary_max ?? -1) - (a.salary_max ?? -1),
    deadline: (a, b) => (a.deadline || '9').localeCompare(b.deadline || '9'),
    company: (a, b) => a.company.localeCompare(b.company),
  }[F.sort];
  return list.sort(by);
}

const SORTS = { match: 'Best match', newest: 'Newest', changed: 'Last changed', salary: 'Highest salary', deadline: 'Closing soonest', company: 'Company' };
export const setFilter = (f) => { Object.assign(F, EMPTY, f); shown = PAGE; };

function chips() {
  const jobs = S.data.jobs.filter((j) => inStatus(j, F.status));
  const opts = (any, list) => [['', any], ...list.map(([k, n]) => [k, k, n])];
  const defs = [
    ['status', 'Status', [['todo', 'Not applied yet'], ['active', 'Everything open'], ['all', 'All'], ...STATUS].map(([k, t]) => [k, t, S.data.jobs.filter((j) => inStatus(j, k)).length]), EMPTY.status],
    ['score', 'Match', [['', 'Any match'], [50, '50 or more'], [65, '65 or more'], [80, '80 or more'], ['none', 'Not scored']], ''],
    ['country', 'Country', opts('Any country', count(jobs, country)), ''],
    ['site', 'Site', opts('Any site', count(jobs, site)), ''],
    ['workplace', 'Workplace', opts('Any workplace', count(jobs, workplace)), ''],
    ['salary', 'Salary', [['', 'Any salary'], ['has', 'Salary shown'], [30000, '30k or more'], [50000, '50k or more'], [70000, '70k or more'], [100000, '100k or more']], ''],
  ];
  const tags = count(S.data.jobs.flatMap((j) => (j.tags || []).map((t) => ({ t }))), (x) => x.t);
  if (tags.length) defs.push(['tag', 'Tag', opts('Any tag', tags), '']);
  const box = $('#j-chips');
  box.innerHTML = '';
  for (const [key, label, options, none] of defs) {
    const on = String(F[key]) !== String(none);
    const b = document.createElement('button');
    b.className = 'chip' + (on ? ' on' : '');
    b.innerHTML = `${esc(on || key === 'status' ? (options.find(([v]) => String(v) === String(F[key])) || [0, F[key]])[1] : label)}${icon('down')}`;
    b.onclick = () => openMenu(b, options.map(([v, text, n]) => ({ text, n, on: String(v) === String(F[key]), run: () => change({ [key]: v }) })));
    box.appendChild(b);
  }
  box.insertAdjacentHTML('beforeend', `<button class="chip${F.starred ? ' on' : ''}" id="j-star">Starred</button>${Object.keys(EMPTY).some((k) => k !== 'sort' && k !== 'q' && F[k] !== EMPTY[k]) ? '<button class="link" id="j-reset">Clear</button>' : ''}`);
  $('#j-star').onclick = () => change({ starred: !F.starred });
  const reset = $('#j-reset');
  if (reset) reset.onclick = () => change({ ...EMPTY, q: F.q, sort: F.sort });
}

function change(f) {
  Object.assign(F, f);
  shown = PAGE;
  localStorage.setItem('jobs.filters', JSON.stringify({ ...F, q: '' }));
  renderJobs(true);
}

const row = (j) => `<div class="job${j.id === S.sel ? ' sel' : ''}${picked.has(j.id) ? ' picked' : ''}" data-id="${esc(j.id)}">
    <label class="pick" title="Select"><input type="checkbox"${picked.has(j.id) ? ' checked' : ''} aria-label="Select ${esc(j.title)}"></label>${logo(j)}
    <div class="jb"><div class="jt">${esc(j.title || 'Untitled job')}</div>
      <div class="jc">${esc(j.company)}</div>
      <div class="jl">${esc([place(j), j.salary_max ? money(j.salary_max, j.currency) : ''].filter(Boolean).join(' · '))}</div>
      <div class="jm">${j.status === 'new' ? '' : badge(j.status)}${due(j)}<span>${esc(site(j))}</span><span>${ago(j.found_at)}</span></div></div>
    <div class="je">${score(j)}${j.starred ? `<span class="starred">${icon('star')}</span>` : ''}</div></div>`;

export function renderJobs(listChanged) {
  const el = $('#view-jobs');
  if (!$('#j-list')) {
    el.innerHTML = `<header class="head"><h1>Jobs</h1><label class="search">${icon('search')}<input id="j-q" placeholder="Search anything: title, company, skill, contact" spellcheck="false" autocomplete="off"></label>
      <button class="btn" id="j-scan">Scan LinkedIn${icon('down')}</button><button class="btn primary" id="j-add">${icon('plus')}Add a job</button></header>
      <div class="chips" id="j-chips"></div><div class="split"><section id="j-list" class="list" tabindex="-1"></section><section id="j-detail" class="detail"></section></div>`;
    $('#j-q').value = F.q;
    $('#j-q').oninput = (e) => { F.q = e.target.value; shown = PAGE; clearTimeout(renderJobs.t); renderJobs.t = setTimeout(() => renderJobs(true), 120); };
    $('#j-add').onclick = () => jobForm();
    $('#j-scan').onclick = (e) => document.dispatchEvent(new CustomEvent('scan-menu', { detail: e.currentTarget }));
  }
  chips();
  const list = filtered();
  const box = $('#j-list');
  const scroll = listChanged ? 0 : box.scrollTop;
  if (!listChanged) shown = Math.max(shown, box.querySelectorAll('.job').length);
  for (const id of picked) if (!list.some((j) => j.id === id)) picked.delete(id);
  box.innerHTML = `<div class="list-head"><span>${plural(list.length, 'job')}</span><button class="link" id="j-sort">${SORTS[F.sort]}${icon('down')}</button></div>
    ${list.slice(0, shown).map(row).join('')}
    ${list.length ? '' : `<div class="empty"><h3>${S.data.jobs.length ? 'No jobs match' : 'No jobs yet'}</h3><p>${S.data.jobs.length ? 'Clear a filter or change the search.' : 'Scan LinkedIn, add one by hand, or use the Chrome button on any job page.'}</p></div>`}
    ${list.length > shown ? '<div class="sentinel"></div>' : ''}`;
  box.scrollTop = scroll;
  $('#j-sort').onclick = (e) => openMenu(e.currentTarget, Object.entries(SORTS).map(([k, text]) => ({ text, on: F.sort === k, run: () => change({ sort: k }) })), true);
  watcher?.disconnect();
  const end = $('.sentinel', box);
  if (end) {
    watcher = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { shown += PAGE; renderJobs.keep = true; renderJobs(); } }, { root: box, rootMargin: '600px' });
    watcher.observe(end);
  }
  box.onclick = (e) => {
    const r = e.target.closest('.job');
    if (!r || e.target.closest('.pick')) return;
    select(r.dataset.id);
  };
  box.onchange = (e) => {
    const r = e.target.closest('.job');
    if (!r) return;
    picked[e.target.checked ? 'add' : 'delete'](r.dataset.id);
    r.classList.toggle('picked', e.target.checked);
    bulk();
  };
  bulk();
  if (!S.sel || !jobById(S.sel) || (listChanged && !list.some((j) => j.id === S.sel))) { S.sel = list[0]?.id || null; box.querySelector('.job')?.classList.add('sel'); }
  if (!renderJobs.keep) renderDetail();
  renderJobs.keep = false;
}

function bulk() { bulkBar(picked, $('#view-jobs')); }

/** The bar that appears when jobs are ticked. Shared with the Applications page. */
export function bulkBar(set, view) {
  let bar = $('.bulk', view);
  if (!set.size) { bar?.remove(); return; }
  if (!bar) { bar = document.createElement('div'); bar.className = 'bulk'; view.appendChild(bar); }
  bar.innerHTML = `<b>${plural(set.size, 'job')}</b><button class="btn" data-a="status">Move to${icon('down')}</button><button class="btn" data-a="follow">Follow up on${icon('down')}</button><button class="btn" data-a="tag">Tag</button><button class="btn" data-a="star">Star</button><button class="btn" data-a="trash">Move to trash</button><button class="link" data-a="none">Clear</button>`;
  const ids = () => [...set];
  const all = async (p, msg) => { const n = await attempt(() => api('update_jobs', { ids: ids(), patch: p })); if (n) { toast(msg); set.clear(); } };
  bar.onclick = (e) => {
    const b = e.target.closest('[data-a]');
    if (!b) return;
    const a = b.dataset.a;
    if (a === 'status') openMenu(b, STATUS.map(([k, text]) => ({ text, run: () => all({ status: k }, `Moved to ${text}`) })));
    if (a === 'follow') openMenu(b, [...[3, 7, 14, 21].map((n) => ({ text: dayName(addDays(n)), run: () => all({ follow_up: addDays(n) }, `Follow-up set for ${dayName(addDays(n))}`) })), { sep: true }, { text: 'No follow-up', run: () => all({ follow_up: '' }, 'Follow-ups removed') }]);
    if (a === 'star') all({ starred: true }, 'Starred');
    if (a === 'trash') attempt(async () => { const gone = ids(); await api('delete_jobs', { ids: gone }); set.clear(); toast(`${plural(gone.length, 'job')} moved to trash`, { text: 'Undo', run: () => api('restore_jobs', { ids: gone }) }); });
    if (a === 'tag') dialog('<h2>Add tags</h2><p>Separate several with commas. Tags already there stay.</p><form method="dialog"><input class="field" name="t" placeholder="france, priority"><footer><button class="btn" type="button" data-close>Cancel</button><button class="btn primary">Add</button></footer></form>', (d) => {
      $('form', d).onsubmit = () => { const t = $('[name=t]', d).value.split(',').map((x) => x.trim()).filter(Boolean); if (t.length) all({ add_tags: t }, 'Tagged'); };
    });
    if (a === 'none') { set.clear(); document.dispatchEvent(new Event('redraw')); }
  };
}

/** Opens a job that may be far down the list, or hidden by the filters. */
export function reveal(id) {
  if (!filtered().some((j) => j.id === id)) setFilter({ status: 'all' });
  shown = Math.max(PAGE, filtered().findIndex((j) => j.id === id) + 20);
  S.sel = id;
}

export function select(id) {
  S.sel = id;
  $$('#j-list .job').forEach((r) => r.classList.toggle('sel', r.dataset.id === id));
  renderDetail();
  $('#j-detail').scrollTop = 0;
}

export function move(step) {
  const list = filtered();
  const i = list.findIndex((j) => j.id === S.sel);
  const next = list[Math.max(0, Math.min(list.length - 1, i + step))];
  if (!next) return;
  if (!$(`#j-list .job[data-id="${CSS.escape(next.id)}"]`)) { shown += PAGE; renderJobs(); }
  select(next.id);
  $(`#j-list .job[data-id="${CSS.escape(next.id)}"]`)?.scrollIntoView({ block: 'nearest' });
}

/* ---------------------------------------------------------------- one job */

function text(raw) {
  let out = '';
  let list = false;
  for (const l of String(raw || '').split('\n').map((s) => s.trim()).filter(Boolean)) {
    const li = l.match(/^[-•*]\s+(.*)/);
    if (li && !list) out += '<ul>';
    if (!li && list) out += '</ul>';
    list = !!li;
    out += li ? `<li>${esc(li[1])}</li>` : l.startsWith('## ') ? `<h4>${esc(l.slice(3))}</h4>` : `<p>${esc(l)}</p>`;
  }
  return out + (list ? '</ul>' : '');
}
/** Links in notes can be clicked. */
export const linkify = (s) => esc(s).replace(/https?:\/\/[^\s<)]+[^\s<).,;:]/g, (u) => `<a href="#" data-open="${u}">${u}</a>`);

const KIND = { build: 'Build', domain: 'Domain', experience: 'Experience', skill: 'Skill' };

function matchBox(j) {
  if (j.score == null) return j.details ? `<section class="sec"><h2>Match</h2><p class="hint">Not scored yet. Ask your assistant: “Use Shortlist to score my new jobs.” <button class="link" data-copy="Use Shortlist to score my new jobs.">Copy</button></p></section>` : '';
  const li = (s) => `<li><span class="kind">${esc(KIND[s.kind] || 'Note')}</span><div>${esc(s.text)}${s.action ? `<div class="do">${esc(s.action)}</div>` : ''}</div></li>`;
  return `<section class="sec"><h2>Match <span class="score${j.score >= 75 ? ' hi' : ''}">${j.score}</span></h2>${j.fit ? `<p>${esc(j.fit)}</p>` : ''}
    ${j.strengths?.length ? `<ul class="points">${j.strengths.map(li).join('')}</ul>` : ''}
    ${j.gaps?.length ? `<h3>Gaps</h3><ul class="gaps">${j.gaps.map((g) => `<li>${esc(g)}</li>`).join('')}</ul>` : ''}</section>`;
}

function history(j) {
  const ev = [...(j.events || [])].sort((a, b) => b.at - a.at);
  const items = ev.map((e) => `<li><time>${shortDate(e.at)}</time><div><b>${esc(e.kind === 'status' ? `Moved to ${STATUS_NAME[e.text] || e.text}` : EVENT[e.kind] || e.kind)}</b>${e.kind !== 'status' && e.text ? `<div class="do">${linkify(e.text)}</div>` : ''}</div>${e.kind !== 'status' ? `<button class="icon-btn" data-unlog="${e.at}" title="Remove from history">${icon('x')}</button>` : '<i></i>'}</li>`);
  if (j.applied_at && !ev.some((e) => e.kind === 'status' && e.text === 'applied')) items.push(`<li><time>${shortDate(j.applied_at)}</time><div><b>Applied</b></div><i></i></li>`);
  items.push(`<li><time>${shortDate(j.found_at)}</time><div><b>Saved</b><div class="do">${esc(j.source)}</div></div><i></i></li>`);
  return `<section class="sec"><div class="sec-h"><h2>History</h2><button class="btn small" id="d-log">Log something${icon('down')}</button></div><ol class="line">${items.join('')}</ol></section>`;
}

export function renderDetail() {
  const el = $('#j-detail');
  saveNotes?.();
  const j = jobById(S.sel);
  if (!el) return;
  if (!j) { el.innerHTML = `<div class="empty"><h3>Pick a job</h3><p>Its details show here.</p></div>`; return; }
  const rel = related(j);
  const sent = SENT.includes(j.status);
  const meta = [place(j), workplace(j) && !place(j).toLowerCase().includes(workplace(j).toLowerCase()) ? workplace(j) : '', j.salary, j.employment, j.seniority === 'Not Applicable' ? '' : j.seniority].filter(Boolean);
  const label = (t, f) => `<label class="f"><span>${t}</span>${f}</label>`;
  el.innerHTML = `<article class="d" data-id="${esc(j.id)}">${S.from ? `<button class="link back" id="d-back">Back to ${{ today: 'Today', apps: 'Applications', insights: 'Insights' }[S.from] || 'the last page'}</button>` : ''}
    <header class="d-top">${logo(j, 'big')}<div><div class="d-co">${esc(j.company)}</div><h1>${esc(j.title || 'Untitled job')}</h1></div>
      <button class="icon-btn${j.starred ? ' on' : ''}" id="d-star" title="${j.starred ? 'Unstar' : 'Star'}">${icon('star')}</button><button class="icon-btn" id="d-more" title="More">${icon('more')}</button></header>
    <p class="d-meta">${meta.map((m) => `<span>${esc(m)}</span>`).join('')}</p>
    <div class="d-acts">
      ${j.status === 'interview' || j.status === 'offer' || !sent ? '' : `<button class="btn primary" id="d-follow">${icon('mail')}Write a follow-up</button>`}
      ${sent ? '' : '<button class="btn primary" id="d-applied">I applied</button>'}
      ${j.url ? `<button class="btn" data-open="${esc(j.url)}">${icon('open')}Open on ${esc(site(j))}</button>` : ''}
      <span class="select"><select id="d-status" aria-label="Status">${STATUS.map(([k, t]) => `<option value="${k}"${k === j.status ? ' selected' : ''}>${t}</option>`).join('')}</select>${icon('down')}</span></div>
    ${rel.length ? `<div class="flag">${icon('warn')}<div><b>${sent ? 'Also at this company' : 'You know this company already'}</b><ul>${rel.slice(0, 5).map((x) => `<li><a href="#" data-job="${esc(x.id)}">${esc(x.title)}</a> ${badge(x.status)}${x.applied_at ? ` <span class="dim">${shortDate(x.applied_at)}</span>` : ''}</li>`).join('')}</ul>${rel.length > 5 ? `<span class="dim">and ${rel.length - 5} more</span>` : ''}</div></div>` : ''}
    <section class="track">
      ${label('Applied', `<input type="date" class="field" data-k="applied_at" value="${j.applied_at ? isoDay(new Date(j.applied_at * 1000)) : ''}">`)}
      ${label('Follow up', `<input type="date" class="field" data-k="follow_up" value="${esc(j.follow_up || '')}">`)}
      ${label('Interview', `<input type="datetime-local" class="field" data-k="interview_at" value="${esc((j.interview_at || '') && (j.interview_at.length > 10 ? j.interview_at : j.interview_at + 'T09:00'))}">`)}
      ${label('Closes', `<input type="date" class="field" data-k="deadline" value="${esc(j.deadline || '')}">`)}
      ${label('Contact', `<input class="field" data-k="contact_name" value="${esc(j.contact_name || '')}" placeholder="Name">`)}
      ${label('Email', `<input class="field" data-k="contact_email" type="email" value="${esc(j.contact_email || '')}" placeholder="name@company.com">`)}
      ${label('Profile link', `<input class="field" data-k="contact_link" value="${esc(j.contact_link || '')}" placeholder="https://">`)}
      ${label('Applied by', `<select class="field" data-k="channel"><option value=""></option>${Object.entries(CHANNEL).map(([k, t]) => `<option value="${k}"${k === j.channel ? ' selected' : ''}>${t}</option>`).join('')}</select>`)}
      <div class="f wide"><span>Tags</span><input class="field" data-k="tags" value="${esc((j.tags || []).join(', '))}" placeholder="france, priority" aria-label="Tags"></div>
      <div class="f wide"><span>CV sent</span><div class="cv">${j.cv ? `<a href="#" id="d-cv" title="${esc(j.cv)}">${icon('file')}${esc(j.cv.split(/[\\/]/).slice(-2).join(' / '))}</a><button class="link" id="d-cv-x">Remove</button>` : ''}<button class="link" id="d-cv-pick">${j.cv ? 'Change' : 'Choose a file'}</button></div></div>
    </section>
    <section class="sec"><h2>Notes</h2><textarea class="field notes" id="d-notes" placeholder="What you sent, what they said, what to prepare">${esc(j.notes)}</textarea></section>
    ${matchBox(j)}${history(j)}
    <section class="sec"><h2>About the job</h2>${j.description ? `<div class="desc clamp" id="d-desc">${text(j.description)}</div><button class="link" id="d-all">Show all</button>` : '<p class="hint">No description saved. Use “Edit details” in the ••• menu to paste it.</p>'}</section>
  </article>`;

  $$('[data-open]', el).forEach((a) => (a.onclick = (e) => { e.preventDefault(); attempt(() => api('open', { target: a.dataset.open })); }));
  $$('[data-copy]', el).forEach((b) => (b.onclick = () => copy(b.dataset.copy)));
  $$('[data-job]', el).forEach((a) => (a.onclick = (e) => { e.preventDefault(); select(a.dataset.job); }));
  $$('[data-unlog]', el).forEach((b) => (b.onclick = async () => { await patch(j.id, { remove_event: +b.dataset.unlog }); renderDetail(); }));
  $('#d-star').onclick = async () => { await patch(j.id, { starred: !j.starred }); renderJobs(); };
  $('#d-status').onchange = async (e) => { await setStatus(j, e.target.value); renderJobs(); };
  const on = (s, f) => { const b = $(s, el); if (b) b.onclick = (e) => { e.preventDefault(); f(e); }; };
  on('#d-applied', async () => { await setStatus(j, 'applied'); renderJobs(); });
  on('#d-follow', () => followUpBox(j));
  on('#d-back', () => document.dispatchEvent(new CustomEvent('go', { detail: S.from })));
  on('#d-cv', () => attempt(() => api('open_cv', { id: j.id })));
  on('#d-cv-x', async () => { await patch(j.id, { cv: '' }); renderDetail(); });
  on('#d-cv-pick', () => attempt(() => api('pick_cv', { id: j.id })));
  on('#d-log', (e) => openMenu(e.currentTarget, ['email', 'call', 'interview', 'followup', 'note'].map((k) => ({ text: EVENT[k], run: () => logBox(j, k) })), true));
  $$('.track [data-k]', el).forEach((f) => (f.onchange = async () => {
    const k = f.dataset.k;
    const v = k === 'tags' ? f.value.split(',').map((t) => t.trim().replace(/^#/, '')).filter(Boolean) : f.value.trim();
    if (f.type === 'date' || f.type === 'datetime-local') if (!f.validity.valid) return;
    if (!(await patch(j.id, { [k]: v }))) f.value = Array.isArray(j[k]) ? j[k].join(', ') : k === 'applied_at' ? '' : j[k] || '';
  }));
  notes(j, $('#d-notes'));
  const desc = $('#d-desc');
  if (desc) {
    if (desc.scrollHeight <= desc.clientHeight + 6) { desc.classList.remove('clamp'); $('#d-all').remove(); } else on('#d-all', () => { $('#d-all').textContent = desc.classList.toggle('clamp') ? 'Show all' : 'Show less'; });
  }
  on('#d-more', (e) => openMenu(e.currentTarget, [
    { text: 'Edit details', run: () => jobForm(j) },
    { text: 'Copy link', run: () => copy(j.url) },
    j.score != null && { text: 'Clear the score', run: async () => { await attempt(() => api('update_job', { id: j.id, patch: { clearScore: true } })); } },
    { sep: true },
    j.status !== 'archived' && { text: 'Archive', run: async () => { await setStatus(j, 'archived'); renderJobs(); } },
    { text: 'Move to trash', danger: true, run: () => attempt(async () => { await api('delete_jobs', { ids: [j.id] }); toast('Moved to trash', { text: 'Undo', run: () => api('restore_jobs', { ids: [j.id] }) }); }) },
  ], true));
}

let saveNotes = null;
window.addEventListener('pagehide', () => saveNotes?.());

/** Saves notes while typing, and right away when leaving the box or the job. */
function notes(j, box) {
  let was = j.notes || '';
  let t;
  const grow = () => { box.style.height = 'auto'; box.style.height = Math.min(420, box.scrollHeight + 2) + 'px'; };
  const save = async () => {
    clearTimeout(t);
    const v = box.value;
    if (v === was) return;
    const before = was;
    was = v;
    if (!(await patch(j.id, { notes: v, notes_was: before }))) was = before;
  };
  saveNotes = save;
  box.oninput = () => { grow(); clearTimeout(t); t = setTimeout(save, 700); };
  box.onblur = save;
  grow();
}

function logBox(j, kind) {
  dialog(`<h2>${esc(EVENT[kind])}</h2><form method="dialog"><textarea class="field" name="t" rows="4" placeholder="What happened?"></textarea><footer><button class="btn" type="button" data-close>Cancel</button><button class="btn primary">Save</button></footer></form>`, (d) => {
    $('form', d).onsubmit = () => patch(j.id, { event: { kind, text: $('[name=t]', d).value.trim() } });
  });
}
