import {
  exceedsRound,
  MAX_BLOCKS,
  MAX_CHARACTERS,
  splitExtraction,
  type ExtractedBlock,
  type Extraction,
} from "./extract";

function bounds({ element, openingEnd }: ExtractedBlock) {
  if (openingEnd?.parentNode === element) {
    const range = document.createRange();
    range.setStart(element, 0);
    range.setEndAfter(openingEnd);
    return range.getBoundingClientRect();
  }
  const box = element.getBoundingClientRect();
  if (box.height) return box;
  // X occasionally wraps the text in display:contents.
  const range = document.createRange();
  range.selectNodeContents(element);
  return range.getBoundingClientRect();
}

function readingPort(element: HTMLElement) {
  // A reader may scroll inside a dialog rather than the top-level viewport.
  let top = 0,
    bottom = innerHeight;
  let scroller: HTMLElement | undefined;
  for (
    let parent = element.parentElement;
    parent && parent !== document.body;
    parent = parent.parentElement
  ) {
    if (
      parent.scrollHeight <= parent.clientHeight ||
      !/auto|scroll/.test(getComputedStyle(parent).overflowY)
    )
      continue;
    scroller ??= parent;
    const rect = parent.getBoundingClientRect();
    top = Math.max(top, rect.top);
    bottom = Math.min(bottom, rect.bottom);
  }
  return { top, height: Math.max(1, bottom - top), scroller };
}

// A reader can translate the end of an article before the beginning. Keep the
// top visible paragraph fixed, even when the first job is several screens away.
export function preservePosition(blocks: ExtractedBlock[], action: () => void) {
  let anchor:
    { block: ExtractedBlock; top: number; scroller?: HTMLElement } | undefined;
  for (const block of blocks) {
    if (!block.element.isConnected) continue;
    const { top, bottom } = bounds(block);
    if (bottom <= 0 || top >= innerHeight || (anchor && top >= anchor.top))
      continue;
    const port = readingPort(block.element);
    if (
      bottom <= port.top + Math.min(60, port.height / 4) ||
      top >= port.top + port.height
    )
      continue;
    anchor = { block, top, scroller: port.scroller };
  }
  action();
  if (!anchor?.block.element.isConnected) return;
  const delta = bounds(anchor.block).top - anchor.top;
  if (Math.abs(delta) >= 0.5)
    (anchor.scroller ?? window).scrollBy({ top: delta, behavior: "instant" });
  return anchor.scroller;
}

/**
 * Take only original, unsent blocks. The controller keeps its normal queue so
 * explicit whole-article translation can consume exactly the same remainder.
 */
export class ReadingPosition {
  private usedBlocks = 0;
  private usedCharacters = 0;
  private timeout?: number;
  private scrolled = false;
  private lastY = window.scrollY;
  private lookingUp = false;
  private lastScroll = new WeakMap<Element, number>();
  private targets: ExtractedBlock[] = [];
  paused = false;

  constructor(private readonly onMove: () => void) {}

  take(queued: Extraction[], initial = false) {
    const source = queued[0];
    const pending = queued.flatMap((batch) => batch.blocks);
    const port = readingPort(pending[0].element);
    const rows = pending
      .map((block) => {
        const rect = bounds(block);
        return {
          block,
          top: (rect.top - port.top) / port.height,
          bottom: (rect.bottom - port.top) / port.height,
        };
      })
      .filter((row) => row.bottom > row.top);

    // Refill only when unread text gets close to the visible screen. A small
    // scroll within the buffer must not launch one new request per paragraph.
    const near = rows.some(
      (row) =>
        row.bottom > (this.lookingUp ? -0.5 : 0) &&
        row.top < (this.lookingUp ? 1 : 1.5),
    );
    let origin = 0;
    if (!near) {
      if (!initial || !rows.length) return;
      // A large cover or an anchored URL can leave all prose off-screen.
      const nearest = rows.reduce((a, b) =>
        Math.max(0, b.top - 1, -b.bottom) < Math.max(0, a.top - 1, -a.bottom)
          ? b
          : a,
      );
      origin = nearest.top;
    }
    const before = this.lookingUp ? 2 : 0.4;
    const after = this.lookingUp ? 1.4 : 3;
    const selected = new Set<ExtractedBlock>();
    let characters = 0;
    // Keep actual on-screen prose first even if a nearby paragraph is huge.
    const candidates = rows.filter(
      (row) => row.top < origin + after && row.bottom > origin - before,
    );
    for (const { block } of candidates.sort(
      (a, b) =>
        Math.max(0, a.top - origin - 1, origin - a.bottom) -
        Math.max(0, b.top - origin - 1, origin - b.bottom),
    )) {
      if (
        selected.size >= MAX_BLOCKS ||
        characters + block.markdown.length > MAX_CHARACTERS
      )
        break;
      selected.add(block);
      characters += block.markdown.length;
    }
    if (!selected.size) return;
    if (
      exceedsRound(
        this.usedBlocks + selected.size,
        this.usedCharacters + characters,
      )
    ) {
      this.paused = true;
      return;
    }
    this.usedBlocks += selected.size;
    this.usedCharacters += characters;
    const blocks = pending.filter((block) => selected.has(block));
    const remaining = pending.filter((block) => !selected.has(block));
    this.targets = remaining;
    // Keep cache keys and DOM rendering in document order. Repack gaps for
    // "translate the rest", charging prior windows against the same round.
    queued.splice(
      0,
      queued.length,
      ...splitExtraction(
        { ...source, blocks: remaining, pauseBefore: false },
        this.usedBlocks,
        this.usedCharacters,
      ),
    );
    return { ...source, blocks, characters, pauseBefore: false };
  }

  private onScroll = (event: Event) => {
    if (!event.isTrusted || document.hidden) return;
    const parent = event.target;
    if (parent === document) {
      if (scrollY === this.lastY) return;
      this.lookingUp = scrollY < this.lastY;
      this.lastY = scrollY;
    } else if (parent instanceof Element) {
      if (!this.targets.some((block) => parent.contains(block.element))) return;
      const previous = this.lastScroll.get(parent);
      if (previous === parent.scrollTop) return;
      this.lookingUp = parent.scrollTop < (previous ?? 0);
      this.lastScroll.set(parent, parent.scrollTop);
    } else return;
    this.scrolled = true;
    this.schedule();
  };

  private schedule() {
    window.clearTimeout(this.timeout);
    this.timeout = window.setTimeout(() => {
      if (this.scrolled && !document.hidden) this.onMove();
    }, 180);
  }

  watch() {
    this.lastY = scrollY;
    document.addEventListener("scroll", this.onScroll, {
      capture: true,
      passive: true,
    });
  }
  // The renderer anchors text with scrollBy. That movement isn't a new read.
  anchored(scroller?: HTMLElement) {
    this.lastY = scrollY;
    if (scroller) this.lastScroll.set(scroller, scroller.scrollTop);
  }
  idle() {
    if (this.scrolled) this.schedule();
  }
  consumeScroll() {
    this.scrolled = false;
  }
  stop() {
    this.scrolled = false;
    window.clearTimeout(this.timeout);
    document.removeEventListener("scroll", this.onScroll, true);
  }
  resume() {
    if (this.paused) {
      this.usedBlocks = this.usedCharacters = 0;
      this.paused = false;
    }
    this.watch();
  }
}
