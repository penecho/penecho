// The Canvas speaks same-origin HTTP. Keep static asset and foreign-origin
// requests in the browser; only requests for this app's API enter the adapter.
export function installTransport(route) {
  const nativeFetch = window.fetch.bind(window);
  const page = new URL(location.href);
  const urlOf = value => new URL(value instanceof Request ? value.url : value, page);
  const ours = url => url.protocol === page.protocol && url.host === page.host && /^(\/canvas)?\/api\//.test(url.pathname);
  window.fetch = (input, init) => {
    let url;
    try { url = urlOf(input); } catch (error) { return Promise.reject(error); }
    if (!ours(url)) return nativeFetch(input, init);
    return Promise.resolve().then(() => {
      const request = new Request(input instanceof Request ? input : url, init);
      request.signal.throwIfAborted();
      return new Promise((resolve, reject) => {
        const abort = () => reject(request.signal.reason);
        request.signal.addEventListener("abort", abort, { once:true });
        route(request, url).then(resolve, reject).finally(() => request.signal.removeEventListener("abort", abort));
      });
    });
  };

  const NativeXHR = window.XMLHttpRequest;
  const syntheticFields = { readyState:"ready", status:"status", responseText:"text", response:"value", responseURL:"responseURL", statusText:"statusText" };
  window.XMLHttpRequest = class extends NativeXHR {
    open(method, address, async = true, ...rest) {
      const url = urlOf(address);
      if (this.api) {
        this.api.cancel?.("abort");
        for (const name of Object.keys(syntheticFields)) delete this[name];
        this.api = null;
      }
      if (!ours(url)) return super.open(method, address, async, ...rest);
      if (!async) throw new DOMException("Canvas storage uses asynchronous requests.", "NotSupportedError");
      super.open(method, url, true);
      this.api = { method, url, headers:new Headers(), controller:new AbortController(), ready:1, status:0, text:"", value:null, responseURL:"", statusText:"" };
      for (const [name, field] of Object.entries(syntheticFields)) {
        Object.defineProperty(this, name, { configurable:true, get:() => this.api[field] });
      }
    }
    setRequestHeader(name, value) {
      if (!this.api) return super.setRequestHeader(name, value);
      this.api.headers.append(name, value);
    }
    getResponseHeader(name) {
      return this.api ? this.api.response?.headers.get(name) ?? null : super.getResponseHeader(name);
    }
    getAllResponseHeaders() {
      return this.api ? Array.from(this.api.response?.headers || [], ([key,value]) => `${key}: ${value}\r\n`).join("") : super.getAllResponseHeaders();
    }
    send(body) {
      if (!this.api) return super.send(body);
      const api = this.api, emit = name => this.dispatchEvent(new ProgressEvent(name));
      const ready = value => { api.ready = value; this.dispatchEvent(new Event("readystatechange")); };
      const finish = name => {
        if (api.finished) return;
        api.finished = true;
        clearTimeout(api.timer);
        ready(4);
        emit(name);
        emit("loadend");
      };
      api.cancel = name => {
        if (api.finished) return;
        api.controller.abort();
        api.status = 0;
        finish(name);
      };
      if (this.timeout) api.timer = setTimeout(() => api.cancel("timeout"), this.timeout);
      emit("loadstart");
      fetch(api.url, { method:api.method, headers:api.headers, body, signal:api.controller.signal }).then(async response => {
        if (api.finished || api !== this.api) return;
        Object.assign(api, { response, status:response.status, statusText:response.statusText, responseURL:api.url.href });
        ready(2);
        ready(3);
        if (this.responseType === "blob") api.value = await response.blob();
        else if (this.responseType === "arraybuffer") api.value = await response.arrayBuffer();
        else {
          api.text = await response.text();
          try { api.value = this.responseType === "json" ? JSON.parse(api.text) : api.text; }
          catch { api.value = null; }
        }
        if (api !== this.api || api.finished) return;
        emit("progress");
        finish("load");
      }).catch(() => { if (api === this.api) finish("error"); });
    }
    abort() {
      if (!this.api) return super.abort();
      this.api.cancel?.("abort");
    }
  };

  const NativeSocket = window.WebSocket;
  // A browser WebSocket cannot set the local-access bearer or App Attest headers.
  // Let clients receive a terminal close instead of attempting a desktop socket.
  class UnavailableSocket extends EventTarget {
    readyState = NativeSocket.CONNECTING;
    binaryType = "blob";
    protocol = "";
    extensions = "";
    bufferedAmount = 0;
    constructor(url) {
      super();
      this.url = url.href;
      queueMicrotask(() => this.close(4403, "Socket unavailable on iPad"));
    }
    send() { throw new DOMException("Socket unavailable on iPad", "InvalidStateError"); }
    close(code = 1000, reason = "") {
      if (this.readyState === NativeSocket.CLOSED) return;
      this.readyState = NativeSocket.CLOSED;
      const event = new CloseEvent("close", { code, reason, wasClean:true });
      this.dispatchEvent(event);
      this.onclose?.(event);
    }
  }
  window.WebSocket = class extends NativeSocket {
    constructor(address, protocols) {
      const url = urlOf(address);
      if (url.host === page.host && /^(\/canvas)?\/api\//.test(url.pathname)) return new UnavailableSocket(url);
      super(address, protocols);
    }
  };
}
