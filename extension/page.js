// Runs inside any job page. Self-contained: Chrome copies the function's source into the page.

/** What this page says about the job: its structured data first, then what is visible. */
function slPageJob() {
  const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
  const one = (v) => (Array.isArray(v) ? v[0] : v);
  const plain = (html) => { const d = new DOMParser().parseFromString(String(html ?? ''), 'text/html'); return clean(d.body.textContent); };

  const toText = (root) => {
    let out = '';
    const walk = (n) => {
      if (n.nodeType === 3) { out += n.textContent.replace(/\s+/g, ' '); return; }
      if (n.nodeType !== 1 || /^(SCRIPT|STYLE|NOSCRIPT|BUTTON|FORM|NAV|HEADER|FOOTER|SVG|IFRAME|SELECT|INPUT)$/i.test(n.tagName)) return;
      if (n.tagName === 'BR') { out += '\n'; return; }
      const block = /^(P|DIV|UL|OL|LI|H[1-6]|SECTION|ARTICLE|TABLE|TR|DL|DT|DD)$/.test(n.tagName);
      const alone = /^(STRONG|B)$/.test(n.tagName) && n.parentElement && clean(n.parentElement.textContent) === clean(n.textContent) && clean(n.textContent).length < 90;
      if (block) out += '\n';
      if (n.tagName === 'LI') out += '- ';
      if (/^H[1-6]$/.test(n.tagName) || alone) out += '## ';
      n.childNodes.forEach(walk);
      if (block) out += '\n';
    };
    walk(root);
    return out.split('\n').map((s) => s.trim().replace(/^(## )+/, '## ')).filter((s) => s && s !== '-' && s !== '##').join('\n').slice(0, 30000);
  };

  // schema.org data that most job sites include for search engines.
  let ld = null;
  const look = (v) => {
    if (!v || ld) return;
    if (Array.isArray(v)) return v.forEach(look);
    if (typeof v !== 'object') return;
    if ([].concat(v['@type'] || []).includes('JobPosting')) { ld = v; return; }
    look(v['@graph']);
    look(v.mainEntity);
  };
  for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
    try { look(JSON.parse(s.textContent)); } catch { /* broken data on the page */ }
  }

  const meta = (n) => clean(document.querySelector(`meta[property="${n}"], meta[name="${n}"]`)?.content);
  const seen = (el) => el && el.getClientRects().length > 0;
  const h1 = clean([...document.querySelectorAll('h1')].find((h) => seen(h) && clean(h.textContent))?.textContent);
  const job = { url: location.href.split('#')[0], title: h1 || meta('og:title') || clean(document.title), company: '', location: '' };

  if (ld) {
    const org = one(ld.hiringOrganization);
    if (ld.title) job.title = plain(ld.title);
    job.company = typeof org === 'string' ? clean(org) : plain(org?.name);
    if (org && /^https:/.test(org.sameAs || '')) job.company_url = org.sameAs;
    const logo = one(org?.logo);
    const src = typeof logo === 'string' ? logo : logo?.url || logo?.contentUrl;
    if (/^https:\/\//.test(src || '')) job.logo = src;
    const places = [].concat(ld.jobLocation || []).map((l) => {
      const a = one(l?.address);
      if (typeof a === 'string') return clean(a);
      const land = a?.addressCountry;
      return [...new Set([a?.addressLocality, a?.addressRegion, typeof land === 'object' ? land?.name : land].map(clean).filter(Boolean))].join(', ');
    }).filter(Boolean);
    job.location = [...new Set(places)].slice(0, 3).join(' · ');
    if (/TELECOMMUTE/i.test(String(ld.jobLocationType || ''))) job.workplace = 'Remote';
    const pay = one(ld.baseSalary);
    const v = pay?.value ?? pay;
    const from = v?.minValue ?? (typeof v === 'object' ? v?.value : v);
    if (from && Number(from) > 0) {
      const unit = { YEAR: '/yr', MONTH: '/mo', WEEK: '/wk', DAY: '/day', HOUR: '/hr' }[String(v?.unitText || pay?.unitText || '').toUpperCase()] || '';
      const cur = clean(pay?.currency || v?.currency || ld.salaryCurrency);
      const f = (n) => `${Number(n).toLocaleString('en-GB')} ${cur}${unit}`.replace(' /', '/');
      job.salary = v?.maxValue && Number(v.maxValue) !== Number(from) ? `${f(from)} - ${f(v.maxValue)}` : f(from);
    }
    const types = { FULL_TIME: 'Full-time', PART_TIME: 'Part-time', CONTRACTOR: 'Contract', TEMPORARY: 'Temporary', INTERN: 'Internship', INTERNSHIP: 'Internship' };
    job.employment = [].concat(ld.employmentType || []).map((t) => types[String(t).toUpperCase()] || clean(t)).join(', ');
    if (/^\d{4}-\d\d-\d\d/.test(ld.datePosted || '')) job.posted = ld.datePosted.slice(0, 10);
    if (/^\d{4}-\d\d-\d\d/.test(ld.validThrough || '')) job.deadline = ld.validThrough.slice(0, 10);
    if (ld.description) {
      let html = String(ld.description);
      if (!/<\w/.test(html) && /&lt;\w/.test(html)) html = new DOMParser().parseFromString(html, 'text/html').body.textContent;
      const doc = new DOMParser().parseFromString(html, 'text/html');
      job.description = /<\w/.test(html) ? toText(doc.body) : html.split('\n').map((s) => s.trim()).filter(Boolean).join('\n');
    }
  }

  if (!job.company) job.company = meta('og:site_name');
  const picked = clean(String(getSelection() || '')).length > 200 ? String(getSelection()).split('\n').map((s) => s.trim()).filter(Boolean).join('\n') : '';
  if (picked) job.description = picked.slice(0, 30000);
  if (!job.description || job.description.length < 200) {
    const box = document.querySelector('[class*="job-description" i], [id*="job-description" i], [class*="jobdescription" i], [id*="jobdescription" i], [data-automation-id="jobPostingDescription"]')
      || document.querySelector('main, [role="main"], article') || document.body;
    job.description = toText(box);
  }
  if (!job.workplace) {
    const head = `${job.title} ${job.location}`.toLowerCase();
    job.workplace = /hybrid|hybride/.test(head) ? 'Hybrid' : /remote|télétravail/.test(head) ? 'Remote' : '';
  }
  return { job, sure: !!ld };
}
