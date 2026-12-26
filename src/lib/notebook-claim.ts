import {
  notebookPairProof,
  notebookTransfer,
  type NotebookEntry,
} from "./notebook-transfer";

// Ordinary visits and JSON imports must never query installed extensions.
const uuid =
  "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const handoff = new RegExp("^#ww-notebook=([a-p]{32})\\.(" + uuid + ")$");
const pairedId = "wordweave.notebook.paired.v1";

function request(id: string, message: object): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(
      () => reject(new Error("timeout")),
      10000,
    );
    try {
      chrome.runtime.sendMessage(id, message, (reply: unknown) => {
        clearTimeout(timeout);
        if (chrome.runtime.lastError || !reply)
          reject(new Error("unavailable"));
        else resolve(reply);
      });
    } catch {
      clearTimeout(timeout);
      reject(new Error("unavailable"));
    }
  });
}

function connection(id: string, token: string, raw: unknown) {
  if (
    !raw ||
    typeof raw !== "object" ||
    !("session" in raw) ||
    !("proof" in raw) ||
    typeof raw.session !== "string" ||
    !new RegExp("^" + uuid + "$").test(raw.session) ||
    typeof raw.proof !== "string" ||
    !/^[a-f0-9]{64}$/.test(raw.proof)
  )
    throw new Error("invalid");
  const { session, proof } = raw;
  const paired = () => {
    try {
      return localStorage.getItem(pairedId) === id;
    } catch {
      return false;
    }
  };
  let consumed = false;
  return {
    paired,
    forget() {
      if (paired()) localStorage.removeItem(pairedId);
    },
    close() {
      if (consumed) return;
      consumed = true;
      void request(id, { type: "ww:notebook:close", token: session }).catch(
        () => {},
      );
    },
    async apply(entries: NotebookEntry[], pin: string) {
      if (consumed || !entries.length) throw new Error("unavailable");
      // An extension ID from a URL alone never authorizes sending favorites.
      if (
        !paired() &&
        (!/^[0-9]{6}$/.test(pin) ||
          (await notebookPairProof(id, token, session, pin)) !== proof)
      )
        throw new Error("pin");
      if (consumed) throw new Error("unavailable");
      consumed = true;
      const result = await request(id, {
        type: "ww:notebook:apply",
        token: session,
        entries: notebookTransfer(entries).entries,
      });
      if (
        !result ||
        typeof result !== "object" ||
        !("ok" in result) ||
        result.ok !== true ||
        !("added" in result) ||
        typeof result.added !== "number" ||
        !Number.isSafeInteger(result.added) ||
        result.added < 0 ||
        !("duplicates" in result) ||
        typeof result.duplicates !== "number" ||
        !Number.isSafeInteger(result.duplicates) ||
        result.duplicates < 0 ||
        result.added + result.duplicates !== entries.length
      )
        throw new Error("unavailable");
      try {
        localStorage.setItem(pairedId, id);
      } catch {
        /* Ask again on the next transfer. */
      }
      return result.added;
    },
  };
}

export type NotebookLink = ReturnType<typeof connection>;
export type NotebookClaim = { snapshot: unknown; link?: NotebookLink };

export function claimNotebook(): Promise<NotebookClaim> | undefined {
  if (!location.hash.startsWith("#ww-notebook=")) return;
  const match = handoff.exec(location.hash);
  history.replaceState(history.state, "", location.pathname + location.search);
  if (
    !match ||
    location.origin !== "https://weavie.netlify.app" ||
    location.pathname !== "/vocabulary" ||
    location.search ||
    window.top !== window ||
    typeof chrome === "undefined" ||
    !chrome.runtime?.sendMessage
  )
    return Promise.reject(new Error("unavailable"));
  const [, id, token] = match;
  return request(id, { type: "ww:notebook:claim", token }).then((snapshot) => {
    if (snapshot && typeof snapshot === "object" && "sync" in snapshot)
      return { snapshot, link: connection(id, token, snapshot.sync) };
    return { snapshot };
  });
}
