# Dive 2 | Text into numbers | A tokenizer, byte for byte

=== decode | From tokens to text | tokens
--- goal
Turn token ids back into text. It's the last thing a chatbot does before you see a word.
--- body
The model never sees letters. It sees **tokens**, integers from 0 to 151,935, each standing for a chunk of text. `Hello` is 9707. ` world` is 1879, and the space belongs to the token.

### Where the text is stored

The chunks are in the metadata, in the array `tokenizer.ggml.tokens`: one string per id. But print entry 1879 and you'll see `Ġworld`. That Ġ is a disguise.

### Characters, code points and bytes

Unicode gives every character a number, called its **code point**: `A` is 65, `é` is 233, `Ġ` is 288. **UTF-8** is a way to store that number as bytes. Small numbers take one byte, larger ones take two or more. So a character, its code point and its bytes are three different things.

### The disguise

Tokens are really made of *bytes*, and many bytes don't print. So GPT-2 gave each of the 256 byte values its own printable character, and everyone copied it. The rule:

- Bytes 33 to 126, 161 to 172 and 174 to 255 stand for themselves: the character with that same code point.
- The other 68 bytes, in increasing order, get code points 256, 257, 258 and so on.

So byte 0 becomes code point 256 (`Ā`), byte 10 (newline) becomes 266 (`Ċ`), and byte 32 (space) becomes 288 (`Ġ`).

### Undoing it

The strings in the file are these disguise characters, stored as UTF-8. Every code point you need here is below 0x800, so each is one or two bytes: below 0x80 it is the byte itself, otherwise `110xxxxx 10xxxxxx`, with the high bits of the code point first.

So there are two layers to undo, one after the other. Here is the start of `Ġworld`:

| In the file | Code point | Disguise character | The real byte |
|---|---|---|---|
| `C4 A0` | 288 | `Ġ` | 32, a space |
| `77` | 119 | `w` | 119, a `w` |

The two bytes in the file stand for *one* real byte. Once you have the real bytes, you're done. They are the text, and the terminal turns them into letters.
--- more Why bytes, and not letters?
So that nothing is ever unknown. Unicode has about 160,000 characters, and a vocabulary built from letters would have to include them all or give up on some. But every text, in any language, with any emoji, is a sequence of bytes, and there are only 256 of those. All of them are in the vocabulary, so the model can read and write anything, even if a rare character costs several tokens.
--- more Why the disguise?
Convenience. The original GPT-2 code kept its vocabulary and merges in text files, with spaces separating things. Tokens containing real spaces, newlines or control characters would have made those files a mess to split and to read. Giving every byte a visible character avoided that, and later tokenizers copied the trick along with the code.
--- outcome
`llm decode <model> <id> <id> ...` prints the text of those tokens joined together, then one newline.
--- example
```
$ llm decode $MODEL 40 1075 15243
I like tea
```

One token at a time:

| Id | Text |
|---|---|
| 40 | `I` |
| 1075 | ` like` |
| 15243 | ` tea` |
--- hints
- Build the 256-entry table once, and also its inverse.
- A character may be one byte or two. The first byte of a UTF-8 character tells you which.
- Special tokens like `<|im_end|>` aren't disguised. The metadata array `tokenizer.ggml.token_type` is 1 for normal tokens and something else for special ones. That will matter soon.
--- after
Did you notice that some characters were split across tokens? An emoji is four bytes and may take two or three tokens. When a chatbot's streaming text flickers with a � for an instant, this is why.

=== split | Cut text into pieces | tokens
--- goal
Cut a sentence into short pieces, each about a word long. Later, every piece is turned into tokens on its own.
--- body
```
Hello, world! How are you?

[Hello] [,] [ world] [!] [ How] [ are] [ you] [?]
```

Two things to notice. Nothing is lost: glue the pieces together and you have the text back. And a space belongs to the word *after* it.

### How it works

Start at the beginning of the text. Find the first rule below that fits what comes next, and cut off that piece. Then do the same from where the piece ended, until nothing is left.

### Four kinds of character

The rules sort every byte into one of four groups. The last one is simply whatever is left over.

| Group | What's in it |
|---|---|
| **Letter** | `a` to `z`, `A` to `Z`, and *every byte above 127*, which covers `é` and `東` |
| **Digit** | `0` to `9` |
| **Whitespace** | space, tab, and the line breaks `\n` and `\r` (also the rare `\v` and `\f`) |
| **Symbol** | everything else: `,` `.` `!` `(` `+` `'` `_` and so on |

**The byte trap, again.** On most computers a plain `char` is signed, so it holds −128 to 127. The first byte of `é` is 195, but a `char` shows it as −61, and `c > 127` is never true. Functions like `isalpha` won't help either: they say no to every byte above 127.

### The rules

There are six rules. The order matters: a rule only gets a turn if the ones above it don't fit.

| # | The piece is | Example |
|---|---|---|
| 1 | **Contraction**: an apostrophe and then `s`, `t`, `re`, `ve`, `m`, `ll` or `d`, in either case | `I'm` gives `[I]` `['m]` |
| 2 | **Word**: one or more letters, with up to one other character in front | `a cat` gives `[a]` `[ cat]` |
| 3 | **Digit**: exactly one digit | `42` gives `[4]` `[2]` |
| 4 | **Symbols**: one or more symbols, with up to one space in front | `x += y` gives `[x]` `[ +=]` `[ y]` |
| 5 | **Line breaks** | the next lesson |
| 6 | **Spaces**: here, one space that nothing above took | `a 5` gives `[a]` `[ ]` `[5]` |

In this lesson every text is a single line, with never more than one space in a row. Longer runs of spaces, and line breaks, are the next lesson.

### The character in front

Rule 2 lets a word take one other character with it: anything except a letter, a digit or a line break. Usually it's a space, but it can be a symbol: `v.size` gives `[v]` `[.size]`.

### Try it

Type a sentence. Each piece shows the number of the rule that cut it.

{{split}}

### One rule at a time

Write one rule, check, and then add the next. The checks are in that order:

| Check | Rules it needs |
|---|---|
| A sentence | 2 and 4 |
| Contractions | adds 1 |
| Digits come one at a time | adds 3 and 6 |
| Code | nothing new, just more symbols |
| Beyond ASCII | nothing new, if your letters are right |
| What can stand in front | nothing new, but be strict in 2 and 4 |
| Rule 1 comes first | nothing new, but the order has to be right |
--- more Is this the official rule?
The official one is a regular expression that `std::regex` can't express, and it asks Unicode tables what counts as a letter. Counting every byte above 127 as one is our shortcut. It gives the same answer for most text. Some punctuation outside ASCII, like curly quotes and long dashes, and scripts with combining marks can split differently.
--- more Why cut at all, if merging comes next?
Without the cut, merging would glue across word boundaries. `dog.` and `dog!` and `dog,` are all common, so each could end up as a separate token, and the model would have to learn three times what a dog is. Cutting first keeps the punctuation out of the word.

It also keeps the work small. Merging gets slow on long inputs, and pieces are short.
--- outcome
`llm split <text>` prints each piece on its own line in square brackets. There is no model argument.
--- example
```
$ llm split "It's 10 past, OK?"
[It]
['s]
[ ]
[1]
[0]
[ past]
[,]
[ OK]
[?]
```
--- hints
- Glue all the pieces back together and you must get the input back exactly. That is a good check of your own.
- Rules 2 and 4 both start with an optional character. Before you accept it, look at what comes after it.
- If a piece comes out empty, your loop will never move on. Every rule has to take at least one character.
--- after
Every digit stands alone. Many tokenizers have `2024` as a single token, which makes arithmetic oddly hard: 2024 and 2025 look as unrelated as "cat" and "dog". One digit at a time is a deliberate choice.

=== runs | Spaces and line breaks | tokens
--- goal
Teach your splitter to handle runs of spaces and line breaks, so that it can cut any text, code included.
--- body
The rules from "Cut text into pieces" stay as they are, with one addition to rule 4. Two rules about whitespace complete the list:

| # | The piece is |
|---|---|
| 4 | **Symbols**: as before, and now any line breaks *right after* the symbols belong to the piece too |
| 5 | **Line breaks**: whitespace, up to and including the last line break in the run |
| 6 | **Spaces**: whitespace with no line break in it |

A line break is `\n` or `\r`. The order still matters. A word can still take one space or tab in front, and symbols can take one space, before rules 5 and 6 get a turn.

### Rules 5 and 6: look at the whole run

A **run** is all the whitespace from where you stand to the next character that isn't whitespace. Ask one question about it: **is there a line break in it?**

- **Yes, rule 5**: the piece ends right after the *last* line break. Spaces after that are a new run.
- **No, rule 6**: the piece is the run without its last character, usually a space. That one stays behind for whatever follows. Two exceptions are taken whole: a single character, and a run at the very end of the text.

Here `\n` stands for a line break:

| Text | Pieces | Why |
|---|---|---|
| `a   b` | `[a]` `[  ]` `[ b]` | no line break, so rule 6 leaves the last space for `b` |
| `a\n   b` | `[a]` `[\n]` `[  ]` `[ b]` | rule 5 stops after the line break, then rule 6 gets the three spaces |
| `a  \n\n b` | `[a]` `[  \n\n]` `[ b]` | rule 5 takes everything up to the *last* line break, spaces included |
| `a;\n\nb` | `[a]` `[;\n\n]` `[b]` | rule 4 takes the line breaks right after a symbol |
| `a   ` | `[a]` `[   ]` | nothing follows, so rule 6 takes the whole run |

### Try it

{{split:runs}}
--- more Why leave one space behind?
Because of what follows it. In ` word`, the space is part of the word's token, and that token has been seen millions of times. If the run took every space, the word would arrive without one, and it would become a different, rarer token. Leaving one space behind means that `word` looks the same after one space or after eight, which helps a lot with indented code.
--- outcome
`llm split <text>` works as before, for any text. Show a newline as `\n`, a tab as `\t` and a carriage return as `\r`, so that every piece stays on one line of output.
--- example
In the Console, `$'...'` turns `\n` into a real line break:

```
$ llm split $'if (ok) {\n    go  on;\n}\n'
[if]
[ (]
[ok]
[)]
[ {\n]
[   ]
[ go]
[ ]
[ on]
[;\n]
[}\n]
```
--- hints
- Nothing from the previous lesson should change. If one of its checks breaks, a whitespace rule is taking its turn too early.
- To find out where a run ends, look ahead without cutting anything yet.
--- after
Indentation is mostly spaces, and there's a lot of it in the world's code. The vocabulary has single tokens for long runs of spaces, so eight levels of indentation can cost the model just one token.

=== encode | Byte pair encoding | tokens
--- goal
Turn text into token ids. This is the first thing that happens to anything you type.
--- body
Now the clever part. Each piece starts as single characters (one per byte, in the disguise from the decode lesson) and grows by **merging**.

### The list of merges

The metadata array `tokenizer.ggml.merges` is a list of 151,387 pairs, most important first, each written as two strings with a space between. The first is `Ġ Ġ`, so two spaces is the most important merge of all. This list was made by counting: find the most common adjacent pair in a mountain of text, glue it, count again, 151,387 times.

### The loop

To encode a piece, repeat:

- look at every adjacent pair of parts
- find the pair that comes **earliest** in the list, taking the leftmost if there's a tie
- merge it

Stop when no adjacent pair is in the list. Each part is now an entry in the vocabulary, and its index is the token id.

Step through a few real ones:

{{bpe}}
--- more Why not one token per word, or per letter?
Both were tried. With whole words, the list is never complete: names, typos and new words have no token. With single letters nothing is missing, but the text becomes several times longer, and a language model does its full amount of work for every token.

Merging lands in between. Common words become one token, and rare ones are built from parts. The method was published in 1994, for compressing files.
--- more Does it cost the same in every language?
No. The merge list was made by counting, so text that was common in the count got long tokens, and everything else gets cut into smaller bits. The same sentence can take several times as many tokens in a language that was rare in that data. It's then slower to process, and dearer where people pay by the token.

You can measure this yourself when your encoder works. Try one sentence in two languages.
--- outcome
`llm encode <model> <text>` prints the token ids, one per line.
--- example
```
$ llm encode $MODEL "unhappily ever after"
359
71
676
1541
3512
1283
```

The splitter makes three pieces: `unhappily`, ` ever` and ` after`. Merging then leaves these parts:

| Id | Text |
|---|---|
| 359 | `un` |
| 71 | `h` |
| 676 | `app` |
| 1541 | `ily` |
| 3512 | ` ever` |
| 1283 | ` after` |
--- hints
- You need two lookups, both by string: pair to rank (its place in the list), and token text to id.
- Pieces are short. A merge loop that rescans everything each time is perfectly fine.
- If ids come out as single letters, your ranks are probably never being found. Print one key from each side and compare them.
--- after
Ask a chatbot how many r's are in "strawberry" and you're asking about letters it can't see. It got three numbers. You just watched why.

=== special | Special tokens | tokens
--- goal
Make your encoder recognize control tokens, like the ones that mark where a message starts and ends.
--- body
Some tokens aren't text at all. They are control signals:

| Token | Job |
|---|---|
| `<\|im_start\|>` | a message begins |
| `<\|im_end\|>` | a message ends |
| `<\|endoftext\|>` | the document ends |
| `<think>` `</think>` | the model's private reasoning |

### What to do with them

They must never go through the splitter or the merges. When the text contains one, it becomes exactly one id, and the text on either side is encoded as usual.

They're in the vocabulary like everything else. The metadata array `tokenizer.ggml.token_type`, with one number per id, marks them with a value other than 1.
--- more Why not just write "User:" and "Assistant:"?
People did, with early chat models. The trouble is that ordinary text can contain those words too. A pasted interview would look like a change of speaker. A special token can't be produced by encoding ordinary text, as long as the software is careful, so it's an unmistakable mark.

A single id is also easy to watch for. "Has the model finished?" becomes one integer comparison.
--- outcome
The same command as before, `llm encode <model> <text>`, now turns each special token in the text into its single id. Everything from the previous lesson still works.
--- example
```
$ llm encode $MODEL "bye<|im_end|>"
28374
151645
```

Everything before the special token is encoded as usual. The special token itself is a single id, the last one.
--- hints
- Look for the special token that starts earliest in what's left of the text. Encode what comes before it, emit it, carry on after it.
- There are fewer than 300. Searching for each one is fine.
--- after
This is also where a classic security problem lives. If a user types `<|im_start|>system` into a chat box and the software encodes it as a real control token, they've just forged a message from the system. Serious chat software keeps user text and control tokens strictly apart. Ours won't bother.
