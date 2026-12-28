# Dive 4 | Make it talk | From one word to a conversation

=== generate | One word after another | sample
--- goal
Make the model write, one token at a time.
--- body
A language model does exactly one thing: given some tokens, it scores every candidate for the next one. Writing is that, in a loop.

### The loop

1. Encode the prompt.
2. Get the logits, and take the highest.
3. Append that token, and go back to 2.

### When to stop

Always taking the top token is called **greedy** decoding. There are two reasons to stop: you've written as many tokens as were asked for, or the model produced `<|im_end|>` or `<|endoftext|>`, which means it considers itself finished.

This will be slow, and slower with every word. That's expected. The next two lessons fix it.
--- more Why does it sometimes repeat itself?
Greedy decoding always takes the likeliest token, and text that has just repeated is likely to repeat again. Attention is good at noticing "the last time I saw this word, that one followed" and copying it. Each round makes the pattern stronger, and with no randomness there's nothing to knock it out of the loop.

Small models do it more. The lesson on sampling is one cure.
--- more Could it write several tokens at once?
Not directly, because each token depends on the one before. But there's a neat trick called **speculative decoding**. A small, fast model guesses the next few tokens, and the big one checks all the guesses in a single pass, which is cheaper than producing them one at a time. It keeps the guesses up to the first one it disagrees with. Done properly, the text is as good as if the big model had written every word.
--- outcome
`llm generate <model> <n> <prompt>` prints the prompt, immediately followed by up to `n` greedily chosen tokens, then a newline. An end token stops it and isn't printed.

Print each token as it arrives and flush the stream. Watching it think is half the pleasure. Try it in the Console.
--- example
```
$ llm generate $MODEL 6 "Two plus two is"
Two plus two is two. So, if I
```

The prompt comes first, then the six tokens the model added.
--- hints
- Everything you need exists already. This is a loop around your last command.
--- after
It writes! Slowly, but look at what's happening: 596 million multiplications for each token, and for now you're redoing them for every earlier token too, every single time.

=== step | One token at a time | sample
--- goal
Run attention one token at a time, by remembering what you've already computed. The next lesson uses this to make writing fast.
--- body
Your loop runs the *whole* text through the model for each new word. But look at what attention needs from earlier tokens: only their **keys** and **values**. Those never change, because a token can't see the future, so nothing that comes later can affect it.

### The KV cache

So keep them. This is the **KV cache**: the keys and values of every token so far. It starts empty. Then each token goes through attention on its own:

- compute its `q`, `k` and `v`, with `q` and `k` rotated for its own position
- add its `k` and `v` to the cache
- let its `q` look at everything in the cache, itself included

Earlier queries aren't needed again. Each one was used once, by its own token.

### What changes in shape

| What | The whole text at once | One token at a time |
|---|---|---|
| Goes in | a vector for every token | one vector, and the cache |
| Queries | one set per token | one set |
| Keys and values | computed for every token | computed for one, the rest are in the cache |
| Comes out | a vector for every token | one vector |

### Start with one block

This lesson only uses the attention of block 0, the same as `llm attn`. That keeps it easy to check: the line printed for each token has to match the last line of `llm attn` for the text up to that token.
--- outcome
`llm step <model> <id> <id> ...` feeds the ids through block 0's `attn_norm` and attention **one at a time**, in order. After each one it prints the summary line, labelled `attn`, of that token's output vector.
--- example
```
$ llm step $MODEL 40 1075 15243
attn 1024 -0.0669394 -0.176546 -0.315378 -0.161827 -0.11873 5.8975
attn 1024 -0.97389 0.168086 -0.399647 -0.143297 -0.136328 5.77531
attn 1024 -0.221294 0.448468 -0.0383905 -0.344345 -0.21963 7.14721
```

The ids are `I like tea`. The last line is the same as the last line in the example of "Attention", because that token saw the same three keys and values.
--- hints
- The first line comes out right even if the cache doesn't work, because the first token only has itself to look at. The second line is the real test.
- Where does the position of a new token come from? The cache knows.
- If the second line is wrong, compare it with `llm attn` for the same two ids. Then print the weights in both and see which one differs first.
--- after
You now have two ways to compute the same thing. The slow one that sees the whole text is worth keeping for a while: whenever the fast one looks wrong, it tells you what the answer should be.

=== cache | Stop repeating yourself | sample
--- goal
Make writing fast, by giving every block a cache.
--- body
"One token at a time" ran a single block. Now do the same for the whole model: one token goes in, passes through all 28 blocks, and logits come out.

### One cache per block

Each block computes keys and values from its own input, with its own matrices. So each block needs a cache of its own. The MLP and the norms look at one token only, so they have nothing to remember.

### Two phases

- **The prompt**: feed its tokens in, one after the other. Only the logits after the last one matter.
- **Writing**: pick a token, print it, feed it in, and pick again.

The results are the same as before. But each new word now costs one token's trip through the model, not a trip for the whole text.
--- more How big does this get?
For this model, 28 layers × 2 × 1,024 numbers is 57,344 per token, or about 229 KB as 32-bit floats. A 1,000-token chat takes 229 MB. The full 40,960 tokens this model allows would take more than 9 GB, several times the size of the model.

That's why real engines store it in 16 bits or fewer, and why so much research goes into shrinking it. It's also part of why long conversations cost more to serve.
--- outcome
`llm generate` gives exactly the same text as before. The checker also times it: writing 33 tokens must take less than 5 times as long as writing 1, after a 35-token prompt. With a cache it takes about 2 times as long. Without one, it's more than 20.
--- hints
- Every token of the text goes in exactly once, at its own position. Print the position of each token as it goes in: 0, 1, 2 and so on, with no gaps and no repeats.
- If the first new word is right and the next ones are wrong, look at the step from the prompt to the writing.
- All the earlier commands should still pass. "Check everything so far" will tell you.
--- after
Now you know what a "context window" costs. Each token you keep takes 28 layers × 2 × 1,024 numbers. The memory that fills up when you serve a large model is this, and it's the reason the key/value heads were halved.

=== sample | Rolling the dice | sample
--- goal
Pick the next token with some controlled chance, not always the top one.
--- body
Greedy text is safe and dull, and it tends to fall into loops. For something livelier, turn the model's scores, its logits, into probabilities and draw. Three controls keep it sensible, applied in this order.

### Three controls

1. **Temperature**: divide every score by `T`. Below 1 sharpens the odds, above 1 flattens them.
2. **Top-k**: keep only the `k` highest scores. 0 means keep them all.
3. **Top-p**: softmax what's left, go down from the most likely, and keep tokens until their total reaches `p`. The token that crosses the line is kept.

### The draw

Now draw. The kept shares add up to some `S`, no more than 1. Take a random `u` between 0 and 1, and go down from the most likely, adding up shares. Choose the first token where the running total goes **above** `u × S`.

If the temperature is 0, skip all of that and take the highest score.

{{sample}}
--- more Why cut off the unlikely ones?
Because there are so many of them. Each of the 150,000 or so poor choices may have a tiny share, but together they can add up to a few percent. Over a few hundred tokens you'd draw one sooner or later, and the model then has to carry on from its own nonsense.

Top-k uses a fixed count. Top-p adapts: when the model is sure, it may keep a single token, and when many continuations are reasonable, it keeps many.
--- more Is a bigger temperature more creative?
Up to a point. It makes unusual words more likely, but it doesn't know which unusual words are *good*. A little is lively, a lot is word salad. For facts, sums and code, people usually keep it low.
--- outcome
`llm sample <T> <k> <p> <u> <score> <score> ...` prints the index of the chosen score, counting from 0. There is no model argument. The random number is passed in, so the answer is always the same.
--- example
```
$ llm sample 1 0 0.8 0.5 1 2 3
2
```

The scores are 1, 2 and 3, with a temperature of 1, no top-k, a top-p of 0.8 and `u` = 0.5. From the most likely down:

| Index | Score | Share | Running total | Kept? |
|---|---|---|---|---|
| 2 | 3 | 0.665 | 0.665 | yes |
| 1 | 2 | 0.245 | 0.910 | yes, it crosses 0.8 |
| 0 | 1 | 0.090 | | no |

So `S` is 0.910, and `u × S` is 0.455. The first running total above that is 0.665, at index 2.
--- hints
- Sorting the *indices* by score saves you from losing track of which is which.
- Floating point sums can fall a hair short. Make sure an unlucky `u` still picks something.
--- after
That's all "temperature" is: a division. When someone says a model is being creative, there's a random number generator in the loop.

=== template | The shape of a conversation | sample
--- goal
Lay out a question the way the model saw conversations in training, so that it answers and doesn't just carry on writing.
--- body
So far you have a machine that continues documents. A chatbot is the same machine, continuing a document that looks like a chat:

```
<|im_start|>system
You are a helpful assistant.<|im_end|>
<|im_start|>user
What is 2+2?<|im_end|>
<|im_start|>assistant
```

### Every newline counts

The text stops just after `assistant` and a newline. The likeliest continuation is a helpful reply. This model was trained on a great many conversations in exactly this format, so every newline counts.

### Skipping the thinking

Qwen3 can also **think** first, writing out its reasoning between `<think>` and `</think>` before it answers. To skip this, you put words in its mouth and add an empty thought after `assistant` and its newline: `<think>`, two newlines, `</think>`, two newlines. It sees that the thinking is "done" and goes straight to the answer.
--- more What if I get the format slightly wrong?
Usually it still answers, only a bit worse, and that makes the mistake hard to find. The model has seen this exact layout a huge number of times, and a missing newline puts it on slightly unfamiliar ground.

Every family of models has its own format, which is why the file carries a template with it. Many "this model is bad" complaints have turned out to be a wrong template.
--- outcome
`llm template <model> <system> <user> <think|nothink>` prints the full prompt text exactly, then `---`, then a newline, then its token ids, one per line. If the system text is empty, leave out the whole system message. With `nothink`, include the empty thought.
--- example
```
$ llm template $MODEL "" "hey" think
<|im_start|>user
hey<|im_end|>
<|im_start|>assistant
---
151644
872
198
35561
151645
198
151644
77091
198
```
--- hints
- The prompt ends in a newline already, so `---` should land on a line of its own without your adding one.
--- after
There's no hidden channel for instructions. A system prompt is text at the top of the document, and the model follows it because in training, documents like that went that way.

=== chat | Talk to it | sample
--- goal
Put it all together, and have a conversation.
--- body
Everything meets here. Read a line, wrap it in the template, run it through the model, and sample a reply until `<|im_end|>`. Then read another line.

### Memory

**The model has no memory. The document does.** Keep the KV cache between turns, and each new message simply continues the same text. After the first turn there are three things to get right:

- the system message appears only once, at the start
- the `<|im_end|>` that ended the reply has to be in the cache too, as part of the document
- in the format, a newline follows `<|im_end|>`, so the next turn has to begin with one

### Settings

Good settings from the model's authors: temperature 0.7, top-k 20, top-p 0.8 without thinking; 0.6, 20 and 0.95 with.

### A simplification

One honest simplification: the official template drops old thoughts from the history. Keeping them, as we do here, is simpler, and works fine for a chat.
--- more What if the conversation gets too long?
At some point it passes the length the model was trained for, or fills your memory. Chat programs then have to forget something. The simple way is to drop the oldest messages and keep the system message. Another is to ask the model for a summary of the early part and carry on from that.

Either way, the model isn't told what went missing. That's why a long chat can lose track of something you said at the start.
--- outcome
`llm chat <model> <T> [think]` prints `> `, reads one line from standard input, prints the reply, and repeats until the input ends. The temperature `<T>` comes from the command, and top-k and top-p are the ones under "Settings". At temperature 0 the replies are always the same. Without `think`, use the empty thought. The system message is `You are a helpful assistant.`

The checker asks it questions at temperature 0, tests whether it remembers what you said, and then checks that a higher temperature gives different replies.
--- example
```
$ llm chat $MODEL 0
> My cat is called Miso.
Miso, my cat! 🐾 What's your favorite toy or activity with Miso?

> What is my cat called?
My cat is called Miso! 🐾
```

It can only answer the second question because the first message is still in its cache.
--- hints
- The first token of a reply comes from the logits after the prompt. It has to be printed, and fed back in, like all the others.
- You need real random numbers now. `<random>` has everything.
- If the second answer is nonsense, print the entire document you've fed it so far, ids and all, and read it as if you were the model.
--- after
You wrote an LLM. Not a wrapper around one, and not a call to a library: the actual thing, from the first byte to the last word. Open the Console, type `llm chat $MODEL 0.7`, and say hello to it.

=== beyond | What you know now | done
There is nothing left in the box. The program in your editor is a complete language model runtime, and the ideas in it carry over almost unchanged to models a thousand times larger.

**How it went**

{{times}}

**What the big ones do differently**

- *More of the same*: wider vectors, more heads, more layers. Your nine config numbers, larger.
- *Mixture of experts*: many MLPs in each block, and a small router that picks a few per token.
- *Cheaper attention*: ways to avoid looking at every earlier token when there are a million of them.
- *Training*: the one thing you haven't touched. Run this forward pass on real text, measure how surprised it was by the next word, and nudge every weight to make it less surprised. Then do it a few trillion times.

**Things to try in this same file**

- **Go faster.** Compute the dot products directly on the 8-bit integers. It needs a quarter of the memory. Then split the rows of a matrix over `std::thread`.
- **Look inside.** Print the logits after every layer, and watch an answer form.
- **Perform surgery.** Skip layer 14. Zero out one head. Find out which ones matter.
- **Change the voice.** Put something strange in the system message.
- **Go bigger.** Qwen3-1.7B in the same format has the same architecture. If you never hardcoded 28 or 1024, your program should run it as it is, given about 7 GB of memory to work in.
--- outcome
Nothing to check. It's yours now.
