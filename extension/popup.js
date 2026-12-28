const $ = (id) => document.getElementById(id);
const ask = (m) => new Promise((done) => chrome.runtime.sendMessage(m, (r) => { void chrome.runtime.lastError; done(r); }));
const NAMES = { new: 'New', saved: 'Saved', applying: 'Applying', applied: 'Applied', interview: 'Interview', offer: 'Offer', rejected: 'Rejected', archived: 'Archived' };
const FIELDS = ['title', 'company', 'location'];
let page = null;

const bold = (el, before, strong, after) => { const b = document.createElement('b'); b.textContent = strong; el.replaceChildren(before, b, after); };

async function start() {
  const s = await ask({ type: 'status' });
  $('state').textContent = s?.app ? 'Connected' : 'App closed';
  if (!s?.app) { $('msg').textContent = 'Open the Shortlist app on this computer, then try again.'; return; }
  const busy = s.scan && ['running', 'queued'].includes(s.scan.state);
  page = await ask({ type: 'look' });
  if (!page || page.error) { $('msg').textContent = page?.error || 'This page can’t be read.'; return; }
  const k = page.known;
  if (k?.id) {
    $('known').hidden = false;
    bold($('known'), 'Already in Shortlist: ', k.title, k.status === 'applied' && k.applied ? `. You applied on ${k.applied}.` : `, ${NAMES[k.status] || k.status}.`);
    $('save').textContent = 'Update details';
  }
  $('applied').hidden = !!k?.id && !['new', 'saved', 'applying'].includes(k.status);
  if (page.job) { $('form').hidden = false; for (const f of FIELDS) $(f).value = page.job[f] || ''; } else $('form').style.display = 'none';
  $('acts').hidden = false;
  $('msg').textContent = busy ? `Scanning: ${s.scan.message}` : page.job && !page.sure ? 'Check the title and company before saving.' : '';
}

async function save(applied) {
  if (page.job) {
    for (const f of FIELDS) page.job[f] = $(f).value.trim();
    if (!page.job.title) { $('msg').textContent = 'Give the job a title.'; $('title').focus(); return; }
  }
  $('save').disabled = $('applied').disabled = true;
  $('msg').textContent = 'Saving…';
  const r = await ask({ type: 'add', page, applied });
  if (!r || r.error) {
    $('msg').textContent = r?.error || 'It wasn’t saved. Try again.';
    $('save').disabled = $('applied').disabled = false;
    return;
  }
  const what = applied ? `Marked as applied.${r.follow_up ? ` Follow up on ${r.follow_up}.` : ''}` : r.added ? 'Saved.' : 'Updated.';
  $('msg').textContent = r.similar?.length ? `${what} You also have at this company: ${r.similar.slice(0, 3).join('; ')}` : what;
}

$('save').onclick = () => save(false);
$('applied').onclick = () => save(true);
start();
