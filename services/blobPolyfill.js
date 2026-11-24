// Native FormData / Blob compatibility shim.
//
// React Native's native FormData and XMLHttpRequest / RCTNetworking layer
// natively stream `{ uri, name, type }` file parts from local `file://` and
// `content://` URIs without converting files into Blob instances or replacing
// `globalThis.Blob` or `globalThis.FormData`.
//
// These functions are kept as side-effect-free no-ops for backwards
// compatibility with any caller that still imports this module.

export function installNativeBlob() {
  return true;
}

export function ensureFormDataSupport() {
  return true;
}
