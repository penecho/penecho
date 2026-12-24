"use strict";
// How a slide of each template is built: `frame` is every slide but the cover, `skeletons` are the five samples of the gallery.
const PANEL = id => `<div class="panel"><h2>Chart title</h2><p>Measure, unit</p><div id="${id}" class="chart"></div></div>`;
const SOURCE = "<div class=\"ft\"><span>Source: …</span><b>2</b></div>";
const SLIDE_CARDS = {
  "swiss-editorial": {
    titleLimit: 60,
    axis: "colour 1 for what the title is about, 2 (ink) for the rest; at most two series",
    frame: `\`<div class="hd"><div class="kicker">1</div><h1>Action title</h1><p>One or two sentences</p></div><div class="body …">…</div>${SOURCE}\`. The title fills the narrow left column, the body the wide right one; \`.kicker\` is the chapter number.`,
    skeletons: [
      "**Cover · Poster**: `<div class=\"kicker\">Organisation<br>Document, year</div><div class=\"title-block\"><h1>Water</h1></div>`. One word up to 7 letters; a longer title takes `<h1 class=\"long\">`.",
      `**Chart · One message** (\`.body.chart-full\`): \`${PANEL("c1")}\`.`,
      "**Statement · Three rules** (`.body.narrative`): `<div class=\"manifesto\"><h2>One sentence of up to 14 words.</h2></div><div class=\"pillars\"><div class=\"pillar\"><div class=\"n\">a</div><h3>Rule</h3><p>One or two lines.</p></div> ×3</div>`.",
      "**Split · Chart and figures** (`.body.split`): `<div class=\"main\"><h2>Chart title</h2><p>Measure, unit</p><div id=\"c1\" class=\"chart\"></div></div><div class=\"side\"><div class=\"spec\"><b>142</b><span>what it counts</span></div> ×2</div>`, best with horizontal bars.",
      "**Table · Ranked rows** (`.body`): `<table class=\"d\"><tr><th>Name</th><th>Measure</th></tr><tr class=\"hi\"><td>Row the title is about</td><td>128</td></tr><tr><td>Row</td><td>133</td></tr> ×7</table>`.",
    ],
  },
  "executive-strategy": {
    titleLimit: 90,
    axis: "bars and bridges without gridlines; colour 1 for totals, 2 for gains, 4 for losses",
    frame: `\`<div class="hd"><div class="kicker">Exhibit 1</div><h1>Action title, up to two lines</h1></div><div class="body …">…</div><div class="so"><h3>What it means</h3><p>One conclusion, up to 14 words.</p><ul><li>Consequence</li> ×3</ul></div>${SOURCE}\`. \`.so\` is the dark column on the right; without it the body takes the full width.`,
    skeletons: [
      "**Cover · Board paper**: `<div class=\"kicker\">Company, board paper, date</div><div class=\"title-block\"><h1>The answer in few words</h1><div class=\"sub\">What it changes, by when</div></div><div class=\"facts\"><div><b>€41M</b><span>more profit a year</span></div> ×3</div>`.",
      `**Exhibit · Value bridge** (\`.body.chart-full\`): \`${PANEL("c1")}\` with \`SC.bridge('#c1',{categories:['2026','Fewer routes','Fuel price','2029'],values:[18,48,-7,59],format:'€{}M'})\`: the first and last values are totals, the others steps that add up.`,
      "**Answer first · Three reasons** (`.body.narrative` with `style=\"top:92px;height:558px\"`; `.hd` holds only the kicker): `<div class=\"manifesto\"><h2>The question, then the recommendation.</h2></div><div class=\"pillars\"><div class=\"pillar\"><div class=\"n\">1</div><h3>Reason</h3><p>The evidence, two or three lines.</p></div> ×3</div>`.",
      "**Exhibit · Portfolio map** (`.body`): `<div class=\"map\"><div><b>Reprice</b></div><div class=\"win\"><b>Grow</b></div><div><b>Hand over</b></div><div><b>Keep</b></div><span class=\"at on\" style=\"left:78%;top:10%\">Item</span><span class=\"at\" style=\"left:24%;top:17%\">Item</span><span class=\"x\">Margin, low to high</span><span class=\"y\">Demand, low to high</span></div>`: up to 14 items by left and top.",
      "**Plan · Three years** (`.body`): `<div class=\"plan\"><span></span><span class=\"per\">2027</span><span class=\"per\">2028</span><span class=\"per\">2029</span><div class=\"row\"><b>Routes</b><div class=\"do key\">First step</div><div class=\"do\" style=\"grid-column:3/5\">Step over two periods</div></div> ×5</div>`: periods are grid columns 2 to 4.",
    ],
  },
  "annual-impact": {
    titleLimit: 60,
    axis: "colour 1 for the years the title is about, 3 for earlier ones, 2 (warm) for the exception",
    frame: `\`<div class="body …">…</div><div class="hd"><h1>The finding</h1><p>One or two sentences</p></div>${SOURCE}\`. The evidence stands above, the finding below it on the shore.`,
    skeletons: [
      "**Cover · Valley**: `<div class=\"kicker\">Organisation, impact report 2026</div><div class=\"title-block\"><h1>The salmon came back</h1><div class=\"sub\">One sentence on how</div></div><div class=\"facts\"><div><b>64 km</b><span>open again</span></div> ×3</div>`.",
      `**Evidence · Chart over the shore** (\`.body.chart-full\`): \`${PANEL("c1")}\`.`,
      "**Goals · Three rings** (`.body`): `<div class=\"rings\"><div><div id=\"c1\" class=\"chart\"></div><strong>Goal</strong><span>64 of 78 km</span></div> ×3</div>`, each ring `SC.donut('#c1',{items:[{label:'Done',value:82,color:1},{label:'Left',value:18,color:4}],center:'82%',legend:false,labels:'none',inner:.74})`.",
      "**Voice · One person** (`.body.narrative`): `<div class=\"quote\"><h2>Words someone really said.</h2></div><div class=\"pillars\"><div class=\"pillar\"><div class=\"n\">46</div><p>what it counts</p></div> ×3</div>`; the title is the speaker's name and role.",
      "**Money · Where it went** (`.body.split`): `<div class=\"main\"><h2>Chart title</h2><p>Unit</p><div id=\"c1\" class=\"chart\"></div></div><div class=\"side\"><div class=\"spec\"><b>€642k</b><span>what it is</span></div> ×2</div>`.",
    ],
  },
  "venture-pitch": {
    titleLimit: 48,
    axis: "one series in colour 1, `axis:false`; the figure beside it says the number",
    frame: `\`<div class="hd"><h1>Few words</h1></div><div class="body …">…</div>${SOURCE}\`. The title is a quiet label; the figure or the picture is the message, one to a slide.`,
    skeletons: [
      "**Cover · One claim**: `<div class=\"kicker\">Company</div><div class=\"facts\"><div><b>€9M</b><span>seed round</span></div></div><div class=\"title-block\"><h1>One claim in up to seven words</h1><div class=\"sub\">How it works, one sentence</div></div>`.",
      "**Problem · Then and now** (`.body.versus`, no `.hd` and no `.ft`): `<div class=\"was\"><h3>Today</h3><b class=\"huge\">97%</b><p>what that means</p></div><div class=\"now\"><h3>With us</h3><b class=\"huge\">4%</b><p>what that means</p></div>`.",
      "**Traction · Number and curve** (`.body.chart-full`, no `.ft`): `<div id=\"c1\" class=\"chart\"></div><b class=\"huge mid\">11,400</b><p class=\"beside\">one line of context</p>` with `SC.line('#c1',{…,area:true,axis:false,endLabels:false,zero:true})`; the curve runs edge to edge.",
      "**Market · Box in a box** (`.body`): `<div class=\"nest\"><div style=\"width:100%;height:100%\"><b>€310B</b><span>the whole market</span></div><div style=\"width:68%;height:64%\"><b>€74B</b><span>what we can serve</span></div><div style=\"width:36%;height:31%\"><b>€2.1B</b><span>what we reach by 2029</span></div></div><div class=\"side\"><div class=\"spec\"><b>€61</b><span>per customer each month</span></div> ×3</div>`.",
      "**Ask · Where the money goes** (`.body.narrative`): `<b class=\"huge\" style=\"margin-top:44px\">€9M</b><p class=\"beside\" style=\"width:640px\">what it buys, by when</p><div class=\"shares\"><div style=\"flex:52\"><b>52%</b><span>boxes</span></div><div style=\"flex:26\"><b>26%</b><span>engineers</span></div><div style=\"flex:22\"><b>22%</b><span>rest</span></div></div>`: `flex` is the share.",
    ],
  },
  "tech-architecture": {
    titleLimit: 68,
    axis: "axis and gridlines on; colour 1 for the new system, 2 for the old one",
    frame: "`<div class=\"hd\"><div class=\"kicker\">FIG 1</div><h1>Action title</h1></div><div class=\"body …\">…</div><div class=\"ft\"><span>Source: …</span><span class=\"org\">DR-014 rev C</span><b>2</b></div>`. The footer is the sheet's title block.",
    skeletons: [
      "**Cover · Drawing sheet**: `<div class=\"kicker\">DESIGN REVIEW 014</div><div class=\"title-block\"><h1>What changes, and how safely</h1><div class=\"sub\">One sentence</div></div><div class=\"specs\"><div><b>0 s</b><span>planned downtime</span></div> ×3</div>`.",
      "**Flow · Parts and lines** (`.body`): `<div class=\"rail\"><div class=\"flow\"><div class=\"node\"><b>checkout</b><span>What it does</span></div><div class=\"to\">gRPC<i></i>9 ms</div><div class=\"node key\"><b>ledger-gate</b><span>What it does</span></div><div class=\"to\">write<i></i>6 ms</div><div class=\"node\"><b>ledger v1</b><span>What it does</span></div></div> ×3</div>`: `.to` is a line with a word above and below; `key` marks what the title is about.",
      `**Measurements · Two charts** (\`.body.two-charts.wide-left\`): \`${PANEL("c1")}\` and the same with \`c2\`.`,
      "**Decision · Options compared** (`.body`): `<table class=\"d\"><tr><th>Option</th><th>Downtime</th><th>Way back</th></tr><tr class=\"hi\"><td>The one we take</td><td class=\"ok\">none</td><td class=\"ok\">one switch</td></tr><tr><td>Other</td><td class=\"no\">4 min</td><td>restore</td></tr> ×4</table>`.",
      "**Steps · Each with a stop rule** (`.body.narrative`): `<div class=\"pillars four\"><div class=\"pillar\"><div class=\"n\">01</div><h3>Copy</h3><p>One line.</p><span class=\"tag\">stop: disk 80%</span></div> ×4</div><div class=\"panel\" style=\"margin-top:20px\"><h2>Progress, %</h2><div id=\"c1\" class=\"chart\"></div></div>`, a line with `step:true`.",
    ],
  },
  "minimal-studio": {
    titleLimit: 56,
    axis: "one series of up to six thin bars, colour 1 for the one that matters, 3 for the rest",
    frame: `\`<div class="stage arch"></div><div class="hd"><div class="kicker">The idea</div><h1>Title</h1><p>One sentence</p></div><div class="body">…</div>\`, and \`${SOURCE}\` only with a source. \`.stage\` is the still life on the left: \`arch\`, \`disc\`, \`stones\` or \`steps\`, or the person's photograph as \`<div class="stage"><img class="photo" src="…"></div>\`. Leave the space empty.`,
    skeletons: [
      "**Cover · Still life**: `<div class=\"kicker\">Studio</div><div class=\"title-block\"><h1>Fewer, better things</h1><div class=\"sub\">What this is, for whom</div></div>`.",
      "**Idea · One sentence**: `<div class=\"facts-row\"><div><b>9</b><span>what it counts</span></div> ×3</div>` in `.body`.",
      "**Materials · Three rows**: `<ul class=\"rows\"><li><b>Ash</b><span>One line about it.</span></li> ×3</ul>` in `.body`.",
      "**Numbers · Thin chart**: `<div class=\"panel\"><p>Lounge chair, €</p><div id=\"c1\" class=\"chart\"></div></div>` in `.body`.",
      "**Next · Dates**: the same `.rows`, a date in `<b>` and what happens in `<span>`.",
    ],
  },
  "academic-research": {
    titleLimit: 70,
    axis: "thin lines, axis on; colour 1 for our result, 3 for the baseline",
    frame: `\`<div class="hd"><div class="kicker">§3 Main result</div><h1>The result, up to two lines</h1></div><div class="body"><div class="main">…</div><div class="margin"><p><sup>3</sup> A note</p> ×2</div></div>${SOURCE}\`. Notes in the margin are numbered through the deck.`,
    skeletons: [
      "**Cover · Title and abstract**: `<div class=\"kicker\">Group, seminar, date</div><div class=\"title-block\"><h1>Title of the study</h1><div class=\"sub\">Authors</div></div><div class=\"abstract\">Up to 60 words.</div><div class=\"margin\"><p><sup>1</sup> Data and code</p> ×2</div>`.",
      "**Result · Figure and notes**: `<div class=\"main\"><div id=\"c1\" class=\"chart\"></div><p class=\"caption\"><b>Figure 2.</b> What is plotted, in which unit.</p></div>`.",
      "**Method · Equation**: `<div class=\"prose\"><p>What goes in.</p><div class=\"equation\"><i>g</i>* = arg max <i>f</i>( <i>g</i> )</div><p>What it costs.</p></div>` in place of `.main`.",
      "**Table · Results in order**: `<div class=\"main\"><table class=\"d\"><tr><th>Method</th><th>Error, cm</th></tr><tr class=\"hi\"><td>Ours</td><td>7.9</td></tr><tr><td>Other</td><td>9.3</td></tr> ×5</table><p class=\"caption\"><b>Table 1.</b> What is compared.</p></div>`.",
      "**Limits · What it does not show** (`.body.narrative`, no margin): `<div class=\"pillars\"><div class=\"pillar\"><div class=\"n\">i</div><h3>Limit</h3><p>Two or three lines.</p></div> ×3</div><div class=\"quote\"><h2>What follows from it, one sentence.</h2></div>`.",
    ],
  },
  "creative-lookbook": {
    titleLimit: 40,
    axis: "rarely a chart; one series in colour 1, `axis:false`",
    frame: `\`<img class="bleed" src="…"><div class="hd"><div class="kicker">The idea</div><h1>Title</h1></div><div class="body">…</div>${SOURCE}\`. Photographs are the person's own: \`.bleed\` stands on the right, \`.bleed.left\` on the left (then \`.hd.right\`, \`.body.right\`, \`.ft.right\`), \`wide\` is wider. Without photographs use \`<div class="field half right"></div>\` in their place.`,
    skeletons: [
      "**Cover · Full photograph**: `<img class=\"bleed full\" src=\"…\"><div class=\"shade\"></div><div class=\"kicker\">House, season</div><div class=\"title-block\"><h1>South Light</h1></div>`; without a photograph leave out the first two.",
      "**Story · Photograph and words**: `<p>Up to 40 words.</p>` in `.body`.",
      "**Statement · Field of colour**: only `<div class=\"field\"><div class=\"kicker\">House</div><h2>Two short sentences.</h2><p>One line.</p></div>` on the slide, no `.hd`.",
      "**Pieces · List and photograph**: `<ul class=\"list\" style=\"flex:1\"><li><i>1</i><b>Bow chair, smoked oak</b><span>€640</span></li> ×5</ul>` in `.body`.",
      "**Materials · Swatches** (`.body` with `style=\"height:300px\"`): `<div class=\"swatches\"><div style=\"background:#EADBC4;color:#2B1A10\"><b>Lime</b><span>walls</span></div> ×4</div>`, colours taken from the photographs.",
    ],
  },
  "workshop-playbook": {
    titleLimit: 44,
    axis: "one series, colour 1 for the bar the title is about, 2 for the rest; labels large",
    frame: `\`<div class="hd"><h1>Title</h1><p>One line</p></div><div class="body …">…</div>\`, and \`${SOURCE}\` only with a source. \`<i class="tape"></i>\` is the first child of a \`.sheet\`, \`.main\`, \`.pillar\` or \`.board\`; notes are \`.note\`, \`.note.b\` and \`.note.c\`, up to 8 words.`,
    skeletons: [
      "**Cover · The wall**: `<div class=\"kicker\">Workshop, Thursday 9:30</div><div class=\"title-block\"><h1>Fix the first five minutes</h1><div class=\"sub\">The question</div></div><div class=\"facts\"><div><b>8</b><span>people</span></div> ×3</div><div class=\"board\"><i class=\"tape\"></i><div class=\"notes\"><div class=\"note\">Bring a laptop</div> ×6</div></div>`.",
      "**Agenda · Path** (`.body`): `<div class=\"path\"><i></i><div><div class=\"n\">9:30</div><h3>Watch</h3><p>One or two lines.</p><div class=\"note b\">a rule</div></div> ×5</div>`.",
      "**Exercise · With a clock** (`.body`): `<div class=\"sheet\"><i class=\"tape\"></i><h2>How</h2><ul class=\"check\"><li><i></i>One step</li> ×4</ul></div><div class=\"sheet\"><i class=\"tape\"></i><h2>Piles</h2><div class=\"notes\"><div class=\"note c\">Empty first page<small>6 of 12</small></div> ×4</div></div>`, and `<div class=\"clock\"><b>8</b><span>minutes</span></div>` last in `.hd`.",
      "**Data · What we saw** (`.body`): `<div class=\"main\"><i class=\"tape\"></i><h2>Still here after</h2><p>Of 100 people</p><div id=\"c1\" class=\"chart\"></div></div><div class=\"side\"><div class=\"spec\"><b>42</b><span>what it counts</span></div> ×2</div>`.",
      "**Promise · Who does what** (`.body.narrative`): `<div class=\"pillars\"><div class=\"pillar\"><i class=\"tape\"></i><div class=\"n\">1</div><h3>Sana</h3><p>What, by when.</p></div> ×3</div><div class=\"manifesto\"><h2>One line to end on.</h2></div>`.",
    ],
  },
  healthcare: {
    titleLimit: 70,
    axis: "colour 1 for the main series, 2 for the second, 3 for a growth line, 4 for a comparison, 5 for one highlight; `forecastFrom` for forecast years",
    frame: "`<div class=\"hd\"><h1>Action title</h1><p>Measure, unit, period</p></div><div class=\"body …\">…</div><div class=\"ft\"><span>Source: …</span><span class=\"org\">Deck name</span><b>2</b></div>`. The rounded panel behind the body is part of the master.",
    skeletons: [
      "**Cover · Tray of capsules**: `<div class=\"kicker\">Therapy outlook, period</div><div class=\"title-block\"><h1>Title on up to three lines</h1><div class=\"sub\">One sentence</div></div><div class=\"facts\"><div><b>39M</b><span>people live with it</span></div> ×3</div>`.",
      "**Chart · With three capsules** (`.body.chart-side`): `<div class=\"main\"><div id=\"c1\" class=\"chart\"></div></div><div class=\"side\"><h3>2026 to 2031</h3><div class=\"pill\"><b>+$7.6Bn</b><span>label</span></div><div class=\"pill orange\"><b>4 of 5</b><span>label</span></div><div class=\"pill green\"><b>6</b><span>label</span></div></div>`.",
      "**Overview · Six facts** (`.body.snapshot`): `<div class=\"card\"><b>9.4M</b><strong>what it counts</strong><span>one line of context</span></div> ×6`.",
      `**Comparison · Two charts** (\`.body.two-charts\`, \`wide-left\` for a time series): \`${PANEL("c1")}\` and the same with \`c2\`.`,
      "**Highlights · Hub and list** (`.body.highlights`): `<div class=\"hub\"><b>$14Bn</b><span>what it is, up to 12 words</span></div><div class=\"hl\"><div class=\"it\"><div class=\"n\">1</div><div><b>Headline</b><span>One line</span></div></div> ×5</div>`.",
    ],
  },
  investor: {
    titleLimit: 75,
    axis: "`axis:false`, labels carry the values; colour 1 for the latest period, 2 for earlier ones; 3 and 4 the same for percentages",
    frame: "`<div class=\"hd\"><h1><b>Lead phrase:</b> what happened, with its number</h1></div><div class=\"body\">…</div><div class=\"ft\"><span>Source: …</span><span class=\"co\">Company</span><span class=\"pg\">2</span></div>`.",
    skeletons: [
      "**Cover · Engraved**: `<div class=\"co\">Company</div><div class=\"by\">Event, date</div><div class=\"title-block\"><h1>Results for the year 2026</h1><div class=\"sub\">One sentence</div></div><div class=\"panel\"><div><b>$8.4Bn</b><span>revenue, up 11%</span></div> ×3</div>`.",
      "**Figures · Ledger**: `<div class=\"tiles\"><div class=\"tile\"><b>$8.42Bn</b><span>Revenue</span><i>$7.59Bn in 2025</i><span class=\"delta\">+11%</span></div> ×6</div>`; `delta bad` for a change in the wrong direction.",
      "**Columns · Charts and status** (2 or 3 columns, one may be `col wide`): `<div class=\"col\"><div class=\"bar\">Header</div><div class=\"cap\">Metric, unit</div><div id=\"c1\" class=\"chart\"></div></div>`, or `<div class=\"stack\"><div class=\"item\"><div><strong>Project</strong><em>One line</em></div><span class=\"tag done\">Running</span></div> ×4</div>` in place of the chart.",
      "**Accounts · Table**: `<table class=\"d\"><tr><th>$M</th><th>2025</th><th class=\"now\">2026</th><th>Change</th></tr><tr><td>Water</td><td>4,702</td><td class=\"now\">5,038</td><td>+7%</td></tr> ×6<tr class=\"sum\"><td>Revenue</td><td>7,590</td><td>8,420</td><td>+11%</td></tr></table>`.",
      "**Outlook · Bridge**: a `.col.wide` with `SC.bridge('#c1',{categories:['2026','Signed','Costs','2029'],values:[2.35,0.88,-0.13,3.10],colors:{total:1,up:2,down:3},format:'{2}'})` beside a `.col` with a `.stack`.",
    ],
  },
  market: {
    titleLimit: 58,
    axis: "axis and gridlines on, callouts on the latest value and extremes; colour 1 for today, 2 for the comparison, 3 for averages and targets, 5 for the exception",
    frame: "`<div class=\"tab\">Equities</div><div class=\"hd\"><h1>Action title on one line</h1><div class=\"tagp\"><span>QM</span><span>World</span><span>2</span></div></div><div class=\"body\">…</div><div class=\"ft\">Source: …</div><div class=\"pgn\">2</div>`. `.tab` is the section, `.tagp` a deck code, the region and the page.",
    skeletons: [
      "**Cover · Arrow of lines**: `<h1>Quarterly markets</h1><div class=\"sub\">One sentence</div><div class=\"asof\">Q4 2026<br>as of 31 December</div><div class=\"facts\"><div><b>+3.8%</b><span>world shares</span></div> ×3</div>`.",
      "**Equities · Two panels**: `<div class=\"pnl\" style=\"flex:1.7\"><h2>Chart title</h2><p>Unit</p><div id=\"c1\" class=\"chart\"></div></div><div class=\"sep\"></div><div class=\"pnl\"><h2>Chart title</h2><p>Unit</p><div id=\"c2\" class=\"chart\"></div><div class=\"note\"><h3>Takeaway</h3>One sentence.</div></div>`.",
      "**Economy · Six small charts**: `<div class=\"multi\"><div class=\"pnl\"><h2>Euro area</h2><div id=\"c1\" class=\"chart\"></div></div> ×6</div>`, all with the same `min`, `max` and `ticks:3`.",
      "**Returns · Quilt**: `<div class=\"quilt\"><div><h3>2025</h3><p class=\"b\"><b>Gold</b>41%</p><p class=\"a\"><b>Shares</b>17%</p><p class=\"c\"><b>Bonds</b>7%</p></div> ×7</div>`: best at the top, each class of asset keeps its letter `a` to `f`.",
      "**Rates · Quotes and a curve** (`.body` with `style=\"flex-direction:column;gap:20px\"`): `<div class=\"strip\"><div><span>10 years</span><b>3.92%</b><em>+0.04</em></div> ×5</div><div style=\"flex:1;display:flex;gap:26px;min-height:0\">two .pnl with a .sep between</div>`; `<em class=\"down\">` for a fall.",
    ],
  },
  "keynote-launch": {
    titleLimit: 34,
    axis: "`axis:false`, colour 1 for the product, 2 for the others",
    frame: "`<div class=\"hd\"><h1>Two or three words</h1></div>…`, and `<div class=\"ft\"><span>Source: …</span></div>` only with a source. One idea to a slide, no page numbers. Pictures are the person's own, on a transparent ground; without one leave out the `img`.",
    skeletons: [
      "**Cover · Name and product**: `<div class=\"title-block\"><h1>Halo</h1></div><img class=\"product big\" src=\"…\"><div class=\"sub\">One line of up to eight words</div><div class=\"date\">14 October</div>`. A name over 6 letters takes `<h1 class=\"long\">`.",
      "**Number · As large as the stage**: `<div class=\"hd\"><p>One charge lasts</p></div><div class=\"giant\">62<small>&nbsp;h</small></div><div class=\"under\">What that means in a day.</div>`.",
      "**Parts · Around the product**: `<img class=\"product low\" src=\"…\"><div class=\"parts left\"><div><b>One band</b><span>One line</span><i></i></div> ×2</div><div class=\"parts right\"><div><b>Two keys</b><span>One line</span><i></i></div> ×2</div>`.",
      "**Proof · Bento** (`.body.bento`): `<div class=\"tile w7\" style=\"grid-row:span 2;justify-content:flex-start\"><strong>Chart title, unit</strong><div id=\"c1\" class=\"chart\"></div></div><div class=\"tile accent w5\"><b>−41<small>dB</small></b><span>what it means</span></div><div class=\"tile w5\"><b>8<small>mics</small></b><span>what they do</span></div>`.",
      "**Close · Price and day**: only `<div class=\"body narrative\" style=\"top:236px;height:300px;justify-content:center\"><div class=\"manifesto\"><h2>€289. In shops on 14 October.</h2><p style=\"margin-top:26px\">One line.</p></div></div>`, no `.hd`.",
    ],
  },
};

module.exports = { SLIDE_CARDS };
