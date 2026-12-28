// Dialogs: add or edit a job, write a follow-up, import a file.
import { $, $$, S, STATUS, addDays, api, attempt, copy, country, dayName, dialog, esc, icon, lastEvent, parseDay, patch, plural, shortDate, toast, today, badge, jobById } from './lib.js';

const field = (name, label, value = '', extra = '') => `<label class="f"><span>${label}</span><input class="field" name="${name}" value="${esc(value)}" ${extra}></label>`;

export function jobForm(j) {
  dialog(`<h2>${j ? 'Edit details' : 'Add a job'}</h2>${j ? '' : '<p>Paste the link first: Shortlist tells you if you already have it.</p>'}<form method="dialog" class="form">
      ${field('url', 'Link', j?.url, 'placeholder="https://" class="wide"')}<div class="wide" id="known"></div>
      ${field('title', 'Job title', j?.title, 'required')}${field('company', 'Company', j?.company)}
      ${field('location', 'Location', j?.location, 'placeholder="City, country"')}${field('salary', 'Salary', j?.salary, 'placeholder="€40,000 - €45,000"')}
      ${j ? '' : `<label class="f"><span>Status</span><select class="field" name="status">${STATUS.map(([k, t]) => `<option value="${k}"${k === 'saved' ? ' selected' : ''}>${t}</option>`).join('')}</select></label>${field('deadline', 'Closes', '', 'type="date"')}`}
      <label class="f wide"><span>Description</span><textarea class="field" name="description" rows="7" placeholder="Paste the advert so your assistant can score it">${esc(j?.description)}</textarea></label>
      <footer class="wide"><button class="btn" type="button" data-close>Cancel</button><button class="btn primary">${j ? 'Save' : 'Add job'}</button></footer></form>`, (d) => {
    const form = $('form', d);
    if (!j) {
      form.url.oninput = async () => {
        const url = form.url.value.trim();
        const hit = /^https?:\/\//.test(url) && S.data.jobs.find((x) => x.url && x.url.split('?')[0].replace(/\/$/, '') === url.split('?')[0].replace(/\/$/, '') && (!/[?&](jk|gh_jid|id)=/.test(url) || x.url === url));
        $('#known', d).innerHTML = hit ? `<div class="flag">${icon('warn')}<div>You already have this one: <b>${esc(hit.title)}</b> at ${esc(hit.company)} ${badge(hit.status)}</div></div>` : '';
      };
    }
    form.onsubmit = async (e) => {
      e.preventDefault();
      const v = Object.fromEntries([...new FormData(form)].map(([k, x]) => [k, x.trim()]));
      if (j) {
        if (await attempt(() => api('edit_job', { id: j.id, fields: v }))) { d.close(); toast('Saved'); }
        return;
      }
      if (v.status === 'applied') v.follow_up = addDays(S.data.settings.follow_days || 14);
      if (!v.deadline) delete v.deadline;
      const r = await attempt(() => api('add_job', { job: v }));
      if (!r) return;
      S.sel = r.id;
      d.close();
      toast(!r.isNew ? 'You already had this job, so it was updated.' : r.similar?.length ? `Added. You already have ${plural(r.similar.length, 'other job')} at ${v.company}.` : 'Added');
      document.dispatchEvent(new CustomEvent('show-job', { detail: r.id }));
    };
    (j ? form.title : form.url).focus();
  });
}

/* ---------------------------------------------------------------- follow-ups */

const french = (j) => country(j) === 'France' || /qu[ée]bec|, qc|\bqc\b|montr[ée]al/i.test(j.location);

function draft(j, lang) {
  const me = S.data.settings.name || '';
  const first = (j.contact_name || '').trim();
  const again = !!lastEvent(j, 'followup');
  const on = j.applied_at ? new Date(j.applied_at * 1000) : null;
  if (lang === 'fr') {
    const d = on ? ` le ${on.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}` : '';
    return {
      subject: `Suite à ma candidature : ${j.title}`,
      body: `Bonjour${first ? ` ${first}` : ''},\n\nJ'ai envoyé ma candidature pour le poste « ${j.title} »${d}, et il m'intéresse toujours. ${again ? 'Avez-vous eu le temps de l\'examiner ?' : 'Pouvez-vous me dire où en est le recrutement, ou si vous avez besoin d\'autres informations ?'}\n\nMerci pour votre temps,\n${me}`,
    };
  }
  const d = on ? ` on ${on.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}` : '';
  return {
    subject: `Following up on my application: ${j.title}`,
    body: `Hello${first ? ` ${first}` : ''},\n\nI applied for the ${j.title} role${d} and I'm still interested. ${again ? 'Have you had a chance to look at it?' : 'Could you tell me where things stand, or whether you need anything else from me?'}\n\nThank you for your time,\n${me}`,
  };
}

const gmail = (query, hash = '') => `https://mail.google.com/mail/?${new URLSearchParams({ ...(S.data.settings.email ? { authuser: S.data.settings.email } : {}), ...query })}${hash}`;

export function followUpBox(j) {
  let lang = french(j) ? 'fr' : 'en';
  const sent = (j.events || []).filter((e) => e.kind === 'followup');
  dialog(`<h2>Follow up with ${esc(j.company || 'them')}</h2>
    <p>${j.applied_at ? `You applied on ${shortDate(j.applied_at)}.` : ''} ${sent.length ? `You’ve followed up ${sent.length === 1 ? 'once' : `${sent.length} times`}, last on ${shortDate(lastEvent(j, 'followup').at)}.` : ''}</p>
    <form method="dialog" class="form">
      <label class="f"><span>To</span><input class="field" name="to" type="email" value="${esc(j.contact_email)}" placeholder="name@company.com"></label>
      <div class="f"><span>Language</span><div class="seg"><button type="button" data-l="en">English</button><button type="button" data-l="fr">Français</button></div></div>
      <label class="f wide"><span>Subject</span><input class="field" name="subject"></label>
      <label class="f wide"><span>Message</span><textarea class="field" name="body" rows="10"></textarea></label>
      ${j.contact_email ? '' : `<p class="hint wide">No contact yet. <a href="#" id="people">Look for a recruiter at ${esc(j.company)} on LinkedIn</a>, then put their address here.</p>`}
      <div class="wide row"><button type="button" class="btn primary" id="gm">Open in Gmail</button>${j.contact_email ? '<button type="button" class="btn" id="thread">Find my earlier email</button>' : ''}<button type="button" class="btn" id="cp">Copy the message</button></div>
      <footer class="wide split-foot"><label class="f inline"><span>Follow up again</span><select class="field" name="next"><option value="">No</option>${[7, 14, 21].map((n) => `<option value="${addDays(n)}"${n === 14 && !sent.length ? ' selected' : ''}>${dayName(addDays(n))}</option>`).join('')}</select></label>
        <button type="button" class="btn" data-close>Close</button><button class="btn" id="done">I sent it</button></footer></form>`, (d) => {
    const f = $('form', d);
    let touched = false;
    const fillIn = () => {
      const t = draft(j, lang);
      f.subject.value = t.subject;
      f.body.value = t.body;
      touched = false;
      $$('[data-l]', d).forEach((b) => b.classList.toggle('on', b.dataset.l === lang));
    };
    fillIn();
    f.body.oninput = () => (touched = true);
    $$('[data-l]', d).forEach((b) => (b.onclick = () => { if (touched && b.dataset.l !== lang && !confirm('Replace what you wrote?')) return; lang = b.dataset.l; fillIn(); }));
    const keepEmail = () => (f.to.value.trim() && f.to.value.trim() !== j.contact_email ? patch(j.id, { contact_email: f.to.value.trim() }) : true);
    $('#gm', d).onclick = async () => { await keepEmail(); attempt(() => api('open', { target: gmail({ view: 'cm', fs: '1', to: f.to.value.trim(), su: f.subject.value, body: f.body.value }) })); };
    $('#cp', d).onclick = () => copy(f.body.value);
    const thread = $('#thread', d);
    if (thread) thread.onclick = () => attempt(() => api('open', { target: gmail({}, `#search/${encodeURIComponent(`to:${j.contact_email}`)}`) }));
    const people = $('#people', d);
    if (people) people.onclick = (e) => { e.preventDefault(); attempt(() => api('open', { target: `https://www.linkedin.com/search/results/people/?${new URLSearchParams({ keywords: `${j.company} recruiter` })}` })); };
    f.onsubmit = async (e) => {
      e.preventDefault();
      await keepEmail();
      if (await patch(j.id, { event: { kind: 'followup', text: f.to.value.trim() }, follow_up: f.next.value })) {
        d.close();
        toast(f.next.value ? `Noted. Next one ${dayName(f.next.value)}.` : 'Noted. No more follow-ups planned.');
      }
    };
  });
}

/* ---------------------------------------------------------------- import and export */

export function parseCsv(text) {
  const first = text.slice(0, text.indexOf('\n') + 1 || undefined);
  const sep = [',', ';', '\t'].map((c) => [c, first.split(c).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let cell = '';
  let line = [];
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === sep) { line.push(cell); cell = ''; } else if (c === '\n') { line.push(cell); rows.push(line); line = []; cell = ''; } else if (c !== '\r') cell += c;
  }
  if (cell || line.length) { line.push(cell); rows.push(line); }
  return rows.filter((r) => r.some((x) => x.trim()));
}

const NAMES = {
  title: ['title', 'jobtitle', 'position', 'role', 'job', 'poste', 'intitule'], company: ['company', 'employer', 'organisation', 'organization', 'entreprise', 'societe'],
  url: ['url', 'link', 'joburl', 'lien', 'advert'], location: ['location', 'city', 'place', 'lieu', 'ville'], salary: ['salary', 'pay', 'compensation', 'salaire'],
  status: ['status', 'stage', 'statut'], notes: ['notes', 'note', 'comments', 'comment'], applied_at: ['applied', 'appliedat', 'dateapplied', 'applicationdate', 'appliedon'],
  follow_up: ['followup', 'followupdate', 'relance'], deadline: ['deadline', 'closes', 'closingdate'], contact_name: ['contact', 'contactname', 'recruiter'],
  contact_email: ['email', 'contactemail'], description: ['description', 'jobdescription'], tags: ['tags', 'tag'], workplace: ['workplace', 'remote'],
};
const key = (s) => s.toLowerCase().normalize('NFD').replace(/[^a-z]/g, '');
/** A date in one of the unmistakable ways of writing it, or nothing. */
function day(s) {
  let m = s.match(/^(\d{4})-(\d\d)-(\d\d)/);
  if (m) return m[0];
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m && (+m[1] > 12 || +m[2] > 12)) return +m[1] > 12 ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  if (/[a-z]{3}/i.test(s)) { const t = new Date(s); if (!isNaN(t)) return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; }
  return '';
}

/** Turns table rows into jobs. What can't be placed goes into the notes, so nothing is dropped. */
export function rowsToJobs(rows) {
  const heads = rows[0].map((h) => Object.keys(NAMES).find((k) => NAMES[k].includes(key(h))) || '');
  return rows.slice(1).map((r) => {
    const j = {};
    const rest = [];
    r.forEach((v, i) => {
      v = v.trim().replace(/^'(?=[=+\-@])/, '');
      if (!v) return;
      const k = heads[i];
      if (!k || j[k]) return void rest.push(`${rows[0][i] || 'Column ' + (i + 1)}: ${v}`);
      if (['applied_at', 'follow_up', 'deadline'].includes(k)) { const t = day(v); if (t) j[k] = t; else rest.push(`${rows[0][i]}: ${v}`); } else if (k === 'tags') j.tags = v.split(/[,;]/).map((t) => t.trim()).filter(Boolean);
      else if (k === 'status') { const st = STATUS.find(([a, b]) => key(a) === key(v) || key(b) === key(v)); if (st) j.status = st[0]; else rest.push(`Status: ${v}`); } else if (k === 'url' && !/^https?:\/\//.test(v)) j.url = /^[\w-]+(\.[\w-]+)+\//.test(v) ? `https://${v}` : (rest.push(`Link: ${v}`), undefined);
      else j[k] = v;
    });
    if (j.applied_at && !j.status) j.status = 'applied';
    if (rest.length) j.notes = [j.notes, ...rest].filter(Boolean).join('\n');
    return j;
  });
}

export async function importFile() {
  const file = await attempt(() => api('pick_import'));
  if (!file || file === true) return;
  let list;
  try {
    if (/\.json$/i.test(file.name)) {
      const v = JSON.parse(file.text);
      list = Array.isArray(v) ? v : v.jobs;
      if (!Array.isArray(list)) throw new Error();
    } else list = rowsToJobs(parseCsv(file.text));
  } catch { return toast(`${file.name} doesn’t look like a list of jobs.`); }
  if (!list.length || !list.some((j) => j?.title)) return toast('No jobs found. The file needs a column called “Title”.');
  dialog(`<h2>Import ${plural(list.length, 'job')}</h2><p>From ${esc(file.name)}. Jobs you already have are left exactly as they are.</p>
    <div class="scroll"><table class="table"><thead><tr><th>Title</th><th>Company</th><th>Status</th></tr></thead><tbody>${list.slice(0, 8).map((j) => `<tr><td>${esc(j.title)}</td><td>${esc(j.company)}</td><td>${esc(j.status || 'new')}</td></tr>`).join('')}</tbody></table></div>
    ${list.length > 8 ? `<p class="hint">and ${list.length - 8} more</p>` : ''}<footer><button class="btn" data-close>Cancel</button><button class="btn primary" id="go">Import</button></footer>`, (d) => {
    $('#go', d).onclick = async () => {
      const r = await attempt(() => api('import_jobs', { list }));
      if (!r) return;
      d.close();
      if (r.bad?.length) dialog(`<h2>${plural(r.added, 'job')} added</h2><p>${r.skipped} already saved, ${r.bad.length} not added:</p><div class="scroll"><ul>${r.bad.map((b) => `<li>${esc(b)}</li>`).join('')}</ul></div><footer><button class="btn primary" data-close>OK</button></footer>`, () => {});
      else toast(`${plural(r.added, 'job')} added, ${r.skipped} already saved.`);
    };
  });
}

export async function exportJobs(list, kind) {
  const name = `shortlist-${today()}.${kind}`;
  let text;
  if (kind === 'json') text = JSON.stringify(list, null, 1);
  else {
    const cols = { Title: 'title', Company: 'company', Status: 'status', Location: 'location', Applied: (j) => (j.applied_at ? new Date(j.applied_at * 1000).toISOString().slice(0, 10) : ''), 'Follow up': 'follow_up', Salary: 'salary', Contact: 'contact_name', Email: 'contact_email', Url: 'url', Tags: (j) => (j.tags || []).join(', '), Match: 'score', Notes: 'notes' };
    // A leading apostrophe keeps spreadsheets from running text as a formula.
    const cell = (v) => { v = String(v ?? ''); if (/^[=+\-@\t]/.test(v)) v = `'${v}`; return `"${v.replace(/"/g, '""')}"`; };
    text = '\ufeff' + [Object.keys(cols).map(cell).join(','), ...list.map((j) => Object.values(cols).map((c) => cell(typeof c === 'function' ? c(j) : j[c])).join(','))].join('\r\n');
  }
  const path = await attempt(() => api('save_text', { name, text }));
  if (path && path !== true) toast(`${plural(list.length, 'job')} saved to ${path}`);
}
