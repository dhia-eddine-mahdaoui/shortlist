// Profile and Settings.
import { $, $$, S, ago, api, attempt, badge, confirmBox, copy, esc, icon, plural, toast } from './lib.js';
import { exportJobs, importFile } from './forms.js';

const ASK = 'Use Shortlist to find jobs for me: read my profile, scan LinkedIn, search other job sites and company pages, then score everything new.';
const run = (params) => document.dispatchEvent(new CustomEvent('scan', { detail: params }));
const redraw = () => document.dispatchEvent(new Event('redraw'));
const wireCopy = (el) => $$('[data-copy]', el).forEach((b) => (b.onclick = () => copy(b.dataset.copy)));
const code = (text, full = text) => `<div class="code"><code>${esc(text)}</code><button class="btn small" data-copy="${esc(full)}">Copy</button></div>`;

export function renderProfile() {
  const d = S.data;
  const el = $('#view-profile');
  el.innerHTML = `<header class="head"><h1>Profile</h1><span class="dim">What your assistant knows when it scores jobs</span></header><div class="page narrow">
    <section class="card"><h2>What you’re looking for</h2><p class="hint">Places, salary, sponsorship, deal-breakers. Plain words are fine.</p>
      <textarea class="field" id="p-pref" rows="5" placeholder="London or remote, £70k or more, product companies, needs visa sponsorship">${esc(d.preferences)}</textarea></section>
    <section class="card"><h2>Documents about you</h2><p class="hint">CVs, portfolios, notes. Your assistant reads them once and keeps the summary below.</p>
      ${d.docs.length ? `<ul class="files">${d.docs.map((f) => `<li>${icon('file')}<span>${esc(f.name)}</span><span class="dim">${Math.max(1, Math.round(f.size / 1024))} KB</span><button class="icon-btn" data-rm="${esc(f.name)}" title="Remove">${icon('x')}</button></li>`).join('')}</ul>` : ''}
      <div class="row"><button class="btn" id="p-add">Add files</button><button class="btn" id="p-folder">Open the folder</button></div></section>
    <section class="card"><h2>Summary</h2><p class="hint">Written by your assistant from your documents.${d.summaryAt ? ` Updated ${ago(d.summaryAt)}.` : ''}</p>
      ${d.summary ? `<div class="summary clamp" id="p-sum">${esc(d.summary)}</div><button class="link" id="p-all">Show all</button>` : ''}
      ${d.stale ? `<p class="hint warnt">${d.summary ? 'Your documents changed since this was written.' : 'Nothing written yet.'} Ask your assistant:</p>` : '<p class="hint">To refresh it, ask your assistant:</p>'}${code('Read my documents in Shortlist and update my profile summary.')}</section>
    <section class="card"><h2>LinkedIn searches</h2><p class="hint">Saved searches for the “Scan LinkedIn” button.</p>
      ${d.searches.length ? `<table class="table edit"><thead><tr><th>Keywords</th><th>Location</th><th class="c">Remote</th><th></th></tr></thead><tbody>${d.searches.map((s, i) => `<tr data-i="${i}"><td><input class="field" data-k="keywords" aria-label="Keywords" value="${esc(s.keywords)}"></td><td><input class="field" data-k="location" aria-label="Location" value="${esc(s.location)}" placeholder="Anywhere"></td><td class="c"><input type="checkbox" data-k="remote" aria-label="Remote only"${s.remote ? ' checked' : ''}></td><td class="a"><button class="btn small" data-run="${i}">Scan</button><button class="icon-btn" data-del="${i}" title="Remove">${icon('x')}</button></td></tr>`).join('')}</tbody></table>` : ''}
      <button class="btn" id="p-new">Add a search</button></section></div>`;
  wireCopy(el);
  $('#p-add').onclick = () => attempt(async () => { const n = await api('add_docs'); if (n) toast(`${plural(n, 'file')} added`); });
  $('#p-folder').onclick = () => attempt(() => api('open', { target: 'docs' }));
  $$('[data-rm]', el).forEach((b) => (b.onclick = () => attempt(async () => { await api('remove_doc', { name: b.dataset.rm }); toast('Removed. The file is kept in “removed-documents” in Shortlist’s data folder.'); })));
  const pref = $('#p-pref');
  let t;
  const keep = () => { clearTimeout(t); if (pref.value !== d.preferences) { d.preferences = pref.value; attempt(() => api('set_preferences', { text: pref.value })); } };
  pref.oninput = () => { clearTimeout(t); t = setTimeout(keep, 600); };
  pref.onblur = keep;
  const sum = $('#p-sum');
  if (sum) { if (sum.scrollHeight <= sum.clientHeight + 6) { sum.classList.remove('clamp'); $('#p-all').remove(); } else $('#p-all').onclick = (e) => { e.target.textContent = sum.classList.toggle('clamp') ? 'Show all' : 'Show less'; }; }
  const save = () => attempt(() => api('set_searches', { list: d.searches }));
  $$('tr[data-i]', el).forEach((tr) => $$('[data-k]', tr).forEach((f) => (f.onchange = () => {
    const s = d.searches[+tr.dataset.i];
    s[f.dataset.k] = f.type === 'checkbox' ? f.checked : f.value.trim();
    if (f.dataset.k === 'keywords') s.name = s.keywords;
    save();
  })));
  $$('[data-run]', el).forEach((b) => (b.onclick = () => run({ mode: 'search', ...d.searches[+b.dataset.run] })));
  $$('[data-del]', el).forEach((b) => (b.onclick = () => {
    const [gone] = d.searches.splice(+b.dataset.del, 1);
    save();
    redraw();
    if (gone.keywords) toast('Search removed', { text: 'Undo', run: () => { S.data.searches.push(gone); api('set_searches', { list: S.data.searches }); redraw(); } });
  }));
  $('#p-new').onclick = () => { d.searches.push({ name: '', keywords: '', location: '', remote: false, days: 14 }); renderProfile(); $('tr:last-child [data-k=keywords]', el)?.focus(); };
}

/* ================================================================ settings */

const WHY = { auto: 'Automatic', manual: 'Made by you', old: 'Older copy' };
const why = (r) => WHY[r] || (/^before-\d/.test(r) ? `Before version ${r.slice(7)}` : /^before-/.test(r) ? `Before ${{ restore: 'going back to a copy', removal: 'removing jobs for good', overwrite: 'replacing a file changed elsewhere' }[r.slice(7)] || r.slice(7).replace(/-/g, ' ')}` : r);
const size = (n) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`);
let copies = [];
let allCopies = false;

export async function renderSettings() {
  copies = (await attempt(() => api('list_backups'))) || [];
  if (copies === true) copies = [];
  const d = S.data;
  const st = d.settings;
  const k = d.disk || {};
  const el = $('#view-settings');
  const scroll = $('.page', el)?.scrollTop || 0;
  const cmd = `claude mcp add --transport http --scope user shortlist ${d.mcpUrl}`;
  const toml = `[mcp_servers.shortlist]\nurl = "${d.mcpUrl}"`;
  el.innerHTML = `<header class="head"><h1>Settings</h1><span class="dim">Shortlist ${esc(d.version || '')}</span></header><div class="page narrow">
    <section class="card"><h2>Your data</h2>
      <p class="${k.error || k.warning ? 'hint warnt' : 'hint'}">${k.error ? esc(k.error) : k.warning ? esc(k.warning) : `${plural(d.jobs.length, 'job')}, saved on this computer${k.savedAt ? ` ${ago(k.savedAt)}` : ''}. A copy is made every hour you use Shortlist, and before every update.`}</p>
      <div class="row"><button class="btn primary" id="b-now">Back up now</button><button class="btn" id="b-open">Open the backups folder</button><button class="btn" id="b-data">Open the data folder</button></div>
      <h3>A second place</h3><p class="hint">${st.backup_dir ? `Each backup is also copied to <b>${esc(st.backup_dir)}</b>.` : 'Pick a folder on another drive or in OneDrive, so a broken disk can’t take everything.'}</p>
      <div class="row"><button class="btn" id="b-dir">${st.backup_dir ? 'Change the folder' : 'Choose a folder'}</button>${st.backup_dir ? '<button class="link" id="b-nodir">Stop copying there</button>' : ''}</div>
      <h3>Go back to an earlier copy</h3>${copies.length ? `<table class="table plain"><tbody>${copies.slice(0, allCopies ? 200 : 5).map((b) => `<tr><td>${ago(b.at)}</td><td>${esc(why(b.reason))}</td><td class="num">${size(b.size)}</td><td class="a"><button class="btn small" data-restore="${esc(b.name)}">Restore</button></td></tr>`).join('')}</tbody></table>${copies.length > 5 && !allCopies ? `<button class="link" id="b-all">Show all ${copies.length}</button>` : ''}` : '<p class="hint">No copies yet.</p>'}
      <h3>Move jobs in and out</h3><div class="row"><button class="btn" id="x-in">Import CSV or JSON</button><button class="btn" id="x-csv">Export all as CSV</button><button class="btn" id="x-json">Export all as JSON</button></div></section>

    ${d.trash?.length ? `<section class="card"><div class="sec-h"><h2>Trash <span class="n">${d.trash.length}</span></h2><button class="link" id="t-empty">Empty the trash</button></div><ul class="rows flat">${[...d.trash].reverse().slice(0, 50).map((t) => `<li><div class="r-main"><b>${esc(t.job.title)}</b><span>${esc(t.job.company)}</span></div>${badge(t.job.status)}<span class="dim">${ago(t.at)}</span><button class="btn small" data-back="${esc(t.job.id)}">Put back</button></li>`).join('')}</ul></section>` : ''}

    <section class="card"><h2>Follow-ups</h2><p class="hint">Used when Shortlist writes a follow-up for you.</p><div class="form">
      <label class="f"><span>Your name</span><input class="field" data-s="name" value="${esc(st.name)}"></label>
      <label class="f"><span>Gmail address to send from</span><input class="field" data-s="email" type="email" value="${esc(st.email)}"></label>
      <label class="f"><span>Follow up after (days)</span><input class="field" data-s="follow_days" type="number" min="1" max="90" value="${st.follow_days || 14}"></label></div></section>

    <section class="card"><h2>Look</h2><div class="seg" id="s-theme">${[['', 'Like Windows'], ['light', 'Light'], ['dark', 'Dark']].map(([v, t]) => `<button data-v="${v}" class="${(st.theme || '') === v ? 'on' : ''}">${v === '' && d.os !== 'windows' ? 'Like the system' : t}</button>`).join('')}</div></section>

    <section class="card"><h2>Chrome button</h2><p class="hint">${d.chrome ? '<b class="ok">Connected.</b>' : 'Not connected right now.'} On any job page, click the Shortlist button in Chrome to save it or mark it as applied. It also runs the LinkedIn scans.</p>
      <ol class="steps"><li>Open <a href="#" id="s-chrome">chrome://extensions</a> and turn on <b>Developer mode</b>.</li><li>${d.os === 'macos' ? 'Drag the <a href="#" id="s-ext">chrome-extension folder</a> onto that page.' : 'Click <b>Load unpacked</b> and pick <a href="#" id="s-ext">this folder</a>.'} Already there? Click its reload arrow once.</li><li>Pin Shortlist with the puzzle icon next to the address bar.</li></ol>${code(d.extDir)}
      <label class="f inline"><span>New jobs per LinkedIn scan</span><input class="field tiny" id="s-limit" type="number" min="1" max="100" value="${d.scanLimit}"></label></section>

    <section class="card"><h2>AI assistant</h2><p class="hint">Claude Code or Codex can add jobs, score them, check whether you already applied and list your follow-ups. Your data stays on this computer until your assistant reads it.</p>
      <div class="row"><button class="btn" data-ai="claude">Add to Claude Code</button><button class="btn" data-ai="codex">Add to Codex</button></div>
      <details><summary>Set it up yourself</summary><p class="hint">Claude Code</p>${code(cmd)}<p class="hint">Codex, in ~/.codex/config.toml</p>${code(toml)}</details>
      <p class="hint">Then ask it:</p>${code(ASK)}</section></div>`;
  $('.page', el).scrollTop = scroll;
  wireCopy(el);
  const on = (s, f) => { const b = $(s, el); if (b) b.onclick = (e) => { e.preventDefault(); f(b); }; };
  const set = (p) => { Object.assign(st, p); return attempt(() => api('set_settings', { settings: st })); };
  on('#b-now', () => attempt(async () => { await api('backup_now'); toast('Backed up'); renderSettings(); }));
  on('#b-open', () => attempt(() => api('open', { target: 'backups' })));
  on('#b-data', () => attempt(() => api('open', { target: 'data' })));
  on('#b-dir', () => attempt(async () => { const p = await api('pick_backup_dir'); if (p) toast(`Backups are also copied to ${p}`); }));
  on('#b-nodir', async () => { await set({ backup_dir: '' }); renderSettings(); });
  on('#b-all', () => { allCopies = true; renderSettings(); });
  $$('[data-restore]', el).forEach((b) => (b.onclick = async () => {
    const c = copies.find((x) => x.name === b.dataset.restore);
    if (!(await confirmBox('Go back to this copy?', `Your jobs will be as they were ${ago(c.at)}. What you have now is backed up first, so you can undo this.`, 'Restore'))) return;
    const n = await attempt(() => api('restore_backup', { name: c.name }));
    if (n) toast(`Restored ${plural(n, 'job')}`);
  }));
  on('#x-in', importFile);
  on('#x-csv', () => exportJobs(S.data.jobs, 'csv'));
  on('#x-json', () => exportJobs(S.data.jobs, 'json'));
  $$('[data-back]', el).forEach((b) => (b.onclick = () => attempt(async () => { await api('restore_jobs', { ids: [b.dataset.back] }); toast('Put back'); })));
  on('#t-empty', async () => { if (await confirmBox('Empty the trash?', `${plural(d.trash.length, 'job')} will be removed. A backup is made first.`, 'Empty the trash', true)) attempt(() => api('empty_trash')); });
  $$('[data-s]', el).forEach((f) => (f.onchange = () => set({ [f.dataset.s]: f.type === 'number' ? Math.max(1, Math.min(90, +f.value || 14)) : f.value.trim() })));
  $$('#s-theme button').forEach((b) => (b.onclick = async () => { await set({ theme: b.dataset.v }); document.documentElement.dataset.theme = b.dataset.v; localStorage.setItem('theme', b.dataset.v); renderSettings(); }));
  $('#s-limit').onchange = (e) => attempt(() => api('set_scan_limit', { limit: Math.max(1, Math.min(100, +e.target.value || 30)) }));
  on('#s-ext', () => attempt(() => api('open', { target: 'extension' })));
  on('#s-chrome', async () => { await copy('chrome://extensions'); toast('Address copied. If Chrome didn’t open the page, paste it in the address bar.'); attempt(() => api('open', { target: 'chrome-extensions' })); });
  $$('[data-ai]', el).forEach((b) => (b.onclick = async () => { b.disabled = true; const m = await attempt(() => api('connect_ai', { kind: b.dataset.ai })); if (m) toast(m); b.disabled = false; }));
}
