// What can be made: each kind, its words and its look.
// What to make, chosen in the box (PE-404). The choices live inside + (alongside files and a new Canvas); only an active choice shows as a chip in the bar.
// A choice shows as itself, never as prompt text: the Ask keeps your own words and one line, `> Make · Slides · Investor update`,
// which the server turns into one exact instruction for the agent (format.js makeSay). MeetCue is the fifth chip: its meetings
// become a meeting node on this line, or a line of their own from the home.
ICONS.diagram = '<rect x="3" y="4" width="7" height="5" rx="1"/><rect x="14" y="4" width="7" height="5" rx="1"/><rect x="14" y="15" width="7" height="5" rx="1"/><path d="M10 6.500h4M17.500 9v6"/>';
ICONS.explorer = '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 16h10M7 12l3-3 3 2 4-4"/>';
ICONS.card = '<rect x="6" y="3" width="12" height="18" rx="1.500"/><path d="M9 8h6M9 12h6M9 16h3"/>';
ICONS.ui = '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M9 9v11"/>';
ICONS.table = '<rect x="3" y="5" width="18" height="14" rx="1.500"/><path d="M3 10h18M9 5v14"/>';
ICONS.photo = '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 16l5-5 4 4 3-3 6 6"/>';

const MAKES = {
  // Started only from the Docs page (New doc, Ask an agent), so it is in no gallery; the tag still names it on the Ask.
  doc:{ label:'Project doc', icon:'doc', note:'Plain Markdown in docs/, kept as project knowledge for every agent.', kinds:[{ id:'auto', label:'Project doc' }],
    ph:'What should this doc cover?', ex:'How we deploy to production', gives:[] },
  diagram:{ label:'Diagram', icon:'diagram', note:'Editable Canvas diagram — click any preview to interact with a live showcase.', kinds:[
    { id:'auto', label:'AI picks', ph:'What should the diagram show?', ex:'How sign-in works, end to end' },
    { id:'architecture', label:'Architecture', sub:'Systems & services', desc:'Maps apps, services, queues, cloud providers, and databases with typed connections.', ph:'Which system, and its parts?', ex:'This project: app, server, Cloud, database' },
    { id:'workflow', label:'Workflow', sub:'Steps & decisions', desc:'Shows step-by-step flows, branching decisions, parallel forks, and handoffs.', ph:'Which process, step by step?', ex:'From sign-up to the first project' },
    { id:'sequence', label:'Sequence', sub:'Calls & timing', desc:'Traces messages, requests, and return calls in order across participants.', ph:'Who talks to whom, and in what order?', ex:'Sign-in, from the app to the database' } ],
    gives:[['attach', 'clip', 'Add a file or screenshot'], ['sketch', 'pen', 'Start from a sketch']] },
  explorer:{ label:'Explorer', icon:'explorer', note:'Modular analytical Visual Explorer on Canvas — click any preview to explore live.', kinds:[
    { id:'explain', label:'System breakdown', sub:'Transformer · Layered map', desc:'Modular analytical infographic: a 3-second global overview paired with A/B/C mechanism panels, formulas, tensor shapes, and a comparison table.', ph:'Which system or architecture should it explain?', ex:'How a Transformer turns tokens into next-token probabilities' },
    { id:'process', label:'Process & flow', sub:'HTTPS / TLS 1.3 · Step-by-step', desc:'Maps multi-stage protocols, handshakes, or causal workflows with timing diagrams, verification rules, and interactive mode comparisons.', ph:'Which protocol or process should it trace?', ex:'How an HTTPS TLS 1.3 handshake establishes encryption' },
    { id:'try', label:'Interactive model', sub:'Photosynthesis · Live lab', desc:'Combines a coupled system diagram with live sliders and controls so you can adjust parameters and observe limiting factors in real time.', ph:'Which concept should you explore interactively?', ex:'How light intensity and CO₂ limit photosynthesis rate' } ],
    gives:[['attach', 'clip', HOSTED ? 'Add notes or a picture' : 'Add a paper, PDF or notes'], ['sketch', 'pen', 'Sketch it first']] },
  slides:{ label:'Slides', icon:'slides', note:'16:9 5-slide templates & color themes — click any preview to flip through all 5 slides.', kinds:[
    { id:'auto', label:'AI picks' },
    { id:'swiss-editorial', label:'Swiss Editorial', usage:'Design Reviews · Brand Systems · Architecture',
      slides:['Cover · Poster', 'Chart · One message', 'Statement · Three rules', 'Split · Chart and figures', 'Table · Ranked rows'],
      palettes:[
        { id:'zurich-vermilion', label:'Zurich Vermilion', swatches:['#F4F3EF', '#E8E7E4', '#0B0B0B', '#E6321E'] },
        { id:'grid-cobalt', label:'Grid Cobalt', swatches:['#F3F4F7', '#E7E8EC', '#0A0C12', '#0B3DF0'] },
        { id:'monolith-noir', label:'Monolith Noir', swatches:['#0D0D0D', '#191919', '#F7F7F5', '#FF4528'] },
        { id:'ochre-print', label:'Ochre Print', swatches:['#F7F1E1', '#ECE6D6', '#14110D', '#C27400'] },
      ] },
    { id:'executive-strategy', label:'Executive Strategy', usage:'Consulting · C-Suite · Transformation',
      slides:['Cover · Board paper', 'Exhibit · Value bridge', 'Answer first · Three reasons', 'Exhibit · Portfolio map', 'Plan · Three years'],
      palettes:[
        { id:'boardroom-indigo', label:'Boardroom Indigo', swatches:['#FFFFFF', '#EEF1F9', '#141A33', '#1C2658'] },
        { id:'warm-parchment', label:'Warm Parchment', swatches:['#FBF6EC', '#F1E7D5', '#2A1B12', '#7C2F14'] },
        { id:'emerald-advisory', label:'Emerald Advisory', swatches:['#FFFFFF', '#ECF5F0', '#0F241C', '#08452F'] },
        { id:'charcoal-gold', label:'Charcoal Gold', swatches:['#16181D', '#22252C', '#F3F0E8', '#D9AB45'] },
      ] },
    { id:'annual-impact', label:'Annual Impact', usage:'ESG Reports · Nonprofits · Public Sector',
      slides:['Cover · Valley', 'Evidence · Chart over the shore', 'Goals · Three rings', 'Voice · One person', 'Money · Where it went'],
      palettes:[
        { id:'botanical-sage', label:'Botanical Sage', swatches:['#FBFAF4', '#E3ECDD', '#15261C', '#1F6B45'] },
        { id:'terracotta-earth', label:'Terracotta Earth', swatches:['#FDF8F1', '#F2E1CF', '#2A1710', '#B14A24'] },
        { id:'ocean-steward', label:'Ocean Steward', swatches:['#F7FBFC', '#D8E9EF', '#0D2733', '#0B6C8C'] },
        { id:'forest-night', label:'Forest Night', swatches:['#0F1814', '#1B2A22', '#EEF4EE', '#63C78F'] },
      ] },
    { id:'venture-pitch', label:'Venture Pitch', usage:'Fundraising · Seed to Series B · Founders',
      slides:['Cover · One claim', 'Problem · Then and now', 'Traction · Number and curve', 'Market · Box in a box', 'Ask · Where the money goes'],
      palettes:[
        { id:'obsidian-violet', label:'Obsidian Violet', swatches:['#090A10', '#171925', '#F5F6FA', '#7C5CFF'] },
        { id:'chalk-electric', label:'Chalk Electric', swatches:['#FFFFFF', '#EEF1F6', '#0B1020', '#1F4BFF'] },
        { id:'emerald-velocity', label:'Emerald Velocity', swatches:['#06130E', '#10241B', '#F0F8F4', '#12B886'] },
        { id:'coral-spark', label:'Coral Spark', swatches:['#FFF4EC', '#FFE4D3', '#23110B', '#F0452A'] },
      ] },
    { id:'tech-architecture', label:'Tech Architecture', usage:'Engineering Reviews · RFCs · Cloud Systems',
      slides:['Cover · Drawing sheet', 'Flow · Parts and lines', 'Measurements · Two charts', 'Decision · Options compared', 'Steps · Each with a stop rule'],
      palettes:[
        { id:'blueprint-cyan', label:'Blueprint Cyan', swatches:['#0C2F5E', '#123B72', '#F1F7FF', '#6FE3FF'] },
        { id:'paper-slate', label:'Paper Slate', swatches:['#F6F4EC', '#ECE9DD', '#16202B', '#C8321E'] },
        { id:'terminal-emerald', label:'Terminal Emerald', swatches:['#07140F', '#0D2119', '#E2F7EC', '#3DF59B'] },
        { id:'amber-ops', label:'Amber Ops', swatches:['#17110A', '#231A10', '#FBF0DD', '#FFA51F'] },
      ] },
    { id:'minimal-studio', label:'Minimal Studio', usage:'Creative Briefs · Brand Decks · Portfolios',
      slides:['Cover · Still life', 'Idea · One sentence', 'Materials · Three rows', 'Numbers · Thin chart', 'Next · Dates'],
      palettes:[
        { id:'warm-linen', label:'Warm Linen', swatches:['#FBF8F3', '#EADFD0', '#2E2823', '#B0653A'] },
        { id:'alabaster-ink', label:'Alabaster Ink', swatches:['#FFFFFF', '#E8E9EB', '#17191D', '#17191D'] },
        { id:'sage-stone', label:'Sage Stone', swatches:['#F8FAF6', '#D6DFD0', '#232B22', '#4F6B4A'] },
        { id:'obsidian-sand', label:'Obsidian Sand', swatches:['#161514', '#292623', '#EFE8DD', '#D9B48A'] },
      ] },
    { id:'academic-research', label:'Academic Research', usage:'Seminars · Thesis Defense · Lab Talks',
      slides:['Cover · Title and abstract', 'Result · Figure and notes', 'Method · Equation', 'Table · Results in order', 'Limits · What it does not show'],
      palettes:[
        { id:'garnet-crimson', label:'Garnet Crimson', swatches:['#FFFFF8', '#F4F1E6', '#151515', '#9B1C2E'] },
        { id:'scholar-cobalt', label:'Scholar Cobalt', swatches:['#FDFDFB', '#EEF1F5', '#10151F', '#1B3F8B'] },
        { id:'botanical-folio', label:'Botanical Folio', swatches:['#FBFAF0', '#EEF0DF', '#1A2018', '#2F6235'] },
        { id:'nocturne-lab', label:'Nocturne Lab', swatches:['#111418', '#1D2228', '#ECE9E0', '#F0A8A0'] },
      ] },
    { id:'creative-lookbook', label:'Creative Lookbook', usage:'Campaigns · Fashion · Hospitality · Launches',
      slides:['Cover · Full photograph', 'Story · Photograph and words', 'Statement · Field of colour', 'Pieces · List and photograph', 'Materials · Swatches'],
      palettes:[
        { id:'espresso-ochre', label:'Espresso Ochre', swatches:['#F6EFE4', '#E9DCC8', '#2B1A10', '#B4531F'] },
        { id:'silk-burgundy', label:'Silk Burgundy', swatches:['#FBF4F1', '#F0DFDB', '#33101A', '#8A1C3B'] },
        { id:'noir-champagne', label:'Noir Champagne', swatches:['#12110F', '#211F1B', '#F4ECDD', '#D8B878'] },
        { id:'coastal-cobalt', label:'Coastal Cobalt', swatches:['#F5F6F3', '#DDE5EC', '#0E1E3A', '#1D4ED8'] },
      ] },
    { id:'workshop-playbook', label:'Workshop Playbook', usage:'Training · Team Offsites · Playbooks',
      slides:['Cover · The wall', 'Agenda · Path', 'Exercise · With a clock', 'Data · What we saw', 'Promise · Who does what'],
      palettes:[
        { id:'sunflower-coral', label:'Sunflower Coral', swatches:['#FFC93C', '#FFFDF6', '#231A0E', '#E8442E'] },
        { id:'meadow-emerald', label:'Meadow Emerald', swatches:['#1F9D6B', '#FFFEF7', '#0E2419', '#0F7A4F'] },
        { id:'cobalt-citrus', label:'Cobalt Citrus', swatches:['#2B59F0', '#FFFFFF', '#0C1536', '#2B59F0'] },
        { id:'berry-lavender', label:'Berry Lavender', swatches:['#CBB4F5', '#FFFCFF', '#25103B', '#B0246E'] },
      ] },
    { id:'healthcare', label:'Healthcare report', usage:'Life Sciences · Clinical · Pharma Market',
      slides:['Cover · Tray of capsules', 'Chart · With three capsules', 'Overview · Six facts', 'Comparison · Two charts', 'Highlights · Hub and list'],
      palettes:[
        { id:'clinical-emerald', label:'Clinical Emerald', swatches:['#FFFFFF', '#EAF4EF', '#16312A', '#12805C'] },
        { id:'cobalt-diagnostics', label:'Cobalt Diagnostics', swatches:['#FFFFFF', '#E8F0FA', '#0F2438', '#0A5FC2'] },
        { id:'slate-biotech', label:'Slate Biotech', swatches:['#FBFAF8', '#ECEAE6', '#1E2430', '#3A4A66'] },
        { id:'obsidian-genomics', label:'Obsidian Genomics', swatches:['#0B1218', '#15222D', '#EBF3F8', '#1FCBBD'] },
      ] },
    { id:'investor', label:'Investor update', usage:'Board Decks · Quarterly Earnings · Strategy',
      slides:['Cover · Engraved', 'Figures · Ledger', 'Columns · Charts and status', 'Accounts · Table', 'Outlook · Bridge'],
      palettes:[
        { id:'corporate-navy', label:'Corporate Navy', swatches:['#FFFFFF', '#F1F4F8', '#0D1B2E', '#0B5DAA'] },
        { id:'royal-ledger', label:'Royal Ledger', swatches:['#FFFFFF', '#F4F2FA', '#1B1430', '#4B2A99'] },
        { id:'forest-capital', label:'Forest Capital', swatches:['#FCFBF6', '#F0F1E8', '#14241B', '#1B6B46'] },
        { id:'midnight-board', label:'Midnight Board', swatches:['#0B111C', '#141D2C', '#F0F4FA', '#6EA8FF'] },
      ] },
    { id:'market', label:'Market chartbook', usage:'Macro Research · Institutional · Data-Dense',
      slides:['Cover · Arrow of lines', 'Equities · Two panels', 'Economy · Six small charts', 'Returns · Quilt', 'Rates · Quotes and a curve'],
      palettes:[
        { id:'institutional-blue', label:'Institutional Blue', swatches:['#FFFFFF', '#EFF3F7', '#101820', '#1C7FD6'] },
        { id:'macro-olive', label:'Macro Olive', swatches:['#FBFAF4', '#EEF0E3', '#161A12', '#5E8B2A'] },
        { id:'amber-commodities', label:'Amber Commodities', swatches:['#FFFDF8', '#F8EFDF', '#1D1812', '#C96A06'] },
        { id:'terminal-slate', label:'Terminal Slate', swatches:['#0C1016', '#171E28', '#ECF1F7', '#3DB5FF'] },
      ] },
    { id:'keynote-launch', label:'Keynote Launch', usage:'Product Reveals · Stage Keynotes · Hardware',
      slides:['Cover · Name and product', 'Number · As large as the stage', 'Parts · Around the product', 'Proof · Bento', 'Close · Price and day'],
      palettes:[
        { id:'obsidian-cobalt', label:'Obsidian Cobalt', swatches:['#050608', '#14171E', '#F7F8FA', '#2E8BFF'] },
        { id:'studio-titanium', label:'Studio Titanium', swatches:['#F2F2F5', '#FFFFFF', '#17181B', '#0066D6'] },
        { id:'midnight-ember', label:'Midnight Ember', swatches:['#080607', '#1A1415', '#FCF6F2', '#FF5A26'] },
        { id:'ivory-sage', label:'Ivory Sage', swatches:['#F4F5EF', '#FFFFFF', '#17201A', '#1C7A58'] },
      ] } ],
    ph:'What is the deck for, and who will see it?', ex:'Q3 results for the board',
    gives:[['browse', 'eye', 'Browse templates'], ['paste', 'table', 'Paste a table from Excel'], ['sheet', 'clip', 'Add .xlsx or .csv']] },
  card:{ label:'Note card', icon:'card', note:'Structured Canvas cards — click any preview to try a live showcase.', kinds:[
    { id:'knowledge', label:'Knowledge card', sub:'Structured key points', desc:'Distills articles, specs, or concepts into scannable summary blocks, formulas, and callouts.', ph:'What should the card keep?', ex:'The key points of the article I pasted' },
    { id:'flashcards', label:'Flashcards', sub:'Q&A study deck', desc:'Creates side-by-side question and answer cards for quick study and active recall.', ph:'Which topic, and how many cards?', ex:'10 cards from chapter 3' },
    { id:'work', label:'Work note', sub:'Decisions & to-dos', desc:'Captures meeting outcomes, open decisions, and checkable next actions in one crisp note.', ph:'What happened? Decisions and to-dos come out.', ex:'Today’s stand-up' } ],
    gives:[['paste', 'note', 'Paste an article or notes'], ['meeting', 'meetcue', 'Meeting from MeetCue'], ['photo', 'photo', 'Add a photo']] },
  ui:{ label:'UI Design', icon:'ui', note:'Choose a style & color — click any preview to interact with the live HTML.', kinds:[
    { id:'auto', label:'AI picks' },
    { id:'precision-saas', label:'Precision SaaS', usage:'B2B SaaS · Workspaces · Issue Tracking', palettes:[
      { id:'obsidian-indigo', label:'Obsidian Indigo', swatches:['#08090A', '#0E0F12', '#F1F2F4', '#7C86F0'] },
      { id:'slate-emerald', label:'Slate Emerald', swatches:['#070B0A', '#0C1211', '#EEF5F2', '#2BC48E'] },
      { id:'graphite-amber', label:'Graphite Amber', swatches:['#0A0908', '#12110F', '#F6F3EE', '#F2A93B'] },
      { id:'chalk-violet', label:'Chalk Violet', swatches:['#FBFBFD', '#F3F4F7', '#16181D', '#5B5BD6'] },
    ] },
    { id:'hardware-showcase', label:'Hardware Showcase', usage:'Consumer Hardware · Industrial Product', palettes:[
      { id:'titanium-cobalt', label:'Titanium Cobalt', swatches:['#101012', '#F5F5F7', '#1D1D1F', '#0071E3'] },
      { id:'obsidian-signal', label:'Obsidian Signal', swatches:['#101012', '#17171B', '#F5F5F7', '#FF5B1F'] },
      { id:'silver-sage', label:'Silver Sage', swatches:['#101211', '#F2F5F3', '#151C19', '#2F7A57'] },
      { id:'bronze-ivory', label:'Bronze Ivory', swatches:['#11100F', '#F7F3EE', '#1F1A17', '#A85C29'] },
    ] },
    { id:'fintech-clarity', label:'Fintech Clarity', usage:'Payments · Treasury · Financial Apps', palettes:[
      { id:'aurora-indigo', label:'Aurora Indigo', swatches:['#FFFFFF', '#F4F3FF', '#14123A', '#4B3BFF'] },
      { id:'nordic-teal', label:'Nordic Teal', swatches:['#FFFFFF', '#EEF8F6', '#0B292B', '#0A857A'] },
      { id:'cobalt-ledger', label:'Cobalt Ledger', swatches:['#FFFFFF', '#EFF4FF', '#0C1B3A', '#1F5AE8'] },
      { id:'midnight-cyan', label:'Midnight Cyan', swatches:['#07111F', '#0E1D31', '#EEF6FC', '#1FB6E0'] },
    ] },
    { id:'editorial-magazine', label:'Editorial Magazine', usage:'Longform Publishing · Journals · Essays', palettes:[
      { id:'alabaster-vermilion', label:'Alabaster Vermilion', swatches:['#F6F2EA', '#E0DCD4', '#191512', '#C2381F'] },
      { id:'newsprint-forest', label:'Newsprint Forest', swatches:['#F1F1EA', '#DBDCD5', '#131A16', '#1F5B43'] },
      { id:'linen-cobalt', label:'Linen Cobalt', swatches:['#F8F6F1', '#E1E0DD', '#141A2A', '#1F48B0'] },
      { id:'nocturne-ochre', label:'Nocturne Ochre', swatches:['#161310', '#2C2925', '#F3ECDF', '#E0964F'] },
    ] },
    { id:'swiss-grid', label:'Swiss Grid', usage:'Design Studios · Architecture · Portfolios', palettes:[
      { id:'signal-red', label:'Signal Red', swatches:['#F4F3EF', '#DDDCD8', '#0B0B0B', '#E6321E'] },
      { id:'bauhaus-blue', label:'Bauhaus Blue', swatches:['#F3F4F7', '#FFC61A', '#0A0C12', '#0B3DF0'] },
      { id:'zurich-yellow', label:'Zurich Ochre', swatches:['#FAFAF6', '#E2E2DE', '#0B0B0B', '#FFC400'] },
      { id:'monolith-noir', label:'Monolith Noir', swatches:['#0D0D0D', '#1B1B1B', '#F7F7F5', '#FF3B24'] },
    ] },
    { id:'luxury-commerce', label:'Luxury Commerce', usage:'Boutique Retail · Fragrance · Objects', palettes:[
      { id:'sand-espresso', label:'Sand Espresso', swatches:['#F1E9DE', '#DDD4CA', '#2B1B12', '#8A4A22'] },
      { id:'alabaster-olive', label:'Alabaster Olive', swatches:['#EFEDE1', '#DAD9CD', '#20241A', '#4B5A34'] },
      { id:'porcelain-burgundy', label:'Porcelain Burgundy', swatches:['#F5EBE8', '#E1D5D3', '#2B1216', '#7A2838'] },
      { id:'obsidian-champagne', label:'Obsidian Champagne', swatches:['#16110D', '#2C2621', '#F1E6D7', '#D8B27F'] },
    ] },
    { id:'developer-docs', label:'Developer Docs', usage:'API Reference · SDK Guides · Tech Docs', palettes:[
      { id:'crisp-sky', label:'Crisp Sky', swatches:['#FFFFFF', '#F1F6FA', '#0E1A2B', '#0369A1'] },
      { id:'mint-console', label:'Mint Console', swatches:['#FFFFFF', '#EFF8F4', '#0B1F1A', '#047857'] },
      { id:'paper-violet', label:'Paper Violet', swatches:['#FFFFFF', '#F6F3FC', '#1A1430', '#6D28D9'] },
      { id:'midnight-code', label:'Midnight Code', swatches:['#0B1120', '#131D33', '#E6EDF7', '#4CC2FF'] },
    ] },
    { id:'analytics-dashboard', label:'Analytics Dashboard', usage:'Telemetry · Observability · BI Consoles', palettes:[
      { id:'clean-cobalt', label:'Clean Cobalt', swatches:['#FFFFFF', '#F3F5F9', '#10141D', '#1D4ED8'] },
      { id:'emerald-ops', label:'Emerald Ops', swatches:['#FCFDFC', '#EFF5F2', '#0F1C17', '#047857'] },
      { id:'slate-violet', label:'Slate Violet', swatches:['#FDFDFE', '#F3F1F9', '#141224', '#6D28D9'] },
      { id:'carbon-pulse', label:'Carbon Pulse', swatches:['#0A0D13', '#141A25', '#F0F4FA', '#3B82F6'] },
    ] },
    { id:'playful-consumer', label:'Playful Consumer', usage:'Collaborative Apps · Notes · Personal Tools', palettes:[
      { id:'sunflower-coral', label:'Sunflower Coral', swatches:['#FFD043', '#FFF4D2', '#3A1D00', '#FF5B3D'] },
      { id:'meadow-mint', label:'Meadow Mint', swatches:['#7FE0AE', '#E4FBEF', '#07331F', '#0B7A4B'] },
      { id:'berry-sky', label:'Berry Sky', swatches:['#C7B2FF', '#F2ECFF', '#2A1259', '#6A2BE8'] },
      { id:'peach-cobalt', label:'Peach Cobalt', swatches:['#FFB394', '#FFEDE4', '#101F63', '#2546E0'] },
    ] },
    { id:'neo-brutalist', label:'Neo-Brutalist', usage:'Creator Drops · Indie Events · Launches', palettes:[
      { id:'acid-yellow', label:'Acid Yellow', swatches:['#FFE600', '#FFFDF2', '#111111', '#FF4B2B'] },
      { id:'electric-pink', label:'Electric Pink', swatches:['#FF7AD9', '#FFF7FC', '#111111', '#2B37FF'] },
      { id:'mint-pop', label:'Mint Pop', swatches:['#2EE59D', '#F5FFF9', '#111111', '#FF5CA8'] },
      { id:'cobalt-poster', label:'Cobalt Poster', swatches:['#5B8CFF', '#F5F8FF', '#111111', '#FFDD33'] },
    ] },
    { id:'research-lab', label:'Research Lab', usage:'AI Research · Frontier Models · Papers', palettes:[
      { id:'obsidian-phosphor', label:'Obsidian Phosphor', swatches:['#090C0A', '#121814', '#E9EFEA', '#A9F26B'] },
      { id:'parchment-crimson', label:'Parchment Crimson', swatches:['#F4EFE6', '#E9E1D2', '#1A1715', '#A62626'] },
      { id:'terminal-amber', label:'Terminal Amber', swatches:['#0D0B08', '#19140D', '#F5ECDC', '#FFB020'] },
      { id:'cobalt-archive', label:'Cobalt Archive', swatches:['#070C18', '#0F1828', '#E6EEF8', '#7DB4FF'] },
    ] },
    { id:'heritage-maison', label:'Heritage Maison', usage:'Artisanal Maison · Lookbooks · Bespoke', palettes:[
      { id:'saddle-ochre', label:'Saddle Ochre', swatches:['#F7EFE2', '#A9561F', '#2A1A10', '#C2561A'] },
      { id:'ivory-forest', label:'Ivory Forest', swatches:['#F4F1E4', '#2B5A41', '#16221B', '#1F4D34'] },
      { id:'silk-burgundy', label:'Silk Burgundy', swatches:['#F8EEEA', '#7E2434', '#2B1316', '#8A2433'] },
      { id:'espresso-gold', label:'Espresso Gold', swatches:['#1B1410', '#4A2F1E', '#F3E7D3', '#D6A552'] },
    ] },
    { id:'kinetic-studio', label:'Kinetic Studio', usage:'Creative Agency · Interactive Portfolios', palettes:[
      { id:'noir-lime', label:'Noir Lime', swatches:['#0B0B0B', '#222222', '#F4F4F0', '#C8FF00'] },
      { id:'gallery-vermilion', label:'Gallery Vermilion', swatches:['#ECE9E1', '#D6D3CC', '#111111', '#FF3D1F'] },
      { id:'ultraviolet-night', label:'Ultraviolet Night', swatches:['#140A33', '#2A2047', '#EFE9FF', '#B45CFF'] },
      { id:'chalk-cobalt', label:'Chalk Cobalt', swatches:['#2444F0', '#3A57F2', '#FFFFFF', '#FFE14A'] },
    ] },
    { id:'ai-copilot', label:'AI Copilot', usage:'AI Assistants · Agent Workbenches · Chat', palettes:[
      { id:'warm-stone', label:'Warm Stone', swatches:['#DEDAD2', '#FFFFFF', '#1F1D1A', '#FFD84A'] },
      { id:'midnight-iris', label:'Midnight Iris', swatches:['#0C0D13', '#191B24', '#F0F1F6', '#4C48B8'] },
      { id:'ice-emerald', label:'Ice Emerald', swatches:['#D3E2DC', '#FFFFFF', '#10201A', '#9BEFC4'] },
      { id:'slate-sky', label:'Slate Sky', swatches:['#D3DCE7', '#FFFFFF', '#101B2C', '#A9DDFF'] },
    ] },
    { id:'bento-showcase', label:'Bento Showcase', usage:'Consumer Apps · Feature Grids · Launches', palettes:[
      { id:'porcelain-indigo', label:'Porcelain Indigo', swatches:['#E3E6EF', '#FFFFFF', '#12141D', '#4A4DE6'] },
      { id:'obsidian-cyan', label:'Obsidian Cyan', swatches:['#07090D', '#151A23', '#F2F6FB', '#18C4E8'] },
      { id:'cloud-coral', label:'Cloud Coral', swatches:['#EFE4DD', '#FFFFFF', '#23160F', '#EC5A2A'] },
      { id:'mint-graphite', label:'Mint Graphite', swatches:['#D6E6DE', '#FFFFFF', '#13211B', '#0C8F60'] },
    ] },
    { id:'boutique-hospitality', label:'Boutique Hospitality', usage:'Hotels · Retreats · Travel Booking', palettes:[
      { id:'terracotta-linen', label:'Terracotta Linen', swatches:['#F8F4EE', '#FFFFFF', '#231E1A', '#B55D3B'] },
      { id:'coastal-slate', label:'Coastal Slate', swatches:['#F4F7F8', '#FFFFFF', '#172226', '#2B6B7C'] },
      { id:'olive-villa', label:'Olive Villa', swatches:['#F6F6F0', '#FFFFFF', '#1E2219', '#5C6F47'] },
      { id:'twilight-amber', label:'Twilight Amber', swatches:['#141210', '#1F1C18', '#F5EFE6', '#D4954B'] },
    ] },
    { id:'modern-healthcare', label:'Modern Healthcare', usage:'Telehealth · Clinics · Patient Portals', palettes:[
      { id:'clinical-teal', label:'Clinical Teal', swatches:['#BFE0DB', '#FFFFFF', '#0B3036', '#0F766E'] },
      { id:'serene-blue', label:'Serene Blue', swatches:['#C4DBF3', '#FFFFFF', '#0D2747', '#1D5FC4'] },
      { id:'botanical-sage', label:'Botanical Sage', swatches:['#C9DDC5', '#FFFFFF', '#17301D', '#2E6B43'] },
      { id:'warm-plum', label:'Warm Plum', swatches:['#EBCFDC', '#FFFFFF', '#3A1430', '#862E63'] },
    ] },
    { id:'course-academy', label:'Course Academy', usage:'Courses · Cohorts · Learning Platforms', palettes:[
      { id:'campus-indigo', label:'Campus Indigo', swatches:['#F3F1EA', '#DCDDF5', '#1C2150', '#3B3FC4'] },
      { id:'studio-emerald', label:'Studio Emerald', swatches:['#F2F2E9', '#D2E8DB', '#0F3527', '#0A7A52'] },
      { id:'warm-ochre', label:'Warm Ochre', swatches:['#FBF3E3', '#F5DDB8', '#432A10', '#BE6413'] },
      { id:'night-study', label:'Night Study', swatches:['#10131C', '#222B41', '#EDF0F8', '#7FAEFF'] },
    ] },
    { id:'curated-marketplace', label:'Curated Marketplace', usage:'Marketplaces · Directories · Listings', palettes:[
      { id:'crisp-rose', label:'Crisp Rose', swatches:['#FFFFFF', '#F6F1EE', '#1D1518', '#D81B45'] },
      { id:'market-forest', label:'Market Forest', swatches:['#FFFFFF', '#F1F4EC', '#142019', '#1B6B38'] },
      { id:'cobalt-bazaar', label:'Cobalt Bazaar', swatches:['#FFFFFF', '#EFF3FA', '#121A2B', '#1D4ED8'] },
      { id:'amber-craft', label:'Amber Craft', swatches:['#FFFDF9', '#F6EFE2', '#291A0D', '#B9560A'] },
    ] },
    { id:'conversion-saas', label:'Conversion SaaS', usage:'Growth Landing · Pricing · Onboarding', palettes:[
      { id:'electric-blue', label:'Electric Blue', swatches:['#1747F5', '#FFFFFF', '#0B1740', '#FFE45C'] },
      { id:'emerald-growth', label:'Emerald Growth', swatches:['#04714B', '#FFFFFF', '#07281C', '#FFD25E'] },
      { id:'violet-scale', label:'Violet Scale', swatches:['#5B21D6', '#FFFFFF', '#1C0D45', '#B8F36B'] },
      { id:'obsidian-mint', label:'Obsidian Mint', swatches:['#0B1213', '#131D1E', '#EDF7F3', '#4BF0AE'] },
    ] },
    { id:'pocket-finance', label:'Pocket Finance', usage:'Phone & Pad · Mobile Banking · Cards & Spend', defaultVp:'phone', palettes:[
      { id:'cobalt-vault', label:'Cobalt Vault', swatches:['#0F2A7A', '#FFFFFF', '#0C1838', '#2B5BF0'] },
      { id:'obsidian-mint', label:'Obsidian Mint', swatches:['#06100E', '#111C1A', '#EAF6F1', '#17B884'] },
      { id:'warm-sand', label:'Warm Sand', swatches:['#E9D9C2', '#FFFBF4', '#2B1C10', '#BF5A24'] },
      { id:'indigo-night', label:'Indigo Night', swatches:['#120E33', '#1D1847', '#F0EDFF', '#8F83FF'] },
    ] },
    { id:'pulse-wellness', label:'Pulse Wellness', usage:'Phone & Pad · Fitness · Habits · Sleep', defaultVp:'phone', palettes:[
      { id:'sage-morning', label:'Sage Morning', swatches:['#DDE8D8', '#F3F8F0', '#14281C', '#E4572E'] },
      { id:'carbon-volt', label:'Carbon Volt', swatches:['#0A0C0B', '#171C19', '#F0F6F1', '#C8F43A'] },
      { id:'sunrise-coral', label:'Sunrise Coral', swatches:['#FFD9C7', '#FFF1E9', '#3A1710', '#E0411F'] },
      { id:'dusk-violet', label:'Dusk Violet', swatches:['#17103A', '#241A54', '#F3EFFF', '#FF8FB1'] },
    ] },
    { id:'atlas-transit', label:'Atlas Transit', usage:'Phone & Pad · Maps · Local Discovery · Trips', defaultVp:'phone', palettes:[
      { id:'linen-terracotta', label:'Linen Terracotta', swatches:['#F5F0E6', '#CFE0E3', '#1E1B18', '#C8502A'] },
      { id:'alpine-teal', label:'Alpine Teal', swatches:['#EEF6F6', '#C4DDE8', '#0F2326', '#0B8A8A'] },
      { id:'night-radar', label:'Night Radar', swatches:['#0A0F17', '#14263A', '#EDF3FA', '#38BDF8'] },
      { id:'botanical-moss', label:'Botanical Moss', swatches:['#EFF3E6', '#CDE0DC', '#1A2517', '#4C8A3A'] },
    ] },
    { id:'sonic-player', label:'Sonic Player', usage:'Phone & Pad · Music · Podcasts · Audio App', defaultVp:'phone', palettes:[
      { id:'velvet-crimson', label:'Velvet Crimson', swatches:['#2A0E16', '#3F252C', '#FFF1F3', '#FF5C7A'] },
      { id:'studio-amber', label:'Studio Amber', swatches:['#2B140A', '#402A20', '#FFF3E9', '#FF9A4D'] },
      { id:'paper-indigo', label:'Paper Indigo', swatches:['#EDE6FF', '#D8D1EC', '#1B1040', '#6D3BE8'] },
      { id:'midnight-emerald', label:'Midnight Emerald', swatches:['#06211F', '#1D3735', '#E9FBF7', '#4FD1BE'] },
    ] },
    { id:'field-notes', label:'Field Notes', usage:'Phone & Pad · Notes · Tasks · Touch Workspace', defaultVp:'phone', palettes:[
      { id:'ivory-ink', label:'Ivory Ink', swatches:['#1F5A4B', '#FBF6E9', '#1D2A4D', '#D2452D'] },
      { id:'slate-cobalt', label:'Slate Cobalt', swatches:['#2A3C5E', '#F7F9FC', '#1438A8', '#E0483A'] },
      { id:'graphite-gold', label:'Graphite Gold', swatches:['#0E0F12', '#23252B', '#F3E9CE', '#F0B429'] },
      { id:'sage-paper', label:'Sage Paper', swatches:['#5B4636', '#F2F6EC', '#17402C', '#C4532B'] },
    ] },
    { id:'table-order', label:'Table Order', usage:'Phone & Pad · Food Delivery · Local Retail', defaultVp:'phone', palettes:[
      { id:'terracotta-cream', label:'Terracotta Cream', swatches:['#D8512F', '#FFF7EA', '#33160B', '#FFC94A'] },
      { id:'matcha-linen', label:'Matcha Linen', swatches:['#9DB77F', '#FBFBEF', '#17280F', '#24481C'] },
      { id:'espresso-amber', label:'Espresso Amber', swatches:['#2B1A12', '#FBEBD3', '#2B1A12', '#F09A2E'] },
      { id:'berry-porcelain', label:'Berry Porcelain', swatches:['#F3C6D3', '#FFF7F9', '#4A0F2A', '#A51450'] },
    ] },
    { id:'subscription-platform', label:'Subscription Platform', usage:'App Monetization · SDKs · Billing Infrastructure', palettes:[
      { id:'coral-cobalt', label:'Coral Cobalt', swatches:['#F9524F', '#FFFFFF', '#1A1030', '#1F3FE0'] },
      { id:'electric-indigo', label:'Electric Indigo', swatches:['#3D2BE0', '#FFFFFF', '#120B3A', '#FF5A36'] },
      { id:'obsidian-mint', label:'Obsidian Mint', swatches:['#0B1114', '#151E22', '#EAFBF4', '#17C98D'] },
      { id:'sunburst-ink', label:'Sunburst Ink', swatches:['#FFB81F', '#FFFDF6', '#1A1206', '#D9420B'] },
    ] },
    { id:'flagship-catalog', label:'Flagship Catalog', usage:'Product Lineup · Hardware Store · Comparison', palettes:[
      { id:'studio-cobalt', label:'Studio Cobalt', swatches:['#ECEEF1', '#DDE0E5', '#15171B', '#0A5BD8'] },
      { id:'graphite-pro', label:'Graphite Pro', swatches:['#131417', '#1C1E22', '#F4F5F7', '#5AA9FF'] },
      { id:'warm-titanium', label:'Warm Titanium', swatches:['#EFE8DD', '#E2D8C8', '#221B13', '#8E5A2B'] },
      { id:'alpine-slate', label:'Alpine Slate', swatches:['#DCE7E5', '#CADAD7', '#12231F', '#14694F'] },
    ] },
    { id:'quiet-product', label:'Quiet Product', usage:'Grounded SaaS · Indie Tools · Team Docs', palettes:[
      { id:'paper-teal', label:'Paper Teal', swatches:['#F6F3EC', '#E7E1D4', '#1D1A17', '#0F6E66'] },
      { id:'slate-indigo', label:'Slate Indigo', swatches:['#F2F5F8', '#D5DEE7', '#141C28', '#3B49B8'] },
      { id:'oat-sienna', label:'Oat Sienna', swatches:['#F5ECDD', '#E3CDB0', '#2B1D12', '#A3421B'] },
      { id:'graphite-sage', label:'Graphite Sage', swatches:['#161817', '#232725', '#ECEEE9', '#A5CDA9'] },
    ] } ],
    ph:'What webpage or product should be designed?', ex:'Landing page and pricing for an AI code review tool',
    gives:[['browse', 'eye', 'Browse templates'], ['attach', 'clip', 'Add a screenshot or brief'], ['sketch', 'pen', 'Sketch a wireframe']] },
};
const BUILTIN_UI_KINDS = MAKES.ui.kinds.slice();
const BUILTIN_SLIDE_KINDS = MAKES.slides.kinds.slice();
const CUSTOM_UI_TPLS = { list:[], loaded:false, canRun:true, error:'', sig:'', promise:null, at:0, editor:null };
const CUSTOM_SLIDE_TPLS = { list:[], loaded:false, canRun:true, error:'', sig:'', promise:null, at:0, editor:null };
const customUiTemplatesHere = () => !(typeof HOSTED !== 'undefined' && HOSTED) && CUSTOM_UI_TPLS.canRun;
const customSlideTemplatesHere = () => !(typeof HOSTED !== 'undefined' && HOSTED) && CUSTOM_SLIDE_TPLS.canRun;
const customStoreFor = kind => (kind === 'slides' ? CUSTOM_SLIDE_TPLS : CUSTOM_UI_TPLS);
const customTemplatesHere = kind => (kind === 'slides' ? customSlideTemplatesHere() : customUiTemplatesHere());
function customUiApiUrl(p) {
  return typeof apiUrl === 'function' ? apiUrl(p) : `/api/lines${p}`;
}
function refreshCustomUiTemplateViews() {
  if (typeof $$ === 'function') {
    for (const form of $$('.composer')) {
      const c = S?.comp?.[form.dataset.comp];
      if (c?.flags?.make?.kind === 'ui' && c.flags.make.sub !== 'auto' && !MAKES.ui.kinds.some(k => k.id === c.flags.make.sub)) {
        c.flags.make = { kind:'ui', sub:'auto' };
      }
      if (typeof syncComposer === 'function') syncComposer(form, { quiet:true });
      if (isQuickAddForm(form) && typeof qsRefreshAddPanel === 'function') qsRefreshAddPanel(form, { force:true });
    }
  }
  if (uiGal && $('#lightbox') && !$('#lightbox').hidden && $('#lightbox > .uit-modal:not(.is-slides):not(.is-showcase):not(.uit-editor)')) {
    renderUiGallery();
  }
  if (typeof templatesHelperPageUp === 'function' && templatesHelperPageUp('ui') && typeof templatesHelperRepaint === 'function') {
    templatesHelperRepaint('ui');
  }
}
function refreshCustomSlideTemplateViews() {
  if (typeof $$ === 'function') {
    for (const form of $$('.composer')) {
      const c = S?.comp?.[form.dataset.comp];
      if (c?.flags?.make?.kind === 'slides' && c.flags.make.sub !== 'auto' && !MAKES.slides.kinds.some(k => k.id === c.flags.make.sub)) {
        c.flags.make = { kind:'slides', sub:'auto' };
      }
      if (typeof syncComposer === 'function') syncComposer(form, { quiet:true });
      if (isQuickAddForm(form) && typeof qsRefreshAddPanel === 'function') qsRefreshAddPanel(form, { force:true });
    }
  }
  if (slideGal && $('#lightbox') && !$('#lightbox').hidden && $('#lightbox > .uit-modal.is-slides:not(.uit-editor)')) {
    renderSlideGallery();
  }
  if (typeof templatesHelperPageUp === 'function' && templatesHelperPageUp('slides') && typeof templatesHelperRepaint === 'function') {
    templatesHelperRepaint('slides');
  }
}
