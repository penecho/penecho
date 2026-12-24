// The Chinese names of PenEcho's own workflows, their steps, skills and Challengers (modules/workflows/library, modules/skills). A name a
// person or a team wrote themself stays as written.
window.linesAddPhrases?.({
  // Workflows
  'Coding task': '编程任务', 'Feature development': '功能开发', 'Large feature': '大型功能', 'Quick bug fix': '快速修复', 'Small bug fix': '小问题修复', 'Bug fix': '修复问题',
  'UI design': '界面设计', 'Quick design': '快速设计', 'Art': '艺术创作', 'Research and decision': '调研与决策',
  'Feature': '功能', 'Small fix': '小修复', 'Slides & Deck': '幻灯片', 'Research & Decision': '调研与决策', 'Data & Spreadsheet': '数据与表格', 'General task': '通用任务',

  // Steps
  'Make': '制作', 'Fix': '修复', 'Refine': '打磨', 'Revise': '修改', 'Correct': '更正', 'Improve': '改进', 'Teach': '讲解', 'Analyse': '分析', 'Audit': '审核', 'Decide': '决定',
  'Clarify requirements': '理清需求', 'Spec and design': '规格与设计', 'Implement and test': '实现并测试', 'Independent verification': '独立验证', 'Build and verify': '构建并验证',
  'Define done': '定好完成标准', 'Do the work': '执行任务', 'Work and verify': '执行并验证', 'Check evidence': '核查证据', 'Check the figures': '核对数字',
  'Clarify workflow plan': '理清工作流方案', 'Save and verify workflow': '保存并验证工作流',
  'Build the parts': '分块构建', 'Review the parts': '分块评审', 'Fix what the reviews found': '修复评审发现的问题', 'Fix what the check found': '修复核查发现的问题',
  'Build the deck': '制作幻灯片', 'Cold read': '陌生读者通读', 'Walk through it': '实际走查', 'Fix what the walk-through found': '修复走查发现的问题', 'If needed': '需要时', 'today': '今天', 'yesterday': '昨天', 'What should the agent do with this browser page?': '要让 Agent 对这个网页做什么？',

  // Skills
  'Analyse data': '分析数据', 'Decision memo': '决策备忘', 'Distinct design': '有辨识度的设计', 'Done-when list': '完成标准清单', 'Find the root cause': '找到根本原因',
  'Follow what is there': '沿用现有做法', 'Outline first': '先列大纲', 'Plain words': '通俗表达', 'Plan in parts': '分块规划', 'Prove it before done': '先验证再交付',
  'Small safe change': '最小安全改动', 'Sources for facts': '事实有出处', 'Take review findings': '处理评审意见', 'Test first': '先写测试', 'Art direction': '艺术方向',
  'Generative art': '生成艺术', 'Workflow authoring': '编写工作流', 'Build a spreadsheet': '制作电子表格', 'Financial data': '财务数据', 'Split into parts': '拆分任务',
  'Research a question': '研究一个问题', 'Make a deck': '制作幻灯片', 'Course map': '课程地图', 'Quiz and flashcards': '测验与闪卡', 'Teach step by step': '循序讲解',
  'Design every state': '设计每种状态', 'Ask only what only you know': '只问你才知道的事', 'Pick a direction': '选定方向', 'Plan an implementation': '规划实现方案',
  'Design a web page': '设计网页', 'Tests with every change': '每次改动都带测试', 'Draft a document': '起草文档', 'Work with PDFs': '处理 PDF', 'Cite papers': '引用论文',
  'Make a presentation': '制作演示文稿', 'Test a web app': '测试网页应用', 'Fact-check a document': '核实文档事实', 'Write the brief': '写清任务说明', 'Review plan': '评审计划',
  'Write a status update': '撰写进展更新', 'Debug a problem': '排查问题',

  // Challengers
  'Acceptance review': '验收检查', 'Code review': '代码评审', 'Cold reader': '陌生读者', 'Numbers tie out': '数字核对', 'Plan review': '计划评审', 'Source check': '来源核查',
  'Fresh eye': '旁观者视角', 'Data and spreadsheet audit': '数据与表格审核', 'Financial figures': '财务数字核查', 'Counter-evidence': '反面证据', 'Story check': '叙事检查',
  'Bug fix review': '修复评审', 'Learner test': '学习者试学', 'UI walk-through': '界面走查', "Devil's advocate": '反方观点', 'Simpler way': '更简单的做法',
  'Screen walkthrough': '屏幕走查', 'Accessibility check': '无障碍检查', 'Matches the drawing': '与画稿一致', 'Code correctness': '代码正确性', 'Security check': '安全检查',
  'Document proofread': '文档校对', 'Slides design': '幻灯片设计', 'Source verification': '来源验证', 'Citation check': '引用核查', 'Claim strength': '论断力度',
  'Spreadsheet audit': '表格审核', 'Chart accuracy': '图表准确性', 'Every language': '每种语言', 'Ready to ship': '发布就绪', 'Handover check': '交接检查',
  'Data privacy': '数据隐私', 'Upgrade compatibility': '升级兼容性', 'Regression review': '回归检查',

  // How they work, and the hints on the cards for a new one
  'The agent builds': 'Agent 来做', 'Independent AI checks': '另一个 AI 来检查', 'Write once': '写一次', 'Verified output': '核实过的成果', 'Verified': '核实过',
  'Write what a second pair of eyes should check, or ask AI to draft one.': '写下要请另一双眼睛检查什么，也可以让 AI 起草。',
  'Write a craft rule once; add it to any task or keep it always on.': '把做事的规矩写一次，加到任何任务里，或者一直开着。',
  'Chain work, review, and fixes into reusable Markdown steps.': '把执行、评审和修复串成可以反复使用的步骤。',
  'Auto picks an independent high-quality AI from a different model family than the builder.': '自动时，会选一个与执行者不同厂商的高质量 AI。',
  'Core Autopilot Skill — guides every autonomous run cleanly.': 'Autopilot 的核心技能，每次自动运行都会用到。', 'Example in action': '实际例子',
}, [
  [/^Step (\d+)\/(\d+) · (.+)$/, (_, n, all, name) => `第 ${n}/${all} 步 · ${linesT(name)}`],
  [/^What should change in “(.+)”\?$/, '“$1”要改什么？'],
  [/^Try on (.+)$/, '在 $1 上试试'],
]);
