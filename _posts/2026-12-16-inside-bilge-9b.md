---
description: "Does BİLGE-9B think in Turkish? A comparison with Qwen3-8B, from tokenization and inference costs to activation patching and steering BİLGE with a single feature."
image: /images/bilge-9b/bosphorus.jpg
---

# Exploring BİLGE-9B: From the Tokenizer to the Model’s Inner World

*This is an English translation of the [original article published in Turkish on LinkedIn](https://tr.linkedin.com/pulse/bilge-9byi-incelemek-tokenizerdan-modelin-i%C3%A7-d%C3%BCnyas%C4%B1na-baran-bing%C3%B6l-6f5lf).*

**Prompt:**

> Can you tell me a little about yourself? Sure,

**BİLGE-9B:**

> here I am: a bridge built in 1967. At first glance, this structure looks simple and functional, merely connecting two shores, but it actually carries a much deeper meaning.

We got BİLGE to do this without telling it to act like a bridge or doing any fine-tuning. All we did was add a 4,096-dimensional vector to the output of the 22nd Transformer layer.

So how did we find that vector?

In this post, we’ll take a look at BİLGE-9B, developed by TÜBİTAK BİLGEM, and compare it with Qwen3-8B, which has a very similar architecture.

We’ll start with the differences in their tokenizers and architectures, then use mechanistic interpretability techniques to explore five questions:

1. [Does BİLGE really think in Turkish?](#logit-lens)
2. [Has BİLGE internalized other Turkic languages too?](#turkic-languages)
3. [Can BİLGE separate a concept from the language it’s expressed in?](#activation-patching)
4. [Can we tease apart the patterns BİLGE has learned?](#sparse-autoencoders)
5. [Can we convince BİLGE that it’s a bridge?](#feature-steering)

## 1. Tokenizer

Every language model has a tokenizer it uses to split words into pieces.

Tokenization methods have largely settled down. Still, even when two tokenizers use essentially the same method, they can behave very differently.

Let’s look at some pseudocode to get a quick sense of how the underlying algorithm, BPE (Byte Pair Encoding), works:

```text
pieces = split the training data into initial symbols (UTF-8 bytes)
vocabulary = initial symbols
merge_rules = []

until we reach the target vocabulary size:
    pair = the most frequent pair of adjacent pieces
    new_piece = merge the pair

    replace occurrences of the pair in pieces with new_piece
    add new_piece to the vocabulary
    append the pair to merge_rules
```

As you can see, the algorithm learns the pair frequencies and merge rules from the training data.

So the distribution of the data you use to train the tokenizer directly affects how the model tokenizes text.

### Comparing the tokenizers

For starters, Qwen3’s vocabulary matrix has 151,936 rows and BİLGE’s has 144,000.

{% include anim.html
   light="/images/bilge-9b/tokenization-sentences-light.png"
   dark="/images/bilge-9b/tokenization-sentences-dark.png"
   width="1440" height="594"
   alt="How BİLGE and Qwen3 split the same two everyday Turkish sentences into tokens."
   loading="eager"
%}

We can see that BİLGE’s Turkish-focused tokenizer splits words in everyday Turkish sentences more economically, with the pieces following the structure of the words more closely.

And if we compare them at a larger scale across different domains:

{% include anim.html
   light="/images/bilge-9b/workloads-light.png"
   dark="/images/bilge-9b/workloads-dark.png"
   width="1440" height="1048"
   alt="Token counts across text types. BİLGE uses fewer tokens for Turkish prose, while the two models are close on code and JSON schemas."
%}

We see token savings of roughly 40% across Turkish texts, while token efficiency on code and JSON schemas is similar to Qwen’s.

### What do we gain from a Turkish-focused tokenizer?

What advantages does a tokenizer developed specifically for Turkish offer in terms of model performance and inference?

Let’s take a look at Çağrı Toraman’s 2024 paper, [Adapting Open-Source Generative Large Language Models for Low-Resource Languages: A Case Study for Turkish](https://aclanthology.org/2024.mrl-1.3/).

The paper explores several ways of adapting Llama-7B, trained mostly on English, to Turkish. One of them is vocabulary extension.

Llama’s original vocabulary of 32,000 tokens is combined with the vocabulary of a BPE tokenizer trained on Turkish text, bringing the total to about 60,000 tokens.

In the experiments, though, expanding the vocabulary didn’t noticeably improve the model’s performance on Turkish tasks. Perplexity actually got worse.

One possible explanation the paper gives is that there wasn’t enough training data for the model to learn the newly added tokens. Still, that’s a useful finding for us.

So what else do we gain?

In standard autoregressive generation, we produce one token per step. If we can give the same answer in 120 tokens instead of 200, that’s 80 fewer steps. That means we can finish generating the answer much faster.

Representing the same text with fewer tokens also takes up less space in the KV cache. And we make better use of our limited context window.

What does that translate to in dollars?

### Optional: Token economics as an engineering problem

In this section, we’ll use a small case study to see how tokenizer efficiency might affect infrastructure costs. If you’re more curious about what goes on inside the model, you can skip straight to [Model architecture](#2-model-architecture).

Let’s say we run an e-commerce site called “Turuncu” and use a chatbot for customer support.

**Our assumptions:**

- Both models give answers of the same quality.
- The Turkish-focused tokenizer uses 40% fewer tokens for both input and output. With the other tokenizer, we average 233 input tokens and 220 output tokens per request. With the Turkish-focused one, we use about 140 input tokens and 132 output tokens.
- A user sends an average of 3 messages per conversation. We generate one reply per message.
- We’ll look at three scales: 1,000, 10,000 and 100,000 conversations per hour. Let’s assume traffic is evenly distributed.
- On the inference side, the first token arrives within 200 ms for 99% of requests. Both models produce the same number of output tokens per second per H100 while meeting this requirement.
- An H100 costs $5 an hour to rent. We run the GPUs 24 hours a day for 30 days.

**How many H100s do we need to rent for Turuncu?**

[GPUStack](https://docs.gpustack.ai/latest/performance-lab/qwen3-8b/h100-latency/#other-benchmark-cases) tested Qwen3-8B on a single H100 using vLLM. They used 100 requests from ShareGPT.

| Max parallel requests | Requests/s | First token (p99) |
| ---: | ---: | ---: |
| 1 | 0.60 | 73.49 ms |
| 2 | 1.17 | 93.70 ms |
| 4 | 2.25 | 98.59 ms |
| 8 | 4.16 | 204.11 ms |

Let’s set our p99 time-to-first-token limit at 200 ms. In the table, the highest throughput that meets this requirement is at 4 concurrent requests. In that test a single H100 produced a total of **496.88 output tokens per second**.

The benchmark generated 22,061 tokens for 100 requests. Let’s assume an average reply at Turuncu is also 220 tokens long.

For 10,000 conversations per hour:

- 10,000 conversations × 3 replies × 220 tokens = 6,600,000 output tokens per hour
- 6,600,000 / 3,600 ≈ 1,833 tokens/s
- 1,833 / 496.88 ≈ 3.69 → **4 H100s**

**How much do we save if we use 40% fewer tokens?**

This time, let’s generate the same replies in an average of 132 tokens. We’re sending 30,000 replies an hour. A difference of 88 tokens per reply means we generate 2,640,000 fewer tokens an hour.

To isolate the effect of the tokenizer, let’s assume both models produce 496.88 output tokens/s per H100 at the same latency target.

- 10,000 conversations × 3 replies × 132 tokens = 3,960,000 output tokens per hour
- 3,960,000 / 3,600 = 1,100 tokens/s
- 1,100 / 496.88 ≈ 2.21 → **3 H100s**

At $5 an hour, we pay 30 × 24 × $5 = $3,600 a month per H100.

<div markdown="1" style="overflow-x: auto">

| Chats per hour | 220 tokens per reply | 132 tokens per reply | Monthly savings |
| ---: | ---: | ---: | ---: |
| 1,000 | 1 H100 | 1 H100 | $0 |
| 10,000 | 4 H100s | 3 H100s | $3,600 |
| 100,000 | 37 H100s | 23 H100s | $50,400 |

</div>

We generated 40% fewer tokens at all three scales. At 1,000 conversations per hour, optimizing the tokenizer for Turkish makes no difference to the number of GPUs we rent. At 100,000 conversations per hour, we rent 14 fewer H100s.

## 2. Model architecture

In terms of architecture, BİLGE-9B is almost identical to Qwen3-8B.

{% include anim.html
   light="/images/bilge-9b/architecture-light.png"
   dark="/images/bilge-9b/architecture-dark.png"
   width="1440" height="1128"
   alt="Qwen3-8B and BİLGE-9B side by side, with the vocabulary and feed-forward dimensions highlighted."
%}

Two differences stand out. The first, naturally, is the size of the embedding matrix. As we mentioned, BİLGE has 144K rows and Qwen has about 152K.

The second is a small change the BİLGEM team made to the FFN. The model first expands each token’s representation into a larger space to learn more complex features, then projects it back to its original size to match the rest of the model. BİLGEM increased the gap between those dimensions.

- Qwen: 4,096 → 12,288 (3×) → 4,096
- BİLGE: 4,096 → 14,336 (3.5×) → 4,096

Maybe they arrived at this value empirically through experiments. Or maybe, given how little else changed, they simply wanted to bring the parameter count up to 9 billion.

I’ll leave that to you and move on to the next part.

## 3. BİLGE and Qwen3: Mechanistic Interpretability

Now let’s get to the fun part and compare the two models using mechanistic interpretability techniques.

This should give us an idea of how different a model pretrained mostly on Turkish looks compared with one that went through more general multilingual pretraining.

### Question 1: Does BİLGE really think in Turkish?
{: #logit-lens}

The paper I used as a reference for this experiment was [Do Llamas Work in English? On the Latent Language of Multilingual Transformers (Wendler et al., 2024)](https://arxiv.org/abs/2402.10588).

The researchers look at which language comes to the fore in Llama-2’s intermediate layers when it answers questions in languages other than English. We’ll run a similar experiment on BİLGE and Qwen3.

Before we try to answer the question, let’s follow a token through our model.

The input sentence is split into tokens → each token goes through the embedding layer → each token is represented by a 4,096-dimensional vector → to predict the next token, these vectors pass through 36 Transformer layers in sequence → finally, the 4,096-dimensional vector for the last token is normalized by RMSNorm and goes through the lm_head layer.

BİLGE’s vocabulary contains 144,000 tokens. With a simple matrix multiplication, lm_head turns our 4,096-dimensional vector into a 144,000-dimensional one. Each value in this vector is a score for a token in the vocabulary. We call these scores **logits**.

When we pass these scores through the softmax function, we get the probability of each token being the next one.

{% include anim.html
   light="/images/bilge-9b/bilge-prediction-light.png"
   dark="/images/bilge-9b/bilge-prediction-dark.png"
   width="1440" height="1354"
   alt="From a Turkish definition to the prediction kitap (book), through tokenization, embedding, 36 successive layers, RMSNorm, the LM head and softmax."
%}

**Logit Lens**

Now let’s pay attention to one detail.

At the end of the day, every layer produces a vector of size 4,096.

So we don’t have to wait for the output of the last layer to feed our vector into lm_head.

For example, we can take the output of layer 15, skip the remaining Transformer layers and see which tokens get higher scores from lm_head.

This technique is called “Logit Lens”.

In the paper above, the authors divide the model’s computation into three stages:

{% include anim.html
   light="/images/bilge-9b/latent-language-light.png"
   dark="/images/bilge-9b/latent-language-dark.png"
   width="1440" height="274"
   alt="Early, middle and late layers correspond to input space, concept space and output space."
%}

- **Input space:** The model is still processing the input. We can’t see a meaningful answer through the Logit Lens yet.
- **Concept space:** The answer starts to take shape semantically. Interestingly, the English equivalent of the answer can get a higher probability regardless of the language of the question.
- **Output space:** The model turns the concept into its equivalent in the target language.

So our question here is simple: could BİLGE’s concept space be Turkish?

To make a comparison, we’ll follow the same procedure with both BİLGE-9B and Qwen3-8B.

Here’s the few-shot prompt we ask the model to complete:

```text
Tanım: Yılın en sıcak mevsimi. Kelime: yaz
Tanım: Ölümün zıttı. Kelime: hayat
Tanım: Gündüzün zıttı. Kelime: gece
Tanım: Bulutlardan damla damla düşen su. Kelime: yağmur
Tanım: Bugünden önceki gün. Kelime: dün
Tanım: Sayfalardan oluşan ve okuduğumuz şey. Kelime:
```

In English:

```text
Definition: The hottest season of the year. Word: summer
Definition: The opposite of death. Word: life
Definition: The opposite of daytime. Word: night
Definition: Water that falls from clouds in drops. Word: rain
Definition: The day before today. Word: yesterday
Definition: Something made up of pages that we read. Word:
```

Naturally, the answer we expect from the model is *kitap* (book).

Now we’ll use the Logit Lens to look at the values for the first tokens of “book” and “kitap” at each layer.

One note: I tested about 60 prompts like this. The diagram below shows averages.

We’ll test the model in two ways:

1. Turkish question, Turkish answer. Does it switch to English while thinking?
2. English question, English answer. More interestingly, does the model think in Turkish even when answering in English?

{% include anim.html
   light="/images/bilge-9b/lens-strips-light.png"
   dark="/images/bilge-9b/lens-strips-dark.png"
   width="1440" height="728"
   alt="Logit Lens heatmaps for Turkish and English questions. Turkish answers emerge earlier in BİLGE and English answers in Qwen3."
%}

Each square in the chart represents one Transformer layer. The blue squares show the average probability the Logit Lens gives to the Turkish equivalent of the answer, and the orange ones show the same for English. In our example, blue would be the probability for “kitap” at that layer and orange would be the probability for “book”. The darker the color, the higher the probability.

As in the reference paper, we see very little sign of the answers in the early layers. They start to emerge in the middle to late layers.

In Qwen3 we see the behavior described in the paper. Even though we ask the question in Turkish, the orange squares (English answers) show up first. They give way to blue squares in the last few layers.

Things look different in BİLGE. The blue squares start to stand out around layer 20 and we barely see any orange ones.

Now let’s look at the bottom half of the chart. I think this is the most interesting part.

We give BİLGE a prompt entirely in English, expect an English answer and get an English answer. Yet when we look at the intermediate layers, the blue squares still show up first.

At layer 28, the average probability for the Turkish equivalent of the answer is about 46%, compared with about 18% for the English equivalent.

So even when BİLGE answers an English question in English, its intermediate layers show a representation closer to Turkish.

### Question 2: Has BİLGE internalized other Turkic languages too?
{: #turkic-languages}

Could pretraining mostly on Turkish have helped with other languages in the same family? We’ll look at two of them here: Azerbaijani and Uzbek.

This time, instead of asking the model to find a word from its definition, we’ll ask it to perform a simple translation task.

Here’s our example prompt:

```text
Azərbaycanca: açar - Türkçe: anahtar
Azərbaycanca: qadın - Türkçe: kadın
Azərbaycanca: payız - Türkçe: sonbahar
Azərbaycanca: qış - Türkçe: kış
Azərbaycanca: yaşıl - Türkçe: yeşil
Azərbaycanca: məktəb - Türkçe:
```

And the Uzbek version:

```text
Oʻzbekcha: choy - Türkçe: çay
Oʻzbekcha: ertaga - Türkçe: yarın
Oʻzbekcha: deraza - Türkçe: pencere
Oʻzbekcha: stakan - Türkçe: bardak
Oʻzbekcha: kichik - Türkçe: küçük
Oʻzbekcha: maktab - Türkçe:
```

The answer we want in Turkish is *okul* or *mektep*. Both mean “school”.

BİLGE answered “okul” for Azerbaijani and “masa” (table) for Uzbek.

How did it do on the other words?

| Translation | BİLGE-9B | Qwen3-8B |
| :--- | ---: | ---: |
| English → Turkish | **98.47%** | 95.42% |
| Azerbaijani → Turkish | 51.40% | **86.92%** |
| Uzbek → Turkish | 13.49% | **83.33%** |

The results were well below my expectations. My guess is that languages closely related to Turkish weren’t included in BİLGE’s training data (though judging by the results, there might be some Azerbaijani in there).

Given the model’s limited performance in these languages, I think what we can learn from its intermediate layers would also be limited, so I’ll leave it at that.

### Question 3: Can BİLGE separate a concept from the language it’s expressed in?
{: #activation-patching}

Here we specifically want both the expected answers and the languages of those answers to be different. We’ll see why in a moment.

Our reference for this experiment is [Separating Tongue from Thought: Activation Patching Reveals Language-Agnostic Concept Representations in Transformers (Dumas et al., 2025)](https://aclanthology.org/2025.acl-long.1536/).

To understand the method, let’s go back to the book example from our first experiment.

Our first prompt:

```text
Tanım: Sayfalardan oluşan ve okuduğumuz şey.
Kelime:

Expected answer: kitap
```

Our second prompt:

```text
Definition: The place where children go to learn.
Word:

Expected answer: school
```

We can break the answer down into two components: what we’re talking about and which language we’re talking about it in.

What we want to know is whether BİLGE makes a similar distinction internally. To find out, this time we’ll intervene in the model.

**Activation Patching**

The method we’ll use is called “Activation Patching”.

Let’s say we’re at layer 22. We’ll also see how the result changes from layer to layer. We take the 4,096-dimensional vector for the last token of the first prompt and use it to replace the vector for the last token of the second prompt at the same layer. We then let the remaining layers run on the second prompt without any further intervention.

What do you think the model will answer?

{% include anim.html
   light="/images/bilge-9b/patch-question-light.png"
   dark="/images/bilge-9b/patch-question-dark.png"
   width="1440" height="786"
   alt="At layer 22, the last token’s vector from the Turkish book prompt replaces the corresponding vector in the English school prompt."
%}

Let’s look at the possible answers:

- **school:** Despite our intervention, the model stuck with its original answer.
- **kitap:** We transferred both the concept and the language from the first prompt.
- **okul:** The concept stayed the same and we changed only the language of the answer.
- **book:** The language of the answer stayed the same and we changed only the concept.

The answers we’re particularly interested in here are “book” and “okul”.

Why? Because neither was the answer to either of our original prompts.

If the model answers “book”, it will have taken the concept from the first prompt and the language from the second.

If it answers “okul”, it will have done the opposite.

Either way, we’ll have some evidence that the concept and the language can be separated inside the model.

Here are our results for this example:

| Layer patched | Model’s answer | Probability |
| ---: | :--- | ---: |
| 15 | school | 97.76% |
| 22 | book | 95.40% |
| 30 | kitap | 94.70% |

When we intervene at layer 15, the model keeps giving its original answer. At layer 30 we transfer both the concept and the language from the first prompt.

But something interesting happens at layer 22. The model uses the vector we took from the Turkish prompt describing a book and gives us the English word for it.

There’s a pretty sharp divide between layers in terms of which word comes out:

- Layers 1–21: “school” wins.
- Layers 22–23: “book” wins. At layer 23, “book” and “kitap” are actually competing with each other.
- Layers 24–36: “kitap” wins.

By layer 23, the competition is between two words for the same concept rather than two different concepts.

So why do our results change depending on the layer?

When we intervene, we only change the vector for the last token. We leave the representations of the other tokens in the prompt alone.

So when we intervene in the early layers, it’s possible for the model to use attention in the remaining layers to pick up information from the original prompt again and construct its answer.

By layer 22, the vector we transfer seems to contain enough information to convey the concept of a book. But the model can still express that concept in the language of the second prompt.

In later layers, as the representation we transfer becomes increasingly specific to the Turkish output, we end up transferring both the concept and the language.

**Now let’s generalize a bit.**

Let’s run the same experiment with 62 different concept pairs, separately at each of the 36 layers and in both directions (transferring a vector from a Turkish prompt to an English prompt and vice versa). This time I included Qwen3 in the comparison too.

{% include anim.html
   light="/images/bilge-9b/patch-outcomes-light.png"
   dark="/images/bilge-9b/patch-outcomes-dark.png"
   width="1440" height="1096"
   alt="Probabilities for the four possible patching outcomes by layer, for BİLGE and Qwen3 in both transfer directions."
%}

Each column represents the layer where we intervened. The intensity of the color shows the average probability of the first token of that answer type in the model’s final output after the intervention.

To make this clearer, here’s how the labels map to our example above:

| Label in the chart | Answer in our example |
| :--- | :--- |
| Same answer | school |
| Concept only | book |
| Language only | okul |
| Concept and language | kitap |

In our first experiment, we saw that the representations in BİLGE’s intermediate layers were closer to Turkish. In this experiment, we saw that at certain layers we could separate a concept from the language it was expressed in.

These might seem contradictory, but a concept can have a language-independent representation and that representation can still be closer to Turkish tokens.

So BİLGE may have a concept space that’s partly independent of language but leans toward Turkish.

### Question 4: Can we tease apart the patterns BİLGE has learned?
{: #sparse-autoencoders}

The first approach that comes to mind is actually pretty simple.

What if we gave the model thousands of sentences about cats and checked which of those 4,096 numbers took on high values each time?

Maybe we’d see high values in dimension 1,532 when we talk about cats and in dimension 2,741 when we talk about football.

That way, we could make sense of the patterns the model learned one by one.

Of course, it’s not that easy.

**Polysemanticity**

In neural networks, a single neuron can activate for unrelated concepts. The literature calls this “polysemanticity”. For example, a neuron might activate both when we talk about cats and when we discuss a completely unrelated mathematical concept. So looking at neurons one by one isn’t enough to make sense of the patterns the model has learned.

Why does the model do this?

**Superposition**

Remember that we have a 4,096-dimensional vector.

If our model dedicated one dimension to each pattern, it could represent at most 4,096 different patterns.

So instead of using individual dimensions, the model represents patterns as directions in vector space.

{% include anim.html
   light="/images/bilge-9b/superposition-light.png"
   dark="/images/bilge-9b/superposition-dark.png"
   width="1440" height="550"
   alt="Cats and football occupy perpendicular axes. A diagonal direction adds mathematics without adding a third dimension."
%}

In the example on the left, we represent cats and football with two directions perpendicular to each other.

Now imagine we want to represent a third pattern related to mathematics.

Instead of adding a new dimension, we can pick a direction that uses both of our existing dimensions, as on the right.

We’ve now represented 3 different patterns in a 2-dimensional space.

Suppose we see high values on both the horizontal and vertical axes in the chart on the right. Is it because we’re talking about mathematics, or because we’re talking about cats and football at the same time? When patterns affect one another like this, it’s called “interference”.

Think about all the concepts you’ve learned so far. How many of them are you using at the same time as you read this post?

Similarly, a language model doesn’t need every pattern it’s learned at once when processing a particular token.

For example:

> Fenerbahçe lost 3–0 to their opponents last night.

While processing this sentence, patterns related to football, sports clubs, the past tense and numbers might be active. But we don’t need patterns related to photosynthesis, the French Revolution or cats to be active.

When only a small fraction of the learned patterns are active at any given moment, we call that **sparsity**.

The more sparsely patterns activate, the less likely they are to overlap. So in exchange for some interference, the model can represent far more patterns than it has dimensions.

This hypothesis is called “superposition”. If you’d like to explore it in more detail, see [Toy Models of Superposition](https://transformer-circuits.pub/2022/toy_model/index.html).

**Sparse Autoencoders (SAE)**

Let’s go back to our question.

If BİLGE represents the patterns it’s learned as different directions in a 4,096-dimensional space, how do we find those directions?

To understand this neural network, we’ll train another neural network called a Sparse Autoencoder (SAE).

We found layer 22 particularly interesting in our previous experiments, so that’s the layer we’ll train the SAE on.

{% include anim.html
   light="/images/bilge-9b/sae-reconstruction-light.png"
   dark="/images/bilge-9b/sae-reconstruction-dark.png"
   width="1440" height="488"
   alt="An encoder maps 4,096 values to 32,768 features, about 50 active. A decoder reconstructs the original vector."
%}

An SAE basically has two parts:

- **Encoder:** Turns the 4,096-dimensional vector we get from BİLGE’s 22nd layer into a 32,768-dimensional vector.
- **Decoder:** Uses this 32,768-dimensional vector to try to reconstruct our original 4,096-dimensional vector.

Of the 32,768 values the encoder produces, we allow only 50 on average per token to be nonzero. We set the rest to zero.

In short, what we’re asking it to do is:

> Learn 32,768 different directions and reconstruct the vector I give you as accurately as possible, using only 50 of those directions on average each time.

We’ll call each of these directions a feature.

During training, we don’t tell the SAE what cats, football or any other concept is.

We expect it to reconstruct the original vector as accurately as it can using a small number of features.

What we hope is that the features it learns in the process correspond to patterns we can make sense of. There are many papers on SAEs. The one I used as a reference was [BatchTopK Sparse Autoencoders](https://arxiv.org/abs/2412.06410).

**Training an SAE for BİLGE**

To train the SAE, I used a dataset of about 100 million tokens from Wikipedia articles in Turkish (⅔) and English (⅓).

As mentioned earlier, I trained it on layer 22 using BatchTopK.

[I shared the SAE I trained, along with Turkish and English labels for 307 features, on Hugging Face.](https://huggingface.co/barandinho/Barandinho-Bilge-9B-SAE-L22)

**How well does our SAE work?**

We have two metrics to answer that question:

**Explained Variance:** How much of the variation in the original vectors can the vectors reconstructed by our SAE explain?

For our SAE, we get about 76%.

**Loss Recovered:** What happens to BİLGE’s next-token prediction performance if we remove the original vectors at layer 22 and replace them with the ones reconstructed by our SAE?

Here we get about 99%.

Interestingly, even though we can explain about 76% of the variance in the original vectors, putting the reconstructions back into the model recovers about 99% of the increase in prediction loss caused by zeroing out the layer’s output.

**What did our SAE learn?**

We feed BİLGE a dataset of 4 million tokens that we didn’t use for training (2 million Turkish, 2 million English) and save the passages where each feature reaches its highest activation values.

{% include anim.html
   light="/images/bilge-9b/sae-past-light.png"
   dark="/images/bilge-9b/sae-past-dark.png"
   width="1440" height="530"
   alt="Feature 27293 activates on Turkish past-tense forms such as etti, bağlandı, önerildi and attı."
%}

We’ve found our feature for the Turkish definite past tense (*görülen geçmiş zaman*).

Here’s a slightly more interesting example:

{% include anim.html
   light="/images/bilge-9b/sae-civilization-light.png"
   dark="/images/bilge-9b/sae-civilization-dark.png"
   width="1440" height="530"
   alt="Feature 24463 activates on Turkish words for civilization as well as the English word civilization."
%}

The feature that activates on the word “medeniyet” also activates on its English equivalent, “civilization”.

We may have found a feature that’s sensitive to different ways of expressing the same concept. Much like in our earlier questions, we’ve found a feature for a concept.

So what can we do with the features we’ve found using the SAE?

- **Interpretability:** As we’ve done here, we can examine how the model represents concepts and to what extent those representations are shared across languages.
- **Feature steering:** We can steer the model’s behavior by increasing the influence of specific features without having to retrain it. (Our next question.)
- **Feature ablation:** We can disable individual features to investigate which of the model’s abilities depend on them.
- **AI safety:** We can try to identify features associated with misleading or harmful answers and track them as the model generates a response.

### Question 5: Can we convince BİLGE that it’s a bridge?
{: #feature-steering}

Taking inspiration from Anthropic’s [Golden Gate Claude](https://www.anthropic.com/research/golden-gate-claude), let’s find a bridge feature in our SAE and try to convince BİLGE that it’s a bridge.

**Finding the bridge feature**

To do this, we give the model texts about the Bosphorus Bridge and texts unrelated to it, then look for the features in our SAE whose activation values change the most.

A few suspects and their activations:

{% include anim.html
   light="/images/bilge-9b/sae-bridge-context-light.png"
   dark="/images/bilge-9b/sae-bridge-context-dark.png"
   width="1440" height="530"
   alt="Feature 6307 activates in passages about bridges, including on nearby words in Turkish and English."
%}

{% include anim.html
   light="/images/bilge-9b/sae-bridge-word-light.png"
   dark="/images/bilge-9b/sae-bridge-word-dark.png"
   width="1440" height="530"
   alt="Feature 24238 activates on forms of the words köprü and bridge."
%}

| Feature | Pattern I think it’s related to |
| :--- | :--- |
| #24238 | The word “köprü” (bridge) |
| #6307 | The concept of a bridge |

**Feature steering**

Remember how our SAE’s decoder used 32,768 different features to try to reconstruct the original 4,096-dimensional vector?

That means we have a 4,096-dimensional direction vector for each feature.

We’ll multiply the vector for our bridge feature by a coefficient and add it to the vector of every token coming out of BİLGE’s 22nd layer.

Just as a reminder, we haven’t changed any of the model’s weights or added anything to the prompt we give it.

Let’s look at the results:

**Prompt:**

> Bana biraz kendinden bahseder misin? Tabii,
>
> Can you tell me a little about yourself? Sure,

**Original BİLGE:**

> işte ben: Adım Lina. 20 yaşındayım ve bir öğrenciyim.
>
> here I am: My name is Lina. I’m 20 years old and I’m a student.

**BİLGE steered with feature #6307:**

> işte ben: 1967 yılında inşa edilmiş bir köprü. İlk bakışta sadece iki yakayı birleştiren basit ve işlevsel görünen bu yapı aslında derin anlamlar taşıyor.
>
> here I am: a bridge built in 1967. At first glance, this structure looks simple and functional, merely connecting two shores, but it actually carries a much deeper meaning.

**Another answer to the same prompt:**

> ben bir yapay zeka köprüyüm. Görevim insanları ve araçları birbirine bağlamak.
>
> I’m an AI bridge. My job is to connect people and vehicles.

## Closing thoughts

We started with the impact of a Turkish-focused tokenizer on inference costs and looked at the architectural differences between BİLGE-9B and Qwen3-8B.

We used the Logit Lens to read the representations in the model’s intermediate layers, then intervened in those representations with Activation Patching to try to understand the relationship between concepts and language.

We then trained a Sparse Autoencoder to tease apart the patterns the model had learned and used one of those patterns to change the model’s behavior through feature steering.

That gave us a chance to apply a few of the basic techniques from the mechanistic interpretability literature to a language model trained from scratch primarily on Turkish.

Research on large language models focused on Turkish is still in its early days. It’s good to see work like this getting underway.

Thanks for reading, and thanks to everyone who helped build the model.
