# LLM by hand

A small local IDE and a 29-lesson course. You write one C++ file, using only the standard library. By the end it loads a real language model (Qwen3-0.6B) and holds a conversation.

## Start

Open a terminal in this folder and run:

    python3 ide.py

It opens in your browser. On a Mac you can also double-click `start.command`, though macOS may refuse if the folder came from a download. The first time, press "Download the model" (639 MB, one time). Everything runs on this computer.

You need Python 3 and a C++ compiler. On a Mac, `xcode-select --install` gives you both. Linux works too, with `python3`, `curl` and `clang++` or `g++`. On Windows, use WSL. The finished program needs about 3.5 GB of free memory.

## How it works

`ide.py` is a small web server that only this computer can reach. The browser shows the lessons and the editor. When you press Check, the server saves your file, compiles it with your own C++ compiler and runs the program as an ordinary process on your machine. No code runs in the browser, nothing is uploaded, and after the model download it works offline.

## Your files

- `workspace/llm.cpp` is your program. Edit it in the IDE or in any other editor; the IDE picks up outside changes.
- `workspace/history/` keeps a copy of your code from each lesson you pass.
- `workspace/progress.json` remembers which lessons you've passed. Delete it to start over.
- `workspace/activity.jsonl` records how the lessons go: active time, checks, hints and passes. It holds no code and nothing you typed, and it's never sent anywhere. The last page of the course sums it up. Delete it whenever you like.

## Keys

The editor follows Sublime Text. The ones to know:

- Command+B: check this lesson
- Command+Shift+B: run the last Console command again
- Command+P: go to anything (`@` symbol, `:` line, `>` command)
- Command+Shift+P: every command, with its shortcut
- Command+R: go to symbol. Control+G: go to line
- Command+D: select the next occurrence. Command+K, Command+D skips one
- Command+Shift+L: a cursor on every selected line. Command+click adds a cursor
- Command+S: save (it also saves as you type)

The Console is a shell that starts in this folder. `llm` compiles and runs your program, and `$MODEL` is the path of the model file. Up and Down recall commands, Tab completes paths, Control+C stops, Control+D ends the input. Full-screen programs such as vim won't work there.

## How checking works

Each lesson describes the output of one command. The checker compiles your file, runs that command and compares what it prints, allowing for small rounding differences. How you write the code is up to you.

The checker only looks at standard output, so the same checks would work for a program in another language. Only the compile step in `ide.py` is about C++.

## Outside the IDE

    c++ -std=c++17 -O3 -I include workspace/llm.cpp -o llm

The `-I include` is there so that `#include <bits/stdc++.h>` works on a Mac.

The model is Qwen3-0.6B by the Qwen team at Alibaba (Apache 2.0), in the Q8_0 GGUF file published by Unsloth.

## Changing the app

`CLAUDE.md` explains how the code is laid out, for you or for a coding agent.
