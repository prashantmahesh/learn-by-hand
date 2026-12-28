import { EditorState, EditorSelection, Compartment } from "@codemirror/state";
import { EditorView, keymap, lineNumbers, highlightActiveLineGutter, highlightSpecialChars, drawSelection, rectangularSelection, crosshairCursor } from "@codemirror/view";
import * as C from "@codemirror/commands";
const { defaultKeymap, history, historyKeymap, indentWithTab } = C;
import { indentUnit, syntaxTree, foldCode, unfoldCode, foldAll, unfoldAll, ensureSyntaxTree, bracketMatching, foldGutter, foldKeymap, indentOnInput, syntaxHighlighting, HighlightStyle } from "@codemirror/language";
import { autocompletion, acceptCompletion, closeCompletion, startCompletion, moveCompletionSelection, completeAnyWord, snippetCompletion, closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { search, searchKeymap, openSearchPanel, selectNextOccurrence, selectSelectionMatches, highlightSelectionMatches } from "@codemirror/search";
import { setDiagnostics, lintGutter, lintKeymap } from "@codemirror/lint";
import { cpp } from "@codemirror/lang-cpp";
import { tags as t } from "@lezer/highlight";
import { vim, getCM, Vim } from "@replit/codemirror-vim";
import { marked } from "marked";
import { showMinimap } from "@replit/codemirror-minimap";
import { indentationMarkers } from "@replit/codemirror-indentation-markers";

// ---- the parts of Sublime's editing that CodeMirror doesn't have ready-made
const editRanges = (view, fn) => { view.dispatch(view.state.changeByRange(fn), { userEvent: "input", scrollIntoView: true }); return true; };
const joinLines = (view) => editRanges(view, (r) => {
  const doc = view.state.doc, first = doc.lineAt(r.from).number, last = Math.max(doc.lineAt(r.to).number, first + 1), changes = [];
  for (let n = first; n < Math.min(last, doc.lines); n++) {
    const a = doc.line(n), b = doc.line(n + 1), tail = a.text.match(/\s*$/)[0].length, lead = b.text.match(/^\s*/)[0].length;
    changes.push({ from: a.to - tail, to: b.from + lead, insert: a.text.trim() && b.text.trim() ? " " : "" });
  }
  const set = view.state.changes(changes);
  return { changes, range: r.map(set) };
});
const recase = (up) => (view) => {
  const out = view.state.changeByRange((r) => { const w = r.empty ? view.state.wordAt(r.head) ?? r : r, t = view.state.sliceDoc(w.from, w.to); return { changes: { from: w.from, to: w.to, insert: up ? t.toUpperCase() : t.toLowerCase() }, range: r }; });
  view.dispatch(out, { userEvent: "input" }); return true;
};
const duplicate = (view) => editRanges(view, (r) => {
  if (r.empty) { const l = view.state.doc.lineAt(r.head); return { changes: { from: l.to, insert: "\n" + l.text }, range: EditorSelection.cursor(r.head + l.length + 1) }; }
  const t = view.state.sliceDoc(r.from, r.to); return { changes: { from: r.to, insert: t }, range: EditorSelection.range(r.anchor + t.length, r.head + t.length) };
});
const lineAbove = (view) => editRanges(view, (r) => { const l = view.state.doc.lineAt(r.from), pad = l.text.match(/^\s*/)[0]; return { changes: { from: l.from, insert: pad + "\n" }, range: EditorSelection.cursor(l.from + pad.length) }; });
const lineBelow = (view) => { C.cursorLineEnd(view); return C.insertNewlineAndIndent(view); };
const splitLines = (view) => {
  const doc = view.state.doc, out = [];
  for (const r of view.state.selection.ranges) for (let n = doc.lineAt(r.from).number; n <= doc.lineAt(r.to).number; n++) { const l = doc.line(n); if (l.from < r.to || r.empty) out.push(EditorSelection.range(Math.max(l.from, r.from), Math.min(l.to, r.to))); }
  view.dispatch({ selection: EditorSelection.create(out) }); return true;
};
// Replaces the newest selection with the next match and leaves the others alone.
const skipOccurrence = (view) => {
  const all = view.state.selection.ranges, main = all[all.length - 1];
  if (main.empty || !selectNextOccurrence(view)) return true;
  const ranges = view.state.selection.ranges.filter((r) => !(r.from === main.from && r.to === main.to));
  if (ranges.length) view.dispatch({ selection: EditorSelection.create(ranges, Math.max(0, ranges.findIndex((r) => r.eq(view.state.selection.main)))), scrollIntoView: true });
  return true;
};
const COMMANDS = {
  selectNextOccurrence, skipOccurrence, selectAllOccurrences: selectSelectionMatches, splitLines, selectLine: C.selectLine, deleteLine: C.deleteLine, duplicate, joinLines,
  lineBelow, lineAbove, moveLineUp: C.moveLineUp, moveLineDown: C.moveLineDown, comment: C.toggleLineComment, blockComment: C.toggleBlockComment,
  indent: C.indentMore, outdent: C.indentLess, reindent: C.indentSelection, matchingBracket: C.cursorMatchingBracket, selectScope: C.selectParentSyntax,
  cursorUp: C.addCursorAbove, cursorDown: C.addCursorBelow, upper: recase(true), lower: recase(false), fold: foldCode, unfold: unfoldCode, foldAll, unfoldAll, find: openSearchPanel, undo: C.undo, redo: C.redo,
};
const SUBLIME = [
  ["Mod-d", "selectNextOccurrence"], ["Mod-k Mod-d", "skipOccurrence"], ["Ctrl-Mod-g", "selectAllOccurrences"], ["Mod-Shift-l", "splitLines"], ["Mod-l", "selectLine"],
  ["Ctrl-Shift-k", "deleteLine"], ["Mod-Shift-d", "duplicate"], ["Mod-j", "joinLines"], ["Mod-Enter", "lineBelow"], ["Mod-Shift-Enter", "lineAbove"],
  ["Ctrl-Mod-ArrowUp", "moveLineUp"], ["Ctrl-Mod-ArrowDown", "moveLineDown"], ["Ctrl-Shift-ArrowUp", "cursorUp"], ["Ctrl-Shift-ArrowDown", "cursorDown"],
  ["Mod-/", "comment"], ["Mod-Alt-/", "blockComment"], ["Mod-]", "indent"], ["Mod-[", "outdent"], ["Ctrl-m", "matchingBracket"], ["Mod-Shift-Space", "selectScope"],
  ["Mod-k Mod-u", "upper"], ["Mod-k Mod-l", "lower"], ["Mod-Alt-[", "fold"], ["Mod-Alt-]", "unfold"], ["Mod-k Mod-1", "foldAll"], ["Mod-k Mod-j", "unfoldAll"],
];
const WORDS = "alignas auto bool break case catch char class const constexpr const_cast continue decltype default delete double dynamic_cast else enum explicit extern false float for friend goto if inline int long mutable namespace new noexcept nullptr operator private protected public reinterpret_cast return short signed sizeof static static_assert static_cast struct switch template this throw true try typedef typename union unsigned using virtual void volatile while".split(" ").map((label) => ({ label, type: "keyword" }));
const SNIPPETS = [
  snippetCompletion("for (int ${i} = 0; ${i} < ${n}; ${i}++) {\n\t${}\n}", { label: "for", detail: "loop", type: "text" }),
  snippetCompletion("while (${condition}) {\n\t${}\n}", { label: "while", detail: "loop", type: "text" }),
  snippetCompletion("struct ${Name} {\n\t${}\n};", { label: "struct", detail: "definition", type: "text" }),
  snippetCompletion("class ${Name} {\npublic:\n\t${}\n};", { label: "class", detail: "definition", type: "text" }),
  snippetCompletion("#include <bits/stdc++.h>\n\nusing namespace std;\n\nint main(int argc, char** argv) {\n\tios::sync_with_stdio(false);\n\t${}\n}", { label: "start", detail: "your template", type: "text" }),
  snippetCompletion("#include <${}>", { label: "inc", detail: "#include", type: "text" }),
];
const plain = (cx) => { const w = cx.matchBefore(/\w+/); if (!w || (!cx.explicit && w.text.length < 2)) return null; const n = syntaxTree(cx.state).resolveInner(cx.pos, -1).name; return /Comment|String/.test(n) ? null : { from: w.from, options: WORDS.concat(SNIPPETS), validFor: /^\w*$/ }; };
const buffer = (cx) => (cx.explicit || (cx.matchBefore(/\w+/)?.text.length ?? 0) >= 2 ? completeAnyWord(cx) : null);


// Monokai, with the values and rules from Sublime Text's own scheme. As there, C++ operators and parameters stay plain.
const M = { fg: "#f8f8f2", bg: "#282923", grey: "#74705d", yellow: "#e7db74", purple: "#ac80ff", blue: "#67d8ef", red: "#f92472", green: "#a6e22c", orange: "#fd9621" };
const style = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.modifier, t.definitionKeyword, t.operatorKeyword, t.moduleKeyword, t.processingInstruction, t.meta], color: M.red },
  { tag: t.standard(t.typeName), color: M.blue, fontStyle: "italic" },
  { tag: [t.typeName, t.className, t.namespace, t.variableName, t.propertyName, t.operator, t.punctuation], color: M.fg },
  { tag: [t.string, t.character, t.special(t.string)], color: M.yellow },
  { tag: [t.number, t.bool, t.null, t.escape], color: M.purple },
  { tag: t.self, color: M.orange, fontStyle: "italic" },
  { tag: [t.comment, t.lineComment, t.blockComment], color: M.grey },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: M.blue },
  { tag: [t.function(t.definition(t.variableName)), t.definition(t.typeName), t.labelName], color: M.green },
]);
const monokai = EditorView.theme({
  "&": { color: M.fg, backgroundColor: M.bg },
  ".cm-content": { caretColor: "#f8f8f1" },
  "&.cm-focused .cm-cursor, .cm-cursor": { borderLeft: "2px solid #f8f8f1e6" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground": { backgroundColor: "#555449b3" },
  ".cm-gutters": { backgroundColor: M.bg, color: "#8f908a", border: "none" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "#d0d0c3" },
  ".cm-activeLine": { backgroundColor: "transparent" },
  "&.cm-focused .cm-matchingBracket, .cm-matchingBracket": { backgroundColor: "transparent", boxShadow: "inset 0 -2px #f8f8f2a6" },
  "&.cm-focused .cm-nonmatchingBracket": { backgroundColor: "transparent", color: M.red },
  ".cm-selectionMatch": { backgroundColor: "transparent", outline: "1px solid #f8f8f266", borderRadius: "2px" },
  ".cm-searchMatch": { backgroundColor: "transparent", outline: "1px solid #ffe894" },
  ".cm-searchMatch.cm-searchMatch-selected": { backgroundColor: "#ffe894", color: "#000" },
  ".cm-searchMatch-selected span": { color: "#000" },
  ".cm-foldPlaceholder": { backgroundColor: "#3e3d32", color: M.yellow, border: "none", padding: "0 6px" },
  ".cm-panels": { backgroundColor: "#1f201b", color: M.fg }, ".cm-panels-bottom": { borderTop: "1px solid #3e3d32" },
  ".cm-textfield": { backgroundColor: M.bg, border: "1px solid #57564a", color: M.fg, fontSize: "13px" },
  ".cm-button": { backgroundImage: "none", backgroundColor: "#3e3d32", color: M.fg, border: "1px solid #57564a", fontSize: "13px" },
  ".cm-panel.cm-search label": { fontSize: "13px" },
  ".cm-tooltip": { backgroundColor: "#1f201b", color: M.fg, border: "1px solid #57564a" },
  ".cm-tooltip.cm-tooltip-autocomplete > ul": { fontFamily: "inherit" },
  ".cm-tooltip-autocomplete ul li[aria-selected]": { backgroundColor: "#57564a", color: "#fff" },
  ".cm-completionMatchedText": { color: M.blue, textDecoration: "none" }, ".cm-completionDetail": { color: "#a5a18c" },
  ".cm-snippetField": { backgroundColor: "#55544966" },
  ".cm-diagnostic": { fontSize: "13px" },
}, { dark: true });

export function createEditor(parent, { onChange, onMove, keys, useVim, useMinimap = true }) {
  const vimSlot = new Compartment(), minimapSlot = new Compartment(), wrapSlot = new Compartment();
  const minimap = (on) => (on ? showMinimap.of({ create: () => ({ dom: document.createElement("div") }), displayText: "characters", showOverlay: "mouse-over" }) : []);
  let quiet = false;
  const make = (doc) => EditorState.create({
    doc,
    extensions: [
      vimSlot.of(api.vimOn ? vim() : []),
      keymap.of([{ key: "Tab", run: acceptCompletion }, { key: "Enter", run: acceptCompletion }]),
      keymap.of(keys.map(([key, run]) => ({ key, preventDefault: true, run: () => (run(), true) }))),
      keymap.of(SUBLIME.map(([key, name]) => ({ key, preventDefault: true, run: COMMANDS[name] }))),
      minimapSlot.of(minimap(api.minimapOn)), wrapSlot.of([]), indentationMarkers({ highlightActiveBlock: true, hideFirstIndent: false, colors: { light: "#46463c", dark: "#46463c", activeLight: "#9f570fb0", activeDark: "#9f570fb0" } }),
      autocompletion({ override: [plain, buffer], icons: false, defaultKeymap: false, activateOnTyping: true }),
      keymap.of([{ key: "ArrowDown", run: moveCompletionSelection(true) }, { key: "ArrowUp", run: moveCompletionSelection(false) }, { key: "Escape", run: closeCompletion }, { key: "Ctrl-Space", run: startCompletion }]),
      lineNumbers(), lintGutter(), foldGutter(), highlightActiveLineGutter(), highlightSpecialChars(), history(), drawSelection(),
      EditorState.allowMultipleSelections.of(true), EditorState.tabSize.of(2), indentUnit.of("  "), indentOnInput(), bracketMatching(), closeBrackets(),
      rectangularSelection(), crosshairCursor(), highlightSelectionMatches({ highlightWordAroundCursor: false, minSelectionLength: 1 }), search({ top: false }),
      syntaxHighlighting(style), monokai, cpp(),
      keymap.of([indentWithTab, ...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, ...lintKeymap]),
      EditorView.contentAttributes.of({ "aria-label": "llm.cpp", spellcheck: "false" }),
      EditorView.updateListener.of((u) => { if (u.docChanged && !quiet) onChange(); if (u.docChanged || u.selectionSet) onMove(); }),
    ],
  });
  const api = { vimOn: useVim, minimapOn: useMinimap, wrapOn: false };
  const view = new EditorView({ parent, state: make("") });
  return Object.assign(api, {
    view,
    get: () => view.state.doc.toString(),
    load(doc) { view.setState(make(doc)); },
    replace(doc) { quiet = true; view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: doc } }); quiet = false; },
    vim(on) { api.vimOn = on; view.dispatch({ effects: vimSlot.reconfigure(on ? vim() : []) }); view.focus(); },
    minimap(on) { api.minimapOn = on; view.dispatch({ effects: minimapSlot.reconfigure(minimap(on)) }); },
    wrap(on) { api.wrapOn = on; view.dispatch({ effects: wrapSlot.reconfigure(on ? EditorView.lineWrapping : []) }); },
    run(name) { view.focus(); COMMANDS[name](view); },
    status() { const s = view.state.selection, at = view.state.doc.lineAt(s.main.head); return { line: at.number, column: s.main.head - at.from + 1, cursors: s.ranges.length, selected: s.ranges.reduce((n, r) => n + r.to - r.from, 0) }; },
    symbols() {
      const out = [], tree = ensureSyntaxTree(view.state, view.state.doc.length, 200) ?? syntaxTree(view.state), text = (n) => view.state.sliceDoc(n.from, n.to);
      tree.iterate({ enter(n) {
        if (/^(Class|Struct|Enum|Union)Specifier$/.test(n.name)) { const id = n.node.getChild("TypeIdentifier"); if (id && n.node.getChild(n.name === "EnumSpecifier" ? "EnumeratorList" : "FieldDeclarationList")) out.push({ name: text(id), kind: n.name.replace("Specifier", "").toLowerCase(), at: id.from }); }
        if (n.name === "FunctionDefinition") { let d = n.node.getChild("FunctionDeclarator"); if (!d) { const c = n.node.cursor(); while (c.next() && c.from < n.to) if (c.name === "FunctionDeclarator") { d = c.node; break; } } const id = d?.firstChild; if (id) out.push({ name: text(id), kind: "function", at: id.from }); }
      } });
      return out;
    },
    jump(at) { view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: "center" }) }); },
    place: () => ({ selection: view.state.selection, top: view.scrollDOM.scrollTop }),
    back(p) { view.dispatch({ selection: p.selection }); view.scrollDOM.scrollTop = p.top; },
    marks(list) {
      const doc = view.state.doc;
      view.dispatch(setDiagnostics(view.state, list.filter((d) => d.line <= doc.lines).map((d) => {
        const line = doc.line(d.line), from = Math.min(line.from + Math.max(0, d.column - 1), line.to);
        const word = view.state.wordAt(from);
        return { from, to: word ? word.to : Math.min(from + 1, line.to), severity: d.kind, message: d.message };
      })));
    },
    goto(n, column = 1) {
      const line = view.state.doc.line(Math.min(n, view.state.doc.lines));
      const at = Math.min(line.from + column - 1, line.to);
      view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: "center" }) });
      view.focus();
    },
  });
}
export const SHORTCUTS = Object.fromEntries(SUBLIME.map(([k, n]) => [n, k]));
export const onVimWrite = (fn) => Vim.defineEx("write", "w", fn);
export const markdown = (s) => marked.parse(s, { async: false });
