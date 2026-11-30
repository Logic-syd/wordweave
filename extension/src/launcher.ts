/** Optional, persistent page launcher. Registering it never reads or translates a page. */
const KEY = "wordweave.launcher.enabled";
const SCRIPT = "wordweave-page-launcher";
export const LAUNCHER_ORIGINS = ["https://*/*"];
let ready: Promise<unknown> = Promise.resolve();
let queue: Promise<unknown> = Promise.resolve();

function serial<T>(action: () => Promise<T>): Promise<T> {
  const next = queue.then(action, action);
  queue = next.catch(() => undefined);
  return next;
}
async function reconcile() {
  await ready;
  const requested = (await chrome.storage.local.get(KEY))[KEY] === true;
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
export function initializeLauncher(storageReady: Promise<unknown>) {
  ready = storageReady;
  const sync = () => {
    void serial(reconcile).catch(() => undefined);
  };
  chrome.runtime.onInstalled.addListener(sync);
  chrome.runtime.onStartup.addListener(sync);
  chrome.permissions.onRemoved.addListener(() => {
    void serial(async () => {
      const state = await reconcile();
      await broadcast(state.enabled);
    }).catch(() => undefined);
  });
  sync();
}
export async function launcherState() {
  await ready;
  await queue;
  return { enabled: (await chrome.storage.local.get(KEY))[KEY] === true };
}
export function setLauncher(enabled: boolean) {
  return serial(async () => {
    await ready;
    if (
      enabled &&
      !(await chrome.permissions.contains({ origins: LAUNCHER_ORIGINS }))
    )
      throw new Error("请先允许悬浮按钮在 HTTPS 网页上显示。");
    await chrome.storage.local.set({ [KEY]: enabled });
    try {
      const state = await reconcile();
      await broadcast(state.enabled);
      return state;
    } catch (error) {
      await chrome.storage.local.set({ [KEY]: false });
      await reconcile().catch(() => undefined);
      await broadcast(false).catch(() => undefined);
      throw error;
    }
  });
}
