// A Canvas made ready for others.
  async function communityImagesForCanvas(canvas,initialQuality=.82) {
    const preview=await communityImageForCanvas(canvas,{maximumBytes:4*1024*1024,initialQuality}),maximum=1200,
      scale=Math.min(1,maximum/canvas.width,maximum/canvas.height),thumbnailCanvas=document.createElement("canvas");
    thumbnailCanvas.width=Math.max(1,Math.round(canvas.width*scale));
    thumbnailCanvas.height=Math.max(1,Math.round(canvas.height*scale));
    thumbnailCanvas.getContext("2d").drawImage(canvas,0,0,thumbnailCanvas.width,thumbnailCanvas.height);
    const thumbnail=await communityImageForCanvas(thumbnailCanvas,{maximumBytes:768*1024,initialQuality:.78});
    thumbnailCanvas.width=thumbnailCanvas.height=1;
    const socialCanvas=document.createElement("canvas"),socialWidth=1200,socialHeight=630,padding=24;
    socialCanvas.width=socialWidth;
    socialCanvas.height=socialHeight;
    const socialContext=socialCanvas.getContext("2d"),socialScale=Math.min(
      (socialWidth-padding*2)/canvas.width,
      (socialHeight-padding*2)/canvas.height,
    ),drawWidth=Math.max(1,Math.round(canvas.width*socialScale)),drawHeight=Math.max(1,Math.round(canvas.height*socialScale));
    socialContext.fillStyle="#f8fafc";
    socialContext.fillRect(0,0,socialWidth,socialHeight);
    socialContext.drawImage(canvas,Math.round((socialWidth-drawWidth)/2),Math.round((socialHeight-drawHeight)/2),drawWidth,drawHeight);
    const socialBlob=await canvasBlob(socialCanvas,"image/png"),socialImage=await imageFromBlob(socialBlob);
    if(socialBlob.type!=="image/png"||socialBlob.size>5*1024*1024
      ||(socialImage.naturalWidth||socialImage.width)!==socialWidth||(socialImage.naturalHeight||socialImage.height)!==socialHeight){
      throw Error("The generated social card failed validation.");
    }
    const socialDataUrl=await blobDataUrl(socialBlob);
    socialCanvas.width=socialCanvas.height=1;
    return {
      communityPreview:preview,
      communityThumbnail:thumbnail,
      communitySocialCard:{contentType:"image/png",width:socialWidth,height:socialHeight,dataBase64:socialDataUrl.split(",",2)[1]},
    };
  }
  function requestResult(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || Error("IndexedDB request failed"));
    });
  }
  function transactionDone(transaction) {
    return new Promise((resolve, reject) => {
      transaction.oncomplete = resolve;
      transaction.onerror = transaction.onabort = () => reject(transaction.error || Error("IndexedDB transaction failed"));
    });
  }
  async function allSnapshots() {
    const db = await snapshotDb(),
      items = await requestResult(db.transaction(SNAPSHOT_STORE, "readonly").objectStore(SNAPSHOT_STORE).getAll());
    return items.sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt));
  }
  function blobDataUrl(blob, execution = null) {
    if(execution?.kind!=="mcp") {
    return new Promise((resolve, reject) => {
      if (!(blob instanceof Blob)) return reject(Error("Snapshot contains invalid binary data"));
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(reader.error || Error("Could not encode snapshot data"));
      reader.readAsDataURL(blob);
    });
      }

    return new Promise((resolve, reject) => {
      if (!(blob instanceof Blob)) return reject(Error("Snapshot contains invalid binary data"));
      const reader = new FileReader();let settled=false;
      const finish=(error,value)=>{if(settled)return;settled=true;clearTimeout(timer);reader.onload=reader.onerror=reader.onabort=null;error?reject(error):resolve(value);};
      const timer=setTimeout(()=>{finish(Error("Snapshot data encoding timed out"));try{reader.abort();}catch{}},15_000);
      reader.onload = () => finish(null,String(reader.result || ""));
      reader.onerror = () => finish(reader.error || Error("Could not encode snapshot data"));
      reader.onabort = () => finish(Error("Snapshot data encoding was cancelled"));
      reader.readAsDataURL(blob);
    });
  }
  function dataUrlBlob(value) {
    if (typeof value !== "string") throw Error("Snapshot contains invalid encoded data");
    const match = /^data:([^;,]+);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
    if (!match) throw Error("Snapshot contains invalid encoded data");
    const binary = atob(match[2]),
      bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    return new Blob([bytes], { type:match[1] });
  }
  async function snapshotPreviewBlob() {
    try {
      return await canvasBlob(snapshotPreview(), "image/webp", .78);
    } catch (error) {
      console.warn("PenEcho snapshot thumbnail failed; saving with a fallback thumbnail:", error);
      return dataUrlBlob("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=");
    }
  }
  async function cloudSnapshotPreviewBlob() {
    const canvas = snapshotPreview();
    try {
      for (const quality of [.78, .66, .54, .42]) {
        const blob = await canvasBlob(canvas, "image/webp", quality);
        if (blob.type === "image/webp" && blob.size <= 512 * 1024) return blob;
      }
      throw Error("The Cloud preview is too detailed. Zoom out or simplify the visible Canvas, then save again.");
    } finally {
      canvas.width = canvas.height = 1;
    }
  }
  async function snapshotJsonBody(response, onProgress) {
    if (typeof onProgress !== "function" || !response.body?.getReader) return response.json();
    const total = Number(response.headers.get("content-length")) || 0,
      reader = response.body.getReader(), chunks = [];
    let received = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.byteLength;
      onProgress(total > 0 ? Math.min(1, received / total) : null, received, total);
    }
    return JSON.parse(await new Blob(chunks, { type:"application/json" }).text());
  }
  async function snapshotApiResponse(response, onProgress = null) {
    let body = null;
    try { body = await snapshotJsonBody(response, onProgress); } catch {}
    if (!response.ok) {
      const error = Error(body?.error || `PenEcho server returned HTTP ${response.status}`);
      error.status = response.status;
      error.code = body?.code || body?.error || null;
      throw error;
    }
    return body;
  }
  async function serverSnapshotItems() {
    const [canvasResponse, projectResponse] = await Promise.all([
        fetch("/api/canvases?metadataOnly=1", { credentials:"same-origin", cache:"no-store", headers:authenticatedApiHeaders(), signal:AbortSignal.timeout(12000) }),
        fetch("/api/canvas-projects", { credentials:"same-origin", cache:"no-store", headers:authenticatedApiHeaders(), signal:AbortSignal.timeout(12000) }),
      ]),
      body = await snapshotApiResponse(canvasResponse),
      projectBody = projectResponse.ok ? await snapshotApiResponse(projectResponse) : null;
    serverCanvasProjects = Array.isArray(projectBody?.projects) ? projectBody.projects : [{ id:SERVER_DEFAULT_PROJECT_ID, name:"Uncategorized", system:true }];
    if (!serverCanvasProjects.some((project) => project.id === selectedServerProjectId) && selectedServerProjectId !== SERVER_ALL_PROJECTS_ID) rememberSelectedServerProject(SERVER_DEFAULT_PROJECT_ID);
    return Promise.all((Array.isArray(body?.canvases) ? body.canvases : []).map(async (item) => ({
      ...item,
      projectId:item.projectId || SERVER_DEFAULT_PROJECT_ID,
      preview:item.preview ? dataUrlBlob(item.preview) : null,
    }))).then((items) => items.sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt)));
  }
  async function cloudSnapshotItems() {
    const response = await fetch("/api/cloud/library", { credentials:"same-origin", cache:"no-store", headers:authenticatedApiHeaders() }),
      body = await snapshotApiResponse(response);
    if (body?.sync?.bundleVersion !== 2 || body.sync.conflictPolicy !== "base-revision-required") throw Error("PenEcho Cloud does not support this Canvas sync version");
    cloudCanvasProjects = Array.isArray(body.projects) ? body.projects : [];
    const selectedExists = selectedCloudProjectId === CLOUD_ALL_PROJECTS_ID || cloudCanvasProjects.some((project) => project.id === selectedCloudProjectId);
    if (!selectedExists) rememberSelectedCloudProject(cloudDefaultProjectId() || CLOUD_ALL_PROJECTS_ID);
    return (Array.isArray(body.canvases) ? body.canvases : []).map((item) => ({
      ...item,
      preview:typeof item.previewDataUrl === "string" && item.previewDataUrl ? dataUrlBlob(item.previewDataUrl) : null,
    })).sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt));
  }
  async function snapshotsAt(location) {
    if (location === "server") await window.PenEchoLinkedDevice?.refresh({ ifNeeded:true });
    return location === "server" ? serverSnapshotItems() : location === "cloud" ? cloudSnapshotItems() : allSnapshots();
  }
  function animationBounds(region = null) {
    if (!pluginEnabled("animation")) return null;
    let bounds = null;
    for (const animation of visibleAnimations(region)) {
      const box = animationBox(animation),
        visible = region ? intersection(box, region) : box;
      if (visible) bounds = unionLocalBounds(bounds, visible);
    }
    return bounds;
  }
