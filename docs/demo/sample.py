"""An invented person, invented companies and invented jobs, for the pictures in the README.

Nothing here is real, and the app never loads it. Dates are counted from today.
"""
import time
from datetime import date, timedelta

NOW = int(time.time())
DAY = 86400


def day(n):
    return (date.today() + timedelta(days=n)).isoformat()


BASE = dict(url='', location='', workplace='', salary='', salary_min=None, salary_max=None, currency='', posted='', employment='Full-time', seniority='',
            source='LinkedIn', details=True, status='new', starred=False, notes='', score=None, fit='', strengths=[], gaps=[], description='', tags=[], events=[],
            applied_at=0, follow_up='', interview_at='', deadline='', channel='', contact_name='', contact_email='', contact_link='', cv='')
SYMBOL = {'GBP': '£', 'EUR': '€'}
_n = 0


def job(title, company, location, *, pay=None, cur='GBP', site='linkedin', **k):
    global _n
    _n += 1
    slug = company.lower().replace(' ', '-').replace('&', 'and')
    url = {'linkedin': f'https://www.linkedin.com/jobs/view/{4000000000 + _n}/', 'ashby': f'https://jobs.ashbyhq.com/{slug}/{_n}', 'greenhouse': f'https://boards.greenhouse.io/{slug}/{_n}',
           'lever': f'https://jobs.lever.co/{slug}/{_n}', 'own': f'https://{slug}.example/careers/{_n}', 'jungle': f'https://www.welcometothejungle.com/fr/companies/{slug}/jobs/{_n}',
           'reed': f'https://www.reed.co.uk/jobs/{slug}/{_n}', 'travail': f'https://candidat.francetravail.fr/offres/recherche/detail/{_n}'}[site]
    d = {**BASE, 'id': str(_n), 'title': title, 'company': company, 'location': location, 'url': url, 'found_at': NOW - 3600 - _n * 60}
    if pay:
        s = SYMBOL[cur]
        d.update(salary=f'{s}{pay[0]}K - {s}{pay[1]}K', salary_min=pay[0] * 1000, salary_max=pay[1] * 1000, currency=cur)
    d.update(k)
    d.setdefault('updated_at', d['found_at'])
    return d


def s(kind, text, action=''):
    return dict(kind=kind, text=text, action=action)


# ---------------------------------------------------------------- found on LinkedIn and on other sites, then scored
NEW = [
    job('Full Stack Engineer, Timetables', 'Larkfield Schools', 'London, England', workplace='Hybrid', pay=(62, 75), deadline=day(6), score=91,
        fit='You have already built what they sell: a timetable tool that teachers use every day.',
        strengths=[s('build', 'Wants a timetable that several teachers can edit at once', 'Open with a two-minute demo of your timetable app'),
                   s('domain', 'Has worked with schools', 'Say that 40 teachers plan their week with it'),
                   s('experience', 'Takes a feature from idea to launch alone', 'Tell that story: one person, eight weeks, still in use')],
        gaps=['Postgres at a larger scale'],
        description='## About the role\nLarkfield makes planning software for secondary schools.\n## What you’ll do\n- Build the shared timetable that teachers edit together\n- Take features from first sketch to launch\n- Visit schools and watch how they plan\n## What we look for\n- TypeScript, React and Node\n- You have shipped something people rely on\n- Experience with schools is a plus'),
    job('Product Engineer, Invoicing', 'Pennywhistle Pay', 'Remote, United Kingdom', workplace='Remote', pay=(65, 80), site='ashby', deadline=day(9), score=84,
        fit='A small payments team that needs someone who has untangled messy invoices before.',
        strengths=[s('build', 'Wants payments matched to invoices without spreadsheets', 'Show the invoice matcher you made for the bakery'),
                   s('skill', 'TypeScript and Python in one small team', 'You use both every week')],
        gaps=['No card-payment experience'], description='Invoicing for small wholesalers.'),
    job('Software Engineer, Patient Booking', 'Brightwater Clinics', 'Paris, France', workplace='Hybrid', pay=(52, 64), cur='EUR', site='jungle', score=79,
        fit='Booking patients is close to planning lessons, and they need French.',
        strengths=[s('experience', 'Has built calendars or booking', 'Lead with how your timetable avoids double bookings'), s('skill', 'French and English', 'Put your French on the first line')],
        gaps=['Health data rules'], description='Booking for a group of clinics.'),
    job('Frontend Engineer', 'Quillbrook', 'Bristol, England', workplace='Hybrid', pay=(50, 60), score=72,
        fit='A good React match, in publishing, which you have not done yet.', strengths=[s('skill', 'React and accessibility', 'Mention the keyboard support in your timetable')], gaps=['Publishing'], description='Reading tools for publishers.'),
    job('Backend Engineer, Routing', 'Cobblestone Freight', 'Manchester, England', pay=(55, 68), site='own', score=66,
        fit='Your Node work fits. Routing is new to you.', strengths=[s('build', 'Wants drivers to see route changes at once', 'A small live map would show it')], gaps=['Go', 'Route planning'], description='Route planning for couriers.'),
    job('Data Engineer', 'Fernhollow Energy', 'Lyon, France', pay=(48, 58), cur='EUR', site='travail', score=57, fit='Half data pipelines, which is not your strongest side.', gaps=['Spark', 'Airflow'], description='Energy data.'),
    job('Junior Web Developer', 'Moss & Meridian', 'Leeds, England', pay=(28, 32), site='reed', score=48, fit='You are past this level, and the pay shows it.', description='Agency websites.'),
    job('Engineering Manager', 'Greyheron Insurance', 'London, England', pay=(95, 115), score=35, fit='Wants five years of managing teams.', gaps=['People management'], description='Leads three teams.'),
    job('Embedded Engineer', 'Oakstead Robotics', 'Cambridge, England', pay=(55, 70), site='greenhouse', score=24, fit='Firmware in C, far from what you do.', gaps=['C', 'Electronics'], description='Firmware for warehouse robots.'),
    job('Principal Java Architect', 'Ironvale Systems', 'London, England', pay=(110, 130), score=18, fit='Asks for 12 years of Java. You have none.', gaps=['Java', 'Architecture at this level'], description='Core banking.'),
]


# ---------------------------------------------------------------- already sent
def sent(ago, title, company, location, status='applied', answer=None, follow=None, channel='form', **k):
    at = NOW - ago * DAY
    ev = [dict(at=at, kind='status', text='applied')]
    if answer is not None:
        ev.append(dict(at=NOW - answer * DAY, kind='status', text=status))
    return job(title, company, location, status=status, applied_at=at, events=ev, follow_up=day(follow) if follow is not None else '', channel=channel, found_at=at - 2 * DAY,
               updated_at=NOW - (answer if answer is not None else ago) * DAY, **k)


SENT = [
    sent(16, 'Full Stack Developer', 'Bramblewick Books', 'London, England', follow=-2, channel='email', contact_name='Claire', contact_email='claire@bramblewick.example', score=81),
    sent(14, 'Software Engineer, Maps', 'Windlass Maps', 'Paris, France', follow=0, channel='email', contact_name='Hugo', contact_email='hugo@windlass.example', site='own', score=77),
    sent(30, 'Product Engineer', 'Juniper Lane Studio', 'Remote, France', 'interview', answer=9, interview_at=day(2) + 'T14:30', site='lever', score=88, starred=True),
    sent(24, 'TypeScript Engineer', 'Tidewell Health', 'London, England', 'interview', answer=5, interview_at=day(5) + 'T10:00', site='greenhouse', score=83),
    sent(9, 'Full Stack Engineer', 'Saltmarsh Analytics', 'Edinburgh, Scotland', follow=5, site='ashby', score=74),
    sent(6, 'Web Engineer', 'Paperlantern', 'Lyon, France', follow=8, channel='email', contact_name='Inès', contact_email='ines@paperlantern.example', site='own', score=70),
    sent(3, 'Software Engineer', 'Kettlewell Rail', 'York, England', follow=11, score=69),
    sent(2, 'React Engineer', 'Nutshell Legal', 'London, England', follow=12, channel='linkedin', score=73),
    sent(38, 'Backend Engineer', 'Copperkettle Foods', 'Leeds, England', 'rejected', answer=21, site='greenhouse', score=64),
    sent(45, 'Frontend Developer', 'Thistledown Games', 'Paris, France', 'rejected', answer=33, site='lever', score=62),
    sent(52, 'Software Engineer', 'Larch & Loom', 'London, England', 'rejected', answer=40, score=58),
    sent(33, 'Full Stack Engineer', 'Stonecrop Homes', 'Bristol, England', 'rejected', answer=19, site='ashby', score=67),
    sent(60, 'Developer', 'Harbour & Finch', 'London, England', 'rejected', answer=51, score=55),
    sent(41, 'Node Developer', 'Marlowe Print', 'Lille, France', follow=None, site='own', score=60),
]
STARTED = [job('Tools Engineer', 'Plover & Pine', 'London, England', status='saved', pay=(58, 70), site='greenhouse', score=76, fit='They want an in-house planner, and you have made one.', deadline=day(12),
               strengths=[s('build', 'Wants an in-house planner for a studio', 'Send the timetable demo with a studio example')], found_at=NOW - 4 * DAY)]

PERSON = dict(
    summary='Full stack engineer, five years. TypeScript, React, Node, Python. Built a timetable app that 40 teachers use, and an invoice matcher for a bakery. Speaks English and French.',
    preferences='London, Paris or remote. Small teams that make tools people use every day.',
    searches=[dict(name='full stack', keywords='full stack engineer', location='London', remote=False, days=14)],
    settings=dict(name='Sam Rivera', email='sam@example.com', follow_days=14, theme='dark', backup_dir=''))


def preview(jobs=None):
    return dict(PERSON, jobs=NEW + STARTED + SENT if jobs is None else jobs)
