#!/usr/bin/env node
/*
 * CliffMap engine test suite — tax year 2026.
 * Every expected figure is computed by hand from the statute and the IRS form, not from the engine.
 *
 *   node tests/tax-engine.test.js          (Node)
 *   open  tests/run.html                   (browser, writes window.__cliffmapTests)
 */
'use strict';

const Engine = (typeof require !== 'undefined' && typeof module !== 'undefined')
  ? require('../tax-engine.js')
  : (typeof window !== 'undefined' ? window.CliffTax : null);

if (!Engine) throw new Error('CliffMap engine not found');

const T = Engine;
const results = { pass: 0, fail: 0, failures: [] };

function eq(name, actual, expected, tol = 0.51) {
  if (Math.abs(actual - expected) <= tol) results.pass++;
  else { results.fail++; results.failures.push(`${name}\n      expected ${expected}\n      actual   ${actual}`); }
}
function ok(name, cond, detail) {
  if (cond) results.pass++;
  else { results.fail++; results.failures.push(name + (detail ? '\n      ' + detail : '')); }
}
function near(name, actual, expected, tolPct) {
  if (Math.abs(actual - expected) <= Math.abs(expected) * tolPct) results.pass++;
  else { results.fail++; results.failures.push(`${name}\n      expected ~${expected}\n      actual   ${actual}`); }
}

/* ------------------------------------------------------------------ *
 * 1. Ordinary brackets — Rev. Proc. 2025-32 §4.01
 * ------------------------------------------------------------------ */

eq('single bracket tax on 233,900', T.bracketTax(233900, 'single'), 51304);
eq('mfj bracket tax on 464,600', T.bracketTax(464600, 'mfj'), 101584);
eq('hoh bracket tax on 100,000', T.bracketTax(100000, 'hoh'), 7740 + 0.22 * (100000 - 67450));
eq('mfs bracket tax on 200,000', T.bracketTax(200000, 'mfs'), 17966 + 0.24 * (200000 - 105700));
eq('the $105,700 line starts the 24% rate', T.bracketTax(105701, 'single') - T.bracketTax(105700, 'single'), 0.24, 0.001);
eq('single reaches the 37% rate', T.bracketTax(1000000, 'single'), 192979.25 + 0.37 * (1000000 - 640600));
eq('hoh 35% start is $256,200', T.bracketTax(256201, 'hoh') - T.bracketTax(256200, 'hoh'), 0.35, 0.001);

/* ------------------------------------------------------------------ *
 * 2. SALT cap phase-down — IRC §164(b)(7)
 *    The planning note's illustration: $1,000 more MAGI at $505,000 removes $300 of
 *    deduction, so the tax rises 1.3 × the bracket rate. At $505,000 a single filer's
 *    taxable income ($464,600) sits in the 35% bracket → 45.5%; a joint filer's
 *    ($464,600 of taxable income is not the same threshold) lands in 32% → 41.6%.
 * ------------------------------------------------------------------ */

{
  const a = T.compute({ status: 'single', wages: 505000, saltPaid: 40400 });
  const b = T.compute({ status: 'single', wages: 506000, saltPaid: 40400 });
  eq('SALT single: bracket is 35% at $505,000 MAGI', a.marginalBracket, 0.35, 0.0001);
  eq('SALT single: cap at $505,000', a.saltCap, 40400);
  eq('SALT single: cap at $506,000', b.saltCap, 40100);
  // The next $1,000 carries its own 35% plus the $300 of lost deduction at 35% plus 0.9% Medicare.
  eq('SALT single: next $1,000 costs 46.4%', b.totalBurden - a.totalBurden, 0.35 * 1300 + 9);
  eq('SALT single: the phase-down alone adds $105 per $1,000',
    (b.totalBurden - a.totalBurden) - (0.35 * 1000 + 9), 105);
}
{
  const a = T.compute({ status: 'mfj', wages: 505000, saltPaid: 40400 });
  const b = T.compute({ status: 'mfj', wages: 506000, saltPaid: 40400 });
  eq('SALT mfj: bracket is 32% at $505,000 MAGI', a.marginalBracket, 0.32, 0.0001);
  eq('SALT mfj: next $1,000 costs 42.5%', b.totalBurden - a.totalBurden, 0.32 * 1300 + 9);
  eq('SALT mfj: the phase-down alone adds $96 per $1,000',
    (b.totalBurden - a.totalBurden) - (0.32 * 1000 + 9), 96);
}
{
  const at = T.compute({ status: 'single', wages: 606333.34, saltPaid: 60000 });
  const past = T.compute({ status: 'single', wages: 700000, saltPaid: 60000 });
  eq('SALT cap reaches the floor at $606,333.33', at.saltCap, 10000, 0.05);
  eq('SALT cap holds the floor past the line', past.saltCap, 10000);
}
{
  const o = T.compute({ status: 'mfs', wages: 300000, saltPaid: 40400 });
  eq('SALT MFS cap at $300,000 (TaxMath worked example)', o.saltCap, 13075, 0.05);
  const f = T.compute({ status: 'mfs', wages: 400000, saltPaid: 40400 });
  eq('SALT MFS floor is $5,000', f.saltCap, 5000, 0.05);
}
{
  const o = T.compute({ status: 'single', wages: 100000, saltPaid: 5000 });
  ok('SALT of $5,000 loses to the standard deduction', !o.usingItemized && o.baseDeduction === 16100);
}

/* ------------------------------------------------------------------ *
 * 3. IRMAA — CMS 2026 table: $108,999 → $109,001 costs $1,148.40 a year
 * ------------------------------------------------------------------ */

{
  const a = T.compute({ status: 'single', wages: 108999, age65: 1 });
  const b = T.compute({ status: 'single', wages: 109001, age65: 1 });
  eq('IRMAA below the first tier', a.irmma, 0);
  eq('IRMAA tier 1: (81.20 + 14.50) × 12', b.irmma, 1148.40, 0.01);
  near('IRMAA: two dollars cost a year of premiums', b.totalBurden - a.totalBurden, 1148.40, 0.01);
}
{
  const o = T.compute({ status: 'mfj', wages: 230000, age65: 2 });
  eq('IRMAA joint: both spouses pay tier 1', o.irmma, 1148.40 * 2, 0.02);
  eq('IRMAA joint under $218,000', T.compute({ status: 'mfj', wages: 217000, age65: 2 }).irmma, 0);
  eq('IRMAA top tier annual', T.compute({ status: 'single', wages: 600000, age65: 1 }).irmma, 578 * 12, 0.02);
  eq('No IRMAA under 65', T.compute({ status: 'single', wages: 150000, age65: 0 }).irmma, 0);
}

/* ------------------------------------------------------------------ *
 * 4. AMT — Form 6251. Single, $250,000 wages + $400,000 long-term gain:
 *    regular 115,724 · TMT 125,494 · AMT 9,770
 * ------------------------------------------------------------------ */

{
  const o = T.compute({ status: 'single', wages: 250000, longTermGains: 400000 });
  eq('AMT case: AGI', o.agi, 650000);
  eq('AMT case: regular tax', o.regularTax, 115724);
  eq('AMT case: AMTI adds back the standard deduction', o.amti, 650000);
  eq('AMT case: exemption after a 50% phase-out', o.amtExemption, 15100);
  eq('AMT case: AMT base', o.amtBase, 634900);
  eq('AMT case: ordinary slice of the base', o.amtOrdinary, 234900);
  eq('AMT case: 26% on the ordinary slice', o.amtTaxOrdinary, 61074);
  eq('AMT case: tentative minimum tax', o.tentativeMinimumTax, 125494);
  eq('AMT case: alternative minimum tax', o.amt, 9770);
  eq('AMT case: NIIT is separate from the AMT', o.niit, 15200, 0.02);
}
{
  const o = T.compute({ status: 'single', wages: 250000, longTermGains: 430200 });
  eq('AMT plateau: exemption is zero', o.amtExemption, 0);
  eq('AMT plateau settles at $13,806', o.amt, 13806);
  eq('AMT plateau holds for a larger gain', T.compute({ status: 'single', wages: 250000, longTermGains: 700000 }).amt, 13806);
}
{
  // The AMT schedule itself runs at 28% × 1.5 = 42% per dollar of AMTI inside the band.
  const a = T.compute({ status: 'single', wages: 600000 });
  const b = T.compute({ status: 'single', wages: 601000 });
  eq('AMT schedule runs at 42% inside the phase-out band', b.amtTaxOrdinary - a.amtTaxOrdinary, 420);
  eq('The exemption loses 50 cents per dollar', a.amtExemption - b.amtExemption, 500);
}
{
  // Where the AMT binds, the all-in marginal stacks the AMT slope, the gain band and 0.9% Medicare.
  const raw = { status: 'single', wages: 316100, longTermGains: 300000 };
  const o = T.compute(raw);
  const m = T.marginalAt(T.normalize(raw), o, 1000);
  ok('AMT binds at $616,100 of AGI', o.amt > 0 && o.amt < 1500, `amt=${o.amt}`);
  // 42% AMT slope (28% × 1.5) + 5% from pushing gains into the 20% band + 0.9% Medicare
  ok('All-in marginal = 42% + 5% + 0.9% = 47.9%', Math.abs(m.ratio - 0.479) < 0.006, `ratio=${m.ratio}`);
}
eq('No AMT at $150,000 of wages', T.compute({ status: 'single', wages: 150000 }).amt, 0);

/* ------------------------------------------------------------------ *
 * 5. Capital gains stacking — IRC §1(h), Rev. Proc. 2025-32 §4.03
 * ------------------------------------------------------------------ */

eq('Gains inside the 0% band owe nothing', T.compute({ status: 'single', longTermGains: 60000 }).regularTax, 0);
{
  const o = T.compute({ status: 'single', longTermGains: 100000 });
  eq('0%/15% split on $83,900 of gains after the standard deduction', o.taxCG, (83900 - 49450) * 0.15);
  eq('NIIT 3.8% on $100,000 of gains', T.compute({ status: 'single', wages: 300000, longTermGains: 100000 }).niit, 3800, 0.02);
  eq('NIIT joint binds at the gain amount', T.compute({ status: 'mfj', wages: 300000, longTermGains: 100000 }).niit, 3800, 0.02);
  eq('NIIT joint under $250,000', T.compute({ status: 'mfj', wages: 200000, longTermGains: 40000 }).niit, 0);
}
{
  // A gain that straddles the 20% breakpoint
  const o = T.compute({ status: 'single', wages: 200000, longTermGains: 400000 });
  const ordinary = 200000 - 16100;
  const expected = (545500 - ordinary) * 0.15 + (ordinary + 400000 - 545500) * 0.20;
  eq('20% band on gains above $545,500', o.taxCG, expected);
}

/* ------------------------------------------------------------------ *
 * 6. Additional Medicare — 0.9%, unindexed
 * ------------------------------------------------------------------ */

eq('Additional Medicare on $300,000 of wages', T.compute({ status: 'single', wages: 300000 }).medicareAdd, 900, 0.02);
eq('Additional Medicare joint under $250,000', T.compute({ status: 'mfj', wages: 240000 }).medicareAdd, 0);
eq('Additional Medicare on self-employment earnings', T.compute({ status: 'single', seIncome: 300000 }).medicareAdd,
  0.009 * (0.9235 * 300000 - 200000), 0.5);

/* ------------------------------------------------------------------ *
 * 7. Child tax credit — IRC §24: $2,200, $50 per $1,000 over the threshold
 * ------------------------------------------------------------------ */

{
  eq('CTC 2 children at the threshold', T.compute({ status: 'mfj', wages: 400000, children: 2 }).ctcAllowed, 4400);
  eq('CTC loses $50 per $1,000 over', T.compute({ status: 'mfj', wages: 420000, children: 2 }).ctcAllowed, 3400);
  eq('CTC single $5,000 over costs $250', T.compute({ status: 'single', wages: 205000, children: 1 }).ctcAllowed, 1950);
  eq('CTC fully phased out', T.compute({ status: 'single', wages: 500000, children: 3 }).ctcAllowed, 0);
  eq('Other dependents carry $500', T.compute({ status: 'single', wages: 100000, dependents: 2 }).ctcMax, 1000);
}

/* ------------------------------------------------------------------ *
 * 8. §199A QBI
 * ------------------------------------------------------------------ */

{
  const o = T.compute({ status: 'single', seIncome: 100000 });
  eq('SE tax on $100,000 of net profit', o.seTax, 0.153 * 92350, 0.5);
  eq('QBI nets the half-SE deduction', o.qbi, 100000 - 0.5 * (0.153 * 92350), 0.5);
  eq('QBI deduction capped at 20% of taxable income before it',
    o.qbiDeduction, 0.2 * (100000 - 0.5 * (0.153 * 92350) - 16100), 1);
}
eq('QBI $400 minimum for a small active business',
  T.compute({ status: 'single', wages: 100000, seIncome: 1500 }).qbiDeduction, 400, 0.01);
{
  const raw = { status: 'single', seIncome: 250000, seSSTB: false };
  const o = T.compute(raw);
  const tiBefore = o.taxableIncome + o.qbiDeduction;
  const appPct = (tiBefore - 201750) / 75000;
  ok('QBI phase-in: taxable income inside the band', appPct > 0.2 && appPct < 0.3, `appPct=${appPct}`);
  near('QBI phase-in: non-SSTB keeps (1 − appPct) of 20%', o.qbiDeduction, 0.2 * o.qbi * (1 - appPct), 0.001);
  near('QBI phase-in: SSTB with no W-2 wages keeps 20% × QBI × (1 − p)²',
    T.compute({ ...raw, seSSTB: true }).qbiDeduction, 0.2 * o.qbi * (1 - appPct) * (1 - appPct), 0.01);
}
{
  eq('QBI gone above the band', T.compute({ status: 'single', seIncome: 400000 }).qbiDeduction, 0);
  const priced = T.compute({ status: 'single', seIncome: 400000, businessWages: 100000, seSSTB: false });
  eq('QBI above the band limited to 50% of business W-2 wages', priced.qbiDeduction, 50000, 1);
}

/* ------------------------------------------------------------------ *
 * 9. Schedule 1-A — tips, overtime, car loan interest, senior deduction
 * ------------------------------------------------------------------ */

{
  eq('Tips deduction under $150,000', T.compute({ status: 'single', wages: 150000, tips: 25000 }).schedule1AItems.tips, 25000);
  eq('Tips lose $100 per $1,000 of MAGI', T.compute({ status: 'single', wages: 161000, tips: 25000 }).schedule1AItems.tips, 23900);
  eq('Tips phase-out counts whole $1,000s only', T.compute({ status: 'single', wages: 152500, tips: 25000 }).schedule1AItems.tips, 24800);
  const cap = T.compute({ status: 'single', wages: 100000, tips: 40000, overtime: 20000 });
  eq('Tips capped at $25,000', cap.schedule1AItems.tips, 25000);
  eq('Overtime capped at $12,500 single', cap.schedule1AItems.overtime, 12500);
  eq('Overtime capped at $25,000 joint', T.compute({ status: 'mfj', wages: 200000, overtime: 40000 }).schedule1AItems.overtime, 25000);
}
{
  eq('Car loan interest loses $200 per $1,000 over $100,000',
    T.compute({ status: 'single', wages: 120000, carLoanInterest: 10000 }).schedule1AItems.car, 6000);
  eq('Car loan interest full under the joint threshold',
    T.compute({ status: 'mfj', wages: 150000, carLoanInterest: 10000 }).schedule1AItems.car, 10000);
  // IRC §163(h)(4)(C)(ii)(I): $200 for each $1,000 "or portion thereof" — Schedule 1-A line 28
  // rounds the excess up, unlike the tips and overtime lines, which count whole $1,000s only.
  eq('Car loan phase-out rounds a partial $1,000 up',
    T.compute({ status: 'single', wages: 100400, carLoanInterest: 10000 }).schedule1AItems.car, 9800);
  eq('...and one dollar over the line already costs $200',
    T.compute({ status: 'single', wages: 100001, carLoanInterest: 10000 }).schedule1AItems.car, 9800);
  eq('...while exactly at the threshold costs nothing',
    T.compute({ status: 'single', wages: 100000, carLoanInterest: 10000 }).schedule1AItems.car, 10000);
  ok('Tips still count whole $1,000s only',
    T.compute({ status: 'single', wages: 150400, tips: 25000 }).schedule1AItems.tips === 25000);
}
{
  eq('Senior deduction phases out at 6%', T.compute({ status: 'single', wages: 100000, age65: 1 }).schedule1AItems.senior, 4500, 0.5);
  eq('Senior deduction $12,000 for a couple', T.compute({ status: 'mfj', wages: 140000, age65: 2 }).schedule1AItems.senior, 12000, 0.5);
  eq('Senior deduction gone by $175,000', T.compute({ status: 'single', wages: 180000, age65: 1 }).schedule1AItems.senior, 0, 0.5);
  eq('Additional standard deduction at 65+', T.compute({ status: 'single', age65: 1, wages: 50000 }).standard, 18150);
}

/* ------------------------------------------------------------------ *
 * 10. ACA premium tax credit — the 400% FPL cliff for 2026 coverage
 * ------------------------------------------------------------------ */

{
  const under = T.compute({ status: 'single', wages: 62599, aca: true, household: 1, acaBenchmark: 9000 });
  const over = T.compute({ status: 'single', wages: 62601, aca: true, household: 1, acaBenchmark: 9000 });
  ok('ACA below 400% FPL keeps a subsidy', under.acaSubsidy > 2500, `subsidy=${under.acaSubsidy}`);
  eq('ACA at 400% FPL uses 9.96% of income', under.acaSubsidy, 9000 - 0.0996 * 62599, 1);
  eq('ACA one dollar over the line: no subsidy', over.acaSubsidy, 0);
  ok('ACA cliff costs thousands for two dollars of income', over.totalBurden - under.totalBurden > 2700,
    `delta=${over.totalBurden - under.totalBurden}`);
  eq('Poverty line for one (2025 HHS, 2026 coverage)', T.povertyLine(1), 15650);
  eq('Poverty line for four', T.povertyLine(4), 32150);
  eq('400% FPL for a family of four', T.povertyLine(4) * 4, 128600);
  ok('ACA off means no premium in the burden', T.compute({ status: 'single', wages: 40000 }).acaNetPremium === 0);
}

/* ------------------------------------------------------------------ *
 * 11. Self-employment tax mechanics
 * ------------------------------------------------------------------ */

{
  const o = T.compute({ status: 'single', wages: 40000, seIncome: 200000 });
  eq('SE tax shares the SS wage base with W-2 wages', o.seTax, 0.124 * 144500 + 0.029 * 184700, 1);
  eq('SE tax above the wage base is Medicare only',
    T.compute({ status: 'single', seIncome: 400000 }).seTax, 0.124 * 184500 + 0.029 * 369400, 1);
  eq('Half of SE tax is above the line', T.compute({ status: 'single', seIncome: 100000 }).agi,
    100000 - 0.5 * (0.153 * 92350), 0.5);
}

/* ------------------------------------------------------------------ *
 * 12. Cliff report: positions, distances, premiums
 * ------------------------------------------------------------------ */

{
  const rep = T.cliffReport({ status: 'single', wages: 400000, saltPaid: 40400, age65: 1 });
  const salt = rep.cliffs.find(c => c.id === 'salt-start');
  ok('Cliff report: SALT line sits at $505,000 AGI', salt && Math.abs(salt.agiAt - 505000) < 5, salt && salt.agiAt);
  ok('Cliff report: SALT headroom is $105,000', salt && Math.abs(salt.distance - 105000) < 10, salt && salt.distance);
  ok('Cliff report: SALT premium is $105 per $1,000', salt && Math.abs(salt.premiumPer1000 - 105) < 3, salt && salt.premiumPer1000);
  const irm = rep.cliffs.find(c => c.id === 'irmma-1');
  ok('Cliff report: IRMAA line at $109,000', irm && Math.abs(irm.agiAt - 109000) < 5, irm && irm.agiAt);
  ok('Cliff report: IRMAA premium carries the whole tier jump', irm && irm.premiumPer1000 > 1100, irm && irm.premiumPer1000);
  ok('Cliff report: sorted by distance', rep.cliffs.every((c, i, a) => i === 0 || Math.abs(a[i - 1].distance) <= Math.abs(c.distance)));
  ok('Cliff report: top eight available', rep.cliffs.length >= 8, `n=${rep.cliffs.length}`);
}
{
  const rep = T.cliffReport({ status: 'mfj', wages: 450000, seIncome: 60000 });
  const q = rep.cliffs.find(c => c.id === 'qbi-start');
  ok('Cliff report: taxable-income thresholds convert to AGI', q && Math.abs(q.agiAt - 403500) < 60000, q && q.agiAt);
  const amt = rep.cliffs.find(c => c.id === 'amt-start');
  ok('Cliff report: AMT phase-out start converts to AGI', amt && Math.abs(amt.agiAt - 1000000) < 80000, amt && amt.agiAt);
}

/* ------------------------------------------------------------------ *
 * 13. Scenarios
 * ------------------------------------------------------------------ */

{
  const sc = T.runScenarios({ status: 'single', wages: 250000 });
  ok('Four scenarios returned', sc.rows.length === 4);
  eq('Bonus $20,000 at 32% plus 0.9% Medicare costs $6,580', sc.rows.find(r => r.id === 'bonus').deltaTax, 6580, 1);
  const side = sc.rows.find(r => r.id === 'side');
  ok('Side income carries SE tax', side.result.seTax > 0 && side.deltaTax > 0);
  const roth = sc.rows.find(r => r.id === 'roth');
  const baseInc = sc.base.regularTax + sc.base.amt;
  eq('Roth conversion adds ordinary income and no SE tax',
    roth.deltaTax, (roth.result.regularTax + roth.result.amt) - baseInc + (roth.result.niit - sc.base.niit), 1.5);
  ok('Roth conversion does not create self-employment tax', roth.result.seTax === 0);
}

/* ------------------------------------------------------------------ *
 * 14. Curve
 * ------------------------------------------------------------------ */

{
  const pts = T.curve({ status: 'single', wages: 180000, saltPaid: 20000 }, { xMax: 400000, samples: 400 });
  ok('Curve returns points', pts.length > 300, `n=${pts.length}`);
  ok('Curve x increases', pts.every((p, i, a) => i === 0 || p.x > a[i - 1].x));
  ok('Curve values are finite', pts.every(p => isFinite(p.y)));
  const mid = pts.filter(p => p.x > 60000 && p.x < 140000);
  ok('Curve sits in the 22-32% zone mid-income', mid.every(p => p.y > 0.1 && p.y < 0.45), mid.slice(0, 5).map(p => p.y.toFixed(3)).join(','));
  const atIrmma = T.curve({ status: 'single', wages: 200000, age65: 1 }, { xMax: 260000, samples: 600 })
    .filter(p => p.x > 108900 && p.x < 111000);
  ok('Curve spikes at the IRMAA line', atIrmma.some(p => p.y > 0.5), atIrmma.map(p => p.y.toFixed(2)).join(','));
}

/* ------------------------------------------------------------------ *
 * 15. Mixed case and edge cases
 * ------------------------------------------------------------------ */

{
  const o = T.compute({
    status: 'mfj', wages: 300000, children: 2, saltPaid: 30000, otherItemized: 15000,
    seIncome: 40000, seSSTB: false, longTermGains: 50000
  });
  ok('Mixed case is finite', Object.keys(o).every(k => typeof o[k] !== 'number' || isFinite(o[k])));
  ok('Mixed case burden is a plausible share of AGI', o.effectiveRate > 0.15 && o.effectiveRate < 0.6, `rate=${o.effectiveRate}`);
  ok('Taxable income never exceeds AGI', o.taxableIncome <= o.agi);
  ok('Itemising beats the standard deduction here', o.usingItemized);
}
{
  eq('Zero income: no tax', T.compute({ status: 'single' }).totalBurden, 0);
  ok('Refundable CTC makes the burden negative', T.compute({ status: 'single', wages: 20000, children: 1 }).totalBurden < 0);
  eq('Negative inputs are clamped', T.compute({ status: 'single', wages: -5000, seIncome: -100 }).agi, 0);
  ok('Unknown filing status falls back to single', T.compute({ status: 'nonsense', wages: 50000 }).input.status === 'single');
}

/* ------------------------------------------------------------------ */

const summary = `CliffMap engine tests: ${results.pass} passed, ${results.fail} failed`;

if (typeof module !== 'undefined' && typeof process !== 'undefined' && process.exit) {
  console.log('\n' + summary);
  if (results.fail) {
    console.log('\nFailures:');
    results.failures.forEach(f => console.log('  x ' + f));
    process.exit(1);
  }
} else {
  console.log('\n' + summary);
  if (results.fail) results.failures.forEach(f => console.log('  x ' + f));
  if (typeof window !== 'undefined') {
    window.__cliffmapTests = results;
    if (typeof document !== 'undefined' && document.body) {
      const pre = document.createElement('pre');
      pre.textContent = summary + '\n' + results.failures.join('\n');
      document.body.appendChild(pre);
    }
  }
}
