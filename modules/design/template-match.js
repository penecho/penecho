"use strict";
// In-memory multilingual template matcher for PenEcho's 28 UI templates and 13 Slide templates.
// Zero extra SQLite DB, lazy initialization, optional semantic cosine tie-break when the local pack is ready.
// Produces at most 1-2 soft catalog suggestions for `make.sub === "auto"` (never overrides explicit template choices).

const T = require("../../packages/language/helper-text.js");
const L = require("../../packages/language/helper-lexicon.js");
const UI_TEMPLATES = require("./ui-templates.js");
const SLIDE_TEMPLATES = require("./slide-templates-catalog.js");

const UI_ALIASES = {
  "quiet-product":[
    "quiet product", "grounded saas", "anti slop", "anti-slop", "unslop", "no ai slop", "indie tool", "small team saas", "team knowledge base", "decision log", "plain saas",
    "素雅产品", "素雅产品页", "去ai味", "去 ai 味", "反平均", "知识库官网", "小团队工具", "朴素saas", "克制设计",
    "シンプルsaas", "ナレッジベース", "意思決定ログ",
    "심플 saas", "팀 지식베이스", "의사결정 로그",
  ],
  "precision-saas":[
    "b2b saas", "workspace", "issue tracker", "issue tracking", "sprint", "kanban", "ticket", "linear", "project management", "dev tool",
    "项目管理", "工单", "任务看板", "研发协作", "工作台", "saas后台",
    "プロジェクト管理", "イシュー管理", "タスク管理ツール", "ワークスペース",
    "프로젝트 관리", "이슈 트래커", "워크스페이스", "칸반",
    "gestion de proyectos", "seguimiento de incidencias", "gestion de projet", "projektmanagement", "aufgabenverwaltung",
  ],
  "hardware-showcase":[
    "consumer hardware", "industrial product", "hardware product", "gadget", "headphones", "earbuds", "smartwatch", "camera", "speaker", "drone", "wearable", "device launch",
    "消费硬件", "硬件产品", "工业设计", "智能硬件", "耳机", "手表", "相机", "音箱", "无人机",
    "ハードウェア", "ガジェット", "製品紹介", "ウェアラブル",
    "하드웨어", "가젯", "산업 디자인", "웨어러블",
    "producto de hardware", "dispositivo", "produit materiel", "hardwareprodukt",
  ],
  "fintech-clarity":[
    "fintech", "payments", "treasury", "financial platform", "banking", "checkout", "invoice", "invoicing", "ledger", "crypto", "trading", "wealth", "stripe", "payroll",
    "金融科技", "支付平台", "财资", "结算", "收银台", "账本", "理财平台", "企业金融", "对公账户",
    "フィンテック", "決済プラットフォーム", "金融アプリ", "請求管理", "財務",
    "핀테크", "결제 플랫폼", "금융 플랫폼", "송금", "정산",
    "plataforma financiera", "pagos", "tesoreria", "plateforme financiere", "paiements", "zahlungsplattform", "finanzplattform",
  ],
  "editorial-magazine":[
    "magazine", "journal", "essay", "essays", "longform", "publishing", "editorial", "publication", "newspaper", "newsletter", "blog", "literary", "column",
    "杂志", "期刊", "专栏", "长文", "出版", "博客", "媒体网站", "文章阅读", "书评",
    "マガジン", "ウェブメディア", "記事サイト", "エッセイ", "ニュースレター",
    "매거진", "저널", "에세이", "뉴스레터", "출판",
    "revista", "publicacion", "ensayos", "magazine editorial", "journal", "magazin", "zeitschrift",
  ],
  "swiss-grid":[
    "architecture studio", "design studio", "architect", "portfolio", "modernist", "bauhaus", "exhibition", "gallery", "typography studio",
    "建筑事务所", "设计工作室", "建筑作品集", "现代主义", "艺术展", "画廊",
    "建築事務所", "デザインスタジオ", "ポートフォリオ", "ギャラリー",
    "건축 스튜디오", "디자인 스튜디오", "포트폴리오", "전시",
    "estudio de arquitectura", "estudio de diseno", "portafolio", "studio d'architecture", "architekturstudio",
  ],
  "luxury-commerce":[
    "luxury", "boutique", "fragrance", "perfume", "jewelry", "jewellery", "fashion store", "handbag", "skincare", "cosmetics", "atelier", "watch boutique", "storefront",
    "奢侈品", "精品店", "香水", "珠宝", "护肤品", "美妆", "时尚电商", "高定", "买手店",
    "ラグジュアリー", "ブティック", "香水", "ジュエリー", "アパレル",
    "럭셔리", "부티크", "향수", "주얼리", "패션 스토어",
    "tienda de lujo", "boutique", "perfumeria", "boutique de luxe", "luxusshop",
  ],
  "developer-docs":[
    "api reference", "api docs", "sdk guide", "sdk docs", "developer docs", "documentation portal", "tech docs", "technical documentation", "docs site", "changelog", "reference manual",
    "开发文档", "接口文档", "api文档", "技术文档", "开发者中心", "sdk文档", "文档站点",
    "開発者ドキュメント", "apiリファレンス", "技術ドキュメント",
    "개발자 문서", "api 문서", "기술 문서", "문서 포털",
    "documentacion tecnica", "referencia api", "documentation developpeur", "entwicklerdokumentation",
  ],
  "analytics-dashboard":[
    "analytics", "telemetry", "observability", "bi console", "monitoring", "metrics dashboard", "kpi dashboard", "ops console", "log viewer", "grafana", "datadog", "admin dashboard",
    "数据看板", "仪表盘", "监控面板", "可观测性", "bi报表", "运营后台", "数据分析后台", "指标监控",
    "アナリティクス", "監視ダッシュボード", "メトリクス", "管理画面", "biツール",
    "애널리틱스", "대시보드", "모니터링", "관측성", "지표 콘솔",
    "panel de analitica", "monitoreo", "tableau de bord analytique", "analyse-dashboard", "uberwachung",
  ],
  "playful-consumer":[
    "collaborative", "team notes", "personal tool", "wiki", "notion", "community app", "social app", "habit board", "brainstorm board", "study buddy",
    "协作工具", "个人工具", "团队笔记", "知识库", "社区应用", "轻协作",
    "コラボツール", "個人ツール", "チームノート", "コミュニティアプリ",
    "협업 도구", "개인 도구", "팀 노트", "커뮤니티 앱",
    "herramienta colaborativa", "aplicacion personal", "outil collaboratif", "kollaborations-app",
  ],
  "neo-brutalist":[
    "creator drop", "indie event", "hackathon", "music festival", "launch party", "zine", "streetwear", "brutalist", "conference", "pop-up",
    "独立活动", "黑客松", "潮流发售", "音乐节", "快闪活动", "新粗野主义", "独立大会",
    "ハッカソン", "インディーイベント", "フェス", "ブルータリズム",
    "해커톤", "인디 이벤트", "페스티벌", "브루탈리즘",
    "evento indie", "hackathon", "festival", "brutalismo", "evenement independant",
  ],
  "research-lab":[
    "ai research", "research lab", "frontier model", "foundation model", "machine learning lab", "academic lab", "scientific lab", "paper archive", "eval benchmark",
    "人工智能实验室", "ai实验室", "研究院", "科研机构", "大模型研究", "论文主页", "算法实验室",
    "ai研究所", "研究ラボ", "研究室サイト", "論文公開",
    "ai 연구소", "연구실", "논문 아카이브", "기초 모델",
    "laboratorio de investigacion", "laboratoire de recherche", "forschungslabor",
  ],
  "heritage-maison":[
    "artisanal", "maison", "lookbook", "bespoke", "couture", "watchmaker", "leathercraft", "craftsmanship", "tailor", "winery", "tea house",
    "手工定制", "百年品牌", "工艺画册", "高定工坊", "制表", "茶室", "酒庄", "非遗工艺",
    "職人", "老舗ブランド", "ルックブック", "オーダーメイド",
    "장인 브랜드", "룩북", "맞춤 제작", "아틀리에",
    "artesanal", "hecho a medida", "maison artisanale", "handwerkskunst",
  ],
  "kinetic-studio":[
    "creative agency", "digital agency", "motion studio", "branding agency", "interactive portfolio", "film studio", "production house",
    "创意机构", "数字营销机构", "动效工作室", "互动作品集", "影视制作公司", "广告公司",
    "クリエイティブエージェンシー", "制作会社", "モーションスタジオ",
    "크리에이티브 에이전시", "디지털 에이전시", "모션 스튜디오",
    "agencia creativa", "agence creative", "kreativagentur",
  ],
  "ai-copilot":[
    "ai assistant", "copilot", "agent workbench", "chat interface", "chatbot", "llm chat", "prompt studio", "ai workspace", "ai chat", "conversational ai",
    "智能助手", "ai助手", "对话界面", "聊天机器人", "智能体工作台", "大模型对话", "提示词工作台",
    "aiアシスタント", "チャットui", "エージェント画面", "コパイロット",
    "ai 어시스턴트", "챗봇", "코파일럿", "에이전트 워크벤치",
    "asistente de ia", "interfaz de chat", "assistant ia", "ki-assistent",
  ],
  "bento-showcase":[
    "bento", "feature grid", "app showcase", "consumer app landing", "mac app", "ios app landing", "product showcase",
    "便当盒布局", "功能网格", "应用官网", "客户端宣传页", "特性展示",
    "ベントーグリッド", "アプリ紹介ページ", "機能一覧",
    "벤토 그리드", "앱 소개 페이지", "기능 쇼케이스",
    "cuadricula de funciones", "grille de fonctionnalites", "funktionsraster",
  ],
  "boutique-hospitality":[
    "hotel", "hotels", "retreat", "resort", "travel booking", "villa", "bed and breakfast", "airbnb", "spa", "hospitality", "lodging", "stay",
    "酒店预订", "精品酒店", "民宿", "度假村", "旅行预订", "温泉水疗", "旅宿",
    "ホテル予約", "旅館", "リゾート", "旅行サイト",
    "호텔 예약", "리조트", "숙소 예약", "여행 플랫폼",
    "reserva de hoteles", "alojamiento", "reservation d'hotel", "hotelbuchung", "ferienresort",
  ],
  "modern-healthcare":[
    "healthcare", "telehealth", "clinic", "clinics", "patient portal", "hospital", "medical", "doctor appointment", "dentist", "pharmacy", "pediatric", "therapy", "health portal",
    "医疗健康", "诊所", "在线问诊", "挂号预约", "患者端", "医院", "牙科诊所", "体检中心", "互联网医疗", "预约系统",
    "クリニック", "医療予約", "オンライン診療", "患者ポータル", "病院",
    "병원", "클리닉", "진료 예약", "원격 진료", "환자 포털",
    "clinica", "telemedicina", "cita medica", "clinique", "teleconsultation", "arztpraxis", "patientenportal",
  ],
  "course-academy":[
    "course", "courses", "cohort", "learning platform", "lms", "online academy", "bootcamp", "education", "university", "tutoring", "classroom", "mooc", "lesson player",
    "在线课程", "学习平台", "在线教育", "训练营", "网校", "课程中心", "学院", "教学平台",
    "オンライン講座", "学習プラットフォーム", "教育サイト", "スクール",
    "온라인 강의", "학습 플랫폼", "교육 아카데미", "부트캠프",
    "plataforma educativa", "cursos online", "academie en ligne", "lernplattform", "online-kurse",
  ],
  "curated-marketplace":[
    "marketplace", "directory", "listings", "classifieds", "rental marketplace", "peer to peer", "job board", "real estate listings", "vendor directory",
    "交易市场", "导航目录", "分类信息", "租房列表", "招聘板", "双边市场", "精选市集",
    "マーケットプレイス", "ディレクトリ", "物件一覧", "求人サイト",
    "마켓플레이스", "디렉토리", "리스팅", "구인구직",
    "mercado en linea", "directorio", "place de marche", "marktplatz", "verzeichnis",
  ],
  "conversion-saas":[
    "growth landing", "saas landing", "pricing page", "onboarding funnel", "waitlist", "marketing site", "conversion page", "startup homepage", "product landing",
    "增长落地页", "官网首页", "定价页", "saas官网", "产品着陆页", "转化页", "获客落地页",
    "ランディングページ", "料金ページ", "サービス紹介サイト", "lp作成",
    "랜딩 페이지", "요금제 페이지", "마케팅 사이트", "스타트업 홈페이지",
    "pagina de aterrizaje", "pagina de precios", "page d'atterrissage", "tarifs", "landingpage", "preisseite",
  ],
  "pocket-finance":[
    "mobile banking", "personal finance app", "expense tracker", "budget app", "digital wallet", "card spend", "neobank", "mobile money", "phone banking",
    "手机银行", "个人记账", "记账app", "预算管理", "电子钱包", "消费账单", "移动理财",
    "モバイルバンキング", "家計簿アプリ", "ウォレットアプリ", "支出管理",
    "모바일 뱅킹", "가계부 앱", "지갑 앱", "지출 관리",
    "banca movil", "control de gastos", "banque mobile", "suivi des depenses", "mobile banking", "haushaltsbuch",
  ],
  "pulse-wellness":[
    "fitness", "workout", "habit tracker", "sleep tracker", "meditation", "running", "wellness", "yoga", "step counter", "calorie", "mindfulness", "health ring",
    "健身", "运动打卡", "习惯追踪", "睡眠监测", "冥想", "跑步记录", "健康管理", "瑜伽",
    "フィットネス", "習慣トラッカー", "睡眠記録", "瞑想アプリ", "運動記録",
    "피트니스", "운동 기록", "습관 트래커", "수면 기록", "명상 앱",
    "fitness", "entrenamiento", "sueno", "bienestar", "bien-etre", "sommeil", "gesundheits-app", "schlaftracker",
  ],
  "atlas-transit":[
    "maps", "navigation", "transit", "local discovery", "trip planner", "itinerary", "city guide", "bus schedule", "train routes", "commute", "travel guide",
    "地图导航", "出行规划", "公共交通", "行程助手", "城市探索", "旅游攻略", "周边发现",
    "地図アプリ", "乗換案内", "旅行プランナー", "ローカル発見",
    "지도 앱", "대중교통", "여행 일정", "로컬 탐색",
    "mapas", "transporte publico", "planificador de viajes", "guide de voyage", "routenplaner",
  ],
  "sonic-player":[
    "music player", "podcast", "podcasts", "audio app", "audiobook", "streaming music", "playlist", "radio app", "soundboard", "dj player",
    "音乐播放器", "播客", "音频应用", "有声书", "歌单", "音乐流媒体", "电台",
    "音楽プレイヤー", "ポッドキャスト", "オーディオアプリ",
    "음악 플레이어", "팟캐스트", "오디오 앱", "플레이리스트",
    "reproductor de musica", "podcast", "lecteur de musique", "musikplayer",
  ],
  "field-notes":[
    "mobile notes", "quick capture", "pocket notebook", "todo app", "task list", "checklist app", "daily journal", "touch workspace", "ipad notes",
    "移动笔记", "随手记", "待办清单", "日记应用", "便签应用", "触屏工作区",
    "メモアプリ", "タスク管理アプリ", "日記アプリ", "チェックリスト",
    "모바일 메모", "할 일 앱", "체크리스트", "일기 앱",
    "notas moviles", "lista de tareas", "prise de notes", "notiz-app", "aufgabenliste",
  ],
  "table-order":[
    "food delivery", "restaurant", "cafe menu", "order food", "takeout", "coffee shop", "bakery", "grocery delivery", "local retail", "table ordering",
    "点餐", "外卖", "餐厅菜单", "咖啡店点单", "奶茶下单", "本地零售", "扫码点餐",
    "フードデリバリー", "飲食店注文", "カフェメニュー", "モバイルオーダー",
    "음식 주문", "배달 앱", "카페 메뉴", "테이블 오더",
    "entrega de comida", "menu de restaurante", "commande de repas", "essensbestellung", "speisekarte",
  ],
  "subscription-platform":[
    "app monetization", "paywall", "in-app purchase", "subscription sdk", "billing infrastructure", "entitlements", "revenuecat", "recurring billing", "membership billing",
    "订阅变现", "应用内购", "付费墙", "计费基础设施", "会员订阅系统", "续费管理",
    "サブスク課金", "ペイウォール", "アプリ内課金", "課金基盤",
    "구독 결제", "인앱 결제", "페이월", "과금 인프라",
    "monetizacion", "suscripciones", "facturation par abonnement", "abo-plattform",
  ],
  "flagship-catalog":[
    "product lineup", "hardware store", "spec comparison", "compare models", "flagship catalog", "electronics store", "configurator", "sku comparison",
    "产品目录", "机型对比", "参数对比", "旗舰商店", "电子商城", "选配器",
    "製品ラインナップ", "スペック比較", "家電ストア",
    "제품 라인업", "스펙 비교", "플래그십 스토어",
    "catalogo de productos", "comparador de modelos", "catalogue produits", "produktkatalog",
  ],
};

const SLIDE_ALIASES = {
  "swiss-editorial":[
    "design review", "brand system", "design system", "architecture review", "typography", "visual identity", "rebrand",
    "设计评审", "品牌规范", "设计系统", "视觉升级", "品牌重塑",
    "デザインレビュー", "ブランドシステム", "デザインシステム",
    "디자인 리뷰", "브랜드 시스템", "디자인 시스템",
    "revision de diseno", "sistema de marca", "revue de design", "designsystem",
  ],
  "executive-strategy":[
    "executive strategy", "consulting", "c-suite", "transformation", "strategy deck", "ceo brief", "boardroom", "scqa", "operating model", "three horizons", "management consulting",
    "战略汇报", "咨询方案", "数字化转型", "高管汇报", "管理咨询", "年度战略", "组织变革",
    "経営戦略", "コンサル資料", "役員報告", "変革計画",
    "경영 전략", "컨설팅 보고서", "임원 보고", "전환 전략",
    "estrategia ejecutiva", "consultoria", "strategie executive", "unternehmensstrategie",
  ],
  "annual-impact":[
    "esg", "annual impact", "nonprofit", "sustainability", "climate report", "public sector", "csr", "ngo", "philanthropy", "community impact", "carbon neutral",
    "esg报告", "公益报告", "可持续发展", "碳中和", "年度影响力", "社会责任", "非营利",
    "esgレポート", "サステナビリティ", "社会貢献", "年次インパクト",
    "esg 보고서", "지속가능성", "비영리", "연간 임팩트",
    "informe esg", "sostenibilidad", "rapport d'impact", "durabilite", "nachhaltigkeitsbericht",
  ],
  "venture-pitch":[
    "venture pitch", "pitch deck", "fundraising", "seed round", "series a", "series b", "startup pitch", "angel investors", "vc deck", "tam sam som", "founders deck",
    "融资路演", "商业计划书", "天使轮", "a轮融资", "b轮融资", "种子轮", "创业路演", "bp演示", "投资人路演",
    "ピッチデック", "資金調達", "スタートアップ発表", "シードラウンド",
    "피치덱", "투자 유치", "시드 투자", "시리즈a", "스타트업 피치",
    "ronda de financiacion", "presentacion para inversores", "levee de fonds", "finanzierungsrunde",
  ],
  "tech-architecture":[
    "tech architecture", "engineering review", "rfc", "cloud systems", "system architecture", "distributed systems", "microservices", "migration plan", "slo", "sre", "platform architecture", "adr",
    "技术架构", "系统架构", "工程评审", "云架构", "微服务", "架构演进", "技术方案", "迁移架构",
    "技術アーキテクチャ", "システム設計レビュー", "クラウド構成", "エンジニアリング",
    "기술 아키텍처", "엔지니어링 리뷰", "클라우드 시스템", "시스템 설계",
    "arquitectura tecnica", "revision de ingenieria", "architecture technique", "systemarchitektur",
  ],
  "minimal-studio":[
    "creative brief", "brand deck", "studio portfolio", "art direction", "creative agency", "gallery deck", "manifesto",
    "创意提案", "品牌提案", "工作室作品集", "艺术指导", "极简画册",
    "クリエイティブブリーフ", "スタジオ紹介", "ポートフォリオ資料",
    "크리에이티브 브리프", "브랜드 덱", "스튜디오 소개",
    "brief creativo", "dossier de marque", "kreativbriefing",
  ],
  "academic-research":[
    "academic", "seminar", "thesis defense", "dissertation", "lab talk", "conference talk", "paper presentation", "ablation", "literature review", "phd defense", "faculty talk",
    "学术报告", "论文答辩", "毕业答辩", "开题报告", "组会汇报", "学术会议", "实验结果", "消融实验",
    "学会発表", "論文発表", "卒論発表", "ゼミ発表", "研究報告",
    "학술 발표", "논문 발표", "학위 논문", "세미나 발표", "연구실 발표",
    "defensa de tesis", "seminario academico", "soutenance de these", "forschungsseminar", "verteidigung",
  ],
  "creative-lookbook":[
    "lookbook", "campaign", "fashion deck", "hospitality pitch", "brand campaign", "seasonal collection", "lifestyle brand", "editorial campaign", "retail launch",
    "品牌营销", "时尚画册", "新品企划", "营销活动", "生活方式品牌", "酒店品牌提案",
    "キャンペーン企画", "ルックブック", "ファッション発表",
    "캠페인 기획", "룩북", "패션 브랜드", "마케팅 캠페인",
    "campana creativa", "campagne de marque", "markenkampagne",
  ],
  "workshop-playbook":[
    "workshop", "training", "team offsite", "playbook", "onboarding deck", "enablement", "facilitation", "hands-on session", "bootcamp slides", "retrospective",
    "培训课件", "工作坊", "新人入职培训", "团队团建", "实操指南", "内训", "赋能手册",
    "ワークショップ", "研修資料", "オンボーディング", "チーム合宿",
    "워크숍", "교육 자료", "온보딩 교육", "팀 오프사이트",
    "taller de capacitacion", "formation", "atelier", "schulungsunterlagen",
  ],
  "healthcare":[
    "healthcare", "life sciences", "clinical", "pharma", "pharmaceutical", "biotech", "medical", "vaccine", "oncology", "rsv", "hospital", "fda", "drug launch", "patient outcomes", "sanofi",
    "医药", "生物医药", "临床试验", "生命科学", "疫苗", "肿瘤", "药企", "医疗市场", "医学汇报", "赛诺菲",
    "製薬", "臨床試験", "ライフサイエンス", "医療市場", "バイオテック",
    "제약", "임상 시험", "생명과학", "헬스케어", "바이오",
    "farmaceutica", "ensayo clinico", "ciencias de la vida", "sante", "essais cliniques", "pharma", "klinische studie",
  ],
  "investor":[
    "board deck", "quarterly earnings", "earnings call", "q1 review", "q2 review", "q3 review", "q4 review", "shareholder update", "investor update", "financial results", "annual review",
    "董事会汇报", "季度财报", "业绩汇报", "股东汇报", "财务回顾", "季度经营分析", "投资人月报",
    "決算説明資料", "取締役会資料", "四半期業績", "株主報告",
    "이사회 보고", "분기 실적", "주주 보고", "재무 실적",
    "resultados trimestrales", "junta directiva", "resultats trimestriels", "quartalsbericht", "vorstandsprasentation",
  ],
  "market":[
    "macro research", "market research", "market sizing", "market potential", "industry report", "institutional", "equity research", "sector analysis", "competitive landscape", "consumer trends",
    "宏观研究", "行业研报", "市场潜力", "市场规模", "行业分析", "竞争格局", "趋势洞察", "市场调研报告", "投研报告",
    "市場調査", "業界分析", "マクロ経済", "市場規模予測", "競合分析",
    "시장 조사", "산업 리포트", "시장 규모", "경쟁 분석", "거시 경제",
    "estudio de mercado", "analisis sectorial", "etude de marche", "analyse macro", "marktanalyse", "branchenbericht",
  ],
  "keynote-launch":[
    "keynote", "product reveal", "product launch", "stage keynote", "hardware launch", "release event", "demo day", "unveiling", "announcement event",
    "新品发布会", "产品发布", "主题演讲", "基调演讲", "年度发布会", "旗舰发布",
    "製品発表会", "キーノート", "ローンチイベント", "新製品発表",
    "신제품 발표", "키노트", "런칭 이벤트", "제품 공개",
    "lanzamiento de producto", "presentacion magistral", "lancement produit", "produktvorstellung",
  ],
};

let uiIndex = null;
const customUiIndexCache = new WeakMap();
let slideIndex = null;
const customSlideIndexCache = new WeakMap();

function tokenizeCatalogText(text) {
  const folded = T.normalizeForMatch(text);
  const out = new Set();
  for (const w of folded.match(/[a-z0-9][a-z0-9-]{2,}/g) || []) {
    if (!L.STOP_WORDS.has(w)) out.add(w);
  }
  for (const bg of T.cjkBigrams(folded)) out.add(bg);
  return out;
}

function buildIndex(catalog, aliasMap) {
  const entries = catalog.map(tpl => {
    const id = tpl.id;
    const label = tpl.label || id;
    const usage = tpl.usage || "";
    const summary = tpl.summary || "";
    const rawAliases = aliasMap[id] || [];
    const aliases = [...new Set(rawAliases.map(a => T.normalizeForMatch(a)).filter(Boolean))];
    const labelNorm = T.normalizeForMatch(label);
    const idNorm = T.normalizeForMatch(id.replace(/-/g, " "));
    const bagText = `${label} ${usage} ${summary} ${rawAliases.slice(0, 12).join(" ")}`;
    const tokens = tokenizeCatalogText(`${label} ${usage} ${summary}`);
    return { tpl, id, label, usage, summary, aliases, labelNorm, idNorm, bagText, tokens, vec:null, vecModel:"" };
  });

  // Compute IDF over catalog tokens so shared words like "app", "design", "product" carry less weight.
  const df = new Map();
  for (const e of entries) {
    for (const tok of e.tokens) df.set(tok, (df.get(tok) || 0) + 1);
  }
  const n = entries.length || 1;
  const idf = new Map();
  for (const [tok, count] of df) {
    idf.set(tok, Math.log(1 + n / count));
  }
  return { entries, idf };
}

function getIndex(kind, { uiTemplates = null, slideTemplates = null } = {}) {
  if (kind === "ui") {
    if (uiTemplates && typeof uiTemplates.all === "function") {
      const ver = typeof uiTemplates.version === "function" ? uiTemplates.version() : -1;
      const cached = customUiIndexCache.get(uiTemplates);
      if (cached && cached.ver === ver) return cached.index;
      const index = buildIndex(uiTemplates.all() || [], UI_ALIASES);
      customUiIndexCache.set(uiTemplates, { ver, index });
      return index;
    }
    return (uiIndex ||= buildIndex(UI_TEMPLATES.UI_TEMPLATES || [], UI_ALIASES));
  }
  if (kind === "slides") {
    if (slideTemplates && typeof slideTemplates.all === "function") {
      const ver = typeof slideTemplates.version === "function" ? slideTemplates.version() : -1;
      const cached = customSlideIndexCache.get(slideTemplates);
      if (cached && cached.ver === ver) return cached.index;
      const index = buildIndex(slideTemplates.all() || [], SLIDE_ALIASES);
      customSlideIndexCache.set(slideTemplates, { ver, index });
      return index;
    }
    return (slideIndex ||= buildIndex(SLIDE_TEMPLATES.SLIDE_TEMPLATES || [], SLIDE_ALIASES));
  }
  return null;
}

function ensureEntryVectors(index, semanticEncoder) {
  if (!semanticEncoder || typeof semanticEncoder.encode !== "function") return "";
  const status = typeof semanticEncoder.status === "function" ? semanticEncoder.status() : null;
  if (status && (!status.available || !status.enabled || status.state !== "ready")) return "";
  const modelId = status?.modelId || "semantic";
  for (const e of index.entries) {
    if (e.vecModel === modelId && e.vec) continue;
    try {
      const vec = semanticEncoder.encode(e.bagText);
      e.vec = vec || null;
      e.vecModel = modelId;
    } catch {
      e.vec = null;
      e.vecModel = "";
    }
  }
  return modelId;
}

function dotUnit(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}

// Suggest top 1-2 matching templates for `kind` ("ui" | "slides") when `explicitSub` is "auto" or empty.
function suggestTemplates(kind, text, { limit = 2, semanticEncoder = null, explicitSub = "", uiTemplates = null, slideTemplates = null } = {}) {
  if (explicitSub && explicitSub !== "auto") return [];
  const index = getIndex(kind, { uiTemplates, slideTemplates });
  if (!index) return [];
  const q = T.prepareQuery(text);
  if (!q.substance.ok) return [];
  const hay = q.positiveFolded || q.foldedText;
  if (!hay) return [];

  const queryTokens = tokenizeCatalogText(hay);
  let qVec = null;
  const modelId = ensureEntryVectors(index, semanticEncoder);
  if (modelId && q.substance.contentWords >= 3) {
    try { qVec = semanticEncoder.encode(hay); } catch { qVec = null; }
  }

  const scored = [];
  for (const e of index.entries) {
    let score = 0;
    let explicitNameHit = false;
    const matched = [];

    // 1. Direct template ID or label mention (strongest signal).
    if (T.findPhrase(hay, e.id) >= 0 || T.findPhrase(hay, e.idNorm) >= 0 || T.findPhrase(hay, e.labelNorm) >= 0) {
      score += 5.0;
      explicitNameHit = true;
      matched.push(e.label);
    }

    // 2. Curated 8-language domain alias matches.
    let aliasHits = 0;
    for (const alias of e.aliases) {
      if (T.findPhrase(hay, alias) >= 0) {
        aliasHits++;
        // Multi-word or CJK phrases carry stronger precision than single generic words.
        const multi = alias.includes(" ") || T.isCjk(alias);
        score += multi ? 2.6 : 1.9;
        if (matched.length < 3) matched.push(alias);
        if (aliasHits >= 3) break;
      }
    }

    // 3. IDF-weighted token overlap against catalog usage & summary.
    let tokenScore = 0;
    let rareTokenHits = 0;
    for (const tok of queryTokens) {
      if (!e.tokens.has(tok)) continue;
      const w = index.idf.get(tok) || 1;
      tokenScore += w * 0.45;
      if (w >= 1.8) rareTokenHits++;
    }
    score += Math.min(2.6, tokenScore);

    // 4. Optional semantic cosine boost (tie-break or strong semantic match on >= 3 content words).
    let semSim = 0;
    if (qVec && e.vec) {
      semSim = dotUnit(qVec, e.vec);
      if (semSim >= 0.48) score += (semSim - 0.42) * 3.0;
    }

    // Strict quality gate: require clear domain evidence (alias hit, explicit name, >=2 rare catalog tokens, or strong semantic cosine).
    const grounded = explicitNameHit || aliasHits >= 1 || rareTokenHits >= 2 || (semSim >= 0.62 && q.substance.contentWords >= 3);
    if (!grounded || score < 1.85) continue;

    scored.push({
      id:e.id,
      label:e.label,
      usage:e.usage,
      score:Number(score.toFixed(3)),
      explicit:explicitNameHit,
      matched,
      semSim:Number(semSim.toFixed(3)),
    });
  }

  scored.sort((a, b) => b.score - a.score || Number(b.explicit) - Number(a.explicit));
  if (!scored.length) return [];

  const top = scored[0];
  if (top.explicit) return [top];

  const out = [top];
  for (let i = 1; i < scored.length && out.length < limit; i++) {
    // Only include a second suggestion when it is genuinely competitive with #1.
    if (scored[i].score >= top.score * 0.78 && scored[i].score >= 2.2) out.push(scored[i]);
  }
  return out;
}

// Build one soft, non-binding template hint sentence for `F.makeSay()` when `make.sub === "auto"`.
function templateHintSentence(kind, text, { slideDir = "", explicitSub = "", semanticEncoder = null, uiTemplates = null, slideTemplates = null } = {}) {
  const picks = suggestTemplates(kind, text, { limit:2, explicitSub, semanticEncoder, uiTemplates, slideTemplates });
  if (!picks.length) return "";
  if (kind === "ui") {
    const parts = picks.map(p => {
      const ref = uiTemplates && typeof uiTemplates.templateFile === "function" ? uiTemplates.templateFile(p.id) : UI_TEMPLATES.templateFile(p.id);
      return `"${p.label}" (id: "${p.id}", ${p.usage}${ref ? `; ref: ${ref}` : ""})`;
    });
    return ` Closest catalog match${picks.length > 1 ? "es" : ""} for this request: ${parts.join(" or ")} — inspect ${picks.length > 1 ? "them" : "it"} first, or pick another template from the guide if a better fit appears.`;
  }
  if (kind === "slides") {
    const parts = picks.map(p => {
      const tpl = slideTemplates && typeof slideTemplates.get === "function" ? slideTemplates.get(p.id) : null;
      if (tpl?.custom) {
        const ref = typeof slideTemplates.templateFile === "function" ? slideTemplates.templateFile(p.id) : "";
        return `"${p.label}" (id: "${p.id}", ${p.usage}${ref ? `; ref: ${ref}` : ""})`;
      }
      const card = slideDir ? `${slideDir}/${SLIDE_TEMPLATES.CARDS_DIR_NAME}/${p.id}.md` : "";
      return `"${p.label}" (id: "${p.id}", ${p.usage}${card ? `; card: ${card}` : ""})`;
    });
    return ` Closest catalog match${picks.length > 1 ? "es" : ""} for this request: ${parts.join(" or ")} — inspect ${picks.length > 1 ? "them" : "it"} first, or pick another template from the guide if a better fit appears.`;
  }
  return "";
}

module.exports = {
  suggestTemplates,
  templateHintSentence,
  UI_ALIASES,
  SLIDE_ALIASES,
};
