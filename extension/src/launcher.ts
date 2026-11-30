/** Optional, persistent page launcher. Registering it never reads or translates a page. */
const KEY = "wordweave.launcher.enabled";
const PENDING = "wordweave.launcher.pending";
const SCRIPT = "wordweave-page-launcher";
export const LAUNCHER_ORIGINS = ["https://*/*"];
type PendingLauncher = { requestId: string; tabId?: number; expiresAt: number };
let ready: Promise<unknown> = Promise.resolve();
let queue: Promise<unknown> = Promise.resolve();

function serial<T>(action: () => Promise<T>): Promise<T> {
  const next = queue.then(action, action);
  queue = next.catch(() => undefined);
  return next;
}
async function savedState() {
  return { enabled: (await chrome.storage.local.get(KEY))[KEY] === true };
}
async function reconcile() {
  await ready;
  const requested = (await savedState()).enabled;
  const enabled =
    requested &&
    (await chrome.permissions.contains({ origins: LAUNCHER_ORIGINS }));
  const scripts = await chrome.scripting.getRegisteredContentScripts({
    ids: [SCRIPT],
  });
  if (enabled && !scripts.length)
    await chrome.scripting.registerContentScripts([
      {
        id: SCRIPT,
        matches: LAUNCHER_ORIGINS,
        js: ["content.js"],
        runAt: "document_idle",
        allFrames: false,
        persistAcrossSessions: true,
      },
    ]);
  else if (!enabled && scripts.length)
    await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT] });
  if (requested && !enabled) await chrome.storage.local.set({ [KEY]: false });
  return { enabled };
}
async function broadcast(enabled: boolean) {
  const tabs = await chrome.tabs.query({ url: "https://*/*" });
  await Promise.allSettled(
    tabs
      .filter((tab) => tab.id !== undefined)
      .map((tab) =>
        chrome.tabs.sendMessage(tab.id!, { type: "ww:launcher:show", enabled }),
      ),
  );
}
async function showOnCurrentPage(tabId?: number) {
  // Registration applies to future navigations; an already-open page needs
  // injection now. This runs in the worker, even if the popup was destroyed.
  try {
    const tab =
      tabId === undefined
        ? (await chrome.tabs.query({ active: true, currentWindow: true }))[0]
        : await chrome.tabs.get(tabId);
    if (tab?.id === undefined || !/^https:\/\//.test(tab.url ?? "")) return;
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["content.js"],
    });
    await chrome.tabs.sendMessage(tab.id, {
      type: "ww:launcher:show",
      enabled: true,
    });
  } catch {
    // Closed/restricted tabs do not invalidate the user's persistent setting.
  }
}
async function apply(enabled: boolean, tabId?: number) {
  await ready;
  if (
    enabled &&
    !(await chrome.permissions.contains({ origins: LAUNCHER_ORIGINS }))
  )
    throw new Error("请先允许悬浮按钮在 HTTPS 网页上显示。");
  await chrome.storage.local.set({ [KEY]: enabled });
  try {
    const state = await reconcile();
    if (state.enabled) await showOnCurrentPage(tabId);
    await broadcast(state.enabled);
    return state;
  } catch (error) {
    await chrome.storage.local.set({ [KEY]: false });
    await reconcile().catch(() => undefined);
    await broadcast(false).catch(() => undefined);
    throw error;
  }
}
async function completePending(requestId?: string, granted = true) {
  await ready;
  const pending = (await chrome.storage.session.get(PENDING))[PENDING] as
    PendingLauncher | undefined;
  if (!pending || (requestId !== undefined && pending.requestId !== requestId))
    return savedState();
  if (!granted || pending.expiresAt <= Date.now()) {
    await chrome.storage.session.remove(PENDING);
    return savedState();
  }
  if (!(await chrome.permissions.contains({ origins: LAUNCHER_ORIGINS })))
    return savedState();
  const state = await apply(true, pending.tabId);
  await chrome.storage.session.remove(PENDING);
  return state;
}
export function initializeLauncher(storageReady: Promise<unknown>) {
  ready = storageReady;
  const sync = () => {
    void serial(async () => {
      await reconcile();
      await completePending();
    }).catch(() => undefined);
  };
  chrome.runtime.onInstalled.addListener(sync);
  chrome.runtime.onStartup.addListener(sync);
  // A native permission prompt may close the action popup before its promise
  // resolves. The grant event completes only a recent, explicit UI opt-in.
  chrome.permissions.onAdded.addListener(() => {
    void serial(() => completePending()).catch(() => undefined);
  });
  chrome.permissions.onRemoved.addListener(() => {
    void serial(async () => {
      await ready;
      await chrome.storage.session.remove(PENDING);
      const state = await reconcile();
      await broadcast(state.enabled);
    }).catch(() => undefined);
  });
  sync();
}
export async function launcherState() {
  await ready;
  await queue;
  return savedState();
}
export function prepareLauncher(requestId: string, tabId?: number) {
  return serial(async () => {
    await ready;
    await chrome.storage.session.set({
      [PENDING]: { requestId, tabId, expiresAt: Date.now() + 5 * 60_000 },
    });
    // Also handles permission arriving before the opt-in message, or access
    // that was already granted. No second click / popup callback is required.
    return completePending(requestId);
  });
}
export function finishLauncherPermission(requestId: string, granted: boolean) {
  return serial(() => completePending(requestId, granted));
}
export function setLauncher(enabled: boolean) {
  return serial(async () => {
    await ready;
    await chrome.storage.session.remove(PENDING);
    return apply(enabled);
  });
}
