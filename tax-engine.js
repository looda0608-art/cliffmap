/*!
 * CliffMap tax engine — US federal individual income tax, tax year 2026.
 * Zero dependencies. Runs in the browser (window.CliffTax) and in Node (module.exports).
 *
 * Every constant below is a 2026 statutory or inflation-adjusted figure, with its source:
 *   Rev. Proc. 2025-32  (brackets §4.01, LTCG §4.03, CTC §4.05, AMT §4.10, standard deduction §4.14, QBI §4.26)
 *   P.L. 119-21 (OBBBA) §70120 → IRC §164(b)(7)  (SALT cap, phase-down)
 *   P.L. 119-21 §70107 → IRC §55(d)(4)           (AMT exemption phase-out at 50%)
 *   P.L. 119-21 §70105 → IRC §199A(i)            (QBI $400 minimum deduction)
 *   IRS Schedule 1-A (Form 1040) 2026 draft      (tips, overtime, car loan interest, senior deduction)
 *   IRC §1411 (NIIT) · SSA 2026 fact sheet (0.9% additional Medicare, $184,500 wage base)
 *   CMS 2026 Part B/D premium fact sheet (14 Nov 2025)  (IRMAA)
 *   Rev. Proc. 2025-25 + 2025 HHS poverty guidelines  (2026 premium tax credit, 400% FPL cliff)
 *
 * Scope: federal only. State income tax is an input (SALT), never computed. Wage/SE income,
 * long-term capital gains and qualified dividends, other ordinary investment income.
 * Not modeled: itemized deductions other than SALT and a user-entered "other itemized" figure,
 * AMT preferences other than the standard deduction and SALT add-backs (no ISO, no depreciation),
 * Social Security benefit taxation, EITC, education/childcare credits, retirement contributions.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CliffTax = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var TAX_YEAR = 2026;

  /* ---------------------------------------------------------------- *
   * 2026 constants
   * ---------------------------------------------------------------- */

  // Rev. Proc. 2025-32 §4.01, Tables 1-4
  var BRACKETS = {
    single: [[12400, 0.10], [50400, 0.12], [105700, 0.22], [201775, 0.24], [256225, 0.32], [640600, 0.35], [Infinity, 0.37]],
    mfj:    [[24800, 0.10], [100800, 0.12], [211400, 0.22], [403550, 0.24], [512450, 0.32], [768700, 0.35], [Infinity, 0.37]],
    mfs:    [[12400, 0.10], [50400, 0.12], [105700, 0.22], [201775, 0.24], [256225, 0.32], [384350, 0.35], [Infinity, 0.37]],
    hoh:    [[17700, 0.10], [67450, 0.12], [105700, 0.22], [201750, 0.24], [256200, 0.32], [640600, 0.35], [Infinity, 0.37]]
  };

  // §4.14
  var STD = { single: 16100, mfj: 32200, mfs: 16100, hoh: 24150 };
  // §4.14(3): additional standard deduction, per person age 65+ (or blind)
  var AGED_ADD = { single: 2050, hoh: 2050, mfs: 1650, mfj: 1650 };

  // §4.03: [top of 0% band, top of 15% band]
  var LTCG = {
    single: [49450, 545500],
    mfj:    [98900, 613700],
    mfs:    [49450, 306850],
    hoh:    [66200, 579600]
  };

  // §4.10
  var AMT = {
    single: { exempt: 90100, phaseStart: 500000, phaseRate: 0.50, rateBreak: 244500 },
    hoh:    { exempt: 90100, phaseStart: 500000, phaseRate: 0.50, rateBreak: 244500 },
    mfj:    { exempt: 140200, phaseStart: 1000000, phaseRate: 0.50, rateBreak: 244500 },
    mfs:    { exempt: 70100, phaseStart: 500000, phaseRate: 0.50, rateBreak: 122250 }
  };

  // §4.26: [threshold, top of phase-in range]
  var QBI = {
    single: [201750, 276750],
    hoh:    [201750, 276750],
    mfs:    [201775, 276775],
    mfj:    [403500, 553500]
  };
  var QBI_MIN_DEDUCTION = 400;
  var QBI_MIN_QBI = 1000;

  // IRC §164(b)(7): cap, threshold, 30% reduction, floor. MFS uses half the cap and half the threshold.
  var SALT = { cap: 40400, threshold: 505000, rate: 0.30, floor: 10000 };
  var SALT_THRESHOLD_MFS = 252500;
  function saltThreshold(status) { return status === 'mfs' ? SALT_THRESHOLD_MFS : SALT.threshold; }

  // IRC §1411 / SSA 2026 fact sheet — both unindexed
  var NIIT_RATE = 0.038;
  var MEDICARE_ADD_RATE = 0.009;
  var HIGH_INCOME = { single: 200000, hoh: 200000, mfj: 250000, mfs: 125000 };

  var SS_WAGE_BASE = 184500; // SSA 2026
  var SE_SS_RATE = 0.124, SE_MEDICARE_RATE = 0.029, SE_FACTOR = 0.9235;

  // §4.05, IRC §24
  var CTC = { perChild: 2200, perOther: 500, refundable: 1700, earnFloor: 2500 };
  var CTC_PHASE_START = { single: 200000, hoh: 200000, mfs: 200000, mfj: 400000 };

  // IRS Schedule 1-A (2026)
  var S1A = {
    tipsCap: 25000, tipsPhaseStart: { mfj: 300000, other: 150000 }, tipsStep: 100,
    otCap: { mfj: 25000, other: 12500 }, otPhaseStart: { mfj: 300000, other: 150000 }, otStep: 100,
    carCap: 10000, carPhaseStart: { mfj: 200000, other: 100000 }, carStep: 200,
    seniorCap: 6000, seniorPhaseStart: { mfj: 150000, other: 75000 }, seniorRate: 0.06
  };

  // CMS 2026 Part B/D: monthly IRMAA add-on by MAGI tier (Part B + Part D), per person
  var IRMAA_TIERS = {
    single: [[109000, 0], [137000, 95.70], [171000, 240.40], [205000, 385.00], [500000, 529.60], [Infinity, 578.00]],
    hoh:    [[109000, 0], [137000, 95.70], [171000, 240.40], [205000, 385.00], [500000, 529.60], [Infinity, 578.00]],
    mfj:    [[218000, 0], [274000, 95.70], [342000, 240.40], [410000, 385.00], [750000, 529.60], [Infinity, 578.00]],
    mfs:    [[109000, 0], [391000, 529.60], [Infinity, 578.00]]
  };

  // 2025 HHS poverty guidelines (used for 2026 coverage, per 26 CFR 1.36B-1(h))
  var FPL_BASE = 15650, FPL_EACH = 5500;
  // Rev. Proc. 2025-25 §3.01 — applicable percentage table for 2026
  var ACA_BANDS = [
    { upTo: 1.33, from: 0.0210, to: 0.0210 },
    { upTo: 1.50, from: 0.0314, to: 0.0419 },
    { upTo: 2.00, from: 0.0419, to: 0.0660 },
    { upTo: 2.50, from: 0.0660, to: 0.0844 },
    { upTo: 3.00, from: 0.0844, to: 0.0996 },
    { upTo: 4.00, from: 0.0996, to: 0.0996 }
  ];

  /* ---------------------------------------------------------------- *
   * helpers
   * ---------------------------------------------------------------- */

  function num(v) { v = parseFloat(v); return isFinite(v) ? v : 0; }
  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function overlap(a, b, lo, hi) { return Math.max(0, Math.min(b, hi) - Math.max(a, lo)); }
  function round2(v) { return Math.round(v * 100) / 100; }

  function bracketTax(ti, status) {
    if (ti <= 0) return 0;
    var t = BRACKETS[status], tax = 0, last = 0;
    for (var i = 0; i < t.length; i++) {
      var top = t[i][0], rate = t[i][1];
      if (ti <= top) { tax += (ti - last) * rate; break; }
      tax += (top - last) * rate;
      last = top;
    }
    return tax;
  }

  function marginalBracket(ti, status) {
    var t = BRACKETS[status];
    for (var i = 0; i < t.length; i++) if (ti <= t[i][0]) return t[i][1];
    return 0.37;
  }

  // Capital gain / qualified dividend tax where the gain occupies [start, start+cg] of taxable income.
  function cgTax(cg, start, status) {
    if (cg <= 0) return 0;
    var band = LTCG[status], z = band[0], t = band[1];
    var end = start + cg;
    return overlap(start, end, z, t) * 0.15 + overlap(start, end, t, Infinity) * 0.20;
  }

  /* Phase-out steps. Tips and overtime count only whole $1,000 steps (the form rounds
     down), while car loan interest is reduced "for each $1,000 (or portion thereof)" —
     IRC §163(h)(4)(C)(ii)(I) — so the form rounds that one up. */
  function stampSchedule1A(amount, cap, phaseStart, stepPer1000, magi, roundUp) {
    var ded = Math.min(Math.max(0, amount), cap);
    if (magi > phaseStart) {
      var x = (magi - phaseStart) / 1000;
      var steps = roundUp ? Math.ceil(x - 1e-9) : Math.floor(x + 1e-9);
      ded = Math.max(0, ded - steps * stepPer1000);
    }
    return ded;
  }

  function acaApplicablePercent(fplRatio) {
    if (fplRatio <= 0) return ACA_BANDS[0].from;
    for (var i = 0; i < ACA_BANDS.length; i++) {
      var b = ACA_BANDS[i];
      if (fplRatio <= b.upTo) {
        var lower = i === 0 ? 0 : ACA_BANDS[i - 1].upTo;
        if (b.upTo === lower) return b.to;
        var frac = clamp((fplRatio - lower) / (b.upTo - lower), 0, 1);
        return b.from + (b.to - b.from) * frac;
      }
    }
    return ACA_BANDS[ACA_BANDS.length - 1].to;
  }

  function povertyLine(size) {
    size = Math.max(1, Math.round(size || 1));
    return FPL_BASE + FPL_EACH * (size - 1);
  }

  function irmmaMonthly(magi, status) {
    var tiers = IRMAA_TIERS[status];
    for (var i = 0; i < tiers.length; i++) {
      if (magi <= tiers[i][0]) return tiers[i][1];
    }
    return tiers[tiers.length - 1][1];
  }

  /* ---------------------------------------------------------------- *
   * input normalization
   * ---------------------------------------------------------------- */

  var STATUSES = ['single', 'mfj', 'mfs', 'hoh'];

  function normalize(raw) {
    raw = raw || {};
    var status = STATUSES.indexOf(raw.status) >= 0 ? raw.status : 'single';
    var inp = {
      status: status,
      age65: clamp(Math.round(num(raw.age65)), 0, status === 'mfj' ? 2 : 1), // two people 65+ only on a joint return
      wages: Math.max(0, num(raw.wages)),
      tips: 0,
      overtime: 0,
      seIncome: Math.max(0, num(raw.seIncome)),
      seSSTB: raw.seSSTB !== false,
      businessWages: Math.max(0, num(raw.businessWages)),
      businessUBIA: Math.max(0, num(raw.businessUBIA)),
      longTermGains: Math.max(0, num(raw.longTermGains)),
      investmentIncome: Math.max(0, num(raw.investmentIncome)),
      ordinaryOther: Math.max(0, num(raw.ordinaryOther)),
      saltPaid: Math.max(0, num(raw.saltPaid)),
      otherItemized: Math.max(0, num(raw.otherItemized)),
      children: clamp(Math.round(num(raw.children)), 0, 12),
      dependents: clamp(Math.round(num(raw.dependents)), 0, 12),
      carLoanInterest: Math.max(0, num(raw.carLoanInterest)),
      aca: !!raw.aca,
      household: clamp(Math.round(num(raw.household)) || 1, 1, 12),
      acaBenchmark: Math.max(0, num(raw.acaBenchmark)),
      driver: raw.driver === 'se' ? 'se' : 'wages'
    };
    inp.tips = clamp(num(raw.tips), 0, inp.wages);
    inp.overtime = clamp(num(raw.overtime), 0, inp.wages);
    // Tips and overtime deductions require a joint return when married (Schedule 1-A).
    if (status === 'mfs') { inp.tips = 0; inp.overtime = 0; inp.age65 = Math.min(inp.age65, 1); }
    return inp;
  }

  /* ---------------------------------------------------------------- *
   * core computation
   * ---------------------------------------------------------------- */

  function compute(rawInput) {
    var inp = normalize(rawInput);
    var st = inp.status;

    /* --- self-employment tax (Schedule SE) --- */
    var seEarnings = inp.seIncome > 0 ? inp.seIncome * SE_FACTOR : 0;
    var ssRoom = Math.max(0, SS_WAGE_BASE - Math.min(inp.wages, SS_WAGE_BASE));
    var seTax = inp.seIncome > 0
      ? SE_SS_RATE * Math.min(seEarnings, ssRoom) + SE_MEDICARE_RATE * seEarnings
      : 0;
    var halfSE = seTax / 2;
    var earnedIncome = inp.wages + Math.max(0, inp.seIncome - halfSE);

    /* --- AGI (also MAGI for every cliff modeled here) --- */
    var agi = inp.wages + inp.seIncome + inp.longTermGains + inp.investmentIncome + inp.ordinaryOther - halfSE;
    if (agi < 0) agi = 0;

    /* --- SALT cap with 30% phase-down over $505,000 MAGI ($252,500 MFS) --- */
    var saltCapFull = Math.max(SALT.floor, SALT.cap - SALT.rate * Math.max(0, agi - saltThreshold(st)));
    var saltCap = st === 'mfs' ? Math.max(SALT.floor / 2, saltCapFull / 2) : saltCapFull;
    var saltDeduction = Math.min(inp.saltPaid, saltCap);

    /* --- deductions --- */
    var itemized = saltDeduction + inp.otherItemized;
    var standard = STD[st] + inp.age65 * AGED_ADD[st];
    var usingItemized = itemized > standard;
    var baseDeduction = Math.max(itemized, standard);

    // Schedule 1-A additional deductions (below the line, allowed with either deduction method)
    var tipDed = 0, otDed = 0, carDed = 0, seniorDed = 0;
    var marriedJoint = st === 'mfj';
    if (inp.tips > 0) {
      tipDed = stampSchedule1A(inp.tips, S1A.tipsCap,
        marriedJoint ? S1A.tipsPhaseStart.mfj : S1A.tipsPhaseStart.other,
        S1A.tipsStep, agi);
    }
    if (inp.overtime > 0) {
      otDed = stampSchedule1A(inp.overtime, marriedJoint ? S1A.otCap.mfj : S1A.otCap.other,
        marriedJoint ? S1A.otPhaseStart.mfj : S1A.otPhaseStart.other, S1A.otStep, agi);
    }
    if (inp.carLoanInterest > 0) {
      carDed = stampSchedule1A(inp.carLoanInterest, S1A.carCap,
        marriedJoint ? S1A.carPhaseStart.mfj : S1A.carPhaseStart.other, S1A.carStep, agi, true);
    }
    if (inp.age65 > 0 && st !== 'mfs') {
      var seniorFloor = marriedJoint ? S1A.seniorPhaseStart.mfj : S1A.seniorPhaseStart.other;
      var perSenior = Math.max(0, S1A.seniorCap - S1A.seniorRate * Math.max(0, agi - seniorFloor));
      seniorDed = perSenior * inp.age65;
    }
    var schedule1A = tipDed + otDed + carDed + seniorDed;

    /* --- §199A QBI deduction --- */
    var qbi = Math.max(0, inp.seIncome - halfSE);
    var tiBeforeQbi = Math.max(0, agi - baseDeduction - schedule1A);
    var capBase = Math.max(0, tiBeforeQbi - inp.longTermGains);
    var qbiRange = QBI[st];
    var qbiTentative = 0, qbiWageLimit = 0, qbiAppPct = 0;
    if (qbi > 0) {
      var wageLimit = Math.max(0.5 * inp.businessWages, 0.25 * inp.businessWages + 0.025 * inp.businessUBIA);
      qbiWageLimit = wageLimit;
      var twenty = 0.20 * qbi;
      if (tiBeforeQbi <= qbiRange[0]) {
        qbiTentative = twenty;
      } else if (tiBeforeQbi < qbiRange[1]) {
        qbiAppPct = (tiBeforeQbi - qbiRange[0]) / (qbiRange[1] - qbiRange[0]);
        // §199A(b)(3)(B): the W-2 wage / UBIA limit phases in across the band. For an SSTB,
        // §199A(d)(3) first scales QBI, wages and UBIA by the applicable percentage (1 - p),
        // which scales the phased-in result by the same factor (Form 8995-A, Schedule A + Part III).
        var qbiPhased = twenty <= wageLimit ? twenty : twenty - qbiAppPct * (twenty - wageLimit);
        qbiTentative = inp.seSSTB ? (1 - qbiAppPct) * qbiPhased : qbiPhased;
      } else {
        // Above the band: the lesser of 20% of QBI and the wage / UBIA limit (nothing for an SSTB).
        qbiTentative = inp.seSSTB ? 0 : Math.min(twenty, wageLimit);
      }
    }
    var qbiDeduction = Math.min(qbiTentative, 0.20 * capBase);
    if (qbiDeduction > 0 && qbi >= QBI_MIN_QBI && tiBeforeQbi < qbiRange[1]) {
      // §199A(i): greater of the computed deduction or $400 for active QBI of at least $1,000
      qbiDeduction = Math.max(qbiDeduction, Math.min(QBI_MIN_DEDUCTION, 0.20 * capBase));
    }
    if (qbiDeduction < 0) qbiDeduction = 0;

    var taxableIncome = Math.max(0, tiBeforeQbi - qbiDeduction);

    /* --- regular tax --- */
    var cgInTI = Math.min(inp.longTermGains, taxableIncome);
    var ordinaryTI = taxableIncome - cgInTI;
    var taxOrdinary = bracketTax(ordinaryTI, st);
    var taxCG = cgTax(cgInTI, ordinaryTI, st);
    var regularTax = taxOrdinary + taxCG;

    /* --- AMT (Form 6251) --- */
    // AMTI = AGI less the below-the-line deductions (standard deduction and SALT are disallowed,
    // so they never entered this figure); QBI deduction is allowed for AMT.
    var amti = Math.max(0, agi - schedule1A - qbiDeduction);
    var amtParams = AMT[st];
    var exemption = Math.max(0, amtParams.exempt - amtParams.phaseRate * Math.max(0, amti - amtParams.phaseStart));
    var amtBase = Math.max(0, amti - exemption);
    var amtCG = Math.min(cgInTI, amtBase);
    var amtOrdinary = amtBase - amtCG;
    var amtTaxOrdinary;
    if (amtOrdinary <= amtParams.rateBreak) {
      amtTaxOrdinary = amtOrdinary * 0.26;
    } else {
      amtTaxOrdinary = amtParams.rateBreak * 0.26 + (amtOrdinary - amtParams.rateBreak) * 0.28;
    }
    var tentativeMinimumTax = amtTaxOrdinary + taxCG; // gains keep 0/15/20 inside the AMT
    var amt = Math.max(0, tentativeMinimumTax - regularTax);

    /* --- credits --- */
    var preCredit = regularTax + amt;
    var ctcMax = CTC.perChild * inp.children + CTC.perOther * inp.dependents;
    var ctcPhase = CTC_PHASE_START[st];
    var ctcReduction = 0;
    if (ctcMax > 0 && agi > ctcPhase) {
      // $50 for each $1,000 (or fraction of $1,000) of MAGI above the threshold — IRC §24(b)(2)
      var increments = Math.ceil((agi - ctcPhase) / 1000);
      ctcReduction = Math.min(ctcMax, increments * 50);
    }
    var ctcAllowed = Math.max(0, ctcMax - ctcReduction);
    var ctcUsedAgainstTax = Math.min(ctcAllowed, preCredit);
    var taxAfterCredits = preCredit - ctcUsedAgainstTax;
    var actc = Math.min(
      CTC.refundable * inp.children,
      Math.max(0, 0.15 * (earnedIncome - CTC.earnFloor)),
      Math.max(0, ctcAllowed - ctcUsedAgainstTax)
    );
    var incomeTax = taxAfterCredits - actc; // may be negative (refundable credit)

    /* --- NIIT (§1411) --- */
    var nii = inp.longTermGains + inp.investmentIncome;
    var niit = NIIT_RATE * Math.min(nii, Math.max(0, agi - HIGH_INCOME[st]));

    /* --- additional Medicare (0.9%) --- */
    var medicareAdd = MEDICARE_ADD_RATE * Math.max(0, inp.wages + Math.max(0, seEarnings) - HIGH_INCOME[st]);

    /* --- IRMAA (two-year look-back, age 65+) --- */
    var irmmaAnnual = 0;
    if (inp.age65 > 0) {
      irmmaAnnual = round2(irmmaMonthly(agi, st) * 12 * inp.age65);
    }

    /* --- ACA premium tax credit (2026 coverage) --- */
    var fpl = povertyLine(inp.household);
    var fplRatio = fpl > 0 ? agi / fpl : 0;
    var acaSubsidy = 0, acaNetPremium = 0, acaCliffAt = fpl * 4;
    if (inp.aca) {
      if (fplRatio < 1.0) {
        // Below 100% of the poverty line the household is Medicaid-eligible, not a marketplace
        // customer, so no marketplace premium is modeled there.
        acaSubsidy = 0;
        acaNetPremium = 0;
      } else {
        if (fplRatio <= 4.0) {
          var required = acaApplicablePercent(fplRatio) * agi;
          acaSubsidy = Math.max(0, inp.acaBenchmark - required);
        }
        acaNetPremium = Math.max(0, inp.acaBenchmark - acaSubsidy);
      }
    }

    /* --- totals --- */
    var totalBurden = incomeTax + seTax + niit + medicareAdd + irmmaAnnual + acaNetPremium;

    var out = {
      year: TAX_YEAR,
      input: inp,
      agi: agi,
      magi: agi,
      seTax: seTax,
      seEarnings: seEarnings,
      halfSE: halfSE,
      earnedIncome: earnedIncome,
      saltCap: saltCap,
      saltDeduction: saltDeduction,
      itemized: itemized,
      standard: standard,
      usingItemized: usingItemized,
      baseDeduction: baseDeduction,
      schedule1A: schedule1A,
      schedule1AItems: { tips: tipDed, overtime: otDed, car: carDed, senior: seniorDed },
      qbi: qbi,
      qbiDeduction: qbiDeduction,
      qbiWageLimit: qbiWageLimit,
      qbiAppPct: qbiAppPct,
      tiBeforeQbi: tiBeforeQbi,
      taxableIncome: taxableIncome,
      ordinaryTI: ordinaryTI,
      cgInTI: cgInTI,
      taxOrdinary: taxOrdinary,
      taxCG: taxCG,
      regularTax: regularTax,
      marginalBracket: marginalBracket(ordinaryTI, st),
      amti: amti,
      amtExemption: exemption,
      amtBase: amtBase,
      amtOrdinary: amtOrdinary,
      amtCG: amtCG,
      amtTaxOrdinary: amtTaxOrdinary,
      tentativeMinimumTax: tentativeMinimumTax,
      amt: amt,
      ctcMax: ctcMax,
      ctcAllowed: ctcAllowed,
      ctcUsed: ctcUsedAgainstTax,
      actc: actc,
      incomeTax: incomeTax,
      nii: nii,
      niit: niit,
      medicareAdd: medicareAdd,
      irmma: irmmaAnnual,
      acaFpl: fpl,
      acaFplRatio: fplRatio,
      acaSubsidy: acaSubsidy,
      acaNetPremium: acaNetPremium,
      acaCliffAt: acaCliffAt,
      totalBurden: totalBurden,
      effectiveRate: agi > 0 ? totalBurden / agi : 0,
      federalRate: agi > 0 ? incomeTax / agi : 0
    };
    return out;
  }

  /* ---------------------------------------------------------------- *
   * marginal analysis: what the next $1,000 of income costs
   * ---------------------------------------------------------------- */

  function withDriver(inp, driver, amount) {
    var copy = {};
    for (var k in inp) if (Object.prototype.hasOwnProperty.call(inp, k)) copy[k] = inp[k];
    if (driver === 'se') copy.seIncome = amount; else copy.wages = amount;
    return copy;
  }

  function driverAmount(inp) {
    return inp.driver === 'se' ? inp.seIncome : inp.wages;
  }

  // Solve for the driver amount that produces a given AGI. AGI moves with the driver at a
  // slope of about 1 (exactly 1 except where the Social Security wage base splits wages and
  // SE earnings), so a Newton step with slope 1 converges in a few passes.
  function solveDriverForAGI(inp, targetAGI, guess) {
    var d;
    if (typeof guess === 'number' && isFinite(guess)) d = Math.max(0, guess);
    else {
      var base = compute(inp);
      d = Math.max(0, driverAmount(inp) + (targetAGI - base.agi));
    }
    for (var i = 0; i < 10; i++) {
      var o = compute(withDriver(inp, inp.driver, d));
      var gap = targetAGI - o.agi;
      if (Math.abs(gap) < 0.05) break;
      d = Math.max(0, d + gap);
    }
    return d;
  }

  // Rebuild the return at a target AGI. Above today's AGI the adjustable driver grows;
  // below it, income is taken away driver first (the same component the curve moves), then
  // from the other components in a fixed order, so the chart, the cards and the headline
  // all price one path and a cliff that sits under the user's income can still be priced.
  var REDUCIBLE_REST = ['ordinaryOther', 'investmentIncome', 'longTermGains'];
  function reducibleOrder(inp) {
    return (inp.driver === 'se' ? ['seIncome', 'wages'] : ['wages', 'seIncome']).concat(REDUCIBLE_REST);
  }

  function reduceIncome(inp, amount) {
    var out = {};
    for (var k in inp) if (Object.prototype.hasOwnProperty.call(inp, k)) out[k] = inp[k];
    var left = Math.max(0, amount);
    var REDUCIBLE = reducibleOrder(inp);
    for (var i = 0; i < REDUCIBLE.length && left > 0; i++) {
      var key = REDUCIBLE[i];
      var take = Math.min(left, out[key] || 0);
      out[key] = (out[key] || 0) - take;
      left -= take;
    }
    return out;
  }

  function withAGI(inp, targetAGI) {
    var base = compute(inp);
    if (Math.abs(targetAGI - base.agi) < 0.5) return inp;
    if (targetAGI > base.agi) {
      var d = Math.max(0, driverAmount(inp) + (targetAGI - base.agi));
      for (var i = 0; i < 12; i++) {
        var o = compute(withDriver(inp, inp.driver, d));
        var gap = targetAGI - o.agi;
        if (Math.abs(gap) < 0.05) break;
        d = Math.max(0, d + gap);
      }
      return withDriver(inp, inp.driver, d);
    }
    var amount = base.agi - targetAGI;
    var best = reduceIncome(inp, amount);
    for (var j = 0; j < 12; j++) {
      var cand = reduceIncome(inp, amount);
      var o2 = compute(cand);
      var gap2 = targetAGI - o2.agi;
      best = cand;
      if (Math.abs(gap2) < 0.05) break;
      amount = Math.max(0, amount - gap2);
    }
    return best;
  }

  function evalAtAGI(inp, targetAGI) {
    return compute(withAGI(inp, targetAGI));
  }

  function costAtAGI(inp, targetAGI) {
    return evalAtAGI(inp, targetAGI).totalBurden;
  }

  // Bucket marginal cost: extra burden from the next `bucket` of AGI, as a ratio.
  function marginalAt(inp, out, bucket) {
    bucket = bucket || 1000;
    var base = out.totalBurden;
    var above = costAtAGI(inp, out.agi + bucket);
    return { dollars: above - base, ratio: (above - base) / bucket };
  }

  /* ---------------------------------------------------------------- *
   * cliff catalogue
   * ---------------------------------------------------------------- */

  // measure: which computed figure the threshold is stated in
  var CLIFFS = [
    {
      id: 'aca',
      name: 'ACA subsidy cliff (400% FPL)',
      cite: 'IRC §36B(c)(1)(A); Rev. Proc. 2025-25',
      measure: 'agi', kind: 'step',
      threshold: function (o) { return o.acaCliffAt; },
      applies: function (o) { return o.input.aca; },
      blurb: 'One dollar over 400% of the federal poverty line and the entire premium tax credit disappears.'
    },
    {
      id: 'salt-start',
      name: 'SALT cap starts shrinking',
      cite: 'IRC §164(b)(7)(B)',
      measure: 'agi', kind: 'ramp',
      // The cap only starts biting once it falls below what this filer actually paid.
      threshold: function (o) {
        var base = saltThreshold(o.input.status);
        var paid = Math.min(o.input.saltPaid, SALT.cap);
        return Math.max(base, base + (SALT.cap - paid) / SALT.rate);
      },
      applies: function (o) { return o.usingItemized && o.input.saltPaid > SALT.floor; },
      blurb: 'Every $1,000 of MAGI above the threshold removes $300 of the state and local tax deduction.'
    },
    {
      id: 'salt-floor',
      name: 'SALT cap hits the $10,000 floor',
      cite: 'IRC §164(b)(7)(B)(iii)',
      measure: 'agi', kind: 'ramp',
      threshold: function (o) { return saltThreshold(o.input.status) + (SALT.cap - SALT.floor) / SALT.rate; },
      applies: function (o) { return o.usingItemized && o.input.saltPaid > SALT.floor; },
      blurb: 'Past this line the phase-down stops biting: the cap stays at $10,000.'
    },
    {
      id: 'niit',
      name: 'Net investment income tax',
      cite: 'IRC §1411',
      measure: 'agi', kind: 'ramp',
      threshold: function (o) { return HIGH_INCOME[o.input.status]; },
      applies: function (o) { return o.nii > 0; },
      blurb: '3.8% on investment income, on top of the capital gains rate, once MAGI clears the threshold.'
    },
    {
      id: 'medicare-add',
      name: 'Additional Medicare tax (0.9%)',
      cite: 'IRC §3101(b)(2); SSA 2026',
      measure: 'medbase', kind: 'ramp',
      threshold: function (o) { return HIGH_INCOME[o.input.status]; },
      applies: function (o) { return o.input.wages + o.input.seIncome > 0; },
      blurb: 'Wages and self-employment earnings above the threshold carry an extra 0.9%.'
    },
    {
      id: 'qbi-start',
      name: 'QBI deduction starts winding down',
      cite: 'IRC §199A(b)(3), §199A(d)(3)',
      measure: 'tiq', kind: 'ramp',
      threshold: function (o) { return QBI[o.input.status][0]; },
      applies: function (o) { return o.qbi >= QBI_MIN_QBI; },
      blurb: 'Inside the phase-in band the 20% deduction shrinks (and disappears entirely for SSTBs).'
    },
    {
      id: 'qbi-end',
      name: 'QBI deduction gone',
      cite: 'IRC §199A(b)(3)(B)',
      measure: 'tiq', kind: 'ramp',
      threshold: function (o) { return QBI[o.input.status][1]; },
      applies: function (o) { return o.qbi >= QBI_MIN_QBI; },
      blurb: 'Past the top of the band an SSTB gets nothing, and a business with no W-2 wages gets nothing.'
    },
    {
      id: 'amt-start',
      name: 'AMT exemption starts phasing out',
      cite: 'IRC §55(d)(2); P.L. 119-21 §70107',
      measure: 'amti', kind: 'ramp',
      threshold: function (o) { return AMT[o.input.status].phaseStart; },
      applies: function () { return true; },
      blurb: 'OBBBA doubled the phase-out rate to 50%, so each extra dollar adds $1.50 to the AMT base.'
    },
    {
      id: 'amt-end',
      name: 'AMT exemption fully gone',
      cite: 'IRC §55(d)(2)',
      measure: 'amti', kind: 'ramp',
      threshold: function (o) { var p = AMT[o.input.status]; return p.phaseStart + p.exempt / p.phaseRate; },
      applies: function () { return true; },
      blurb: 'Above this AMTI the exemption is zero and the AMT runs at a flat 26%/28% of the base.'
    },
    {
      id: 'ctc',
      name: 'Child tax credit phase-out',
      cite: 'IRC §24(b)(2)',
      measure: 'agi', kind: 'ramp',
      threshold: function (o) { return CTC_PHASE_START[o.input.status]; },
      applies: function (o) { return o.ctcMax > 0; },
      blurb: 'The credit drops $50 for every $1,000 of MAGI above the threshold.'
    },
    {
      id: 'tips',
      name: 'Tips deduction phase-out',
      cite: 'IRS Schedule 1-A, Part II',
      measure: 'agi', kind: 'ramp',
      threshold: function (o) { return o.input.status === 'mfj' ? S1A.tipsPhaseStart.mfj : S1A.tipsPhaseStart.other; },
      applies: function (o) { return o.input.tips > 0; },
      blurb: 'The $25,000 tips deduction falls by $100 per $1,000 of MAGI over the threshold.'
    },
    {
      id: 'overtime',
      name: 'Overtime deduction phase-out',
      cite: 'IRS Schedule 1-A, Part III',
      measure: 'agi', kind: 'ramp',
      threshold: function (o) { return o.input.status === 'mfj' ? S1A.otPhaseStart.mfj : S1A.otPhaseStart.other; },
      applies: function (o) { return o.input.overtime > 0; },
      blurb: 'The overtime deduction falls by $100 per $1,000 of MAGI over the threshold.'
    },
    {
      id: 'car',
      name: 'Car loan interest deduction phase-out',
      cite: 'IRS Schedule 1-A, Part IV',
      measure: 'agi', kind: 'ramp',
      threshold: function (o) { return o.input.status === 'mfj' ? S1A.carPhaseStart.mfj : S1A.carPhaseStart.other; },
      applies: function (o) { return o.input.carLoanInterest > 0; },
      blurb: 'The $10,000 car loan interest deduction falls by $200 per $1,000 of MAGI over the threshold.'
    },
    {
      id: 'senior',
      name: 'Senior deduction phase-out',
      cite: 'IRS Schedule 1-A, Part V',
      measure: 'agi', kind: 'ramp',
      threshold: function (o) { return o.input.status === 'mfj' ? S1A.seniorPhaseStart.mfj : S1A.seniorPhaseStart.other; },
      applies: function (o) { return o.input.age65 > 0 && o.input.status !== 'mfs'; },
      blurb: 'The $6,000-per-person senior deduction falls by 6 cents per dollar of MAGI over the threshold.'
    },
    {
      id: 'cg15',
      name: 'Capital gains reach 15%',
      cite: 'IRC §1(h); Rev. Proc. 2025-32 §4.03',
      measure: 'ti', kind: 'ramp',
      threshold: function (o) { return LTCG[o.input.status][0]; },
      applies: function (o) { return o.input.longTermGains > 0; },
      blurb: 'Long-term gains and qualified dividends stop being free.'
    },
    {
      id: 'cg20',
      name: 'Capital gains reach 20%',
      cite: 'IRC §1(h); Rev. Proc. 2025-32 §4.03',
      measure: 'ti', kind: 'ramp',
      threshold: function (o) { return LTCG[o.input.status][1]; },
      applies: function (o) { return o.input.longTermGains > 0; },
      blurb: 'The top capital gains rate begins.'
    },
    {
      id: 'b35',
      name: '35% ordinary bracket',
      cite: 'IRC §1(j)(2); Rev. Proc. 2025-32 §4.01',
      measure: 'oti', kind: 'ramp',
      threshold: function (o) {
        var t = BRACKETS[o.input.status];
        return t[4][0];
      },
      applies: function () { return true; },
      blurb: 'The ordinary income rate steps up by 3 points.'
    },
    {
      id: 'b37',
      name: '37% ordinary bracket',
      cite: 'IRC §1(j)(2); Rev. Proc. 2025-32 §4.01',
      measure: 'oti', kind: 'ramp',
      threshold: function (o) { return BRACKETS[o.input.status][5][0]; },
      applies: function () { return true; },
      blurb: 'The top ordinary rate.'
    }
  ];

  // One cliff per IRMAA tier. The tiers are stated as an upper MAGI bound, so the line where
  // the premium steps up to tier j is the upper bound of tier j−1.
  (function () {
    for (var j = 1; j <= 5; j++) {
      (function (j) {
        CLIFFS.push({
          id: 'irmma-' + j,
          name: 'IRMAA tier ' + j + ' (Medicare premium jump)',
          cite: 'CMS 2026 Part B/D premium table',
          measure: 'agi', kind: 'step',
          threshold: function (o) {
            var t = IRMAA_TIERS[o.input.status];
            return (j < t.length && t[j][1] > t[j - 1][1]) ? t[j - 1][0] : Infinity;
          },
          applies: function (o) { return o.input.age65 > 0; },
          blurb: 'The whole year of Part B and Part D premiums steps up at the line, for each person on Medicare.'
        });
      })(j);
    }
  })();

  function measureOf(out, measure) {
    if (measure === 'ti') return out.taxableIncome;
    if (measure === 'tiq') return out.tiBeforeQbi;   // §199A tests taxable income before the QBI deduction
    if (measure === 'oti') return out.ordinaryTI;    // ordinary brackets ignore the capital-gain stack
    if (measure === 'medbase') return out.input.wages + out.seEarnings; // Form 8959: wages + SE earnings
    if (measure === 'amti') return out.amti;
    if (measure === 'earned') return out.earnedIncome;
    return out.agi;
  }

  // Find the AGI at which `measure` reaches `target` (monotone increasing).
  function agiForMeasure(inp, measure, target) {
    var lo = 0, hi = 3000000;
    for (var i = 0; i < 26; i++) {
      var mid = (lo + hi) / 2;
      var o = evalAtAGI(inp, mid);
      if (measureOf(o, measure) < target) lo = mid; else hi = mid;
    }
    return (lo + hi) / 2;
  }

  function cliffReport(rawInput) {
    var inp = normalize(rawInput);
    var out = compute(inp);
    var list = [];
    for (var i = 0; i < CLIFFS.length; i++) {
      var def = CLIFFS[i];
      if (!def.applies(out)) continue;
      var target = def.threshold(out);
      if (!isFinite(target)) continue;
      var agiAt = def.measure === 'agi' ? target : agiForMeasure(inp, def.measure, target);
      if (agiAt > 2200000) continue;
      var below = costAtAGI(inp, Math.max(0, agiAt - 1000));
      var at = costAtAGI(inp, agiAt);
      var above = costAtAGI(inp, agiAt + 1000);
      var slopeBelow = (at - below) / 1000;
      var slopeAbove = (above - at) / 1000;
      list.push({
        id: def.id,
        name: def.name,
        cite: def.cite,
        blurb: def.blurb,
        kind: def.kind,
        measure: def.measure,
        thresholdValue: target,
        agiAt: agiAt,
        distance: agiAt - out.agi,
        emtrBelow: slopeBelow,
        emtrAbove: slopeAbove,
        premiumPer1000: (slopeAbove - slopeBelow) * 1000,
        stepCost: above - at - slopeBelow * 1000
      });
    }
    list.sort(function (a, b) { return Math.abs(a.distance) - Math.abs(b.distance); });
    return { current: out, cliffs: list };
  }

  /* ---------------------------------------------------------------- *
   * scenarios
   * ---------------------------------------------------------------- */

  var SCENARIOS = [
    { id: 'bonus', label: 'Year-end bonus', field: 'wages', amount: 20000, note: 'Ordinary W-2 income' },
    { id: 'roth', label: 'Roth conversion', field: 'ordinaryOther', amount: 50000, note: 'Ordinary income, not investment income' },
    { id: 'side', label: 'Side business profit', field: 'seIncome', amount: 10000, note: 'Self-employment income, QBI-eligible' },
    { id: 'gains', label: 'Take $50,000 of gains', field: 'longTermGains', amount: 50000, note: 'Long-term capital gain' }
  ];

  function runScenarios(rawInput) {
    var inp = normalize(rawInput);
    var base = compute(inp);
    var rows = [];
    for (var i = 0; i < SCENARIOS.length; i++) {
      var s = SCENARIOS[i];
      var copy = {};
      for (var k in inp) if (Object.prototype.hasOwnProperty.call(inp, k)) copy[k] = inp[k];
      copy[s.field] = inp[s.field] + s.amount;
      if (s.field === 'wages') { copy.tips = Math.min(copy.tips, copy.wages); copy.overtime = Math.min(copy.overtime, copy.wages); }
      var next = compute(copy);
      // Lines this scenario's own income crosses, each tested on the cliff's own measure.
      var crossed = [];
      for (var c = 0; c < CLIFFS.length; c++) {
        var def = CLIFFS[c];
        if (!def.applies(next)) continue;
        var line = def.threshold(next);
        if (!isFinite(line)) continue;
        if (measureOf(base, def.measure) <= line && measureOf(next, def.measure) > line) {
          crossed.push({ id: def.id, name: def.name });
        }
      }
      rows.push({
        id: s.id,
        label: s.label,
        note: s.note,
        amount: s.amount,
        deltaTax: next.totalBurden - base.totalBurden,
        per1000: (next.totalBurden - base.totalBurden) / (next.agi - base.agi) * 1000,
        crossed: crossed,
        result: next
      });
    }
    return { base: base, rows: rows };
  }

  /* ---------------------------------------------------------------- *
   * chart series
   * ---------------------------------------------------------------- */

  // Sample the EMTR curve on a $1,000 grid of AGI: each point is the burden carried by
  // exactly one $1,000 of AGI, which keeps the many $1,000-step phase-outs from aliasing.
  function curve(rawInput, opts) {
    opts = opts || {};
    var inp = normalize(rawInput);
    var xMax = opts.xMax || 800000;
    var step = xMax > 900000 ? 2000 : 1000;
    // With no self-employment income, AGI moves one-for-one with wages above the floor,
    // so those points are exact without solving.
    var fast = inp.seIncome === 0 && inp.driver === 'wages';
    var agiFloor = fast ? compute(withDriver(inp, 'wages', 0)).agi : 0;
    var pts = [];
    var prev = null;
    for (var x = 0; x <= xMax + step; x += step) {
      var o;
      if (fast && x >= agiFloor) {
        o = compute(withDriver(inp, 'wages', x - agiFloor));
      } else {
        o = evalAtAGI(inp, x);
      }
      if (prev) {
        var dA = o.agi - prev.agi;
        if (dA > step * 0.6) pts.push({ x: (o.agi + prev.agi) / 2, y: (o.totalBurden - prev.totalBurden) / dA });
      }
      prev = o;
    }
    return pts;
  }

  return {
    TAX_YEAR: TAX_YEAR,
    BRACKETS: BRACKETS, STD: STD, LTCG: LTCG, AMT: AMT, QBI: QBI, SALT: SALT, saltThreshold: saltThreshold,
    HIGH_INCOME: HIGH_INCOME, CTC: CTC, IRMAA_TIERS: IRMAA_TIERS, S1A: S1A,
    SS_WAGE_BASE: SS_WAGE_BASE, ACA_BANDS: ACA_BANDS, CLIFFS: CLIFFS,
    compute: compute,
    normalize: normalize,
    cliffReport: cliffReport,
    runScenarios: runScenarios,
    curve: curve,
    bracketTax: bracketTax,
    cgTax: cgTax,
    povertyLine: povertyLine,
    acaApplicablePercent: acaApplicablePercent,
    irmmaMonthly: irmmaMonthly,
    evalAtAGI: evalAtAGI, withAGI: withAGI,
    costAtAGI: costAtAGI,
    marginalAt: marginalAt,
    solveDriverForAGI: solveDriverForAGI,
    withDriver: withDriver
  };
});
