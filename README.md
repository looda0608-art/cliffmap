# CliffMap

Every 2026 US federal tax cliff in one chart. Drag your income, see what the next $1,000
actually costs — bracket, AMT phase-out, SALT phase-down, §199A band, surtaxes, Medicare
premiums and the marketplace subsidy cliff, priced together.

Static site: no build step, no server, no accounts, no data collected.

```
index.html        the page
style.css         styles
tax-engine.js     2026 federal tax engine (browser + Node)
app.js            view layer: inputs, chart, cards, scenarios, PNG export
tests/            engine test suite (118 assertions)
robots.txt sitemap.xml 404.html
```

## Run

Open `index.html`, or serve the folder:

```
python3 -m http.server 8000
```

## Test

```
node tests/tax-engine.test.js
```

Every expected value in the suite is computed by hand from the statute or the form, not
captured from the engine's output. Open `tests/run.html` in a browser for the same suite.
`check_static.py` (Python + quickjs) checks that the JavaScript parses, that every element
id used by `app.js` exists, that anchors resolve and that the analytics tag sits in `<head>`.

## What the engine covers (tax year 2026)

| Provision | Source |
|---|---|
| Brackets, standard deduction, LTCG bands | Rev. Proc. 2025-32 §4.01, §4.03, §4.14 |
| SALT cap $40,400, −30% above $505,000, floor $10,000 | IRC §164(b)(7) as added by P.L. 119-21 §70120 |
| AMT exemption $90,100 / $140,200, 50% phase-out from $500,000 / $1,000,000 | Rev. Proc. 2025-32 §4.10; OBBBA §70107 |
| §199A QBI 20%, band $201,750–$276,750 ($403,500–$553,500), $400 minimum | §199A; OBBBA §70105 |
| NIIT 3.8%; additional Medicare 0.9%; SS wage base $184,500 | §1411; §3101(b)(2); SSA 2026 |
| IRMAA tiers and 2026 Part B $202.90 | CMS, 14 Nov 2025 |
| Child tax credit $2,200 / $500, $50 per $1,000 phase-out | Rev. Proc. 2025-32 §4.05; §24 |
| Tips / overtime / car loan / senior deductions | IRS Schedule 1-A (2026) |
| Premium tax credit, 9.96% at 400% FPL, cliff | Rev. Proc. 2025-25; 2025 HHS guidelines |

Not modeled: state tax, most itemized deductions, AMT preferences other than the standard
deduction and SALT, Social Security benefit taxation, EITC, education and childcare credits,
retirement contributions. See the Method section of the page.

## Deploy

`deploy.py` (outside this folder) pushes the folder to `looda0608-art/cliffmap` through the
GitHub API and enables Pages. Live at <https://loodatools.com/cliffmap/>.

## Live tool & hubs

**https://loodatools.com/cliffmap/** — free, no sign-up. The whole tax engine runs in the page: the income you drag never leaves the browser.

Part of [LoodaTools](https://loodatools.com/) — free, browser-local calculators and file tools. [English hub](https://loodatools.com/en/) · [한국어 허브](https://loodatools.com/) · [About](https://loodatools.com/about.html) · [Privacy](https://loodatools.com/privacy.html)

## Related calculators

| Calculator | Live | What it pairs with |
|---|---|---|
| Roth conversion + IRMAA optimizer | https://loodatools.com/roth-irmaa-optimizer/ | act on the bracket and IRMAA cliffs this chart shows |
| ACA MAGI & 400% FPL cliff | https://loodatools.com/aca-magi-cliff/ | the subsidy cliff in detail |
| PlanCliff — health plan cost curve | https://loodatools.com/plancliff/ | the premium side of the same income range |
| Tax-loss harvesting | https://loodatools.com/tax-harvest/ | realize a loss to stay under a cliff |
| QBI × bonus depreciation | https://loodatools.com/qbi-bonus-depreciation/ | the §199A band, decided before year-end |

## Keywords

**English:** US tax cliff calculator 2026, marginal tax cliff chart, SALT cap phase-down, AMT exemption phase-out, QBI band graphic, IRMAA cliff, NIIT and 0.9% Medicare surtax, child credit phase-out, ACA subsidy cliff, effective marginal rate on extra income, tax planning visualization, no sign-up tax calculator

**한국어:** 미국 세금 절벽 지도, 2026 연방세 구간, 한계세율 계산, SALT 공제 축소, AMT 면제액, QBI 구간, IRMAA 절벽, ACA 보조금 절벽, 세금 시각화, 무가입 계산기

## License

Code: MIT. The page text and the 2026 figures may be reused with attribution.
