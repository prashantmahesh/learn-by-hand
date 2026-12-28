import { createEditor, markdown, onVimWrite, SHORTCUTS } from "./editor.js";
import { mount, el } from "./widgets.js";

const $ = (id) => document.getElementById(id);
const TOKEN = document.querySelector("meta[name=token]").content;
const MAP = [["file", "File"], ["tokens", "Tokenizer"], ["embed", "Embedding"], ["norm", "Norm"], ["attention", "Attention"], ["mlp", "MLP"], ["block", "28 blocks"], ["logits", "Logits"], ["sample", "Chat"]];
const store = { get: (k, d) => localStorage.getItem("llm." + k) ?? d, set: (k, v) => localStorage.setItem("llm." + k, v) };

async function call(path, body) {
  const r = await fetch(path, { method: body ? "POST" : "GET", headers: { "X-Token": TOKEN }, body: body && JSON.stringify(body) });
  const data = await r.json();
  if (!r.ok) throw Object.assign(new Error(data.error), { status: r.status });
  return data;
}
async function stream(path, body, on) {
  const r = await fetch(path, { method: "POST", headers: { "X-Token": TOKEN }, body: JSON.stringify(body) });
  if (r.status === 403) throw new Error("reload");
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
  let rest = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    const lines = (rest + value).split("\n");
    rest = lines.pop();
    for (const l of lines) if (l) on(JSON.parse(l));
  }
}
const api = { times: async () => { const a = (state.activity = await call("/api/activity")); return lessons.filter((l) => l.tests.length).map((l) => ({ title: l.title, number: l.number, passed: passed(l.slug), ...a[l.slug], span: a[l.slug]?.seconds ? span(a[l.slug].seconds) : "" })); }, modelPath: () => state.modelPath, type: (t) => type(t), run: (t) => { tab("console"); $("line").focus(); runLine(t); }, bytes: async (offset, count) => { try { return (await call(`/api/bytes?offset=${offset}&count=${count}`)).bytes; } catch { throw new Error("no model"); } } };

let state, lessons, current, busy = false, dirty = false, stamp, timer;

// ------------------------------------------------------------ editor and saving
const editor = createEditor($("editor"), {
  useVim: store.get("vim", "0") === "1",
  onChange() { dirty = true; $("saved").textContent = "Editing"; clearTimeout(timer); timer = setTimeout(save, 700); },
  useMinimap: store.get("minimap", "1") === "1",
  onMove: () => showPlace(),
  keys: [],
});
onVimWrite(() => save());
function showPlace() {
  const s = editor.status();
  $("where").textContent = s.cursors > 1 ? `${s.cursors} selections` : `Line ${s.line}, Column ${s.column}` + (s.selected ? `, ${s.selected} selected` : "");
}

let saving = Promise.resolve(true);
function save(force) { return (saving = saving.then(() => saveNow(force))); }
async function saveNow(force) {
  clearTimeout(timer);
  if (!dirty && !force) return true;
  const code = editor.get();
  try {
    stamp = (await call("/api/save", { code, stamp, force: !!force })).stamp;
    if (editor.get() === code) dirty = false;
    $("saved").textContent = "Saved"; $("disk").hidden = true;
    return true;
  } catch (e) {
    if (e.status === 409) { $("saved").textContent = "Not saved"; $("disk").hidden = false; }
    else $("saved").textContent = "Not saved. Is start.command still running?";
    return false;
  }
}
$("disk-load").onclick = async () => { const s = await call("/api/source"); editor.replace(s.code); stamp = s.stamp; dirty = false; $("disk").hidden = true; $("saved").textContent = "Loaded"; };
$("disk-keep").onclick = () => save(true);
setInterval(async () => {
  if (dirty || !stamp || document.hidden) return;
  try {
    const s = await call("/api/source?stamp=1");
    if (s.version !== state.version && !dirty && !busy) return location.reload();
    if (s.stamp !== stamp && !dirty) { const f = await call("/api/source"); if (!dirty) { editor.replace(f.code); stamp = f.stamp; $("saved").textContent = "Updated from disk"; } }
  } catch (e) { if (e.status === 403) return location.reload(); $("saved").textContent = "Lost contact. Is start.command still running?"; }
}, 2000);
addEventListener("beforeunload", (e) => { if (dirty) { save(); e.preventDefault(); } });

// ------------------------------------------------------------ time and activity
// Counts a second only while this window is in front and was touched in the last two minutes.
const IDLE = 120;
let touched = Date.now(), pending = 0, keys = 0, lastTick = Date.now();
const note = (event, lesson, more) => fetch("/api/activity", { method: "POST", keepalive: true, headers: { "X-Token": TOKEN }, body: JSON.stringify({ event, lesson, ...more }) }).catch(() => {});
function flushTime() { if (pending >= 1) note("active", current, { seconds: Math.round(pending), keys }); pending = 0; keys = 0; }
for (const kind of ["pointermove", "pointerdown", "keydown", "wheel", "focus"]) addEventListener(kind, (e) => { touched = Date.now(); if (kind === "keydown" && !e.repeat && e.target.closest?.("#editor")) keys++; }, { capture: true, passive: true });
setInterval(() => {
  const now = Date.now(), step = (now - lastTick) / 1000; lastTick = now;
  // A long gap means the computer slept or the tab was frozen.
  if (step < 5 && !document.hidden && document.hasFocus() && now - touched < IDLE * 1000) pending += step;
  if (pending >= 30) flushTime();
}, 1000);
addEventListener("pagehide", flushTime);
document.addEventListener("visibilitychange", () => { if (document.hidden) flushTime(); });
const span = (s) => { const m = Math.round(s / 60); return m < 1 ? "under a minute" : m < 60 ? `${m} minute${m === 1 ? "" : "s"}` : `${Math.floor(m / 60)} h ${m % 60} min`; };
const many = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
function howItWent(slug) {
  const a = state.activity[slug];
  if (!a?.checks || a.to_pass == null) return "";
  const help = [a.hints && many(a.hints, "hint"), a.clues && many(a.clues, "clue")].filter(Boolean).join(" and ");
  return `${a.complete ? "" : "At least "}${span(a.to_pass)} of active time, ${a.checks === 1 ? "passed on the first check" : `passed on check ${a.checks}`}${help ? `, with ${help}` : ""}.`.replace(/^At least under/, "Under").replace(/^./, (c) => c.toUpperCase());
}

// ------------------------------------------------------------ lessons
const passed = (slug) => !!state.progress.passed[slug];
const lesson = (slug) => lessons.find((l) => l.slug === slug);

function drawRail() {
  $("rail").replaceChildren(...state.course.flatMap((d) => [
    el("h2", {}, d.title, el("span", {}, d.label)),
    ...d.lessons.map((l) => el("a", { href: "#" + l.slug, class: passed(l.slug) ? "passed" : "", ...(l.slug === current ? { "aria-current": "page" } : {}) },
      el("i", { "aria-label": passed(l.slug) ? "Passed" : "Lesson " + l.number }, passed(l.slug) ? "✓" : String(l.number)), l.title)),
  ]));
  const checked = lessons.filter((l) => l.tests.length);
  $("count").textContent = `${checked.filter((l) => passed(l.slug)).length} of ${checked.length} passed`;
  $("map").replaceChildren(...MAP.map(([stage, name]) => {
    const own = checked.filter((l) => l.stage === stage), built = own.every((l) => passed(l.slug)), here = lesson(current).stage === stage;
    return el("li", { class: (built ? "built " : "") + (here ? "here " : "") + (["norm", "attention", "mlp"].includes(stage) ? "loop" : ""), title: built ? "Built" : "Not built yet" }, name);
  }));
}
const html = (md) => markdown(md.replace(/^\{\{(.+?)\}\}$/gm, '<div class="widget" data-widget="$1"></div>'));

const unfolded = new Set();   // background sections opened since the page loaded

function show(slug, keepScroll) {
  const l = lesson(slug) ?? lessons[0], at = lessons.indexOf(l), dive = state.course.find((d) => d.lessons.includes(l));
  const changed = current !== l.slug;
  if (changed) { if (current) flushTime(); note("open", l.slug); }
  current = l.slug; store.set("lesson", current);
  const g = $("guide");
  g.replaceChildren(el("div", { class: "where" }, `${dive.label}: ${dive.title.toLowerCase()}. ${dive.blurb}.`), el("h1", {}, l.title));
  if (l.goal.trim()) { const t = el("section", { class: "goal" }); t.innerHTML = html(l.goal); g.append(t); }
  g.insertAdjacentHTML("beforeend", html(l.body));
  if (l.more.length) g.append(el("section", { class: "more" }, ...l.more.map((m, i) => {
    const id = l.slug + i, d = el("details", {}, el("summary", {}, m.title));
    d.insertAdjacentHTML("beforeend", html(m.text));
    d.open = unfolded.has(id);
    d.addEventListener("toggle", () => { if (d.open === unfolded.has(id)) return; if (d.open) { unfolded.add(id); note("more", l.slug, { n: i + 1 }); } else unfolded.delete(id); });
    return d;
  })));
  if (l.outcome.trim()) { const t = el("section", { class: "target" }, el("h2", {}, l.tests.length ? "What your program should do" : "The end")); t.insertAdjacentHTML("beforeend", html(l.outcome)); if (l.example.trim()) { t.append(el("h3", {}, "Example")); t.insertAdjacentHTML("beforeend", html(l.example)); } g.append(t); }
  if (l.hints.length) {
    const key = "hints." + slug, list = el("ol"), more = el("button", { onclick: () => { const n = +store.get(key, 0) + 1; store.set(key, n); note("hint", l.slug, { n }); draw(); } });
    const draw = () => { const n = +store.get(key, 0); list.innerHTML = l.hints.slice(0, n).map((h) => "<li>" + markdown(h) + "</li>").join(""); more.hidden = n >= l.hints.length; more.textContent = n ? "Another hint" : "Stuck? Get a hint"; };
    draw(); g.append(el("section", { class: "hints" }, list, more));
  }
  if (passed(l.slug) && l.after.trim()) { const a = el("section", { class: "after" }, el("h2", {}, "You built it")); a.insertAdjacentHTML("beforeend", html(l.after)); const took = howItWent(l.slug); if (took) a.append(el("p", { class: "took" }, took)); g.append(a); }
  const link = (m, text) => (m ? el("a", { href: "#" + m.slug }, text) : el("span"));
  g.append(el("div", { class: "next" }, link(lessons[at - 1], "← " + (lessons[at - 1]?.title ?? "")), link(lessons[at + 1], (lessons[at + 1]?.title ?? "") + " →")));
  g.querySelectorAll(".widget").forEach((w) => mount(w, api));
  if (!keepScroll) g.scrollTop = 0;
  drawRail();
  $("rail").querySelector("[aria-current]")?.scrollIntoView({ block: "nearest" });
  $("check").disabled = busy || !l.tests.length;
  if (changed && !busy) previewChecks(l);
}
addEventListener("hashchange", () => { if (location.hash) show(location.hash.slice(1)); });

// ------------------------------------------------------------ checks
const tryIt = (command) => el("button", { onclick: () => type(command) }, "Put this in the Console");
const quietPre = (title, text) => [el("h4", {}, title), el("pre", {}, text || "(nothing)")];
function testRow(t, title) {
  return el("details", { class: "test" }, el("summary", {}, el("span", { class: "mark" }, "To do"), el("span", { class: "name" }, title ?? t.name), el("span", { class: "time" })),
    el("div", { class: "inside" }, quietPre("Command", t.command), tryIt(t.command), t.stdin ? quietPre("Typed in", t.stdin) : [], quietPre("Expected", t.expect)));
}
function previewChecks(l) {
  $("checks").replaceChildren(...(l.tests.length ? [el("div", { class: "build" }, "What the checker will run. Open one to see the output it expects."), ...l.tests.map((t) => testRow(t))] : [el("div", { class: "build" }, "This lesson has no checks.")]));
}
const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const errorsIn = (e) => e.diagnostics.filter((d) => d.kind === "error");
const sourceLine = (d) => (editor.get().split("\n")[d.line - 1] ?? "").trim();
// An error can sit in a library header or come from the linker, and then no line of llm.cpp is named. Start at the first one.
const fromFirstError = (text) => { const at = text.search(/^.*\b(error|undefined symbols?|undefined reference)\b.*$/im); return at < 0 ? text : text.slice(at); };
const jump = (d) => el("button", { class: "jump " + d.kind, onclick: () => editor.goto(d.line, d.column) }, `${d.line}:${d.column}  ${d.message}`, d.kind === "error" || !harmless(d) ? el("span", { class: "source" }, sourceLine(d)) : "");
// Tidiness warnings are folded away. Any other kind, such as a missing return, is often the bug itself, so it stays in sight.
const harmless = (d) => /\[-W(sign-|unused|extra-semi|reorder|missing-field|vla|shadow|deprecated)/.test(d.message);
// Errors first and in full.
function buildReport(e) {
  const out = [], errors = errorsIn(e), all = e.diagnostics.filter((d) => d.kind === "warning"), warnings = all.filter(harmless), telling = all.filter((d) => !harmless(d));
  if (e.ok) out.push(el("div", { class: "build" }, e.cached ? "No changes since the last build." : `Compiled in ${e.seconds.toFixed(1)} s.`));
  else out.push(el("div", { class: "build bad" }, "It doesn't compile yet." + (errors.length ? ` ${count(errors.length, "error")} to fix:` : "")));
  out.push(...errors.map(jump));
  if (!e.ok && !errors.length) out.push(el("pre", {}, fromFirstError(e.output)));
  if (telling.length) out.push(el("div", { class: "build" }, "Worth a look:"), ...telling.map(jump));
  if (warnings.length) out.push(el("details", { class: "aside" }, el("summary", {}, count(warnings.length, telling.length ? "other warning" : "warning")), warnings.map(jump)));
  if (!e.ok) out.push(el("details", { class: "aside" }, el("summary", {}, "Full compiler output"), el("pre", {}, e.output)));
  editor.marks(e.diagnostics);
  return out;
}
function consoleReport(e) {
  const errors = errorsIn(e);
  if (!errors.length) return "It doesn't compile yet.\n" + fromFirstError(e.output);
  return `It doesn't compile yet. ${count(errors.length, "error")}:\n` + errors.map((d) => `llm.cpp:${d.line}:${d.column}: ${d.message}\n    ${sourceLine(d)}\n`).join("");
}
function diffLine(text, other, d, cls) {
  if (text == null) return el("span", {}, "(no such line)");
  if (d.exact) {
    let i = 0; const o = other ?? ""; while (i < text.length && text[i] === o[i]) i++;
    return el("span", { class: cls }, text.slice(0, i), el("mark", {}, text.slice(i) || "(ends here)"));
  }
  let k = -1;
  return el("span", { class: cls }, text.split(/(\s+)/).map((w) => (/^\s*$/.test(w) ? w : ++k === d.word ? el("mark", {}, w) : w)));
}
function setBusy(on) { busy = on; $("stop").hidden = !on; $("check").disabled = on || !lesson(current).tests.length; $("check-all").disabled = on; }

const clueButton = (e) => { const c = el("button", { class: "offer", onclick: () => { note("clue", e.slug, { test: e.index }); c.replaceWith(el("div", { class: "clue" }, e.clue)); } }, "I recognize this one. Show me a clue"); return c; };

// After 15 active minutes or 10 failed checks without a new hint, point to the next one. It stays closed until it's clicked.
function offerHint(slug) {
  const l = lesson(slug), a = state.activity[slug], open = +store.get("hints." + slug, 0);
  if (passed(slug) || !a || open >= l.hints.length || (a.stuck_checks < 10 && a.stuck_seconds < 900)) return "";
  return el("button", { onclick: () => { const h = $("guide").querySelector(".hints"); h?.scrollIntoView({ block: "center" }); h?.querySelector("button")?.focus({ preventScroll: true }); } }, open ? "Stuck? There's another hint" : "Stuck? There's a hint for this");
}

// The course can change on disk while this page is open. A check runs the tests as they are now, so read them again first.
async function refreshLessons() {
  for (const d of (await call("/api/state")).course) for (const l of d.lessons) { const mine = lesson(l.slug); if (mine) Object.assign(mine, l); }
}

async function checkLessons(slugs) {
  slugs = slugs.filter((s) => lesson(s).tests.length);
  if (busy || !slugs.length) return;
  flushTime();
  if (running) await call("/api/stop", {});
  setBusy(true); tab("checks");
  const several = slugs.length > 1, box = $("checks"), rows = {}, verdicts = {};
  let clock = 0, now = null;   // the row that is running, and its seconds
  try {
    if (!(await save())) { box.replaceChildren(el("div", { class: "build bad" }, "Your code couldn't be saved, so nothing was checked.")); return; }
    box.replaceChildren(el("div", { class: "build" }, "Compiling…"));
    await refreshLessons();
    await stream("/api/check", { slugs, safe: $("safe").checked }, (e) => {
      if (e.type === "build") {
        box.replaceChildren(...buildReport(e));
        if (e.ok) for (const s of slugs) lesson(s).tests.forEach((t, i) => box.append((rows[s + i] = testRow(t, several ? `${lesson(s).title}: ${t.name}` : t.name))));
      } else if (e.type === "start") {
        const row = (now = rows[e.slug + e.index]), since = Date.now();
        row.querySelector(".mark").textContent = "Running";
        clearInterval(clock); clock = setInterval(() => (row.querySelector(".time").textContent = `${Math.round((Date.now() - since) / 1000)} s`), 1000);
      } else if (e.type === "result") {
        const row = rows[e.slug + e.index], t = lesson(e.slug).tests[e.index];
        clearInterval(clock); now = null; row.classList.add(e.status); row.querySelector(".mark").textContent = e.status === "pass" ? "Pass" : "Not yet";
        row.querySelector(".time").textContent = [e.note, e.seconds.toFixed(1) + " s"].filter(Boolean).join(", ");
        const inside = [];
        if (e.message) inside.push(el("p", {}, e.message));
        if (e.diff) inside.push(el("div", { class: "diff" }, el("span", {}, "Expected"), diffLine(e.diff.want, e.diff.got, e.diff, "want"), el("span", {}, "Yours"), diffLine(e.diff.got, e.diff.want, e.diff, "got")));
        if (e.clue) inside.push(clueButton(e));
        if (e.stderr) inside.push(...quietPre("Standard error", e.stderr));
        inside.push(...quietPre("Command", e.command), tryIt(e.command), ...(t.stdin ? quietPre("Typed in", t.stdin) : []), ...quietPre("Your output", e.got), ...quietPre("Expected", t.expect));
        row.querySelector(".inside").replaceChildren(...inside);
        if (e.status === "fail" && !box.querySelector(".test.fail[open]")) { row.open = true; row.scrollIntoView({ block: "nearest" }); }
      } else if (e.type === "clue") {   // found by a second look, so it replaces a guess made from the output
        const inside = rows[e.slug + e.index].querySelector(".inside"), old = inside.querySelector(".offer, .clue"), at = inside.querySelector(".diff") ?? inside.firstChild;
        if (old) old.replaceWith(clueButton(e)); else at.after(clueButton(e));
      } else if (e.type === "lesson") verdicts[e.slug] = e.ok;
      else if (e.type === "stopped") { clearInterval(clock); if (now) now.querySelector(".mark").textContent = "Stopped"; box.prepend(el("div", { class: "build" }, "Stopped.")); }
    });
    const done = Object.keys(verdicts);
    if (done.length) {
      const bad = done.filter((s) => !verdicts[s]);
      ({ progress: state.progress, activity: state.activity } = await call("/api/state"));
      const v = el("div", { class: "verdict " + (bad.length ? "fail" : "pass") });
      if (several) v.append(bad.length ? `Not passing: ${bad.map((s) => lesson(s).title).join(", ")}` : `All ${done.length} lessons pass.`);
      else if (bad.length) v.append("Not there yet.", offerHint(slugs[0]));
      else { const next = lessons[lessons.indexOf(lesson(slugs[0])) + 1]; v.append("Lesson passed.", next ? el("button", { onclick: () => { location.hash = next.slug; } }, "Next: " + next.title) : ""); }
      if (done.length === slugs.length) box.prepend(v);
      box.scrollTop = bad.length ? box.scrollTop : 0;
      const wasOpen = current; show(current, true);
      if (!several && !bad.length && wasOpen === slugs[0]) $("guide").querySelector(".after")?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    }
  } catch (e) {
    console.error(e);
    const there = await call("/api/source?stamp=1").then(() => true, () => false);
    box.replaceChildren(el("div", { class: "build bad" }, e.message === "reload" ? "The IDE was restarted. Reload this page to carry on." : there ? "Something went wrong in this page, not in your code. Reload the page and check again." : "Lost contact with the IDE. Is start.command still running?"));
  } finally { clearInterval(clock); setBusy(false); }
}
$("check").onclick = () => checkLessons([current]);
$("check-all").onclick = () => { const at = lessons.indexOf(lesson(current)); checkLessons(lessons.filter((l, i) => passed(l.slug) || i <= at).map((l) => l.slug)); };
const halt = () => call("/api/stop", {});
$("stop").onclick = $("halt").onclick = halt;
// Control + C stops whatever is running, unless it is the copy key and there is something to copy.
addEventListener("keydown", (e) => { if (busy && e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "c" && (/Mac/.test(navigator.platform) || !String(getSelection()))) { e.preventDefault(); e.stopPropagation(); halt(); } }, true);

// ------------------------------------------------------------ console
let running = false, cwd = "", typed = JSON.parse(store.get("history", "[]")), back = 0;
const print = (text, cls = "") => { const s = $("screen"), low = s.scrollHeight - s.scrollTop - s.clientHeight < 40; const last = s.lastChild; if (last && last.className === cls && last.textContent.length < 5000) last.append(text); else s.append(el("span", { class: cls }, text)); if (low) s.scrollTop = s.scrollHeight; };
const prompt = () => { $("prompt").textContent = running ? "input" : `${cwd} $`; $("eof").hidden = $("halt").hidden = !running; };
const type = (text) => { tab("console"); $("line").value = text; $("line").focus(); };
async function runLine(line) {
  if (busy || !line.trim()) return;
  $("line").value = ""; back = 0;
  if (typed.at(-1) !== line) store.set("history", JSON.stringify((typed = [...typed, line].slice(-200))));
  if (line.trim() === "clear") return $("screen").replaceChildren();
  if (!(await save())) return print("Your code couldn't be saved, so nothing ran.\n", "err");
  setBusy(true); running = true; print(`${cwd} $ `, "meta"); print(line + "\n", "typed"); prompt(); $("screen").scrollTop = $("screen").scrollHeight;
  try {
    await stream("/api/run", { line, safe: $("safe").checked }, (m) => {
      if (m.type === "build") { editor.marks(m.diagnostics); if (!m.ok) print(consoleReport(m), "err"); }
      else if (m.type === "out") print(m.text);
      else if (m.type === "err") print(m.text, "err");
      else if (m.type === "exit") { if (m.cwd) cwd = m.cwd; const t = $("screen").textContent; if (t && !t.endsWith("\n")) print("\n"); if (m.message) print(m.message + "\n", "meta"); }
    });
  } catch (e) { print(e.message === "reload" ? "\nThe IDE was restarted. Reload this page.\n" : "\nLost contact with the IDE. Is start.command still running?\n", "err"); }
  running = false; setBusy(false); prompt();
}
$("run").onsubmit = (e) => {
  e.preventDefault();
  if (!running) return runLine($("line").value);
  const text = $("line").value + "\n"; $("line").value = ""; print(text, "typed"); call("/api/stdin", { text });
};
const endInput = () => running && call("/api/stdin", { eof: true });
$("eof").onclick = endInput;
$("line").onkeydown = async (e) => {
  const k = e.key;
  if (e.ctrlKey && k === "d" && running) { e.preventDefault(); endInput(); }
  else if (e.ctrlKey && k === "l") { e.preventDefault(); $("screen").replaceChildren(); }
  else if (running) return;
  else if (k === "ArrowUp" || k === "ArrowDown") { e.preventDefault(); back = Math.max(0, Math.min(typed.length, back + (k === "ArrowUp" ? 1 : -1))); $("line").value = back ? typed[typed.length - back] : ""; }
  else if (k === "Tab" && !e.shiftKey && $("line").value.trim()) { e.preventDefault(); const was = $("line").value, r = await call("/api/complete", { line: was }); if ($("line").value !== was) return; $("line").value = r.line; if (r.names.length && r.line === was) print(r.names.join("   ") + "\n", "meta"); }
};
$("screen").onclick = () => { if (!String(getSelection())) $("line").focus(); };
function tab(name) { for (const n of ["checks", "console"]) { $(n).hidden = n !== name; $("tab-" + n).setAttribute("aria-selected", n === name); } }
$("tab-checks").onclick = () => tab("checks"); $("tab-console").onclick = () => { tab("console"); $("line").focus(); };

// ------------------------------------------------------------ palette and shortcuts
const MAC = /Mac/.test(navigator.platform);
const keyName = (k) => k.split(" ").map((c) => { const p = c.replace(/-$/, "minus").split("-").map((x) => x.replace("minus", "")), last = p.length > 1 && !p.at(-1) ? (p.pop(), "-") : p.pop(), sign = { ArrowUp: "↑", ArrowDown: "↓", Space: "Space", Enter: "↩" }[last] ?? last.toUpperCase(); return MAC ? p.map((m) => ({ Mod: "⌘", Shift: "⇧", Alt: "⌥", Ctrl: "⌃" })[m]).join("") + sign : [...p.map((m) => (m === "Mod" ? "Ctrl" : m)), sign].join("+"); }).join(", ");
const NAMES = { selectNextOccurrence: "Select next occurrence of this word", skipOccurrence: "Skip this occurrence, select the next", selectAllOccurrences: "Select all occurrences", splitLines: "Split selection into lines", selectLine: "Select line", deleteLine: "Delete line", duplicate: "Duplicate line", joinLines: "Join lines", lineBelow: "Insert line below", lineAbove: "Insert line above", moveLineUp: "Move line up", moveLineDown: "Move line down", comment: "Toggle comment", blockComment: "Toggle block comment", indent: "Indent", outdent: "Unindent", reindent: "Reindent selection", matchingBracket: "Jump to matching bracket", selectScope: "Expand selection to scope", cursorUp: "Add cursor above", cursorDown: "Add cursor below", upper: "Upper case", lower: "Lower case", fold: "Fold", unfold: "Unfold", foldAll: "Fold all", unfoldAll: "Unfold all" };
let fontSize = +store.get("font", 0) || null;
const setFont = (n) => { fontSize = Math.max(9, Math.min(28, n)); store.set("font", fontSize); document.body.style.setProperty("--code-size", fontSize + "px"); editor.view.requestMeasure(); };
const nowFont = () => fontSize ?? parseFloat(getComputedStyle(editor.view.dom).fontSize);
const commandList = () => [
  { name: "Check this lesson", key: "Mod-b", run: () => checkLessons([current]) },
  { name: "Check everything so far", run: () => $("check-all").click() },
  { name: "Run the last Console command again", key: "Mod-Shift-b", run: () => { tab("console"); $("line").focus(); runLine($("line").value || typed.at(-1) || ""); } },
  { name: "Go to anything", key: "Mod-p", run: () => openPalette("") },
  { name: "Go to symbol", key: "Mod-r", run: () => openPalette("@") },
  { name: "Go to line", key: "Ctrl-g", run: () => openPalette(":") },
  { name: "Find and replace", key: "Mod-f", run: () => editor.run("find") },
  { name: "Show or hide the lesson list", key: "Mod-k Mod-b", run: () => $("toggle-rail").click() },
  { name: (editor.minimapOn ? "Hide" : "Show") + " the minimap", run: () => { editor.minimap(!editor.minimapOn); store.set("minimap", editor.minimapOn ? "1" : "0"); } },
  { name: (editor.wrapOn ? "Turn off" : "Turn on") + " word wrap", run: () => editor.wrap(!editor.wrapOn) },
  { name: "Bigger code", key: "Mod-=", run: () => setFont(nowFont() + 1) },
  { name: "Smaller code", key: "Mod--", run: () => setFont(nowFont() - 1) },
  { name: (editor.vimOn ? "Turn off" : "Turn on") + " Vim keys", run: () => $("vim").click() },
  ...Object.entries(NAMES).map(([id, name]) => ({ name, key: SHORTCUTS[id], run: () => editor.run(id) })),
];
// Letters in order, as in Sublime. Tighter and earlier matches come first.
function fuzzy(query, text) {
  const q = query.toLowerCase().replace(/\s/g, ""), t = text.toLowerCase(), hits = [];
  let at = -1, cost = 0;
  for (const ch of q) { const next = t.indexOf(ch, at + 1); if (next < 0) return null; if (next !== at + 1) cost += /\W|^$/.test(t[next - 1] ?? "") ? 1 : 3 + (next - at) / 10; at = next; hits.push(at); }
  return { cost: cost + text.length / 1000, hits };
}
let options = [], chosen = 0, origin = null, picked = false;
function openPalette(prefix) {
  origin = editor.place(); picked = false;
  $("ask").value = prefix; $("ask").placeholder = prefix === ">" ? "" : "Lesson or symbol.  @ symbols   : line   > commands";
  if (!$("palette").open) $("palette").showModal();
  $("ask").focus(); refine();
}
function refine() {
  const raw = $("ask").value, mode = "@:>".includes(raw[0] ?? " ") ? raw[0] : "", q = mode ? raw.slice(1) : raw;
  const symbols = () => editor.symbols().map((s) => ({ name: s.name, note: s.kind, run: () => { editor.jump(s.at); editor.view.focus(); }, peek: () => editor.jump(s.at) }));
  let list;
  if (mode === ":") { const n = parseInt(q); list = n > 0 ? [{ name: `Line ${n}`, run: () => editor.goto(n), peek: () => editor.goto(n) }] : []; if (list[0]) { list[0].peek(); $("ask").focus(); } options = list; }
  else {
    list = mode === ">" ? commandList().map((c) => ({ ...c, note: c.key ? keyName(c.key) : "" })) : mode === "@" ? symbols() : [...symbols(), ...lessons.map((l) => ({ name: l.title, note: `lesson ${l.number}`, run: () => { location.hash = l.slug; } }))];
    options = q ? list.map((o) => ({ ...o, m: fuzzy(q, o.name) })).filter((o) => o.m).sort((a, b) => a.m.cost - b.m.cost) : list;
  }
  chosen = 0; drawOptions(mode === "@" && q);
}
function drawOptions(peek) {
  $("answers").replaceChildren(...options.map((o, i) => el("li", { id: "o" + i, role: "option", "aria-selected": String(i === chosen), onclick: () => choose(i) }, el("div", {}, [...o.name].map((c, k) => (o.m?.hits.includes(k) ? el("b", {}, c) : c))), el("span", {}, o.note ?? ""))));
  if (!options.length) $("answers").append(el("li", {}, "Nothing matches"));
  $("ask").setAttribute("aria-activedescendant", "o" + chosen);
  $("o" + chosen)?.scrollIntoView({ block: "nearest" });
  if (peek) options[chosen]?.peek?.();
}
function choose(i) { const o = options[i]; if (!o) return; picked = true; $("palette").close(); o.run(); }
$("ask").oninput = refine;
$("ask").onkeydown = (e) => {
  const d = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (d && options.length) { chosen = (chosen + d + options.length) % options.length; drawOptions($("ask").value[0] === "@"); e.preventDefault(); }
  if (e.key === "Enter") { choose(chosen); e.preventDefault(); }
};
$("palette").onclose = () => { if (!picked) { editor.back(origin); editor.view.focus(); } };
$("palette").onclick = (e) => { if (e.target === $("palette")) $("palette").close(); };
$("goto").onclick = () => openPalette("@"); $("commands").onclick = () => openPalette(">");
let chord = 0;
addEventListener("keydown", (e) => {
  const mod = MAC ? e.metaKey : e.ctrlKey, k = e.key.toLowerCase(), inEditor = editor.view.hasFocus;
  const go = (fn) => { e.preventDefault(); e.stopPropagation(); chord = 0; fn(); };
  if ($("palette").open) return;
  if (editor.vimOn && inEditor && !MAC && !e.shiftKey && "rdfb".includes(k)) return;   // Vim owns these on other systems
  if (mod && k === "b" && Date.now() - chord < 1500) return go(() => $("toggle-rail").click());
  if (mod && k === "k" && !e.shiftKey) { chord = Date.now(); if (!inEditor) e.preventDefault(); return; }
  if (e.ctrlKey && k === "g" && !e.metaKey && !e.shiftKey) return go(() => openPalette(":"));
  if (e.ctrlKey && k === "b" && !e.metaKey && !(editor.vimOn && inEditor)) return go(() => (e.shiftKey ? commandList()[2].run() : checkLessons([current])));
  if (!mod || e.altKey) return;
  if (k === "s") go(() => save());
  else if (k === "p") go(() => openPalette(e.shiftKey ? ">" : ""));
  else if (k === "r" && !e.shiftKey) go(() => openPalette("@"));
  else if (k === "b") go(() => (e.shiftKey ? commandList()[2].run() : checkLessons([current])));
  else if (k === "=" || k === "+") go(() => setFont(nowFont() + 1));
  else if (k === "-") go(() => setFont(nowFont() - 1));
}, true);

// ------------------------------------------------------------ layout, theme, model
function grip(id, name, measure) {
  const g = $(id), set = (v) => { v = Math.max(15, Math.min(80, v)); document.body.style.setProperty(name, v + "%"); store.set(name, v); return v; };
  let now = +store.get(name, name === "--guide" ? 36 : 38); if (store.get(name)) set(now);
  g.onpointerdown = (e) => { g.setPointerCapture(e.pointerId); g.onpointermove = (m) => (now = set(measure(m))); g.onpointerup = () => (g.onpointermove = null); };
  g.onkeydown = (e) => { const d = { ArrowLeft: -2, ArrowRight: 2, ArrowUp: 2, ArrowDown: -2 }[e.key]; if (d) { now = set(now + d); e.preventDefault(); } };
}
grip("grip-guide", "--guide", (e) => { const r = $("guide").getBoundingClientRect(), m = document.querySelector("main").getBoundingClientRect(); return ((e.clientX - r.left) / m.width) * 100; });
grip("grip-panel", "--panel", (e) => { const r = $("bench").getBoundingClientRect(); return ((r.bottom - e.clientY) / r.height) * 100; });
$("toggle-rail").onclick = (e) => { const m = document.querySelector("main"), small = innerWidth <= 1000; const open = small ? m.classList.toggle("rail-open") : !m.classList.toggle("no-rail"); e.currentTarget.setAttribute("aria-expanded", open); };
function theme(t) { document.documentElement.dataset.theme = t; $("theme").textContent = t === "dark" ? "Light" : "Dark"; }
theme(store.get("theme", "dark"));
$("theme").onclick = () => { const t = document.documentElement.dataset.theme === "dark" ? "light" : "dark"; store.set("theme", t); theme(t); };
$("vim").setAttribute("aria-pressed", editor.vimOn);
$("vim").onclick = () => { const on = !editor.vimOn; editor.vim(on); store.set("vim", on ? "1" : "0"); $("vim").setAttribute("aria-pressed", on); };

async function model(status) {
  const box = $("model"), mb = (n) => (n / 1e6).toFixed(0);
  if (status.state === "ready") { if (!box.hidden) { box.hidden = true; show(current, true); } return; }
  const start = () => call("/api/download", {}).then(model);
  box.hidden = false;
  if (status.state === "downloading") box.replaceChildren(`Downloading the model: ${mb(status.have)} of ${mb(status.total)} MB`, el("progress", { max: status.total, value: status.have }), "You can start reading.");
  else if (status.state === "verifying") box.replaceChildren("Checking the download…");
  else if (status.state === "failed") box.replaceChildren(el("span", { title: status.error }, "The download didn't finish. " + status.error.split("\n")[0]), el("button", { onclick: start }, "Try again"));
  else box.replaceChildren("The course needs one file: Qwen3-0.6B, 639 MB.", el("button", { class: "main", onclick: start }, "Download the model"));
  if (["downloading", "verifying"].includes(status.state)) setTimeout(async () => { try { model(await call("/api/model")); } catch { setTimeout(() => location.reload(), 5000); } }, 1000);
}

state = await call("/api/state");
lessons = state.course.flatMap((d) => d.lessons);
stamp = state.source.stamp; editor.load(state.source.code); showPlace(); cwd = state.cwd; prompt();
print("This is a shell. Try ls models. Type llm to compile and run your program. $MODEL is the path of your model file.\n", "meta");
if (fontSize) setFont(fontSize);
$("file").title = state.sourcePath;
show(location.hash.slice(1) || store.get("lesson", lessons[0].slug));
model(state.model);
if (!state.compiler) $("checks").prepend(el("div", { class: "build bad" }, "No C++ compiler found. On a Mac, open Terminal and run: xcode-select --install"));
