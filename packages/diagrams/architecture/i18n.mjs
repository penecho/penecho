const COPY = Object.freeze({
  en:Object.freeze({
    exportNav:'Diagram export', viewNav:'Diagram view', locateNode:'Locate node', locateNodePlaceholder:'Locate node…',
    overview:'Overview', zoomOut:'Zoom out', zoomIn:'Zoom in',
    mapHelp:'Diagram; when zoomed in, use the mouse wheel, trackpad, or scrollbars to browse. Press Home to return to the overview.',
    nodeDetails:'Node details', participantDetails:'Participant details', messageDetails:'Message details', closeDetails:'Close details', related:'Related connections',
    svgEncodeFailed:'Could not encode the SVG', pngEncodeFailed:'Could not encode the PNG', exportFailed:detail=>`Export failed: ${detail}`,
    layoutModuleLoadFailed:'The local layout module could not load', layoutCancelled:'Layout was cancelled',
    layoutTimeout:'Layout timed out. Reduce the number of entities and connections in this view.',
    failedMessage:(kind,detail)=>`${kind}: ${detail}`,
    loading:Object.freeze({architecture:'Laying out architecture diagram…',sequence:'Laying out sequence diagram…',workflow:'Laying out workflow…'}),
    failed:Object.freeze({architecture:'Architecture diagram could not be completed',sequence:'Sequence diagram could not be completed',workflow:'Workflow could not be completed'}),
    editNav:'Edit diagram', add:Object.freeze({workflow:'Add step',sequence:'Add participant',architecture:'Add component'}),
    rename:'Rename', remove:'Remove', undo:'Undo', redo:'Redo', nameField:'Name',
    newEntity:Object.freeze({workflow:'New step',sequence:'New participant',architecture:'New component'}),
    newMessage:'New message', newBranch:n=>`Option ${n}`,
    arrangeNav:'Arrange diagram', directionGroup:'Direction', directionAuto:'Auto', directionAcross:'Across', directionDown:'Down',
    noDirection:'A sequence always reads across', arrangeFit:'Fit to width', arrangeOnResize:'Auto-fit', arrangeFitHint:'Lay the diagram out again for the current width', arrangeFitted:'The diagram already fits this width', arrangeAutoHint:'Lay the diagram out again whenever the Widget changes width', selectFirst:'Select a box first',
    arrangeStale:'The Widget changed width', resetArrange:'Reset positions', resetArrangeHint:'Put dragged boxes back in their automatic places', resetArrangeNone:'No box has been dragged',
    dragHint:Object.freeze({workflow:'Drag a box to move it',architecture:'Drag a box to move it',sequence:'Drag a participant to change the order'}),
    link:'Link', linkHint:'Click the box to link to. Esc to stop.', describe:'Describe', describeSubtitle:'Subtitle', describeText:'Description, one line per row',
    save:'Save', cancel:'Cancel', themeGroup:'Theme', themeName:Object.freeze({slate:'Slate',vivid:'Vivid',ocean:'Ocean',sand:'Sand'}), lineField:'Line text', newLoop:'Again',
    refused:Object.freeze({tooMany:max=>`A diagram can have at most ${max} boxes.`,tooManyLinks:'This diagram already has the most lines it can hold.',
      lastEntity:'A diagram needs at least one box.',noMessages:'A sequence needs at least one message.',emptyName:'A name cannot be empty.',
      nameTooLong:'This text is too long.',branches:'A decision, split or join needs at least two branches.',unknownEntity:'That box is no longer in the diagram.',
      invalid:'This change would break the diagram, so it was not made.',layoutFailed:'The diagram could not be arranged with this change, so it was not made.',
      saveFailed:'The change could not be saved, so it was undone.',
      labelNeeded:'This line needs a text.',labelTaken:'Another line from this decision already has this text.',unknownLink:'That line is no longer in the diagram.',
      linkExists:'These boxes are already linked this way.',selfLink:'A box cannot link to itself.',endNoOut:'Nothing can follow an end.',
      startNoIn:'Nothing can lead into a start.',oneWayOut:'A start or join has only one way out.',tooManyLines:'A description can have at most 12 lines.',
      tooLarge:'The diagram would be too large to save, so the change was not made.'}),
    moduleFailed:Object.freeze({architecture:'Architecture rendering module failed to load. Reload and try again.',sequence:'Sequence rendering module failed to load. Reload and try again.',workflow:'Workflow rendering module failed to load. Reload and try again.'}),
  }),
  zh:Object.freeze({
    exportNav:'图表导出', viewNav:'图表视图', locateNode:'定位节点', locateNodePlaceholder:'定位节点…',
    overview:'总览', zoomOut:'缩小', zoomIn:'放大',
    mapHelp:'图表；放大后使用鼠标滚轮、触控板或滚动条浏览，按 Home 返回总览。',
    nodeDetails:'节点详情', participantDetails:'参与者详情', messageDetails:'消息详情', closeDetails:'关闭详情', related:'相关关系',
    svgEncodeFailed:'无法编码 SVG', pngEncodeFailed:'PNG 编码失败', exportFailed:detail=>`导出失败：${detail}`,
    layoutModuleLoadFailed:'本地布局模块加载失败', layoutCancelled:'布局已取消',
    layoutTimeout:'布局超时，请减少当前视图中的实体和关系',
    failedMessage:(kind,detail)=>`${kind}：${detail}`,
    loading:Object.freeze({architecture:'正在布局架构图…',sequence:'正在布局时序图…',workflow:'正在布局流程图…'}),
    failed:Object.freeze({architecture:'架构图未能完成',sequence:'时序图未能完成',workflow:'流程图未能完成'}),
    editNav:'编辑图表', add:Object.freeze({workflow:'添加步骤',sequence:'添加参与者',architecture:'添加组件'}),
    rename:'重命名', remove:'删除', undo:'撤销', redo:'重做', nameField:'名称',
    newEntity:Object.freeze({workflow:'新步骤',sequence:'新参与者',architecture:'新组件'}),
    newMessage:'新消息', newBranch:n=>`选项 ${n}`,
    arrangeNav:'排列图表', directionGroup:'方向', directionAuto:'自动', directionAcross:'横向', directionDown:'纵向',
    noDirection:'时序图始终横向排列', arrangeFit:'适应宽度', arrangeOnResize:'自动适应', arrangeFitHint:'按当前宽度重新排列图表', arrangeFitted:'图表已适应当前宽度', arrangeAutoHint:'组件宽度改变时自动重新排列', selectFirst:'请先选择一个框',
    arrangeStale:'组件宽度已改变', resetArrange:'还原位置', resetArrangeHint:'把拖动过的框放回自动排列的位置', resetArrangeNone:'没有拖动过的框',
    dragHint:Object.freeze({workflow:'拖动框来移动',architecture:'拖动框来移动',sequence:'拖动参与者来调整顺序'}),
    link:'连线', linkHint:'点击要连到的框，按 Esc 取消。', describe:'描述', describeSubtitle:'副标题', describeText:'描述，每行一条',
    save:'保存', cancel:'取消', themeGroup:'主题', themeName:Object.freeze({slate:'石墨',vivid:'缤纷',ocean:'海蓝',sand:'暖沙'}), lineField:'连线文字', newLoop:'再来一次',
    refused:Object.freeze({tooMany:max=>`图表最多 ${max} 个框。`,tooManyLinks:'连线已达上限。',
      lastEntity:'图表至少需要一个框。',noMessages:'时序图至少需要一条消息。',emptyName:'名称不能为空。',
      nameTooLong:'文字太长。',branches:'判断、并行或汇合至少需要两条分支。',unknownEntity:'这个框已不在图表中。',
      invalid:'此更改会使图表无效，未作更改。',layoutFailed:'此更改后无法排列图表，未作更改。',
      saveFailed:'更改未能保存，已撤回。',
      labelNeeded:'这条连线需要文字。',labelTaken:'这个判断的另一条连线已经用了这个文字。',unknownLink:'这条连线已不在图表中。',
      linkExists:'这两个框已经这样连过了。',selfLink:'框不能连到自己。',endNoOut:'结束之后不能再有步骤。',
      startNoIn:'开始之前不能再有步骤。',oneWayOut:'开始或汇合只能有一条出口。',tooManyLines:'描述最多 12 行。',
      tooLarge:'图表会超出可保存的大小，未作更改。'}),
    moduleFailed:Object.freeze({architecture:'架构渲染模块加载失败，请重新加载。',sequence:'时序渲染模块加载失败，请重新加载。',workflow:'流程渲染模块加载失败，请重新加载。'}),
  }),
});

export function normalizeDiagramLanguage(value) {
  return String(value || '').toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

export function currentDiagramLanguage() {
  return normalizeDiagramLanguage(globalThis.__penechoDiagramLanguage || globalThis.document?.documentElement?.lang);
}

export function diagramCopy(language = currentDiagramLanguage()) {
  return COPY[normalizeDiagramLanguage(language)];
}

export function diagramError(code, details = {}) {
  return Object.assign(new Error(code), {diagramErrorCode:code, diagramErrorDetails:details});
}

export function diagramErrorMessage(error, copy) {
  if (error?.diagramErrorCode && typeof copy[error.diagramErrorCode] === 'string') return copy[error.diagramErrorCode];
  if (Array.isArray(error?.diagramErrorDetails?.issues)) return error.diagramErrorDetails.issues.map(issue=>localizeLayoutIssue(issue,copy)).join('; ');
  return String(error?.message || error || '');
}

export function localizeLayoutIssue(issue, copy) {
  if (copy !== COPY.zh) return String(issue);
  const patterns = [
    [/^Nodes overlap: (.+)$/,'节点重叠：$1'],
    [/^Missing route: (.+)$/,'缺少连线：$1'],
    [/^Diagonal route: (.+)$/,'连线不是正交路径：$1'],
    [/^Route crosses node: (.+)$/,'连线穿过节点：$1'],
    [/^Label crosses node: (.+)$/,'标签覆盖节点：$1'],
    [/^Labels overlap: (.+)$/,'标签重叠：$1'],
    [/^Route crosses label: (.+)$/,'连线穿过标签：$1'],
    [/^Route crosses frame title: (.+)$/,'连线穿过分组标题：$1'],
    [/^Frame title exceeds reserved space: (.+)$/,'分组标题超出预留空间：$1'],
    [/^Frame title crosses label: (.+)$/,'分组标题覆盖标签：$1'],
  ];
  for (const [pattern,replacement] of patterns) if (pattern.test(issue)) return String(issue).replace(pattern,replacement);
  return String(issue);
}

export function applyPanelCopy(root, copy) {
  root.querySelector('.pa-header nav:not([data-diagram-edit])')?.setAttribute('aria-label',copy.exportNav);
  const controls=root.querySelector('.pa-view-controls'), select=controls?.querySelector('select');
  controls?.setAttribute('aria-label',copy.viewNav);
  select?.setAttribute('aria-label',copy.locateNode);
  const placeholder=select?.querySelector('option[value=""]'); if(placeholder)placeholder.textContent=copy.locateNodePlaceholder;
  const overview=controls?.querySelector('[data-view="fit"]'); if(overview)overview.textContent=copy.overview;
  controls?.querySelector('[data-view="out"]')?.setAttribute('aria-label',copy.zoomOut);
  controls?.querySelector('[data-view="in"]')?.setAttribute('aria-label',copy.zoomIn);
  root.querySelector('.pa-map')?.setAttribute('aria-label',copy.mapHelp);
  const popover=root.querySelector('.pa-popover');
  if(popover&&!popover.dataset.detailKind)popover.setAttribute('aria-label',copy.nodeDetails);
}
