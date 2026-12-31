const root = document.querySelector<HTMLElement>(".watchmen")!;
const progress = root.querySelector<HTMLElement>(".read-progress")!;
const picture = root.querySelector<HTMLElement>(".cover-picture")!;
const motion = matchMedia("(prefers-reduced-motion: reduce)");
const short = matchMedia("(max-height: 480px)");
const narrow = matchMedia("(max-width: 740px)");
const stacks = Array.from(root.querySelectorAll<HTMLElement>(".records, .sacramento"), group => {
  const beats = [...group.querySelectorAll<HTMLElement>(":scope > .beat, :scope > .cinema")];
  beats.forEach((beat, i) => beat.style.setProperty("--row", String(i + 1)));
  group.style.setProperty("--count", String(beats.length));
  // The photos occupy more of the phone screen than the document scans.
  const mobileFocus = group.classList.contains("sacramento") ? .66 : .57;
  const steps = beats.map(beat => beat.querySelector<HTMLElement>(".step, .voice")!);
  return { group, beats, steps, mobileFocus };
});

// Use scroll position, including reverse scrolls and deep links. Never capture the wheel.
let queued = false;
function update() {
  queued = false;
  const height = window.innerHeight;
  const extent = document.documentElement.scrollHeight - height;
  progress.style.transform = `scaleX(${Math.max(0, Math.min(1, scrollY / extent))})`;
  if (motion.matches || short.matches) return;
  if (scrollY < height * 3) {
    const reveal = Math.min(1, Math.max(0, (scrollY / height - .1) / .55));
    picture.style.setProperty("--photo", String(reveal));
  }
  for (const { group, beats, steps, mobileFocus } of stacks) {
    const rect = group.getBoundingClientRect();
    group.classList.toggle("in-view", rect.top < height * .54 && rect.bottom > height * .15);
    if (rect.bottom < 0 || rect.top > height) continue;
    const target = height * (narrow.matches ? mobileFocus : .5);
    const index = steps.reduce((current, step, i) =>
      step.getBoundingClientRect().top <= target ? i : current, 0);
    beats.forEach((beat, i) => beat.classList.toggle("current", i === index));
  }
}
function schedule() {
  if (!queued) requestAnimationFrame(update);
  queued = true;
}
function syncLayout() {
  for (const {group, beats} of stacks) {
    beats.forEach((beat, i) => beat.classList.toggle("current", i === 0));
    group.classList.toggle("synced", !motion.matches && !short.matches);
  }
  picture.style.removeProperty("--photo");
  schedule();
}
syncLayout();
motion.addEventListener("change", syncLayout);
short.addEventListener("change", syncLayout);
narrow.addEventListener("change", syncLayout);
window.addEventListener("scroll", schedule, { passive: true });
window.addEventListener("resize", schedule);
window.addEventListener("pageshow", schedule);

// Both fire clips can play silently side by side. Never mix their sound or
// restart a clip a reader paused, and leave all playback manual for reduced motion.
const videos = [...root.querySelectorAll("video")];
const started = new WeakSet<HTMLVideoElement>();
const watcher = new IntersectionObserver(entries => {
  for (const entry of entries) {
    const video = entry.target as HTMLVideoElement;
    if (entry.intersectionRatio < .25) {
      if (!video.paused) {
        video.pause();
        started.delete(video);
      }
      video.muted = true;
    } else if (entry.intersectionRatio >= .6 && !motion.matches && !started.has(video)) {
      started.add(video);
      video.muted = true;
      video.play().catch(() => { /* Native controls remain available. */ });
    }
  }
}, {threshold: [0, .25, .6]});
for (const video of videos) {
  watcher.observe(video);
  video.addEventListener("play", () => started.add(video));
  video.addEventListener("volumechange", () => {
    if (!video.muted) for (const other of videos) if (other !== video) other.muted = true;
  });
}
motion.addEventListener("change", () => {
  if (motion.matches) videos.forEach(video => video.pause());
});

const copy = root.querySelector<HTMLButtonElement>("#copy-link")!;
copy.hidden = false;
const url = location.href.split("#")[0];
root.querySelector<HTMLAnchorElement>("#mail-link")!.href =
  `mailto:?subject=${encodeURIComponent(document.title)}&body=${encodeURIComponent(url)}`;
copy.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(url);
    copy.textContent = "Link copied";
    setTimeout(() => { copy.textContent = "Copy link"; }, 1800);
  } catch {
    window.prompt("Copy article link", url);
  }
});
