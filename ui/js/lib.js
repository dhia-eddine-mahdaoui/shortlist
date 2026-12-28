// Shared helpers: talking to the app, dates, and what can be worked out about a job.

const T = window.__TAURI__;
export const inApp = !!T;
export const api = (cmd, args = {}) => (T ? T.core.invoke(cmd, args) : import('./mock.js').then((m) => m.mock(cmd, args)));
export const onChanged = (fn) => (T ? T.event.listen('changed', fn) : document.addEventListener('mock-changed', fn));

export const STATUS = [
  ['new', 'New'], ['saved', 'Saved'], ['applying', 'Applying'], ['applied', 'Applied'],
  ['interview', 'Interview'], ['offer', 'Offer'], ['rejected', 'Rejected'], ['archived', 'Archived'],
];
export const STATUS_NAME = Object.fromEntries(STATUS);
export const OPEN = ['applied', 'interview'];
export const SENT = ['applied', 'interview', 'offer', 'rejected'];
export const CHANNEL = { email: 'Email', form: 'Form', linkedin: 'LinkedIn', referral: 'Referral' };
export const EVENT = { status: 'Status', followup: 'Follow-up sent', email: 'Email', call: 'Call', interview: 'Interview', note: 'Note' };

export const S = {
  data: { jobs: [], searches: [], docs: [], settings: {}, trash: [], disk: {} },
  view: 'today',
  sel: null,
};

export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const jobById = (id) => S.data.jobs.find((j) => j.id === id);
export const plural = (n, one, many = one + 's') => `${n.toLocaleString()} ${n === 1 ? one : many}`;

const ICONS = {
  today: 'M8 2v3m8-3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm4 9 2 2 4-4',
  jobs: 'M4 6h16M4 12h16M4 18h10',
  apps: 'M4 12 20 4l-5 16-3.5-6.5L4 12Zm7.5 1.5L20 4',
  insights: 'M5 20V11m7 9V4m7 16v-6',
  profile: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-8 8c.6-3.6 3.8-5.5 8-5.5s7.4 1.9 8 5.5',
  settings: 'M4 7h9m5 0h2M4 17h2m5 0h9M15.5 4.5v5M8.5 14.5v5',
  search: 'm20 20-4.5-4.5M11 17a6 6 0 1 0 0-12 6 6 0 0 0 0 12Z',
  star: 'm12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9L3.5 9.7l5.9-.8L12 3.5Z',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  open: 'M14 4h6v6m0-6-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
  x: 'm6 6 12 12M18 6 6 18',
  plus: 'M12 5v14M5 12h14',
  down: 'm7 10 5 5 5-5',
  mail: 'M4 6h16v12H4V6Zm0 .5 8 6.5 8-6.5',
  warn: 'M12 9v4m0 3.5h.01M12 4 2.8 19.5h18.4L12 4Z',
  shield: 'M12 3.5 5 6v5.5c0 4.2 2.9 7.3 7 9 4.1-1.7 7-4.8 7-9V6l-7-2.5Zm-3 8.3 2.2 2.2L15.2 10',
  file: 'M7 3.5h7l4 4V20a.5.5 0 0 1-.5.5h-10.5a.5.5 0 0 1-.5-.5V4a.5.5 0 0 1 .5-.5ZM14 3.5V8h4',
};
export const icon = (name) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`;

/* ---------------------------------------------------------------- messages */

export function toast(msg, action) {
  const t = $('#toast');
  t.innerHTML = `<span>${esc(msg)}</span>${action ? `<button class="link">${esc(action.text)}</button>` : ''}`;
  if (action) $('button', t).onclick = () => { t.hidden = true; action.run(); };
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), action ? 8000 : 3800);
}

/** Runs something that can fail and shows why. Returns undefined on failure. */
export async function attempt(fn) {
  try { return (await fn()) ?? true; } catch (e) { toast(String(e?.message || e)); return undefined; }
}

export async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Copied'); } catch { toast('Couldn’t copy'); }
}

/* ---------------------------------------------------------------- dates */

const pad = (n) => String(n).padStart(2, '0');
export const isoDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const today = () => isoDay(new Date());
export const addDays = (n, from = new Date()) => { const d = new Date(from); d.setDate(d.getDate() + n); return isoDay(d); };
export const parseDay = (s) => { const [y, m, d] = s.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };
export const daysUntil = (s) => Math.round((parseDay(s) - parseDay(today())) / 86400000);

export function dayName(s) {
  if (!s) return '';
  const n = daysUntil(s);
  const time = s.length > 10 ? `, ${s.slice(11)}` : '';
  if (n === 0) return `Today${time}`;
  if (n === 1) return `Tomorrow${time}`;
  if (n === -1) return `Yesterday${time}`;
  const d = parseDay(s);
  const sameYear = d.getFullYear() === new Date().getFullYear() || Math.abs(n) < 200;
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) }) + time;
}
export const shortDate = (secs) => (secs ? new Date(secs * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

export function ago(secs) {
  if (!secs) return '';
  const d = Date.now() / 1000 - secs;
  if (d < 90) return 'just now';
  if (d < 3600) return `${Math.round(d / 60)} min ago`;
  if (d < 86400) return `${Math.round(d / 3600)} h ago`;
  if (d < 86400 * 45) return plural(Math.round(d / 86400), 'day') + ' ago';
  return shortDate(secs);
}

export function money(n, cur) {
  if (n == null) return '';
  const sym = { GBP: '£', USD: '$', EUR: '€', TRY: '₺', CAD: 'CA$', AUD: 'A$' }[cur] || '';
  const v = n >= 1000 ? `${Math.round(n / 1000)}k` : String(Math.round(n));
  return sym ? sym + v : `${v}${cur ? ' ' + cur : ''}`;
}

/* ---------------------------------------------------------------- what a job tells us */

const SITES = [
  [/linkedin\.com$/, 'LinkedIn'], [/indeed\.[a-z.]+$/, 'Indeed'], [/ashbyhq\.com$/, 'Ashby'], [/greenhouse\.io$/, 'Greenhouse'],
  [/lever\.co$/, 'Lever'], [/smartrecruiters\.com$/, 'SmartRecruiters'], [/workable\.com$/, 'Workable'], [/teamtailor\.com$/, 'Teamtailor'],
  [/myworkdayjobs\.com$/, 'Workday'], [/jobbank\.gc\.ca$/, 'Job Bank'], [/jobs\.ac\.uk$/, 'jobs.ac.uk'], [/welcometothejungle\.com$/, 'Welcome to the Jungle'],
  [/francetravail\.fr$/, 'France Travail'], [/glassdoor\.[a-z.]+$/, 'Glassdoor'], [/personio\.(com|de)$/, 'Personio'], [/recruitee\.com$/, 'Recruitee'],
  [/pinpointhq\.com$/, 'Pinpoint'], [/bamboohr\.com$/, 'BambooHR'], [/icims\.com$/, 'iCIMS'], [/ycombinator\.com$/, 'Y Combinator'],
  [/wellfound\.com$/, 'Wellfound'], [/reed\.co\.uk$/, 'Reed'], [/totaljobs\.com$/, 'Totaljobs'], [/visasponsor\.jobs$/, 'VisaSponsor.jobs'],
];
export function site(j) {
  let host;
  try { host = new URL(j.url).hostname.replace(/^www\./, ''); } catch { return 'No link'; }
  return (SITES.find(([re]) => re.test(host)) || [0, 'Company site'])[1];
}

const COUNTRIES = [
  ['United Kingdom', /united kingdom|\buk\b|england|scotland|wales|northern ireland|london|manchester|edinburgh|glasgow|bristol|cambridge\b|leeds|birmingham|oxford|belfast|yorkshire|liverpool|salford|guildford|cheltenham|hounslow|\bgb\b/i],
  ['Canada', /canada|ontario|qu[ée]bec|toronto|montr[ée]al|vancouver|ottawa|calgary|edmonton|mississauga|saskatchewan|\b(on|qc|bc|ab|nb|ns|mb|sk)\b(?=$|,|\s*\))/i],
  ['France', /france|\bparis\b|lyon|toulouse|lille|nantes|bordeaux|montpellier|rennes|\bfr\b/i],
  ['Germany', /germany|deutschland|berlin|munich|m[üu]nchen|hamburg|frankfurt|cologne|d[üu]sseldorf|\bde\b/i],
  ['Netherlands', /netherlands|amsterdam|rotterdam|utrecht|eindhoven|the hague|\bnl\b/i],
  ['Ireland', /ireland|dublin|galway|\bcork\b|limerick/i],
  ['Spain', /spain|madrid|barcelona|valencia|\bes\b/i],
  ['Türkiye', /t[üu]rkiye|turkey|istanbul|i̇stanbul|ankara|izmir|kocaeli/i],
  ['United Arab Emirates', /emirates|\buae\b|dubai|abu dhabi|\bae\b/i],
  ['United States', /united states|\busa?\b|new york|san francisco|seattle|austin|boston|, (ca|ny|wa|tx|ma)\b/i],
  ['Belgium', /belgium|brussels|ghent|antwerp/i], ['Italy', /italy|milan|rome\b/i], ['Poland', /poland|warsaw|krak[óo]w|wroc[łl]aw/i],
  ['Portugal', /portugal|lisbon|porto\b/i], ['Denmark', /denmark|copenhagen/i], ['Sweden', /sweden|stockholm/i],
  ['Switzerland', /switzerland|z[üu]rich|geneva|lausanne/i], ['Austria', /austria|vienna/i], ['Luxembourg', /luxembourg/i],
  ['Norway', /norway|oslo/i], ['Finland', /finland|helsinki/i], ['Qatar', /qatar|doha/i], ['Saudi Arabia', /saudi|riyadh/i], ['Australia', /australia|sydney|melbourne/i],
  ...['Croatia', 'Lithuania', 'Latvia', 'Estonia', 'Bulgaria', 'Romania', 'Hungary', 'Greece', 'Czechia', 'Ukraine', 'Jordan', 'Albania', 'Malta', 'Cyprus', 'Tunisia', 'Morocco', 'India', 'Singapore', 'Japan'].map((c) => [c, new RegExp(`\\b${c}\\b`, 'i')]),
  ['Europe', /europe|emea|\beu\b/i], ['Anywhere', /anywhere|worldwide|global/i],
];
const memo = new Map();
export function country(j) {
  const k = j.location || '';
  if (!memo.has(k)) {
    // The end of "City, Region, Country" says the most, so try that first.
    const parts = k.split(/[·,|/]/).map((s) => s.trim()).filter(Boolean).reverse();
    let hit = '';
    for (const p of parts) { hit = (COUNTRIES.slice(0, -2).find(([, re]) => re.test(p)) || [])[0]; if (hit) break; }
    memo.set(k, hit || (COUNTRIES.find(([, re]) => re.test(k)) || ['Not stated'])[0]);
  }
  return memo.get(k);
}

export function workplace(j) {
  const w = `${j.workplace} ${j.location}`.toLowerCase();
  if (/hybrid/.test(w)) return 'Hybrid';
  if (/on-?\s?site/.test(w)) return 'On-site';
  if (/remote/.test(w)) return 'Remote';
  return '';
}
export const place = (j) => [...new Set((j.location || '').split(' · ').map((s) => s.trim()).filter(Boolean))].join(' · ');

const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** Other saved jobs at the same company that matter before applying. */
export function related(j) {
  const c = norm(j.company);
  if (!c) return [];
  const t = norm(j.title);
  return S.data.jobs.filter((x) => x.id !== j.id && norm(x.company) === c && (['applying', ...SENT].includes(x.status) || norm(x.title) === t));
}
export const lastEvent = (j, kind) => (j.events || []).filter((e) => e.kind === kind).sort((a, b) => b.at - a.at)[0];
export const needsFollowUp = (j) => !!j.follow_up && OPEN.includes(j.status);
/** Applied to and then answered, whatever the answer. */
export const heardBack = (j) => ['interview', 'offer'].includes(j.status) || (j.status === 'rejected' && j.applied_at > 0);
export const wasSent = (j) => OPEN.includes(j.status) || j.status === 'offer' || j.applied_at > 0;

export function matches(j, q) {
  if (!q) return true;
  const hay = `${j.title} ${j.company} ${j.location} ${country(j)} ${site(j)} ${j.contact_name || ''} ${j.contact_email || ''} ${(j.tags || []).map((t) => '#' + t).join(' ')} ${j.notes} ${j.description}`.toLowerCase();
  return q.toLowerCase().trim().split(/\s+/).every((w) => hay.includes(w));
}

/* ---------------------------------------------------------------- changing jobs */

export async function patch(id, p) {
  const ok = await attempt(() => api('update_job', { id, patch: p }));
  const j = jobById(id);
  if (ok && j) {
    const now = Math.floor(Date.now() / 1000);
    for (const [k, v] of Object.entries(p)) {
      if (k === 'event') j.events = [...(j.events || []), { at: now, ...v }];
      else if (k === 'remove_event') j.events = (j.events || []).filter((e) => e.at !== v || e.kind === 'status');
      else if (k === 'applied_at') j.applied_at = v ? Math.floor(parseDay(v) / 1000) + 43200 : 0;
      else if (!['notes_was', 'clearScore'].includes(k)) j[k] = v;
    }
    if (p.status === 'applied' && !j.applied_at) j.applied_at = now;
    j.updated_at = now;
  }
  return !!ok;
}

/** Sets a job to Applied and plans the follow-up in one go. */
export const markApplied = (j) => patch(j.id, { status: 'applied', ...(j.follow_up ? {} : { follow_up: addDays(S.data.settings.follow_days || 14) }) });

export async function setStatus(j, status) {
  const was = { status: j.status, follow_up: j.follow_up || '', ...(j.applied_at ? {} : { applied_at: '' }) };
  const ok = status === 'applied' ? await markApplied(j) : await patch(j.id, { status });
  if (ok) {
    toast(status === 'applied' ? `Applied. Follow up ${dayName(j.follow_up)}.` : `Moved to ${STATUS_NAME[status]}`, { text: 'Undo', run: async () => { await patch(j.id, was); document.dispatchEvent(new Event('redraw')); } });
  }
  return ok;
}

/* ---------------------------------------------------------------- small pieces */

export function logo(j, cls = '') {
  const name = j.company || j.title || '?';
  const initials = (name.match(/[\p{L}\p{N}]+/gu) || ['?']).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `<span class="logo ${cls}" style="--h:${200 + (h % 90)}">${esc(initials)}${/^https:\/\//.test(j.logo || '') ? `<img src="${esc(j.logo)}" alt="" loading="lazy">` : ''}</span>`;
}
export const badge = (st) => `<span class="st st-${esc(st)}">${esc(STATUS_NAME[st] || st)}</span>`;
export const score = (j) => (j.score == null ? '' : `<span class="score${j.score >= 75 ? ' hi' : ''}" title="Match, scored by your assistant">${j.score}</span>`);
export function due(j) {
  if (!needsFollowUp(j)) return '';
  const n = daysUntil(j.follow_up);
  return `<span class="due${n < 0 ? ' late' : n === 0 ? ' now' : ''}">${n < 0 ? `${plural(-n, 'day')} late` : dayName(j.follow_up)}</span>`;
}

/* ---------------------------------------------------------------- menus and dialogs */

export function openMenu(anchor, items, alignRight = false) {
  const m = $('#menu');
  m.innerHTML = '';
  for (const it of items.filter(Boolean)) {
    if (it.sep) { m.appendChild(document.createElement('hr')); continue; }
    if (it.label) { const l = document.createElement('div'); l.className = 'label'; l.textContent = it.label; m.appendChild(l); continue; }
    if (it.node) { m.appendChild(it.node); continue; }
    const b = document.createElement('button');
    b.className = 'item' + (it.danger ? ' danger' : '');
    b.innerHTML = `<span class="tick">${it.on ? '✓' : ''}</span><span>${esc(it.text)}</span>${it.n != null ? `<em>${it.n}</em>` : ''}`;
    b.onclick = () => { closeMenu(); it.run(); };
    m.appendChild(b);
  }
  m.hidden = false;
  const r = anchor.getBoundingClientRect();
  m.style.maxHeight = Math.max(180, innerHeight - r.bottom - 20) + 'px';
  const w = m.offsetWidth;
  m.style.left = Math.max(8, Math.min(alignRight ? r.right - w : r.left, innerWidth - w - 8)) + 'px';
  m.style.top = r.bottom + 6 + 'px';
  setTimeout(() => document.addEventListener('mousedown', outside), 0);
  m.querySelector('input, button')?.focus({ preventScroll: true });
}
const outside = (e) => { if (!$('#menu').contains(e.target)) closeMenu(); };
export function closeMenu() { $('#menu').hidden = true; document.removeEventListener('mousedown', outside); }

/** Opens a dialog. `body` gets the dialog element back to wire up its fields. */
export function dialog(html, wire) {
  const d = document.createElement('dialog');
  d.innerHTML = html;
  document.body.appendChild(d);
  d.addEventListener('close', () => { d.remove(); document.dispatchEvent(new Event('redraw')); });
  $$('[data-close]', d).forEach((b) => (b.onclick = () => d.close()));
  d.showModal();
  wire(d);
  return d;
}

export function confirmBox(title, text, yes, danger = false) {
  return new Promise((done) => {
    let ok = false;
    const d = dialog(`<h2>${esc(title)}</h2><p>${esc(text)}</p><footer><button class="btn" data-close>Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" id="yes">${esc(yes)}</button></footer>`, (el) => {
      $('#yes', el).onclick = () => { ok = true; el.close(); };
    });
    d.addEventListener('close', () => done(ok));
  });
}
