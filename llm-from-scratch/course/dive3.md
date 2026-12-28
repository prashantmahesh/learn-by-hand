# Dive 3 | The transformer | Every operation, one at a time

=== embed | A token becomes a vector | embed
--- goal
Look up the vector that stands for a token. It's the first step inside the model itself.
--- body
Here the arithmetic starts. The first step is a table lookup.

The tensor `token_embd.weight` has 151,936 rows of 1,024 numbers. Token 9707, `Hello`, *is* row 9707. That's all an embedding is.

### What the numbers mean

No single number in the row means anything you could name. What matters is direction: during training, tokens used in similar ways drifted toward similar directions.

### What happens to the vector

From here to the end of the model, every token is carried by a vector of this same size, 1,024. Each layer reads the vector and adds something to it. People call this the **residual stream**, and it helps to picture it as a conveyor belt.
--- more Do similar words really point the same way?
You can measure it. Compare two rows by the cosine of the angle between them: 1 is the same direction, 0 is unrelated. In this very file:

| Token | Some of its closest neighbours |
|---|---|
| ` Monday` | ` Tuesday` 0.78, ` Wednesday` 0.75, ` Thursday` 0.75 |
| ` seven` | `七` 0.76, ` eight` 0.72, ` six` 0.70 |
| ` piano` | `钢琴` 0.64, ` guitar` 0.46, ` violin` 0.43 |
| ` Paris` | `巴黎` 0.71, ` France` 0.46, ` London` 0.45 |

The Chinese entries mean seven, piano and Paris. Nobody gave the model a dictionary. Those words turned up in similar company, and that was enough. Two tokens picked at random score about 0.1.
--- outcome
`llm embed <model> <id>` prints the summary line for that token's vector, with the label `embed`.
--- example
```
$ llm embed $MODEL 8251
embed 1024 -0.00490689 -0.0521915 -0.0147207 0.0138285 0.016784 0.868051
```

Token 8251 is ` cat`.
--- hints
- You've already written this.
--- after
You did this in lesson 7 without knowing what it was for.

=== project | Matrix times vector | embed
--- goal
Multiply a matrix by a vector. Nearly every later lesson uses this one operation.
--- body
Nearly all of the work a language model does is one operation: a matrix times a vector.

`y[r] = sum over c of M[r][c] × x[c]`

Each output number is the dot product of one row with the input. A useful way to read it: every row is a *question*, a pattern in 1,024 dimensions, and the output says how strongly the input matches each one.

### A small example

A matrix with two rows, times a vector:

```
row 0:  1  2  3         x:  1  0  2
row 1:  4  5  6

y[0] = 1×1 + 2×0 + 3×2 = 7
y[1] = 4×1 + 5×0 + 6×2 = 16
```

Three numbers go in, and one comes out for each row.

### Your first matrix

Your first matrix is the tensor `blk.0.attn_q.weight`, listed as `1024 2048`. That's 2,048 rows of 1,024 numbers, which a maths book would call 2048 × 1024. The file's order reads nicely as "takes 1,024, gives 2,048". The small example above would be listed as `3 2`.

### Don't worry about speed

Clarity beats speed here. The checker compiles with `-O3` and gives the compiler permission to reorder sums, so a plain loop will be turned into vector instructions for you.
--- outcome
`llm project <model> <id>` takes the embedding of that token, multiplies it by `blk.0.attn_q.weight`, and prints the summary line with the label `project`.
--- example
```
$ llm project $MODEL 8251
project 2048 0.0160858 0.00494078 0.0206722 -0.00404053 0.0390521 1.33378
```
--- hints
- Try the small example first, with the matrix typed in by hand. It's easier to debug than 2 million weights.
- Your weights are one long array. If rows sit one after another, where does row `r` begin?
--- after
One token through the whole model takes about 596 million multiplications, and this loop does nearly all of them. When you read that a GPU is "good at AI", this is the thing it's good at.

=== norm | RMSNorm | norm
--- goal
Rescale a vector to a standard size. The model does this before each major step.
--- body
Numbers passing through 28 layers tend to blow up or fade away. So each major step works on a copy of the vector, rescaled to a standard size.

### The formula

`rms = sqrt(mean of x[i]² + eps)`

`y[i] = x[i] / rms × gain[i]`

`gain` is a tensor from the file: a learned vector of 1,024 numbers, one for each entry of `x`. After dividing, a typical entry is around 1 in size. The gain then lets the model turn individual channels up or down.

`eps` is a setting from the metadata, the `norm_eps` you printed in "The shape of the model". It's a millionth. Its only job is to stop you dividing by zero.

### A small example

Take `x = 3, 4` and leave out `eps`. The mean of the squares is (9 + 16) / 2 = 12.5, so `rms` is 3.536. With a gain of `1, 2` you get `0.849, 2.263`.

### Which gain to use

Block 0's first norm uses the tensor `blk.0.attn_norm.weight`.
--- more Why normalize before each step, and not after?
The first transformers did it after, on the main vector itself. That worked for a few layers, but deep stacks were touchy to train and needed a careful slow start.

Moving the norm to the input of each step leaves the main vector alone, so there's a clean path from the first layer to the last. Nearly all large models do it this way now. You'll see that path in the lesson on the whole block.
--- outcome
`llm norm <model> <id>` takes the token's embedding, applies the norm with `blk.0.attn_norm.weight`, and prints the summary line with the label `norm`.
--- example
```
$ llm norm $MODEL 8251
norm 1024 -0.0245376 -1.3594 -0.319871 0.370134 0.0960067 6.25668
```
--- hints
- You'll use this same operation on vectors of 1,024 and of 128, with different gains. Let the length be a parameter.
--- after
The older LayerNorm also subtracts the mean first. Someone tried leaving that out, nothing got worse, and it was cheaper. A surprising amount of progress in this field is finding out what you can delete.

=== softmax | Scores into shares | attention
--- goal
Turn a list of scores into shares that add up to 1. The model uses this to decide where to look and which word to pick.
--- body
Softmax takes any list of numbers and turns it into positive shares that add up to 1:

`p[i] = exp(x[i]) / sum over j of exp(x[j])`

### What it does to the scores

Bigger scores get bigger shares, and exponentially so. A lead of 1 is worth a factor of 2.7. A lead of 10 is worth 22,000.

{{softmax}}

You'll use it in two places: inside attention, to decide where to look, and at the very end, to choose a word.

### A trap

There's a trap. `exp` of a 32-bit float overflows a little above 88, and scores do get big. But look at the formula: adding the same constant to every `x` changes nothing. That gives you a way out.
--- more Why exponentials? Why not just divide by the sum?
Scores can be negative, and then dividing by the sum breaks: shares could come out negative, or the sum could be zero. `exp` turns any number into a positive one and keeps the order.

It also gives the scores a simple meaning. The ratio between two shares depends only on the *difference* between their scores, whatever else is in the list. So a layer can make something a fixed number of times more likely just by adding to its score.

The name says what it does: a softened version of "take the maximum". Multiply all the scores by a large number and it becomes exactly that.
--- outcome
`llm softmax <x> <x> ...` prints the resulting shares, one per line. There is no model argument. It has to survive inputs like 1000 and −1000.
--- example
```
$ llm softmax 0 1
0.268941
0.731059
```

By hand: `exp(0)` is 1 and `exp(1)` is 2.718. They add up to 3.718, and 1 / 3.718 = 0.269.
--- hints
- Which constant could you subtract to be sure that no exponent is ever above zero, and that at least one is exactly zero?
--- after
That trick is in every serious implementation. You'll never see it in the papers.

=== qkv | Queries, keys and values | attention
--- goal
Compute the three vectors that attention works with. Attention itself comes two lessons from now.
--- body
**Attention** is how tokens share information. Each token takes its normalized vector, the one from "RMSNorm", and makes three things from it:

- a **query**: what am I looking for?
- a **key**: what do I have to offer?
- a **value**: what I'll hand over if you pick me

### Three matrices

Each of the three is a product: the normalized vector times a matrix of its own. In block 0 the matrices are the tensors `blk.0.attn_q.weight`, `blk.0.attn_k.weight` and `blk.0.attn_v.weight`.

### Cutting into heads

Each product is then cut into **heads** of 128 numbers. A head is an independent little search, free to specialize. The query has 2,048 numbers, so it makes 16 heads. The key and the value have 1,024 each, so they make 8 heads each. Pairs of query heads will share a key/value head. That's called *grouped-query attention*, and it halves the memory needed later.

### A second norm, for queries and keys

Before they're used, each query head and each key head gets an RMSNorm of its own, over its 128 numbers. The gains are in the tensors `blk.0.attn_q_norm.weight` and `blk.0.attn_k_norm.weight`. All the heads share the same 128 gains. Value heads stay as they are.

Not every model has this step. Qwen3's authors added it to keep the scores in a sane range, which makes training more stable.

### All together

So, for block 0:

`embedding → attn_norm → multiply by the q, k and v matrices → cut each product into heads → norm each q and k head`
--- more Why separate queries and keys?
Because looking isn't symmetric. In "the cat sat because it was tired", the word "it" needs to find "cat", but "cat" has no special need of "it". If one vector did both jobs, the score of A looking at B would always equal the score of B looking at A.

The value is separate for a similar reason. What makes a token easy to find is not the same as what's worth passing on. A library works that way too: you search by title, but the title isn't what you came for.
--- more How do I find the step that goes wrong?
Print a vector after each step for token 8251, the one in the example below, and compare. The first row that differs is where to look.

| After this step | Count | First two numbers | Length |
|---|---|---|---|
| the embedding | 1024 | -0.00490689 -0.0521915 | 0.868051 |
| `attn_norm` | 1024 | -0.0245376 -1.3594 | 6.25668 |
| the product for `q` | 2048 | 0.154721 0.11917 | 15.0238 |
| the product for `k` | 1024 | 0.317974 0.0697014 | 11.3485 |
| the product for `v` | 1024 | 0.0616569 -0.0514124 | 5.19173 |
| head 0 of `q`, before its norm | 128 | 0.154721 0.11917 | 2.99816 |
| head 0 of `k`, before its norm | 128 | 0.317974 0.0697014 | 3.10396 |

After the norms, head 0 is in the example. For the other heads, compare the last ones: head 15 of `q` has length 24.5257, and head 7 of `k` has length 209.997.
--- outcome
`llm qkv <model> <id>` prints three summary lines, labelled `q`, `k` and `v`. Each shows **head 0** only, so each has a count of 128. `q` and `k` are shown after their norms.
--- example
```
$ llm qkv $MODEL 8251
q 128 2.64554 0.5586 -0.522693 -0.501677 0.839312 18.9288
k 128 1.50306 0.591472 -0.109173 -0.322111 0.812879 239.603
v 128 0.0616569 -0.0514124 -0.0860922 0.184549 0.0192307 1.99175
```
--- hints
- A crash before anything prints? Check that every tensor name you use is in the output of `llm tensors`. With a C++ `map`, `[]` doesn't complain about a name it doesn't know. It quietly adds an empty entry and hands you that.
- Cutting into heads doesn't need to move any data. Head `h` is just 128 numbers starting somewhere.
--- after
Nothing in the training told the model what a query is. The names are ours. All it had was three matrices and a goal, and searching turned out to be useful.

=== rope | Where am I? | attention
--- goal
Mark each query and key with its position in the text, by rotating it.
--- body
So far, "dog bites man" and "man bites dog" would look the same. Nothing says who came first.

### Pairs and angles

This model encodes position by **rotation**, a method called RoPE. Take a head's 128 numbers and pair them up: number `i` with number `i + 64`. Treat each pair as a point on a plane, and turn it by an angle that depends on the token's position:

`angle(i) = pos × base^(−2i / 128)` for `i` from 0 to 63

`a' = a·cos − b·sin`

`b' = a·sin + b·cos`

Here `a` is number `i`, `b` is number `i + 64`, and `base` is a setting from the metadata, the `rope_base` you printed in "The shape of the model". It's one million.

For example, at position 1 the angle for pair 0 is 1 radian. A pair holding `1, 0` becomes `0.540, 0.841`, the cosine and sine of 1.

Pair 0 turns by one full radian per token. Pair 63 barely moves over a whole book. Together they work like the hands of a clock: fast hands for fine position, slow hands for coarse.

{{rope}}

### Why rotate?

The next step compares queries with keys by dot product. If you turn two vectors by different angles, their dot product depends only on the *difference* between the angles. So attention automatically sees "three tokens ago", no matter where in the text you are.

Queries and keys are rotated, in every head. Values are not.
--- more Why not simply add the position to the vector?
The first transformers did just that: they added a pattern for position 0, 1, 2 and so on to each token's vector at the start. It works, but position and meaning then share the same 1,024 numbers, and the model has to learn for itself that 7 and 10 are as far apart as 107 and 110.

Rotation gives it that distance for free. It also touches only the queries and keys, where position matters, and leaves the main vector clean.
--- more Can the model read text longer than it was trained on?
Not well, by default. At distances it never saw in training, the slow hands of the clock reach angles it has never met, and quality falls off. Your file's metadata gives the limit it was built for: `qwen3.context_length` is 40,960 tokens.

A popular fix is to change the rotation speeds so that a longer text covers the same range of angles, often with a little extra training. That's part of how some models are stretched to very long inputs.
--- outcome
`llm rope <model> <id> <pos>` does everything from the last lesson, then rotates as if the token were at position `pos`. It prints summary lines `q` and `k` for head 0.
--- example
```
$ llm rope $MODEL 8251 3
q 128 -2.52145 -0.376284 0.645312 1.21035 0.839311 18.9288
k 128 -1.60177 -1.8662 5.5257 0.936576 0.812881 239.603
```

Compare the lengths, the last number on each line, with the example in the previous lesson. They haven't changed.
--- hints
- A rotation never changes a vector's length. Compare your last number with the previous lesson's.
- Position 0 should change nothing at all.
--- after
The other common convention pairs neighbours: 0 with 1, 2 with 3. Both work, as long as you match the one used in training. Mixing them up gives a model that sounds drunk rather than broken, which is a miserable thing to debug.

=== attn | Attention | attention
--- goal
Let each token gather information from the ones before it. This is the heart of the model.
--- body
### For one head

Time to put it together. For each query head `h`, at position `t`, look back at every position `s` from 0 to `t`. Here `q` and `k` are the normalized and rotated heads from the last lesson, and `v` is the plain value head:

`score[s] = dot(q[t], k[s]) / sqrt(128)`

`weight = softmax(score)`, over all the `s` from 0 to `t`

`out = sum over s of weight[s] × v[s]`

A token may look at itself and at the past, never at the future. This is what makes the model a *predictor*: during training, seeing the next word would be cheating.

### Which heads go together

Remember the sharing: query heads 0 and 1 use key/value head 0, heads 2 and 3 use head 1, and so on.

### Joining the heads

At each position, every query head gives 128 numbers. Lay the 16 results end to end to get 2,048 numbers, and multiply by the tensor `blk.0.attn_output.weight` to get back to 1,024.

### See it

These are real weights from this model. Pick a layer and a head, and hover over a word to see where it looks:

{{attention}}
--- more Why divide by √128?
A dot product of two 128-number vectors adds up 128 products. If each is random with a typical size of about 1, the sum typically lands around √128, or 11. You saw what softmax does with a lead of 10: one token takes practically everything, and the rest get nothing.

Dividing brings the scores back to a size of about 1, so attention starts out spread over many tokens. It can still learn to focus sharply, but it isn't forced to. This matters most in training, where a softmax that is already certain has almost nothing to learn from.
--- more How do I find the step that goes wrong?
Print the numbers in between for the text in the example below, `40 1075 15243`. These are for head 0 at the last position, 2, looking back at positions 0, 1 and 2. The first row that differs is where to look.

| Step | Numbers |
|---|---|
| `q` at position 2, rotated: first two numbers | -0.244677 0.319463 |
| `k` at position 1, rotated: first two numbers | 0.418628 0.0730964 |
| the three dot products | 84.2368 67.5431 59.1293 |
| the three scores, after dividing | 7.44555 5.97002 5.22634 |
| the three weights | 0.747745 0.170978 0.0812762 |
| what head 0 gives: first two numbers | 0.0597026 -0.0520666 |
| all 16 heads end to end: count, last number, length | 2048 -0.194592 6.32782 |

If the weights are right and the `attn` line isn't, the mistake comes after the softmax, or in another head.
--- outcome
`llm attn <model> <id> <id> ...` treats the ids as a text, the first at position 0. Each goes through block 0's `attn_norm` and then attention. Print:

- one line for each position `t`: the word `weights`, then **head 0's** `t + 1` weights
- then the summary line, labelled `attn`, for the output vector at the **last** position

This is the output of attention alone. Nothing is added back yet.
--- example
```
$ llm attn $MODEL 40 1075 15243
weights 1
weights 0.795168 0.204832
weights 0.747745 0.170978 0.0812762
attn 1024 -0.221294 0.448468 -0.0383905 -0.344345 -0.21963 7.14721
```

The ids are `I like tea`. Each line of weights adds up to 1, and has one more number than the line before.
--- hints
- Start with a single token. It can only look at itself, so its weight has to be 1.
- Do one head at one position correctly, then put loops around it.
- You need `q`, `k` and `v` for every position before you can finish the last one.
--- after
That is the "attention" in "Attention Is All You Need". It's a soft dictionary lookup: compare a query with some keys, and blend the values. In the picture above, try layer 6, head 1, and look at what the word "it" attends to. Nobody programmed that.

=== mlp | The MLP | mlp
--- goal
Run the other half of a block, which works on each token by itself.
--- body
Attention moves information *between* tokens. The other half of a block works on each token *alone*. It's where a lot of what the model knows seems to be stored.

### The formula

It widens the vector to 3,072 numbers, does something nonlinear, and narrows it again:

`out = down × ( silu(gate × x) ⊙ (up × x) )`

Here `x` is the vector after its norm.

`gate`, `up` and `down` are matrices, each a tensor (`blk.0.ffn_gate.weight`, `blk.0.ffn_up.weight` and `blk.0.ffn_down.weight` in block 0). ⊙ multiplies two vectors entry by entry, and

`silu(z) = z / (1 + exp(−z))`

For example, `silu(2)` is 1.762 and `silu(−2)` is −0.238.

SiLU is close to 0 for negative inputs and close to `z` for positive ones, with a smooth dip in between. So the gate branch decides how far to open each of 3,072 taps, and the up branch is what flows through them.

### Why the curve matters

The nonlinearity is essential. Without it, all 28 layers would collapse into a single matrix.
--- more Is this really where the facts are?
Partly, as far as anyone can tell. One way to read the three matrices: each of the 3,072 channels watches for a pattern in the vector, and when it sees it, adds something to the output. That makes a big table of "if this, then that". Researchers have edited single facts in a model, such as which city a landmark is in, by changing the weights of a few MLPs.

But it isn't tidy. Most channels respond to several unrelated things, and a fact is usually spread over many of them.
--- outcome
`llm mlp <model> <id>` takes the token's embedding, applies the norm with the tensor `blk.0.ffn_norm.weight` (not the gain attention used), runs block 0's MLP, and prints the summary line with the label `mlp`.
--- example
```
$ llm mlp $MODEL 8251
mlp 1024 -0.0868938 0.0999121 -0.104487 -0.519246 -0.488766 7.59672
```
--- hints
- Three matrix multiplications and one short loop.
--- after
Three fifths of each block's weights are in these three matrices. In the large mixture-of-experts models, this is the part that gets multiplied: many MLPs, with a small router that picks a few for each token.

=== block | One whole block | block
--- goal
Join attention and the MLP into one complete block.
--- body
A block is the two halves with their norms, joined by one very important idea: **add, don't replace**.

`h = x + attention(attn_norm(x))`

`y = h + mlp(ffn_norm(h))`

### Why add?

The original `x` always gets through. Each half only writes a correction onto the belt. Because of this, a signal can pass through 28 layers without being garbled, and so could the training signal coming back the other way.

Notice that the norm only affects what each half *reads*. What gets carried forward is never normalized.
--- more Where does "add, don't replace" come from?
From image recognition. By 2015, people had found that stacking more layers could make a network *worse*, even on its own training data. The extra layers couldn't so much as learn to pass their input through unchanged.

The fix was to add each layer's input to its output. Doing nothing then takes no effort, because the layer only has to output zero. That design, ResNet, went to 152 layers and won the main competition that year. Nearly every deep network since has used the idea, including this one, 28 blocks and all.
--- outcome
`llm block <model> <id> <id> ...` runs the tokens through all of block 0 and prints the summary line for the **last** position, with the label `block`.
--- example
```
$ llm block $MODEL 40 1075 15243
block 1024 -0.394833 0.605697 0.276603 -0.758274 -0.153509 9.36948
```

The ids are `I like tea`.
--- hints
- Every position has to go through attention. Only the last one's result gets printed.
--- after
You now have the entire transformer block. The rest is a `for` loop. Really.

=== hidden | All 28 | block
--- goal
Run the text through all 28 blocks.
--- body
Run the tokens through block 0, feed the result to block 1, and keep going to block 27. Each block has the same structure and its own weights.

### After the last block

After the last block, apply one final RMSNorm, using the tensor `output_norm.weight`.

### Memory

This is the first time you'll want the whole model in memory. As 32-bit floats it takes 2.4 GB. Load each tensor once and keep it.
--- more How do I find the block that goes wrong?
Print the length of the last token's vector after every block. For `40 1075 15243`, the text `I like tea`, it goes like this:

| After block | Length |
|---|---|
| 0 | 9.369 |
| 1 | 12.06 |
| 2 | 13.66 |
| 3 | 16.33 |
| 10 | 43.71 |
| 20 | 199.7 |
| 27 | 469.4 |

These are from before the final norm. The first row that differs is where to look. If block 0 matches and block 1 doesn't, the arithmetic is probably fine, and something is different between blocks that your code treats as the same.
--- more Why 28 layers?
Nobody can derive it. People train small models of different shapes, see which does best for the same amount of computing, and scale that up. More layers mean more steps of processing, one after another. Wider vectors mean more can be carried at each step, and can be computed in parallel.

Qwen3-1.7B, the next size up, also has 28 layers and is simply twice as wide. The largest plain version, with 32 billion parameters, has 64.
--- outcome
`llm hidden <model> <id> <id> ...` prints the summary line for the **last** position after all 28 blocks and the final norm, with the label `hidden`.
--- example
```
$ llm hidden $MODEL 40 1075 15243
hidden 1024 3.50786 -11.5736 -1.01217 15.4128 -2.255 105.302
```

The ids are `I like tea`.
--- hints
- If one token works and five don't, the problem is in how positions see each other.
- If block 0 passes and this doesn't, look for a `blk.0` that ought to have been a variable.
- If it's painfully slow, check whether you're copying matrices when you pass them around.
--- after
Every tensor in the file has now been used. This vector of 1,024 numbers holds everything the model has concluded about what comes next. One step left to read it.

=== logits | The next word | logits
--- goal
Turn the model's final vector into a guess at the next word.
--- body
How do you turn 1,024 numbers into a word? Ask every token in the vocabulary how well it matches.

### The same table again

The matrix for this is one you already have. Multiply the **embedding table**, the tensor `token_embd.weight`, by the final vector from the last lesson, and you get 151,936 scores called **logits**, one for each token. The same table that turned tokens into vectors turns a vector back into tokens. That's called *weight tying*.

The highest score is the model's best guess at the next token.

### Halfway through

You can also try this on the belt halfway through, after only some of the layers. This shows what the model "would have said" at each depth:

{{lens}}
--- more Why use the same table twice?
To save weights. The table has 151,936 × 1,024 entries, or 156 million, and that is already a quarter of this model. A second one would add another quarter.

It also makes sense: if a direction means "Paris" on the way in, it may as well mean "Paris" on the way out. Larger models often have a separate output table, because there it's a small part of the total and the freedom helps a little.
--- outcome
`llm logits <model> <id> <id> ...` prints the five highest-scoring next tokens, best first, one per line:

```
<id> <score> <text of the token>
```
--- example
```
$ llm logits $MODEL 785 12884 374
6303 15.9814  blue
264 15.7024  a
2797 14.9483  clear
279 14.3476  the
2480 14.2698  full
```

The ids are `The sky is`.
--- hints
- Only the last position matters here. The others would predict words you already have.
- You need the top five of 151,936. `<algorithm>` has something that doesn't sort the rest.
--- after
**Paris.** You opened a binary file, and your own loops worked out the capital of France. Go for a walk. You've earned it.
