// Times the full engine (parse, map, validate, analyse, summary) on large synthetic registers.
// Usage: node scripts/benchmark.mjs
import { parseCSV, autoMap, toLoans, analyse, boardSummary } from '../src/engine.js';

function register(n) {
  let s = 42; const r = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  const lines = ['member_id,loan_id,disbursed_date,principal,term_months,outstanding_balance,days_past_due,savings_balance,membership_months,guarantors'];
  for (let i = 0; i < n; i++) {
    const p = Math.round(5000 + r() * 95000), t = [12, 24, 36][i % 3];
    lines.push(`M${i},L${i},2026-0${1 + (i % 9)}-15,${p},${t},${Math.round(p * r())},${r() < 0.8 ? 0 : Math.floor(r() * 120)},${Math.round(p * r() * 0.5)},${Math.floor(r() * 90)},${i % 4}`);
  }
  return lines.join('\n');
}

for (const n of [1000, 10000, 50000]) {
  const text = register(n);
  const t0 = performance.now();
  const { header, records } = parseCSV(text);
  const { loans } = toLoans(records, autoMap(header));
  const a = analyse(loans, { asOf: new Date('2026-12-15') });
  boardSummary(a);
  const ms = performance.now() - t0;
  console.log(`${String(n).padStart(6)} loans: ${ms.toFixed(0).padStart(5)} ms end to end`);
}
