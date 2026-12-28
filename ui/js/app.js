// The window: navigation, loading, scans and keyboard.
import { $, $$, S, api, attempt, closeMenu, icon, jobById, needsFollowUp, onChanged, openMenu, plural, toast, today } from './lib.js';
import { F, move, renderJobs, reveal } from './jobs.js';
import { A, renderApps, renderInsights, renderToday } from './pages.js';
import { renderProfile, renderSettings } from './settings.js';

const VIEWS = { today: renderToday, jobs: renderJobs, apps: renderApps, insights: renderInsights, profile: renderProfile, settings: renderSettings };

async function load() {
  const d = await attempt(() => api('get_state'));
  if (!d) return;
  S.data = d;
  document.documentElement.dataset.theme = d.settings.theme || '';
  localStorage.setItem('theme', d.settings.theme || '');
  render();
}

export function go(view) {
  if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
  closeMenu();
  S.view = view;
  for (const v of Object.keys(VIEWS)) $(`#view-${v}`).hidden = v !== view;
  $$('#nav button').forEach((b) => (b.dataset.view === view ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
  render(true);
}

/** Redraws the page, but never under the user's fingers. */
function render(force) {
  shell();
  const at = document.activeElement;
  const typing = !force && at && /^(INPUT|TEXTAREA|SELECT)$/.test(at.tagName) && at.type !== 'checkbox' && !/-q$/.test(at.id) && $(`#view-${S.view}`).contains(at);
  if (typing) {
    render.later = true;
    if (S.view === 'jobs') { renderJobs.keep = true; renderJobs(); }
    return;
  }
  render.later = false;
  const q = at && /-q$/.test(at.id) ? at : null;
  VIEWS[S.view]();
  if (q && document.activeElement !== q) q.focus();
}
document.addEventListener('focusout', () => setTimeout(() => { if (render.later) render(); }, 150));

function shell() {
  const d = S.data;
  const now = today();
  const badge = (view, n, title) => { const b = $(`#nav [data-view=${view}] i`); b.hidden = !n; b.textContent = n > 99 ? '99+' : n; b.title = title; };
  const due = d.jobs.filter((j) => needsFollowUp(j) && j.follow_up <= now).length;
  badge('today', due, `${plural(due, 'follow-up')} due`);
  const c = $('#conn');
  c.classList.toggle('on', !!d.chrome);
  c.title = d.chrome ? 'The Chrome button is connected' : 'Chrome is closed, or the Shortlist button isn’t set up yet';
  $('span', c).textContent = d.chrome ? 'Chrome connected' : 'Chrome not connected';
  const k = d.disk || {};
  const box = $('#notice');
  const msg = k.error || k.notice;
  box.hidden = !msg;
  box.classList.toggle('bad', !!k.error);
  if (msg) {
    box.innerHTML = '<span></span><button class="btn small"></button>';
    $('span', box).textContent = msg;
    const b = $('button', box);
    b.textContent = k.error ? 'Open backups' : 'OK';
    b.onclick = () => (k.error ? go('settings') : attempt(async () => { await api('dismiss_notice'); k.notice = ''; shell(); }));
  }
  scanLine(d.scan);
}

/* ---------------------------------------------------------------- scans */

async function startScan(params) {
  if (!(await attempt(() => api('start_scan', { params })))) return;
  S.scanGone = null;
  poll();
  if (!S.data.chrome) toast('Waiting for Chrome. Open it, signed in to LinkedIn.');
}

function scanMenu(anchor) {
  const form = document.createElement('form');
  form.className = 'mform';
  form.innerHTML = '<input class="field" name="k" placeholder="Keywords" aria-label="Keywords" required><input class="field" name="l" placeholder="Location (optional)" aria-label="Location"><label class="check"><input type="checkbox" name="r">Remote only</label><div class="row"><button class="btn primary small">Scan</button><button class="link" type="button">Save this search</button></div>';
  const read = () => ({ keywords: form.k.value.trim(), location: form.l.value.trim(), remote: form.r.checked, days: 14 });
  form.onsubmit = (e) => { e.preventDefault(); closeMenu(); startScan({ mode: 'search', ...read() }); };
  $('[type=button]', form).onclick = async () => {
    const s = read();
    if (!s.keywords) return form.k.focus();
    if (await attempt(() => api('set_searches', { list: [...S.data.searches, { name: s.keywords, ...s }] }))) { closeMenu(); toast('Search saved'); }
  };
  openMenu(anchor, [
    { text: 'Jobs LinkedIn recommends to me', run: () => startScan({ mode: 'recommended' }) },
    S.data.searches.length && { label: 'Saved searches' },
    ...S.data.searches.map((s) => ({ text: [s.name || s.keywords, s.location].filter(Boolean).join(' · '), run: () => startScan({ mode: 'search', ...s }) })),
    { label: 'New search' }, { node: form },
  ], true);
}

function scanLine(s) {
  const el = $('#scan');
  el.hidden = !s || S.scanGone === s.id;
  if (el.hidden) return;
  const busy = ['queued', 'running'].includes(s.state);
  $('i', el).style.width = `${busy ? (s.total ? (s.done / s.total) * 100 : 4) : 100}%`;
  $('span', el).textContent = `${s.label}: ${s.state === 'queued' ? (S.data.chrome ? 'starting' : 'waiting for Chrome') : s.state === 'done' ? `${plural(s.added, 'new job')}${s.message && s.message !== 'Done' ? `. ${s.message}` : ''}` : s.state === 'cancelled' ? 'cancelled' : s.message}`;
  const b = $('button', el);
  b.textContent = busy ? 'Cancel' : 'Dismiss';
  b.onclick = async () => { if (busy) { await attempt(() => api('cancel_scan')); poll(); } else { S.scanGone = s.id; el.hidden = true; } };
}

async function poll() {
  clearTimeout(poll.t);
  let busy = false;
  try {
    const st = await api('get_status');
    Object.assign(S.data, { chrome: st.chrome, scan: st.scan });
    busy = !!st.scan && ['queued', 'running'].includes(st.scan.state);
    shell();
  } catch { /* asked again below */ }
  poll.t = setTimeout(poll, busy ? 1500 : 8000);
}

/* ---------------------------------------------------------------- events */

$('#nav').innerHTML = [['today', 'Today'], ['jobs', 'Jobs'], ['apps', 'Applications'], ['insights', 'Insights'], ['profile', 'Profile'], ['settings', 'Settings']].map(([v, name]) => `<button data-view="${v}">${icon(v)}<span>${name}</span><i hidden></i></button>`).join('');
$$('#nav button').forEach((b) => (b.onclick = () => { S.from = null; go(b.dataset.view); }));
document.addEventListener('redraw', () => render(true));
document.addEventListener('scan', (e) => startScan(e.detail));
document.addEventListener('scan-menu', (e) => scanMenu(e.detail));
document.addEventListener('go', (e) => {
  S.from = null;
  if (['applied', 'interview'].includes(e.detail)) { Object.assign(A, { status: e.detail, follow: '', country: '', q: '', view: 'table' }); go('apps'); } else go(e.detail);
});
document.addEventListener('show-job', async (e) => {
  if (!jobById(e.detail)) await load();
  if (S.view !== 'jobs') S.from = S.view;
  reveal(e.detail);
  if ($('#j-q')) $('#j-q').value = F.q;
  go('jobs');
  $(`#j-list .job[data-id="${CSS.escape(e.detail)}"]`)?.scrollIntoView({ block: 'center' });
  $('#j-detail').scrollTop = 0;
});
// Logos that don't load give way to the initials behind them.
document.addEventListener('error', (e) => { if (e.target.matches?.('.logo img')) e.target.remove(); }, true);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeMenu();
  if ($('dialog[open]')) return;
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);
  const box = S.view === 'apps' ? '#a-q' : '#j-q';
  if ((e.ctrlKey || e.metaKey) && /^[1-6]$/.test(e.key)) { e.preventDefault(); S.from = null; go(Object.keys(VIEWS)[e.key - 1]); }
  if (((e.ctrlKey || e.metaKey) && ['f', 'k'].includes(e.key)) || (e.key === '/' && !typing)) { e.preventDefault(); if (!['jobs', 'apps'].includes(S.view)) go('jobs'); $(box).focus(); $(box).select(); }
  if (S.view === 'jobs' && !typing && ['ArrowDown', 'ArrowUp'].includes(e.key) && $('#menu').hidden) { e.preventDefault(); move(e.key === 'ArrowDown' ? 1 : -1); }
});
onChanged(() => { clearTimeout(load.t); load.t = setTimeout(load, 200); });

load().then(() => { go('today'); poll(); });
