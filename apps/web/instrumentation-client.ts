// Browser extensions (MetaMask and others) inject scripts whose failures land on every page; Next's dev overlay then
// shows them as this app's "Issue". Errors raised entirely inside an extension are ignored here. Ours are not touched.
const fromExtension = (text: unknown) => typeof text === "string" && /(chrome|moz|safari-web)-extension:\/\//.test(text) && !text.includes(window.location.origin);
const drop = (e: Event) => { e.preventDefault(); e.stopImmediatePropagation(); };

if (typeof window !== "undefined") {
  window.addEventListener("unhandledrejection", (e) => { if (fromExtension((e.reason as Error | undefined)?.stack)) drop(e); }, true);
  window.addEventListener("error", (e) => { if (fromExtension(e.error?.stack ?? e.filename)) drop(e); }, true);
}

export {};
