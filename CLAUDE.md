# Learn by hand

A collection of courses. In each one, the learner writes a real program by hand, lesson by lesson, and a local app checks what the program prints.

| Folder | Course |
|---|---|
| `llm-from-scratch/` | Write a C++ program that runs a language model |

Every course is complete in its own folder: its app, lessons and checks, a `README.md` for the learner, and a `CLAUDE.md` for whoever changes it. **Read the `CLAUDE.md` of the course before you do anything in its folder.** Nothing is shared between the folders, so changing one course can't break another.

## First: is this person taking the course, or changing it?

If they're taking it, the point is that they write every line themselves.

- Don't write, complete or fix the code in a course's `workspace/`, and don't show them a lesson's solution, unless they clearly ask for it.
- When they're stuck, find out what goes wrong and help them see it: the symptom, the line, why it happens, and a question or a value to print. Give the smallest nudge that helps.
- Never overwrite or delete anything in `workspace/`. It's their work, and git ignores it, so there's no other copy.

If they want to change a course, to suit themselves or the people they teach, that's normal development. "Tuning the course" in that course's `CLAUDE.md` says where things are.

## What every course has in common

- One real program that grows, from a first step that takes minutes to something that really works.
- A lesson explains an idea and states the output to produce. It never says how to write the code.
- Terms are defined before they're used. Lessons have no contradictions or gaps, and a small worked example or a table wherever one helps.
- Checks compare output. Common mistakes get a clue, shown only when the learner asks for it.
- No reference solution is in the repository. Don't add one, and don't put one in an issue or a commit message.
- It runs on the learner's computer with as little to install as possible, and sends nothing anywhere.

## Adding a course

1. Copy the folder of a course that is close to it, without `workspace/` and `models/`, and give it another default `PORT` in `ide.py`, so that two courses can run side by side. Also change the `llm.` prefix in `store` in `web/app.js`. Browsers keep saved settings by address, so two courses on one port would mix them up.
2. Write a correct program first, outside the repository, and make every expected value and every example from it. Check it against something independent.
3. Plan the lessons so that each has an output that can be checked on its own. If one lesson needs two new ideas, make it two lessons.
4. Try the checks with typical mistakes too, not only with the correct program. A check that lets a wrong program through costs the learner more, a few lessons later.
5. Add the course to the table above and to the one in `README.md`.
