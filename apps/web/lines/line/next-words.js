// "Suggested next" in a person's words. A workflow writes each suggestion once, in English: a button and the
// request it sends (modules/workflows/library, "## Next"). A Chinese page shows and sends the Chinese below.
const NEXT_WORDS = [
  ['Make three variations', '做三个变体', 'Make three variations of this piece that keep its idea and change one thing each: the colour, the composition, the mood.', '为这件作品做三个变体：保留它的想法，每个只改一样，分别改颜色、构图和氛围。'],
  ['Export for use', '导出成品', 'Export the piece in the sizes and formats I am likely to need for print and screen, and list them.', '把作品按印刷和屏幕常用的尺寸和格式导出，并列出清单。'],
  ['Try it for me', '替我试用一遍', 'Run what was built the way a user would and show me what happens, with a screenshot where there is a page.', '像用户那样把做好的东西实际跑一遍，告诉我会发生什么；有页面的话附上截图。'],
  ['Chart the main result', '给主要结果画张图', 'Make one clear chart of the main result, with a title that states what it shows.', '为主要结果画一张清楚的图，标题直接说出它说明了什么。'],
  ['Explain it to my team', '讲给团队听', 'Write a short note for people new to the data: what we found, how sure we are, and what to do.', '给没看过数据的人写一段短说明：我们发现了什么、有多大把握、接下来该做什么。'],
  ['Make it shorter', '写短一点', 'Cut this to half its length without losing the point or the facts the reader needs.', '把篇幅减到一半，但保留重点和读者需要的事实。'],
  ['Write the summary', '写摘要', 'Write a one-paragraph summary of this for someone who will read nothing else.', '写一段摘要，给只会读这一段的人。'],
  ['Test the assumptions', '检验假设', 'Show how the answer changes when the three assumptions that matter most each move up and down, in one table.', '用一张表说明：最重要的三个假设各自上下变动时，结论会怎么变。'],
  ['Make it a spreadsheet', '做成电子表格', 'Put this analysis into a spreadsheet with the inputs on one sheet and live formulas, so I can change the assumptions myself.', '把这份分析放进电子表格：输入单独放一张表，公式能自动计算，这样我可以自己改假设。'],
  ['Run the release check', '做发布检查', 'Check what was built is ready to ship: every text in every language the app has, data from the version before loads, and every part is complete.', '检查做好的东西能不能发布：应用支持的每种语言文字都齐全，上一版的数据还能读取，每一处都做完整了。'],
  ['Walk me through it', '带我看一遍', 'Show me what was built, part by part, with where to click or what to run to see each one.', '把做好的东西一部分一部分展示给我看，并说明每一部分要点哪里、运行什么才能看到。'],
  ['Run the full tests', '跑完整测试', 'Run the project\'s full test suite around this fix and tell me if anything broke.', '围绕这次修复跑一遍项目的完整测试，告诉我有没有弄坏别的地方。'],
  ['Review this fix', '评审这次修复', 'Review the changes from this quick fix: edge cases, regressions, and whether its tests cover them.', '评审这次快速修复的改动：边界情况、回归，以及测试有没有覆盖到。'],
  ['Polish it', '打磨一下', 'Walk through this design on desktop and phone, cover its empty, error and long-content states, and fix what you find.', '在电脑和手机上把这个设计走一遍，补上空白、出错和内容很长时的状态，发现什么就修好什么。'],
  ['Show another direction', '换个方向看看', 'Design one more direction for the same page that differs clearly in layout and tone, so I can compare.', '为同一个页面再设计一个方向，布局和气质要明显不同，方便我比较。'],
  ['Build it into the app', '做进应用里', 'Build this design into the app\'s code, with its states and tests.', '把这个设计做进应用代码里，包括它的各种状态和测试。'],
  ['Build it into the app', '做进应用里', 'Build the chosen design into the app\'s code, with its states and tests.', '把选定的设计做进应用代码里，包括它的各种状态和测试。'],
  ['Go deeper on the top option', '深入看首选方案', 'Look closer at the recommended option: what it costs, what it takes to start, and what others who chose it ran into.', '仔细看看推荐的方案：要花多少钱、怎么起步、别人选了它以后踩过什么坑。'],
  ['Start on it', '开始动手', 'Turn the recommendation into a first piece of work and begin it.', '把建议变成第一项具体工作，并开始做。'],
  ['Shorten it', '缩短一半', 'Make a version with half the slides for a five-minute slot, keeping the message.', '做一个页数减半的版本，五分钟能讲完，保留核心信息。'],
  ['Prepare me for questions', '帮我准备问答', 'List the ten questions this audience is most likely to ask, with a short answer and the slide to show for each.', '列出这群听众最可能问的十个问题，每个附上简短回答和要展示的那一页。'],
  ['Check nothing else broke', '确认没影响别的', 'Run the project\'s tests around the files this fix touched and tell me if anything else changed behaviour.', '围绕这次修复碰过的文件跑一遍项目测试，确认其他行为都和以前一样。'],
  ['Quiz me', '考考我', 'Ask me ten questions on this, one at a time, wait for each answer, and tell me what to review at the end.', '就这些内容问我十个问题，一次问一个，等我回答，最后告诉我该复习什么。'],
  ['Plan my reviews', '安排复习计划', 'Make a review schedule for the next four weeks, spaced so I remember this, with what to do on each day.', '做一份接下来四周的复习计划，间隔安排得让我记得住，写清每天做什么。'],
  ['Go deeper on the hardest part', '把最难的部分讲透', 'Teach the part most learners find hardest in more depth, with three more worked examples.', '把大多数人觉得最难的部分讲得更深，再加三个完整例题。'],
];
const NEXT_ASK_ZH = Object.fromEntries(NEXT_WORDS.map(([, , ask, zh]) => [ask, zh]));
globalThis.linesAddPhrases?.({
  ...Object.fromEntries(NEXT_WORDS.flatMap(([label, labelZh, ask, askZh]) => [[label, labelZh], [ask, askZh]])),
  'The serious problems the check found.': '检查发现的严重问题。', 'The small problems the check left open.': '检查后还留着的小问题。',
}, [[/^Fix (\d+) serious findings?$/, '修好 $1 个严重问题'], [/^Fix (\d+) smaller findings?$/, '修好剩下的 $1 个小问题']]);

/** The request a click sends: what the page shows. Everything an agent or a person wrote stays word for word. */
const nextAsk = ask => typeof linesIsZh === 'function' && linesIsZh() && Object.hasOwn(NEXT_ASK_ZH, ask) ? NEXT_ASK_ZH[ask] : ask;
/** What a suggestion does. The hand-over PenEcho writes for the agent names a file, which says nothing to a person. */
const nextSay = ask => /^Fix the P0 and P1 findings from /.test(ask) ? 'The serious problems the check found.'
  : /^Fix the P2 and P3 findings from /.test(ask) ? 'The small problems the check left open.' : ask;
