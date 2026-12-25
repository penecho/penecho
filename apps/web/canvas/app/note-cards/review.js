// Going through notes one by one.
  // ---------- Review (knowledge cards, Leitner boxes) ----------
  async function noteReviewStart(ids = null) {
    const panel = noteCards.panel, now = Date.now();
    if (!panel) return;
    const filter = { query:panel.input.value.trim().slice(0,160), category:panel.category, tag:panel.tag || "", bookmarked:panel.bookmarked ? "1" : "0", sort:"review",style:"card",due:"1" };
    let entries = ids ? noteCards.entries.filter(entry => entry.saved !== false && ids.includes(entry.id))
      : noteCardRuntime().rankNotes(noteCards.entries, { query:filter.query, category:filter.category, tag:filter.tag, bookmarked:panel.bookmarked, sort:"review", style:"card" }).filter(item => item.due).map(item => item.entry);
    let more = false;
    if (!ids) {
      panel.status.textContent = noteCopy("Loading…", "正在读取……");
      try {
        const body = await noteLibraryFetch(`${noteLibraryApi()}?${new URLSearchParams({...filter,limit:String(NOTE_LIBRARY_PAGE_SIZE),offset:"0"})}`);
        if (noteCards.panel !== panel) return;
        entries = body.notes; more = body.nextOffset !== null;
        const byId = new Map(noteCards.entries.map(entry => [entry.id,entry]));
        for (const entry of entries) if (!byId.get(entry.id)?.localDirty) byId.set(entry.id,entry);
        noteCards.entries = [...byId.values()];
      } catch { if (noteCards.panel !== panel) return; }
    }
    const queue = entries.slice(0,40).map(entry => entry.id);
    if (!queue.length) { panel.status.textContent = noteCopy("Nothing is due. Every knowledge card is reviewed.", "没有待复习的卡片。"); return; }
    noteCards.review = { queue, index:0, revealed:false, done:0, started:now, more, filter };
    noteReviewRender();
  }
  async function noteReviewMore(review) {
    if (review.pending) return;
    review.pending = true;
    const panel = noteCards.panel;
    panel.status.textContent = noteCopy("Loading…", "正在读取……");
    try {
      await noteLibraryPersist();
      // Graded cards are no longer due. Read the first remaining page rather
      // than skipping an offset in a queue which shrinks after every grade.
      const body = await noteLibraryFetch(`${noteLibraryApi()}?${new URLSearchParams({...review.filter,limit:String(Math.min(NOTE_LIBRARY_PAGE_SIZE,40-review.done)),offset:"0"})}`);
      if (noteCards.review !== review || noteCards.panel !== panel) return;
      const byId = new Map(noteCards.entries.map(entry => [entry.id,entry]));
      for (const entry of body.notes) if (!review.queue.includes(entry.id)) {
        if (!byId.get(entry.id)?.localDirty) byId.set(entry.id,entry);
        review.queue.push(entry.id);
      }
      noteCards.entries = [...byId.values()];
      review.more = body.nextOffset !== null && review.index < review.queue.length;
    } catch { review.more = false; }
    finally {
      review.pending = false;
      if (noteCards.review === review && noteCards.panel === panel) { panel.reviewKey = ""; noteReviewRender(); }
    }
  }
  function noteReviewStop() {
    noteCards.review = null;
    if (noteCards.panel) { noteCards.panel.reviewCleanup?.(); noteCards.panel.reviewCleanup = null; noteCards.panel.reviewKey = ""; noteCards.panel.element.classList.remove("is-reviewing"); noteCards.panel.grid.hidden = false; }
    noteLibraryRender();
  }
  function noteReviewRender() {
    const panel = noteCards.panel, review = noteCards.review;
    if (!panel || !review) return;
    panel.element.classList.add("is-reviewing");
    const entry = noteCards.entries.find(item => item.id === review.queue[review.index]);
    const key = JSON.stringify([entry?.id, entry?.note, review.index, review.revealed, review.done, state.language]);
    if (panel.reviewKey === key) return;
    panel.reviewKey = key;
    panel.reviewCleanup?.(); panel.reviewCleanup = null;
    panel.grid.hidden = false;
    panel.detail.hidden = true;
    panel.grid.textContent = "";
    const stage = document.createElement("div");
    stage.className = "note-review";
    panel.grid.append(stage);
    if (!entry) {
      if (review.more && review.done < 40) { void noteReviewMore(review); return; }
      const done = document.createElement("div");
      done.className = "note-review-done";
      const strong = document.createElement("strong");
      strong.textContent = noteCopy(`Reviewed ${review.done} cards`, `已复习 ${review.done} 张卡片`);
      done.append(strong, noteChip(noteCopy("Back to library", "返回笔记库"), "", "note-detail-action primary", () => noteReviewStop()));
      stage.append(done);
      panel.status.textContent = "";
      return;
    }
    panel.status.textContent = noteCopy(`Card ${review.index + 1} of ${review.queue.length}`, `第 ${review.index + 1}/${review.queue.length} 张`);
    const note = entry.note, qa = note.blocks.find(block => block.type === "qa"), front = document.createElement("div"), prompt = document.createElement("strong"), hint = document.createElement("span");
    front.className = "note-review-front";
    front.style.setProperty("--note-tile-color", note.category?.color || "#2563eb");
    prompt.textContent = qa ? qa.question.replace(/\$/g, "") : note.title;
    hint.textContent = qa ? note.title : noteCopy("Recall the key idea of this card, then reveal it.", "先回忆这张卡片的要点，再查看。");
    front.append(prompt, hint);
    if (review.revealed) {
      const back = document.createElement("div"), frame = document.createElement("iframe");
      back.className = "note-review-back";
      frame.title = note.title;
      frame.setAttribute("sandbox", "allow-scripts allow-same-origin");
      const hostUrl = widgetHostUrl({id:"general",connect:[]}), hostOrigin = new URL(hostUrl).origin;
      const receive = event => {
        if (event.source !== frame.contentWindow || event.origin !== hostOrigin) return;
        if (event.data?.type === "penecho-widget-host-ready") {
          frame.contentWindow.postMessage({type:"penecho-widget-init",html:noteCardDocument(note, {review:true}),title:note.title,sourceFormat:noteCardRuntime().FORMAT,language:state.language}, hostOrigin);
          frame.contentWindow.postMessage({type:"penecho-widget-state",maximized:true,selected:false,interactive:true,active:true,scaleX:1,scaleY:1}, hostOrigin);
        } else if (event.data?.type === "penecho-widget-capture-ready") back.dataset.ready = "true";
        else if (event.data?.type === "penecho-note-image-open") noteImageOpen(note, event.data.index);
      };
      window.addEventListener("message", receive);
      panel.reviewCleanup = () => window.removeEventListener("message", receive);
      frame.src = hostUrl; back.append(frame);
      stage.append(back);
      const grades = document.createElement("div");
      grades.className = "note-review-grades";
      for (const [grade, en, zh] of [["again", "Again", "再看一次"], ["good", "Good", "记住了"], ["easy", "Easy", "很简单"]]) grades.append(noteChip(noteCopy(en, zh), "", `note-detail-action grade-${grade}`, () => noteReviewGrade(entry, grade)));
      stage.append(grades);
    } else {
      stage.append(front);
      stage.append(noteChip(noteCopy("Show card", "显示卡片"), "", "note-detail-action primary note-review-reveal", () => { review.revealed = true; noteReviewRender(); }));
    }
    stage.append(noteChip(noteCopy("Stop review", "结束复习"), "", "note-detail-action quiet", () => noteReviewStop()));
  }
  function noteReviewGrade(entry, grade) {
    const review = noteCards.review, current = noteCards.entries.find(item => item.id === entry.id);
    if (!review || !current) return;
    current.review = noteCardRuntime().nextReview(current.review, grade);
    noteLibraryPut(current);
    review.done++;
    review.index++;
    review.revealed = false;
    noteReviewRender();
  }

  // ---------- Agent and MCP ----------
  // canvas_create {type:"note"} and MCP present_widget {note} share this.
  function noteCardCreateItem(raw, source = "agent") {
    const NOTE = noteCardRuntime();
    if (!NOTE) throw Error("Note cards are unavailable.");
    const now = Date.now(), note = NOTE.normalize({ ...(raw?.note || raw || {}), created:raw?.note?.created || now, updated:now, source:{ kind:source } }, { categories:noteCategories(), language:state.language }),
      size = noteCardDeckSize();
    return { type:"widget", ...noteCardWidgetFields(note), width:size.w, height:size.h, ...(raw?.placement ? { placement:raw.placement } : {}) };
  }
  function noteCardsStart() {
    noteLibraryWire();
    const refresh = () => void noteLibraryRefreshServer().catch(() => {});
    window.addEventListener("online", refresh);
    window.addEventListener("penecho:cloud-account-changed", () => {
      if (window.PENECHO_CONFIG?.runtime === "cloud") noteLibrarySetAccount(null);
      refresh();
    });
    window.addEventListener("penecho:remote-cloud-status", () => {
      const id = window.PENECHO_REMOTE_CLOUD_STATUS?.accountId;
      if (window.PENECHO_CONFIG?.runtime === "cloud" && noteCards.accountId !== null && id !== noteCards.accountId) noteLibrarySetAccount(null);
      refresh();
    });
    window.addEventListener("beforeunload",event=>{
      if(typeof projectLinesShellDormant==="function"&&projectLinesShellDormant())return;
      const pending=noteCards.dirty.size || (state.widgets||[]).some(widget=>noteCardWidget(widget)&&!noteCards.entries?.some(entry=>entry.id===noteLibraryId(canvasDocumentsCurrent().id,widget.id)));
      if(pending && window.PENECHO_CONFIG?.runtime!=="viewer"){event.preventDefault();event.returnValue="";}
    });
  }
  if (window.PENECHO_NOTE_CARD) noteCardsStart();
