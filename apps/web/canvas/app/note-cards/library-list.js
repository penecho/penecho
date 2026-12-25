// The list of notes.
  function noteLibraryTagRender() {
    const panel = noteCards.panel;
    if (!panel?.tagNav) return;
    const LIMIT = 12, focused = panel.tagNav.contains(document.activeElement) ? document.activeElement.dataset.tagId : null,
      tags = [...panel.page.tags].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
    if (panel.tag && !tags.some(tag => tag.id === panel.tag)) tags.push({ id:panel.tag, label:panel.tag, count:0 });
    // The most used tags come first; the active tag stays visible while the rest are collapsed.
    const shown = panel.tagsExpanded || tags.length <= LIMIT ? tags : tags.filter((tag, index) => index < LIMIT || tag.id === panel.tag);
    panel.tagSidebar.hidden = !tags.length;
    panel.tagNav.textContent = "";
    for (const tag of shown) {
      const button = noteChip(`#${tag.label}`, "", "note-tag-chip", () => noteLibraryChooseTag(tag.id), noteCopy(`${tag.label} · ${tag.count} cards`, `${tag.label} · ${tag.count} 张`));
      button.dataset.tagId = tag.id;
      button.setAttribute("aria-pressed", String(panel.tag === tag.id));
      panel.tagNav.append(button);
    }
    if (tags.length > LIMIT) {
      const more = noteChip(panel.tagsExpanded ? noteCopy("Show less", "收起") : noteCopy(`+${tags.length - shown.length} more`, `+${tags.length - shown.length} 更多`), "", "note-tag-chip note-tag-more", () => { panel.tagsExpanded = !panel.tagsExpanded; noteLibraryTagRender(); panel.tagNav.querySelector(".note-tag-more")?.focus({preventScroll:true}); });
      more.setAttribute("aria-expanded", String(Boolean(panel.tagsExpanded)));
      panel.tagNav.append(more);
    }
    if (focused) panel.tagNav.querySelector(`[data-tag-id="${CSS.escape(focused)}"]`)?.focus({preventScroll:true});
  }
  function noteLibraryCategoryRender(entries, categories, counts) {
    const panel = noteCards.panel;
    if (!panel?.categoryNav) return;
    const focused = panel.categoryNav.contains(document.activeElement) ? document.activeElement.dataset.categoryId : null;
    panel.categoryNav.textContent = "";
    for (const category of [{ id:"", label:noteCopy("All categories", "全部分类"), icon:"▦" }, ...categories]) {
      const total = category.id ? counts.get(category.id) || 0 : panel.page.categoryTotal ?? panel.page.totalSaved ?? entries.length;
      if (category.id && !total && (panel.tag || !category.custom) && panel.category !== category.id) continue;
      const button = noteChip(category.label, category.icon, "note-category-nav-item", () => noteLibraryChooseCategory(category.id)), count = document.createElement("small");
      button.dataset.categoryId = category.id;
      button.setAttribute("aria-current", panel.category === category.id ? "page" : "false");
      button.style.setProperty("--note-chip-color", category.color || "#475569");
      count.textContent = String(total); button.append(count); panel.categoryNav.append(button);
    }
    if (focused !== null) panel.categoryNav.querySelector(`[data-category-id="${CSS.escape(focused)}"]`)?.focus({preventScroll:true});
  }
  function noteLibraryRender() {
    const panel = noteCards.panel, NOTE = noteCardRuntime();
    if (!panel || panel.initializing || !noteCards.entries || !NOTE) return;
    if (panel.page.key !== noteLibraryViewKey(panel)) { void noteLibraryRequestPage({ reset:true }); return; }
    const entries = panel.page.ids.map(id => noteCards.entries.find(entry => entry.id === id)).filter(entry => entry?.saved !== false && entry?.note), categories = noteCategories(),
      counts = new Map(panel.page.categories.map(category => [category.id, category.count]));
    for (const category of panel.page.categories) if (!categories.some(item => item.id === category.id)) categories.push({ ...category, custom:true });
    for (const entry of entries) {
      const category = entry.note.category;
      if (category?.id && !categories.some(item => item.id === category.id)) categories.push({ ...category, custom:true });
    }
    panel.count.textContent = noteCopy(`${panel.page.totalSaved ?? entries.length} cards`, `${panel.page.totalSaved ?? entries.length} 张`);
    noteLibraryCount();
    noteLibraryCategoryRender(entries, categories, counts);
    noteLibraryTagRender();
    if (noteCards.review) { noteReviewRender(); return; }
    panel.filters.textContent = "";
    panel.filters.append(
      ...(!panel.embedded ? [noteLibraryFilterButton(noteCopy("All", "全部"), "", !panel.category && !panel.tag && !panel.bookmarked, () => { panel.category = ""; panel.tag = ""; panel.bookmarked = false; noteLibraryRender(); })] : []),
      noteLibraryFilterButton(noteCopy("Bookmarked", "收藏"), "★", panel.bookmarked, () => { panel.bookmarked = !panel.bookmarked; noteLibraryRender(); }),
    );
    for (const category of panel.embedded ? [] : categories) {
      const total = counts.get(category.id) || 0;
      if (!total && (panel.tag || !category.custom) && panel.category !== category.id) continue;
      panel.filters.append(noteLibraryFilterButton(`${category.label}${total ? ` ${total}` : ""}`, category.icon, panel.category === category.id, () => { panel.category = panel.category === category.id ? "" : category.id; noteLibraryRender(); }, category.color));
    }
    if (!panel.embedded) panel.filters.append(noteChip(noteCopy("Category", "分类"), "+", "note-filter note-filter-add", () => noteLibraryAddCategory(), noteCopy("Add a category", "添加分类")));
    for (const tag of panel.embedded ? [] : panel.page.tags) panel.filters.append(noteLibraryFilterButton(tag.label, "#", panel.tag === tag.id, () => noteLibraryChooseTag(tag.id)));
    const query = panel.input.value, ranked = NOTE.rankNotes(entries, { query, sort:panel.sort.value, category:panel.category, tag:panel.tag, bookmarked:panel.bookmarked }),
      hasFilters = noteLibraryHasFilters(query),
      read = entries.filter(entry => entry.llm?.basis === "metadata" && !entry.llm.stale).length, now = Date.now(),
      due = panel.page.dueCount ?? entries.filter(entry => entry.note.style === "card" && (!Number.isFinite(entry.review?.due) || entry.review.due <= now)).length;
    panel.sort.querySelector('option[value="smart"]').textContent = hasFilters ? noteCopy("Smart · PenEchoLLM", "智能 · PenEchoLLM") : noteCopy("Smart", "智能");
    panel.status.textContent = panel.sort.value === "smart"
      ? (hasFilters && typeof penIntelRemote === "function" && penIntelRemote() ? noteCopy(`PenEchoLLM · title & attributes · ${read}/${entries.length}`, `PenEchoLLM · 标题和属性 · ${read}/${entries.length}`) : noteCopy(`Local ranking · ${due} due for review`, `本地排序 · ${due} 张待复习`))
      : noteCopy(`${ranked.length} shown · ${due} due for review`, `显示 ${ranked.length} 张 · ${due} 张待复习`);
    if (panel.page.pending) panel.status.textContent = entries.length ? noteCopy("Refreshing…", "正在更新……") : noteCopy("Loading…", "正在读取……");
    else if (panel.page.error) panel.status.textContent = panel.page.error;
    panel.grid.setAttribute("aria-busy", String(Boolean(panel.page.pending)));
    const restoringScroll = panel.restoreScrollTop != null, scrollTop = panel.restoreScrollTop ?? panel.grid.scrollTop;
    delete panel.restoreScrollTop;
    panel.thumbObserver?.disconnect();
    const children = [], retained = new Set();
    panel.tiles ||= new Map();
    if (!ranked.length && !panel.page.pending && !panel.page.error) {
      const empty = document.createElement("div");
      empty.className = "note-library-empty";
      const strong = document.createElement("strong"), text = document.createElement("span");
      strong.textContent = hasFilters ? noteCopy("No matching cards", "没有匹配的卡片") : noteCopy("No note cards yet", "还没有笔记卡片");
      text.textContent = hasFilters ? noteCopy("Try another word or clear the filters.", "换个关键词，或清除筛选。") : noteCopy("Lasso anything on the Canvas, then choose Organize as Note in the Suggest Bar.", "在画布上圈选内容，然后在建议栏中选择“整理为笔记”。");
      empty.append(strong, text);
      children.push(empty);
    }
    const viewKey = noteLibraryViewKey(panel), viewChanged = panel.viewKey !== viewKey;
    if (viewChanged) panel.viewKey = viewKey;
    panel.ranked = ranked;
    for (const item of ranked) {
      const entry = item.entry, key = JSON.stringify([entry.digest,entry.note.title,entry.note.summary,entry.note.category,entry.note.bookmarked,
        entry.note.style,entry.storage,item.due,entry.llm?.importance,panel.selectedId===entry.id,state.language]);
      let cached = panel.tiles.get(entry.id);
      if (!cached || cached.key !== key || cached.thumb !== entry.thumb) {
        const fresh = noteLibraryTile(item);
        if (cached) {
          // Keep the button and scroll target alive while a preview or backup
          // status changes; replacing the whole grid interrupts wheel input.
          cached.tile.replaceChildren(...fresh.childNodes);
          for (const attr of fresh.attributes) if (attr.name !== "style") cached.tile.setAttribute(attr.name,attr.value);
          cached.tile.style.setProperty("--note-tile-color",fresh.style.getPropertyValue("--note-tile-color"));
        } else cached = {tile:fresh};
        Object.assign(cached,{key,thumb:entry.thumb});
        panel.tiles.set(entry.id,cached);
      }
      retained.add(entry.id);
      children.push(cached.tile);
      if (!entry.thumb || entry.thumbDigest !== noteThumbKey(entry)) panel.thumbObserver?.observe(cached.tile);
    }
    for (const id of panel.tiles.keys()) if (!retained.has(id)) panel.tiles.delete(id);
    if (panel.page.nextOffset !== null || panel.page.error) {
      const more = noteChip(panel.page.pending ? noteCopy("Loading…", "正在读取……") : panel.page.error ? noteCopy("Retry", "重试") : noteCopy("Load more", "加载更多"), "", "note-library-page-more",
        () => void noteLibraryRequestPage({reset:Boolean(panel.page.error && panel.page.nextOffset === null)}));
      more.disabled = Boolean(panel.page.pending);
      children.push(more);
    }
    let cursor = panel.grid.firstChild;
    for (const child of children) {
      if (child === cursor) cursor = cursor.nextSibling;
      else panel.grid.insertBefore(child,cursor);
    }
    while (cursor) { const next = cursor.nextSibling; cursor.remove(); cursor = next; }
    if (!viewChanged || restoringScroll) panel.grid.scrollTop = scrollTop;
    if (panel.focusId) {
      const focused = panel.grid.querySelector(`[data-note-id="${CSS.escape(panel.focusId)}"]`);
      focused?.scrollIntoView({ block:"nearest" });
      panel.focusId = "";
    }
    noteLibraryDetailRender();
  }
  function noteLibraryTile({ entry, due }) {
    const note = entry.note, tile = document.createElement("button"), band = document.createElement("span"), chip = document.createElement("span"), title = document.createElement("strong"),
      snippet = document.createElement("span"), foot = document.createElement("span"), color = note.category?.color || note.accent || "#475569";
    tile.type = "button";
    tile.className = `note-tile note-tile--${note.style}${note.bookmarked ? " is-bookmarked" : ""}${noteCards.panel?.selectedId === entry.id ? " is-selected" : ""}`;
    tile.dataset.noteId = entry.id;
    tile.setAttribute("role", "listitem");
    tile.style.setProperty("--note-tile-color", color);
    if (entry.thumb) {
      const image = document.createElement("img");
      image.src = entry.thumb;
      image.alt = "";
      image.className = "note-tile-thumb";
      tile.append(image);
    } else {
      band.className = "note-tile-band";
      chip.className = "note-tile-chip";
      chip.textContent = note.category ? `${note.category.icon || "●"} ${note.category.label}` : note.style === "card" ? noteCopy("Knowledge card", "知识卡片") : noteCopy("Note", "笔记");
      title.className = "note-tile-title";
      title.textContent = note.title;
      snippet.className = "note-tile-snippet";
      snippet.textContent = noteCardRuntime().searchText({ ...note, title:"", category:null, tags:[] }).replace(/\s+/g, " ").trim().slice(0, 160);
      band.append(chip);
      tile.append(band, title, snippet);
      const media = note.blocks.find(block => (block.type === "ink" || block.type === "image") && block.src);
      if (media) { const image = document.createElement("img"); image.src = media.src; image.alt = ""; image.className = "note-tile-media"; tile.append(image); }
    }
    foot.className = "note-tile-foot";
    for (const status of noteLibraryStorageLabels(entry)) {
      const badge = document.createElement("span"); badge.className = "note-tile-due note-tile-storage"; badge.textContent = status.label; badge.title = status.title; foot.append(badge);
    }
    if (due && note.style === "card") { const badge = document.createElement("span"); badge.className = "note-tile-due"; badge.textContent = noteCopy("Review", "复习"); foot.append(badge); }
    if (entry.llm?.importance >= 0.7) { const badge = document.createElement("span"); badge.className = "note-tile-key"; badge.textContent = "✦"; badge.title = noteCopy("PenEchoLLM: key card", "PenEchoLLM：关键卡片"); foot.append(badge); }
    if (foot.childElementCount) tile.append(foot);
    tile.setAttribute("aria-label", [note.title, note.category?.label, note.bookmarked ? noteCopy("bookmarked", "已收藏") : ""].filter(Boolean).join(" · "));
    tile.addEventListener("click", () => { if (!noteCards.panel) return; noteCards.panel.selectedId = entry.id; noteLibraryRender(); });
    tile.addEventListener("dblclick", () => noteLibraryReadEntry(entry));
    return tile;
  }
  function noteLibraryDetailRender() {
    const panel = noteCards.panel;
    if (!panel) return;
    const entry = noteCards.entries.find(item => item.id === panel.selectedId), detail = panel.detail;
    detail.textContent = "";
    detail.hidden = !entry;
    if (!entry) return;
    const note = entry.note, info = document.createElement("div"), header = document.createElement("header"), title = document.createElement("h3"), kindLabel = document.createElement("span"), actions = document.createElement("div"), secondary = document.createElement("div");
    info.className = "note-detail-info";
    header.className = "note-detail-header";
    kindLabel.className = "note-detail-kind";
    kindLabel.textContent = note.style === "card" ? noteCopy("Knowledge card", "知识卡片") : noteCopy("Work note", "工作笔记");
    title.textContent = note.title;
    const kind = entry.llm?.kind ? noteCardRuntime().NOTE_KINDS[entry.llm.kind] : null;
    header.append(kindLabel, title);
    if (note.tags?.length) {
      const tags = document.createElement("div"); tags.className = "note-detail-tags";
      for (const tag of note.tags) { const label = document.createElement("span"); label.textContent = `#${tag}`; tags.append(label); }
      header.append(tags);
    }
    info.append(header);
    if (note.summary) { const summary = document.createElement("p"); summary.className = "note-detail-summary"; summary.textContent = note.summary; info.append(summary); }
    actions.className = "note-detail-actions";
    secondary.className = "note-detail-secondary";
    const share = noteChip(noteCopy("Share", "分享"), "", "note-detail-action note-detail-share", () => void noteLibraryShareEntry(entry));
    share.insertAdjacentHTML("afterbegin", OBJECT_CHROME_ICONS.share);
    actions.append(
      noteChip(noteCopy("Read", "单独浏览"), "↗", "note-detail-action primary", () => noteLibraryReadEntry(entry)),
      noteChip(noteCopy("Add to current canvas", "添加到当前画布"), "+", "note-detail-action", () => void noteLibraryAddToCanvas(entry)),
      share,
      noteChip(t("downloadPdf"), "↓", "note-detail-action note-detail-pdf", event => void noteLibraryDownloadPdf(entry, event.currentTarget)),
    );
    secondary.append(
      noteChip(note.bookmarked ? noteCopy("Bookmarked", "已收藏") : noteCopy("Bookmark", "收藏"), note.bookmarked ? "★" : "☆", `note-detail-action${note.bookmarked ? " active" : ""}`, () => noteLibraryToggleBookmark(entry)),
      ...(note.style === "card" ? [noteChip(noteCopy("Review now", "现在复习"), "↻", "note-detail-action", () => noteReviewStart([entry.id]))] : []),
      ...(entry.locator || canvasDocuments.records.has(entry.documentId) ? [noteChip(noteCopy("Source canvas", "原画布"), "↗", "note-detail-action note-detail-source", () => void openNoteLibraryEntry(entry))] : []),
    );
    const categoryRow = document.createElement("label"), categorySelect = document.createElement("select"), categoryLabel = document.createElement("span");
    categoryRow.className = "note-detail-category";
    categoryLabel.textContent = note.category && note.categorySource !== "user" ? noteCopy("Category (auto)", "分类（自动）") : noteCopy("Category", "分类");
    for (const category of noteCategories()) { const option = document.createElement("option"); option.value = category.id; option.textContent = `${category.icon} ${category.label}`; categorySelect.append(option); }
    if (!note.category) { const option = document.createElement("option"); option.value = ""; option.textContent = noteCopy("Not assigned yet", "尚未分配"); categorySelect.prepend(option); }
    categorySelect.value = note.category?.id || "";
    categorySelect.addEventListener("change", () => { if (categorySelect.value) noteLibrarySetCategory(entry, categorySelect.value); });
    categoryRow.append(categoryLabel, categorySelect);
    const properties = document.createElement("div"), storage = document.createElement("div"), storageLabel = document.createElement("span"), badges = document.createElement("div");
    properties.className = "note-detail-properties";
    storage.className = "note-detail-storage";
    storageLabel.textContent = noteCopy("Saved", "保存状态");
    badges.className = "note-detail-storage-badges";
    for (const status of noteLibraryStorageLabels(entry)) {
      const badge = document.createElement("span"); badge.textContent = status.label; badge.title = status.title; badge.setAttribute("aria-label", status.title); badges.append(badge);
    }
    storage.append(storageLabel, badges);
    properties.append(categoryRow, storage);
    if (entry.storage?.pending || ["pending", "conflict", "other-account", "signed-out"].includes(entry.storage?.cloud)) {
      const status = document.createElement("p"); status.className = "note-detail-storage-note";
      status.textContent = noteLibraryStorageLabels(entry).filter(item => item.label !== noteCopy("Server", "服务器") || entry.storage.cloud === "signed-out").map(item => item.title).join(" · ");
      if (status.textContent) properties.append(status);
    }
    info.append(actions, secondary, properties);
    const signals = entry.llm && !entry.llm.stale ? entry.llm : null;
    if (signals) {
      const bars = document.createElement("div");
      bars.className = "note-detail-signals";
      for (const [key, en, zh] of signals.basis === "metadata" ? [["priority", "Browse priority", "浏览优先度"]] : [["importance", "Key knowledge", "关键程度"], ["complete", "Self-contained", "完整度"], ["review", "Worth reviewing", "复习价值"]]) {
        if (!Number.isFinite(signals[key])) continue;
        const row = document.createElement("span"), label = document.createElement("span"), meter = document.createElement("span"), fill = document.createElement("span");
        row.className = "note-signal";
        label.textContent = noteCopy(en, zh);
        meter.className = "note-signal-meter";
        fill.style.setProperty("--note-signal", `${Math.round(signals[key] * 100)}%`);
        meter.append(fill);
        row.append(label, meter);
        bars.append(row);
      }
      const source = document.createElement("small");
      source.textContent = signals.basis === "metadata" ? noteCopy("PenEchoLLM · title and attributes", "PenEchoLLM · 基于标题和属性") : kind ? noteCopy(`Read by PenEchoLLM · ${kind.en}`, `由 PenEchoLLM 评估 · ${kind.zh}`) : noteCopy("Read by PenEchoLLM", "由 PenEchoLLM 评估");
      bars.append(source);
      info.append(bars);
    }
    info.append(noteChip(noteCopy("Remove from Notes & Cards", "从 Notes & Cards 移除"), "", "note-detail-action note-detail-remove", () => noteLibraryRequestForget(entry), noteCopy("Remove the library copy; the original card stays on its canvas", "移除资料库副本；原画布中的卡片保留")));
    detail.append(info);
  }
  function noteLibraryToggleBookmark(entry) {
    const widget = entry.documentId === canvasDocumentsCurrent().id ? (state.widgets || []).find(item => item.id === entry.objectId && noteCardWidget(item)) : null;
    if (widget) { noteToggleBookmark(widget); return; }
    const current = noteCards.entries.find(item => item.id === entry.id);
    if (!current) return;
    current.note = { ...current.note, bookmarked:!current.note.bookmarked };
    if (!current.note.bookmarked) delete current.note.bookmarked;
    // Applied to the card itself when its Canvas opens next.
    current.pendingBookmark = Boolean(current.note.bookmarked);
    noteLibraryPut(current);
    noteLibraryRender();
  }
  function noteLibraryStorageLabels(entry) {
    const storage = entry.storage || {}, labels = [];
    if (storage.server) labels.push({label:noteCopy("Server", "服务器"), title:storage.pending ? noteCopy("Server backup exists; saving the latest change", "服务端已有独立备份；正在保存最新修改") : storage.cloud==="signed-out" ? noteCopy("Saved independently on the server. Sign in for automatic Cloud backup.", "已独立保存到服务端，不依赖画布；登录云端后自动备份") : noteCopy("Saved independently on the server", "已独立保存到服务端，不依赖画布")});
    else if (storage.pending || !storage.cloud) labels.push({label:noteCopy("Saving", "待保存"),title:noteCopy("Waiting for a durable backup", "正在等待服务端保存确认")});
    if (storage.cloud === "saved" && !storage.pending) labels.push({label:noteCopy("Cloud", "云端"), title:noteCopy("Backed up to your Cloud account", "已备份到当前云端账号")});
    else if (storage.cloud === "conflict") labels.push({label:noteCopy("Conflict", "同步冲突"),title:noteCopy("Both copies are retained; Cloud was not overwritten", "本机和云端两份内容均保留，云端未被覆盖")});
    else if (storage.cloud === "pending" || storage.cloud === "saved" && storage.pending) labels.push({label:noteCopy("Pending", "待同步"),title:noteCopy("Cloud backup is pending and will retry automatically", "等待云端备份，将自动重试")});
    else if (storage.cloud === "other-account") labels.push({label:noteCopy("Cloud account", "原云端账号"),title:noteCopy("Backed up under the previous account; sign in to that account to sync", "备份属于原云端账号，登录原账号后同步")});
    return labels;
  }
  async function noteLibrarySaveWidget(widget) {
    try {
      await noteLibraryUpsertWidget(widget, {restore:true});
      await noteLibraryPersist();
      renderNoteChooser(); noteLibraryCount(); requestRender();
      setStatus(noteCopy("Saved to Notes & Cards", "已保存到 Notes & Cards"));
    } catch { setStatus(noteCopy("Notes & Cards backup is pending. Please retry.", "Notes & Cards 备份尚未完成，请重试。")); }
  }
  async function noteLibraryAddToCanvas(entry) {
    try {
      const existing = (state.widgets || []).find(widget => noteCardWidget(widget) && noteLibraryId(canvasDocumentsCurrent().id, widget.id) === entry.id);
      if (existing) { closeNoteLibrary({library:true}); canvasAgentFrameRegion(widgetBox(existing),120); return; }
      await noteCardInsert({...structuredClone(entry.note),libraryId:entry.id});
      closeNoteLibrary({library:true});
      setStatus(noteCopy("Added to the current canvas", "已添加到当前画布"));
    } catch (error) { setStatus(String(error.message || error)); }
  }
