import {
  APPEARANCE_KEY,
  bindAppearance,
  DEFAULT_APPEARANCE,
  readAppearance,
  type Appearance,
} from "./appearance";
import { sendMessage } from "./protocol";

/** Share local changes across extension pages, even while a popup is saving. */
export function bindAppearancePage(onChange?: (value: Appearance) => void) {
  const paint = bindAppearance(document.documentElement);
  let saved = DEFAULT_APPEARANCE;
  let storageRevision = 0;
  let requested = 0;
  let committed = 0;
  const pending = new Map<number, Partial<Appearance>>();
  function render() {
    // Keep rapid clicks visible while the worker serializes the individual edits.
    const current = { ...saved };
    for (const [id, patch] of pending)
      if (id > committed) Object.assign(current, patch);
    paint(current);
    onChange?.(current);
  }
  render();
  chrome.storage?.onChanged?.addListener((changes, area) => {
    if (area !== "local" || !changes[APPEARANCE_KEY]) return;
    storageRevision++;
    saved = readAppearance(changes[APPEARANCE_KEY].newValue);
    render();
  });
  void sendMessage<Appearance>({ type: "ww:appearance:get" })
    .then((value) => {
      if (storageRevision || committed) return;
      saved = readAppearance(value);
      render();
    })
    .catch(() => undefined);

  return async (patch: Partial<Appearance>) => {
    const id = ++requested;
    pending.set(id, patch);
    render();
    const before = storageRevision;
    try {
      const result = await sendMessage<Appearance>({
        type: "ww:appearance:set",
        patch,
      });
      if (id <= committed) return;
      committed = id;
      // Storage events include changes from other windows and take precedence.
      if (before === storageRevision) saved = readAppearance(result);
    } finally {
      pending.delete(id);
      render();
    }
  };
}
