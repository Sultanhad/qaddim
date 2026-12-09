// Ingestion contract, checked against recorded shapes from the real boards.
// No network: every response here is a fixture. Run: node packages/engine/tests/sources.test.js
import { fetchAll, fetchSource, getJson, placeOf, ALLOWED_HOSTS, EMPLOYER_CAREER_HOSTS, BlockedHost, hostAllowed, fingerprintOf, linkHostAllowed, checkLink, probeUrlFor, searchPostAllowed, searchJson, autoApplyable, NOT_QUEUED, servesRegion, resetWorkdayRest } from '../src/sources.js';

const results = [];
const check = (g, n, c, d) => results.push({ g, n, pass: !!c, detail: c ? '' : String(d ?? '') });

const FIXTURES = {
  'https://apply.workable.com/api/v1/widget/accounts/mozn-ai?details=true': {
    name: 'Mozn',
    jobs: [
      { shortcode: 'A1', title: 'Commercial Operations Analyst', city: 'Riyadh', state: 'Riyadh Province',
        country: 'Saudi Arabia', telecommuting: false, description: '<p>Work with <b>stakeholders</b> &amp; data.</p>',
        url: 'https://apply.workable.com/j/A1?utm_source=x', published_on: '2026-11-01' },
      { shortcode: 'A2', title: 'AI Engineer', city: 'Dubai', country: 'United Arab Emirates',
        telecommuting: true, description: 'Python, Kubernetes.', url: 'https://apply.workable.com/j/A2',
        published_on: '2026-10-28' }
    ]
  },
  'https://api.lever.co/v0/postings/rewaatech?mode=json': [
    { id: 'L1', text: 'Business Analyst', categories: { location: 'Riyadh, Saudi Arabia' },
      descriptionPlain: 'Requirements and user stories.', hostedUrl: 'https://jobs.lever.co/rewaatech/L1/',
      createdAt: 1762300000000, salaryRange: { currency: 'SAR', min: 15000, max: 20000, interval: 'per-month' } }
  ],
  'https://boards-api.greenhouse.io/v1/boards/tamara/jobs?content=true': {
    jobs: [{ id: 9001, title: 'Tamara Builders Program', location: { name: 'Riyadh, Saudi Arabia' },
      content: '&lt;p&gt;Graduate programme&lt;/p&gt;', absolute_url: 'https://job-boards.eu.greenhouse.io/tamara/jobs/9001?gh_src=abc',
      first_published: '2026-10-20T00:00:00Z' }]
  },
  'https://api.ashbyhq.com/posting-api/job-board/leantech?includeCompensation=true': {
    jobs: [{ id: 'AS1', title: 'Product Analyst', location: 'Riyadh', isListed: true, isRemote: false,
      descriptionPlain: 'Product adoption and user problems.', jobUrl: 'https://jobs.ashbyhq.com/leantech/AS1',
      publishedAt: '2026-10-26', shouldDisplayCompensationOnJobPostings: false }]
  }
};

const fetchImpl = async (url) => {
  if (!(url in FIXTURES)) throw new Error('unexpected url ' + url);
  return { ok: true, status: 200, json: async () => FIXTURES[url] };
};

const SOURCES = [
  { system: 'workable', slug: 'mozn-ai', label: 'Mozn' },
  { system: 'lever', slug: 'rewaatech', label: 'Rewaa' },
  { system: 'greenhouse', slug: 'tamara', label: 'Tamara' },
  { system: 'ashby', slug: 'leantech', label: 'Lean Technologies' }
];

const { jobs, errors } = await fetchAll(SOURCES, { fetchImpl });

check('Ingest', 'Every board is read', errors.length === 0 && jobs.length === 5, JSON.stringify(errors));
const mozn = jobs.find((j) => j.source_job_id === 'A1');
check('Ingest', 'Workable fields land in the right columns',
  mozn.title === 'Commercial Operations Analyst' && mozn.company === 'Mozn' && mozn.city === 'riyadh' && mozn.country === 'sa',
  JSON.stringify(mozn));
check('Ingest', 'HTML in a description becomes plain text with entities decoded',
  mozn.description === 'Work with stakeholders & data.', mozn.description);
check('Ingest', 'Tracking parameters are stripped from the canonical URL, the real link is kept',
  mozn.canonical_url === 'https://apply.workable.com/j/A1' && mozn.url.includes('utm_source'), mozn.canonical_url);
check('Ingest', 'Remote is read from the board', jobs.find((j) => j.source_job_id === 'A2').arrangement === 'Remote');
check('Ingest', 'A Dubai posting is placed in the UAE', jobs.find((j) => j.source_job_id === 'A2').country === 'ae');

const lever = jobs.find((j) => j.source === 'lever:rewaatech');
check('Ingest', 'A published salary is kept verbatim', lever.salary_published === 'SAR 15,000–20,000 per month', lever.salary_published);
check('Ingest', 'A job with no published salary stores null, never a guess', mozn.salary_published === null);

const gh = jobs.find((j) => j.source === 'greenhouse:tamara');
check('Ingest', 'Greenhouse entity-escaped HTML is decoded', gh.description === 'Graduate programme', gh.description);
check('Ingest', 'The employer link is preserved, including its own parameters', gh.url.includes('gh_src=abc'));

check('Ingest', 'Ids are stable across runs',
  (await fetchAll(SOURCES, { fetchImpl })).jobs.find((j) => j.source_job_id === 'A1').id === mozn.id);
check('Ingest', 'The same posting from two boards is stored once', new Set(jobs.map((j) => j.canonical_url)).size === jobs.length);

// One broken board must not take the sweep down with it.
const flaky = async (url) => { if (url.includes('lever')) throw new Error('HTTP 500'); return fetchImpl(url); };
const partial = await fetchAll(SOURCES, { fetchImpl: flaky });
check('Resilience', 'A failing board is recorded and the others still load',
  partial.errors.length === 1 && partial.errors[0].source === 'lever:rewaatech' && partial.jobs.length === 4,
  JSON.stringify(partial.errors));

// A board that answers, but not completely. Workday's search lists a job and the job's own
// page then fails to load: stored from the search alone it had no country and no description,
// overwrote the good copy, fell out of the region filter and was closed — thirty postings in
// one run, the night the network dropped for a few minutes.
{
  const WD = [{ system: 'workday', slug: 'acme.wd3/Careers', label: 'Acme' }];
  const listing = { jobPostings: [
    { title: 'Analyst', externalPath: '/job/Riyadh/Analyst_R1', locationsText: 'Riyadh' },
    { title: 'Planner', externalPath: '/job/Riyadh/Planner_R2', locationsText: '2 Locations' }] };
  const pageOf = (path) => ({ jobPostingInfo: {
    title: path.includes('R1') ? 'Analyst' : 'Planner', jobReqId: path.split('_').pop(), location: 'Riyadh, Saudi Arabia',
    jobDescription: '<p>Plan things.</p>', externalUrl: 'https://acme.wd3.myworkdayjobs.com/Careers' + path } });
  const wd = (failOn) => async (url, init) => {
    if (init?.method === 'POST') {
      const first = JSON.parse(init.body).searchText === 'Saudi Arabia';
      return { ok: true, status: 200, json: async () => (first ? listing : { jobPostings: [] }) };
    }
    if (failOn && url.includes(failOn)) throw new Error('fetch failed');
    return { ok: true, status: 200, json: async () => pageOf(url) };
  };
  const whole = await fetchAll(WD, { fetchImpl: wd(null) });
  check('Resilience', 'A board read in full says so', whole.jobs.length === 2 && whole.partial.length === 0 && whole.errors.length === 0, JSON.stringify(whole.partial));
  const some = await fetchAll(WD, { fetchImpl: wd('R2') });
  check('Resilience', 'A job whose page will not load is left out, not stored half-read',
    some.jobs.length === 1 && some.jobs[0].source_job_id === 'R1' && some.jobs.every((j) => j.country === 'sa' && j.description), JSON.stringify(some.jobs.map((j) => j.source_job_id)));
  check('Resilience', 'And the read is marked incomplete, with how much was missed',
    some.partial.length === 1 && some.partial[0].source === 'workday:acme.wd3/Careers' && /1 of 2/.test(some.partial[0].why), JSON.stringify(some.partial));
  check('Resilience', 'It is not an error: the jobs that did load are real', some.errors.length === 0);
}

// Oracle Recruiting Cloud: a Saudi board read whole, a global one asked per country, every
// request a GET, and a board that cannot be narrowed skipped rather than read in full.
{
  const POD = 'efan.fa.em3.oraclecloud.com';
  const req = (Id, loc) => ({ Id, Title: 'Role ' + Id, PrimaryLocation: loc, PostedDate: '2026-11-10', secondaryLocations: [] });
  const oracleFetch = ({ total, list, perCountry = {}, failDetail } = {}) => {
    const calls = [];
    const fn = async (url, init) => {
      calls.push({ url, method: init?.method || 'GET' });
      if (url.includes('recruitingCEJobRequisitionDetails')) {
        const id = decodeURIComponent(url.match(/Id=([^,]+)/)[1]).replace(/"/g, '');
        if (failDetail === id) throw new Error('fetch failed');
        if (id === '4') return { ok: true, status: 200, json: async () => ({ items: [{ ExternalDescriptionStr: '', OrganizationDescriptionStr: '<p>Home Centre is a retailer.</p>' }] }) };
        return { ok: true, status: 200, json: async () => ({ items: [{ ExternalDescriptionStr: '<p>This role is an on-site role in Riyadh.</p>' }] }) };
      }
      const facet = url.match(/selectedLocationsFacet=(\d+)/)?.[1];
      const offset = Number(url.match(/offset=(\d+)/)[1]);
      const rows = facet ? (perCountry[facet] ?? []) : list;
      const n = facet ? rows.length : total;
      return { ok: true, status: 200, json: async () => ({ items: [{ TotalJobsCount: n, requisitionList: rows.slice(offset, offset + 25), locationsFacet: [] }] }) };
    };
    return { fn, calls };
  };
  const OR = [{ system: 'oracle', slug: `${POD}/CX_1`, label: 'Nahdi' }];

  const small = oracleFetch({ total: 3, list: [req('1', 'Riyadh, Saudi Arabia'), req('2', 'Jeddah, Saudi Arabia'), req('3', 'London, United Kingdom')] });
  const a = await fetchAll(OR, { fetchImpl: small.fn });
  check('Oracle', 'A small board is read whole and kept to the region',
    a.jobs.length === 2 && a.elsewhere === 1 && a.partial.length === 0, JSON.stringify({ n: a.jobs.length, e: a.elsewhere, p: a.partial }));
  const j = a.jobs.find((x) => x.source_job_id === '1');
  check('Oracle', 'Each posting carries its own text, place and public link',
    j && j.country === 'sa' && /on-site role/.test(j.description) && j.arrangement === 'On-site' &&
    j.url === `https://${POD}/hcmUI/CandidateExperience/en/sites/CX_1/job/1` && j.company === 'Nahdi', JSON.stringify(j));
  check('Oracle', 'A posting outside the region costs no request for its text',
    !small.calls.some((c) => /Details.*Id=%223%22/.test(c.url)));
  check('Oracle', 'Every request is a GET', small.calls.every((c) => c.method === 'GET'), JSON.stringify(small.calls.map((c) => c.method)));

  const big = oracleFetch({ total: 4408, list: [], perCountry: { '300000000229050': [req('9', 'Riyadh, Saudi Arabia')] } });
  const b = await fetchAll(OR, { fetchImpl: big.fn });
  check('Oracle', 'A global board is asked per country, not read in full',
    b.jobs.length === 1 && b.jobs[0].source_job_id === '9' && !big.calls.some((c) => /offset=25\b/.test(c.url) && !/selectedLocationsFacet/.test(c.url)),
    JSON.stringify(b.jobs.map((x) => x.source_job_id)));

  const lost = oracleFetch({ total: 4197, list: [] });
  const c = await fetchAll(OR, { fetchImpl: lost.fn });
  check('Oracle', 'A global board that cannot be narrowed is skipped and says why',
    c.jobs.length === 0 && c.partial.length === 1 && /no way found/.test(c.partial[0].why) && c.errors.length === 0, JSON.stringify(c.partial));

  const flaky = oracleFetch({ total: 2, list: [req('1', 'Riyadh, Saudi Arabia'), req('2', 'Riyadh, Saudi Arabia')], failDetail: '2' });
  const d = await fetchAll(OR, { fetchImpl: flaky.fn });
  check('Oracle', 'A posting whose record will not load is left out, and the read marked incomplete',
    d.jobs.length === 1 && d.partial.length === 1 && /1 of 2/.test(d.partial[0].why), JSON.stringify(d.partial));

  const org = oracleFetch({ total: 1, list: [req('4', 'Riyadh, Saudi Arabia')] });
  const o = await fetchAll(OR, { fetchImpl: org.fn });
  check('Oracle', 'A posting whose own fields are empty is read from the organisation text, not stored blank',
    o.jobs.length === 1 && /Home Centre/.test(o.jobs[0].description), JSON.stringify(o.jobs[0]?.description));

  check('Oracle', 'Only the application tier of an Oracle pod is reachable',
    hostAllowed('efan.fa.em3.oraclecloud.com') && hostAllowed('fa-ewxl-saasfaprod1.fa.ocs.oraclecloud.com') &&
    hostAllowed('careers.mobily.com.sa') &&
    !hostAllowed('axvpvthrjz64.compat.objectstorage.me-jeddah-1.oraclecloud.com') &&
    !hostAllowed('oraclecloud.com') && !hostAllowed('efan.fa.em3.oraclecloud.com.attacker.net') &&
    !hostAllowed('a.b.fa.em3.oraclecloud.com'));
}

// iCIMS: the sitemap names the jobs, each page's JobPosting describes one, and the place comes
// from the page's own "Job Locations" line — or, for an airline, the airport.
{
  const HOST = 'careers-acme.icims.com';
  const ld = (o) => `<script type="application/ld+json">${JSON.stringify({ '@type': 'JobPosting', ...o })}</script>`;
  const PAGES = {
    '11': `<div><span>Job Locations</span></div><div><span>SA-Riyadh</span></div>` + ld({ title: 'Duty Manager', datePosted: '2026-11-11T04:00:00.000Z', description: '&lt;p&gt;Run the shift.&lt;/p&gt;', hiringOrganization: { name: 'Acme Air' }, jobLocation: [{ address: { addressCountry: 'UNAVAILABLE' } }] }),
    '12': ld({ title: 'Cabin Crew', datePosted: '2026-11-01', description: '<p>Fly.</p>', jobLocation: [{ address: { addressCountry: 'UNAVAILABLE', streetAddress: 'King Khalid International Airport' } }] }),
    '13': '<html>no structured data</html>'
  };
  const sitemap = `<urlset>${['11', '12', '13'].map((id) => `<loc>https://${HOST}/jobs/${id}/role/job</loc>`).join('')}<loc>https://${HOST}/jobs/search</loc><loc>https://evil.example/jobs/99/x/job</loc></urlset>`;
  const calls = [];
  const icimsFetch = async (url, init) => {
    calls.push({ url, method: init?.method || 'GET' });
    const body = url.endsWith('/sitemap.xml') ? sitemap : PAGES[url.match(/\/jobs\/(\d+)\//)?.[1]];
    return { ok: true, status: 200, text: async () => body };
  };
  const r = await fetchAll([{ system: 'icims', slug: 'careers-acme', label: 'Acme' }], { fetchImpl: icimsFetch });
  const a = r.jobs.find((j) => j.source_job_id === '11'), b = r.jobs.find((j) => j.source_job_id === '12');
  check('iCIMS', 'A job is read from its page: title, text, date, employer, link',
    a && a.title === 'Duty Manager' && a.description === 'Run the shift.' && a.published_at === '2026-11-11' &&
    a.company === 'Acme Air' && a.url === `https://${HOST}/jobs/11/role/job`, JSON.stringify(a));
  check('iCIMS', 'The place comes from "Job Locations", not the empty address', a && a.city === 'riyadh' && a.country === 'sa', a?.location);
  check('iCIMS', 'An airport is a city', b && b.city === 'riyadh' && b.country === 'sa', b?.location);
  check('iCIMS', 'A page without a JobPosting is left out and the read marked incomplete',
    r.jobs.length === 2 && r.partial.length === 1 && /1 of 3/.test(r.partial[0].why), JSON.stringify(r.partial));
  check('iCIMS', 'Only this portal\'s own job pages are followed, and only by GET',
    !calls.some((c) => c.url.includes('evil.example') || c.url.includes('/jobs/search')) && calls.every((c) => c.method === 'GET'));
  check('iCIMS', 'Only a portal host is reachable',
    hostAllowed('cabincrew-riyadhair.icims.com') && !hostAllowed('a.b.icims.com') && !hostAllowed('icims.com.attacker.net'));
}

// Boards are read several at a time, and what comes back keeps the boards' order.
{
  const slow = (ms) => new Promise((r) => setTimeout(r, ms));
  const B = ['a', 'b', 'c', 'd', 'e', 'f'].map((slug) => ({ system: 'lever', slug, label: slug.toUpperCase() }));
  // The first board answers last: order must still follow the list, not the finishing line.
  const delay = { a: 120, b: 20, c: 20, d: 20, e: 20, f: 20 };
  const lever = async (url) => {
    const slug = url.match(/postings\/([a-z])/)[1];
    await slow(delay[slug]);
    return { ok: true, status: 200, json: async () => [{ id: slug + '1', text: 'Analyst ' + slug, categories: { location: 'Riyadh, Saudi Arabia' },
      hostedUrl: `https://jobs.lever.co/${slug}/${slug}1`, descriptionPlain: 'x', createdAt: Date.now() }] };
  };
  const t = Date.now();
  const r = await fetchAll(B, { fetchImpl: lever, concurrency: 6 });
  const took = Date.now() - t;
  check('Parallel', 'Every board answers', r.jobs.length === 6 && r.errors.length === 0, JSON.stringify(r.errors));
  check('Parallel', 'Results keep the order of the list, not of who finished first',
    r.jobs.map((j) => j.company).join('') === 'ABCDEF' && r.runs.map((x) => x.source).join(',') === B.map((b) => `lever:${b.slug}`).join(','),
    r.jobs.map((j) => j.company).join(''));
  check('Parallel', 'Six boards cost the slowest one, not the sum', took < 220, `${took}ms`);
  const one = await fetchAll(B.slice(0, 2), { fetchImpl: lever, concurrency: 1 });
  check('Parallel', 'One at a time still works', one.jobs.length === 2);
}

// Workday: one request at a time across tenants, a 429 waited out, and stored jobs not re-read.
{
  const fast = { workdayGapMs: 0, workdayBackoffMs: [5, 5] };
  const listing = (n) => ({ jobPostings: Array.from({ length: n }, (_, i) => ({ title: 'Analyst ' + i, externalPath: `/job/Riyadh/Analyst_R${i}`, locationsText: 'Riyadh' })) });
  const detail = (path) => ({ jobPostingInfo: { title: 'Analyst', jobReqId: path.split('_').pop(), location: 'Riyadh, Saudi Arabia', jobDescription: '<p>Plan.</p>' } });
  const res = (status, body, after) => ({ ok: status < 400, status, headers: { get: (h) => (h === 'retry-after' ? after ?? null : null) }, json: async () => body });

  // A 429 on the first search is waited out, and the board is still read in full.
  let tries = 0;
  const once429 = async (url, init) => {
    if (init?.method === 'POST') { tries++; if (tries === 1) return res(429, {}); return res(200, JSON.parse(init.body).searchText === 'Saudi Arabia' ? listing(1) : { jobPostings: [] }); }
    return res(200, detail(url));
  };
  const a = await fetchAll([{ system: 'workday', slug: 'acme.wd3/Careers', label: 'Acme' }], { fetchImpl: once429, ...fast });
  check('Workday', 'A 429 is waited out and the board still answers', a.errors.length === 0 && a.jobs.length === 1, JSON.stringify(a.errors));

  // A tenant that keeps refusing ends as an error for that board, not a hang and not a crash —
  // and Workday is then left alone: the next tenant is not even asked.
  let asked429 = 0;
  const always429 = async () => { asked429++; return res(429, {}, '0'); };
  const b = await fetchAll([{ system: 'workday', slug: 'acme.wd3/Careers', label: 'Acme' }, { system: 'workday', slug: 'other.wd5/Jobs', label: 'Other' }],
    { fetchImpl: always429, concurrency: 1, ...fast });
  check('Workday', 'A tenant that keeps refusing is an error for that board', b.errors.length === 2 && /429/.test(b.errors[0].error) && b.jobs.length === 0, JSON.stringify(b.errors));
  check('Workday', 'After a refusal that outlasts its retries, Workday is left alone for the pass', asked429 === 3 && /resting/.test(b.errors[1].error), `asked ${asked429} times`);
  resetWorkdayRest();

  // A job already stored with its text is not asked for again; a new one is.
  const asked = [];
  const count = async (url, init) => {
    if (init?.method === 'POST') return res(200, JSON.parse(init.body).searchText === 'Saudi Arabia' ? listing(2) : { jobPostings: [] });
    asked.push(url); return res(200, detail(url));
  };
  const { fnv1a, canonicalUrl } = await import('../src/text.js');
  const storedId = 'j' + fnv1a(canonicalUrl('https://acme.wd3.myworkdayjobs.com/Careers/job/Riyadh/Analyst_R0')).toString(36);
  const stored = new Map([[storedId, { title: 'Analyst (stored)', location: 'Riyadh, Saudi Arabia', source_job_id: 'R0', published_at: '2026-11-01' }]]);
  const c = await fetchAll([{ system: 'workday', slug: 'acme.wd3/Careers', label: 'Acme' }], { fetchImpl: count, stored, ...fast });
  const kept = c.jobs.find((j) => j.id === storedId);
  check('Workday', 'A stored job is not re-read: only the new one costs a page', asked.length === 1 && /R1$/.test(asked[0]), asked.join(','));
  check('Workday', 'And the stored one keeps what is stored, its text untouched', kept && kept.keep_description && kept.title === 'Analyst (stored)' && kept.country === 'sa', JSON.stringify(kept));

  // Six boards in parallel, but never two Workday requests in flight at once.
  let inFlight = 0, peak = 0;
  const slowWd = async (url, init) => {
    inFlight++; peak = Math.max(peak, inFlight); await new Promise((r) => setTimeout(r, 15)); inFlight--;
    if (init?.method === 'POST') return res(200, JSON.parse(init.body).searchText === 'Saudi Arabia' ? listing(1) : { jobPostings: [] });
    return res(200, detail(url));
  };
  const tenants = ['a', 'b', 'c', 'd'].map((t) => ({ system: 'workday', slug: `${t}co.wd3/Careers`, label: t }));
  const d = await fetchAll(tenants, { fetchImpl: slowWd, concurrency: 6, ...fast });
  check('Workday', 'Never two Workday requests at once, across tenants', peak === 1 && d.jobs.length === 4, `peak ${peak}, jobs ${d.jobs.length}`);
}

// SmartRecruiters: every country of the region, the text of each posting once, and nothing
// stored half-read.
{
  const SR = [{ system: 'smartrecruiters', slug: 'Acme', label: 'Acme' }];
  const list = { sa: [{ id: '1', name: 'Planner', location: { city: 'Yanbu', country: 'sa' }, releasedDate: '2026-10-01' }],
    ae: [{ id: '2', name: 'Chef', location: { city: 'Dubai', country: 'ae' } }, { id: '3', name: 'Host', location: { city: 'Ras Al Khaimah', country: 'ae' } }] };
  const asked = [];
  const sr = (failOn) => async (url) => {
    asked.push(url);
    const c = /country=(\w+)/.exec(url)?.[1];
    if (c) return { ok: true, status: 200, json: async () => ({ content: list[c] ?? [] }) };
    const id = url.split('/').pop();
    if (id === failOn) throw new Error('fetch failed');
    return { ok: true, status: 200, json: async () => ({ jobAd: { sections: { jobDescription: { text: '<p>Do the work of posting ' + id + '.</p>' }, qualifications: { text: '<ul><li>Three years</li></ul>' } } } }) };
  };
  const first = await fetchAll(SR, { fetchImpl: sr(null) });
  check('SmartRecruiters', 'Every country of the region is asked, not Saudi Arabia alone',
    ['sa', 'ae', 'qa', 'bh', 'kw', 'om', 'eg', 'jo'].every((c) => asked.some((u) => u.includes('country=' + c))) && first.jobs.length === 3, String(first.jobs.length));
  check('SmartRecruiters', 'A town this file does not know is still placed in its country',
    first.jobs.find((j) => j.source_job_id === '1').country === 'sa' && first.jobs.find((j) => j.source_job_id === '3').country === 'ae');
  check('SmartRecruiters', 'Each posting arrives with its text', first.jobs.every((j) => /Do the work of posting/.test(j.description) && /Three years/.test(j.description)), first.jobs[0].description);
  check('SmartRecruiters', 'The reading is accounted for', first.runs.length === 1 && first.runs[0].ok === true && first.runs[0].listed === 3 && first.runs[0].ms >= 0);
  asked.length = 0;
  const known = new Set(first.jobs.filter((j) => j.source_job_id !== '3').map((j) => j.id));
  const again = await fetchAll(SR, { fetchImpl: sr(null), known });
  check('SmartRecruiters', 'What is already stored with its text is not read again',
    asked.filter((u) => !u.includes('country=')).length === 1 && again.jobs.filter((j) => j.keep_description).length === 2 && again.jobs.find((j) => j.source_job_id === '3').description.length > 0);
  const broken = await fetchAll(SR, { fetchImpl: sr('2') });
  check('SmartRecruiters', 'A page that will not load: left out, and the read marked incomplete',
    broken.jobs.length === 2 && !broken.jobs.some((j) => j.source_job_id === '2') && broken.partial.length === 1 && /1 of 3/.test(broken.partial[0].why), JSON.stringify(broken.partial));
  const capped = await fetchAll(SR, { fetchImpl: sr(null), maxDetails: 1 });
  check('SmartRecruiters', 'A large first read is spread over passes, not stored without text',
    capped.jobs.length === 1 && capped.partial.length === 1 && capped.jobs.every((j) => j.description));
}

// "Remote" with a place attached is remote from that place. Every string here is one a board
// really sent; 188 like the first group were on offer to people in Riyadh.
{
  const served = (location, arrangement = 'Remote') => servesRegion({ location, arrangement, country: placeOf(location).country });
  const AWAY = ['Remote - Americas', 'Europe - Remote', 'Remote, United States', 'California, USA, Remote', 'Taiwan (Remote)',
    'Remote - North America - Europe', 'Remote, Ontario, Canada', 'Remote - UK', 'LATAM - Remote', 'South Africa (Remote)',
    'Remote - Americas or EU', 'France, Remote; Spain, Remote; The Netherlands, Remote', 'US, Canada (Remote / Onsite)',
    'Atlanta, Georgia; Austin, Texas; Remote, Washington D.C.', 'APAC - Remote; Hong Kong SAR', 'India', 'Syrian Arab Republic',
    'Remote - CA', 'Remote - AZ; Remote - FL; Remote - GA', 'Foster City, CA', 'Remote - SF Bay Area', 'NYC (SoHo)', 'NAMER', 'Halifax'];
  const wrong = AWAY.filter((l) => served(l));
  check('Region', 'Remote from somewhere else is not offered here', wrong.length === 0, wrong.join(' | '));
  const HERE = ['Remote', 'Remote - EMEA', 'EMEA; Remote Roles - EMEA', 'Remote - Global Anywhere', 'APAC; EMEA; Remote Roles - EMEA',
    'APAC - Remote; LATAM - Remote; Middle East - Remote', 'Remote, Worldwide', 'Remote - MENA', 'Remote (Africa)', 'عن بعد'];
  const lost = HERE.filter((l) => !served(l));
  check('Region', 'Remote from anywhere, or from an area that includes us, stays', lost.length === 0, lost.join(' | '));
  check('Region', 'A posting for here and elsewhere is a posting for here',
    placeOf('Dubai, UAE; London, UK').country === 'ae' && served('Riyadh; New York', null) && placeOf('Remote - Saudi Arabia or UK').country === 'sa');
  check('Region', '"Medina, Ohio" is not Medina', placeOf('Medina, Ohio, USA').country === null && placeOf('Medina, Ohio, USA').elsewhere === true
    && placeOf('Cairo, Illinois').elsewhere === true);
  check('Region', 'Medina and Cairo themselves are untouched', placeOf('Medina, Saudi Arabia').country === 'sa' && placeOf('Madinah').country === 'sa'
    && placeOf('Cairo, Egypt').country === 'eg' && placeOf('Cairo').country === 'eg');
  check('Region', 'A state code is read only where one is written: capitals, after a comma or a dash',
    served('Remote or hybrid') && served('Remote - in office two days') && served('Work from home, ok with travel') && placeOf('Riyadh, CA').country === 'sa');
  check('Region', 'A place nobody listed is not called elsewhere', placeOf('Remote - Timbuktu').elsewhere === false && served('Remote - Timbuktu'));
  check('Region', 'Not remote and not here was never offered', !served('Somewhere unknown', null));
}

// Re-posting. The same role comes back with a new id every year, and all of them were being
// shown as current; the fingerprint is what lets the newest stand in for the rest.
const fp = (t, c, city) => fingerprintOf({ title: t, company: c, city });
check('Dedup', 'A re-posted role matches its earlier posting',
  fp('Vice President - Development', 'Aldar', 'abu dhabi') === fp('Vice President - Development', 'Aldar', 'abu dhabi'));
check('Dedup', 'Seniority words do not split one role in two',
  fp('Senior Product Manager', 'Tamara', 'riyadh') === fp('Product Manager', 'Tamara', 'riyadh'));
check('Dedup', 'A gender tag does not make a new job',
  fp('Data Analyst (m/f/d)', 'Mozn', 'riyadh') === fp('Data Analyst', 'Mozn', 'riyadh'));
check('Dedup', 'A legal suffix does not make a new company',
  fp('Data Analyst', 'Mozn Inc', 'riyadh') === fp('Data Analyst', 'Mozn', 'riyadh'));
check('Dedup', 'Different roles stay different',
  fp('Data Analyst', 'Mozn', 'riyadh') !== fp('Data Engineer', 'Mozn', 'riyadh'));
check('Dedup', 'The same role in another city stays separate',
  fp('Data Analyst', 'Mozn', 'riyadh') !== fp('Data Analyst', 'Mozn', 'jeddah'));

// Link checking reaches employer pages, which is a different set of hosts from the feed APIs.
check('Safety', 'A board posting page is checkable', linkHostAllowed('https://jobs.lever.co/aldar/abc'));
check('Safety', 'A Recruitee tenant is checkable', linkHostAllowed('https://unifonic.recruitee.com/o/x'));
check('Safety', 'Somewhere else is not checked', !linkHostAllowed('https://evil.example.com/x'));
check('Safety', 'A look-alike is not checked', !linkHostAllowed('https://jobs.lever.co.attacker.net/x'));
check('Safety', 'Rubbish is not checked', !linkHostAllowed('not a url'));

// Greenhouse and Workable serve a "not found" page with status 200, so the page cannot be
// the question. Each board's own API is asked instead.
check('Links', 'Greenhouse is asked through its API, not its page',
  probeUrlFor({ source: 'greenhouse:tamara', source_job_id: '42', url: 'https://job-boards.greenhouse.io/tamara/jobs/42' })
    === 'https://boards-api.greenhouse.io/v1/boards/tamara/jobs/42');
check('Links', 'Workable too',
  probeUrlFor({ source: 'workable:salla', source_job_id: 'ABC', url: 'https://apply.workable.com/salla/j/ABC/' })
    === 'https://apply.workable.com/api/v1/accounts/salla/jobs/ABC');
check('Links', 'Ashby answers honestly on its own page',
  probeUrlFor({ source: 'ashby:leantech', source_job_id: 'x', url: 'https://jobs.ashbyhq.com/leantech/x' })
    === 'https://jobs.ashbyhq.com/leantech/x');
check('Links', 'Recruitee is asked at its tenant, not the employer domain',
  probeUrlFor({ source: 'recruitee:unifonic', source_job_id: '2765217', url: 'https://jobs.unifonic.com/o/x' })
    === 'https://unifonic.recruitee.com/api/offers/2765217');
check('Links', 'A job with no source id cannot be asked about',
  probeUrlFor({ source: 'greenhouse:tamara', source_job_id: '' }) === null);

// 404 means gone; a timeout means we do not know, and must not close a live job.
const fake = (status) => () => Promise.resolve({ status });
check('Links', 'A 404 marks the posting gone',
  (await checkLink('https://jobs.lever.co/x/1', { fetchImpl: fake(404) })).ok === false);
check('Links', 'A 410 marks it gone too',
  (await checkLink('https://jobs.lever.co/x/1', { fetchImpl: fake(410) })).ok === false);
check('Links', 'A 200 keeps it',
  (await checkLink('https://jobs.lever.co/x/1', { fetchImpl: fake(200) })).ok === true);
check('Links', 'A server error is not an answer',
  (await checkLink('https://jobs.lever.co/x/1', { fetchImpl: fake(500) })).ok === true);
check('Links', 'A network failure decides nothing',
  (await checkLink('https://jobs.lever.co/x/1', { fetchImpl: () => Promise.reject(new Error('boom')) })).ok === null);
check('Links', 'An unlisted host is skipped, not failed',
  (await checkLink('https://elsewhere.test/x', { fetchImpl: fake(404) })).ok === null);

// ── the one POST this package may make ──────────────────────────────────────
// Workday publishes job search as a POST, so the rule is stated by what it protects rather
// than by the verb: a job search, to a Workday careers host, and nothing else anywhere. These
// are the ways someone would try to widen that.
check('Safety', 'A Workday job search is allowed',
  searchPostAllowed('https://nvidia.wd5.myworkdayjobs.com/wday/cxs/nvidia/Site/jobs'));
check('Safety', 'Another path on the same host is refused',
  !searchPostAllowed('https://nvidia.wd5.myworkdayjobs.com/wday/cxs/nvidia/Site/apply'));
check('Safety', 'A job detail path is refused for POST',
  !searchPostAllowed('https://nvidia.wd5.myworkdayjobs.com/wday/cxs/nvidia/Site/jobs/US/x_JR1'));
check('Safety', 'A path that merely ends in /jobs elsewhere is refused',
  !searchPostAllowed('https://nvidia.wd5.myworkdayjobs.com/anything/jobs'));
check('Safety', 'A look-alike host is refused',
  !searchPostAllowed('https://myworkdayjobs.com.attacker.net/wday/cxs/a/b/jobs'));
check('Safety', 'A tenant without a data-centre segment is refused',
  !searchPostAllowed('https://nvidia.myworkdayjobs.com/wday/cxs/nvidia/Site/jobs'));
check('Safety', 'Plain http is refused',
  !searchPostAllowed('http://nvidia.wd5.myworkdayjobs.com/wday/cxs/nvidia/Site/jobs'));
check('Safety', 'Every other host in the world is refused',
  !searchPostAllowed('https://boards-api.greenhouse.io/v1/boards/x/jobs') &&
  !searchPostAllowed('https://apply.workable.com/api/v1/accounts/x/jobs') &&
  !searchPostAllowed('https://example.com/wday/cxs/a/b/jobs'));
check('Safety', 'searchJson refuses anywhere else outright',
  await searchJson('https://example.com/wday/cxs/a/b/jobs', {}, { fetchImpl: () => { throw new Error('must not be called'); } })
    .then(() => false, (e) => e instanceof BlockedHost));

// The body is built inside, from three numbers and a string — nothing a caller hands over
// can become a payload, which is what stops this from ever submitting anything.
let sentBody = null, sentMethod = null;
await searchJson('https://nvidia.wd5.myworkdayjobs.com/wday/cxs/nvidia/Site/jobs',
  { limit: 9999, offset: -5, searchText: 'x'.repeat(500) },
  { fetchImpl: (u, init) => { sentMethod = init.method; sentBody = JSON.parse(init.body); return Promise.resolve({ ok: true, status: 200, json: async () => ({}) }); } });
check('Safety', 'It sends POST and only a search', sentMethod === 'POST' &&
  Object.keys(sentBody).sort().join(',') === 'appliedFacets,limit,offset,searchText');
check('Safety', 'Absurd paging is clamped, not passed through',
  sentBody.limit === 20 && sentBody.offset === 0 && sentBody.searchText.length === 80);

// The allowlist.
let blocked = null;
try { await getJson('https://api.openai.com/v1/chat', { fetchImpl }); } catch (e) { blocked = e; }
check('Safety', 'A host outside the allowlist is refused', blocked instanceof BlockedHost);

// Recruitee hands every customer its own host, so that one suffix is pinned rather than
// listed. A suffix rule is a door: these are the ways someone would try to walk through it.
check('Safety', 'A real Recruitee tenant is allowed', hostAllowed('unifonic.recruitee.com'));
check('Safety', 'A look-alike domain is refused', !hostAllowed('recruitee.com.attacker.net'));
check('Safety', 'A deeper label under the suffix is refused', !hostAllowed('a.b.recruitee.com'));
check('Safety', 'The bare suffix is refused', !hostAllowed('recruitee.com'));
check('Safety', 'A host with userinfo is refused', !hostAllowed('evil@x.recruitee.com'));
check('Safety', 'A host with a port is refused', !hostAllowed('x.recruitee.com:8080'));
check('Safety', 'Another vendor is still refused', !hostAllowed('api.example.com'));
check('Safety', 'Only hiring-system hosts are allowed',
  ALLOWED_HOSTS.every((h) => /greenhouse|lever|ashby|workable|smartrecruiters/.test(h)));
check('Safety', 'An employer\'s own career host is named outright, and only a careers host',
  EMPLOYER_CAREER_HOSTS.every((h) => /^careers\.[a-z0-9-]+(\.[a-z]{2,3}){1,2}$/.test(h)));
// This used to assert "no POST appears in this file", which stopped being the right question
// the day Workday was added — its job search is a POST. The property that actually matters is
// that nothing here can write: the only non-GET in the file is the one search, and no adapter
// builds a request method of its own.
{
  const src = await (await import('node:fs/promises')).readFile(new URL('../src/sources.js', import.meta.url), 'utf8');
  const writes = src.match(/method:\s*['"]?(POST|PUT|PATCH|DELETE)/gi) || [];
  check('Safety', 'Nothing in the reader writes', writes.length === 1 && /POST/i.test(writes[0]),
    writes.join(', ') || 'none');
  check('Safety', 'And that one POST lives in the search function',
    /export async function searchJson[\s\S]*?method: 'POST'/.test(src));
  check('Safety', 'No adapter chooses its own method',
    !/ADAPTERS[\s\S]*method:\s*['"](POST|PUT|PATCH|DELETE)/i.test(src));
}

// What may be queued for the extension has to be exactly what the extension has a script on.
{
  const manifest = JSON.parse(await (await import('node:fs/promises')).readFile(new URL('../../../extension/manifest.json', import.meta.url), 'utf8'));
  const pages = manifest.content_scripts[0].matches.map((m) => m.replace('*.', 'x.').replace('/*', '/job/1'));
  const measuredOut = (u) => NOT_QUEUED.some((re) => re.test(new URL(u).hostname));
  const refused = pages.filter((u) => !autoApplyable(u) && !measuredOut(u));
  check('Applying', 'Every page the extension fills may be queued, but for the ones measured not to work', refused.length === 0, refused.join(', '));
  check('Applying', 'SmartRecruiters is applied to by hand: from the queue its form is never reached',
    !autoApplyable('https://jobs.smartrecruiters.com/Acme/123-analyst') && !autoApplyable('https://careers.smartrecruiters.com/Acme/x'));
  check('Applying', 'A Workday job is never queued', !autoApplyable('https://cisco.wd5.myworkdayjobs.com/Cisco_Careers/job/Riyadh/X_1'));
  check('Applying', 'Nor SuccessFactors, nor an employer\'s own site',
    !autoApplyable('https://career5.successfactors.eu/career?company=x') && !autoApplyable('https://careers.datadoghq.com/detail/1/'));
  check('Applying', 'A look-alike host is refused', !autoApplyable('https://evilgreenhouse.io/x') && !autoApplyable('https://apply.workable.com.evil.io/j/1'));
  check('Applying', 'Greenhouse on its newer board is allowed', autoApplyable('https://job-boards.eu.greenhouse.io/binance/jobs/5024608101'));
  check('Applying', 'Junk is not a URL', !autoApplyable('') && !autoApplyable(null) && !autoApplyable('http://jobs.lever.co/a/b'));
}

check('Places', 'Arabic city names are understood', placeOf('الرياض، السعودية').city === 'riyadh');
check('Places', 'A country with no city still resolves', placeOf('Saudi Arabia').country === 'sa' && placeOf('Saudi Arabia').city === null);

let fail = 0;
for (const r of results) {
  if (!r.pass) fail++;
  console.log((r.pass ? 'PASS ' : 'FAIL ') + (r.g + '          ').slice(0, 12) + r.n + (r.pass ? '' : '  <-- ' + r.detail));
}
console.log(`\n${results.length - fail}/${results.length} passed`);
process.exit(fail ? 1 : 0);
