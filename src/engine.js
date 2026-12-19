// Lekket engine: pure functions, no DOM, no network.
// Works in the browser (ES module) and in Node (node --test).

// ---------- CSV ----------
// Detects the delimiter from the header line (comma, semicolon or tab), so a
// semicolon file can carry unquoted "1,000" amounts.
export function detectDelimiter(text) {
  const first = text.replace(/^\uFEFF/, '').split(/\r?\n/)[0] || '';
  const counts = [',', ';', '\t'].map(d => [d, first.split(d).length - 1]);
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 0 ? counts[0][0] : ',';
}

export function parseCSV(text) {
  const rows = [];
  let row = [], field = '', inQuotes = false;
  const s = text.replace(/^\uFEFF/, '');
  const delim = detectDelimiter(s);
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQuotes) {
      if (c === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === delim) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some(v => v.trim() !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some(v => v.trim() !== '')) rows.push(row);
  if (!rows.length) return { header: [], records: [] };
  const header = rows[0].map(h => h.trim());
  const records = rows.slice(1).map(r => Object.fromEntries(header.map((h, j) => [h, (r[j] ?? '').trim()])));
  return { header, records };
}

// ---------- Column mapping ----------
export const FIELDS = {
  member_id: ['member_id', 'member', 'member no', 'member number', 'acct', 'account', 'id', 'አባል'],
  loan_id: ['loan_id', 'loan no', 'loan number', 'loan'],
  disbursed: ['disbursed', 'disbursed_date', 'disbursement date', 'date disbursed', 'start date', 'issue date'],
  principal: ['principal', 'loan amount', 'amount', 'disbursed amount', 'loan_amount'],
  term_months: ['term_months', 'term', 'tenor', 'months', 'duration'],
  outstanding: ['outstanding', 'outstanding_balance', 'balance', 'loan balance', 'remaining'],
  days_past_due: ['days_past_due', 'dpd', 'days overdue', 'arrears days', 'days in arrears', 'overdue days'],
  savings: ['savings', 'savings_balance', 'deposits', 'saving balance', 'compulsory savings'],
  tenure_months: ['tenure_months', 'membership_months', 'months as member', 'member since months', 'tenure'],
  guarantors: ['guarantors', 'guarantor_count', 'no of guarantors', 'guarantor'],
};

const norm = s => s.toLowerCase().replace(/[^a-z0-9\u1200-\u137f]+/g, ' ').trim();

export function autoMap(header) {
  const map = {};
  const used = new Set();
  // Pass 1: exact matches for every field. Pass 2: partial matches, longest synonym first.
  for (const [field, synonyms] of Object.entries(FIELDS)) {
    const syn = synonyms.map(norm);
    const hit = header.find(h => !used.has(h) && syn.includes(norm(h)));
    if (hit) { map[field] = hit; used.add(hit); }
  }
  const partial = [];
  for (const [field, synonyms] of Object.entries(FIELDS)) {
    if (map[field]) continue;
    for (const s of synonyms.map(norm)) {
      if (s.length < 5) continue;
      for (const h of header) if (norm(h).includes(s)) partial.push({ field, h, len: s.length });
    }
  }
  partial.sort((a, b) => b.len - a.len);
  for (const { field, h } of partial) {
    if (map[field] || used.has(h)) continue;
    map[field] = h; used.add(h);
  }
  return map;
}

export const REQUIRED = ['member_id', 'principal', 'outstanding', 'days_past_due'];

const num = v => {
  if (v === undefined || v === null || v === '') return NaN;
  const n = Number(String(v).replace(/[,\s]|ETB|birr/gi, ''));
  return n;
};

export function toLoans(records, map) {
  const loans = [], problems = [];
  records.forEach((r, i) => {
    const get = f => (map[f] ? r[map[f]] : undefined);
    const loan = {
      row: i + 2,
      member_id: String(get('member_id') ?? '').trim(),
      loan_id: String(get('loan_id') ?? '').trim() || `L${i + 1}`,
      disbursed: get('disbursed') ? new Date(get('disbursed')) : null,
      principal: num(get('principal')),
      term_months: num(get('term_months')),
      outstanding: num(get('outstanding')),
      days_past_due: num(get('days_past_due')),
      savings: num(get('savings')),
      tenure_months: num(get('tenure_months')),
      guarantors: num(get('guarantors')),
    };
    if (!loan.member_id) problems.push({ row: loan.row, issue: 'missing member id' });
    else if (!(loan.principal > 0)) problems.push({ row: loan.row, issue: 'principal is not a positive number' });
    else if (!(loan.outstanding >= 0)) problems.push({ row: loan.row, issue: 'outstanding balance is not a number' });
    else if (!(loan.days_past_due >= 0)) problems.push({ row: loan.row, issue: 'days past due is not a number' });
    else {
      if (loan.outstanding > loan.principal * 1.5) problems.push({ row: loan.row, issue: 'outstanding is over 150% of principal (kept, please check)', warn: true });
      if (loan.disbursed && isNaN(loan.disbursed)) loan.disbursed = null;
      if (loan.outstanding === 0) problems.push({ row: loan.row, issue: 'fully repaid (zero balance), left out of the risk figures', warn: true });
      loans.push(loan);
    }
  });
  return { loans, problems };
}

// ---------- Portfolio metrics ----------
export const BUCKETS = [
  { key: 'current', min: 0, max: 0 },
  { key: 'd1_30', min: 1, max: 30 },
  { key: 'd31_60', min: 31, max: 60 },
  { key: 'd61_90', min: 61, max: 90 },
  { key: 'd90p', min: 91, max: Infinity },
];

export function portfolio(loans) {
  const active = loans.filter(l => l.outstanding > 0);
  const total = active.reduce((a, l) => a + l.outstanding, 0);
  const par = d => total ? active.filter(l => l.days_past_due > d).reduce((a, l) => a + l.outstanding, 0) / total : 0;
  const buckets = BUCKETS.map(b => {
    const ls = active.filter(l => l.days_past_due >= b.min && l.days_past_due <= b.max);
    return { ...b, count: ls.length, amount: ls.reduce((a, l) => a + l.outstanding, 0) };
  });
  const savingsCovered = active.reduce((a, l) => a + Math.min(l.outstanding, l.savings > 0 ? l.savings : 0), 0);
  return {
    loans: active.length,
    members: new Set(active.map(l => l.member_id)).size,
    outstanding: total,
    par1: par(0), par30: par(30), par90: par(90),
    buckets,
    savingsCover: total ? savingsCovered / total : 0,
    defaults: active.filter(l => l.days_past_due > 90).length,
  };
}

// ---------- Default-rate bounds for small books ----------
// Regularised incomplete beta I_x(a,b), Numerical Recipes continued fraction.
function lgamma(z) {
  const g = 7, c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
    -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - lgamma(1 - z);
  z -= 1;
  let x = c[0];
  for (let i = 1; i < g + 2; i++) x += c[i] / (z + i);
  const t = z + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}
function betacf(a, b, x) {
  const MAXIT = 300, EPS = 3e-14, FPMIN = 1e-300;
  let qab = a + b, qap = a + 1, qam = a - 1, c = 1, d = 1 - qab * x / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d; let h = d;
  for (let m = 1; m <= MAXIT; m++) {
    const m2 = 2 * m;
    let aa = m * (b - m) * x / ((qam + m2) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d; h *= d * c;
    aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d; const del = d * c; h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}
export function betaInc(x, a, b) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? bt * betacf(a, b, x) / a : 1 - bt * betacf(b, a, 1 - x) / b;
}
export function betaQuantile(p, a, b) {
  let lo = 0, hi = 1;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (betaInc(mid, a, b) < p) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

// One-sided upper bounds on the default probability given k defaults in n loans.
export function defaultBounds(k, n, conf = 0.95) {
  if (!(n > 0)) return null;
  const alpha = 1 - conf;
  const exact = k >= n ? 1 : betaQuantile(conf, k + 1, n - k);           // Clopper-Pearson
  const jeffreys = k >= n ? 1 : betaQuantile(conf, k + 0.5, n - k + 0.5);  // Bayesian, Jeffreys prior
  const ruleOfThree = k === 0 ? Math.min(1, -Math.log(alpha) / n) : null;
  return { k, n, conf, observed: k / n, exact, jeffreys, ruleOfThree };
}

// ---------- Borrower scorecard ----------
// Transparent points, 0 to 100, higher = riskier. Each factor reports its points so the
// loan committee can see why a member is flagged.
export function expectedBalance(loan, asOf) {
  if (!loan.disbursed || !(loan.term_months > 0)) return null;
  const months = (asOf - loan.disbursed) / (1000 * 60 * 60 * 24 * 30.4375);
  const share = Math.min(1, Math.max(0, months / loan.term_months));
  return loan.principal * (1 - share);
}

export function scoreLoan(loan, asOf = new Date()) {
  const f = [];
  const add = (key, pts, detail) => { if (pts > 0) f.push({ key, pts, detail }); };
  const dpd = loan.days_past_due;
  add('arrears', dpd > 90 ? 40 : dpd > 60 ? 32 : dpd > 30 ? 24 : dpd > 7 ? 14 : dpd > 0 ? 6 : 0, `${dpd} days past due`);
  const exp = expectedBalance(loan, asOf);
  if (exp !== null && loan.principal > 0) {
    const slip = (loan.outstanding - exp) / loan.principal;
    add('slip', slip > 0.3 ? 20 : slip > 0.15 ? 13 : slip > 0.05 ? 6 : 0, `${Math.round(slip * 100)}% of the loan behind schedule`);
  }
  if (loan.savings >= 0 && loan.outstanding > 0) {
    const cover = loan.savings / loan.outstanding;
    add('cover', cover < 0.1 ? 15 : cover < 0.25 ? 10 : cover < 0.5 ? 5 : 0, `savings cover ${Math.round(cover * 100)}% of balance`);
  }
  if (loan.tenure_months >= 0) add('tenure', loan.tenure_months < 12 ? 10 : loan.tenure_months < 24 ? 5 : 0, `member for ${loan.tenure_months} months`);
  if (loan.guarantors >= 0) add('guarantors', loan.guarantors === 0 ? 10 : loan.guarantors === 1 ? 4 : 0, `${loan.guarantors} guarantor${loan.guarantors === 1 ? '' : 's'}`);
  if (loan.term_months > 0) add('term', loan.term_months > 36 ? 5 : 0, `${loan.term_months}-month term`);
  const score = Math.min(100, f.reduce((a, x) => a + x.pts, 0));
  const band = score >= 60 ? 'E' : score >= 40 ? 'D' : score >= 25 ? 'C' : score >= 12 ? 'B' : 'A';
  f.sort((a, b) => b.pts - a.pts);
  return { score, band, reasons: f, action: actionFor(band, loan) };
}

export function actionFor(band, loan) {
  if (band === 'E') return loan.days_past_due > 90 ? 'recover' : 'visit';
  if (band === 'D') return 'visit';
  if (band === 'C') return 'call';
  return 'none';
}

// ---------- Full analysis ----------
export function analyse(loans, { asOf = new Date(), conf = 0.95, lgd = 0.45 } = {}) {
  const p = portfolio(loans);
  const scored = loans.filter(l => l.outstanding > 0).map(l => ({ ...l, ...scoreLoan(l, asOf) }))
    .sort((a, b) => b.score - a.score || b.outstanding - a.outstanding);
  const bounds = defaultBounds(p.defaults, p.loans, conf);
  // Stressed loss if the true default rate sat at the upper bound, net of savings that can be offset.
  const netExposure = scored.reduce((a, l) => a + Math.max(0, l.outstanding - Math.max(0, l.savings || 0)), 0);
  const stressedLoss = bounds ? netExposure * bounds.exact * lgd : 0;
  const bands = ['A', 'B', 'C', 'D', 'E'].map(b => {
    const ls = scored.filter(l => l.band === b);
    return { band: b, count: ls.length, amount: ls.reduce((a, l) => a + l.outstanding, 0) };
  });
  return { portfolio: p, scored, bounds, netExposure, stressedLoss, lgd, bands, asOf };
}

// ---------- Board summary ----------
const pct = (x, d = 1) => `${(x * 100).toFixed(d)}%`;
const birr = x => `ETB ${Math.round(x).toLocaleString('en-US')}`;

export function boardSummary(a, lang = 'en') {
  const p = a.portfolio, b = a.bounds;
  const watch = a.scored.filter(l => l.band === 'D' || l.band === 'E');
  const watchAmt = watch.reduce((s, l) => s + l.outstanding, 0);
  const calls = a.scored.filter(l => l.action === 'call').length;
  const visits = a.scored.filter(l => l.action === 'visit').length;
  if (lang === 'am') {
    return [
      `የብድር ፖርትፎሊዮ ጤና፦ ${p.loans} ንቁ ብድሮች፣ ጠቅላላ ቀሪ ሂሳብ ${birr(p.outstanding)}።`,
      `ከ30 ቀን በላይ ያለፈባቸው ብድሮች (PAR30) ${pct(p.par30)} ናቸው፤ ከ90 ቀን በላይ (PAR90) ${pct(p.par90)}።`,
      p.defaults === 0
        ? `እስካሁን የተበላሸ ብድር የለም፤ ሆኖም ከ${p.loans} ብድሮች ብቻ በ${pct(b.conf, 0)} እርግጠኝነት እውነተኛው የብድር አለመመለስ መጠን እስከ ${pct(b.exact)} ሊደርስ ይችላል።`
        : `${p.defaults} ብድሮች ከ90 ቀን በላይ ዘግይተዋል፤ በ${pct(b.conf, 0)} እርግጠኝነት እውነተኛው መጠን እስከ ${pct(b.exact)} ሊደርስ ይችላል።`,
      `ከፍተኛ ስጋት (D እና E) ያላቸው ${watch.length} ብድሮች ${birr(watchAmt)} ይይዛሉ። ${visits} አባላትን መጎብኘት እና ${calls} አባላትን መደወል ይመከራል።`,
      `በከፋ ሁኔታ የሚጠበቀው ኪሳራ (ቁጠባ ከተቀነሰ በኋላ)፦ ${birr(a.stressedLoss)}።`,
    ];
  }
  return [
    `Loan book health: ${p.loans} active loans to ${p.members} members, ${birr(p.outstanding)} outstanding.`,
    `Portfolio at risk over 30 days (PAR30) is ${pct(p.par30)}; over 90 days (PAR90) is ${pct(p.par90)}.`,
    p.defaults === 0
      ? `No loan has defaulted yet, but with only ${p.loans} loans we can say with ${pct(b.conf, 0)} confidence that the true default rate is below ${pct(b.exact)}, not that it is zero.`
      : `${p.defaults} loans are over 90 days late. With ${pct(b.conf, 0)} confidence the true default rate is below ${pct(b.exact)}.`,
    `${watch.length} loans in risk bands D and E hold ${birr(watchAmt)}. Recommended this week: ${visits} member visits and ${calls} reminder calls.`,
    `Stressed loss if defaults reached that bound, after offsetting members' savings: ${birr(a.stressedLoss)}.`,
  ];
}

export function toCSV(scored) {
  const cols = ['member_id', 'loan_id', 'principal', 'outstanding', 'days_past_due', 'savings', 'score', 'band', 'action', 'top_reasons'];
  const esc = v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
  const lines = [cols.join(',')];
  for (const l of scored) {
    lines.push([l.member_id, l.loan_id, l.principal, l.outstanding, l.days_past_due, isNaN(l.savings) ? '' : l.savings,
      l.score, l.band, l.action, l.reasons.slice(0, 2).map(r => r.detail).join('; ')].map(esc).join(','));
  }
  return lines.join('\n');
}
