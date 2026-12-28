// Made-up data for looking at the interface in a browser. The app itself never loads this.
const now = Math.floor(Date.now() / 1000);
const day = (n) => { const d = new Date(Date.now() + n * 86400000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const base = { url: '', location: '', workplace: '', salary: '', salary_min: null, salary_max: null, currency: '', posted: '', employment: 'Full-time', seniority: '', source: 'Added from Chrome', details: true, status: 'new', starred: false, notes: '', score: null, fit: '', strengths: [], gaps: [], description: '', tags: [], events: [], applied_at: 0, follow_up: '', interview_at: '', deadline: '', channel: '', contact_name: '', contact_email: '', contact_link: '', cv: '' };
const jobs = [
  { id: '1', url: 'https://www.linkedin.com/jobs/view/4012345678/', title: 'Full Stack Product Engineer', company: 'Northwind Learning', location: 'London, England', workplace: 'On-site', salary: '£70K - £100K', salary_max: 100000, currency: 'GBP', score: 86, fit: 'Strong overlap with TypeScript and Node, and you’ve shipped tools for schools.', strengths: [{ kind: 'build', text: 'Wants a timetable planner teachers edit together', action: 'Build a small shared timetable and link it' }, { kind: 'domain', text: 'Work with schools', action: 'Lead with the school portal you built' }], gaps: ['Postgres at scale'], description: '## About the role\nWe build software for schools.\n## What you’ll do\n- Build a timetable planner\n- Own features end to end', deadline: day(6), found_at: now - 7200 },
  { id: '2', url: 'https://jobs.ashbyhq.com/circuit/123', title: 'Software Engineer, Applied AI', company: 'Circuit Labs', location: 'Paris, France', status: 'applied', applied_at: now - 16 * 86400, follow_up: day(-2), contact_name: 'Claire', contact_email: 'claire@example.com', channel: 'email', tags: ['france'], score: 72, starred: true, notes: 'Sent the French CV.', events: [{ at: now - 16 * 86400, kind: 'status', text: 'applied' }], found_at: now - 20 * 86400, description: 'AI tools for electronics design.' },
  { id: '3', url: 'https://jobs.lever.co/circuit/77', title: 'Backend Engineer', company: 'Circuit Labs', location: 'Remote, France', status: 'interview', applied_at: now - 30 * 86400, interview_at: day(2) + 'T14:30', channel: 'form', events: [{ at: now - 30 * 86400, kind: 'status', text: 'applied' }, { at: now - 9 * 86400, kind: 'status', text: 'interview' }], found_at: now - 32 * 86400 },
  { id: '4', url: 'https://quantumloop.example/careers/9', title: 'Voice Agent Engineer', company: 'QuantumLoop', location: 'Toronto, ON', workplace: 'Hybrid', status: 'rejected', applied_at: now - 40 * 86400, events: [{ at: now - 21 * 86400, kind: 'status', text: 'rejected' }], found_at: now - 50 * 86400 },
].map((j) => ({ ...base, updated_at: now, ...j }));
const db = {
  jobs, searches: [{ name: 'ai engineer', keywords: 'ai engineer', location: 'London', remote: false, days: 14 }], docs: [{ name: 'cv.pdf', size: 120000, modified: now }], trash: [],
  settings: { name: 'Sam Rivera', email: 'sam@example.com', follow_days: 14, theme: '', backup_dir: '' }, disk: { savedAt: now - 60 }, lastBackup: now - 1800, version: 'preview',
  summary: 'Full stack engineer.', summaryAt: now - 86400, stale: false, preferences: 'London, Paris or remote.', scanLimit: 30, chrome: true, scan: null, os: 'windows', mcpUrl: 'http://127.0.0.1:12731/mcp',
  dataDir: 'C:\\Users\\you\\AppData\\Roaming\\Shortlist', extDir: 'C:\\Users\\you\\AppData\\Roaming\\Shortlist\\chrome-extension',
};
// preview.json, if someone puts one next to index.html, replaces the made-up jobs.
const ready = fetch('preview.json').then((r) => (r.ok ? r.json() : null)).then((v) => v && Object.assign(db, { jobs: v.jobs, summary: v.summary, preferences: v.preferences, searches: v.searches, settings: { ...db.settings, ...v.settings } })).catch(() => {});
const find = (id) => db.jobs.find((j) => j.id === id);

export async function mock(cmd, a) {
  await ready;
  const f = {
    get_state: () => structuredClone(db),
    get_status: () => ({ chrome: db.chrome, scan: db.scan }),
    update_job: () => { const { event, ...p } = a.patch; const j = find(a.id); if (p.status && p.status !== j.status) j.events = [...(j.events || []), { at: now, kind: 'status', text: p.status }]; if (event) j.events = [...(j.events || []), { at: now, ...event }]; if (p.status === 'applied' && !j.applied_at) p.applied_at = new Date().toISOString(); if ('applied_at' in p) p.applied_at = p.applied_at ? Date.parse(p.applied_at) / 1000 : 0; Object.assign(j, p); },
    update_jobs: () => { a.ids.forEach((id) => { const { add_tags, ...p } = a.patch; const j = find(id); Object.assign(j, p); if (add_tags) j.tags = [...new Set([...(j.tags || []), ...add_tags])]; }); return a.ids.length; },
    edit_job: () => Object.assign(find(a.id), a.fields),
    add_job: () => { const id = String(Date.now()); db.jobs.push({ ...base, found_at: now, updated_at: now, id, ...a.job }); return { id, isNew: true, similar: [] }; },
    delete_jobs: () => { db.trash.push(...db.jobs.filter((j) => a.ids.includes(j.id)).map((job) => ({ at: now, job }))); db.jobs = db.jobs.filter((j) => !a.ids.includes(j.id)); },
    restore_jobs: () => { db.jobs.push(...db.trash.filter((t) => a.ids.includes(t.job.id)).map((t) => t.job)); db.trash = db.trash.filter((t) => !a.ids.includes(t.job.id)); },
    empty_trash: () => { db.trash = []; },
    set_settings: () => { db.settings = a.settings; }, set_searches: () => { db.searches = a.list; }, set_preferences: () => { db.preferences = a.text; },
    list_backups: () => [['auto', 1800], ['before-0.2.0', 90000], ['old', 900000]].map(([reason, s], i) => ({ name: 'b' + i, at: now - s, size: 3900000, reason })),
    start_scan: () => (db.scan = { id: 1, label: 'LinkedIn', state: 'running', message: 'Reading job 3 of 30', done: 3, total: 30, added: 2 }),
    cancel_scan: () => { db.scan.state = 'cancelled'; },
  }[cmd];
  const out = f ? f() : '';
  if (!/^(get|list)_/.test(cmd)) setTimeout(() => document.dispatchEvent(new Event('mock-changed')), 50);
  return out;
}
