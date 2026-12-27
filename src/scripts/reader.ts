/**
 * The issue reader (src/pages/reader/[issue].astro): draws an issue's PDF with
 * pdf.js, one canvas per page, and turns the pages.
 *
 * Page numbers are the ones printed in the magazine: 1 is the front cover, and
 * even pages are on the left. Wide windows show two facing pages, narrow ones
 * a single page.
 */
// The legacy build also runs in browsers a few years old.
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";

// A printed page after trimming, in PDF points (8.5 x 11 in). PDFs exported
// with bleed are slightly larger. The extra is cropped, or pictures that run
// across two pages wouldn't meet in the middle.
const TRIM = { width: 612, height: 792 };
const MAX_BLEED = 36;

// The PDF loads in parts of this many bytes. pdf.js's default of 64 KB makes so
// many requests that media.dailycal.org starts refusing them.
const CHUNK_SIZE = 2 ** 20;

const ZOOM_LEVELS = [1, 1.5, 2, 3];
// How much sharper than the screen pages are drawn, so pinching in stays crisp.
const OVERSAMPLE = 1.25;
const MAX_CANVAS_HEIGHT = 3000;
// Pages this far from the current one stay drawn; others free their memory.
const KEEP_PAGES = 5;

const TURN_MS = 800;
const TURN_STRIPS = 14;
// How far the page's outer edge runs ahead of its spine edge as it turns.
const TURN_BEND = 0.45;
// How long a turn waits for the next pages to be drawn before starting anyway.
const TURN_WAIT_MS = 700;

/** A page of the magazine: part of a PDF page, or an image. */
interface Page {
  // In PDF points. x and y are where it starts on the PDF page.
  source: { pdfPage: PDFPageProxy; x: number; y: number } | { image: HTMLImageElement };
  width: number;
  height: number;
  canvas?: HTMLCanvasElement;
  // What `canvas` was drawn for, see drawingKey().
  drawnFor?: string;
  drawing?: Promise<void>;
}

/** The page numbers on view. `right` is the only one when showing single pages. */
interface Spread {
  left: number | null;
  right: number | null;
}

const root = document.querySelector<HTMLElement>("[data-reader]");
if (root) void start(root);

async function start(root: HTMLElement) {
  const $ = <T extends HTMLElement>(name: string) => root.querySelector<T>(`[data-reader-${name}]`)!;
  const stage = $("stage");
  const book = $("book");
  const slots = { left: $("left"), right: $("right") };
  const input = $<HTMLInputElement>("input");
  const buttons = {
    previous: root.querySelectorAll<HTMLButtonElement>("[data-reader-previous]"),
    next: root.querySelectorAll<HTMLButtonElement>("[data-reader-next]"),
  };

  pdfjs.GlobalWorkerOptions.workerSrc = `${root.dataset.pdfjs}pdf.worker.min.mjs`;
  const pdf = pdfjs.getDocument({
    // The query string makes this a separate file to caches. Copies they saved
    // for ordinary links to the PDF can lack the header that lets us read it.
    url: `${root.dataset.pdf}?reader`,
    wasmUrl: root.dataset.pdfjs,
    rangeChunkSize: CHUNK_SIZE,
  }).promise;
  setUpFileLinks($<HTMLAnchorElement>("print"), $<HTMLAnchorElement>("download"), pdf);

  let pages: Page[];
  try {
    pages = await loadPages(await pdf, root.dataset.cover);
  } catch (error) {
    console.error(error);
    const link = Object.assign(document.createElement("a"), { href: root.dataset.pdf!, textContent: "Open the PDF" });
    $("status").replaceChildren("The reader couldn't load this issue. ", link, " instead.");
    return;
  }
  const count = pages.length;
  const page = (number: number) => pages[number - 1];
  const clamp = (number: number) => Math.min(Math.max(number, 1), count);

  // The page in the URL and toolbar, and the pages on screen. They differ
  // while the next ones are being drawn.
  let current = clamp(Number.parseInt(new URLSearchParams(location.search).get("page") ?? "", 10) || 1);
  let shown: Spread = { left: null, right: null };
  let twoUp = true;
  let zoom = 0;
  let size = { width: 0, height: 0 };
  let finishTurn: (() => void) | null = null;
  // Counts calls to goTo(), so one that was overtaken can tell.
  let visit = 0;

  // ---- Pages ----

  function spreadOf(number: number): Spread {
    if (!twoUp) return { left: null, right: number };
    const left = number - (number % 2);
    return { left: left || null, right: left + 1 <= count ? left + 1 : null };
  }

  const numbersIn = (spread: Spread) => [spread.left, spread.right].filter((number) => number !== null);
  const isSame = (a: Spread, b: Spread) => a.left === b.left && a.right === b.right;

  /** What a drawing depends on, to tell when it has to be redone. */
  function drawingKey(): string {
    return `${Math.min(Math.round(size.height * devicePixelRatio * OVERSAMPLE), MAX_CANVAS_HEIGHT)} ${twoUp}`;
  }

  /** Draws a page at the current size, unless it already is. */
  async function draw(number: number): Promise<void> {
    const target = page(number);
    while (target.drawnFor !== drawingKey()) {
      if (target.drawing) {
        await target.drawing;
        continue;
      }
      const key = drawingKey();
      target.drawing = drawPage(target, Number.parseInt(key, 10), twoUp ? (number % 2 ? "left" : "right") : null)
        .then((canvas) => {
          canvas.setAttribute("role", "img");
          canvas.setAttribute("aria-label", `Page ${number}`);
          target.canvas = canvas;
          target.drawnFor = key;
        })
        .finally(() => (target.drawing = undefined));
      await target.drawing;
      if (!finishTurn && numbersIn(shown).includes(number)) show(shown);
    }
  }

  /** Draws the pages around the current ones, and forgets those far away. */
  async function prepareNeighbors() {
    const started = visit;
    for (const [i, { canvas }] of pages.entries()) {
      if (canvas && Math.abs(i + 1 - current) > KEEP_PAGES && !numbersIn(shown).includes(i + 1)) {
        canvas.width = 0;
        pages[i].canvas = pages[i].drawnFor = undefined;
      }
    }
    const step = twoUp ? 2 : 1;
    for (const neighbor of [current + step, current - step]) {
      if (neighbor < 1 - (step - 1) || neighbor > count + (step - 1)) continue;
      for (const number of numbersIn(spreadOf(clamp(neighbor)))) {
        if (visit !== started) return;
        await draw(number).catch(console.error);
      }
    }
  }

  // ---- What's on screen ----

  function fill(slot: HTMLElement, number: number | null) {
    slot.hidden = number === null;
    slot.replaceChildren(number === null ? "" : (page(number).canvas ?? document.createElement("span")));
  }

  /** How far the book shifts to center a cover, which has no page beside it. */
  function shiftOf(spread: Spread): number {
    if (!twoUp) return 0;
    return spread.left === null ? -size.width / 2 : spread.right === null ? size.width / 2 : 0;
  }

  /** Puts pages on screen. */
  function show(spread: Spread) {
    shown = spread;
    fill(slots.left, spread.left);
    fill(slots.right, spread.right);
    book.style.transform = `translateX(${shiftOf(spread)}px)`;
  }

  /** Fits the book in the stage, showing two pages if they aren't much smaller than one. */
  function layOut() {
    finishTurn?.();
    const narrow = stage.clientWidth < 700;
    const room = {
      width: root.clientWidth - (narrow ? 16 : 136),
      height: root.clientHeight - stage.offsetTop - (narrow ? 16 : 40),
    };
    const ratio = pages[0].width / pages[0].height;
    const single = Math.min(room.height, room.width / ratio);
    const facing = Math.min(room.height, room.width / 2 / ratio);
    twoUp = count > 1 && facing >= single * 0.72;

    const height = Math.floor((twoUp ? facing : single) * ZOOM_LEVELS[zoom]);
    size = { height, width: Math.round(height * ratio) };
    book.style.width = `${size.width * (twoUp ? 2 : 1)}px`;
    book.style.height = `${size.height}px`;
    slots.left.style.width = slots.right.style.width = `${size.width}px`;
    slots.left.style.left = "0";
    slots.right.style.left = twoUp ? `${size.width}px` : "0";
    stage.classList.toggle("is-zoomed", zoom > 0);

    show(spreadOf(current));
    updateControls();
  }

  function updateControls() {
    const spread = spreadOf(current);
    const numbers = numbersIn(spread);
    const label = numbers.join("–");
    if (document.activeElement !== input) input.value = label;
    $("count").textContent = String(count);
    for (const button of buttons.previous) button.disabled = numbers[0] === 1;
    for (const button of buttons.next) button.disabled = numbers.at(-1) === count;
    $<HTMLButtonElement>("zoom-out").disabled = zoom === 0;
    $<HTMLButtonElement>("zoom-in").disabled = zoom === ZOOM_LEVELS.length - 1;
    const announcement = `${numbers.length > 1 ? "Pages" : "Page"} ${label} of ${count}`;
    if ($("live").textContent !== announcement) $("live").textContent = announcement;
  }

  /** Keeps ?page= in the address bar current, so it can be copied to share. */
  function updateUrl() {
    const url = new URL(location.href);
    if (current === 1) url.searchParams.delete("page");
    else url.searchParams.set("page", String(current));
    try {
      history.replaceState(history.state, "", url);
    } catch {
      // Safari limits how often this can be called
    }
  }

  // ---- Turning pages ----

  /** Turns to a page. */
  async function goTo(number: number) {
    current = clamp(number);
    const id = ++visit;
    updateControls();
    updateUrl();
    finishTurn?.();
    const next = spreadOf(current);
    if (!isSame(next, shown)) {
      const drawn = Promise.all(numbersIn(next).map(draw)).catch(console.error);
      await Promise.race([drawn, wait(TURN_WAIT_MS)]);
      if (id !== visit) return;
      // Laying out again meanwhile already shows it
      if (!isSame(next, shown) && isSame(next, spreadOf(current))) await turn(next);
      if (id !== visit) return;
    }
    void prepareNeighbors();
  }

  function step(direction: 1 | -1) {
    const numbers = numbersIn(spreadOf(current));
    const target = direction === 1 ? numbers.at(-1)! + 1 : numbers[0] - 1;
    if (target < 1 || target > count) return;
    void goTo(Math.min(...numbersIn(spreadOf(target))));
  }

  /** Animates from the pages on screen to others, as one turning page. */
  function turn(to: Spread): Promise<void> {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      show(to);
      return Promise.resolve();
    }
    const from = shown;
    const forward = Math.max(...numbersIn(to)) > Math.max(...numbersIn(from));
    // Going back is the same turn played in reverse
    const [before, after] = forward ? [from, to] : [to, from];

    // Under the turning page: what's left of the earlier pages, and what
    // appears of the later ones
    fill(slots.left, before.left);
    fill(slots.right, after.right);
    const leaf = makeLeaf(before.right, after.left);
    book.append(leaf.element);

    const shifts = [shiftOf(from), shiftOf(to)];
    const place = (time: number) => {
      const eased = ease(time);
      leaf.bend(forward ? time : 1 - time);
      book.style.transform = `translateX(${shifts[0] + (shifts[1] - shifts[0]) * eased}px)`;
      const shadow = String(0.25 * Math.sin(Math.PI * time));
      slots.left.style.setProperty("--shadow", shadow);
      slots.right.style.setProperty("--shadow", shadow);
    };

    return new Promise((resolve) => {
      const started = performance.now();
      let frame = 0;
      const finish = () => {
        cancelAnimationFrame(frame);
        clearTimeout(timer);
        finishTurn = null;
        slots.left.style.removeProperty("--shadow");
        slots.right.style.removeProperty("--shadow");
        show(to);
        leaf.element.remove();
        resolve();
      };
      const animate = () => {
        const time = (performance.now() - started) / TURN_MS;
        if (time >= 1) return finish();
        place(time);
        frame = requestAnimationFrame(animate);
      };
      // Browsers don't run animation frames in background tabs
      const timer = setTimeout(finish, TURN_MS + 300);
      finishTurn = finish;
      place(0);
      frame = requestAnimationFrame(animate);
    });
  }

  /**
   * The turning page, built from narrow strips that are each hinged to the
   * one before, so it bends like paper.
   * @param front The page on the side that faces the reader at first.
   * @param back The page on its other side, or null for blank paper.
   */
  function makeLeaf(front: number | null, back: number | null) {
    const element = document.createElement("div");
    element.className = "reader-leaf";
    element.style.left = slots.right.style.left;
    element.style.width = `${size.width}px`;

    const width = size.width / TURN_STRIPS;
    const strips: { element: HTMLElement; front: HTMLElement; back: HTMLElement }[] = [];
    for (let i = 0; i < TURN_STRIPS; i++) {
      const strip = document.createElement("div");
      strip.className = "reader-strip";
      strip.style.left = i === 0 ? "0" : `${width}px`;
      // Overlap the next strip a little, or the seams show
      const overlap = i === TURN_STRIPS - 1 ? 0 : 0.75;
      strip.style.width = `${width + overlap}px`;
      const faces = [
        makeFace(front, i * width, width + overlap),
        makeFace(back, size.width - (i + 1) * width - overlap, width + overlap),
      ];
      faces[1].classList.add("reader-face-back");
      strip.append(...faces);
      (strips.at(-1)?.element ?? element).append(strip);
      strips.push({ element: strip, front: faces[0], back: faces[1] });
    }

    return {
      element,
      /** @param time 0 when it lies on the right, 1 when it's turned to the left. */
      bend(time: number) {
        // A single page has nowhere to land, so it only swings out of the way
        const end = twoUp ? 180 : 115;
        let previous = 0;
        strips.forEach((strip, i) => {
          const lag = TURN_BEND * (1 - i / (TURN_STRIPS - 1));
          const angle = end * ease(Math.min(Math.max(time * (1 + TURN_BEND) - lag, 0), 1));
          strip.element.style.transform = `rotateY(${previous - angle}deg)`;
          previous = angle;
          const tilt = Math.sin((angle * Math.PI) / 180);
          strip.front.style.setProperty("--shade", String(0.35 * tilt));
          strip.back.style.setProperty("--shade", String(0.22 * tilt));
        });
      },
    };
  }

  /** One side of a strip: a slice of a page. x and width are in CSS pixels. */
  function makeFace(number: number | null, x: number, width: number): HTMLElement {
    const face = document.createElement("div");
    face.className = "reader-face";
    const source = number === null ? undefined : page(number).canvas;
    if (source) {
      const scale = source.width / size.width;
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(width * devicePixelRatio);
      canvas.height = Math.ceil(size.height * devicePixelRatio);
      canvas.getContext("2d")!
        .drawImage(source, x * scale, 0, width * scale, source.height, 0, 0, canvas.width, canvas.height);
      face.append(canvas);
    }
    return face;
  }

  // ---- Controls ----

  for (const button of buttons.previous) button.addEventListener("click", () => step(-1));
  for (const button of buttons.next) button.addEventListener("click", () => step(1));

  const jump = () => {
    const number = Number.parseInt(input.value, 10);
    if (number && !numbersIn(spreadOf(current)).includes(clamp(number))) void goTo(number);
    input.blur();
    updateControls();
  };
  $("pager").addEventListener("submit", (event) => {
    event.preventDefault();
    jump();
  });
  input.addEventListener("change", jump);
  input.addEventListener("focus", () => input.select());
  input.disabled = false;

  function setZoom(level: number) {
    if (!(level in ZOOM_LEVELS) || level === zoom) return;
    // Keep what's in the middle of the stage there
    const center = {
      x: (stage.scrollLeft + stage.clientWidth / 2) / stage.scrollWidth,
      y: (stage.scrollTop + stage.clientHeight / 2) / stage.scrollHeight,
    };
    zoom = level;
    layOut();
    stage.scrollLeft = center.x * stage.scrollWidth - stage.clientWidth / 2;
    stage.scrollTop = center.y * stage.scrollHeight - stage.clientHeight / 2;
    void redraw();
  }
  $("zoom-in").addEventListener("click", () => setZoom(zoom + 1));
  $("zoom-out").addEventListener("click", () => setZoom(zoom - 1));

  document.addEventListener("keydown", (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    if (event.target instanceof HTMLInputElement || document.querySelector("dialog[open]")) return;
    if (event.key === "ArrowLeft") step(-1);
    else if (event.key === "ArrowRight") step(1);
    else return;
    event.preventDefault();
  });

  // Click or tap a side of the book to turn that way, or swipe it. When it's
  // zoomed in, dragging moves it around instead.
  let press: { x: number; y: number; left: number; top: number } | null = null;
  book.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    press = { x: event.clientX, y: event.clientY, left: stage.scrollLeft, top: stage.scrollTop };
    if (event.pointerType === "mouse") book.setPointerCapture(event.pointerId);
  });
  book.addEventListener("pointermove", (event) => {
    if (!press || zoom === 0 || event.pointerType !== "mouse") return;
    book.classList.add("is-dragging");
    stage.scrollTo(press.left + press.x - event.clientX, press.top + press.y - event.clientY);
  });
  const release = () => {
    press = null;
    book.classList.remove("is-dragging");
  };
  book.addEventListener("pointercancel", release);
  book.addEventListener("pointerup", (event) => {
    const from = press;
    release();
    if (!from || zoom > 0 || isPinched()) return;
    const moved = { x: event.clientX - from.x, y: event.clientY - from.y };
    if (Math.abs(moved.x) > 40 && Math.abs(moved.x) > Math.abs(moved.y)) step(moved.x < 0 ? 1 : -1);
    else if (Math.hypot(moved.x, moved.y) < 8) {
      const bounds = stage.getBoundingClientRect();
      step(event.clientX > bounds.left + bounds.width / 2 ? 1 : -1);
    }
  });

  const isPinched = () => (visualViewport?.scale ?? 1) > 1.05;
  visualViewport?.addEventListener("resize", () => stage.classList.toggle("is-pinched", isPinched()));

  // ---- Start ----

  async function redraw() {
    await Promise.all(numbersIn(spreadOf(current)).map(draw)).catch(console.error);
    void prepareNeighbors();
  }

  book.hidden = false;
  layOut();
  book.hidden = true;
  await Promise.all(numbersIn(spreadOf(current)).map(draw)).catch(console.error);
  $("loading").hidden = true;
  book.hidden = false;
  show(spreadOf(current));
  void prepareNeighbors();

  let resizing: ReturnType<typeof setTimeout>;
  let previousSize = `${root.clientWidth} ${root.clientHeight}`;
  new ResizeObserver(() => {
    const newSize = `${root.clientWidth} ${root.clientHeight}`;
    if (newSize === previousSize) return;
    previousSize = newSize;
    layOut();
    clearTimeout(resizing);
    resizing = setTimeout(redraw, 200);
  }).observe(root);
}

// ---------------------------------------------------------------------------
// The PDF
// ---------------------------------------------------------------------------

/**
 * Works out the magazine's pages.
 * @param pdf The PDF.
 * @param coverUrl The issue's cover, for PDFs that leave it out.
 */
async function loadPages(pdf: PDFDocumentProxy, coverUrl?: string): Promise<Page[]> {
  const pdfPages = await Promise.all(Array.from({ length: pdf.numPages }, (_, i) => pdf.getPage(i + 1)));

  const pages = pdfPages.flatMap((pdfPage): Page[] => {
    const { width, height } = pdfPage.getViewport({ scale: 1 });
    // Some issues are exported as spreads: two facing pages in one
    const across = width > height ? 2 : 1;
    const bleed = { x: (width - TRIM.width * across) / 2, y: (height - TRIM.height) / 2 };
    const crop = [bleed.x, bleed.y].every((edge) => edge >= -1 && edge <= MAX_BLEED) ? bleed : { x: 0, y: 0 };
    const pageWidth = (width - crop.x * 2) / across;
    return Array.from({ length: across }, (_, i) => ({
      source: { pdfPage, x: crop.x + i * pageWidth, y: crop.y },
      width: pageWidth,
      height: height - crop.y * 2,
    }));
  });

  // Issue I's PDF starts with pages 2 and 3, without the cover
  const first = pdfPages[0].getViewport({ scale: 1 });
  if (first.width > first.height && coverUrl) {
    const image = new Image();
    image.src = coverUrl;
    await image.decode();
    pages.unshift({ source: { image }, width: pages[0].width, height: pages[0].height });
  }
  return pages;
}

/**
 * Draws a page on a new canvas.
 * @param page The page.
 * @param height The canvas's height in pixels.
 * @param spine The side it's bound on, which is shaded slightly, or null for no shading.
 */
async function drawPage(page: Page, height: number, spine: "left" | "right" | null): Promise<HTMLCanvasElement> {
  const canvas = document.createElement("canvas");
  const scale = height / page.height;
  canvas.height = height;
  canvas.width = Math.round(page.width * scale);

  if ("image" in page.source) {
    canvas.getContext("2d")!.drawImage(page.source.image, 0, 0, canvas.width, canvas.height);
  } else {
    const { pdfPage, x, y } = page.source;
    const viewport = pdfPage.getViewport({ scale, offsetX: -x * scale, offsetY: -y * scale });
    await pdfPage.render({ canvas, viewport }).promise;
  }

  if (spine) {
    const context = canvas.getContext("2d")!;
    context.resetTransform();
    const depth = canvas.width * 0.05;
    const start = spine === "left" ? 0 : canvas.width;
    const shade = context.createLinearGradient(start, 0, spine === "left" ? depth : canvas.width - depth, 0);
    shade.addColorStop(0, "rgba(0, 0, 0, 0.22)");
    shade.addColorStop(1, "rgba(0, 0, 0, 0)");
    context.fillStyle = shade;
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  return canvas;
}

/**
 * Makes the print and download links act on the PDF the reader has loaded. The
 * browser only lets a page print a PDF, or choose its download's name, when
 * the file is the page's own, not a link to another site. If that fails they
 * go to the PDF, as they do without JS.
 * @param print The print link.
 * @param download The download link; its data attribute is the file name.
 * @param pdf The PDF, once it's open.
 */
function setUpFileLinks(print: HTMLAnchorElement, download: HTMLAnchorElement, pdf: Promise<PDFDocumentProxy>) {
  let file: Promise<string> | undefined;
  /** A URL for the whole PDF, waiting for the rest of it to load if needed. */
  const fileUrl = () =>
    (file ??= pdf
      .then((pdf) => pdf.getData())
      .then((data) => URL.createObjectURL(new Blob([data as BlobPart], { type: "application/pdf" }))));

  const handle = (link: HTMLAnchorElement, action: (url: string) => void | Promise<void>) => {
    link.addEventListener("click", async (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey) return;
      event.preventDefault();
      if (link.getAttribute("aria-busy")) return;
      link.setAttribute("aria-busy", "true");
      try {
        await action(await fileUrl());
      } catch (error) {
        console.error(error);
        location.assign(link.href);
      } finally {
        link.removeAttribute("aria-busy");
      }
    });
  };

  handle(download, (url) => {
    Object.assign(document.createElement("a"), { href: url, download: download.dataset.readerDownload }).click();
  });

  // Phones and tablets can't print a PDF from inside a page, so there the link
  // opens it instead.
  if (!matchMedia("(pointer: fine)").matches) return;
  let frame: HTMLIFrameElement | undefined;
  handle(print, async (url) => {
    if (!frame) {
      frame = document.createElement("iframe");
      // Not display: none, which keeps some browsers from loading the PDF
      frame.style.cssText = "position: fixed; right: 0; bottom: 0; width: 1px; height: 1px; border: 0; opacity: 0;";
      frame.title = "The PDF, for printing";
      frame.tabIndex = -1;
      frame.src = url;
      const loaded = new Promise((resolve) => frame!.addEventListener("load", resolve));
      document.body.append(frame);
      await loaded;
      // The browser's PDF viewer needs a moment after it has loaded
      await wait(500);
    }
    frame.contentWindow!.focus();
    frame.contentWindow!.print();
  });
}

function ease(time: number): number {
  return time < 0.5 ? 2 * time * time : 1 - (2 - 2 * time) ** 2 / 2;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
