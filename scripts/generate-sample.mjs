// Generates a synthetic SACCO loan register for demos and tests.
// Every name and number is made up; no real member data is used.
// Usage: node scripts/generate-sample.mjs > sample/demo-sacco-loans.csv
let seed = 20261219;
const rand = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const pick = arr => arr[Math.floor(rand() * arr.length)];
const asOf = new Date('2026-12-15');

const purposes = ['trade', 'school fees', 'housing', 'livestock', 'taxi', 'shop stock', 'emergency'];
const rows = [['member_id', 'loan_id', 'disbursed_date', 'principal', 'term_months', 'outstanding_balance', 'days_past_due', 'savings_balance', 'membership_months', 'guarantors', 'purpose']];

for (let i = 1; i <= 64; i++) {
  const principal = Math.round((5000 + rand() * 95000) / 500) * 500;
  const term = pick([12, 12, 18, 24, 24, 36, 48]);
  const monthsAgo = Math.floor(rand() * Math.min(term, 30)) + 1;
  const disbursed = new Date(asOf); disbursed.setMonth(disbursed.getMonth() - monthsAgo);
  const tenure = monthsAgo + Math.floor(rand() * 72);
  const guarantors = pick([0, 1, 2, 2, 2, 3]);
  // Behaviour profile
  const r = rand();
  let behind = 0, dpd = 0;
  if (r < 0.74) { behind = 0; dpd = 0; }
  else if (r < 0.88) { behind = 0.03 + rand() * 0.06; dpd = 1 + Math.floor(rand() * 25); }
  else if (r < 0.95) { behind = 0.10 + rand() * 0.12; dpd = 31 + Math.floor(rand() * 40); }
  else { behind = 0.2 + rand() * 0.2; dpd = 61 + Math.floor(rand() * 29); } // none over 90: a young book
  const expected = principal * (1 - monthsAgo / term);
  const outstanding = Math.max(0, Math.round(expected + behind * principal));
  const savings = Math.round(principal * (0.05 + rand() * 0.45) * (dpd > 30 ? 0.5 : 1));
  rows.push([`M${String(1000 + i)}`, `LN-${2026}-${String(i).padStart(3, '0')}`, disbursed.toISOString().slice(0, 10),
    principal, term, outstanding, dpd, savings, tenure, guarantors, pick(purposes)]);
}
process.stdout.write(rows.map(r => r.join(',')).join('\n') + '\n');
