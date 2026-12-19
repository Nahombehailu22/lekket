// Monte Carlo check that the one-sided bounds do what they promise.
// For a true default rate p, simulate many books of n loans, compute the 95% upper bound
// from the observed defaults, and count how often the bound is at or above p.
// Usage: node scripts/coverage.mjs
import { defaultBounds } from '../src/engine.js';

export function coverage({ n, trueP, sims = 10000, conf = 0.95, seed = 1 }) {
  let s = seed >>> 0;
  const rand = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  let hitExact = 0, hitJeffreys = 0;
  const cache = new Map();
  for (let i = 0; i < sims; i++) {
    let k = 0; for (let j = 0; j < n; j++) if (rand() < trueP) k++;
    if (!cache.has(k)) cache.set(k, defaultBounds(k, n, conf));
    const b = cache.get(k);
    if (b.exact >= trueP) hitExact++;
    if (b.jeffreys >= trueP) hitJeffreys++;
  }
  return { n, trueP, sims, rate: hitExact / sims, jeffreysRate: hitJeffreys / sims };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  console.log('n     true p   Clopper-Pearson coverage   Jeffreys coverage   (10,000 simulated books each, 95% target)');
  for (const n of [30, 64, 150, 374]) for (const p of [0.01, 0.03, 0.06]) {
    const r = coverage({ n, trueP: p, sims: 10000, seed: n * 1000 + Math.round(p * 1000) });
    console.log(`${String(n).padEnd(5)} ${(p * 100).toFixed(0).padStart(3)}%     ${(r.rate * 100).toFixed(1).padStart(6)}%                  ${(r.jeffreysRate * 100).toFixed(1).padStart(6)}%`);
  }
}
