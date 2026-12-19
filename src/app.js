import { parseCSV, autoMap, toLoans, analyse, boardSummary, toCSV, defaultBounds, FIELDS, REQUIRED } from './engine.js';

const $ = s => document.querySelector(s);
const state = { header: [], records: [], map: {}, lang: 'en', filter: 'watch', conf: 0.95, lgd: 0.45, asOf: new Date(), name: '' };

const LABELS = {
  member_id: 'Member ID', loan_id: 'Loan ID', disbursed: 'Disbursement date', principal: 'Loan amount',
  term_months: 'Term (months)', outstanding: 'Outstanding balance', days_past_due: 'Days past due',
  savings: 'Savings balance', tenure_months: 'Months as member', guarantors: 'Guarantors',
};
const BUCKET_LABEL = { current: 'Current', d1_30: '1–30', d31_60: '31–60', d61_90: '61–90', d90p: '90+' };
const BAND_COLOR = { A: 'var(--A)', B: 'var(--B)', C: 'var(--C)', D: 'var(--D)', E: 'var(--E)' };
const ACTION_LABEL = { recover: 'Start recovery', visit: 'Visit member and guarantors', call: 'Reminder call', none: 'No action' };
const birr = x => `ETB ${Math.round(x).toLocaleString('en-US')}`;
const pct = (x, d = 1) => `${(x * 100).toFixed(d)}%`;
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------- loading ----------
function load(text, name) {
  const { header, records } = parseCSV(text);
  Object.assign(state, { header, records, map: autoMap(header), name });
  renderMapping();
  run();
}
$('#file').addEventListener('change', e => { const f = e.target.files[0]; if (f) f.text().then(t => load(t, f.name)); });
const drop = $('#drop');
['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', e => { const f = e.dataTransfer.files[0]; if (f) f.text().then(t => load(t, f.name)); });
drop.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') $('#file').click(); });
$('#demo').addEventListener('click', async () => {
  const t = await (await fetch('sample/demo-sacco-loans.csv')).text();
  state.asOf = new Date('2026-12-15');
  load(t, 'demo-sacco-loans.csv');
});

// ---------- mapping ----------
function renderMapping() {
  $('#mapping').classList.remove('hidden');
  const grid = $('#map-grid');
  grid.innerHTML = Object.keys(FIELDS).map(f => {
    const req = REQUIRED.includes(f);
    const opts = ['<option value="">— not in file —</option>', ...state.header.map(h => `<option ${state.map[f] === h ? 'selected' : ''}>${esc(h)}</option>`)].join('');
    return `<label class="${req && !state.map[f] ? 'missing' : ''}">${LABELS[f]}${req ? ' *' : ''}<select data-f="${f}">${opts}</select></label>`;
  }).join('');
  grid.querySelectorAll('select').forEach(s => s.addEventListener('change', () => {
    if (s.value) state.map[s.dataset.f] = s.value; else delete state.map[s.dataset.f];
    renderMapping(); run();
  }));
}

// ---------- analysis ----------
function run() {
  const missing = REQUIRED.filter(f => !state.map[f]);
  const status = $('#map-status');
  if (missing.length) {
    status.textContent = `Missing: ${missing.map(f => LABELS[f]).join(', ')}`; status.className = 'pill warn';
    $('#results').classList.add('hidden'); return;
  }
  const { loans, problems } = toLoans(state.records, state.map);
  const errors = problems.filter(p => !p.warn);
  status.textContent = `${loans.length} loans read${errors.length ? `, ${errors.length} rows need fixing` : ', every row passed'}`;
  status.className = errors.length ? 'pill warn' : 'pill';
  $('#problems').innerHTML = problems.length
    ? `<details><summary>${problems.length} row${problems.length > 1 ? 's' : ''} to check in ${esc(state.name)}</summary><ul>${problems.map(p => `<li>Row ${p.row}: ${esc(p.issue)}</li>`).join('')}</ul></details>` : '';
  if (!loans.length) { $('#results').classList.add('hidden'); return; }
  state.analysis = analyse(loans, { asOf: state.asOf, conf: state.conf, lgd: state.lgd });
  $('#results').classList.remove('hidden');
  render();
}

function render() {
  const a = state.analysis, p = a.portfolio, b = a.bounds;
  $('#asof').textContent = `As of ${a.asOf.toISOString().slice(0, 10)} · ${state.name}`;
  $('#kpis').innerHTML = [
    ['Outstanding', birr(p.outstanding), `${p.loans} loans, ${p.members} members`],
    ['PAR30', pct(p.par30), 'share of balance over 30 days late', p.par30 > 0.1 ? 'alert' : 'good'],
    ['PAR90', pct(p.par90), 'share of balance over 90 days late', p.par90 > 0.05 ? 'alert' : 'good'],
    ['Savings cover', pct(p.savingsCover, 0), 'of balances backed by own savings'],
    [`Default bound (${pct(b.conf, 0)})`, pct(b.exact), `true default rate is below this`],
  ].map(([l, v, s, cls = '']) => `<div class="kpi ${cls}"><div class="l">${l}</div><div class="v">${v}</div><div class="l">${s}</div></div>`).join('');
  $('#ageing').innerHTML = barChart(p.buckets.map(x => ({ label: BUCKET_LABEL[x.key], value: x.amount, sub: `${x.count} loans`, color: x.key === 'current' ? 'var(--A)' : x.key === 'd1_30' ? 'var(--C)' : x.key === 'd90p' ? 'var(--E)' : 'var(--D)' })));
  $('#bands').innerHTML = barChart(a.bands.map(x => ({ label: x.band, value: x.amount, sub: `${x.count} loans`, color: BAND_COLOR[x.band] })));
  renderBound();
  renderTable();
  renderSummary();
}

function barChart(items) {
  const W = 520, H = 210, pad = 34, max = Math.max(1, ...items.map(i => i.value));
  const bw = (W - pad * 2) / items.length;
  const bars = items.map((it, i) => {
    const h = (it.value / max) * (H - 70), x = pad + i * bw + 8, y = H - 40 - h;
    return `<rect x="${x}" y="${y}" width="${bw - 16}" height="${h}" rx="5" fill="${it.color}"></rect>
      <text x="${x + (bw - 16) / 2}" y="${y - 6}" text-anchor="middle" font-size="12" font-weight="600">${it.value >= 1e6 ? (it.value / 1e6).toFixed(2) + 'M' : Math.round(it.value / 1000) + 'k'}</text>
      <text x="${x + (bw - 16) / 2}" y="${H - 22}" text-anchor="middle" font-size="13" font-weight="600">${it.label}</text>
      <text x="${x + (bw - 16) / 2}" y="${H - 6}" text-anchor="middle" font-size="11" fill="#5d6b63">${it.sub}</text>`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img">${bars}</svg>`;
}

function renderBound() {
  const a = state.analysis, b = a.bounds, p = a.portfolio;
  $('#bound-text').innerHTML = p.defaults === 0
    ? `No loan in this book has defaulted yet. With only <b>${p.loans}</b> loans, the honest statement is that the true default rate is <b>below ${pct(b.exact)}</b> at ${pct(b.conf, 0)} confidence (Jeffreys ${pct(b.jeffreys)}, rule of three ${pct(b.ruleOfThree)}). If it sat at that bound, the stressed loss after savings offsets would be <b>${birr(a.stressedLoss)}</b>.`
    : `<b>${p.defaults}</b> of ${p.loans} loans are over 90 days late (${pct(b.observed)}). The true default rate is below <b>${pct(b.exact)}</b> at ${pct(b.conf, 0)} confidence (Jeffreys ${pct(b.jeffreys)}). Stressed loss at that bound after savings offsets: <b>${birr(a.stressedLoss)}</b>.`;
  // Curve of the zero-default bound against book size, with this book marked.
  const W = 520, H = 230, L = 46, R = 16, T = 14, B = 36;
  const ns = []; for (let n = 10; n <= 600; n += 5) ns.push(n);
  const k = p.defaults;
  const pts = ns.filter(n => n > k).map(n => [n, defaultBounds(k, n, b.conf).exact]);
  const ymax = Math.min(1, Math.max(0.05, pts[0][1] * 1.05));
  const x = n => L + (n - 10) / 590 * (W - L - R), y = v => T + (1 - v / ymax) * (H - T - B);
  const path = pts.map(([n, v], i) => `${i ? 'L' : 'M'}${x(n).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const ticks = [0, ymax / 2, ymax].map(v => `<text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="#5d6b63">${pct(v, 0)}</text><line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#e2e7e3"/>`).join('');
  const xt = [10, 150, 300, 450, 600].map(n => `<text x="${x(n)}" y="${H - 14}" text-anchor="middle" font-size="11" fill="#5d6b63">${n}</text>`).join('');
  const cx = x(Math.min(600, Math.max(10, p.loans))), cy = y(Math.min(ymax, b.exact));
  $('#bound-chart').innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Upper bound on default rate by number of loans">
    ${ticks}${xt}<path d="${path}" fill="none" stroke="#0f5132" stroke-width="2.5"/>
    <circle cx="${cx}" cy="${cy}" r="6" fill="#f3c969" stroke="#7a5a00" stroke-width="2"/>
    <text x="${cx + 10}" y="${cy - 10}" font-size="12" font-weight="600">This book: ${p.loans} loans → ${pct(b.exact)}</text>
    <text x="${(L + W - R) / 2}" y="${H - 1}" text-anchor="middle" font-size="11" fill="#5d6b63">Number of loans with ${k} default${k === 1 ? '' : 's'}</text></svg>`;
}

function renderTable() {
  const a = state.analysis;
  const groups = { watch: l => l.band === 'D' || l.band === 'E', all: () => true, A: l => l.band === 'A', B: l => l.band === 'B', C: l => l.band === 'C', D: l => l.band === 'D', E: l => l.band === 'E' };
  $('#filters').innerHTML = [['watch', 'Needs action'], ['all', 'All'], ...'ABCDE'.split('').map(x => [x, x])]
    .map(([k, l]) => `<button data-k="${k}" class="${state.filter === k ? 'on' : ''}">${l}</button>`).join('');
  $('#filters').querySelectorAll('button').forEach(btn => btn.onclick = () => { state.filter = btn.dataset.k; renderTable(); });
  const rows = a.scored.filter(groups[state.filter]);
  $('#table tbody').innerHTML = rows.map(l => `<tr>
    <td>${esc(l.member_id)}</td><td>${esc(l.loan_id)}</td><td class="num">${birr(l.outstanding)}</td><td class="num">${l.days_past_due}</td>
    <td><span class="band" style="background:${BAND_COLOR[l.band]}">${l.band}</span> <span class="muted small">${l.score}</span></td>
    <td class="why">${l.reasons.slice(0, 3).map(r => esc(r.detail)).join(' · ') || 'on schedule'}</td>
    <td><span class="act ${l.action}">${ACTION_LABEL[l.action]}</span></td></tr>`).join('') || '<tr><td colspan="7" class="muted">No loans in this group.</td></tr>';
}

function renderSummary() {
  $('#summary').innerHTML = boardSummary(state.analysis, state.lang).map(s => `<li>${esc(s)}</li>`).join('');
  document.querySelectorAll('.seg button').forEach(b => b.classList.toggle('on', b.dataset.lang === state.lang));
}
document.querySelectorAll('.seg button').forEach(b => b.onclick = () => { state.lang = b.dataset.lang; renderSummary(); });
$('#conf').onchange = e => { state.conf = Number(e.target.value); run(); };
$('#lgd').oninput = e => { state.lgd = Number(e.target.value) / 100; $('#lgd-out').textContent = `${e.target.value}%`; run(); };
$('#print').onclick = () => window.print();
$('#export').onclick = () => {
  const blob = new Blob([toCSV(state.analysis.scored)], { type: 'text/csv' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = state.name.replace(/\.csv$/i, '') + '-lekket-scored.csv'; a.click();
};
