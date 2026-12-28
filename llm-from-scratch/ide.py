#!/usr/bin/env python3
"""A small local IDE for writing a language model by hand. Python 3.8+, standard library only."""
import hashlib
import json
import math
import mimetypes
import os
import re
import secrets
import shlex
import shutil
import signal
import subprocess
import sys
import threading
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

ROOT = os.path.dirname(os.path.abspath(__file__))
WORK = os.path.join(ROOT, "workspace")
BUILD = os.path.join(WORK, "build")
HISTORY = os.path.join(WORK, "history")
BIN = os.path.join(WORK, "bin")
SOURCE = os.path.join(WORK, "llm.cpp")
PROGRESS = os.path.join(WORK, "progress.json")
ACTIVITY = os.path.join(WORK, "activity.jsonl")

MODEL = os.environ.get("LLM_MODEL") or os.path.join(ROOT, "models", "qwen3-0.6b-q8_0.gguf")
MODEL_SIZE = 639447744
MODEL_SHA = "e150ed544dfe6016930c026a93913a5e3184181ebfe6ab2223ae01dd0491784c"
HF_URL = "https://huggingface.co/unsloth/Qwen3-0.6B-GGUF/resolve/main/Qwen3-0.6B-Q8_0.gguf"

# Lets the compiler turn plain loops into vector instructions, but keeps inf and nan honest.
FAST = ["-O3", "-fno-math-errno", "-fassociative-math", "-fno-signed-zeros", "-fno-trapping-math"]
CHECKED = ["-O1", "-g", "-fno-omit-frame-pointer", "-D_GLIBCXX_ASSERTIONS",
           "-D_LIBCPP_HARDENING_MODE=_LIBCPP_HARDENING_MODE_DEBUG"]
# Best first. AddressSanitizer can't start when the compiler is older than macOS, so there are fallbacks.
SAFE_CHOICES = [CHECKED + ["-fsanitize=address,undefined"], CHECKED + ["-fsanitize=undefined"], CHECKED]
BASE = ["-std=c++17", "-Wall", "-Wextra", "-I", os.path.join(ROOT, "include")]

STARTER = """// llm.cpp
// One file, plain C++, and nothing but the standard library.
// By the end, this is a language model.

#include <iostream>

int main(int argc, char** argv) {

}
"""

TOKEN_FILE = os.path.join(WORK, ".token")
TOKEN = ""   # set in main; kept in a private file so open pages survive a restart
PORT = int(os.environ.get("PORT", "8642"))
OUTPUT_LIMIT = 4_000_000


# ---------------------------------------------------------------- course

# Seconds before a check is stopped, by stage. Reading a file is quick, while a plain loop over the whole model isn't.
QUICK = 10
LIMITS = {"file": QUICK, "tokens": QUICK, "embed": 60, "norm": 60, "attention": 60, "mlp": 60}


def load_course():
    """Reads course/dive*.md and attaches the checks from tests.json."""
    with open(os.path.join(ROOT, "course", "tests.json"), encoding="utf-8") as f:
        tests = json.load(f)
    dives, number = [], 0
    for name in sorted(os.listdir(os.path.join(ROOT, "course"))):
        if not re.match(r"dive\d+\.md$", name):
            continue
        with open(os.path.join(ROOT, "course", name), encoding="utf-8") as f:
            text = f.read()
        head, *chunks = re.split(r"^=== ", text, flags=re.M)
        label, title, blurb = [p.strip() for p in head.strip().lstrip("# ").split("|")]
        dive = {"label": label, "title": title, "blurb": blurb, "lessons": []}
        for chunk in chunks:
            first, rest = chunk.split("\n", 1)
            slug, lesson_title, stage = [p.strip() for p in first.split("|")]
            parts, asides = {"body": ""}, []
            key = "body"
            for line in rest.split("\n"):
                m = re.match(r"^--- (goal|body|outcome|example|hints|after)$", line)
                aside = re.match(r"^--- more (.+)$", line)
                if m:
                    key = m.group(1)
                    parts[key] = ""
                elif aside:
                    key = "more %d" % len(asides)
                    parts[key] = ""
                    asides.append((aside.group(1).strip(), key))
                else:
                    parts[key] += line + "\n"
            number += 1
            for t in tests.get(slug, []):
                t.setdefault("limit", QUICK if "{model}" not in t["args"] else LIMITS.get(stage, 300))
            dive["lessons"].append({
                "slug": slug, "title": lesson_title, "stage": stage, "number": number,
                "body": parts["body"], "goal": parts.get("goal", ""), "outcome": parts.get("outcome", ""), "example": parts.get("example", ""), "after": parts.get("after", ""),
                "hints": [h.strip() for h in re.split(r"^- ", parts.get("hints", ""), flags=re.M) if h.strip()],
                "more": [{"title": t, "text": parts[k]} for t, k in asides],
                "tests": tests.get(slug, []),
            })
        dives.append(dive)
    return dives


COURSE, BY_SLUG, COURSE_STAMP = [], {}, None


def refresh_course():
    """Reads the course again if a file in it changed, so new wording needs a page reload and not a restart."""
    global COURSE, BY_SLUG, COURSE_STAMP
    folder = os.path.join(ROOT, "course")
    stamp = [(n, os.stat(os.path.join(folder, n)).st_mtime_ns) for n in sorted(os.listdir(folder))]
    if stamp == COURSE_STAMP:
        return
    try:
        course = load_course()
    except (OSError, ValueError, KeyError):
        if not COURSE:
            raise
        return   # half-written files: keep what we had, and look again next time
    COURSE, COURSE_STAMP = course, stamp
    BY_SLUG = {l["slug"]: l for d in course for l in d["lessons"]}


refresh_course()


def public_course():
    """What the page needs. Clues stay on the server until a check has failed."""
    refresh_course()
    out = []
    for d in COURSE:
        lessons = []
        for l in d["lessons"]:
            tests = []
            for t in l["tests"]:
                expect = t.get("expect")
                if expect is None:
                    expect = ("A reply that mentions " + " and ".join(t["contains"]) if "contains" in t else "The reply: " + t["reply"] if "reply" in t
                              else "Run up to %d times. The replies shouldn't all be the same." % t["varies"])
                lines = expect.split("\n")
                if len(lines) > 60:
                    expect = "\n".join(lines[:12] + ["... %d more lines" % (len(lines) - 13)])
                tests.append({"name": t["name"], "command": command_text(t["args"]), "stdin": t.get("stdin"), "expect": expect})
            lessons.append({**{k: l[k] for k in ("slug", "title", "stage", "number", "goal", "body", "outcome", "example", "after", "hints", "more")}, "tests": tests})
        out.append({**d, "lessons": lessons})
    return out


def command_text(args):
    def quote(a):
        if a == "{model}":
            return "$MODEL"
        return shlex.quote(a) if "\n" not in a and "\t" not in a else "$'" + a.replace("\\", "\\\\").replace("'", "\\'").replace("\n", "\\n").replace("\t", "\\t") + "'"
    return "llm " + " ".join(quote(a) for a in args)


# ---------------------------------------------------------------- files

def write_atomic(path, text):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(text)
    os.replace(tmp, path)


def read_source():
    with open(SOURCE, encoding="utf-8") as f:
        return {"code": f.read(), "stamp": str(os.stat(SOURCE).st_mtime_ns)}


def read_progress():
    try:
        with open(PROGRESS, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {"passed": {}}


def mark_passed(slug):
    progress = read_progress()
    progress["passed"].setdefault(slug, time.strftime("%Y-%m-%d %H:%M"))
    write_atomic(PROGRESS, json.dumps(progress, indent=1))
    lesson = BY_SLUG[slug]
    shutil.copyfile(SOURCE, os.path.join(HISTORY, "%02d-%s.cpp" % (lesson["number"], slug)))


# ---------------------------------------------------------------- activity log
# How the learner is getting on, one JSON object per line, in a file that stays on this computer.
# It holds times and counts, never code or what was typed.

ACTIVITY_LOCK = threading.Lock()
PAGE_EVENTS = {"active": ("seconds", "keys"), "open": (), "hint": ("n",), "clue": ("test",), "more": ("n",)}


def record(kind, slug=None, **more):
    event = {"at": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "event": kind}
    if slug:
        event["lesson"] = slug
    event.update(more)
    try:
        with ACTIVITY_LOCK, open(ACTIVITY, "a", encoding="utf-8") as f:
            f.write(json.dumps(event, ensure_ascii=False) + "\n")
    except OSError:
        pass   # never let the log get in the way of a lesson


def record_from_page(data):
    kind, slug = data.get("event"), data.get("lesson")
    if kind not in PAGE_EVENTS or slug not in BY_SLUG:
        return
    more = {k: data[k] for k in PAGE_EVENTS[kind] if isinstance(data.get(k), (int, float))}
    if kind == "active" and not 0 < more.get("seconds", 0) <= 120:
        return
    record(kind, slug, **more)


def start_activity():
    """The first line says what was already done, so those lessons aren't shown with a wrong time."""
    if not os.path.exists(ACTIVITY):
        with open(SOURCE, encoding="utf-8") as f:
            begun = f.read() != STARTER
        record("tracking-started", passed=sorted(read_progress()["passed"]), begun=begun)


def activity_summary():
    """Per lesson: active seconds in total and up to the first pass, and what it took."""
    out, late, begun = {}, set(), False
    try:
        with ACTIVITY_LOCK, open(ACTIVITY, encoding="utf-8") as f:
            lines = f.readlines()
    except OSError:
        lines = []
    for line in lines:
        try:
            e = json.loads(line)
            kind, slug = e["event"], e.get("lesson")
        except (ValueError, KeyError, TypeError):
            continue
        if kind == "tracking-started":
            late, begun = set(e.get("passed", [])), e.get("begun", False)
            continue
        if slug not in BY_SLUG:
            continue
        s = out.setdefault(slug, {"seconds": 0, "checks": 0, "hints": 0, "clues": 0, "passed": slug in late, "complete": slug not in late,
                                  "stuck_seconds": 0, "stuck_checks": 0})   # stuck_*: since the last hint
        if begun and slug not in late:
            s["complete"], begun = False, False   # this lesson was under way when recording began
        if kind == "active":
            s["seconds"] += e.get("seconds", 0)
        if s["passed"]:
            continue
        if kind == "active":
            s["to_pass"] = s.get("to_pass", 0) + e.get("seconds", 0)
            s["stuck_seconds"] += e.get("seconds", 0)
        elif kind == "check":
            s["checks"] += 1
            s["stuck_checks"] += 1
            s["passed"] = bool(e.get("ok"))
        elif kind in ("hint", "clue"):
            s[kind + "s"] += 1
            if kind == "hint":
                s["stuck_seconds"] = s["stuck_checks"] = 0
    return out


# ---------------------------------------------------------------- model download

class Download:
    def __init__(self):
        self.state, self.error, self.lock = "idle", "", threading.Lock()

    def status(self):
        if os.path.exists(MODEL) and (os.environ.get("LLM_MODEL") or os.path.getsize(MODEL) == MODEL_SIZE):
            return {"state": "ready", "path": MODEL}
        part = MODEL + ".part"
        return {"state": self.state, "error": self.error, "total": MODEL_SIZE,
                "have": os.path.getsize(part) if os.path.exists(part) else 0}

    def start(self):
        with self.lock:
            if self.state in ("downloading", "verifying") or self.status()["state"] == "ready":
                return
            self.state, self.error = "downloading", ""
            threading.Thread(target=self.run, daemon=True).start()

    def run(self):
        os.makedirs(os.path.dirname(MODEL), exist_ok=True)
        part, problems = MODEL + ".part", []
        for name, source in (("Hugging Face", self.hugging_face), ("Docker Hub", self.docker_hub)):
            try:
                self.state = "downloading"
                args = source()
                r = subprocess.run(["curl", "-sSfL", "--retry", "3", "-C", "-", "-o", part] + args, capture_output=True, text=True)
                size = os.path.getsize(part) if os.path.exists(part) else 0
                if r.returncode and size != MODEL_SIZE:
                    raise RuntimeError(r.stderr.strip().split("\n")[-1] or "curl failed")
                self.state = "verifying"
                digest = hashlib.sha256()
                with open(part, "rb") as f:
                    for block in iter(lambda: f.read(1 << 20), b""):
                        digest.update(block)
                if digest.hexdigest() != MODEL_SHA:
                    os.remove(part)
                    raise RuntimeError("the file did not match its checksum")
                os.replace(part, MODEL)
                self.state = "idle"
                return
            except Exception as e:
                problems.append("%s: %s" % (name, e))
        self.state, self.error = "failed", "\n".join(problems)

    @staticmethod
    def hugging_face():
        return [HF_URL]

    @staticmethod
    def docker_hub():
        r = subprocess.run(["curl", "-sSf", "https://auth.docker.io/token?service=registry.docker.io&scope=repository:ai/qwen3:pull"],
                           capture_output=True, text=True, check=True)
        token = json.loads(r.stdout)["token"]
        return ["-H", "Authorization: Bearer " + token, "https://registry-1.docker.io/v2/ai/qwen3/blobs/sha256:" + MODEL_SHA]


DOWNLOAD = Download()


# ---------------------------------------------------------------- compiling and running

def compiler():
    for name in (os.environ.get("CXX"), "clang++", "c++", "g++"):
        if name and shutil.which(name):
            return name
    return None


SAFE_FOUND = {}


def safe_flags(cxx):
    """The strongest checking flags that can build and run an empty program on this machine."""
    if cxx not in SAFE_FOUND:
        probe = os.path.join(BUILD, "probe")
        write_atomic(probe + ".cpp", "#include <vector>\nint main() { return 0; }\n")
        SAFE_FOUND[cxx] = CHECKED
        for flags in SAFE_CHOICES:
            try:
                built = subprocess.run([cxx, "-std=c++17"] + flags + [probe + ".cpp", "-o", probe], capture_output=True)
                if built.returncode == 0 and subprocess.run([probe], capture_output=True, timeout=20).returncode == 0:
                    SAFE_FOUND[cxx] = flags
                    break
            except (OSError, subprocess.TimeoutExpired):
                continue
    return SAFE_FOUND[cxx]


def compile_source(safe, instead=None):
    """Returns (path to program or None, compiler output, seconds, was it cached). instead replaces the usual flags."""
    cxx = compiler()
    if not cxx:
        return None, "No C++ compiler found. On a Mac, run: xcode-select --install", 0, False
    flags = BASE + (instead or (safe_flags(cxx) if safe else FAST))
    with open(SOURCE, "rb") as f:
        key = hashlib.sha256(f.read() + repr((cxx, flags)).encode()).hexdigest()[:16]
    exe = os.path.join(BUILD, ("safe-" if safe else "fast-") + key)
    log = exe + ".log"
    if os.path.exists(exe) and os.path.exists(log):
        with open(log, encoding="utf-8") as f:
            return exe, f.read(), 0, True
    began = time.time()
    r = subprocess.run([cxx] + flags + ["llm.cpp", "-o", exe], cwd=WORK, capture_output=True, text=True, errors="replace")
    output = r.stderr + r.stdout
    if r.returncode:
        if os.path.exists(exe):
            os.remove(exe)
        return None, output or "The compiler failed without saying why.", time.time() - began, False
    write_atomic(log, output)
    keep = sorted((os.path.join(BUILD, n) for n in os.listdir(BUILD)), key=os.path.getmtime)[:-12]
    for old in keep:
        shutil.rmtree(old) if os.path.isdir(old) else os.remove(old)
    return exe, output, time.time() - began, False


def diagnostics(output):
    out = []
    for m in re.finditer(r"^llm\.cpp:(\d+):(\d+): (?:fatal )?(error|warning): (.*)$", output, flags=re.M):
        out.append({"line": int(m.group(1)), "column": int(m.group(2)), "kind": m.group(3), "message": m.group(4)})
    return out


def memory_of(group):
    """Bytes in use by a process group, or 0 if that can't be told."""
    try:
        rows = subprocess.run(["ps", "-axo", "pgid=,rss="], capture_output=True, text=True, timeout=5).stdout.split("\n")
        return sum(int(r.split()[1]) for r in rows if r.split()[:1] == [str(group)]) * 1024
    except (OSError, ValueError, IndexError, subprocess.TimeoutExpired):
        return 0


def memory_limit(seconds):
    """Quick lessons need little. The whole model as floats takes 2.4 GB, and a careless copy or two is fine."""
    return (4 if seconds <= QUICK else 12) << 30


class Job:
    """The one program that may be running. Starting another stops it."""

    def __init__(self):
        self.lock, self.process, self.serial = threading.Lock(), None, 0

    def begin(self):
        with self.lock:
            self.serial += 1
            self.kill()
            return self.serial

    def kill(self):
        if self.process and self.process.poll() is None:
            try:
                os.killpg(self.process.pid, signal.SIGKILL)
            except (ProcessLookupError, PermissionError):
                pass

    def spawn(self, serial, exe, args, cwd=WORK, env=None):
        with self.lock:
            if serial != self.serial:
                raise Stopped()
            self.process = subprocess.Popen([exe] + args, cwd=cwd, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                            stderr=subprocess.PIPE, start_new_session=True)
            return self.process


class Stopped(Exception):
    pass


JOB = Job()


def execute(serial, exe, args, stdin, timeout, memory=12 << 30):
    """Runs to completion. Returns stdout, stderr, exit code, seconds, and whether it was cut short."""
    began = time.time()
    p = JOB.spawn(serial, exe, args)
    buffers = {"out": bytearray(), "err": bytearray()}
    flooded = []

    def pump(stream, name):
        for block in iter(lambda: stream.read1(65536), b""):
            if len(buffers[name]) < OUTPUT_LIMIT:
                buffers[name] += block
            elif not flooded:
                flooded.append(name)
                p.kill()

    threads = [threading.Thread(target=pump, args=(s, n), daemon=True) for s, n in ((p.stdout, "out"), (p.stderr, "err"))]
    for t in threads:
        t.start()
    try:
        if stdin:
            p.stdin.write(stdin.encode())
        p.stdin.close()
    except OSError:
        pass
    cut = None
    while not cut:
        try:
            p.wait(max(0.01, min(0.5, began + timeout - time.time())))
            break
        except subprocess.TimeoutExpired:
            cut = "time" if time.time() - began >= timeout else "memory" if memory_of(p.pid) > memory else None
    if cut:
        p.kill()
        p.wait()
    for t in threads:
        t.join(2)
    if serial != JOB.serial:
        raise Stopped()
    return (buffers["out"].decode("utf-8", "replace"), buffers["err"].decode("utf-8", "replace"),
            p.returncode, time.time() - began, "flood" if flooded else cut)


SIGNALS = {signal.SIGSEGV: "It crashed: segmentation fault. Something read or wrote memory it doesn't own.",
           signal.SIGABRT: "It aborted. Usually an exception nobody caught, or a failed assertion.",
           signal.SIGFPE: "It crashed: arithmetic error, usually an integer division by zero.",
           signal.SIGILL: "It crashed: illegal instruction. Often a function that should return a value and doesn't.",
           signal.SIGTRAP: "It crashed on a trap. Often a function that should return a value and doesn't.",
           signal.SIGKILL: "It was killed by the system, probably for using too much memory."}
if hasattr(signal, "SIGBUS"):
    SIGNALS[signal.SIGBUS] = "It crashed: bus error. Something read or wrote memory it doesn't own."


# ---------------------------------------------------------------- comparing output

def words(line, test):
    return [line] if test.get("exact") else line.split()


def same_word(a, b, atol):
    if a == b:
        return True
    try:
        x, y = float(a), float(b)
    except ValueError:
        return False
    if math.isnan(x) or math.isnan(y):
        return math.isnan(x) and math.isnan(y)
    if math.isinf(x) or math.isinf(y):
        return x == y
    return abs(x - y) <= max(atol, 5e-4 * abs(y))


def split_lines(text, test):
    if test.get("text"):
        return text.split("\n")
    lines = [l.rstrip() for l in text.split("\n")]
    while lines and not lines[-1]:
        lines.pop()
    return lines


def compare(got, expect, test):
    """None when they match, otherwise the first difference."""
    a, b = split_lines(got, test), split_lines(expect, test)
    atol = test.get("atol", [])
    for i in range(max(len(a), len(b))):
        if i >= len(a):
            return {"line": i + 1, "want": b[i], "got": None}
        if i >= len(b):
            return {"line": i + 1, "want": None, "got": a[i]}
        x, y = words(a[i], test), words(b[i], test)
        tol = atol[i] if i < len(atol) else 0
        bad = [k for k in range(max(len(x), len(y))) if k >= len(x) or k >= len(y) or not same_word(x[k], y[k], tol)]
        if bad:
            return {"line": i + 1, "want": b[i], "got": a[i], "word": bad[0], "exact": bool(test.get("exact"))}
    return None


def same_mistake(got, mistake, test, diff):
    """Is the first wrong line wrong in the way a known mistake would make it?"""
    a, b, n = split_lines(got, test), split_lines(mistake, test), diff["line"] - 1
    if n >= len(a) or n >= len(b) or diff["want"] is None:
        return False
    one = {**test, "atol": test.get("atol", [])[n:n + 1]}
    return compare(a[n], b[n], one) is None and compare(b[n], diff["want"], one) is not None


def last_reply(text):
    parts = [p.strip() for p in re.split(r"^>", text, flags=re.M)]
    parts = [p for p in parts if p]
    return parts[-1] if parts else ""


def debug_lines(got, test):
    """How many extra lines there are, if every expected line is there, in order, with others in between. Otherwise 0."""
    a = [l.rstrip() for l in got.split("\n") if l.strip()]
    b = [l.rstrip() for l in test["expect"].split("\n") if l.strip()]
    atol, at = test.get("atol", []), 0
    if len(b) < 2:   # a single short line can turn up by chance, so look only at the end
        return len(a) - 1 if len(a) > 1 and b and compare(a[-1], b[0], {**test, "atol": atol[:1]}) is None else 0
    for line in a:
        if at < len(b) and compare(line, b[at], {**test, "atol": atol[at:at + 1]}) is None:
            at += 1
    return len(a) - len(b) if at == len(b) else 0


DEBUG = ("Every line the check wants is there, but {extra} between them or around them. If you print things to follow what your "
         "program does, print them to cerr. The checker only reads cout, and shows you cerr separately.")

# Words that a tensor name or a metadata key in this kind of model file starts with, after the block number.
TENSOR_NAME = re.compile(r"(?:token_embd|output_norm|output|attn_\w+|ffn_\w+)\.weight$")
META_NAME = re.compile(r"(?:general|qwen3|tokenizer)\.[\w.]+$")


def unknown_names():
    """Names in the code's strings that look like a tensor or a metadata key, but that the model file doesn't have: (line, name, kind)."""
    def names(slug, end):
        lines = [t["expect"] for l in [BY_SLUG.get(slug)] if l for t in l["tests"][:1]]
        return {line.split(end)[0] for text in lines for line in text.split("\n") if end in line}

    tensors, keys, out = names("tensors", " "), names("meta", " = "), []
    ends = {re.sub(r"^blk\.\d+\.", "", n) for n in tensors}
    with open(SOURCE, encoding="utf-8") as f:
        for number, line in enumerate(f, 1):
            for text in re.findall(r'"((?:[^"\\]|\\.)*)"', line.split("//")[0]):
                m = TENSOR_NAME.search(text)
                if tensors and m and m.group(0) not in ends:
                    out.append((number, m.group(0), "tensor"))
                elif keys and META_NAME.match(text) and text not in keys and not any(k.startswith(text) for k in keys):
                    out.append((number, text, "metadata entry"))
    return out


def unknown_name_clue():
    found = unknown_names()
    if not found:
        return None
    line, name, kind = found[0]
    return ("Line %d of your code asks for %s, and the model file has no %s with that name. Compare it with the output of llm %s. "
            "With a C++ map, [] doesn't complain about a name it doesn't know. It adds an empty entry and hands you that."
            % (line, name, kind, "tensors" if kind == "tensor" else "meta"))


ENDLESS = ("Look at each loop that moves through something, and ask what makes it move. Is there a case where a whole turn "
           "goes by and the position is still the same? To find it, print the position to cerr on every turn. "
           "The number that keeps repeating is where it's stuck.")


def run_test(serial, exe, test, safe):
    def fill(args):
        return [MODEL if a == "{model}" else a for a in args]

    scale = 8 if safe else 1
    limit, ratio, memory = test["limit"] * scale, test.get("ratio"), memory_limit(test["limit"]) * (2 if safe else 1)
    if ratio and not safe:
        short = execute(serial, exe, fill(ratio["args"]), None, limit)
        if short[2] == 0:
            limit = max(10, short[3] * ratio["max"] * 2)
    out, err, code, seconds, cut = execute(serial, exe, fill(test["args"]), test.get("stdin"), limit, memory)
    result = {"name": test["name"], "command": command_text(test["args"]), "seconds": round(seconds, 2), "status": "pass",
              "got": clip(out), "stderr": clip(err, 4000)}

    def fail(message, **more):
        result.update(status="fail", message=message, **more)
        return result

    if cut == "flood":
        return fail("It printed without stopping, so it was cut off.", clue=ENDLESS, endless=True)
    if cut == "memory":
        return fail("Stopped, because it had taken more than %d GB of memory and wanted more. It looks like a loop that never ends." % (memory >> 30),
                    clue=ENDLESS, endless=True)
    if cut == "time" and ratio and not safe:
        return fail("Still going after %.0f seconds, while writing a single token took %.1f. Each new token should run through the model once." % (seconds, short[3]))
    if cut == "time":
        quick = test["limit"] <= QUICK
        return fail("Stopped after %d seconds.%s" % (limit, " This normally takes a second or two, so it looks like a loop that never ends." if quick else ""),
                    clue=ENDLESS if quick else None, endless=True)
    if code < 0:
        try:
            why = SIGNALS.get(signal.Signals(-code), "It crashed with signal %d." % -code)
        except ValueError:
            why = "It crashed with signal %d." % -code
        if safe and -code in (signal.SIGTRAP, signal.SIGABRT, signal.SIGILL):
            why = "A safety check stopped it. Often an index past the end of a vector, or an exception nobody caught."
        return fail(why + ("" if safe else " Turn on Sanitizers and check again to learn more."), clue=unknown_name_clue())
    if test.get("prompt") and not out.startswith("> "):
        return fail("The output should start with the prompt, > and a space, before it reads a line.")
    if "contains" in test:
        reply = last_reply(out) if test.get("last") else out
        missing = [w for w in test["contains"] if w.lower() not in reply.lower()]
        if missing:
            return fail("The %s should mention %s." % ("last reply" if test.get("last") else "reply", " and ".join(missing)), clue=test.get("say"))
    elif "reply" in test:
        reply = last_reply(out)
        if reply != test["reply"]:
            return fail("The reply should be exactly: %s" % test["reply"], clue=test.get("say"))
    elif "varies" in test:
        # Chance could give the same reply twice, so stop at the first one that is different.
        seen = {last_reply(out)}
        for _ in range(test["varies"] - 1):
            if len(seen) > 1 or not last_reply(out):
                break
            time.sleep(1)   # some programs use the time in seconds as their seed
            more = execute(serial, exe, fill(test["args"]), test.get("stdin"), limit, memory)
            seen.add(last_reply(more[0]))
        if len(seen) < 2:
            return fail("It gave the same reply %d times. At this temperature, the replies should differ." % test["varies"], clue=test.get("say"))
    else:
        diff = compare(out, test["expect"], test)
        if diff:
            clue = next((p["say"] for p in test.get("pitfalls", []) if same_mistake(out, p["expect"], test, diff)), None)
            extra = 0 if clue else debug_lines(out, test)
            if extra:
                clue = DEBUG.format(extra="there is 1 other line" if extra == 1 else "there are %d other lines" % extra)
            clue = clue or unknown_name_clue()
            message = "It printed nothing." if not out.strip() else "First difference on line %d." % diff["line"]
            return fail(message, diff=diff, clue=clue)
    if code:
        return fail("The output is right, but the program returned %d. Return 0 when all is well." % code)
    if ratio and not safe:
        r = seconds / max(short[3], 0.01)
        if r > ratio["max"]:
            return fail(ratio["say"].format(r=r))
        result["note"] = "33 tokens took %.1f times as long as 1" % r
    return result


SIGNED_CHAR = ("Your logic may well be right. On this computer a plain char holds -128 to 127, so every byte above 127 "
               "turns into a negative number. With a char that holds 0 to 255, the same code passes this check. "
               "Look at the places where you shift, compare or index with a char.")


def signed_char_trap(serial, slug, failed):
    """Failed tests that pass once char is unsigned. Then the code is only wrong about the sign of a byte.

    The output alone can't tell this from other mistakes, so the same code is compiled again and run."""
    if BY_SLUG[slug]["stage"] not in ("file", "tokens"):
        return []
    exe = compile_source(False, ["-O0", "-funsigned-char"])[0]
    if not exe:
        return []
    return [i for i in failed if run_test(serial, exe, {**BY_SLUG[slug]["tests"][i], "limit": QUICK}, False)["status"] == "pass"]


def clip(text, limit=20000):
    return text if len(text) <= limit else text[:limit] + "\n... (%d more characters)" % (len(text) - limit)


def check(slugs, safe, emit):
    serial, alone = JOB.begin(), len(slugs) == 1
    with open(SOURCE, encoding="utf-8") as f:
        size = len(f.read().splitlines())
    exe, output, seconds, cached = compile_source(safe)
    emit({"type": "build", "ok": bool(exe), "output": clip(output), "seconds": round(seconds, 2), "cached": cached,
          "diagnostics": diagnostics(output)})
    if not exe:
        if alone:
            record("check", slugs[0], ok=False, compiled=False, lines=size)
        return
    try:
        for slug in slugs:
            good, passes, failed, trap, stuck = True, 0, [], [], False
            for i, test in enumerate(BY_SLUG[slug]["tests"]):
                emit({"type": "start", "slug": slug, "index": i})
                if stuck:   # the rest will probably hang too, so don't wait as long
                    test = {**test, "limit": min(test["limit"], 2)}
                result = run_test(serial, exe, test, safe)
                stuck = stuck or bool(result.get("endless"))
                good = good and result["status"] == "pass"
                passes += result["status"] == "pass"
                if result["status"] != "pass" and not result.get("endless"):
                    failed.append(i)
                emit({"type": "result", "slug": slug, "index": i, **result})
            if alone and failed:
                trap = signed_char_trap(serial, slug, failed)
                for i in trap:
                    emit({"type": "clue", "slug": slug, "index": i, "clue": SIGNED_CHAR})
            # A check of everything isn't an attempt at one lesson, unless it's a first pass.
            if alone or (good and slug not in read_progress()["passed"]):
                record("check", slug, ok=good, compiled=True, tests=len(BY_SLUG[slug]["tests"]), passed=passes, lines=size,
                       **({"trap": "signed-char"} if trap else {"trap": "endless"} if stuck else {}))
            if good:
                mark_passed(slug)
            emit({"type": "lesson", "slug": slug, "ok": good})
    except Stopped:
        emit({"type": "stopped"})


# "llm" typed as a command, so it has to be compiled first. "ls llm.cpp" doesn't count.
RUNS_LLM = re.compile(r"(^|[;&|(])(\s*(?:time\s+)?)(?:\./)?llm(?=\s|$)")
SHELL = next((s for s in ("/bin/zsh", "/bin/bash", "/bin/sh") if os.path.exists(s)), "sh")


class Console:
    cwd = ROOT


def tidy(path):
    home = os.path.expanduser("~")
    return "~" + path[len(home):] if path == home or path.startswith(home + os.sep) else path


def complete(line):
    """Finishes the last word as a path, like pressing Tab in a shell."""
    word = re.search(r"(?:[^\s\\]|\\.)*$", line).group(0)
    plain = re.sub(r"\\(.)", r"\1", word)
    folder, start = os.path.split(plain)
    base = os.path.join(Console.cwd, os.path.expanduser(folder))
    try:
        names = sorted(n for n in os.listdir(base) if n.startswith(start) and (start.startswith(".") or not n.startswith(".")))
    except OSError:
        names = []
    if not names:
        return {"line": line, "names": []}
    shared = os.path.commonprefix(names)
    done = os.path.join(folder, shared)
    if len(names) == 1:
        done += "/" if os.path.isdir(os.path.join(base, shared)) else " "
    ending = " " if done.endswith(" ") and len(names) == 1 else ""
    done = done[:-1] if ending else done
    quoted = re.sub(r"([\s'\"()&;|$`\\*?<>\[\]])", r"\\\1", done) + ending
    return {"line": line[:len(line) - len(word)] + quoted, "names": names if len(names) > 1 else []}


def run_console(line, safe, emit):
    """Runs one shell command. The folder carries over, and llm means your freshly compiled program."""
    serial, ours = JOB.begin(), bool(RUNS_LLM.search(line))
    if ours:
        exe, output, seconds, cached = compile_source(safe)
        emit({"type": "build", "ok": bool(exe), "output": clip(output), "seconds": round(seconds, 2), "cached": cached,
              "diagnostics": diagnostics(output)})
        if not exe:
            return
        link = os.path.join(BIN, "llm")
        if os.path.lexists(link):
            os.remove(link)
        os.symlink(exe, link)
        line = RUNS_LLM.sub(r"\1\2llm", line)
    if not os.path.isdir(Console.cwd):
        Console.cwd = ROOT
    where = os.path.join(BUILD, "cwd-%d" % serial)
    env = dict(os.environ, MODEL=MODEL, TERM="dumb", PATH=BIN + os.pathsep + os.environ.get("PATH", ""), LLM_CWD=where)
    began = time.time()
    try:
        p = JOB.spawn(serial, SHELL, ["-c", line + "\n__code=$?; pwd > \"$LLM_CWD\"; exit $__code"], Console.cwd, env)
    except Stopped:
        return emit({"type": "exit", "message": "Stopped."})
    lock, sent, greedy = threading.Lock(), [0], []

    def watch():
        while p.poll() is None:
            if memory_of(p.pid) > 12 << 30:
                greedy.append(True)
                return JOB.kill() if JOB.process is p else None
            time.sleep(1)

    threading.Thread(target=watch, daemon=True).start()

    def pump(stream, name):
        import codecs
        decoder = codecs.getincrementaldecoder("utf-8")("replace")
        for block in iter(lambda: stream.read1(4096), b""):
            sent[0] += len(block)
            if sent[0] > OUTPUT_LIMIT:
                p.kill()
                return
            text = decoder.decode(block)
            if text:
                try:
                    with lock:
                        emit({"type": name, "text": text})
                except OSError:
                    p.kill()
                    return

    threads = [threading.Thread(target=pump, args=(s, n), daemon=True) for s, n in ((p.stdout, "out"), (p.stderr, "err"))]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    code = p.wait()
    if os.path.exists(where):
        with open(where, encoding="utf-8") as f:
            Console.cwd = f.read().rstrip("\n") or Console.cwd
        os.remove(where)
    crash = SIGNALS.get(code - 128) if code > 128 else None
    if greedy:
        message = "Stopped, because it had taken more than 12 GB of memory. It looks like a loop that never ends."
    elif serial != JOB.serial or code == -signal.SIGKILL:
        message = "Stopped."
    elif crash:
        message = crash
    elif ours:
        message = "Finished in %.1f s%s" % (time.time() - began, "" if code == 0 else ", returning %d" % code)
    else:
        message = "" if code == 0 else "Exit code %d" % code
    emit({"type": "exit", "message": message, "cwd": tidy(Console.cwd)})


# ---------------------------------------------------------------- web server

class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    seen = False   # has a page with the right token called yet?

    def log_message(self, *args):
        pass

    def trusted(self):
        # This server compiles and runs code, so only its own page may talk to it.
        return self.headers.get("Host") in ("127.0.0.1:%d" % PORT, "localhost:%d" % PORT)

    def reply(self, data, status=200, kind="application/json"):
        body = data if isinstance(data, bytes) else json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if not self.trusted():
            return self.reply({"error": "forbidden"}, 403)
        url = urlparse(self.path)
        if url.path.startswith("/api/"):
            if self.headers.get("X-Token") != TOKEN:
                return self.reply({"error": "forbidden"}, 403)
            Handler.seen = True
            return self.api_get(url)
        name = "index.html" if url.path == "/" else url.path.lstrip("/")
        folder = os.path.join(ROOT, "course") if name == "data.json" else os.path.join(ROOT, "web")
        path = os.path.realpath(os.path.join(folder, name))
        if not path.startswith(os.path.realpath(folder) + os.sep) or not os.path.isfile(path):
            return self.reply({"error": "not found"}, 404)
        with open(path, "rb") as f:
            body = f.read()
        if name == "index.html":
            body = body.replace(b"{{TOKEN}}", TOKEN.encode())
        self.reply(body, kind=(mimetypes.guess_type(path)[0] or "application/octet-stream") + "; charset=utf-8")

    def api_get(self, url):
        q = {k: v[0] for k, v in parse_qs(url.query).items()}
        if url.path == "/api/state":
            return self.reply({"course": public_course(), "progress": read_progress(), "source": read_source(),
                               "model": DOWNLOAD.status(), "compiler": compiler(), "sourcePath": SOURCE,
                               "modelPath": MODEL, "cwd": tidy(Console.cwd), "activity": activity_summary(), "version": page_version()})
        if url.path == "/api/activity":
            return self.reply(activity_summary())
        if url.path == "/api/model":
            return self.reply(DOWNLOAD.status())
        if url.path == "/api/source":
            return self.reply({"stamp": read_source()["stamp"], "version": page_version()} if q.get("stamp") else read_source())
        if url.path == "/api/bytes":
            try:
                offset, count = int(q["offset"]), min(4096, int(q["count"]))
                with open(MODEL, "rb") as f:
                    f.seek(offset)
                    return self.reply({"bytes": list(f.read(count))})
            except (OSError, KeyError, ValueError):
                return self.reply({"error": "no model yet"}, 404)
        self.reply({"error": "not found"}, 404)

    def do_POST(self):
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length)
        if not self.trusted() or self.headers.get("X-Token") != TOKEN:
            return self.reply({"error": "forbidden"}, 403)
        data = json.loads(raw or b"{}")
        if self.path == "/api/save":
            if not data.get("force") and read_source()["stamp"] != data["stamp"]:
                return self.reply({"error": "changed on disk"}, 409)
            write_atomic(SOURCE, data["code"])
            return self.reply({"stamp": read_source()["stamp"]})
        if self.path == "/api/download":
            DOWNLOAD.start()
            return self.reply(DOWNLOAD.status())
        if self.path == "/api/stop":
            JOB.begin()
            return self.reply({})
        if self.path == "/api/stdin":
            p = JOB.process
            try:
                if data.get("eof"):
                    p.stdin.close()
                else:
                    p.stdin.write(data["text"].encode())
                    p.stdin.flush()
            except (OSError, ValueError, AttributeError):
                pass
            return self.reply({})
        if self.path == "/api/activity":
            record_from_page(data)
            return self.reply({})
        if self.path == "/api/complete":
            return self.reply(complete(data["line"]))
        if self.path == "/api/check":
            slugs = [s for s in data["slugs"] if s in BY_SLUG]
            return self.stream(lambda emit: check(slugs, data.get("safe"), emit))
        if self.path == "/api/run":
            return self.stream(lambda emit: run_console(data["line"], data.get("safe"), emit))
        self.reply({"error": "not found"}, 404)

    def stream(self, work):
        """One JSON object per line, sent as it happens."""
        self.send_response(200)
        self.send_header("Content-Type", "application/x-ndjson")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        self.end_headers()
        self.close_connection = True

        def emit(event):
            self.wfile.write(json.dumps(event).encode() + b"\n")
            self.wfile.flush()

        try:
            work(emit)
        except OSError:
            JOB.begin()   # the page went away


def load_token():
    try:
        with open(TOKEN_FILE, encoding="utf-8") as f:
            saved = f.read().strip()
        if re.fullmatch(r"[\w-]{20,}", saved):
            return saved
    except OSError:
        pass
    fresh = secrets.token_urlsafe(24)
    with os.fdopen(os.open(TOKEN_FILE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as f:
        f.write(fresh)
    return fresh


def page_version():
    folder = os.path.join(ROOT, "web")
    return str(max(os.stat(os.path.join(folder, n)).st_mtime_ns for n in os.listdir(folder))) + str(os.getpid())


def main():
    global TOKEN
    for d in (WORK, BUILD, HISTORY, BIN, os.path.dirname(MODEL)):
        os.makedirs(d, exist_ok=True)
    returning = os.path.exists(TOKEN_FILE)
    TOKEN = load_token()
    if not os.path.exists(SOURCE):
        write_atomic(SOURCE, STARTER)
    start_activity()
    global PORT
    server = None
    for PORT in range(PORT, PORT + 20):
        try:
            server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
            break
        except OSError:
            continue
    if not server:
        sys.exit("Could not find a free port.")
    server.daemon_threads = True
    url = "http://127.0.0.1:%d/" % PORT
    print("Your IDE is at %s\nYour code is in %s\nPress Ctrl+C here to stop." % (url, SOURCE), flush=True)
    if "--no-open" not in sys.argv:
        # A page left open from before a restart checks in within seconds and reloads itself.
        wait = 3 if returning else 0.4
        threading.Timer(wait, lambda: Handler.seen or webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        JOB.begin()
        print()


if __name__ == "__main__":
    main()
