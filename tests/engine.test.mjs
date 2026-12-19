import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseCSV, autoMap, toLoans, portfolio, defaultBounds, betaInc, scoreLoan, analyse, boardSummary, toCSV } from '../src/engine.js';

const close = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) < tol, `${a} vs ${b}`);

test('CSV parser handles quotes, commas inside quotes and CRLF', () => {
  const { header, records } = parseCSV('a,b\r\n"x, y","he said ""hi"""\r\n1,2\r\n');
  assert.deepEqual(header, ['a', 'b']);
  assert.equal(records[0].a, 'x, y');
  assert.equal(records[0].b, 'he said "hi"');
  assert.equal(records.length, 2);
});

test('auto-mapping recognises common ledger headings', () => {
  const m = autoMap(['Member No', 'Loan Amount', 'Loan Balance', 'Days in Arrears', 'Compulsory Savings']);
  assert.equal(m.member_id, 'Member No');
  assert.equal(m.principal, 'Loan Amount');
  assert.equal(m.outstanding, 'Loan Balance');
  assert.equal(m.days_past_due, 'Days in Arrears');
  assert.equal(m.savings, 'Compulsory Savings');
});

test('bad rows are reported, not silently dropped', () => {
  const { records, header } = parseCSV('member_id,principal,outstanding,days_past_due\nM1,1000,500,0\n,1000,500,0\nM3,abc,500,0\n');
  const { loans, problems } = toLoans(records, autoMap(header));
  assert.equal(loans.length, 1);
  assert.equal(problems.length, 2);
});

test('regularised incomplete beta matches known values', () => {
  close(betaInc(0.5, 1, 1), 0.5);
  close(betaInc(0.3, 2, 3), 0.3483, 1e-4);
});

test('Clopper-Pearson bound with zero defaults equals 1 - alpha^(1/n)', () => {
  for (const n of [10, 50, 374]) {
    const b = defaultBounds(0, n, 0.95);
    close(b.exact, 1 - Math.pow(0.05, 1 / n), 1e-9);
    assert.ok(b.jeffreys < b.exact, 'Jeffreys bound is tighter than exact');
    assert.ok(Math.abs(b.ruleOfThree - 3 / n) < 0.01 / n, 'rule of three is -ln(alpha)/n, close to 3/n');
  }
});

test('bounds shrink as the book grows', () => {
  assert.ok(defaultBounds(0, 500).exact < defaultBounds(0, 50).exact);
});

test('scorecard ranks an arrears-heavy loan above a clean one and explains why', () => {
  const asOf = new Date('2026-12-15');
  const clean = scoreLoan({ principal: 10000, outstanding: 4000, days_past_due: 0, savings: 3000, tenure_months: 40, guarantors: 2, term_months: 12, disbursed: new Date('2026-06-15') }, asOf);
  const risky = scoreLoan({ principal: 10000, outstanding: 9500, days_past_due: 75, savings: 200, tenure_months: 6, guarantors: 0, term_months: 12, disbursed: new Date('2026-06-15') }, asOf);
  assert.equal(clean.band, 'A');
  assert.equal(risky.band, 'E');
  assert.equal(risky.reasons[0].key, 'arrears');
  assert.equal(risky.action, 'visit');
});

test('end to end on the demo register', () => {
  const text = readFileSync(new URL('../sample/demo-sacco-loans.csv', import.meta.url), 'utf8');
  const { header, records } = parseCSV(text);
  const { loans, problems } = toLoans(records, autoMap(header));
  assert.equal(problems.filter(p => !p.warn).length, 0);
  const a = analyse(loans, { asOf: new Date('2026-12-15') });
  const p = a.portfolio;
  assert.ok(p.par1 >= p.par30 && p.par30 >= p.par90);
  close(p.buckets.reduce((s, b) => s + b.amount, 0), p.outstanding, 1e-6);
  assert.equal(a.scored.length, p.loans);
  assert.equal(boardSummary(a, 'en').length, 5);
  assert.equal(boardSummary(a, 'am').length, 5);
  assert.equal(toCSV(a.scored).split('\n').length, a.scored.length + 1);
});

test('regression: "Loan Amount" is not mistaken for the loan ID', () => {
  const m = autoMap(['Loan ID', 'Member No', 'Loan Amount', 'Loan Balance', 'DPD']);
  assert.equal(m.loan_id, 'Loan ID');
  assert.equal(m.principal, 'Loan Amount');
  const m2 = autoMap(['Member No', 'Loan Amount Disbursed', 'Loan Number', 'Balance Outstanding', 'Days in Arrears']);
  assert.equal(m2.principal, 'Loan Amount Disbursed');
  assert.equal(m2.loan_id, 'Loan Number');
});

test('semicolon files keep unquoted thousands separators', () => {
  const { header, records } = parseCSV('member_id;principal;outstanding;days_past_due\nM1;10,000;4,500 ETB;0\n');
  const { loans } = toLoans(records, autoMap(header));
  assert.equal(loans[0].principal, 10000);
  assert.equal(loans[0].outstanding, 4500);
});

test('fully repaid loans are reported, not silently dropped', () => {
  const { header, records } = parseCSV('member_id,principal,outstanding,days_past_due\nM1,1000,0,0\nM2,1000,500,0\n');
  const { loans, problems } = toLoans(records, autoMap(header));
  assert.equal(problems.length, 1);
  assert.equal(portfolio(loans).loans, 1);
});

test('coverage: the 95% zero-default bound covers the true rate about 95% of the time', async () => {
  const { coverage } = await import('../scripts/coverage.mjs');
  const r = coverage({ n: 64, trueP: 0.03, sims: 4000, seed: 7 });
  assert.ok(r.rate >= 0.94, `coverage ${r.rate}`);
});
