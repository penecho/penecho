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
      slides:['Cover · Poster Index', 'Visual · Modular Scale', 'Narrative · Grid Principles', 'Split · Data + Editorial', 'Matrix · System Spec'],
      palettes:[
        { id:'zurich-vermilion', label:'Zurich Vermilion', swatches:['#F8F8F5', '#FFFFFF', '#0E0E0E', '#E0311E'] },
        { id:'grid-cobalt', label:'Grid Cobalt', swatches:['#F6F8FB', '#FFFFFF', '#0A0D14', '#0047FF'] },
        { id:'monolith-noir', label:'Monolith Noir', swatches:['#0D0D0D', '#171717', '#F6F6F3', '#FF4528'] },
        { id:'ochre-print', label:'Ochre Print', swatches:['#FAF8F2', '#F2EEE3', '#141210', '#C67F00'] },
      ] },
    { id:'executive-strategy', label:'Executive Strategy', usage:'Consulting · C-Suite · Transformation',
      slides:['Cover · Strategy Brief', 'Visual · Value Bridge', 'Narrative · SCQA Decisions', 'Split · 2x2 Matrix + Levers', 'Roadmap · 3 Horizons'],
      palettes:[
        { id:'boardroom-indigo', label:'Boardroom Indigo', swatches:['#FFFFFF', '#F4F6FA', '#111827', '#1E3A8A'] },
        { id:'warm-parchment', label:'Warm Parchment', swatches:['#FAF8F4', '#F1ECE2', '#1C1917', '#9A3412'] },
        { id:'emerald-advisory', label:'Emerald Advisory', swatches:['#FFFFFF', '#F2F8F5', '#0F241D', '#047857'] },
        { id:'charcoal-gold', label:'Charcoal Gold', swatches:['#111317', '#1A1E26', '#F3F4F6', '#D4A03C'] },
      ] },
    { id:'annual-impact', label:'Annual Impact', usage:'ESG Reports · Nonprofits · Public Sector',
      slides:['Cover · Annual Impact', 'Visual · Outcome Rings', 'Narrative · Mission Story', 'Split · Trajectory + Field', 'Ledger · 2030 Commitments'],
      palettes:[
        { id:'botanical-sage', label:'Botanical Sage', swatches:['#F7F9F6', '#EBF1E9', '#17251D', '#246B47'] },
        { id:'terracotta-earth', label:'Terracotta Earth', swatches:['#FAF6F1', '#F1E8DD', '#251C16', '#B8502D'] },
        { id:'ocean-steward', label:'Ocean Steward', swatches:['#F5F9FB', '#E7F1F6', '#112530', '#0E7490'] },
        { id:'forest-night', label:'Forest Night', swatches:['#0F1713', '#18241E', '#EEF4F0', '#52C48A'] },
      ] },
    { id:'venture-pitch', label:'Venture Pitch', usage:'Fundraising · Seed to Series B · Founders',
      slides:['Cover · Company Thesis', 'Visual · ARR & Economics', 'Narrative · Paradigm Shift', 'Split · Market + GTM', 'Ask · Capital & Roadmap'],
      palettes:[
        { id:'obsidian-violet', label:'Obsidian Violet', swatches:['#090A10', '#131520', '#F5F6FA', '#7C5CFF'] },
        { id:'chalk-electric', label:'Chalk Electric', swatches:['#FAFBFD', '#FFFFFF', '#0F172A', '#2563EB'] },
        { id:'emerald-velocity', label:'Emerald Velocity', swatches:['#070D0B', '#101B17', '#F0F7F4', '#10B981'] },
        { id:'coral-spark', label:'Coral Spark', swatches:['#FFFBF9', '#FFFFFF', '#1B1412', '#EA4C2D'] },
      ] },
    { id:'tech-architecture', label:'Tech Architecture', usage:'Engineering Reviews · RFCs · Cloud Systems',
      slides:['Cover · System RFC', 'Visual · Cloud Topology', 'Narrative · ADR Decisions', 'Split · Latency + Tuning', 'Rollout · SLO Gates'],
      palettes:[
        { id:'blueprint-cyan', label:'Blueprint Cyan', swatches:['#0B111B', '#131C2B', '#E6EFFA', '#38BDF8'] },
        { id:'paper-slate', label:'Paper Slate', swatches:['#F8FAFC', '#FFFFFF', '#0F172A', '#0284C7'] },
        { id:'terminal-emerald', label:'Terminal Emerald', swatches:['#0A0E0C', '#121916', '#E7F3EC', '#34D399'] },
        { id:'amber-ops', label:'Amber Ops', swatches:['#0E0C09', '#191510', '#F6EFE4', '#F59E0B'] },
      ] },
    { id:'minimal-studio', label:'Minimal Studio', usage:'Creative Briefs · Brand Decks · Portfolios',
      slides:['Cover · Studio Index', 'Visual · Form & Light', 'Narrative · Manifesto', 'Split · Artwork + Specs', 'Cadence · Studio Process'],
      palettes:[
        { id:'warm-linen', label:'Warm Linen', swatches:['#F7F4EF', '#EFEAE1', '#1D1B18', '#8A6A4A'] },
        { id:'alabaster-ink', label:'Alabaster Ink', swatches:['#FAFAFA', '#F0F0EE', '#141414', '#3F3F46'] },
        { id:'sage-stone', label:'Sage Stone', swatches:['#F4F6F3', '#E8ECE6', '#1A201B', '#4B6B53'] },
        { id:'obsidian-sand', label:'Obsidian Sand', swatches:['#121110', '#1C1A18', '#F3EEE6', '#C9A87C'] },
      ] },
    { id:'academic-research', label:'Academic Research', usage:'Seminars · Thesis Defense · Lab Talks',
      slides:['Cover · Seminar Talk', 'Visual · Scaling & Ablations', 'Narrative · Hypotheses', 'Split · Pipeline + Setup', 'Benchmarks · Evaluation'],
      palettes:[
        { id:'garnet-crimson', label:'Garnet Crimson', swatches:['#FAF9F6', '#F1EFE9', '#18181B', '#991B1B'] },
        { id:'scholar-cobalt', label:'Scholar Cobalt', swatches:['#F8FAFC', '#EDF2F7', '#111827', '#1D4ED8'] },
        { id:'botanical-folio', label:'Botanical Folio', swatches:['#F7F9F7', '#EAEFEA', '#152018', '#1E6B45'] },
        { id:'nocturne-lab', label:'Nocturne Lab', swatches:['#0D1017', '#161B26', '#EAEFF7', '#60A5FA'] },
      ] },
    { id:'creative-lookbook', label:'Creative Lookbook', usage:'Campaigns · Fashion · Hospitality · Launches',
      slides:['Cover · Edition Spread', 'Visual · Curated Triptych', 'Narrative · Editorial Voice', 'Split · Collection + Craft', 'Calendar · Launch Waves'],
      palettes:[
        { id:'espresso-ochre', label:'Espresso Ochre', swatches:['#F9F5EF', '#EFE7DC', '#221812', '#C45B24'] },
        { id:'silk-burgundy', label:'Silk Burgundy', swatches:['#FAF5F6', '#F1E4E7', '#251318', '#8F243B'] },
        { id:'noir-champagne', label:'Noir Champagne', swatches:['#11100F', '#1C1A18', '#F5F0E8', '#D4AF6A'] },
        { id:'coastal-cobalt', label:'Coastal Cobalt', swatches:['#F5F8FA', '#E8EFF5', '#121C29', '#1F51B5'] },
      ] },
    { id:'workshop-playbook', label:'Workshop Playbook', usage:'Training · Team Offsites · Playbooks',
      slides:['Cover · Session Brief', 'Visual · Sprint Journey', 'Narrative · Operating Rules', 'Split · 2x2 Canvas + Timer', 'Board · Action Commitments'],
      palettes:[
        { id:'sunflower-coral', label:'Sunflower Coral', swatches:['#FFFCF7', '#FFFFFF', '#1E1D1B', '#F05A3F'] },
        { id:'meadow-emerald', label:'Meadow Emerald', swatches:['#F6FCF8', '#FFFFFF', '#14231B', '#16A34A'] },
        { id:'cobalt-citrus', label:'Cobalt Citrus', swatches:['#F7FAFF', '#FFFFFF', '#131B2E', '#2563EB'] },
        { id:'berry-lavender', label:'Berry Lavender', swatches:['#FCF8FF', '#FFFFFF', '#1E1529', '#7C3AED'] },
      ] },
    { id:'healthcare', label:'Healthcare report', usage:'Life Sciences · Clinical · Pharma Market',
      slides:['Cover · Market Outlook', 'Visual · Dual Charts', 'Narrative · Highlights', 'Split · Visual + Metrics', 'Snapshot · 6-Card Matrix'],
      palettes:[
        { id:'clinical-emerald', label:'Clinical Emerald', swatches:['#FFFFFF', '#F3F9F6', '#25303B', '#2E9E3E'] },
        { id:'cobalt-diagnostics', label:'Cobalt Diagnostics', swatches:['#FFFFFF', '#F4F8FC', '#0F2438', '#00A3E0'] },
        { id:'slate-biotech', label:'Slate Biotech', swatches:['#F8FAFC', '#EDF2F7', '#1A2433', '#0B4F7A'] },
        { id:'obsidian-genomics', label:'Obsidian Genomics', swatches:['#0B1218', '#131E28', '#EBF3F8', '#00BFB3'] },
      ] },
    { id:'investor', label:'Investor update', usage:'Board Decks · Quarterly Earnings · Strategy',
      slides:['Cover · Strategic Update', 'Visual · Segment Charts', 'Narrative · Strategic Pillars', 'Split · Earnings + Milestones', 'Scorecard · 6-Tile KPIs'],
      palettes:[
        { id:'corporate-navy', label:'Corporate Navy', swatches:['#FFFFFF', '#E9EBEE', '#111827', '#0B5DAA'] },
        { id:'royal-ledger', label:'Royal Ledger', swatches:['#FFFFFF', '#F1F0F8', '#141224', '#4B2A99'] },
        { id:'forest-capital', label:'Forest Capital', swatches:['#FAFBF9', '#ECF1EC', '#112018', '#1B6B46'] },
        { id:'midnight-board', label:'Midnight Board', swatches:['#0B111C', '#151F30', '#F0F4FA', '#3B82F6'] },
      ] },
    { id:'market', label:'Market chartbook', usage:'Macro Research · Institutional · Data-Dense',
      slides:['Cover · Global Chartbook', 'Visual · Valuations & EPS', 'Narrative · Macro Matrix', 'Split · Spreads + Table', 'Allocation · Cycle Map'],
      palettes:[
        { id:'institutional-blue', label:'Institutional Blue', swatches:['#FFFFFF', '#F4F7FA', '#11161C', '#1C8AE0'] },
        { id:'macro-olive', label:'Macro Olive', swatches:['#FAFAF7', '#F0F2EA', '#141812', '#5E8B2A'] },
        { id:'amber-commodities', label:'Amber Commodities', swatches:['#FFFDF9', '#F7F2E8', '#1D1812', '#D97706'] },
        { id:'terminal-slate', label:'Terminal Slate', swatches:['#0C1016', '#161C26', '#ECF1F7', '#38BDF8'] },
      ] },
    { id:'keynote-launch', label:'Keynote Launch', usage:'Product Reveals · Stage Keynotes · Hardware',
      slides:['Cover · Product Reveal', 'Visual · Spec Bento', 'Narrative · Stage Manifesto', 'Split · Cutaway + Callouts', 'Benchmark · Rollout'],
      palettes:[
        { id:'obsidian-cobalt', label:'Obsidian Cobalt', swatches:['#06070A', '#12151C', '#F5F6F8', '#2997FF'] },
        { id:'studio-titanium', label:'Studio Titanium', swatches:['#F5F5F7', '#FFFFFF', '#1D1D1F', '#0071E3'] },
        { id:'midnight-ember', label:'Midnight Ember', swatches:['#09080A', '#17141A', '#FAF7F5', '#FF5C2B'] },
        { id:'ivory-sage', label:'Ivory Sage', swatches:['#F6F7F4', '#FFFFFF', '#161D19', '#1E7F5C'] },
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
      { id:'obsidian-indigo', label:'Obsidian Indigo', swatches:['#08090A', '#15161A', '#F7F8F8', '#5E6AD2'] },
      { id:'slate-emerald', label:'Slate Emerald', swatches:['#070B0A', '#101917', '#F2F7F5', '#10B981'] },
      { id:'graphite-amber', label:'Graphite Amber', swatches:['#0A0908', '#171512', '#F8F6F2', '#F59E0B'] },
      { id:'chalk-violet', label:'Chalk Violet', swatches:['#FAFBFD', '#FFFFFF', '#111318', '#6366F1'] },
    ] },
    { id:'hardware-showcase', label:'Hardware Showcase', usage:'Consumer Hardware · Industrial Product', palettes:[
      { id:'titanium-cobalt', label:'Titanium Cobalt', swatches:['#000000', '#F5F5F7', '#1D1D1F', '#0071E3'] },
      { id:'obsidian-signal', label:'Obsidian Signal', swatches:['#08080A', '#141418', '#F5F5F7', '#FF5B1F'] },
      { id:'silver-sage', label:'Silver Sage', swatches:['#0D1210', '#F2F5F3', '#151C19', '#2F7A57'] },
      { id:'bronze-ivory', label:'Bronze Ivory', swatches:['#120F0D', '#F7F3EE', '#1F1A17', '#B86B35'] },
    ] },
    { id:'fintech-clarity', label:'Fintech Clarity', usage:'Payments · Treasury · Financial Apps', palettes:[
      { id:'aurora-indigo', label:'Aurora Indigo', swatches:['#FFFFFF', '#F6F9FC', '#0A2540', '#635BFF'] },
      { id:'nordic-teal', label:'Nordic Teal', swatches:['#FFFFFF', '#F3FAF9', '#0B292B', '#0D9488'] },
      { id:'cobalt-ledger', label:'Cobalt Ledger', swatches:['#FFFFFF', '#F5F8FF', '#0E1D3B', '#2563EB'] },
      { id:'midnight-cyan', label:'Midnight Cyan', swatches:['#07111F', '#0E1C30', '#F0F6FC', '#00D4FF'] },
    ] },
    { id:'editorial-magazine', label:'Editorial Magazine', usage:'Longform Publishing · Journals · Essays', palettes:[
      { id:'alabaster-vermilion', label:'Alabaster Vermilion', swatches:['#F7F4EE', '#EFE9DE', '#161513', '#B8432E'] },
      { id:'newsprint-forest', label:'Newsprint Forest', swatches:['#F5F4F0', '#EAE9E2', '#141816', '#255B44'] },
      { id:'linen-cobalt', label:'Linen Cobalt', swatches:['#FAF8F5', '#F0ECE4', '#161A24', '#2850A7'] },
      { id:'nocturne-ochre', label:'Nocturne Ochre', swatches:['#141311', '#1E1C19', '#F2EDE4', '#D98A4E'] },
    ] },
    { id:'swiss-grid', label:'Swiss Grid', usage:'Design Studios · Architecture · Portfolios', palettes:[
      { id:'signal-red', label:'Signal Red', swatches:['#F9F9F7', '#FFFFFF', '#0B0B0B', '#E6321E'] },
      { id:'bauhaus-blue', label:'Bauhaus Blue', swatches:['#F7F8FA', '#FFFFFF', '#0A0C12', '#0047FF'] },
      { id:'zurich-yellow', label:'Zurich Ochre', swatches:['#FAFAF6', '#FFFFFF', '#0B0B0B', '#C98A00'] },
      { id:'monolith-noir', label:'Monolith Noir', swatches:['#0D0D0D', '#171717', '#F7F7F5', '#FF3B24'] },
    ] },
    { id:'luxury-commerce', label:'Luxury Commerce', usage:'Boutique Retail · Fragrance · Objects', palettes:[
      { id:'sand-espresso', label:'Sand Espresso', swatches:['#F5F2EC', '#EBE6DC', '#1C1B19', '#7C6245'] },
      { id:'alabaster-olive', label:'Alabaster Olive', swatches:['#F6F5F0', '#EAE8DF', '#1B1E18', '#3A4A30'] },
      { id:'porcelain-burgundy', label:'Porcelain Burgundy', swatches:['#FAF6F4', '#EFE8E4', '#211618', '#7A2838'] },
      { id:'obsidian-champagne', label:'Obsidian Champagne', swatches:['#131210', '#1D1B18', '#F3EEE6', '#C8A97E'] },
    ] },
    { id:'developer-docs', label:'Developer Docs', usage:'API Reference · SDK Guides · Tech Docs', palettes:[
      { id:'crisp-sky', label:'Crisp Sky', swatches:['#FFFFFF', '#F8FAFC', '#0F172A', '#0EA5E9'] },
      { id:'mint-console', label:'Mint Console', swatches:['#FFFFFF', '#F4FBF8', '#0B1F1A', '#059669'] },
      { id:'paper-violet', label:'Paper Violet', swatches:['#FFFFFF', '#F8F7FC', '#151226', '#7C3AED'] },
      { id:'midnight-code', label:'Midnight Code', swatches:['#0B1120', '#111A2E', '#E2E8F0', '#38BDF8'] },
    ] },
    { id:'analytics-dashboard', label:'Analytics Dashboard', usage:'Telemetry · Observability · BI Consoles', palettes:[
      { id:'clean-cobalt', label:'Clean Cobalt', swatches:['#FAFAFA', '#FFFFFF', '#111827', '#2563EB'] },
      { id:'emerald-ops', label:'Emerald Ops', swatches:['#F9FBFA', '#FFFFFF', '#0F1C17', '#059669'] },
      { id:'slate-violet', label:'Slate Violet', swatches:['#FAFAFC', '#FFFFFF', '#141224', '#6D28D9'] },
      { id:'carbon-pulse', label:'Carbon Pulse', swatches:['#0B0E14', '#131823', '#F3F6FA', '#3B82F6'] },
    ] },
    { id:'playful-consumer', label:'Playful Consumer', usage:'Collaborative Apps · Notes · Personal Tools', palettes:[
      { id:'sunflower-coral', label:'Sunflower Coral', swatches:['#FFFCF7', '#FFFFFF', '#1E1D1B', '#FF6B57'] },
      { id:'meadow-mint', label:'Meadow Mint', swatches:['#F7FCF9', '#FFFFFF', '#16221C', '#16A34A'] },
      { id:'berry-sky', label:'Berry Sky', swatches:['#FCF8FF', '#FFFFFF', '#1F162B', '#7C3AED'] },
      { id:'peach-cobalt', label:'Peach Cobalt', swatches:['#FFFBF5', '#FFFFFF', '#1C1D26', '#2563EB'] },
    ] },
    { id:'neo-brutalist', label:'Neo-Brutalist', usage:'Creator Drops · Indie Events · Launches', palettes:[
      { id:'acid-yellow', label:'Acid Yellow', swatches:['#FFFDF7', '#FFFFFF', '#111111', '#FFE600'] },
      { id:'electric-pink', label:'Electric Pink', swatches:['#FFF8FC', '#FFFFFF', '#111111', '#FF7AD9'] },
      { id:'mint-pop', label:'Mint Pop', swatches:['#F5FFF9', '#FFFFFF', '#111111', '#2EE59D'] },
      { id:'cobalt-poster', label:'Cobalt Poster', swatches:['#F5F8FF', '#FFFFFF', '#111111', '#528BFF'] },
    ] },
    { id:'research-lab', label:'Research Lab', usage:'AI Research · Frontier Models · Papers', palettes:[
      { id:'obsidian-phosphor', label:'Obsidian Phosphor', swatches:['#0B0D0C', '#131715', '#E9EFEA', '#6EE7B7'] },
      { id:'parchment-crimson', label:'Parchment Crimson', swatches:['#F4EFE6', '#EAE2D3', '#1A1715', '#A62626'] },
      { id:'terminal-amber', label:'Terminal Amber', swatches:['#0D0B08', '#18140E', '#F5ECDC', '#F59E0B'] },
      { id:'cobalt-archive', label:'Cobalt Archive', swatches:['#090D16', '#111827', '#E6EEF8', '#60A5FA'] },
    ] },
    { id:'heritage-maison', label:'Heritage Maison', usage:'Artisanal Maison · Lookbooks · Bespoke', palettes:[
      { id:'saddle-ochre', label:'Saddle Ochre', swatches:['#FAF6F0', '#F2EAE0', '#221811', '#C85A17'] },
      { id:'ivory-forest', label:'Ivory Forest', swatches:['#F9F8F3', '#EFECE2', '#18211B', '#214E34'] },
      { id:'silk-burgundy', label:'Silk Burgundy', swatches:['#FAF5F5', '#F1E6E6', '#241417', '#8B2635'] },
      { id:'espresso-gold', label:'Espresso Gold', swatches:['#15110E', '#211B16', '#F5EDE3', '#C99A4E'] },
    ] },
    { id:'kinetic-studio', label:'Kinetic Studio', usage:'Creative Agency · Interactive Portfolios', palettes:[
      { id:'noir-lime', label:'Noir Lime', swatches:['#0A0A0A', '#151515', '#F4F4F0', '#C8FF00'] },
      { id:'gallery-vermilion', label:'Gallery Vermilion', swatches:['#F6F5F1', '#FFFFFF', '#111111', '#FF3D1F'] },
      { id:'ultraviolet-night', label:'Ultraviolet Night', swatches:['#0C0A18', '#16132B', '#F3F1FF', '#A855F7'] },
      { id:'chalk-cobalt', label:'Chalk Cobalt', swatches:['#F5F7FA', '#FFFFFF', '#0D1321', '#2563EB'] },
    ] },
    { id:'ai-copilot', label:'AI Copilot', usage:'AI Assistants · Agent Workbenches · Chat', palettes:[
      { id:'warm-stone', label:'Warm Stone', swatches:['#FAF9F6', '#FFFFFF', '#1C1B18', '#C96442'] },
      { id:'midnight-iris', label:'Midnight Iris', swatches:['#0D0E12', '#161821', '#F2F4F8', '#818CF8'] },
      { id:'ice-emerald', label:'Ice Emerald', swatches:['#F7FAF9', '#FFFFFF', '#111D19', '#059669'] },
      { id:'slate-sky', label:'Slate Sky', swatches:['#F8FAFC', '#FFFFFF', '#0F172A', '#0284C7'] },
    ] },
    { id:'bento-showcase', label:'Bento Showcase', usage:'Consumer Apps · Feature Grids · Launches', palettes:[
      { id:'porcelain-indigo', label:'Porcelain Indigo', swatches:['#F5F6FA', '#FFFFFF', '#11131A', '#4F46E5'] },
      { id:'obsidian-cyan', label:'Obsidian Cyan', swatches:['#090B10', '#131722', '#F4F7FB', '#06B6D4'] },
      { id:'cloud-coral', label:'Cloud Coral', swatches:['#FAF7F5', '#FFFFFF', '#1D1615', '#EA580C'] },
      { id:'mint-graphite', label:'Mint Graphite', swatches:['#F4F8F6', '#FFFFFF', '#121D18', '#10B981'] },
    ] },
    { id:'boutique-hospitality', label:'Boutique Hospitality', usage:'Hotels · Retreats · Travel Booking', palettes:[
      { id:'terracotta-linen', label:'Terracotta Linen', swatches:['#F8F4EE', '#FFFFFF', '#231E1A', '#B55D3B'] },
      { id:'coastal-slate', label:'Coastal Slate', swatches:['#F4F7F8', '#FFFFFF', '#172226', '#2B6B7C'] },
      { id:'olive-villa', label:'Olive Villa', swatches:['#F6F6F0', '#FFFFFF', '#1E2219', '#5C6F47'] },
      { id:'twilight-amber', label:'Twilight Amber', swatches:['#141210', '#1F1C18', '#F5EFE6', '#D4954B'] },
    ] },
    { id:'modern-healthcare', label:'Modern Healthcare', usage:'Telehealth · Clinics · Patient Portals', palettes:[
      { id:'clinical-teal', label:'Clinical Teal', swatches:['#F7FAFA', '#FFFFFF', '#102427', '#0F766E'] },
      { id:'serene-blue', label:'Serene Blue', swatches:['#F6F9FC', '#FFFFFF', '#0F1E33', '#2563EB'] },
      { id:'botanical-sage', label:'Botanical Sage', swatches:['#F7FAF7', '#FFFFFF', '#16241B', '#2E7D57'] },
      { id:'warm-plum', label:'Warm Plum', swatches:['#FAF7F9', '#FFFFFF', '#251722', '#862E63'] },
    ] },
    { id:'course-academy', label:'Course Academy', usage:'Courses · Cohorts · Learning Platforms', palettes:[
      { id:'campus-indigo', label:'Campus Indigo', swatches:['#F8F9FC', '#FFFFFF', '#131726', '#4338CA'] },
      { id:'studio-emerald', label:'Studio Emerald', swatches:['#F6FAF8', '#FFFFFF', '#112019', '#047857'] },
      { id:'warm-ochre', label:'Warm Ochre', swatches:['#FBF9F4', '#FFFFFF', '#1F1A12', '#C26D1F'] },
      { id:'night-study', label:'Night Study', swatches:['#0E1118', '#171C28', '#EEF2F9', '#60A5FA'] },
    ] },
    { id:'curated-marketplace', label:'Curated Marketplace', usage:'Marketplaces · Directories · Listings', palettes:[
      { id:'crisp-rose', label:'Crisp Rose', swatches:['#FFFFFF', '#F8F8F8', '#18181B', '#E11D48'] },
      { id:'market-forest', label:'Market Forest', swatches:['#FFFFFF', '#F5F8F6', '#142019', '#15803D'] },
      { id:'cobalt-bazaar', label:'Cobalt Bazaar', swatches:['#FFFFFF', '#F5F7FB', '#121A2B', '#1D4ED8'] },
      { id:'amber-craft', label:'Amber Craft', swatches:['#FFFDF9', '#F7F3EB', '#1F1912', '#C25E0A'] },
    ] },
    { id:'conversion-saas', label:'Conversion SaaS', usage:'Growth Landing · Pricing · Onboarding', palettes:[
      { id:'electric-blue', label:'Electric Blue', swatches:['#FFFFFF', '#F5F8FF', '#0F172A', '#2563EB'] },
      { id:'emerald-growth', label:'Emerald Growth', swatches:['#FFFFFF', '#F3FAF6', '#0D2018', '#059669'] },
      { id:'violet-scale', label:'Violet Scale', swatches:['#FFFFFF', '#F7F5FF', '#16112B', '#6D28D9'] },
      { id:'obsidian-mint', label:'Obsidian Mint', swatches:['#090D12', '#111822', '#F1F5F9', '#10B981'] },
    ] } ],
    ph:'What webpage or product should be designed?', ex:'Landing page and pricing for an AI code review tool',
    gives:[['browse', 'eye', 'Browse templates'], ['attach', 'clip', 'Add a screenshot or brief'], ['sketch', 'pen', 'Sketch a wireframe']] },
};
// penecho.ai makes no slides: its AI reads only text and pictures, and Cloud has no document service to read Excel or PDF.
// An Ask made with Slides on a computer still shows its tag there; choosing it again is refused.
const makeOffered = kind => Boolean(MAKES[kind]) && !(HOSTED && kind === 'slides');
const MAKE_ORDER = ['diagram', 'explorer', 'slides', 'card', 'ui'].filter(makeOffered);
const QS_MAKE_ORDER = ['ui', 'slides', 'diagram', 'explorer', 'card'].filter(makeOffered);
const makeKind = (m, sub) => MAKES[m.kind || m]?.kinds.find(k => k.id === sub) || MAKES[m.kind || m]?.kinds[0];
const hasPalettes = kind => kind === 'ui' || kind === 'slides';
const makePalettes = (kind, sub) => makeKind(kind, sub)?.palettes || [];
const makePalette = (kind, sub, color) => { const list = makePalettes(kind, sub); return list.find(p => p.id === color) || list[0] || null; };
const uiPalettes = sub => makePalettes('ui', sub);
const uiPalette = (sub, color) => makePalette('ui', sub, color);
const slidePalettes = sub => makePalettes('slides', sub);
const slidePalette = (sub, color) => makePalette('slides', sub, color);
const QS_CARD_COLOR = Object.create(null);
const qsColorKey = (kind, sub) => `${kind}:${sub}`;
const qsCardColor = (c, kind, sub) => {
  if (typeof sub === 'undefined') { sub = kind; kind = 'ui'; }
  if (c?.flags?.make?.kind === kind && c.flags.make.sub === sub && c.flags.make.color) return makePalette(kind, sub, c.flags.make.color)?.id || '';
  return makePalette(kind, sub, QS_CARD_COLOR[qsColorKey(kind, sub)] || '')?.id || '';
};
const makeWords = make => {
  const m = MAKES[make?.kind]; if (!m) return '';
  const k = makeKind(make.kind, make.sub);
  if (k.id === 'auto') return m.label;
  if (hasPalettes(make.kind) && make.color) {
    const pal = makePalette(make.kind, k.id, make.color);
    if (pal) return `${m.label} · ${k.label} · ${pal.label}`;
  }
  return `${m.label} · ${k.label}`;
};
// The thumbnails are the templates' own, as the slide rules have them. Relative, so penecho.ai finds them under /canvas/.
const SLIDE_ART = id => `lines/ppt/${id}.jpg`;
const SLIDE_HTML = id => `lines/ppt/${id}.html`;
const UI_TEMPLATE_ART = id => `lines/ui-templates/${id}.jpg`;
const UI_TEMPLATE_HTML = id => `lines/ui-templates/${id}.html`;
const SHOWCASE_ART = (kind, sub) => `lines/showcases/${kind}-${sub}.jpg`;
const SHOWCASE_HTML = (kind, sub) => `lines/showcases/${kind}-${sub}.html`;
const hasShowcase = (kind, sub) => (kind === 'diagram' || kind === 'explorer' || kind === 'card') && Boolean(sub) && sub !== 'auto';

// ---------- Small pictures of each kind ----------
// On tokens, so the pictures stay clear in dark mode (dark.css).
const MK_O = 'var(--accent-label)', MK_G = 'var(--mk-line, #94a3b8)', MK_D = 'var(--mk-ink, #334155)', MK_W = 'var(--paper, #fff)';
function makePic(kind, sub) {
  const s = b => `<svg width="88" height="50" viewBox="0 0 88 50" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${b}</svg>`;
  if (kind === 'slides' && sub !== 'auto') return `<img src="${SLIDE_ART(sub)}" alt="" loading="lazy">`;
  if (kind === 'ui' && sub !== 'auto') return `<img src="${UI_TEMPLATE_ART(sub)}" alt="" loading="lazy">`;
  if (hasShowcase(kind, sub)) return `<img src="${SHOWCASE_ART(kind, sub)}" alt="" loading="lazy">`;
  const O = MK_O, G = MK_G, D = MK_D, W = MK_W;
  const P = {
    auto:`<path d="M44 12l3 8 8 3-8 3-3 8-3-8-8-3 8-3z" fill="${O}" opacity=".85"/><path d="M62 10l1.3 3.4 3.4 1.3-3.4 1.3L62 19.4l-1.3-3.4-3.4-1.3 3.4-1.3zM27 30l1 2.6 2.6 1-2.6 1L27 37.2l-1-2.6-2.6-1 2.6-1z" fill="${O}" opacity=".5"/>`,
    architecture:`<rect x="8" y="8" width="20" height="12" rx="3" stroke="${D}" stroke-width="1.4"/><rect x="34" y="19" width="20" height="12" rx="3" stroke="${O}" stroke-width="1.6"/><rect x="60" y="8" width="20" height="12" rx="3" stroke="${D}" stroke-width="1.4"/><ellipse cx="70" cy="33" rx="9" ry="3" stroke="${D}" stroke-width="1.4"/><path d="M61 33v8c0 1.7 4 3 9 3s9-1.3 9-3v-8" stroke="${D}" stroke-width="1.4"/><path d="M28 16l6 6M54 22l6-4M54 28l6 5" stroke="${G}" stroke-width="1.3"/>`,
    workflow:`<rect x="4" y="19" width="16" height="12" rx="6" stroke="${D}" stroke-width="1.4"/><rect x="26" y="19" width="16" height="12" rx="2" stroke="${D}" stroke-width="1.4"/><path d="M56 15l9 10-9 10-9-10z" stroke="${O}" stroke-width="1.6"/><rect x="70" y="19" width="15" height="12" rx="6" stroke="${D}" stroke-width="1.4"/><path d="M20 25h6M42 25h5M65 25h5" stroke="${G}" stroke-width="1.3"/>`,
    sequence:`<rect x="6" y="5" width="18" height="8" rx="2" stroke="${D}" stroke-width="1.3"/><rect x="35" y="5" width="18" height="8" rx="2" stroke="${D}" stroke-width="1.3"/><rect x="64" y="5" width="18" height="8" rx="2" stroke="${D}" stroke-width="1.3"/><path d="M15 13v33M44 13v33M73 13v33" stroke="${G}" stroke-width="1.1" stroke-dasharray="2 2"/><path d="M15 21h27m-3-2.5 3 2.5-3 2.5M44 29h27m-3-2.5 3 2.5-3 2.5" stroke="${O}" stroke-width="1.5"/><path d="M71 38H17m3-2.5-3 2.5 3 2.5" stroke="${D}" stroke-width="1.3"/>`,
    explain:`<rect x="10" y="6" width="68" height="38" rx="3" stroke="${D}" stroke-width="1.3"/><path d="M16 36c8-2 12-14 22-16s14 6 22-4 12-6 12-6" stroke="${O}" stroke-width="1.7"/><path d="M16 12h20M16 16h12" stroke="${G}" stroke-width="1.5"/>`,
    process:`<rect x="10" y="6" width="68" height="38" rx="3" stroke="${D}" stroke-width="1.3"/><rect x="15" y="13" width="16" height="10" rx="2" stroke="${O}" stroke-width="1.4"/><rect x="36" y="13" width="16" height="10" rx="2" stroke="${D}" stroke-width="1.2"/><rect x="57" y="13" width="16" height="10" rx="2" stroke="${D}" stroke-width="1.2"/><path d="M31 18h5M52 18h5M15 31h58M15 36h38" stroke="${G}" stroke-width="1.4"/>`,
    try:`<rect x="10" y="6" width="68" height="38" rx="3" stroke="${D}" stroke-width="1.3"/><path d="M18 34v-6M28 34v-10M38 34v-14M48 34v-9M58 34v-17M68 34v-12" stroke="${O}" stroke-width="4"/><path d="M18 40h52" stroke="${G}" stroke-width="1.5"/><circle cx="46" cy="40" r="3" fill="${W}" stroke="${D}" stroke-width="1.4"/>`,
    knowledge:`<rect x="30" y="4" width="28" height="42" rx="3" fill="${W}" stroke="${D}" stroke-width="1.3"/><rect x="30" y="4" width="28" height="9" rx="3" fill="${O}" opacity=".85" stroke="none"/><path d="M35 19h18M35 24h18M35 29h12M35 36h8" stroke="${G}" stroke-width="1.5"/>`,
    flashcards:`<rect x="22" y="10" width="26" height="36" rx="3" fill="${W}" stroke="${G}" stroke-width="1.2" transform="rotate(-8 35 28)"/><rect x="40" y="10" width="26" height="36" rx="3" fill="${W}" stroke="${G}" stroke-width="1.2" transform="rotate(8 53 28)"/><rect x="31" y="6" width="26" height="38" rx="3" fill="${W}" stroke="${D}" stroke-width="1.3"/><text x="44" y="31" text-anchor="middle" font-size="15" font-weight="700" fill="${O}" stroke="none" font-family="-apple-system,sans-serif">?</text>`,
    work:`<rect x="30" y="4" width="28" height="42" rx="3" fill="${W}" stroke="${D}" stroke-width="1.3"/><rect x="34" y="11" width="5" height="5" rx="1" stroke="${O}" stroke-width="1.3"/><rect x="34" y="21" width="5" height="5" rx="1" stroke="${O}" stroke-width="1.3"/><rect x="34" y="31" width="5" height="5" rx="1" stroke="${D}" stroke-width="1.2"/><path d="M42 13.5h12M42 23.5h10M42 33.5h11" stroke="${G}" stroke-width="1.5"/><path d="M35 13.5l1.2 1.2 2-2.4M35 23.5l1.2 1.2 2-2.4" stroke="${O}" stroke-width="1.2"/>`,
    meetcue:`<rect x="10" y="6" width="68" height="38" rx="3" stroke="${D}" stroke-width="1.3"/><rect x="15" y="13" width="18" height="15" rx="4" stroke="${O}" stroke-width="1.5"/><path d="M19 28v5l5-5" stroke="${O}" stroke-width="1.5"/><path d="M24 17.2l1 2.3 2.3 1-2.3 1-1 2.3-1-2.3-2.3-1 2.3-1z" fill="${O}" stroke="none"/><path d="M39 15h31M39 22h25M39 29h29M39 36h18" stroke="${G}" stroke-width="1.5"/>`,
  };
  return s(P[sub] || '');
}
// Crisp 16:9 vector & raster artwork for the calm Quick Start + panel and large preview modal.
function makeCardPic(kind, sub) {
  if (kind === 'slides' && sub !== 'auto') return `<img src="${SLIDE_ART(sub)}" alt="" decoding="async">`;
  if (kind === 'ui' && sub !== 'auto') return `<img src="${UI_TEMPLATE_ART(sub)}" alt="" decoding="async">`;
  if (hasShowcase(kind, sub)) return `<img src="${SHOWCASE_ART(kind, sub)}" alt="" decoding="async">`;
  const O = 'var(--accent)', OL = 'var(--accent-label)', D = 'var(--mk-ink, #334155)', G = 'var(--mk-line, #94a3b8)', S = 'var(--mk-soft, #e2e8f0)', C = 'var(--mk-card, #ffffff)', B = 'var(--mk-bg, #f8fafc)';
  const wrap = b => `<svg viewBox="0 0 160 90" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="160" height="90" fill="${B}"/>${b}</svg>`;
  const P = {
    architecture:`<rect x="14" y="16" width="36" height="22" rx="5" fill="${C}" stroke="${D}" stroke-width="1.4"/><rect x="20" y="24" width="16" height="3" rx="1.5" fill="${D}" opacity=".75"/><rect x="20" y="30" width="24" height="2.4" rx="1.2" fill="${G}" opacity=".7"/><rect x="62" y="34" width="38" height="24" rx="5" fill="${C}" stroke="${O}" stroke-width="1.8"/><rect x="69" y="42" width="18" height="3.2" rx="1.6" fill="${OL}"/><rect x="69" y="48.5" width="24" height="2.4" rx="1.2" fill="${G}" opacity=".75"/><rect x="112" y="14" width="34" height="20" rx="5" fill="${C}" stroke="${D}" stroke-width="1.4"/><rect x="118" y="22" width="20" height="3" rx="1.5" fill="${D}" opacity=".7"/><ellipse cx="129" cy="56" rx="15" ry="5" fill="${C}" stroke="${D}" stroke-width="1.4"/><path d="M114 56v14c0 2.8 6.7 5 15 5s15-2.2 15-5V56" fill="${C}" stroke="${D}" stroke-width="1.4"/><path d="M114 63c0 2.8 6.7 5 15 5s15-2.2 15-5" stroke="${G}" stroke-width="1.1"/><path d="M50 27h6a4 4 0 0 1 4 4v11h2M100 42h6a4 4 0 0 0 4-4V24h2M100 50h8a4 4 0 0 1 4 4v5h2" stroke="${G}" stroke-width="1.4"/><circle cx="62" cy="42" r="2" fill="${O}"/><circle cx="112" cy="24" r="2" fill="${G}"/><circle cx="114" cy="59" r="2" fill="${G}"/>`,
    workflow:`<rect x="10" y="35" width="28" height="20" rx="10" fill="${C}" stroke="${D}" stroke-width="1.4"/><rect x="17" y="43.5" width="14" height="3" rx="1.5" fill="${D}" opacity=".75"/><rect x="48" y="34" width="28" height="22" rx="5" fill="${C}" stroke="${D}" stroke-width="1.4"/><rect x="54" y="41" width="16" height="3" rx="1.5" fill="${D}" opacity=".75"/><rect x="54" y="47" width="12" height="2.4" rx="1.2" fill="${G}"/><path d="M98 29l15 16-15 16-15-16z" fill="${C}" stroke="${O}" stroke-width="1.8"/><rect x="93" y="43.5" width="10" height="3" rx="1.5" fill="${OL}"/><rect x="124" y="21" width="26" height="18" rx="9" fill="${C}" stroke="${O}" stroke-width="1.5"/><rect x="131" y="28.5" width="12" height="3" rx="1.5" fill="${OL}"/><rect x="124" y="53" width="26" height="18" rx="9" fill="${C}" stroke="${D}" stroke-width="1.3"/><rect x="131" y="60.5" width="12" height="3" rx="1.5" fill="${G}"/><path d="M38 45h10M76 45h7M113 45h5v-15h6M113 45h5v17h6" stroke="${G}" stroke-width="1.4"/>`,
    sequence:`<rect x="14" y="10" width="32" height="14" rx="4" fill="${C}" stroke="${D}" stroke-width="1.3"/><rect x="64" y="10" width="32" height="14" rx="4" fill="${C}" stroke="${O}" stroke-width="1.5"/><rect x="114" y="10" width="32" height="14" rx="4" fill="${C}" stroke="${D}" stroke-width="1.3"/><rect x="21" y="15.5" width="18" height="3" rx="1.5" fill="${D}" opacity=".75"/><rect x="71" y="15.5" width="18" height="3" rx="1.5" fill="${OL}"/><rect x="121" y="15.5" width="18" height="3" rx="1.5" fill="${D}" opacity=".75"/><path d="M30 24v56M80 24v56M130 24v56" stroke="${G}" stroke-width="1.2" stroke-dasharray="3 3"/><rect x="77" y="34" width="6" height="34" rx="2" fill="${S}" stroke="${O}" stroke-width="1.1"/><path d="M30 37h44m-4-3 4 3-4 3" stroke="${O}" stroke-width="1.6"/><path d="M83 49h44m-4-3 4 3-4 3" stroke="${O}" stroke-width="1.6"/><path d="M127 61H86m4-3-4 3 4 3" stroke="${D}" stroke-width="1.3" stroke-dasharray="3 2"/><path d="M74 71H33m4-3-4 3 4 3" stroke="${D}" stroke-width="1.4"/>`,
    explain:`<rect x="16" y="12" width="128" height="66" rx="7" fill="${C}" stroke="${D}" stroke-width="1.3"/><rect x="26" y="21" width="34" height="4" rx="2" fill="${D}" opacity=".8"/><rect x="26" y="28" width="22" height="2.8" rx="1.4" fill="${G}" opacity=".75"/><path d="M26 66H134" stroke="${S}" stroke-width="1.2"/><path d="M28 65 C50 64, 62 56, 82 44 C100 33, 114 26, 132 22" stroke="${O}" stroke-width="2.2"/><path d="M28 65 C50 64, 62 56, 82 44 C100 33, 114 26, 132 22 L132 65 Z" fill="${O}" opacity=".1"/><circle cx="82" cy="44" r="3.5" fill="${C}" stroke="${O}" stroke-width="1.8"/><rect x="89" y="33" width="26" height="10" rx="3" fill="${S}"/><rect x="93" y="36.8" width="18" height="2.6" rx="1.3" fill="${OL}"/>`,
    process:`<rect x="16" y="12" width="128" height="66" rx="7" fill="${C}" stroke="${D}" stroke-width="1.3"/><rect x="24" y="22" width="28" height="16" rx="4" fill="${B}" stroke="${O}" stroke-width="1.5"/><rect x="66" y="22" width="28" height="16" rx="4" fill="${B}" stroke="${D}" stroke-width="1.3"/><rect x="108" y="22" width="28" height="16" rx="4" fill="${B}" stroke="${D}" stroke-width="1.3"/><path d="M52 30h14M94 30h14" stroke="${G}" stroke-width="1.4"/><rect x="24" y="48" width="52" height="20" rx="4" fill="${B}" stroke="${S}" stroke-width="1.2"/><rect x="84" y="48" width="52" height="20" rx="4" fill="${B}" stroke="${S}" stroke-width="1.2"/>`,
    try:`<rect x="16" y="12" width="128" height="66" rx="7" fill="${C}" stroke="${D}" stroke-width="1.3"/><rect x="28" y="42" width="10" height="16" rx="2.5" fill="${O}" opacity=".35"/><rect x="44" y="34" width="10" height="24" rx="2.5" fill="${O}" opacity=".5"/><rect x="60" y="26" width="10" height="32" rx="2.5" fill="${O}" opacity=".7"/><rect x="76" y="30" width="10" height="28" rx="2.5" fill="${O}" opacity=".6"/><rect x="92" y="20" width="10" height="38" rx="2.5" fill="${O}" opacity=".9"/><rect x="108" y="25" width="10" height="33" rx="2.5" fill="${O}" opacity=".75"/><rect x="124" y="33" width="10" height="25" rx="2.5" fill="${O}" opacity=".5"/><path d="M28 68h104" stroke="${S}" stroke-width="3.5"/><path d="M28 68h58" stroke="${O}" stroke-width="3.5"/><circle cx="86" cy="68" r="5" fill="${C}" stroke="${O}" stroke-width="2"/>`,
    knowledge:`<rect x="44" y="10" width="72" height="70" rx="7" fill="${C}" stroke="${D}" stroke-width="1.3"/><path d="M44 17a7 7 0 0 1 7-7h58a7 7 0 0 1 7 7v9H44z" fill="${O}" opacity=".9"/><rect x="54" y="16" width="34" height="3.5" rx="1.7" fill="#fff" opacity=".92"/><rect x="54" y="35" width="52" height="3.2" rx="1.6" fill="${D}" opacity=".75"/><rect x="54" y="43" width="44" height="2.8" rx="1.4" fill="${G}" opacity=".8"/><rect x="54" y="50" width="48" height="2.8" rx="1.4" fill="${G}" opacity=".65"/><rect x="54" y="60" width="52" height="11" rx="3.5" fill="${B}" stroke="${S}" stroke-width="1.1"/><rect x="60" y="64.2" width="28" height="2.6" rx="1.3" fill="${OL}"/>`,
    flashcards:`<rect x="26" y="18" width="46" height="58" rx="6" fill="${C}" stroke="${G}" stroke-width="1.2" transform="rotate(-9 49 47)"/><rect x="88" y="18" width="46" height="58" rx="6" fill="${C}" stroke="${G}" stroke-width="1.2" transform="rotate(9 111 47)"/><rect x="54" y="11" width="52" height="68" rx="7" fill="${C}" stroke="${D}" stroke-width="1.4"/><rect x="65" y="21" width="30" height="3" rx="1.5" fill="${G}" opacity=".6"/><text x="80" y="55" text-anchor="middle" font-size="26" font-weight="700" fill="${OL}" stroke="none" font-family="-apple-system,sans-serif">?</text><rect x="68" y="66" width="24" height="3" rx="1.5" fill="${S}"/>`,
    work:`<rect x="44" y="10" width="72" height="70" rx="7" fill="${C}" stroke="${D}" stroke-width="1.3"/><rect x="54" y="20" width="36" height="3.8" rx="1.9" fill="${D}" opacity=".82"/><path d="M54 29h52" stroke="${S}" stroke-width="1.2"/><rect x="54" y="36" width="9" height="9" rx="2.2" fill="${O}" opacity=".14" stroke="${O}" stroke-width="1.4"/><path d="M56.5 40.5l1.8 1.8 3.2-3.6" stroke="${O}" stroke-width="1.5"/><rect x="68" y="39" width="36" height="3" rx="1.5" fill="${D}" opacity=".75"/><rect x="54" y="51" width="9" height="9" rx="2.2" fill="${O}" opacity=".14" stroke="${O}" stroke-width="1.4"/><path d="M56.5 55.5l1.8 1.8 3.2-3.6" stroke="${O}" stroke-width="1.5"/><rect x="68" y="54" width="28" height="3" rx="1.5" fill="${D}" opacity=".75"/><rect x="54" y="66" width="9" height="9" rx="2.2" fill="${C}" stroke="${G}" stroke-width="1.3"/><rect x="68" y="69" width="32" height="3" rx="1.5" fill="${G}" opacity=".8"/>`,
  };
  return wrap(P[sub] || '');
}
// What each chip shows in the row that Make with AI opens.
const MAKE_FRONT = { diagram:'architecture', explorer:'explain', slides:'investor', card:'knowledge', ui:'precision-saas', meetcue:'meetcue' };

// ---------- The box ----------
const makeBox = form => comp(form.dataset.comp);
const makeFormOf = el => el?.closest?.('.composer') || el?.closest?.('.qs-dock')?.querySelector?.('.composer') || null;
const isQuickAddForm = form => Boolean(form && (form.dataset.on === 'quick-start' || (form.dataset.on === 'newline' && form.closest?.('.qs-dock')?.querySelector?.('#qsAdd'))));
const chipsHere = form => form.dataset.preview === '1';
const chipsInBar = form => chipsHere(form) && !isQuickAddForm(form) && (typeof EMBED === 'undefined' || !EMBED);
const meetcueHere = () => !HOSTED?.read;
function makeChipsHTML(form, c) {
  const on = c.flags.make?.kind, panel = c.panel === 'meetcue';
  const chip = (kind, label, icon, act, extra = '') => `<button type="button" class="cmp-chip on" data-act="${act}" data-kind="${kind}" aria-pressed="true" title="${esc(label)}"${extra}>${ic(icon, 16)}<span>${esc(label)}</span></button>`;
  if (on && MAKES[on]) return chip(on, MAKES[on].label, MAKES[on].icon, 'make-chip');
  if (panel && meetcueHere()) return chip('meetcue', 'MeetCue', 'meetcue', 'make-meetcue');
  return '';
}
// What to make and MeetCue live inside + so the composer bar stays uncluttered.
function makePlusItems(form) {
  const c = makeBox(form), on = c.flags.make?.kind, panel = c.panel === 'meetcue';
  return [
    { sep:true },
    ...MAKE_ORDER.map(k => ({
      label:MAKES[k].label,
      icon:MAKES[k].icon,
      on:on === k,
      fn:() => { if (c.flags.make?.kind === k) clearMake(form); else chooseMake(form, k); },
    })),
    ...(meetcueHere() ? [{
      label:'MeetCue',
      icon:'meetcue',
      on:panel,
      fn:() => ACT['make-meetcue'](form),
    }] : []),
  ];
}
const closeX = (label, act = 'make-close') => `<button type="button" class="cmp-make-x" data-act="${act}" aria-label="${esc(label)}" title="${esc(label)}">${ic('x', 15)}</button>`;
// On Quick Start, an active template choice shows as one calm pill chip (plus a compact 4-color palette bar for UI Design & Slides)
// while the full visual catalog lives inside the unified + panel below the composer.
function qsMakeActiveHTML(form, c) {
  const m = c.flags.make;
  if (!m || !MAKES[m.kind]) return '';
  const tr = typeof linesT === 'function' ? linesT : v => v;
  const cat = MAKES[m.kind], cur = makeKind(m.kind, m.sub);
  const isLive = hasPalettes(m.kind) && cur.id !== 'auto';
  const isShowcase = hasShowcase(m.kind, cur.id);
  const pals = isLive ? makePalettes(m.kind, cur.id) : [];
  const activePal = pals.length ? makePalette(m.kind, cur.id, m.color) : null;
  const label = cur.id === 'auto'
    ? `${tr(cat.label)} · ${tr('AI picks')}`
    : activePal ? `${tr(cat.label)} · ${tr(cur.label)} · ${activePal.label}` : `${tr(cat.label)} · ${tr(cur.label)}`;
  const previewAct = m.kind === 'ui' ? 'ui-preview' : m.kind === 'slides' ? 'slide-preview' : 'qs-preview-kind';
  const previewBtn = cur.id !== 'auto'
    ? `<button type="button" class="qs-make-chip-btn" data-act="${previewAct}" data-kind="${m.kind}" data-sub="${cur.id}"${activePal ? ` data-color="${activePal.id}"` : ''} title="${esc(tr(isLive || isShowcase ? 'Live preview' : 'Preview'))}" aria-label="${esc(tr(isLive || isShowcase ? 'Live preview' : 'Preview'))}">${ic('eye', 13)}</button>`
    : '';
  const colorBar = pals.length ? `<div class="qs-make-colors" role="radiogroup" aria-label="${esc(tr('Color palette'))}"><span class="qs-make-colors-lbl">${esc(tr('Color'))}</span>${pals.map(p => {
    const on = activePal?.id === p.id;
    return `<button type="button" class="cmp-color-btn${on ? ' on' : ''}" role="radio" aria-checked="${on}" data-act="make-color" data-color="${p.id}" title="${esc(p.label)}"><span class="cmp-swatch" aria-hidden="true"><i style="background:${p.swatches[0]}"></i><i style="background:${p.swatches[3]}"></i></span><span>${esc(p.label)}</span></button>`;
  }).join('')}</div>` : '';
  return `<div class="qs-make-active">
    <div class="qs-make-chip-row">
      <span class="qs-make-chip">
        <button type="button" class="qs-make-chip-open" data-act="qs-open-make-tab" data-tab="${m.kind}" title="${esc(tr(cat.label))}">${ic(cat.icon, 13.5)}<span class="qs-make-chip-label">${esc(label)}</span></button>
        ${previewBtn}
        <button type="button" class="qs-make-chip-x" data-act="make-close" aria-label="${esc(`Clear ${cat.label}`)}" title="${esc(`Clear ${cat.label}`)}">${ic('x', 11.5)}</button>
      </span>
    </div>
    ${colorBar}
  </div>`;
}
function qsAddCatBodyHTML(form, c, catId) {
  const cat = MAKES[catId];
  if (!cat) return '';
  const tr = typeof linesT === 'function' ? linesT : v => v;
  const hasAuto = cat.kinds.some(k => k.id === 'auto');
  const autoOn = c.flags.make?.kind === catId && c.flags.make?.sub === 'auto';
  const aiPill = hasAuto
    ? `<button type="button" class="qs-ai-pill${autoOn ? ' is-on' : ''}" data-act="qs-pick-make" data-kind="${catId}" data-sub="auto" aria-pressed="${autoOn}">${ic(autoOn ? 'check' : 'spark', 13)}<span>${esc(tr('AI picks'))}</span></button>`
    : '';
  const items = cat.kinds.filter(k => k.id !== 'auto');
  const isLive = hasPalettes(catId);
  const cards = items.map(k => {
    const on = c.flags.make?.kind === catId && c.flags.make?.sub === k.id;
    const pals = isLive ? (k.palettes || []) : [];
    const activeColor = isLive ? qsCardColor(c, catId, k.id) : '';
    const activePal = isLive ? makePalette(catId, k.id, activeColor) : null;
    const thumbAct = catId === 'ui' ? 'ui-preview' : catId === 'slides' ? 'slide-preview' : 'qs-preview-kind';
    const badgeLabel = catId === 'slides' ? tr('5-slide preview') : (isLive || hasShowcase(catId, k.id)) ? tr('Live preview') : tr('Preview');
    const subText = k.usage || k.sub || '';
    const palRow = pals.length ? `<div class="qs-card-pals" role="group" aria-label="${esc(`${tr(k.label)} ${tr('Color palette')}`)}"><span class="qs-card-dots">${pals.map(p => {
      const pOn = activePal?.id === p.id;
      return `<button type="button" class="qs-card-dot${pOn ? ' is-on' : ''}" data-act="qs-card-color" data-kind="${catId}" data-sub="${k.id}" data-color="${p.id}" aria-pressed="${pOn}" title="${esc(p.label)}" aria-label="${esc(`${tr(k.label)} · ${p.label}`)}"><i style="background:${p.swatches[0]}"></i><i style="background:${p.swatches[3]}"></i></button>`;
    }).join('')}</span><span class="qs-card-pal-name">${esc(activePal?.label || '')}</span></div>` : '';
    return `<article class="qs-card${on ? ' is-on' : ''}" data-card-kind="${catId}" data-card-sub="${k.id}">
      <button type="button" class="qs-card-thumb" data-act="${thumbAct}" data-kind="${catId}" data-sub="${k.id}"${activeColor ? ` data-color="${activeColor}"` : ''} aria-label="${esc(`${badgeLabel} ${tr(k.label)}`)}">
        ${makeCardPic(catId, k.id)}
        <span class="qs-zoom-hint" aria-hidden="true">${ic('expand', 11)}</span>
        <span class="qs-zoom-badge" aria-hidden="true">${ic('expand', 11)}<span>${esc(badgeLabel)}</span></span>
      </button>
      <div class="qs-card-foot">
        <div class="qs-card-top">
          <div class="qs-card-meta">
            <span class="qs-card-name">${esc(tr(k.label))}</span>
            ${subText ? `<span class="qs-card-sub" title="${esc(subText)}">${esc(subText)}</span>` : ''}
          </div>
          <button type="button" class="qs-card-use" data-act="qs-pick-make" data-kind="${catId}" data-sub="${k.id}" aria-pressed="${on}" aria-label="${esc(`${on ? tr('Selected') : tr('Use')} ${tr(k.label)}`)}">${on ? ic('check', 12) : esc(tr('Use'))}</button>
        </div>
        ${palRow}
      </div>
    </article>`;
  }).join('');
  return `<div class="qs-cat-bar"><p class="qs-cat-note">${esc(tr(cat.note || ''))}</p>${aiPill}</div>
    <div class="qs-grid-scroll"><div class="qs-grid">${cards}</div></div>`;
}
function qsAddPanelHTML(form, c, activeTab = 'ui') {
  const tr = typeof linesT === 'function' ? linesT : v => v;
  const tab = QS_MAKE_ORDER.includes(activeTab) ? activeTab : (QS_MAKE_ORDER[0] || 'ui');
  const showCanvas = typeof can !== 'function' || can('canvas');
  const showMeet = meetcueHere();
  const mcOpen = c.panel === 'meetcue';
  const attachBtns = [
    `<button type="button" class="qs-attach-btn" data-act="qs-add-attach">${ic('clip', 14)}<span>${esc(tr('Images or files'))}</span></button>`,
    showCanvas ? `<button type="button" class="qs-attach-btn" data-act="qs-add-canvas">${ic('scribble', 14)}<span>${esc(tr('New canvas'))}</span></button>` : '',
    showMeet ? `<button type="button" class="qs-attach-btn${mcOpen ? ' is-on' : ''}" data-act="qs-add-meetcue" aria-pressed="${mcOpen}">${ic('meetcue', 14)}<span>${esc(tr('Meeting from MeetCue'))}</span></button>` : '',
  ].filter(Boolean).join('');
  const attachBar = `<div class="qs-attach-bar" role="group" aria-label="${esc(tr('Attach'))}"><span class="qs-attach-label">${esc(tr('Attach'))}</span>${attachBtns}</div>`;
  if (mcOpen && showMeet) {
    return `${attachBar}<div class="qs-add-mc">${mcBoxHTML(form)}</div>`;
  }
  const tabs = QS_MAKE_ORDER.map(id => {
    const m = MAKES[id], cur = tab === id, picked = c.flags.make?.kind === id;
    const cnt = m.kinds.filter(k => k.id !== 'auto').length;
    return `<button type="button" class="qs-tab" role="tab" aria-selected="${cur}" data-act="qs-add-tab" data-tab="${id}">${ic(m.icon, 14)}<span>${esc(tr(m.label))}</span><span class="qs-tab-cnt">${cnt}</span>${picked ? '<span class="qs-tab-dot" aria-hidden="true"></span>' : ''}</button>`;
  }).join('');
  return `${attachBar}
    <div class="qs-tabs-wrap" role="tablist" aria-label="${esc(tr('Create with template'))}">${tabs}</div>
    <div class="qs-cat-body" id="qsCatBody" role="tabpanel" aria-label="${esc(tr(MAKES[tab]?.label || ''))}">${qsAddCatBodyHTML(form, c, tab)}</div>`;
}
function makePanelHTML(form, c) {
  if (isQuickAddForm(form)) return qsMakeActiveHTML(form, c);
  const m = c.flags.make;
  if (m) {
    const kinds = MAKES[m.kind].kinds, cur = makeKind(m.kind, m.sub);
    const isRich = hasPalettes(m.kind);
    const eyeAct = m.kind === 'slides' ? 'slide-preview' : m.kind === 'ui' ? 'ui-preview' : 'qs-preview-kind';
    const browseAct = m.kind === 'slides' ? 'slide-browse' : 'ui-browse';
    const items = kinds.map(k => {
      const on = k.id === cur.id;
      const btn = `<button type="button" class="cmp-kind ${on ? 'on' : ''}" role="radio" aria-checked="${on}" data-act="make-kind" data-sub="${k.id}"><span class="cmp-kind-pic">${makePic(m.kind, k.id)}</span><span>${esc(k.label)}</span></button>`;
      if (k.id === 'auto' || (!isRich && !hasShowcase(m.kind, k.id))) return btn;
      return `<div class="cmp-kind-slot">${btn}<button type="button" class="cmp-kind-eye" data-act="${eyeAct}"${eyeAct === 'qs-preview-kind' ? ` data-kind="${m.kind}"` : ''} data-sub="${k.id}" title="Preview ${esc(k.label)}" aria-label="Preview ${esc(k.label)}">${ic('eye', 13)}</button></div>`;
    }).join('');
    if (isRich) {
      const browse = `<button type="button" class="cmp-make-browse" data-act="${browseAct}" title="Browse live templates" aria-label="Browse live templates">${ic('eye', 14)}<span>Browse</span></button>`;
      const pals = cur.id !== 'auto' ? makePalettes(m.kind, cur.id) : [];
      const activePal = pals.length ? makePalette(m.kind, cur.id, m.color) : null;
      const colorBar = pals.length ? `<div class="cmp-ui-colors" role="radiogroup" aria-label="Color palette"><span class="cmp-ui-colors-lbl">Color</span>${pals.map(p => {
        const on = activePal?.id === p.id;
        return `<button type="button" class="cmp-color-btn${on ? ' on' : ''}" role="radio" aria-checked="${on}" data-act="make-color" data-color="${p.id}" title="${esc(p.label)}"><span class="cmp-swatch" aria-hidden="true"><i style="background:${p.swatches[0]}"></i><i style="background:${p.swatches[3]}"></i></span><span>${esc(p.label)}</span></button>`;
      }).join('')}</div>` : '';
      return `<div class="cmp-make-row"><div class="cmp-kinds is-${m.kind}" role="radiogroup" aria-label="${esc(MAKES[m.kind].label)}">${items}</div><div class="cmp-make-end">${closeX(`Clear ${MAKES[m.kind].label}`)}${browse}</div></div>${colorBar}`;
    }
    return `<div class="cmp-kinds" role="radiogroup" aria-label="${esc(MAKES[m.kind].label)}">${items}${closeX(`Clear ${MAKES[m.kind].label}`)}</div>`;
  }
  if (c.panel === 'pick') {
    const all = [...MAKE_ORDER.map(k => [k, MAKES[k].label, 'make-chip']), ...(meetcueHere() ? [['meetcue', 'MeetCue', 'make-meetcue']] : [])];
    return `<div class="cmp-kinds is-pick" aria-label="What to make">${all.map(([k, label, act]) => `<button type="button" class="cmp-kind" data-act="${act}" data-kind="${k}"><span class="cmp-kind-pic">${makePic(k, MAKE_FRONT[k])}</span><span>${esc(label)}</span></button>`).join('')}${closeX('Close', 'make-close')}</div>`;
  }
  if (c.panel === 'meetcue') return mcBoxHTML(form);
  return '';
}
// Grey text that asks a question, with an example Tab puts in.
function makeHint(c) {
  const m = c.flags.make; if (!m) return '';
  const k = makeKind(m.kind, m.sub), ph = k.ph || MAKES[m.kind].ph, ex = k.ex || MAKES[m.kind].ex;
  return `${ph} e.g. ${ex}`;
}
function makeGivesHTML(form, c) {
  if (isQuickAddForm(form)) return '';
  const m = c.flags.make;
  if (!m || c.files.length || c.text.trim()) return '';
  const acts = { attach:'cmp-attach', sketch:'cmp-draw', meeting:'cmp-meeting', photo:'cmp-attach', sheet:'cmp-attach', paste:'make-paste', browse:m.kind === 'slides' ? 'slide-browse' : 'ui-browse' };
  return MAKES[m.kind].gives.map(([give, icon, label]) => `<button type="button" class="cmp-give" data-act="${acts[give]}" data-give="${give}">${ic(icon, 15)}<span>${esc(label)}</span></button>`).join('');
}
// Called by syncComposer each time the box changes.
function renderMake(form, c) {
  if (!chipsHere(form)) return;
  const key = form.dataset.comp, ta = $('.cmp-input', form);
  const set = (el, html) => { if (el && el.dataset.sig !== html) { el.dataset.sig = html; el.innerHTML = html; } if (el) el.hidden = !html; };
  set($(`#chips-${key}`, form), chipsInBar(form) ? makeChipsHTML(form, c) : '');
  set($(`#make-${key}`, form), makePanelHTML(form, c));
  set($(`#gives-${key}`, form), makeGivesHTML(form, c));
  form.classList.toggle('is-making', Boolean(c.flags.make));
  form.dataset.ph ||= ta.placeholder;
  const ph = makeHint(c) || form.dataset.ph;
  if (ta.placeholder !== ph) { ta.placeholder = ph; ta.setAttribute('aria-label', ph); }
  if (isQuickAddForm(form) && typeof qsRefreshAddPanel === 'function') qsRefreshAddPanel(form);
  fitBar(form);
  barWatch?.observe(form);
}
// The bar is always one row (PE-519: "two lines are not acceptable"). When it does not all fit, it gives up room one step
// at a time, least useful first, and stops at the first step that fits (make.css):
//   no-keys       the ↵ on Send and the branch's arrow go
//   short-branch  a long branch name gives up letters from its start, only as many as it must, keeping its end
//                 (main and other short names stay whole)
//   icon-chips    the kinds keep only their pictures; the chosen one keeps its word too
//   icon-send     Send to AI is the round arrow, still with its own arrow for Save as note
//   fold-chips    the kinds go inside +; the chosen one stays in the bar
//   icon-branch   the branch is its sign only, its name in the tooltip and the menu
// Only the box's width and what is in the bar change the answer, so a key press that changes neither measures nothing.
const FIT_STEPS = ['no-keys', 'short-branch', 'icon-chips', 'icon-send', 'icon-branch'];
// The Orchestrator's bar has no branch; its agent name and Start words give way instead (orchestrator.css, PE-649).
const ORCH_FIT_STEPS = ['short-agent', 'tight-agent', 'icon-agent', 'icon-send'];
const barWatch = typeof ResizeObserver === 'function' ? new ResizeObserver(seen => seen.forEach(e => fitBar(e.target))) : null;
function fitBar(form) {
  const bar = $('.cmp-bar', form); if (!bar || !bar.clientWidth) return;
  const sig = `${bar.clientWidth}|${[...bar.querySelectorAll('[data-sig]')].map(el => `${el.hidden ? '' : el.dataset.sig}`).join('|')}`;
  if (bar.dataset.fit === sig) return;
  const rectOf = el => typeof pageRect === 'function' ? pageRect(el) : el.getBoundingClientRect();
  const edge = rectOf(bar).right - (parseFloat(getComputedStyle(bar).paddingRight) || 0) + .5;
  const over = () => Math.max(0, ...[...bar.children].map(el => rectOf(el).right - edge));
  const fits = () => over() === 0;
  // From short-branch on, a long name's start is cut by just what is missing; its min-width keeps seven letters.
  const steps = form.dataset.on === 'orchestrator' ? ORCH_FIT_STEPS : FIT_STEPS;
  const head = $('.bb-head', bar), cut = steps.indexOf('short-branch');
  let n = 0;
  const use = k => {
    steps.forEach((step, i) => bar.classList.toggle(step, i < k));
    if (!head) return;
    head.style.maxWidth = '';
    const missing = k > cut ? over() : 0;
    if (missing) head.style.maxWidth = `${Math.max(0, head.scrollWidth - Math.ceil(missing))}px`;
  };
  for (use(0); n < steps.length && !fits(); ) use(++n);
  bar.dataset.fit = sig;
  if (typeof orchFitAgent === 'function') orchFitAgent(bar);
}
const barFolded = form => Boolean($('.cmp-bar', form)?.classList.contains('fold-chips'));
document.fonts?.ready.then(() => $$('.composer').forEach(form => { const bar = $('.cmp-bar', form); if (bar) delete bar.dataset.fit; fitBar(form); }));
const liveBox = key => $$('.composer').find(x => x.dataset.comp === key);
function redrawBox(key, { focus = true } = {}) {
  const form = liveBox(key); if (!form) return;
  syncComposer(form);
  if (focus) $('.cmp-input', form).focus();
}
function chooseMake(form, kind, sub, color) {
  const key = form.dataset.comp, c = makeBox(form);
  if (!makeOffered(kind)) return;
  const resolved = makeKind(kind, sub).id;
  const next = { kind, sub:resolved };
  if (hasPalettes(kind) && resolved !== 'auto') {
    const pal = makePalette(kind, resolved, color);
    if (pal) {
      next.color = pal.id;
      QS_CARD_COLOR[qsColorKey(kind, resolved)] = pal.id;
    }
  }
  c.flags.make = next;
  c.panel = null;
  if (typeof closeMenu === 'function') closeMenu();
  redrawBox(key);
  if (hasPalettes(kind)) liveBox(key)?.querySelector(`.cmp-kinds.is-${kind} .cmp-kind.on`)?.scrollIntoView?.({ block:'nearest', inline:'nearest' });
}
function clearMake(form) {
  if (!form) return;
  const c = makeBox(form);
  delete c.flags.make; c.panel = null;
  redrawBox(form.dataset.comp);
}
ACT['make-chip'] = el => {
  const form = makeFormOf(el); if (!form) return;
  const c = makeBox(form), kind = el.dataset.kind;
  if (c.flags.make?.kind === kind && !el.closest('.cmp-kinds')) clearMake(form); else chooseMake(form, kind);
};
ACT['make-kind'] = el => {
  const form = makeFormOf(el); if (!form) return;
  const c = makeBox(form);
  if (c.flags.make) chooseMake(form, c.flags.make.kind, el.dataset.sub, el.dataset.sub === c.flags.make.sub ? c.flags.make.color : '');
};
ACT['make-color'] = el => {
  const form = makeFormOf(el); if (!form) return;
  const c = makeBox(form);
  if (c.flags.make && hasPalettes(c.flags.make.kind) && c.flags.make.sub !== 'auto') chooseMake(form, c.flags.make.kind, c.flags.make.sub, el.dataset.color);
};
ACT['make-close'] = el => clearMake(makeFormOf(el));

// Quick Start + panel actions: pick template, switch card color dot, or open active tab.
ACT['qs-card-color'] = el => {
  const form = makeFormOf(el), kind = el.dataset.kind || el.closest('.qs-card')?.dataset.cardKind || 'ui', sub = el.dataset.sub, color = el.dataset.color;
  const pal = makePalette(kind, sub, color);
  if (!pal) return;
  QS_CARD_COLOR[qsColorKey(kind, sub)] = pal.id;
  const card = el.closest('.qs-card');
  if (card) {
    card.querySelectorAll('[data-act="qs-card-color"]').forEach(btn => {
      const on = btn.dataset.color === pal.id;
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-pressed', String(on));
    });
    const nameEl = card.querySelector('.qs-card-pal-name');
    if (nameEl) nameEl.textContent = pal.label;
    const thumb = card.querySelector('.qs-card-thumb');
    if (thumb) thumb.dataset.color = pal.id;
  }
  if (form) {
    const c = makeBox(form);
    if (c.flags.make?.kind === kind && c.flags.make.sub === sub) {
      c.flags.make = { kind, sub, color:pal.id };
      syncComposer(form);
    }
  }
};
ACT['qs-pick-make'] = el => {
  const form = makeFormOf(el); if (!form) return;
  const kind = el.dataset.kind, sub = el.dataset.sub;
  const c = makeBox(form);
  const color = hasPalettes(kind) && sub !== 'auto' ? qsCardColor(c, kind, sub) : '';
  const same = c.flags.make && c.flags.make.kind === kind && c.flags.make.sub === sub
    && (!hasPalettes(kind) || sub === 'auto' || !color || c.flags.make.color === color);
  if (same && el.classList.contains('qs-ai-pill')) clearMake(form);
  else if (!same) chooseMake(form, kind, sub, color);
  if (typeof qsSetAddOpen === 'function') qsSetAddOpen(false, { focus:true });
  else $('.cmp-input', form)?.focus();
};
ACT['qs-open-make-tab'] = el => {
  const tab = el.dataset.tab;
  if (typeof qsSetAddOpen === 'function') qsSetAddOpen(true, { tab, focus:false });
};
ACT['qs-mc-close'] = el => {
  const form = makeFormOf(el); if (!form) return;
  const c = makeBox(form);
  c.panel = null;
  if (typeof qsRefreshAddPanel === 'function') qsRefreshAddPanel(form, { force:true });
  else redrawBox(form.dataset.comp);
};

// ---------- Interactive UI Design Template Gallery (#lightbox, below top bar) ----------
const UI_GALLERY_LIST = () => MAKES.ui.kinds.filter(k => k.id !== 'auto');
let uiGal = null;
let slideGal = null;
function uiGallerySyncUse(b) {
  if (!b || !uiGal) return;
  const tr = typeof linesT === 'function' ? linesT : v => v;
  const form = liveBox(uiGal.formKey), mk = form ? makeBox(form)?.flags?.make : null;
  const pal = uiPalette(uiGal.sub, uiGal.color);
  const picked = Boolean(mk && mk.kind === 'ui' && mk.sub === uiGal.sub && (!pal || !mk.color || mk.color === pal.id));
  const btn = b.querySelector('[data-act="ui-gal-use"]');
  if (btn) btn.innerHTML = `${picked ? `${ic('check', 14)} ` : ''}${esc(tr(picked ? 'Selected' : 'Use template'))}`;
}
function renderUiGallery() {
  const b = $('#lightbox');
  if (!b || !uiGal) return;
  const list = UI_GALLERY_LIST();
  const cur = list.find(k => k.id === uiGal.sub) || list[0];
  if (!cur) return;
  uiGal.sub = cur.id;
  const pals = uiPalettes(cur.id);
  const pal = uiPalette(cur.id, uiGal.color);
  uiGal.color = pal?.id || '';
  if (pal) QS_CARD_COLOR[qsColorKey('ui', cur.id)] = pal.id;
  const idx = list.indexOf(cur);
  const vp = uiGal.vp === 'tablet' ? 'tablet' : 'desktop';
  const tr = typeof linesT === 'function' ? linesT : v => v;
  const form = liveBox(uiGal.formKey), mk = form ? makeBox(form)?.flags?.make : null;
  const picked = Boolean(mk && mk.kind === 'ui' && mk.sub === cur.id && (!pal || !mk.color || mk.color === pal.id));
  const frameSrc = `${UI_TEMPLATE_HTML(cur.id)}${pal ? `?palette=${encodeURIComponent(pal.id)}` : ''}`;
  const prevRail = b.querySelector('.uit-rail');
  const railScroll = prevRail ? { top:prevRail.scrollTop, left:prevRail.scrollLeft } : null;
  const frameBg = pal?.swatches?.[0] ? ` style="background:${esc(pal.swatches[0])}"` : '';
  b.innerHTML = `<div class="uit-modal" role="dialog" aria-modal="true" aria-label="${esc(tr('UI Design templates'))}">
    <header class="uit-head">
      <div class="uit-title">
        <span class="uit-cat">${ic('ui', 13)}<span>${esc(tr('UI Design'))}</span></span>
        <strong>${esc(tr(cur.label))}</strong>
        ${cur.usage ? `<span class="uit-refs">${esc(cur.usage)}</span>` : ''}
        <span class="uit-count">${idx + 1} / ${list.length}</span>
      </div>
      <div class="uit-actions">
        <span class="uit-live-badge" title="${esc(tr('Interactive HTML preview — click and scroll inside'))}"><i aria-hidden="true"></i><span>${esc(tr('Live HTML'))}</span></span>
        <div class="uit-vp" role="group" aria-label="${esc(tr('Viewport width'))}">
          <button type="button" class="uit-vp-btn${vp === 'desktop' ? ' on' : ''}" data-act="ui-gal-vp" data-vp="desktop" aria-pressed="${vp === 'desktop'}">${esc(tr('Desktop'))}</button>
          <button type="button" class="uit-vp-btn${vp === 'tablet' ? ' on' : ''}" data-act="ui-gal-vp" data-vp="tablet" aria-pressed="${vp === 'tablet'}">${esc(tr('Tablet'))}</button>
        </div>
        <button type="button" class="icon-btn" data-act="ui-gal-step" data-d="-1" title="${esc(tr('Previous template'))}" aria-label="${esc(tr('Previous template'))}">${ic('left', 16)}</button>
        <button type="button" class="icon-btn" data-act="ui-gal-step" data-d="1" title="${esc(tr('Next template'))}" aria-label="${esc(tr('Next template'))}">${ic('right', 16)}</button>
        <button type="button" class="btn sm primary" data-act="ui-gal-use">${picked ? `${ic('check', 14)} ` : ''}${esc(tr(picked ? 'Selected' : 'Use template'))}</button>
        <button type="button" class="icon-btn" data-act="lb-close" title="${esc(tr('Close'))}" aria-label="${esc(tr('Close'))}">${ic('x', 16)}</button>
      </div>
    </header>
    <div class="uit-body">
      <nav class="uit-rail" aria-label="${esc(tr('UI Design templates'))}">
        ${list.map(k => `<button type="button" class="uit-item${k.id === cur.id ? ' on' : ''}" data-act="ui-gal-pick" data-sub="${k.id}" aria-current="${k.id === cur.id ? 'true' : 'false'}"><span class="uit-thumb"><img src="${UI_TEMPLATE_ART(k.id)}" alt="" loading="lazy"></span><span class="uit-item-meta"><strong>${esc(tr(k.label))}</strong>${k.usage ? `<small>${esc(k.usage)}</small>` : ''}<span class="uit-dots" aria-hidden="true">${(k.palettes || []).map(p => `<i style="background:${p.swatches[3]}"></i>`).join('')}</span></span></button>`).join('')}
      </nav>
      <div class="uit-main">
        ${pals.length ? `<div class="uit-palettes" role="radiogroup" aria-label="${esc(tr('Color palette'))}"><span class="uit-pal-lbl">${esc(tr('Color palette'))}</span>${pals.map(p => {
          const on = pal?.id === p.id;
          return `<button type="button" class="uit-pal-btn${on ? ' on' : ''}" role="radio" aria-checked="${on}" data-act="ui-gal-color" data-color="${p.id}"><span class="uit-pal-sw" aria-hidden="true"><i style="background:${p.swatches[0]}"></i><i style="background:${p.swatches[1]}"></i><i style="background:${p.swatches[3]}"></i></span><span>${esc(p.label)}</span></button>`;
        }).join('')}</div>` : ''}
        <div class="uit-stage${vp === 'tablet' ? ' is-tablet' : ''}">
          <iframe class="uit-frame" src="${frameSrc}" sandbox="allow-scripts" title="${esc(cur.label)} live preview"${frameBg}></iframe>
        </div>
      </div>
    </div>
  </div>`;
  b.hidden = false;
  const rail = b.querySelector('.uit-rail');
  if (rail && railScroll) { rail.scrollTop = railScroll.top; rail.scrollLeft = railScroll.left; }
  b.querySelector('.uit-item.on')?.scrollIntoView?.({ block:'nearest', inline:'nearest' });
}
function openUiTemplateGallery(form, initialSub, from, initialColor = '') {
  const b = $('#lightbox');
  if (!b || !form) return;
  const list = UI_GALLERY_LIST();
  const c = makeBox(form);
  const fallback = c.flags.make?.kind === 'ui' && c.flags.make.sub !== 'auto' ? c.flags.make.sub : list[0]?.id || 'precision-saas';
  const sub = list.some(k => k.id === initialSub) ? initialSub : fallback;
  const color = initialColor || (c.flags.make?.kind === 'ui' && c.flags.make.sub === sub ? (c.flags.make.color || '') : (QS_CARD_COLOR[qsColorKey('ui', sub)] || ''));
  mkLb = null;
  slideGal = null;
  uiGal = { formKey:form.dataset.comp, sub, color:uiPalette(sub, color)?.id || '', vp:'desktop', from };
  renderUiGallery();
  b.addEventListener('penecho-lightbox-closed', () => {
    const back = uiGal?.from;
    uiGal = null;
    if (back?.isConnected) back.focus({ preventScroll:true });
  }, { once:true });
  b.querySelector('[data-act="ui-gal-use"]')?.focus({ preventScroll:true });
}
ACT['ui-preview'] = el => openUiTemplateGallery(makeFormOf(el), el.dataset.sub, el, el.dataset.color || '');
ACT['ui-browse'] = el => openUiTemplateGallery(makeFormOf(el), '', el);
ACT['ui-gal-pick'] = el => { if (!uiGal) return; uiGal.sub = el.dataset.sub; uiGal.color = uiPalette(uiGal.sub, QS_CARD_COLOR[qsColorKey('ui', uiGal.sub)] || '')?.id || ''; renderUiGallery(); };
ACT['ui-gal-color'] = el => {
  if (!uiGal) return;
  const pal = uiPalette(uiGal.sub, el.dataset.color);
  if (!pal) return;
  uiGal.color = pal.id;
  QS_CARD_COLOR[qsColorKey('ui', uiGal.sub)] = pal.id;
  const b = $('#lightbox'), frame = b?.querySelector('.uit-frame');
  if (!b) return;
  b.querySelectorAll('.uit-pal-btn').forEach(btn => {
    const on = btn.dataset.color === pal.id;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-checked', String(on));
  });
  if (frame && pal.swatches?.[0]) frame.style.background = pal.swatches[0];
  try { frame?.contentWindow?.postMessage({ type:'penecho-ui-palette', palette:pal.id }, '*'); } catch {}
  uiGallerySyncUse(b);
};
ACT['ui-gal-vp'] = el => {
  if (!uiGal) return;
  uiGal.vp = el.dataset.vp === 'tablet' ? 'tablet' : 'desktop';
  const b = $('#lightbox'), stage = b?.querySelector('.uit-stage');
  if (!stage) { renderUiGallery(); return; }
  stage.classList.toggle('is-tablet', uiGal.vp === 'tablet');
  b.querySelectorAll('.uit-vp-btn').forEach(btn => {
    const on = btn.dataset.vp === uiGal.vp;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', String(on));
  });
};
ACT['ui-gal-step'] = el => {
  if (!uiGal) return;
  const list = UI_GALLERY_LIST(), i = list.findIndex(k => k.id === uiGal.sub);
  const d = Number(el.dataset.d) || 1;
  uiGal.sub = list[(i + d + list.length) % list.length].id;
  uiGal.color = uiPalette(uiGal.sub, QS_CARD_COLOR[qsColorKey('ui', uiGal.sub)] || '')?.id || '';
  renderUiGallery();
};
ACT['ui-gal-use'] = () => {
  if (!uiGal) return;
  const { formKey, sub, color } = uiGal;
  uiGal.from = null;
  closeLightbox();
  const form = liveBox(formKey);
  if (form) {
    chooseMake(form, 'ui', sub, color);
    if (isQuickAddForm(form) && typeof qsSetAddOpen === 'function') qsSetAddOpen(false, { focus:true });
  }
};

// ---------- Interactive 5-Slide PPT Template Gallery (#lightbox, below top bar) ----------
const SLIDE_GALLERY_LIST = () => MAKES.slides.kinds.filter(k => k.id !== 'auto');
function slideGallerySyncUse(b) {
  if (!b || !slideGal) return;
  const tr = typeof linesT === 'function' ? linesT : v => v;
  const form = liveBox(slideGal.formKey), mk = form ? makeBox(form)?.flags?.make : null;
  const pal = slidePalette(slideGal.sub, slideGal.color);
  const picked = Boolean(mk && mk.kind === 'slides' && mk.sub === slideGal.sub && (!pal || !mk.color || mk.color === pal.id));
  const btn = b.querySelector('[data-act="slide-gal-use"]');
  if (btn) btn.innerHTML = `${picked ? `${ic('check', 14)} ` : ''}${esc(tr(picked ? 'Selected' : 'Use template'))}`;
}
function slideGallerySyncPage(b, page) {
  if (!b || !slideGal) return;
  slideGal.slide = Math.max(1, Math.min(5, Number(page) || 1));
  b.querySelectorAll('[data-act="slide-gal-go"]').forEach(btn => {
    const on = Number(btn.dataset.slide) === slideGal.slide;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', String(on));
  });
  const count = b.querySelector('.sg-page-count');
  if (count) count.textContent = `${slideGal.slide} / 5`;
  b.querySelector('[data-act="slide-gal-go"].on')?.scrollIntoView?.({ block:'nearest', inline:'nearest' });
}
function renderSlideGallery() {
  const b = $('#lightbox');
  if (!b || !slideGal) return;
  const list = SLIDE_GALLERY_LIST();
  const cur = list.find(k => k.id === slideGal.sub) || list[0];
  if (!cur) return;
  slideGal.sub = cur.id;
  const pals = slidePalettes(cur.id);
  const pal = slidePalette(cur.id, slideGal.color);
  slideGal.color = pal?.id || '';
  if (pal) QS_CARD_COLOR[qsColorKey('slides', cur.id)] = pal.id;
  const slideNum = Math.max(1, Math.min(5, Number(slideGal.slide) || 1));
  slideGal.slide = slideNum;
  const slideNames = Array.isArray(cur.slides) && cur.slides.length === 5
    ? cur.slides
    : ['Cover', 'Visual', 'Narrative', 'Visual + Text', 'Framework'];
  const idx = list.indexOf(cur);
  const tr = typeof linesT === 'function' ? linesT : v => v;
  const form = liveBox(slideGal.formKey), mk = form ? makeBox(form)?.flags?.make : null;
  const picked = Boolean(mk && mk.kind === 'slides' && mk.sub === cur.id && (!pal || !mk.color || mk.color === pal.id));
  const frameSrc = `${SLIDE_HTML(cur.id)}?embed=1&slide=${slideNum}${pal ? `&palette=${encodeURIComponent(pal.id)}` : ''}`;
  const prevRail = b.querySelector('.uit-rail');
  const railScroll = prevRail ? { top:prevRail.scrollTop, left:prevRail.scrollLeft } : null;
  const frameBg = pal?.swatches?.[0] ? ` style="background:${esc(pal.swatches[0])}"` : '';
  b.innerHTML = `<div class="uit-modal is-slides" role="dialog" aria-modal="true" aria-label="${esc(tr('Slide templates'))}">
    <header class="uit-head">
      <div class="uit-title">
        <span class="uit-cat">${ic('slides', 13)}<span>${esc(tr('Slides'))}</span></span>
        <strong>${esc(tr(cur.label))}</strong>
        ${cur.usage ? `<span class="uit-refs">${esc(cur.usage)}</span>` : ''}
        <span class="uit-count">${idx + 1} / ${list.length}</span>
      </div>
      <div class="uit-actions">
        <span class="uit-live-badge" title="${esc(tr('5-slide interactive 16:9 deck preview'))}"><i aria-hidden="true"></i><span>${esc(tr('5 slides · 16:9'))}</span></span>
        <button type="button" class="icon-btn" data-act="slide-gal-step" data-d="-1" title="${esc(tr('Previous template'))}" aria-label="${esc(tr('Previous template'))}">${ic('left', 16)}</button>
        <button type="button" class="icon-btn" data-act="slide-gal-step" data-d="1" title="${esc(tr('Next template'))}" aria-label="${esc(tr('Next template'))}">${ic('right', 16)}</button>
        <button type="button" class="btn sm primary" data-act="slide-gal-use">${picked ? `${ic('check', 14)} ` : ''}${esc(tr(picked ? 'Selected' : 'Use template'))}</button>
        <button type="button" class="icon-btn" data-act="lb-close" title="${esc(tr('Close'))}" aria-label="${esc(tr('Close'))}">${ic('x', 16)}</button>
      </div>
    </header>
    <div class="uit-body">
      <nav class="uit-rail" aria-label="${esc(tr('Slide templates'))}">
        ${list.map(k => `<button type="button" class="uit-item${k.id === cur.id ? ' on' : ''}" data-act="slide-gal-pick" data-sub="${k.id}" aria-current="${k.id === cur.id ? 'true' : 'false'}"><span class="uit-thumb"><img src="${SLIDE_ART(k.id)}" alt="" loading="lazy"></span><span class="uit-item-meta"><strong>${esc(tr(k.label))}</strong>${k.usage ? `<small>${esc(k.usage)}</small>` : ''}<span class="uit-dots" aria-hidden="true">${(k.palettes || []).map(p => `<i style="background:${p.swatches[3]}"></i>`).join('')}</span></span></button>`).join('')}
      </nav>
      <div class="uit-main">
        ${pals.length ? `<div class="uit-palettes" role="radiogroup" aria-label="${esc(tr('Color palette'))}"><span class="uit-pal-lbl">${esc(tr('Color palette'))}</span>${pals.map(p => {
          const on = pal?.id === p.id;
          return `<button type="button" class="uit-pal-btn${on ? ' on' : ''}" role="radio" aria-checked="${on}" data-act="slide-gal-color" data-color="${p.id}"><span class="uit-pal-sw" aria-hidden="true"><i style="background:${p.swatches[0]}"></i><i style="background:${p.swatches[1]}"></i><i style="background:${p.swatches[3]}"></i></span><span>${esc(p.label)}</span></button>`;
        }).join('')}</div>` : ''}
        <div class="uit-stage is-slide-stage">
          <iframe class="uit-frame slide-gal-frame" src="${frameSrc}" sandbox="allow-scripts" title="${esc(cur.label)} 5-slide preview"${frameBg}></iframe>
        </div>
        <div class="sg-pages" role="group" aria-label="${esc(tr('Deck pages'))}">
          <button type="button" class="sg-arrow" data-act="slide-gal-page" data-d="-1" title="${esc(tr('Previous slide'))}" aria-label="${esc(tr('Previous slide'))}">${ic('left', 14)}</button>
          <div class="sg-pills">
            ${slideNames.map((label, i) => {
              const n = i + 1, on = n === slideNum;
              return `<button type="button" class="sg-pill${on ? ' on' : ''}" data-act="slide-gal-go" data-slide="${n}" aria-pressed="${on}"><b>${n}</b><span>${esc(label)}</span></button>`;
            }).join('')}
          </div>
          <span class="sg-page-count">${slideNum} / 5</span>
          <button type="button" class="sg-arrow" data-act="slide-gal-page" data-d="1" title="${esc(tr('Next slide'))}" aria-label="${esc(tr('Next slide'))}">${ic('right', 14)}</button>
        </div>
      </div>
    </div>
  </div>`;
  b.hidden = false;
  const rail = b.querySelector('.uit-rail');
  if (rail && railScroll) { rail.scrollTop = railScroll.top; rail.scrollLeft = railScroll.left; }
  b.querySelector('.uit-item.on')?.scrollIntoView?.({ block:'nearest', inline:'nearest' });
}
function openSlideTemplateGallery(form, initialSub, from, initialColor = '') {
  const b = $('#lightbox');
  if (!b || !form) return;
  const list = SLIDE_GALLERY_LIST();
  const c = makeBox(form);
  const fallback = c.flags.make?.kind === 'slides' && c.flags.make.sub !== 'auto' ? c.flags.make.sub : list[0]?.id || 'investor';
  const sub = list.some(k => k.id === initialSub) ? initialSub : fallback;
  const color = initialColor || (c.flags.make?.kind === 'slides' && c.flags.make.sub === sub ? (c.flags.make.color || '') : (QS_CARD_COLOR[qsColorKey('slides', sub)] || ''));
  mkLb = null;
  uiGal = null;
  slideGal = { formKey:form.dataset.comp, sub, color:slidePalette(sub, color)?.id || '', slide:1, from };
  renderSlideGallery();
  b.addEventListener('penecho-lightbox-closed', () => {
    const back = slideGal?.from;
    slideGal = null;
    if (back?.isConnected) back.focus({ preventScroll:true });
  }, { once:true });
  b.querySelector('[data-act="slide-gal-use"]')?.focus({ preventScroll:true });
}
ACT['slide-preview'] = el => openSlideTemplateGallery(makeFormOf(el), el.dataset.sub, el, el.dataset.color || '');
ACT['slide-browse'] = el => openSlideTemplateGallery(makeFormOf(el), '', el);
ACT['slide-gal-pick'] = el => { if (!slideGal) return; slideGal.sub = el.dataset.sub; slideGal.color = slidePalette(slideGal.sub, QS_CARD_COLOR[qsColorKey('slides', slideGal.sub)] || '')?.id || ''; slideGal.slide = 1; renderSlideGallery(); };
ACT['slide-gal-color'] = el => {
  if (!slideGal) return;
  const pal = slidePalette(slideGal.sub, el.dataset.color);
  if (!pal) return;
  slideGal.color = pal.id;
  QS_CARD_COLOR[qsColorKey('slides', slideGal.sub)] = pal.id;
  const b = $('#lightbox'), frame = b?.querySelector('.slide-gal-frame');
  if (!b) return;
  b.querySelectorAll('.uit-pal-btn').forEach(btn => {
    const on = btn.dataset.color === pal.id;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-checked', String(on));
  });
  if (frame && pal.swatches?.[0]) frame.style.background = pal.swatches[0];
  try { frame?.contentWindow?.postMessage({ type:'penecho-slide-palette', palette:pal.id }, '*'); } catch {}
  slideGallerySyncUse(b);
};
ACT['slide-gal-go'] = el => {
  if (!slideGal) return;
  const n = Math.max(1, Math.min(5, Number(el.dataset.slide) || 1));
  const b = $('#lightbox'), frame = b?.querySelector('.slide-gal-frame');
  slideGallerySyncPage(b, n);
  try { frame?.contentWindow?.postMessage({ type:'penecho-slide-go', slide:n }, '*'); } catch {}
};
ACT['slide-gal-page'] = el => {
  if (!slideGal) return;
  const d = Number(el.dataset.d) || 1;
  const next = ((slideGal.slide - 1 + d + 5) % 5) + 1;
  ACT['slide-gal-go']({ dataset:{ slide:String(next) } });
};
ACT['slide-gal-step'] = el => {
  if (!slideGal) return;
  const list = SLIDE_GALLERY_LIST(), i = list.findIndex(k => k.id === slideGal.sub);
  const d = Number(el.dataset.d) || 1;
  slideGal.sub = list[(i + d + list.length) % list.length].id;
  slideGal.color = slidePalette(slideGal.sub, QS_CARD_COLOR[qsColorKey('slides', slideGal.sub)] || '')?.id || '';
  slideGal.slide = 1;
  renderSlideGallery();
};
ACT['slide-gal-use'] = () => {
  if (!slideGal) return;
  const { formKey, sub, color } = slideGal;
  slideGal.from = null;
  closeLightbox();
  const form = liveBox(formKey);
  if (form) {
    chooseMake(form, 'slides', sub, color);
    if (isQuickAddForm(form) && typeof qsSetAddOpen === 'function') qsSetAddOpen(false, { focus:true });
  }
};

// ---------- Interactive Live Showcase Gallery for Diagram, Explorer & Note card (#lightbox, below top bar) ----------
let mkLb = null;
function renderMakeLightbox() {
  const b = $('#lightbox');
  if (!b || !mkLb) return;
  const cat = MAKES[mkLb.kind];
  if (!cat) return;
  const list = cat.kinds.filter(k => k.id !== 'auto');
  const idx = Math.max(0, list.findIndex(k => k.id === mkLb.sub));
  const cur = list[idx];
  if (!cur) return;
  mkLb.sub = cur.id;
  const tr = typeof linesT === 'function' ? linesT : v => v;
  const form = liveBox(mkLb.formKey), mk = form ? makeBox(form)?.flags?.make : null;
  const picked = Boolean(mk && mk.kind === mkLb.kind && mk.sub === cur.id);
  const prevRail = b.querySelector('.uit-rail');
  const railScroll = prevRail ? { top:prevRail.scrollTop, left:prevRail.scrollLeft } : null;
  const frameSrc = SHOWCASE_HTML(mkLb.kind, cur.id);
  b.innerHTML = `<div class="uit-modal qs-lb is-showcase" role="dialog" aria-modal="true" aria-labelledby="qsLbTitle">
    <header class="uit-head">
      <div class="uit-title">
        <span class="uit-cat">${ic(cat.icon, 13)}<span>${esc(tr(cat.label))}</span></span>
        <h2 class="uit-heading" id="qsLbTitle">${esc(tr(cur.label))}</h2>
        ${cur.sub ? `<span class="uit-refs">${esc(tr(cur.sub))}</span>` : ''}
        <span class="uit-count">${idx + 1} / ${list.length}</span>
      </div>
      <div class="uit-actions">
        <span class="uit-live-badge" title="${esc(tr('Interactive showcase — click and explore inside'))}"><i aria-hidden="true"></i><span>${esc(tr('Live showcase'))}</span></span>
        <button type="button" class="icon-btn" data-act="mk-lb-step" data-d="-1" title="${esc(tr('Previous template'))}" aria-label="${esc(tr('Previous template'))}">${ic('left', 16)}</button>
        <button type="button" class="icon-btn" data-act="mk-lb-step" data-d="1" title="${esc(tr('Next template'))}" aria-label="${esc(tr('Next template'))}">${ic('right', 16)}</button>
        <button type="button" class="btn sm primary" data-act="mk-lb-use">${picked ? `${ic('check', 14)} ` : ''}${esc(tr(picked ? 'Selected' : 'Use template'))}</button>
        <button type="button" class="icon-btn" data-act="lb-close" title="${esc(tr('Close'))}" aria-label="${esc(tr('Close'))}">${ic('x', 16)}</button>
      </div>
    </header>
    <div class="uit-body">
      <nav class="uit-rail" aria-label="${esc(tr(cat.label))}">
        ${list.map(k => `<button type="button" class="uit-item${k.id === cur.id ? ' on' : ''}" data-act="mk-lb-pick" data-sub="${k.id}" aria-current="${k.id === cur.id ? 'true' : 'false'}"><span class="uit-thumb"><img src="${SHOWCASE_ART(mkLb.kind, k.id)}" alt="" loading="lazy"></span><span class="uit-item-meta"><strong>${esc(tr(k.label))}</strong>${k.sub ? `<small>${esc(tr(k.sub))}</small>` : ''}</span></button>`).join('')}
      </nav>
      <div class="uit-main">
        <div class="uit-stage is-showcase-stage">
          <iframe class="uit-frame showcase-frame" src="${frameSrc}" sandbox="allow-scripts" title="${esc(cur.label)} live showcase"></iframe>
        </div>
        ${cur.desc ? `<footer class="sg-pages showcase-foot"><p class="showcase-desc">${esc(tr(cur.desc))}</p></footer>` : ''}
      </div>
    </div>
  </div>`;
  b.hidden = false;
  const rail = b.querySelector('.uit-rail');
  if (rail && railScroll) { rail.scrollTop = railScroll.top; rail.scrollLeft = railScroll.left; }
  b.querySelector('.uit-item.on')?.scrollIntoView?.({ block:'nearest', inline:'nearest' });
}
function openMakePreviewLightbox(form, kind, sub, from) {
  const b = $('#lightbox');
  if (!b || !form || !MAKES[kind]) return;
  if (kind === 'ui') { openUiTemplateGallery(form, sub, from); return; }
  if (kind === 'slides') { openSlideTemplateGallery(form, sub, from); return; }
  uiGal = null;
  slideGal = null;
  mkLb = { formKey:form.dataset.comp, kind, sub, from };
  renderMakeLightbox();
  b.addEventListener('penecho-lightbox-closed', () => {
    const back = mkLb?.from;
    mkLb = null;
    if (back?.isConnected) back.focus({ preventScroll:true });
  }, { once:true });
  b.querySelector('[data-act="mk-lb-use"]')?.focus({ preventScroll:true });
}
ACT['qs-preview-kind'] = el => openMakePreviewLightbox(makeFormOf(el), el.dataset.kind, el.dataset.sub, el);
ACT['mk-lb-pick'] = el => { if (!mkLb) return; mkLb.sub = el.dataset.sub; renderMakeLightbox(); };
ACT['mk-lb-step'] = el => {
  if (!mkLb) return;
  const list = MAKES[mkLb.kind]?.kinds.filter(k => k.id !== 'auto') || [];
  if (!list.length) return;
  const i = list.findIndex(k => k.id === mkLb.sub), d = Number(el.dataset.d) || 1;
  mkLb.sub = list[(i + d + list.length) % list.length].id;
  renderMakeLightbox();
};
ACT['mk-lb-use'] = () => {
  if (!mkLb) return;
  const { formKey, kind, sub } = mkLb;
  mkLb.from = null;
  closeLightbox();
  const form = liveBox(formKey);
  if (form) {
    chooseMake(form, kind, sub);
    if (isQuickAddForm(form) && typeof qsSetAddOpen === 'function') qsSetAddOpen(false, { focus:true });
  }
};
if (typeof document !== 'undefined') {
  document.addEventListener('keydown', e => {
    if ($('#lightbox')?.hidden || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    if (uiGal && $('#lightbox > .uit-modal:not(.is-slides):not(.is-showcase)')) {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); ACT['ui-gal-step']({ dataset:{ d:'-1' } }); }
      else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); ACT['ui-gal-step']({ dataset:{ d:'1' } }); }
    } else if (slideGal && $('#lightbox > .uit-modal.is-slides')) {
      if (e.key === 'ArrowLeft') { e.preventDefault(); ACT['slide-gal-page']({ dataset:{ d:'-1' } }); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); ACT['slide-gal-page']({ dataset:{ d:'1' } }); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); ACT['slide-gal-step']({ dataset:{ d:'-1' } }); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); ACT['slide-gal-step']({ dataset:{ d:'1' } }); }
    } else if (mkLb && $('#lightbox > .qs-lb')) {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); ACT['mk-lb-step']({ dataset:{ d:'-1' } }); }
      else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); ACT['mk-lb-step']({ dataset:{ d:'1' } }); }
    }
  });
}
if (typeof addEventListener === 'function') {
  addEventListener('message', e => {
    const d = e?.data;
    if (!d || d.type !== 'penecho-slide-state' || !slideGal) return;
    const b = $('#lightbox'), frame = b?.querySelector('.slide-gal-frame');
    if (!b || b.hidden || !frame || (e.source && e.source !== frame.contentWindow)) return;
    if (d.slide) slideGallerySyncPage(b, d.slide);
  });
}
// Tab puts the example in, when nothing is written yet.
function makeTab(form, e) {
  const c = makeBox(form), ta = $('.cmp-input', form);
  if (e.key !== 'Tab' || e.shiftKey || !c.flags.make || ta.value.trim()) return false;
  e.preventDefault();
  const m = c.flags.make, k = makeKind(m.kind, m.sub);
  ta.value = c.text = k.ex || MAKES[m.kind].ex;
  syncComposer(form);
  ta.setSelectionRange(ta.value.length, ta.value.length);
  return true;
}

// ---------- Pasting: a table from Excel is one file, and so is a long text when something is chosen ----------
const LONG_PASTE = 1500;
function tableOf(text) {
  const rows = String(text).replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n');
  if (rows.length < 2 || !rows.every(r => r.includes('\t'))) return null;
  const cells = rows.map(r => r.split('\t')), cols = Math.max(...cells.map(r => r.length));
  if (cols < 2) return null;
  const csv = cells.map(r => r.map(v => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(',')).join('\n') + '\n';
  return { csv, rows:rows.length, cols };
}
let makePasteSeq = 0;
function pastedFile(key, text) {
  const c = comp(key), table = tableOf(text), words = String(text).trim().split(/\s+/).length;
  if (!table && (text.length < LONG_PASTE || !c.flags.make)) return false;
  const n = ++makePasteSeq;
  const file = table ? new File([table.csv], `table-${n}.csv`, { type:'text/csv' }) : new File([text], `pasted-${n}.md`, { type:'text/markdown' });
  addFiles(key, [file]);
  const added = c.files[c.files.length - 1];
  if (added?.name === file.name) added.label = table ? `Table · ${table.rows} rows × ${table.cols} columns` : `Pasted text · ${words} words`;
  syncComposer(liveBox(key));
  return true;
}
// Called from the box's paste: true when the paste became a file.
function makePaste(form, e) {
  if (!chipsHere(form) || !can('files') || e.clipboardData?.files?.length) return false;
  const text = e.clipboardData?.getData('text/plain') || '';
  if (!text || !(tableOf(text) || (text.length >= LONG_PASTE && makeBox(form).flags.make))) return false;
  e.preventDefault();
  return pastedFile(form.dataset.comp, text);
}
ACT['make-paste'] = async el => {
  const form = el.closest('.composer'), key = form.dataset.comp, ta = $('.cmp-input', form);
  let text = '';
  try { text = await navigator.clipboard.readText(); } catch { /* The browser asks first, or says no. */ }
  if (text && pastedFile(key, text)) return;
  if (text) { const c = comp(key); c.text = [c.text.trim(), text].filter(Boolean).join('\n\n'); ta.value = c.text; syncComposer(form); }
  else toast(`Copy it, then press ${MAC_KEYS ? '⌘V' : 'Ctrl+V'} here.`);
  ta.focus();
};
// The file picker takes only what was asked for, this once.
const GIVE_ACCEPT = { sheet:'.xlsx,.xls,.csv,.tsv', photo:'image/*' };
document.addEventListener('click', e => {
  const attach = e.target.closest?.('[data-act="cmp-attach"]'), pick = $('#filePick');
  if (attach && pick) pick.accept = GIVE_ACCEPT[attach.dataset.give] || '';
}, true);
addEventListener('focus', () => { const pick = $('#filePick'); if (pick?.accept) setTimeout(() => { pick.accept = ''; }, 300); });

// ---------- Make with AI, at the end of a line: the box opens on the five ----------
ACT['line-make'] = () => {
  const form = $('.lp-dock .composer'); if (!form) return;
  const c = makeBox(form);
  if (!c.flags.make) c.panel = c.panel === 'pick' ? null : 'pick';
  syncComposer(form);
  form.scrollIntoView({ block:'nearest', behavior:reducedMotion() ? 'auto' : 'smooth' });
  $('.cmp-input', form).focus();
};
// The tag on an Ask picks the same choice again.
ACT['make-again'] = el => {
  const form = $('.lp-dock .composer') || activeComposer(); if (!form || !makeOffered(el.dataset.kind)) return;
  chooseMake(form, el.dataset.kind, el.dataset.sub, el.dataset.color);
};
const makeTagHTML = s => (s.make && MAKES[s.make.kind] ? !makeOffered(s.make.kind) ? `<span class="lp-make-tag">${ic(MAKES[s.make.kind].icon, 14)}<span>${esc(makeWords(s.make))}</span></span>` : `<button type="button" class="lp-make-tag" data-act="make-again" data-kind="${esc(s.make.kind)}" data-sub="${esc(s.make.sub || '')}"${s.make.color ? ` data-color="${esc(s.make.color)}"` : ''} title="Choose ${esc(makeWords(s.make))} again">${ic(MAKES[s.make.kind].icon, 14)}<span>${esc(makeWords(s.make))}</span></button>` : '');

// ---------- MeetCue in the box ----------
// Not linked: say so, and link. Linked: the meetings, and one click adds it to this line as a meeting node (from the home, as a line of its own).
const MC_BOX = 12;
let mcBoxWatch = 0;
ACT['make-meetcue'] = el => {
  const form = makeFormOf(el); if (!form) return;
  const c = makeBox(form);
  if (form.dataset.on === 'orchestrator') return mcPickMeeting(form.dataset.comp);
  if (c.panel === 'meetcue' && !el.closest('.cmp-kinds')) { c.panel = null; redrawBox(form.dataset.comp); return; }
  delete c.flags.make; c.panel = 'meetcue';
  redrawBox(form.dataset.comp, { focus:false });
  if (mcState() !== 'on' || !MC.meetings) loadMeetcue().then(() => redrawMeetcueBoxes());
};
function redrawMeetcueBoxes() {
  for (const form of $$('.composer')) {
    const c = S.comp[form.dataset.comp];
    if (c?.panel === 'meetcue') {
      if (isQuickAddForm(form) && typeof qsRefreshAddPanel === 'function') qsRefreshAddPanel(form, { force:true });
      else syncComposer(form);
    }
  }
}
function mcBoxHTML(form) {
  const state = mcState(), head = `<div class="cmp-mc-head">${mcGlyph(20)}<strong>MeetCue</strong>${closeX('Close MeetCue', isQuickAddForm(form) ? 'qs-mc-close' : 'make-close')}</div>`;
  if (MC.loading && !MC.meetings) return `<div class="cmp-mc">${head}<p class="cmp-mc-say" role="status">Getting your meetings…</p></div>`;
  if (state === 'problem') return `<div class="cmp-mc">${head}<p class="cmp-mc-say" role="status">MeetCue is not answering.<button type="button" class="btn sm" data-act="make-mc-retry">Try again</button></p></div>`;
  const p = project(), l = form.dataset.on === 'step' ? lineById(p, S.route.line) : null;
  const onLine = new Set((l?.stations || []).filter(s => s.kind === 'meeting' && s.meetingId).map(s => s.meetingId));
  const rowHTML = m => {
    const ready = m.minutes_ready !== false, here = onLine.has(m.id), isEx = Boolean(m.example || (typeof mcIsExample === 'function' && mcIsExample(m.id)));
    return `<button type="button" class="cmp-mc-row ${here ? 'on' : ''}" data-act="make-mc-add" data-m="${esc(m.id)}" ${ready ? '' : 'disabled'}><span class="cmp-mc-ic">${typeof mcGlyph === 'function' ? mcGlyph(16) : ic('meetcue', 15)}</span><span class="cmp-mc-text"><strong>${esc(m.title || 'Meeting')}${isEx ? '<span class="mc-ex-tag">Example</span>' : ''}</strong><small>${esc(ready ? [mcWhen(m.started_at), mcLong(m.duration_ms)].filter(Boolean).join(' · ') : 'No minutes yet')}</small></span>${here ? `<span class="cmp-mc-here">${ic('check', 14)}On this line</span>` : ''}</button>`;
  };
  const examples = typeof MC_EXAMPLES !== 'undefined' && Array.isArray(MC_EXAMPLES) ? MC_EXAMPLES : [];
  if (state === 'out' || state === 'off') {
    const button = state === 'out' ? '<button type="button" class="btn sm primary" data-act="meetcue-sign-in">Sign in to PenEcho Cloud</button>'
      : MC.status?.available === false ? '' : '<button type="button" class="btn sm primary" data-act="make-mc-link">Link MeetCue</button>';
    const exBlock = examples.length ? `<div class="cmp-mc-ex-head">Try with example meetings</div><div class="cmp-mc-list">${examples.map(rowHTML).join('')}</div>` : '';
    return `<div class="cmp-mc">${head}<p class="cmp-mc-say">${state === 'out' ? 'Sign in to connect your MeetCue meetings, or try an example below.' : 'Link MeetCue for your own meetings, or try an example below.'}${button}</p>${exBlock}</div>`;
  }
  if (state === 'wait' || !MC.meetings) return `<div class="cmp-mc">${head}<p class="cmp-mc-say" role="status">Getting your meetings…</p></div>`;
  const list = MC.meetings.slice(0, MC_BOX);
  const rows = list.length ? list.map(rowHTML).join('')
    : (examples.length ? `<div class="cmp-mc-ex-head">No meetings yet · Try an example</div>${examples.map(rowHTML).join('')}` : '<p class="cmp-mc-say">No meetings yet.</p>');
  return `<div class="cmp-mc">${head}<div class="cmp-mc-list">${rows}</div>${MC.meetings.length > MC_BOX ? '<button type="button" class="link cmp-mc-all" data-act="open-meetcue">All meetings</button>' : ''}</div>`;
}
ACT['make-mc-retry'] = () => { MC.problem = false; loadMeetcue().then(redrawMeetcueBoxes); redrawMeetcueBoxes(); };
// Linking happens on penecho.ai. The box keeps looking while it is open, and shows the meetings once it is done.
ACT['make-mc-link'] = async () => {
  const origin = S.cloudAccount?.origin || (await loadCloudAccount())?.origin;
  if (!origin) { toast('PenEcho Cloud is not answering.'); return; }
  window.open(`${origin}/dashboard.html#meetcue`, '_blank', 'noopener');
  const started = Date.now();
  clearInterval(mcBoxWatch);
  mcBoxWatch = setInterval(async () => {
    const open = Object.values(S.comp).some(c => c.panel === 'meetcue');
    if (Date.now() - started > 5 * 60 * 1000 || !open) { clearInterval(mcBoxWatch); return; }
    if (document.hidden) return;
    try { if ((await api('/meetcue')).linked) { clearInterval(mcBoxWatch); toast('MeetCue is linked'); await loadMeetcue(); redrawMeetcueBoxes(); } } catch { /* The next look may answer. */ }
  }, 4000);
};
ACT['make-mc-add'] = async el => {
  const form = makeFormOf(el); if (!form) return;
  const c = makeBox(form), m = typeof mcFindMeeting === 'function' ? mcFindMeeting(el.dataset.m) : (MC.meetings || []).find(x => x.id === el.dataset.m);
  if (!m) return;
  let p = null;
  if (form?.dataset.on === 'quick-start' && typeof qsResolveTargetState === 'function') {
    try { p = await qsResolveTargetState(); } catch (error) { toast(mcSay(error)); return; }
  } else {
    p = project();
  }
  if (!p) return;
  c.panel = null;
  if (isQuickAddForm(form) && typeof qsSetAddOpen === 'function') qsSetAddOpen(false, { focus:false });
  redrawBox(form.dataset.comp, { focus:false });
  const l = form.dataset.on === 'step' ? lineById(p, S.route.line) : null;
  if (l) { await mcAddNodeToLine(p, l, m); return; }
  // From the home or Quick Start: the meeting is a line of its own in the chosen project.
  try {
    const made = await api(`${pathFor(p.id)}/meetings`, { method:'POST', body:{ meetingId:m.id } });
    mcRememberLink(m.id, { projectId:p.id, projectName:p.name, color:p.color || '', slug:made.slug, title:m.title || made.slug, status:'waiting', ownLine:true, step:'', updatedAt:Date.now() });
    await mcOpenLine(p.id, made.slug);
    toast(made.existed ? 'Already in this project' : 'Meeting added');
    refreshMcLinks();
  } catch (error) { toast(mcSay(error)); }
};
