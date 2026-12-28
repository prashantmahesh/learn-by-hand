# Dive 1 | The file | From a blob of bytes to a tensor you can read

=== size | Open the file | file
--- goal
Prove your program can reach the model file, by printing how big it is. Everything after this reads from the same file.
--- body
A language model you can download is one file. There is no hidden service behind it and no code inside it. This one is **Qwen3-0.6B**, an open model from Alibaba's Qwen team: 596,049,920 numbers, plus enough bookkeeping to know which number goes where.

### The course

Over four dives you will write one C++ program that turns this file into something you can talk to. Every matrix multiply will be yours.

### Where the file is

The file lives on this computer. The IDE downloads it once, into its own `models` folder:

{{model}}

### How your program finds it

Your program is a command-line tool, and each lesson adds one command to it. To test this lesson, the checker compiles your code and runs it like this:

```
llm size /the/path/shown/above.gguf
```

So your program receives two arguments: the word `size`, which says what to do, and the path of the model file. You never choose the file or type its path into your code. It is handed to you, in every lesson.

### Trying things yourself

The Console, next to Checks below your code, is a real shell. `ls`, `cd`, `xxd` and the rest all work. Two things are set up for you there: typing `llm` compiles and runs your program, and `$MODEL` stands for the path above. So `llm size $MODEL` does just what the checker does.

How you structure the code is entirely up to you. The checker only reads the text you print.

Start as small as possible: prove you can reach the file.
--- outcome
`llm size <model>` prints the size of the model file in bytes, and nothing else. Here `<model>` stands for the path your program is given.
--- hints
- The size comes from the file itself, using the path in your arguments. If you print the path first, you can see exactly what you were given.
- Your `main` will be choosing between a couple of dozen commands by the end, so pick a shape you can live with.
- You don't need to read 639 MB to know how long it is. A stream can tell you where it is, and it can jump.
--- after
639,447,744 bytes for 596,049,920 parameters. That is about 8.6 bits per number, though the model was trained with 16. Someone squeezed it. You'll undo the squeeze by hand in lesson 7.

=== header | Read the header | file
--- goal
Read the first 24 bytes of the file. They tell you how much there is to read after them.
--- body
The format is called **GGUF**. It is a plain binary layout: no compression, no JSON, just fields one after another. Everything in it is little-endian, which is also how your Mac stores integers.

### The layout

The first 24 bytes are the header:

| Bytes | Type | Meaning |
|---|---|---|
| 0 to 3 | 4 characters | magic, always `GGUF` |
| 4 to 7 | `uint32` | format version |
| 8 to 15 | `uint64` | number of tensors |
| 16 to 23 | `uint64` | number of metadata entries |

These are the real bytes from your file. Hover over them.

{{hex:header}}
--- more Why begin with the letters GGUF?
So a program can tell in four bytes whether it has been handed the right kind of file. These openers are called **magic numbers**, and most binary formats have one: a PNG has the letters `PNG` in its first four bytes, and a PDF starts with `%PDF`. A file's name can say anything. Its first bytes are harder to get wrong by accident.

The version number right after it has a similar job. If the layout ever changes, an old program can stop with a clear message and not read nonsense.
--- outcome
`llm header <model>` prints four lines, each a label and a value:

```
magic <the four characters>
version <n>
tensors <n>
metadata <n>
```
--- hints
- You will read thousands of fixed-size values before this dive is over. It is worth having one small thing that reads "a value of type T" from the stream.
- If the version looks like 50 million, you are reading the right bytes in the wrong order.
--- after
310 tensors. A tensor here is only a named block of numbers with a shape. By the end you will have used every one of them.

=== meta | Walk the metadata | file
--- goal
Read the 32 settings stored after the header. Later lessons take their numbers, and the whole vocabulary, from here.
--- body
Right after the header come 32 key/value pairs. They hold what a program needs to know before touching the weights: how many layers, how wide, and the entire tokenizer. Together they are the file's **metadata**. The weights themselves come later, in **tensors**.

### What one entry looks like

A **string** in GGUF is a `uint64` length followed by that many bytes, with no terminator.

Each **entry** is a string (the key), a `uint32` type code, then the value:

| Code | Type | Code | Type |
|---|---|---|---|
| 0 | uint8 | 7 | bool (1 byte) |
| 1 | int8 | 8 | string |
| 2 | uint16 | 9 | array |
| 3 | int16 | 10 | uint64 |
| 4 | uint32 | 11 | int64 |
| 5 | int32 | 12 | float64 |
| 6 | float32 | | |

An **array** is a `uint32` element type, a `uint64` count, then the elements back to back.

### Why every byte counts

There is no index and no way to skip ahead. If you misjudge one field by a single byte, everything after it turns to noise. That is part of the fun of binary formats.

{{hex:meta}}
--- outcome
`llm meta <model>` prints one line per entry, in file order, as `key = value`:

- numbers and strings print as they are, with default formatting (`1e+06` is fine)
- booleans print `true` or `false`
- a string longer than 60 bytes prints its size, like `<4905 bytes>`
- an array prints its element count, like `[151936]`
--- example
```
$ llm meta $MODEL
general.architecture = qwen3
...
qwen3.block_count = 28
...
qwen3.rope.freq_base = 1e+06
...
tokenizer.ggml.tokens = [151936]
...
tokenizer.ggml.add_bos_token = false
tokenizer.chat_template = <4905 bytes>
...
```

In order: a string, an integer, a float, an array, a boolean and a long string.
--- hints
- Keep what you read. The next lessons need some numbers, and Dive 2 needs three of the arrays in full.
- One-byte integers print as characters unless you say otherwise.
- C++17 has a type for "one of these things". A struct with a few fields works just as well.
--- after
Look at `tokenizer.ggml.tokens = [151936]`. That is the model's whole vocabulary, sitting inside the file. And `tokenizer.chat_template` is a 4,905-byte program in a templating language called Jinja that describes how a conversation is laid out. You'll do its job by hand in Dive 4.

=== tensors | List the tensors | file
--- goal
List every block of numbers in the file: its name, its shape and where it starts. This is the map you'll use to load the weights.
--- body
After the metadata comes a directory of tensors, one entry after another, as many as the header promised. Each entry is:

- the name, a string
- a `uint32` number of dimensions
- that many `uint64` dimensions
- a `uint32` storage type: 0 is 32-bit float, 1 is 16-bit float, 8 is `Q8_0`
- a `uint64` offset to the data

### Metadata or tensor?

The file now has two kinds of named things in it, and their names tell them apart:

| Kind | What it holds | Names look like | Listed by |
|---|---|---|---|
| Metadata | a setting or a list | `general.…` `qwen3.…` `tokenizer.…` | `llm meta` |
| Tensor | the model's learned numbers | `….weight` | `llm tensors` |

### Dimensions are listed fastest first

On disk a tensor is one long line of numbers, and the dimensions say how to fold it into a table. Walk along that line: the position *within* a row changes at every step, so it moves fastest. The row number changes only when a row is finished, so it moves slowest. GGUF lists the fast one first.

A small one, listed as `3 2`:

```
on disk:   a b c d e f

row 0:     a b c
row 1:     d e f
```

Most maths books and numpy would call this same table "2 × 3", rows first. The numbers are in the same order either way. Only the label is flipped.

**A row is one full run along the first dimension.** That's what the word means throughout the course. Some tensors in this file have a single dimension, and those are just one row.

### Offsets count from the data section

The data section begins at the first multiple of 32 bytes at or after the end of this directory.

{{hex:tensors}}
--- more Can a tensor have more than two dimensions?
Yes, and the same rule keeps going. The first dimension is the length of a row, and each further one stacks what came before. One listed as `4 3 2` is:

- 4 numbers to a row
- 3 rows to a table
- 2 tables

On disk it's still one line of 24 numbers: all of the first table, then all of the second. A row is still a run of 4, and there are 6 of them. Count them straight through, 0 to 5, and one number is enough to name any row, however many dimensions there are. Image models use this, for filters that have a width, a height and channels. In this model every tensor has one or two dimensions, so you won't need it.
--- more Why start at a multiple of 32?
For speed. Processors have instructions that work on 16, 32 or 64 bytes at once, and some of them are faster, or only work, when the data starts at a round address. Many programs also skip reading the file altogether: they ask the operating system to make it appear in memory as it is, and then a position in the file is a position in memory. Padding the file costs a few wasted bytes and saves everybody the trouble.
--- outcome
`llm tensors <model>` prints one line per tensor, in file order, then one final line:

```
<name> <type> <offset> <dim> <dim> ...
data_start <position in the file where tensor data begins>
```
--- example
```
$ llm tensors $MODEL
output_norm.weight 0 0 1024
...
blk.0.attn_q.weight 8 168657408 1024 2048
...
```

The first one has type 0 (32-bit float), offset 0, and a single dimension of 1024. The second has type 8 (`Q8_0`) and two dimensions.
--- hints
- By the time you have read the last entry, the stream is standing exactly at the end of the directory.
- You'll want to look tensors up by name later. A name like `blk.13.attn_q.weight` is easy to build with a loop counter. Make a name that isn't there stop the program with a clear message. It'll save you some puzzling crashes later.
--- after
Read the names. `token_embd.weight` turns tokens into vectors. Then `blk.0` to `blk.27` are the same eleven tensors, 28 times over. That repetition *is* the model. It isn't 310 different ideas; it's about five ideas, repeated.

=== config | The shape of the model | file
--- goal
Collect the nine numbers that describe the model, and count its parameters. Every later lesson uses them.
--- body
### Where the numbers are

A handful of numbers define the whole architecture. All but one have their own entry in the metadata. For the vocabulary size, look at the tensors instead.

| Name | Where to find it | What it is |
|---|---|---|
| layers | metadata: `qwen3.block_count` | how many times the block repeats |
| dim | metadata: `qwen3.embedding_length` | width of the vector that stands for a token |
| hidden | metadata: `qwen3.feed_forward_length` | width inside the MLP |
| heads | metadata: `qwen3.attention.head_count` | attention heads |
| kv_heads | metadata: `qwen3.attention.head_count_kv` | key/value heads, shared between heads |
| head_dim | metadata: `qwen3.attention.key_length` | width of one head |
| vocab | tensor: the shape of `token_embd.weight` | how many tokens exist |
| rope_base | metadata: `qwen3.rope.freq_base` | sets how fast positions rotate |
| norm_eps | metadata: `qwen3.attention.layer_norm_rms_epsilon` | keeps a division away from zero |

The tensor `token_embd.weight` is the table that turns a token into a vector, with one row for each token the model knows. Its listing shows two dimensions. Work out which one counts the tokens.

### Counting the parameters

Then count the parameters: every number in every tensor.

### One thing to watch

Notice that 16 heads × 128 is 2048, not 1024. In many models the heads exactly divide the width. In this one they are wider, so don't derive one from the other.
--- more What are heads, and why are there two counts?
Both belong to **attention**, the step where each token looks back at earlier ones and pulls in what's useful. A head is one independent run of that lookup. Several run side by side in every layer, so each can learn to track something different.

A lookup has two sides: a *query*, which asks, and *keys and values*, which answer. `heads` counts the first and `kv_heads` the second. There are fewer of the second, so several query heads share one set. They ask different questions of the same material.

The reason is mostly memory. During a chat the model keeps the keys and values of every earlier token, and fewer sets means less to keep, usually for a very small loss in quality. For now these are only two numbers to print. You'll build all of it in Dive 3.
--- more Would this work for a different model?
This step nearly would. Other language models in GGUF files mostly store the same kinds of numbers under similar names. Only the prefix changes: a Llama file has `llama.block_count`. The file names its own prefix in the metadata, under `general.architecture`. Some files leave a few keys out and expect you to know the default.

What you *do* with the numbers differs more. Qwen3 has a normalization step inside attention that Llama doesn't, for example, and models also differ in their tokenizers and chat formats.

Other sizes of Qwen3 are much closer to home. If your program takes these values from the file and never assumes them, you'll have a good chance with those. The checks in this course only fit this one file.
--- outcome
`llm config <model>` prints ten lines, a label and a value each, in this order: `layers`, `dim`, `hidden`, `heads`, `kv_heads`, `head_dim`, `vocab`, `rope_base`, `norm_eps`, `parameters`.
--- hints
- For vocab, look back at "fastest first" in the last lesson. One dimension is the length of a row, and you already have that number under another name in the table.
- A tensor's element count is the product of its dimensions. The total passes 500 million, so mind your integer types if you extend this to a bigger model.
--- after
Those nine numbers describe the architecture completely. A model with a hundred times the parameters has the same list with bigger values.

=== half | A 16-bit float | file
--- goal
Turn 16 bits into the number they stand for. The next lesson needs this to read the weights.
--- body
Your CPU does arithmetic in 32-bit floats. Model files use smaller ones, and C++17 has no type for them, so you decode the bits yourself.

### The three fields

A half-precision float packs three fields into 16 bits:

{{half}}

### The three cases

With sign `s`, exponent `e` (5 bits) and mantissa `m` (10 bits), the value is:

- ordinary numbers: `(-1)^s × 2^(e − 15) × (1 + m/1024)`
- when `e` is 0: `(-1)^s × 2^(−14) × (m/1024)`. There is no leading 1. These are zero and the very small "subnormal" numbers.
- when `e` is 31: infinity if `m` is 0, otherwise not-a-number

Click bits above until it makes sense. Try to build 0.1 and see how close you get.
--- more Why subtract 15 from the exponent?
The exponent has to reach both ways: large numbers need a positive power of two, small ones a negative. Five bits can hold 0 to 31, so the format stores the power plus 15 and you take the 15 off again.

It could have used a sign bit for the exponent. But stored this way, a bigger positive number always has a bigger bit pattern, so hardware can compare two of them as if they were plain integers.
--- more Is this the only 16-bit float?
No. The other common one is **bfloat16**, and it's simply the top half of a 32-bit float: 8 bits of exponent and only 7 of mantissa. It can go as high as a normal float can, but it's coarser.

Large models are usually trained in bfloat16, because in training, running out of range does more damage than rounding does. Decoding one needs no cases at all: put 16 zero bits after it, and it's a 32-bit float.
--- outcome
`llm half <hex> <hex> ...` takes 16-bit patterns written in hex, like `3c00`, and prints each value on its own line with default formatting. There is no model argument this time.
--- example
```
$ llm half 3800 bc00 4900
0.5
-1
10
```

Take `4900` by hand. In binary it's `0 10010 0100000000`, so `s` is 0, `e` is 18 and `m` is 256. That gives 2^(18 − 15) × (1 + 256/1024) = 8 × 1.25 = 10.
--- hints
- Do the three cases separately and get the ordinary one right first.
- `<cmath>` can multiply by a power of two directly.
--- after
The largest half is 65,504, and between 1 and 2 there are only 1,024 steps. It turns out neural networks barely mind. They care much more about how many numbers they have than about how precise each one is.

=== row | Undo the squeeze | file
--- goal
Read one row of weights from the file and turn it back into ordinary floats. After this you can load the whole model.
--- body
### How the weights are packed

Most tensors here are stored as **Q8_0**, the simplest form of *quantization*. Take 32 weights in a row, find one scale that fits them all, and store each weight as a signed 8-bit integer:

| Bytes | Content |
|---|---|
| 0 to 1 | the scale, a half float |
| 2 to 33 | 32 signed 8-bit integers |

`weight[i] = scale × integer[i]`

So 32 weights take 34 bytes, not 128. Blocks follow each other with no gaps. Every row length in this model is a multiple of 32.

This is the first block of the tensor `token_embd.weight`, live from your file:

{{q8}}

### Not everything is packed

The small tensors, the norms, are plain 32-bit floats. Your loader needs to handle both.

### Finding a row

Rows are the runs along the first dimension from "List the tensors", counted from 0 in the order they sit in the file. A tensor with two dimensions has many. The norms have a single dimension, so all they have is row 0. Nothing in this file has more than two.
--- more Why quantize at all?
Mostly to make the model smaller, and that usually makes it faster too. This model would take:

| Stored as | Size |
|---|---|
| 32-bit float | about 2.4 GB |
| 16-bit float | about 1.2 GB |
| Q8_0 | 0.64 GB |

**Why smaller can mean faster.** Producing one token takes nearly every weight in the model. On most computers the slow part is moving those bytes from memory to the processor, not the arithmetic. For big models, size also decides whether they fit on your machine at all.

**Why it doesn't ruin the model.** Each result adds up a thousand or more products, and small rounding errors in both directions largely cancel. At 8 bits the loss is usually hard to notice. People go down to 4 bits and below, where it slowly starts to show.

Your program will turn the weights back into 32-bit floats, so you get the small file but not the smaller memory or the speed. Fast engines do the arithmetic on the small integers directly.
--- more Why one scale for every 32 weights?
The scale has to suit the largest weight in its group, because that one must still fit in 8 bits. With a single scale for a whole tensor, one unusually big weight would force coarse steps on millions of others. In groups of 32, it only spoils things for its 31 neighbours.

Smaller groups would be more accurate still, but every group pays 16 bits for its scale. At 32 that comes to half a bit per weight, so Q8_0 really costs 8.5 bits, not 8.
--- outcome
`llm row <model> <tensor> <r>` prints a summary of row `r` of that tensor as 32-bit floats, on one line:

```
row <count> <x0> <x1> <x2> <x3> <last> <length>
```

`count` is how many numbers there are, then come the first four and the last one. `length` is the Euclidean length of the whole vector, `sqrt(x0² + x1² + ...)`.

**You'll use this same summary line, with a different label, for most of the course.** It is short to print and very hard to get right by accident.
--- example
```
$ llm row $MODEL blk.5.ffn_down.weight 2
row 3072 -0.0260053 -0.0674014 -0.0159216 -0.0079608 -0.0693393 1.43218
```

So the row has 3072 numbers. The first four and the last follow, and then the length of the whole vector.
--- hints
- Work out where one row starts: data section, plus the tensor's offset, plus the bytes in all the rows before it. How many bytes is one row of 1,024 weights?
- Loading one row at a time keeps this command instant. Loading a whole tensor is the same job with more rows.
--- after
That is the entire file format, done. You can now pull any of 596 million numbers out of a binary blob, with nothing but the standard library. Save this feeling. Next you'll find out what the words are.
