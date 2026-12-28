// Small interactive figures used inside the lessons.
let shared;
const data = () => (shared ??= fetch("data.json").then((r) => r.json()));
export function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k in e && k !== "list") e[k] = v;
    else e.setAttribute(k, v);
  }
  e.append(...kids.flat().filter((x) => x != null));
  return e;
}
const slider = (label, min, max, step, value, show, onmove) => {
  const out = el("span", {}, show(value));
  const input = el("input", { type: "range", min, max, step, oninput: () => { out.textContent = show(+input.value); onmove(+input.value); } });
  input.value = value;
  return el("label", {}, label, input, out);
};
const pick = (label, options, onpick) => el("label", {}, label, el("select", { onchange: (e) => onpick(e.target.value) }, options.map((o) => el("option", {}, o))));
const softmax = (x) => { const m = Math.max(...x), e = x.map((v) => Math.exp(v - m)), s = e.reduce((a, b) => a + b, 0); return e.map((v) => v / s); };
const num = (x) => (Number.isFinite(x) ? String(+x.toPrecision(6)) : String(x));

// The rules of the "split" and "runs" lessons, as [piece, number of the rule].
const L = "a-zA-Z\\u0080-\\uffff", RULES = [/'(?:s|t|re|ve|m|ll|d)/iy, new RegExp(`[^${L}0-9\\r\\n]?[${L}]+`, "y"), /[0-9]/y, new RegExp(` ?[^\\t-\\r ${L}0-9]+[\\r\\n]*`, "y"), /[\t-\r ]*[\r\n]/y, /[\t-\r ]+(?![^\t-\r ])|[\t-\r ]/y];
export function splitText(s) {
  const out = [];
  for (let at = 0; at < s.length; at += out.at(-1)[0].length) {
    RULES.some((r, i) => { r.lastIndex = at; const m = r.exec(s); if (m) out.push([m[0], i + 1]); return m; }) || out.push([s[at], 0]);
  }
  return out;
}

function halfValue(h) {
  const s = h >> 15 ? -1 : 1, e = (h >> 10) & 31, m = h & 1023;
  return e === 31 ? (m ? NaN : s * Infinity) : e ? s * 2 ** (e - 15) * (1 + m / 1024) : s * 2 ** -14 * (m / 1024);
}

function hexView(box, bytes, fields, offset = 0) {
  const note = el("div", { class: "note" }, "Hover over a byte, or tap it.");
  const hex = el("div", { class: "hex" }), wide = box.clientWidth > 640 ? 16 : 8;
  const owner = [];
  fields.forEach((f, i) => { for (let k = 0; k < f.size; k++) owner.push(i); });
  const cells = [], chars = [];
  const light = (i) => {
    if (owner[i] == null) return;
    cells.concat(chars).forEach((c) => c.classList.toggle("on", owner[+c.dataset.i] === owner[i]));
    note.textContent = fields[owner[i]].text;
  };
  for (let r = 0; r < bytes.length; r += wide) {
    const line = [...bytes.slice(r, r + wide)];
    hex.append(el("span", { class: "dim" }, String(offset + r).padStart(5) + "  "));
    line.forEach((b, k) => { const c = el("b", { class: owner[r + k] == null ? "" : "f" + (owner[r + k] % 4), onmouseenter: () => light(r + k), onclick: () => light(r + k) }, b.toString(16).padStart(2, "0")); c.dataset.i = r + k; cells.push(c); hex.append(c, " "); });
    hex.append("   ".repeat(wide - line.length) + " ");
    line.forEach((b, k) => { const c = el("b", { class: "dim" }, b > 32 && b < 127 ? String.fromCharCode(b) : "·"); c.dataset.i = r + k; chars.push(c); hex.append(c); });
    hex.append("\n");
  }
  return [hex, note];
}

const HEX = {
  header: [0, 32, () => [[4, 'The magic: the letters "GGUF".'], [4, "Version: 3, as a little-endian uint32. The small end comes first."], [8, "Tensor count: 0x0136 is 310."], [8, "Metadata count: 0x20 is 32."], [8, "The first metadata entry begins here: the length of its key."]]],
  meta: [24, 96, () => [[8, "Key length: 0x14 is 20 bytes."], [20, 'The key: "general.architecture".'], [4, "Value type 8: a string."], [8, "The value's length: 5 bytes."], [5, 'The value: "qwen3". Now you know what this file is.'], [8, "The next key's length: 12. The pattern repeats."], [12, 'The key: "general.type".'], [4, "Value type 8 again."], [8, "Length 5."], [5, 'The value: "model".'], [8, "And the next entry begins."], [6, "Its key."]]],
  tensors: [5933728, 0, null],
};

const makers = {
  async times(box, _, api) {
    const rows = (await api.times()).filter((r) => r.passed || r.seconds);
    box.append(el("table", {}, el("tr", {}, ["Lesson", "Active time", "Checks to pass", "Hints", "Clues"].map((h) => el("th", {}, h))),
      rows.map((r) => el("tr", {}, [`${r.number}. ${r.title}`, r.complete === false && r.span ? `${r.span}, not all recorded` : r.span || "Not recorded", r.checks || "", r.hints || "", r.clues || ""].map((c) => el("td", {}, String(c)))))),
      el("div", { class: "note" }, "Time counts only while this window is in front and you've touched it in the last two minutes."));
  },
  model(box, _, api) {
    box.append(el("div", { class: "note" }, "Your model file is here:"), el("pre", { class: "path" }, api.modelPath()),
      el("div", { class: "row", style: "margin: 10px 0 0" }, el("button", { type: "button", onclick: () => api.run("ls models") }, "Look in that folder"), el("button", { type: "button", onclick: () => api.type("llm size $MODEL") }, "Get ready to run your program")));
  },
  async hex(box, which, api) {
    let [offset, count, fields] = HEX[which];
    if (which === "tensors") {
      // The directory sits just before the data. Find its first name in the bytes.
      const name = [..."output_norm.weight"].map((c) => c.charCodeAt(0));
      const start = 5952192 - 24576;
      const all = [];
      for (let o = start; o < 5952192; o += 4096) all.push(...(await api.bytes(o, 4096)));
      const at = all.findIndex((_, i) => name.every((c, k) => all[i + k] === c));
      offset = start + at - 8; count = 112;
      fields = () => [[8, "Name length: 0x12 is 18 bytes."], [18, 'The name: "output_norm.weight".'], [4, "One dimension."], [8, "Dimension 0: 0x400 is 1024."], [4, "Storage type 0: plain 32-bit floats."], [8, "Offset 0: the very first thing in the data section."], [8, "The next name's length: 17."], [17, 'The name: "token_embd.weight".'], [4, "Two dimensions."], [8, "Dimension 0: 1024, the length of a row."], [8, "Dimension 1: 0x25180 is 151,936, the number of rows."], [4, "Storage type 8: Q8_0."], [8, "Offset 0x1000: 4,096 bytes in, right after the 1,024 floats before it."]];
    }
    const bytes = await api.bytes(offset, count);
    box.append(...hexView(box, bytes, fields().map(([size, text]) => ({ size, text })), offset));
  },
  half(box) {
    let h = 0x3c00;
    const bits = el("div", { class: "bits" }), out = el("output");
    const draw = () => {
      bits.replaceChildren(...[...Array(16)].map((_, i) => el("button", { type: "button", class: (i === 0 ? "s" : i < 6 ? "e" : "m") + (i === 1 || i === 6 ? " gap" : ""), "aria-label": `Bit ${15 - i}`, onclick: () => { h ^= 1 << (15 - i); draw(); bits.children[i].focus(); } }, String((h >> (15 - i)) & 1))));
      out.textContent = `${h.toString(16).padStart(4, "0")}   s = ${h >> 15}, e = ${(h >> 10) & 31}, m = ${h & 1023}   value = ${num(halfValue(h))}`;
    };
    draw();
    box.append(bits, out, el("div", { class: "row", style: "margin: 10px 0 0" }, [["1", 0x3c00], ["−2", 0xc000], ["Largest", 0x7bff], ["Smallest above 0", 1], ["Infinity", 0x7c00]].map(([t, v]) => el("button", { type: "button", onclick: () => { h = v; draw(); } }, t))));
  },
  async q8(box, _, api) {
    const b = await api.bytes(5952192 + 4096, 34), h = b[0] | (b[1] << 8), scale = halfValue(h);
    const signed = b.slice(2).map((x) => (x > 127 ? x - 256 : x));
    box.append(...hexView(box, b, [{ size: 2, text: `Scale: 0x${h.toString(16)} is ${num(scale)}.` }, ...signed.map((q, i) => ({ size: 1, text: `Weight ${i}: ${q} × ${num(scale)} = ${num(q * scale)}` }))], 0));
  },
  async bpe(box) {
    const d = (await data()).bpe; let word = Object.keys(d)[0], at = 0;
    const parts = el("div", { class: "parts" }), note = el("output");
    const back = el("button", { type: "button", onclick: () => { at--; draw(); } }, "Back"), next = el("button", { type: "button", onclick: () => { at++; draw(); } }, "Merge");
    const draw = () => {
      const s = d[word][at];
      parts.replaceChildren(...s.parts.map((p, i) => el("span", { class: s.at != null && (i === s.at || i === s.at + 1) ? "pick" : "" }, p)));
      const possible = s.cand?.filter((r) => r < 1 << 30).length;
      note.textContent = s.ids ? `No pair left in the list. Token ids: ${s.ids.join(", ")}` : `${possible} of ${s.cand.length} pairs ${possible === 1 ? "is" : "are"} in the list. The lowest rank is ${s.rank.toLocaleString()}: ${s.parts[s.at]} + ${s.parts[s.at + 1]}`;
      back.disabled = at === 0; next.disabled = !!s.ids;
    };
    box.append(el("div", { class: "row" }, pick("Word", Object.keys(d), (w) => { word = w; at = 0; draw(); }), back, next), parts, note);
    draw();
  },
  softmax(box) {
    const x = [2, 1, 0, -1], bars = el("div", { class: "bars" });
    const draw = () => bars.replaceChildren(...softmax(x).flatMap((p, i) => [el("span", {}, `x = ${x[i].toFixed(1)}`), el("div", { style: `width:${p * 100}%` }), el("span", {}, (p * 100).toFixed(1) + "%")]));
    box.append(el("div", { class: "row" }, x.map((v, i) => slider(`x${i}`, -5, 5, 0.1, v, (v) => v.toFixed(1), (v) => { x[i] = v; draw(); }))), bars);
    draw();
  },
  split(box, start) {
    const text = el("textarea", { rows: 3, spellcheck: "false", "aria-label": "Text to cut", oninput: () => draw() }), out = el("div", { class: "pieces" });
    const shown = { "\n": "\\n", "\r": "\\r", "\t": "\\t" };
    const draw = () => out.replaceChildren(...splitText(text.value).map(([piece, rule]) => el("span", {}, el("code", {}, piece.replace(/[\n\r\t]/g, (c) => shown[c])), String(rule))));
    text.value = start === "runs" ? "if (x) {\n    y  =  2;\n}\n\nend  " : "I'm 25, and v.size() += 1;";
    box.append(text, out); draw();
  },
  rope(box) {
    const pairs = [0, 8, 16, 24, 32], NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg"); svg.setAttribute("viewBox", "0 0 500 112"); svg.setAttribute("role", "img"); svg.setAttribute("aria-label", "Five dials, turning at different speeds");
    const note = el("output"); let p1 = 3, p2 = 8;
    const angle = (i, p) => p * 1e6 ** ((-2 * i) / 128);
    const draw = () => {
      svg.innerHTML = pairs.map((i, k) => {
        const cx = 50 + k * 100, hand = (p, c, w) => { const a = angle(i, p); return `<line x1="${cx}" y1="46" x2="${cx + 34 * Math.cos(a)}" y2="${46 - 34 * Math.sin(a)}" stroke="var(--${c})" stroke-width="${w}" stroke-linecap="round"/>`; };
        return `<circle cx="${cx}" cy="46" r="40" fill="var(--sheet)" stroke="var(--line)"/>${hand(p1, "amber", 4)}${hand(p2, "blue", 4)}<text x="${cx}" y="106" text-anchor="middle" font-size="13" fill="var(--soft)">pair ${i}</text>`;
      }).join("");
      note.textContent = `The tokens are ${Math.abs(p2 - p1)} apart. In pair 0 the angle between the hands is ${Math.abs(p2 - p1).toFixed(1)} radians, wherever you put them. Move both by the same amount to see.`;
    };
    box.append(el("div", { class: "row" }, slider("First token (amber) at", 0, 60, 1, p1, String, (v) => { p1 = v; draw(); }), slider("Second (blue) at", 0, 60, 1, p2, String, (v) => { p2 = v; draw(); })), svg, note);
    draw();
  },
  async attention(box) {
    const { tokens, data: b64 } = (await data()).attn, w = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), n = tokens.length;
    let layer = 6, head = 1, from = tokens.indexOf(" it");
    const words = el("div", { class: "sentence" }), note = el("output");
    const spans = tokens.map((t, i) => el("button", { type: "button", onmouseenter: () => { from = i; draw(); }, onfocus: () => { from = i; draw(); }, onclick: () => { from = i; draw(); } }, t.trim()));
    words.append(...spans);
    const draw = () => {
      const row = tokens.map((_, s) => w[((layer * 16 + head) * n + from) * n + s] / 255);
      spans.forEach((e, i) => { e.className = i === from ? "eye" : ""; e.style.background = i <= from ? `color-mix(in srgb, var(--amber) ${Math.round(row[i] * 75)}%, var(--sheet))` : ""; e.style.opacity = i <= from ? 1 : 0.4; });
      const best = row.indexOf(Math.max(...row));
      note.textContent = `"${tokens[from].trim()}" gives ${Math.round(row[best] * 100)}% of its attention to "${tokens[best].trim()}"${best === from ? ", itself" : ""}.`;
    };
    box.append(el("div", { class: "row" }, slider("Layer", 0, 27, 1, layer, String, (v) => { layer = v; draw(); }), slider("Head", 0, 15, 1, head, String, (v) => { head = v; draw(); })), words, note);
    draw();
  },
  async lens(box) {
    const d = (await data()).lens, grid = el("div", { class: "lens", tabindex: 0 });
    const draw = (s) => grid.replaceChildren(...d[s].flatMap((top, l) => [el("span", {}, `after layer ${l}`), el("code", {}, top[0][0].trim() ? top[0][0] : "(space)"), el("div", { style: `width:${top[0][1] * 100}%`, title: `${Math.round(top[0][1] * 100)}%` })]));
    box.append(el("div", { class: "row" }, pick("Text", Object.keys(d), draw)), grid);
    draw(Object.keys(d)[0]);
  },
  async sample(box) {
    const d = (await data()).next; let text = Object.keys(d)[1], T = 0.7, k = 20, p = 0.8, drawn = "";
    const bars = el("div", { class: "bars" }), note = el("output");
    const compute = () => {
      const top = d[text], n = Math.min(k, top.length), share = softmax(top.slice(0, n).map((x) => x[1] / T));
      let sum = 0, kept = 0; while (kept < n && sum < p) sum += share[kept++];
      return { top, share, kept, sum };
    };
    const draw = () => {
      const { top, share, kept, sum } = compute();
      bars.replaceChildren(...top.slice(0, 10).flatMap((t, i) => { const on = i < kept, q = on ? share[i] / sum : share[i] ?? 0; return [el("span", { class: on ? "" : "off" }, t[0].trim()), el("div", { style: `width:${q * 100}%` }), el("span", {}, on ? (q * 100).toFixed(1) + "%" : "out")]; }));
      note.textContent = `${text} ${drawn || "…"}`;
    };
    const roll = () => { const { top, share, kept, sum } = compute(); let u = Math.random() * sum, i = 0; while (i < kept - 1 && (u -= share[i]) >= 0) i++; drawn = top[i][0].trim(); draw(); };
    const sel = pick("Text", Object.keys(d), (s) => { text = s; drawn = ""; draw(); }); sel.querySelector("select").value = text;
    box.append(el("div", { class: "row" }, sel, slider("T", 0.1, 3, 0.1, T, (v) => v.toFixed(1), (v) => { T = v; draw(); }), slider("top-k", 1, 24, 1, k, String, (v) => { k = v; draw(); }), slider("top-p", 0.05, 1, 0.05, p, (v) => v.toFixed(2), (v) => { p = v; draw(); }), el("button", { type: "button", onclick: roll }, "Draw a word")), bars, note);
    draw();
  },
};

export async function mount(box, api) {
  const [name, arg] = box.dataset.widget.split(":");
  try { await makers[name](box, arg, api); } catch (e) { box.replaceChildren(el("div", { class: "note" }, e.message === "no model" ? "This figure reads your model file. It appears once the download is done." : "This figure couldn't load.")); if (e.message !== "no model") console.error(e); }
}
