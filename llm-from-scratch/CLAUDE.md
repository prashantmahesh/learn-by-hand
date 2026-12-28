# LLM by hand

A local IDE plus a 29-lesson course. The learner writes one C++17 file, standard library only, that ends up loading Qwen3-0.6B from a GGUF file and chatting. There is no framework and nothing to install apart from Python 3, curl and a C++ compiler.

## First rule: don't spoil the course

The person you're working with is probably taking this course. The point is that they write every line themselves.

- Don't write, complete or fix code in `workspace/llm.cpp`, and don't paste a lesson's solution into the conversation, unless they clearly ask for it.
- If they're stuck, explain the idea, ask what they see, or suggest something to print. Give the smallest nudge that helps.
- Lesson text explains a concept and states the output to produce. It never says how to write the code. Hints and clues are shown only when the learner clicks for them. Keep it that way. After 10 failed checks or 15 active minutes since the last hint, the page points out that there is one (`offerHint` in `app.js`), and still doesn't open it.
- There is no reference solution in this folder, on purpose. Don't add one.
- Never overwrite, reset or delete anything in `workspace/`. It is the learner's work.

If they ask you to change the app or the course itself, that's normal development and the rest of this file is for you.

## Running it

`python3 ide.py` serves http://127.0.0.1:8642 and opens a browser (`--no-open` to skip that). If the port is busy it tries the next ones.

Environment variables: `PORT`, `CXX` (compiler), `LLM_MODEL` (use a model file that's somewhere else).

To test changes, work on a copy so you don't touch the learner's progress: copy the folder without `workspace/` and `models/`, then run it with another `PORT` and with `LLM_MODEL` pointing at the real model file.

## Layout

| Path | What it is |
|---|---|
| `ide.py` | The whole server: course loading, model download, compiling, checking, the Console, the HTTP API |
| `course/dive1.md` to `dive4.md` | Lesson text |
| `course/tests.json` | The checks for each lesson |
| `course/data.json` | Real numbers from the model, used by the figures |
| `web/index.html`, `app.js`, `style.css` | The page. Plain JavaScript modules, no build step |
| `web/widgets.js` | The interactive figures inside lessons |
| `web/editor.js` | **Generated.** The bundled code editor. Don't edit it |
| `editor-src/` | Source of `web/editor.js`: CodeMirror 6, Monokai, Sublime Text shortcuts |
| `include/bits/stdc++.h` | Makes that include work with Apple's compiler |
| `workspace/` | Created on first run: `llm.cpp`, `progress.json`, `activity.jsonl`, `history/` (a copy per passed lesson), `build/`, `bin/`, `.token` |
| `models/` | Created on first run: the 639 MB model file |

After changing `editor-src/entry.js`: `cd editor-src && npm install && npm run build`. Don't ship `node_modules`.

Changes in `web/` reach open pages by themselves, `course/` changes need a page reload, and `ide.py` changes need a restart.

## How a check works

1. The page saves `workspace/llm.cpp` and calls `POST /api/check`.
2. `compile_source` builds it natively. Builds are cached by a hash of the code and flags. The fast flags let the compiler vectorize float sums but keep `inf` and `nan` working. The Sanitizers checkbox uses the strongest checks that work on this machine (`safe_flags`), because AddressSanitizer can't start with some older Apple toolchains.
3. For each test, `run_test` runs the program with the test's arguments and compares standard output.
4. When a test fails, the server looks for a cause it knows: a `pitfalls` entry, debug lines mixed into the output (`debug_lines`), or a tensor or metadata name in the code that the model file doesn't have (`unknown_names`, which also explains many crashes). The learner sees it only after clicking for a clue.
5. If a lesson about bytes (stage `file` or `tokens`) fails, `signed_char_trap` compiles the same code with `-funsigned-char` and reruns the failed tests. If one now passes, the learner is offered a clue about signed `char`. The output alone looks the same as other mistakes.
6. Events stream back as one JSON object per line.

The contract with the learner's program is only command-line arguments and standard output. So supporting another language would mean changing `compile_source` and the editor's syntax mode, not the checks.

## Lesson format

A dive file starts with `# Label | Title | One-line blurb`. Each lesson is:

```
=== slug | Title | stage
--- goal
One or two sentences: what you build here and what it is for.
--- body
Markdown body, in short parts under ### headings. {{name:argument}} alone on a line inserts a figure from web/widgets.js.
--- more Why is it done this way?
Optional background, folded up under its title. Repeat the line for more of them.
--- outcome
What the program must print.
--- example
A real command and its output, shown under the outcome. Use input that no check uses.
--- hints
- One hint per top-level bullet, revealed one at a time.
--- after
Shown once the lesson is passed.
```

Lessons explain the idea and where to look, and leave the working out to the learner. `more` sections are for the interesting "why". They must not give away what the lesson asks for, and no lesson may depend on one having been read.

Every lesson keeps that order, so the learner always knows where to look. Define a term before using it. Prefer a table, a tiny worked example or a figure to a dense paragraph. Example output has to come from a working solution, never from memory.

Lessons mention earlier steps in passing, in a matter-of-fact voice. When a learner's question shows a gap, work the fact into the text. Don't write a reply to the question.

When a lesson names something from the model file, say whether it is a metadata entry or a tensor, and give the full name (`blk.0.attn_q.weight`, not `attn_q`).

Changes to the files in `course/` show up when the page is reloaded; a check always runs the tests as they are on disk.

`stage` is one of the boxes in the map at the top of the page: `file tokens embed norm attention mlp block logits sample` (`done` for the last page). `slug` is also the key in `tests.json` and `progress.json`, so don't rename one casually.

## Test format

`tests.json` maps a slug to a list of tests:

- `name`, `args`: `{model}` in `args` becomes the model's path
- `expect`: the exact expected output
- `exact`: compare text exactly. Without it, numbers may differ by 0.05%, or by the line's entry in `atol`
- `text`: whitespace and trailing newlines matter
- `stdin`, `contains`, `last`: feed input, and look for words in the output, or only in the last reply
- `say`: the clue for a failed `contains`, `reply` or `varies`
- `pitfalls`: `{expect, say}` pairs. If the first wrong line matches what a known mistake would print, the learner is offered `say` as a clue
- `prompt`: the output has to start with `> `
- `reply`: the last reply has to be exactly this
- `varies`: run up to this many times, until two replies differ. For checking that the temperature is used
- `ratio`: compares the run time with a second command, to prove that the KV cache works
- `limit`: seconds before the program is stopped. Without it, `LIMITS` in `ide.py` decides by stage: 10 for the quick lessons, 300 once the whole model runs. Sanitizers get 8 times as long. A program is also stopped if it takes too much memory (`memory_limit`)

The expected values came from a separate solution that was checked against an independent numpy implementation, and against llama.cpp for tokenization and generated text. Don't adjust one to make a program pass. If you add a test, get its values from something other than the program being tested.

## Activity log

`workspace/activity.jsonl` has one JSON object per line, each with `at`, `event` and usually `lesson`:

- `tracking-started`: `passed` lists lessons done before recording began; `begun` says whether one was under way
- `open`: the learner moved to a lesson
- `active`: `seconds` of active time, and `keys` typed in the editor (a count only). Sent every 30 active seconds. A second is active if the window is in front and was touched in the last two minutes
- `check`: `ok`, `compiled`, `tests`, `passed`, and `lines` of code. `trap` is `signed-char` when that clue was offered, or `endless` when a program had to be stopped. "Check everything so far" is logged only for a first pass
- `hint`: the `n`th hint was opened. `clue`: a clue was opened for test number `test`. `more`: the `n`th background section was opened

`activity_summary` in `ide.py` turns it into totals per lesson. The log exists to improve the course: lessons that take long, need many checks or use every hint are the ones to look at. It stays on the learner's computer. Don't log code or typed text, and don't send it anywhere without asking them.

## Tuning the course

Someone may ask you to change the course to suit them or the people they teach. Where to make common changes:

| To change | Look at |
|---|---|
| How much help there is | `--- hints` and `--- more` in the dive files, `pitfalls` in `tests.json` |
| When a hint is offered | `offerHint` in `web/app.js` |
| The pace | Split a lesson: give the new one its own slug, an output that can be checked, and tests. "Cut text into pieces" and "Spaces and line breaks" are an example, two lessons that share one command |
| The voice, or the language of the lessons | The dive files. Keep the order of the parts |
| How strict a check is | `exact`, `atol` and `ratio` in `tests.json` |
| Time limits | `LIMITS` in `ide.py`, or `limit` on a test |
| Editor colors, font and keys | `editor-src/entry.js` (then build), and `web/style.css` |
| The programming language | `compile_source`, `STARTER` and `diagnostics` in `ide.py`, and the language mode in `editor-src/entry.js` |
| The model | `MODEL*` and `HF_URL` in `ide.py`. Every expected number has to be made again, with a solution that you've checked |

If you change a check, run it against a correct program before you call it done. This folder has none, so write one outside it, and don't show it to a learner.

## Things to keep

- The server compiles and runs code, so it listens on 127.0.0.1 only, checks the `Host` header and requires the page's token on every API call. Don't loosen that.
- `ide.py` uses only the standard library and works on Python 3.8 and up.
- The page works offline. Don't load anything from the internet.
- Text in the app is plain and short, for someone who knows C++ but not language models.
- Mac and Linux are supported. Windows needs WSL, because the server uses process groups and symlinks.

## Model facts

Qwen3-0.6B, Q8_0 GGUF, 639,447,744 bytes, SHA-256 `e150ed544dfe6016930c026a93913a5e3184181ebfe6ab2223ae01dd0491784c`. 28 layers, width 1024, 16 query heads, 8 key/value heads, head size 128, MLP width 3072, vocabulary 151,936, RoPE base 1,000,000 (pairs `i` with `i + 64`), RMSNorm on each query and key head, output tied to the embedding table. The checks are tied to this exact file.
