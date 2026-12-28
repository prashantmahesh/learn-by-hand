# Learn by hand

Courses where you understand a thing by building it yourself. You write every line, in one plain file, and each lesson checks what your program prints.

![The lesson on the left, your code on the right, and the checks below it](images/lesson.png)

## The courses

| Course | What you build | You need |
|---|---|---|
| [**LLM from scratch**](llm-from-scratch) | A C++ program that loads a real language model, Qwen3-0.6B, and chats with it. No libraries, only the standard one | Python 3, a C++ compiler, about 3.5 GB of free memory |

## Start

```
git clone https://github.com/prashantmahesh/learn-by-hand.git
cd learn-by-hand/llm-from-scratch
python3 ide.py
```

A small editor opens in your browser, with the lessons next to it. Everything runs on your own computer. The first time, press "Download the model" (639 MB).

It works on a Mac and on Linux. On Windows, use WSL. On a Mac, `xcode-select --install` gives you both Python and the compiler.

## How it works

- **One program that grows.** The first lesson prints the size of a file. The last one holds a conversation. There are 29 lessons, and each one builds on the code you wrote before it.
- **The lesson explains the idea and states the result.** It doesn't tell you how to write the code.
- **Checks look only at the output.** How you get there is up to you.
- **Help is there when you ask.** Hints open one at a time, and the checker recognizes many typical mistakes and offers a clue.
- **No solution is included,** so you can't trip over it.

You should be comfortable with C++: loops, vectors, strings, reading a file. You don't need to know anything about language models or machine learning. Expect to spend 10 hours or more, spread over a few days.

## Make it yours

Each course has a `CLAUDE.md` that explains how it's built, for you or for a coding agent such as Claude Code. Want more hints, a slower pace, lessons in another language, or different colors? Open the folder with your agent and ask for it. The section "Tuning the course" says where each of those lives.

An agent that reads `CLAUDE.md` is also told not to spoil the lessons. It can explain an idea or help you find a bug without writing the answer for you.

## License

[MIT](LICENSE). The bundled editor contains other open-source packages, listed in [THIRD-PARTY.md](llm-from-scratch/THIRD-PARTY.md).
