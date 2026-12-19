# Lekket (ልኬት)

**Turn a SACCO's Excel loan register into borrower risk scores with reasons, portfolio health figures and an honest default-rate bound, entirely in the browser.**

ልኬት is Amharic for "measurement". Lekket is for loan officers and loan committees at savings and credit cooperatives (SACCOs) in Ethiopia.

- **Live demo:** https://nahombehailu22.github.io/lekket/ (click the demo button to load a synthetic 64-loan register)
- **Method note:** [Upper bounds on default probability for small cooperative loan books with no observed defaults](https://doi.org/10.5281/zenodo.23864351) (Zenodo, DOI 10.5281/zenodo.23864351)

![Lekket dashboard on the synthetic demo register](docs/screenshot.png)

*The screenshot uses synthetic data. No real member data is in this repository.*

## What it does

1. Load the loan register as CSV (Excel: File > Save As > CSV).
2. Lekket maps your column headings automatically. Change any mapping from the dropdowns; required fields are flagged.
3. Every rejected row is listed with row number and reason; fully repaid loans are reported and left out.
4. The KPI row shows Outstanding, PAR30, PAR90, Savings cover and Default bound, with ageing buckets by amount and count.
5. Every borrower gets a 0 to 100 risk score, a band from A to E, up to three plain-language reasons (largest first) and a recommended action.
6. A default-rate upper bound (Clopper-Pearson, Jeffreys, rule of three) at 90, 95 or 99% confidence, a chart of how it shrinks with book size, and a stressed loss after savings offsets.
7. A five-sentence board summary in English or Amharic, a print layout for the board pack, and a download of the scored register as CSV (with the top two reasons per borrower).

On the synthetic demo book (64 loans, zero defaults): the true default rate is below **4.6%** at 95% confidence (Jeffreys 2.9%, rule of three 4.7%), and the stressed loss at 45% LGD is **ETB 27,978**.

## Why Lekket

| | Needs a server or IT staff | PAR | Borrower reasons and actions | Default bound | Amharic board summary |
|---|---|---|---|---|---|
| Core banking (Apache Fineract/Mifos) | yes, plus data migration | yes | no | no | no |
| Excel ledgers, Peachtree | no | no | no | no | no |
| Spreadsheet PAR templates | no | yes | no | no | no |
| **Lekket** | **no, runs in the browser** | **yes** | **yes** | **yes** | **yes** |

## Architecture

```mermaid
flowchart LR
    A[Loan register CSV] --> B[parseCSV<br/>delimiter detection]
    B --> C[autoMap<br/>two-pass header matcher]
    C --> D[toLoans<br/>validation, rejected rows, repaid notices]
    D --> E[analyse]
    E --> F[Portfolio health<br/>PAR30, PAR90, ageing, savings cover]
    E --> G[Scorecard<br/>points, band, reasons, action]
    E --> H[Default bounds<br/>Clopper-Pearson, Jeffreys, rule of three]
    H --> I[Stressed loss]
    F & G & I --> J[boardSummary<br/>English / Amharic]
    subgraph engine [src/engine.js: pure, no DOM]
      B
      C
      D
      E
      F
      G
      H
      I
      J
    end
    J --> K[src/app.js<br/>SVG charts, tables, print, CSV export]
```

Everything runs on the user's computer. Your register is never sent over the network; the only request after load is the bundled demo file, fetched when you click the demo button.

## Quick start

Prerequisites: a modern browser. Node.js 18 or newer only for the tests, coverage check and benchmark.

```bash
git clone https://github.com/Nahombehailu22/lekket.git
cd lekket
python3 -m http.server 8000   # or: npx serve
```

Open http://localhost:8000 and click the demo button, or drop your own CSV.

Serve it over HTTP rather than opening `index.html` from disk: browsers block ES modules and the sample file fetch on `file://`. There is no build step, no install and no configuration or environment variables.

## Results

```bash
npm test           # 12 tests
npm run coverage   # Monte Carlo coverage of the 95% bounds
npm run bench      # engine timing on 1k, 10k and 50k loans
```

**Coverage of the 95% upper bound** (10,000 simulated books per cell):

| Bound | Lowest coverage in any cell | Example cells |
|---|---|---|
| Clopper-Pearson | **94.8%** (n = 150, p = 6%) | n = 64, p = 3%: 100% |
| Jeffreys | **86.4%** (n = 64, p = 3%) | n = 64, p = 6%: 90.2% |

Cells: n = 30, 64, 150, 374 and p = 1%, 3%, 6%. Clopper-Pearson covers the true rate in at least 94.8% of books in every cell. Jeffreys is tighter but under-covers, so Clopper-Pearson drives the headline bound and the stressed loss, and Jeffreys is shown only as a reference.

**Engine speed** (parse, map, validate, analyse, summary; Node 22 on a cloud Linux VM):

| Loans | Time |
|---|---|
| 1,000 | 44 ms |
| 10,000 | 101 ms |
| 50,000 | 403 ms |

A large SACCO register is a few thousand loans.

## CSV format

One row per loan, header row first. Comma, semicolon or tab delimited (detected from the header line); quoted fields are fine. Headings are matched case-insensitively, so your ledger's own names usually work. Extra columns are ignored.

| Field | Required | Example headings recognised | Meaning |
|---|---|---|---|
| `member_id` | yes | Member No, Member Number, Account, አባል | Member identifier |
| `principal` | yes | Principal, Loan Amount, Disbursed Amount | Amount disbursed |
| `outstanding` | yes | Outstanding Balance, Loan Balance, Balance | Balance still owed |
| `days_past_due` | yes | Days Past Due, DPD, Days in Arrears, Overdue Days | Days the loan is late |
| `loan_id` | no | Loan No, Loan Number | Loan identifier |
| `disbursed` | no | Disbursed Date, Disbursement Date, Start Date | Date disbursed (used for schedule slip) |
| `term_months` | no | Term, Tenor, Months, Duration | Loan term in months |
| `savings` | no | Savings Balance, Deposits, Compulsory Savings | Borrower's own savings |
| `tenure_months` | no | Membership Months, Months as Member, Tenure | Months as a member |
| `guarantors` | no | Guarantors, No of Guarantors | Number of guarantors |

Amounts may include thousands separators or "ETB"/"birr"; in a semicolon file, "10,000" works unquoted. See `sample/demo-sacco-loans.csv` for a complete example.

## How it works

### Portfolio health

- **PAR30 / PAR90** = outstanding balance of loans more than 30 / 90 days late ÷ total outstanding.
- **Savings cover** = Σ min(outstanding, savings) ÷ total outstanding.
- A loan more than 90 days past due counts as a default for the bound.

### Borrower scorecard (0 to 100, higher is riskier)

| Factor | Points |
|---|---|
| Days past due | >90: 40 · >60: 32 · >30: 24 · >7: 14 · >0: 6 |
| Schedule slip = (outstanding - expected) ÷ principal, where expected = principal × (1 - months since disbursement ÷ term) | >30%: 20 · >15%: 13 · >5%: 6 |
| Savings cover = savings ÷ outstanding | <10%: 15 · <25%: 10 · <50%: 5 |
| Membership tenure | <12 months: 10 · <24 months: 5 |
| Guarantors | 0: 10 · 1: 4 |
| Term | >36 months: 5 |

Bands: **A** 0 to 11, **B** 12 to 24, **C** 25 to 39, **D** 40 to 59, **E** 60 to 100.
Actions: C → reminder call, D → visit member and guarantors, E → visit, or start recovery if over 90 days past due.

### Default-rate bound

With k defaults in n active loans at confidence level c (alpha = 1 - c):

- **Clopper-Pearson (exact, one-sided):** upper bound = BetaQuantile(c; k + 1, n - k). With k = 0 this equals **1 - alpha^(1/n)**.
- **Jeffreys (Bayesian):** upper bound = BetaQuantile(c; k + 0.5, n - k + 0.5).
- **Rule of three (k = 0 only):** -ln(alpha) / n, which is about 3/n at 95%.

The beta quantile is found by bisection on the regularised incomplete beta, computed by continued fraction with a Lanczos log-gamma. No stats library is used.

**Stressed loss** = net exposure × Clopper-Pearson bound × LGD, where net exposure = Σ max(0, outstanding - savings). LGD defaults to 45% and is set with a slider.

### Amharic

The font stack falls back to Noto Sans Ethiopic and Nyala (Windows' Ethiopic font), so Ge'ez script renders on office PCs and in print. Amharic summary sentences are built from the same numbers as the English ones.

## Tests

12 tests with Node's built-in `node:test`: CSV edge cases, delimiter detection with unquoted thousands separators, header mapping, the "Loan Amount" vs Loan ID regression, rejected rows and fully repaid loans, incomplete beta against known values, the zero-default identity 1 - alpha^(1/n), bounds shrinking as n grows, scorecard ordering and reasons, a coverage check (4,000 simulations, n = 64, p = 3%), and an end-to-end run of the engine pipeline (parse, map, validate, analyse, summary, CSV export) on the demo register.

GitHub Actions: `ci.yml` runs the tests on every push and pull request. GitHub Pages serves the main branch as the live demo.

## Project structure

```
lekket/
├── index.html                  Page shell
├── styles.css                  Screen and print styles, Ethiopic font fallback
├── src/
│   ├── engine.js               Pure logic: CSV, mapping, metrics, bounds, scorecard, summary (no DOM)
│   └── app.js                  UI: file loading, mapping dropdowns, SVG charts, tables
├── tests/
│   └── engine.test.mjs         node:test suite (12 tests)
├── scripts/
│   ├── generate-sample.mjs     Seeded generator for the synthetic register
│   ├── coverage.mjs            Monte Carlo coverage check (npm run coverage)
│   └── benchmark.mjs           Engine timing (npm run bench)
├── sample/
│   └── demo-sacco-loans.csv    64 made-up loans
├── docs/
│   ├── screenshot.png
│   └── screenshot-full.png
├── .github/workflows/
│   └── ci.yml                  Tests on every push and pull request
├── package.json
└── LICENSE
```

To regenerate the sample: `npm run sample`.

## Privacy

Lekket has no server and no backend. Your register is read by the browser on your own computer and is never uploaded. Closing the tab discards it. The repository contains only synthetic data.

## Roadmap

1. Direct Excel .xlsx import, to remove the Save As CSV step.
2. Calibrating the scorecard points on real repayment histories once a cooperative shares anonymised data.
3. Month-on-month comparison showing migration between bands.
4. Afaan Oromo and Tigrinya board summaries.

## Credits

Built by Nahom Behailu Geremew for Arbiter Hacks V1. The bound method follows my note on Zenodo (DOI 10.5281/zenodo.23864351); the original research code is at [sacco-credit-bounds](https://github.com/Nahombehailu22/sacco-credit-bounds).

## License

MIT. See [LICENSE](LICENSE).
