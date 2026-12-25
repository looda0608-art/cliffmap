/* CliffMap — view layer. Reads the form, asks the engine, draws the map. */
(function () {
  'use strict';

  var E = window.CliffTax;
  if (!E) return;

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  var usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  var usd2 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
  var num0 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

  function money(v) {
    var neg = v < 0;
    var s = usd0.format(Math.abs(v));
    return (neg ? '−' : '') + s;
  }
  function pct(v, d) { return (v * 100).toFixed(d == null ? 1 : d) + '%'; }

  var STATUS_LABEL = { single: 'Single', mfj: 'Married filing jointly', mfs: 'Married filing separately', hoh: 'Head of household' };
  var MEASURE_LABEL = { agi: 'AGI', ti: 'taxable income', tiq: 'taxable income', oti: 'ordinary taxable income', amti: 'AMTI', medbase: 'wages + SE earnings' };

  var NUMBER_FIELDS = [
    'wages', 'seIncome', 'longTermGains', 'investmentIncome', 'ordinaryOther',
    'saltPaid', 'otherItemized', 'children', 'dependents', 'tips', 'overtime',
    'carLoanInterest', 'businessWages', 'businessUBIA', 'household', 'acaBenchmark'
  ];

  var PRESETS = {
    w2: { status: 'single', wages: 250000, saltPaid: 12000 },
    business: { status: 'single', wages: 0, seIncome: 300000, seSSTB: true, saltPaid: 15000 },
    family: { status: 'mfj', wages: 400000, children: 2, saltPaid: 40000, otherItemized: 25000 },
    retiree: { status: 'single', age65: 1, wages: 0, ordinaryOther: 58000, investmentIncome: 6000, aca: true, household: 1, acaBenchmark: 12000 }
  };

  var state = {};
  var report = null;
  var series = [];
  var xMax = 800000;
  var rangeLocked = false;
  var frame = null;

  /* ------------------------------------------------------------ state */

  function defaultState() {
    var s = { status: 'single', seSSTB: true, aca: false, age65: 0 };
    NUMBER_FIELDS.forEach(function (f) { s[f] = 0; });
    s.wages = 250000;
    s.household = 1;
    s.acaBenchmark = 9000;
    s.age65 = 0;
    return s;
  }

  function readForm() {
    var s = {};
    var statusEl = $('input[name="status"]:checked');
    s.status = statusEl ? statusEl.value : 'single';
    NUMBER_FIELDS.forEach(function (f) {
      var el = $('#' + f);
      s[f] = el ? (parseFloat(el.value) || 0) : 0;
    });
    s.age65 = parseInt($('#age65').value, 10) || 0;
    // "Two (joint)" only exists on a joint return; keep the control and the engine in step.
    if (s.status !== 'mfj' && s.age65 > 1) { s.age65 = 1; $('#age65').value = '1'; }
    s.seSSTB = $('#seSSTB').checked;
    s.aca = $('#aca').checked;
    return s;
  }

  function writeForm(s, skipFocus) {
    var statusEl = $('input[name="status"][value="' + s.status + '"]');
    if (statusEl) statusEl.checked = true;
    NUMBER_FIELDS.forEach(function (f) {
      var el = $('#' + f);
      if (el && document.activeElement !== el) el.value = s[f] || 0;
    });
    $('#age65').value = String(s.age65 || 0);
    $('#seSSTB').checked = s.seSSTB !== false;
    $('#aca').checked = !!s.aca;
    syncSliders(s);
  }

  function syncSliders(s, fromInput) {
    var slider = $('#wages-slider'), input = $('#wages');
    var max = Math.max(1500000, Math.ceil((s.wages || 0) / 100000) * 100000);
    slider.max = String(max);
    slider.value = String(Math.min(s.wages || 0, max));
    // Never rewrite the field the user is typing in: it moves the caret and eats "." and "-".
    if (!fromInput) input.value = s.wages || 0;
    var hint = $('#wages-hint');
    if (hint) hint.textContent = s.wages > 0 ? 'Slide to see the whole map move.' : '';
  }

  /* ------------------------------------------------------------ url state */

  var KEY_ORDER = ['status', 'wages', 'seIncome', 'seSSTB', 'longTermGains', 'investmentIncome', 'ordinaryOther',
    'saltPaid', 'otherItemized', 'children', 'dependents', 'age65', 'tips', 'overtime', 'carLoanInterest',
    'businessWages', 'businessUBIA', 'aca', 'household', 'acaBenchmark'];

  function encodeState(s) {
    var arr = KEY_ORDER.map(function (k) {
      var v = s[k];
      return v === true ? 1 : v === false ? 0 : (typeof v === 'string' ? v : (v || 0));
    });
    return btoa(JSON.stringify(arr)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function decodeState(str) {
    try {
      var json = atob(str.replace(/-/g, '+').replace(/_/g, '/'));
      var arr = JSON.parse(json);
      if (!Array.isArray(arr)) return null;
      var s = defaultState();
      KEY_ORDER.forEach(function (k, i) {
        if (i >= arr.length) return;
        s[k] = arr[i];
      });
      s.seSSTB = !!s.seSSTB;
      s.aca = !!s.aca;
      return s;
    } catch (err) { return null; }
  }

  function readHash() {
    var m = /[#&]s=([A-Za-z0-9\-_]+)/.exec(location.hash);
    return m ? decodeState(m[1]) : null;
  }

  var hashTimer = null;
  function pushHash(s) {
    clearTimeout(hashTimer);
    hashTimer = setTimeout(function () {
      var h = '#s=' + encodeState(s);
      if (location.hash !== h) history.replaceState(null, '', h);
    }, 220);
  }

  /* ------------------------------------------------------------ render */

  function schedule(reason) {
    if (reason === 'input') state = readForm();
    if (frame) cancelAnimationFrame(frame);
    frame = requestAnimationFrame(function () { frame = null; drawAll(); });
  }

  function autoRange(agi) {
    if (rangeLocked) return;
    var want = agi > 820000 ? 1500000 : (agi > 0 && agi < 120000 ? 250000 : 800000);
    if (want === xMax && series.length) return;
    xMax = want;
    $$('.ranges button').forEach(function (b) { b.classList.toggle('on', parseFloat(b.dataset.range) === xMax); });
  }

  function drawAll() {
    // The next $1,000 comes from the income the user actually has: with a business profit and
    // no W-2 wages, move the business profit (engine driver 'se') instead of adding phantom wages.
    state.driver = (!(parseFloat(state.wages) > 0) && parseFloat(state.seIncome) > 0) ? 'se' : 'wages';
    report = E.cliffReport(state);
    autoRange(report.current.agi);
    var cur = report.current;

    var bucket = E.marginalAt(state, cur, 1000);
    renderVerdict(cur, bucket);
    renderCards(report.cliffs);
    renderLedger(cur);

    series = E.curve(state, { xMax: xMax, samples: xMax > 900000 ? 1300 : 950 });
    drawChart();
    renderScenarios();
    pushHash(state);
  }

  function renderVerdict(cur, bucket) {
    var ratio = bucket.ratio;
    var shown = Math.max(ratio, 0);
    $('#emtr-big').innerHTML = pct(shown) + '<small>of your next $1,000</small>';
    $('#emtr-sub').textContent = money(bucket.dollars) + ' of federal burden on the next $1,000 of income.';

    $('#stat-bracket').textContent = pct(cur.marginalBracket, 0);
    $('#stat-marginal').textContent = pct(shown);
    $('#stat-burden').textContent = money(cur.totalBurden);
    $('#stat-share').textContent = pct(cur.effectiveRate);

    // where the next $1,000 actually goes
    var after = E.evalAtAGI(state, cur.agi + 1000);
    var parts = [
      { name: 'Income tax + AMT', value: (after.regularTax + after.amt - after.ctcUsed - after.actc) - (cur.regularTax + cur.amt - cur.ctcUsed - cur.actc) },
      { name: 'Self-employment tax', value: after.seTax - cur.seTax },
      { name: '3.8% net investment', value: after.niit - cur.niit },
      { name: '0.9% Medicare', value: after.medicareAdd - cur.medicareAdd },
      { name: 'Medicare premiums', value: after.irmma - cur.irmma },
      { name: 'Marketplace premium', value: after.acaNetPremium - cur.acaNetPremium }
    ];
    var maxPart = Math.max.apply(null, parts.map(function (p) { return Math.abs(p.value); }).concat([1]));
    var box = $('#breakdown');
    box.innerHTML = '';
    parts.filter(function (p) { return Math.abs(p.value) >= 0.5; }).forEach(function (p) {
      var row = document.createElement('div');
      row.className = 'bd-row';
      row.innerHTML = '<span class="bd-name">' + p.name + '</span>' +
        '<span class="bd-bar"><i style="width:' + Math.max(2, Math.abs(p.value) / maxPart * 100) + '%"></i></span>' +
        '<span class="bd-val">' + money(p.value) + '</span>';
      box.appendChild(row);
    });
    var total = document.createElement('div');
    total.className = 'bd-row total';
    total.innerHTML = '<span class="bd-name">All-in</span><span class="bd-bar"><i style="width:100%"></i></span>' +
      '<span class="bd-val">' + money(bucket.dollars) + '</span>';
    box.appendChild(total);
  }

  function renderCards(cliffs) {
    var wrap = $('#cards');
    wrap.innerHTML = '';
    if (!cliffs.length) {
      wrap.innerHTML = '<p class="hint">No cliffs apply to this return.</p>';
      return;
    }
    cliffs.slice(0, 8).forEach(function (c, i) {
      var near = Math.abs(c.distance) < 15000;
      var cls = c.distance < 0 ? 'past' : (near ? 'near' : 'far');
      var head = Math.abs(c.distance) < 500 ? 'at the line'
        : c.distance > 0 ? money(c.distance) + ' to go' : 'past by ' + money(-c.distance);
      var premium = c.premiumPer1000;
      var premiumText;
      if (c.kind === 'step' && Math.abs(c.stepCost) >= 5) {
        // A step cliff is charged once for the year when the line is crossed, not on every $1,000 after it.
        premiumText = '<b>' + (c.stepCost > 0 ? '+' : '') + money(c.stepCost) + '</b> for the year, charged once ' +
          (c.distance < 0 ? 'at that line — you are already past it.' : 'when you cross the line, not per $1,000.');
      } else if (Math.abs(premium) < 5) {
        premiumText = 'No extra charge at this income — the line does not change your bill.';
      } else if (premium > 0) {
        premiumText = c.distance < 0
          ? '<b>+' + money(premium) + '</b> per $1,000 at that line — you are already past it.'
          : '<b>+' + money(premium) + '</b> per $1,000 past the line, above the ordinary rate.';
      } else {
        premiumText = '<b>' + money(premium) + '</b> per $1,000 past the line — the extra charge ends here.';
      }
      var card = document.createElement('article');
      card.className = 'card ' + cls;
      card.innerHTML =
        '<div class="card-top"><span class="card-rank">' + String(i + 1).padStart(2, '0') + '</span>' +
        '<span class="card-rank">' + (MEASURE_LABEL[c.measure] || 'AGI') + '</span></div>' +
        '<h3>' + c.name + '</h3>' +
        '<p class="dist">' + head + '</p>' +
        '<p class="at">line at ' + money(c.agiAt) + ' AGI</p>' +
        '<p class="premium">' + premiumText + '</p>' +
        '<p class="blurb">' + c.blurb + '</p>' +
        '<p class="cite">' + c.cite + '</p>';
      wrap.appendChild(card);
    });
  }

  function ledgerRow(label, value, cls) {
    return '<tr' + (cls ? ' class="' + cls + '"' : '') + '><td>' + label + '</td><td>' + value + '</td></tr>';
  }

  function renderLedger(o) {
    var rows = [];
    rows.push(ledgerRow('Income', '', 'section-row'));
    if (o.input.wages) rows.push(ledgerRow('W-2 wages' + (o.input.tips ? ' (tips ' + money(o.input.tips) + ')' : ''), money(o.input.wages)));
    if (o.input.seIncome) rows.push(ledgerRow('Business profit', money(o.input.seIncome)));
    if (o.input.longTermGains) rows.push(ledgerRow('Long-term gains + qualified dividends', money(o.input.longTermGains)));
    if (o.input.investmentIncome) rows.push(ledgerRow('Interest, non-qualified dividends', money(o.input.investmentIncome)));
    if (o.input.ordinaryOther) rows.push(ledgerRow('Other ordinary income', money(o.input.ordinaryOther)));
    if (o.seTax) rows.push(ledgerRow('Half of self-employment tax', '−' + money(o.halfSE)));
    rows.push(ledgerRow('Adjusted gross income', money(o.agi), 'em'));

    rows.push(ledgerRow('Deductions', '', 'section-row'));
    rows.push(ledgerRow('SALT allowed (' + money(o.saltDeduction) + ' of ' + money(o.input.saltPaid) + ' paid, cap ' + money(o.saltCap) + ')', o.usingItemized ? '−' + money(o.saltDeduction) : 'standard deduction'));
    if (o.usingItemized) {
      rows.push(ledgerRow('Other itemized', '−' + money(o.input.otherItemized)));
    } else {
      rows.push(ledgerRow('Standard deduction', '−' + money(o.standard)));
    }
    if (o.schedule1A) {
      var items = o.schedule1AItems;
      var parts = [];
      if (items.tips) parts.push('tips ' + money(items.tips));
      if (items.overtime) parts.push('overtime ' + money(items.overtime));
      if (items.car) parts.push('car loan ' + money(items.car));
      if (items.senior) parts.push('senior ' + money(items.senior));
      rows.push(ledgerRow('Schedule 1-A deductions (' + parts.join(', ') + ')', '−' + money(o.schedule1A)));
    }
    if (o.qbi) rows.push(ledgerRow('§199A QBI deduction', '−' + money(o.qbiDeduction)));
    rows.push(ledgerRow('Taxable income', money(o.taxableIncome), 'em'));

    rows.push(ledgerRow('Federal income tax', '', 'section-row'));
    rows.push(ledgerRow('Ordinary income ' + money(o.ordinaryTI) + ' at the ' + pct(o.marginalBracket, 0) + ' bracket', money(o.taxOrdinary)));
    if (o.cgInTI) rows.push(ledgerRow('Capital gains ' + money(o.cgInTI) + ' at 0/15/20%', money(o.taxCG)));
    rows.push(ledgerRow('Regular tax', money(o.regularTax)));
    rows.push(ledgerRow('AMT base ' + money(o.amtBase) + ' less exemption ' + money(o.amtExemption), money(o.amt)));
    if (o.ctcMax) rows.push(ledgerRow('Child tax credit (' + money(o.ctcAllowed) + ' allowed, ' + money(o.actc) + ' refundable)', '−' + money(o.ctcUsed + o.actc)));
    rows.push(ledgerRow('Income tax after credits', money(o.incomeTax), 'em'));

    rows.push(ledgerRow('Surtaxes and premiums', '', 'section-row'));
    if (o.seTax) rows.push(ledgerRow('Self-employment tax', money(o.seTax)));
    if (o.niit) rows.push(ledgerRow('Net investment income tax (3.8%)', money(o.niit)));
    if (o.medicareAdd) rows.push(ledgerRow('Additional Medicare (0.9%)', money(o.medicareAdd)));
    if (o.irmma) rows.push(ledgerRow('IRMAA Medicare premiums', money(o.irmma)));
    if (o.input.aca) {
      rows.push(ledgerRow('Marketplace premium ' + money(o.input.acaBenchmark) + ' less credit ' + money(o.acaSubsidy), money(o.acaNetPremium)));
      rows.push(ledgerRow('Subsidy cliff at 400% FPL', money(o.acaCliffAt)));
    }
    rows.push(ledgerRow('Total federal burden', money(o.totalBurden) + '  (' + pct(o.effectiveRate) + ' of AGI)', 'em'));

    $('#ledger').innerHTML = rows.join('');
  }

  function renderScenarios() {
    var sc;
    try { sc = E.runScenarios(state); } catch (err) { return; }
    var body = $('#scenario-body');
    body.innerHTML = '';
    sc.rows.forEach(function (r) {
      // Lines this scenario's own income crosses (a capital gain does not move ordinary taxable
      // income, a conversion does not move wages), as computed by the engine per cliff measure.
      var crossed = (r.crossed || []).slice(0, 2);
      var tr = document.createElement('tr');
      tr.innerHTML =
        '<td class="what"><strong>' + r.label + '</strong><span>' + r.note + '</span></td>' +
        '<td class="num">' + money(r.amount) + '</td>' +
        '<td class="num">' + money(r.deltaTax) + '</td>' +
        '<td class="num">' + money(r.per1000) + '</td>' +
        '<td>' + (crossed.length
          ? '<span class="cross">' + crossed.map(function (c) { return c.name.replace(/ \(.*\)$/, ''); }).join(' · ') + '</span>'
          : '<span class="none">—</span>') + '</td>';
      body.appendChild(tr);
    });
  }

  /* ------------------------------------------------------------ chart */

  var chartCanvas = $('#chart');
  var chartCtx = chartCanvas.getContext('2d');
  var chartGeom = null;

  function niceStep(range, target) {
    var raw = range / target;
    var mag = Math.pow(10, Math.floor(Math.log10(raw)));
    var mult = [1, 2, 2.5, 5, 10].find(function (m) { return raw <= m * mag; }) || 10;
    return mult * mag;
  }

  function drawChart() {
    var box = chartCanvas.parentNode.getBoundingClientRect();
    var w = Math.max(320, box.width), h = Math.max(200, box.height);
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    chartCanvas.width = Math.round(w * dpr);
    chartCanvas.height = Math.round(h * dpr);
    chartCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    chartGeom = paintChart(chartCtx, { w: w, h: h, series: series, cliffs: report.cliffs, current: report.current, xMax: xMax, compact: false });
  }

  function paintChart(ctx, opt) {
    var w = opt.w, h = opt.h;
    var pad = opt.compact ? { l: 40, r: 12, t: 12, b: 22 } : { l: 46, r: 16, t: 30, b: 30 };
    var plotW = w - pad.l - pad.r, plotH = h - pad.t - pad.b;

    ctx.clearRect(0, 0, w, h);

    var maxY = 0.6, minY = 0;
    opt.series.forEach(function (p) {
      if (p.y > maxY) maxY = p.y;
      if (p.y < minY) minY = p.y;
    });
    var yTop = Math.min(1.5, Math.max(0.5, Math.ceil(maxY * 10) / 10));
    var yBot = opt.compact ? 0 : Math.max(-1, Math.min(0, Math.floor(minY * 20) / 20));

    function X(v) { return pad.l + Math.max(0, Math.min(1, v / opt.xMax)) * plotW; }
    function Y(v) { return pad.t + (1 - (Math.max(yBot, Math.min(yTop, v)) - yBot) / (yTop - yBot)) * plotH; }

    // grid
    ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textBaseline = 'middle';
    var yStep = niceStep(yTop - yBot, 5);
    for (var gy = yBot; gy <= yTop + 1e-9; gy += yStep) {
      var y = Y(gy);
      ctx.strokeStyle = Math.abs(gy) < 1e-9 ? 'rgba(147,163,184,.35)' : 'rgba(29,40,54,.85)';
      ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(w - pad.r, y); ctx.stroke();
      ctx.fillStyle = 'rgba(147,163,184,.75)';
      ctx.textAlign = 'right';
      ctx.fillText(Math.round(gy * 100) + '%', pad.l - 8, y);
    }
    var xStep = niceStep(opt.xMax, opt.compact ? 4 : 6);
    for (var gx = 0; gx <= opt.xMax + 1e-9; gx += xStep) {
      var x = X(gx);
      var showLabel = gx > 0;
      ctx.strokeStyle = 'rgba(29,40,54,.55)';
      ctx.beginPath(); ctx.moveTo(x, pad.t); ctx.lineTo(x, h - pad.b); ctx.stroke();
      ctx.fillStyle = 'rgba(147,163,184,.7)';
      ctx.textAlign = 'center';
      var label = gx >= 1000000 ? '$' + (gx / 1000000).toFixed(1).replace(/\.0$/, '') + 'M'
        : gx >= 1000 ? '$' + Math.round(gx / 1000) + 'k' : '$' + gx;
      if (showLabel) ctx.fillText(label, x, h - pad.b + 14);
    }

    if (!opt.series.length) return null;

    // area
    var grad = ctx.createLinearGradient(0, pad.t, 0, h - pad.b);
    grad.addColorStop(0, opt.compact ? 'rgba(72,209,192,.18)' : 'rgba(72,209,192,.28)');
    grad.addColorStop(1, 'rgba(72,209,192,0)');
    ctx.beginPath();
    ctx.moveTo(X(opt.series[0].x), Y(yBot));
    opt.series.forEach(function (p) { ctx.lineTo(X(p.x), Y(p.y)); });
    ctx.lineTo(X(opt.series[opt.series.length - 1].x), Y(yBot));
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    // curve, split where it overflows the top
    ctx.lineWidth = opt.compact ? 1.6 : 2;
    ctx.lineJoin = 'round';
    var prev = null;
    opt.series.forEach(function (p) {
      var over = p.y > yTop;
      if (prev) {
        ctx.beginPath();
        ctx.moveTo(X(prev.x), Y(prev.y));
        ctx.lineTo(X(p.x), Y(p.y));
        ctx.strokeStyle = (over || prev.y > yTop) ? '#ffb347' : '#48d1c0';
        ctx.stroke();
      }
      prev = p;
    });

    // cliff markers
    var marks = (opt.cliffs || []).slice(0, 8).filter(function (c) { return c.agiAt <= opt.xMax; });
    marks.forEach(function (c) {
      var x = X(c.agiAt);
      ctx.save();
      ctx.setLineDash([3, 4]);
      ctx.strokeStyle = 'rgba(255,179,71,.45)';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, pad.t); ctx.lineTo(x, h - pad.b); ctx.stroke();
      ctx.restore();
    });
    var lastLabelX = -999;
    marks.slice().sort(function (a, b) { return a.agiAt - b.agiAt; }).forEach(function (c) {
      var x = X(c.agiAt);
      if (x - lastLabelX < 15) return;
      var idx = opt.cliffs.indexOf(c) + 1;
      ctx.fillStyle = 'rgba(255,179,71,.92)';
      ctx.textAlign = 'center';
      ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillText(String(idx), x, pad.t - 9);
      lastLabelX = x;
    });

    // current position
    var cx = X(opt.current.agi);
    ctx.strokeStyle = 'rgba(233,239,247,.85)';
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(cx, pad.t); ctx.lineTo(cx, h - pad.b); ctx.stroke();
    var cyVal = null;
    for (var k = 0; k < opt.series.length; k++) if (opt.series[k].x >= opt.current.agi) { cyVal = opt.series[k].y; break; }
    if (cyVal === null) cyVal = opt.series[opt.series.length - 1].y;
    ctx.beginPath();
    ctx.arc(cx, Y(cyVal), 4.5, 0, Math.PI * 2);
    ctx.fillStyle = '#e9eff7';
    ctx.fill();
    ctx.strokeStyle = '#070a0f';
    ctx.lineWidth = 2;
    ctx.stroke();

    if (!opt.compact) {
      ctx.fillStyle = 'rgba(233,239,247,.95)';
      ctx.font = '600 11px -apple-system, Segoe UI, sans-serif';
      ctx.textAlign = cx > w - 120 ? 'right' : 'left';
      ctx.fillText('You · ' + money(opt.current.agi), cx + (cx > w - 120 ? -8 : 8), pad.t + 6);
    }

    return { X: X, Y: Y, pad: pad, plotW: plotW, plotH: plotH, yTop: yTop };
  }

  // tooltip
  (function () {
    var tip = $('#tooltip');
    chartCanvas.addEventListener('mousemove', function (ev) {
      if (!chartGeom || !series.length) return;
      var rect = chartCanvas.getBoundingClientRect();
      var px = ev.clientX - rect.left;
      var x = (px - chartGeom.pad.l) / chartGeom.plotW * xMax;
      if (x < 0 || x > xMax) { tip.hidden = true; return; }
      var best = null, bestD = Infinity;
      for (var i = 0; i < series.length; i++) {
        var d = Math.abs(series[i].x - x);
        if (d < bestD) { bestD = d; best = series[i]; }
      }
      if (!best) { tip.hidden = true; return; }
      var near = null;
      (report.cliffs || []).forEach(function (c) {
        if (Math.abs(c.agiAt - best.x) < xMax / 60) near = c;
      });
      tip.innerHTML = '<span>AGI ' + money(best.x) + '</span><b>' + pct(best.y) + '</b> per $1,000' +
        (near ? '<span>' + near.name + '</span>' : '');
      tip.style.left = (chartGeom.pad.l + best.x / xMax * chartGeom.plotW) + 'px';
      tip.style.top = (chartGeom.Y(best.y) - 10) + 'px';
      tip.hidden = false;
    });
    chartCanvas.addEventListener('mouseleave', function () { tip.hidden = true; });
  })();

  /* ------------------------------------------------------------ export */

  function summaryText() {
    var cur = report.current;
    var bucket = E.marginalAt(state, cur, 1000);
    var nearest = report.cliffs[0];
    var lines = [
      'My next $1,000 of income costs ' + money(bucket.dollars) + ' (' + pct(bucket.ratio) + ').',
      '2026 federal tax · ' + STATUS_LABEL[state.status] + ' · AGI ' + money(cur.agi) + ' · bracket ' + pct(cur.marginalBracket, 0) + '.',
      nearest ? 'Nearest cliff: ' + nearest.name + ' at ' + money(nearest.agiAt) + ' AGI (' +
        (nearest.distance >= 0 ? money(nearest.distance) + ' away' : money(-nearest.distance) + ' past') + ').' : '',
      'CliffMap · ' + location.origin + location.pathname
    ];
    return lines.filter(Boolean).join('\n');
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text);
    }
    var ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (e) {}
    document.body.removeChild(ta);
    return Promise.resolve();
  }

  function flash(btn, label) {
    var old = btn.textContent;
    btn.textContent = label;
    btn.classList.add('on');
    setTimeout(function () { btn.textContent = old; btn.classList.remove('on'); }, 1600);
  }

  $('#share').addEventListener('click', function () {
    var url = location.origin + location.pathname + '#s=' + encodeState(state);
    copyText(url).then(function () { flash($('#share'), 'Link copied'); });
  });

  $('#copy-summary').addEventListener('click', function () {
    copyText(summaryText()).then(function () { flash($('#copy-summary'), 'Summary copied'); });
  });

  $('#png').addEventListener('click', function () {
    var canvas = exportCard();
    canvas.toBlob(function (blob) {
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'cliffmap-' + Math.round(report.current.agi / 1000) + 'k.png';
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
      flash($('#png'), 'Saved');
    }, 'image/png');
  });

  function exportCard() {
    var W = 1200, H = 630;
    var c = document.createElement('canvas');
    c.width = W; c.height = H;
    var ctx = c.getContext('2d');
    var cur = report.current;
    var bucket = E.marginalAt(state, cur, 1000);

    var bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#0b1017');
    bg.addColorStop(1, '#070a0f');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    ctx.fillStyle = '#ffb347';
    ctx.font = '700 22px -apple-system, Segoe UI, sans-serif';
    ctx.fillText('CliffMap', 64, 68);
    ctx.fillStyle = '#6d7d92';
    ctx.font = '500 15px ui-monospace, Menlo, monospace';
    ctx.textAlign = 'right';
    ctx.fillText('2026 federal tax', W - 64, 66);
    ctx.textAlign = 'left';

    ctx.fillStyle = '#e9eff7';
    ctx.font = '600 17px -apple-system, Segoe UI, sans-serif';
    ctx.fillText('My next $1,000 of income costs', 64, 132);

    ctx.fillStyle = '#ffb347';
    ctx.font = '700 92px -apple-system, Segoe UI, sans-serif';
    ctx.fillText(pct(Math.max(0, bucket.ratio)), 60, 224);

    ctx.fillStyle = '#93a3b8';
    ctx.font = '500 21px -apple-system, Segoe UI, sans-serif';
    ctx.fillText(money(bucket.dollars) + ' · ' + STATUS_LABEL[state.status] + ' · AGI ' + money(cur.agi) +
      ' · bracket ' + pct(cur.marginalBracket, 0), 64, 268);

    // chart
    var box = { x: 64, y: 294, w: W - 128, h: 172 };
    ctx.save();
    ctx.translate(box.x, box.y);
    paintChart(ctx, { w: box.w, h: box.h, series: series, cliffs: report.cliffs, current: cur, xMax: xMax, compact: true });
    ctx.restore();

    // nearest cliffs
    var lines = report.cliffs.slice(0, 3);
    ctx.font = '500 16px -apple-system, Segoe UI, sans-serif';
    lines.forEach(function (c, i) {
      var y = 502 + i * 27;
      ctx.fillStyle = '#93a3b8';
      ctx.fillText(c.name.replace(/ \(.*\)$/, ''), 64, y);
      ctx.fillStyle = c.distance < 0 ? '#ff6f6f' : '#ffb347';
      ctx.textAlign = 'right';
      ctx.fillText(c.distance >= 0 ? money(c.distance) + ' away' : money(-c.distance) + ' past', W - 64, y);
      ctx.textAlign = 'left';
    });

    ctx.fillStyle = '#55647a';
    ctx.font = '500 13px ui-monospace, Menlo, monospace';
    ctx.fillText('Marginal cost of the next $1,000, by AGI · estimates, not tax advice', 64, 596);
    ctx.textAlign = 'right';
    ctx.fillText('loodatools.com/cliffmap', W - 64, 596);
    ctx.textAlign = 'left';
    return c;
  }

  /* ------------------------------------------------------------ wiring */

  $$('#inputs input[type="number"], #inputs input[type="checkbox"], #age65').forEach(function (el) {
    el.addEventListener('input', function () {
      if (el.id === 'wages') syncSliders({ wages: parseFloat(el.value) || 0 }, true);
      schedule('input');
    });
    el.addEventListener('change', function () { schedule('input'); });
  });
  $$('input[name="status"]').forEach(function (el) {
    el.addEventListener('change', function () { schedule('input'); });
  });
  $('#wages-slider').addEventListener('input', function () {
    $('#wages').value = this.value;
    schedule('input');
  });

  $$('.ranges button').forEach(function (btn) {
    btn.addEventListener('click', function () {
      $$('.ranges button').forEach(function (b) { b.classList.toggle('on', b === btn); });
      xMax = parseFloat(btn.dataset.range);
      rangeLocked = true;
      series = E.curve(state, { xMax: xMax, samples: xMax > 900000 ? 1300 : 950 });
      drawChart();
    });
  });

  $$('#presets button').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var preset = PRESETS[btn.dataset.preset];
      rangeLocked = false;
      var s = defaultState();
      Object.keys(preset).forEach(function (k) { s[k] = preset[k]; });
      state = s;
      writeForm(s);
      schedule();
    });
  });

  var resizeTimer = null;
  window.addEventListener('resize', function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(drawChart, 150);
  });

  window.addEventListener('hashchange', function () {
    var s = readHash();
    if (s) { state = s; rangeLocked = false; writeForm(s); schedule(); }
  });

  /* ------------------------------------------------------------ boot */

  var fromUrl = readHash();
  state = fromUrl || defaultState();
  writeForm(state);
  if (!fromUrl) state.wages = parseFloat($('#wages').value) || 250000;
  drawAll();
})();
