"""Phrase embeddings: words and phrases that appear in the same prompts get similar vectors."""
import base64
from collections import Counter
import random

import numpy as np

from .corpus import clauses, telling_phrases

MINIMUM = 50
VOCABULARY = 3000
DIMENSIONS = 128
OFFERED = 6
# Rounding leaves unrelated phrases this close or less. The browser drops them when it stores vectors as whole numbers.
NOISE = 1e-4


def _fit(documents, weights):
    """Factor how much more often phrases share a prompt than chance, as [phrases, share of prompts, vectors]."""
    counts = Counter(phrase for document in documents for phrase in document)
    least = 3 if len(documents) < 1000 else 5
    phrases = [phrase for phrase, count in sorted(counts.items(), key=lambda item: (-item[1], item[0])) if count >= least][:VOCABULARY]
    index = {phrase: i for i, phrase in enumerate(phrases)}
    present = np.zeros((len(documents), len(phrases)), np.float32)
    for row, document in enumerate(documents):
        present[row, [index[phrase] for phrase in document if phrase in index]] = 1
    weighted = present * np.asarray(weights, np.float32)[:, None]
    total, share = sum(weights), weighted.sum(0)
    together = present.T @ weighted
    association = np.log(np.maximum(together * total / np.outer(share, share), 1))
    association[present.T @ present < 3] = 0
    np.fill_diagonal(association, 0)
    if not association.any():
        raise ValueError("No wording repeats across these prompts yet. Collect more.")
    values, vectors = np.linalg.eigh(association)
    strongest = np.argsort(-np.abs(values))[:DIMENSIONS]
    vectors = vectors[:, strongest] * np.sqrt(np.abs(values[strongest]))
    vectors /= np.maximum(np.linalg.norm(vectors, axis=1, keepdims=True), 1e-9)
    return phrases, share / total, vectors


def _suggest(model, words, phrases):
    """The phrases offered after a prompt containing these. Keep in step with embedding.js."""
    names, share, vectors = model
    known = [i for i, name in enumerate(names) if name in phrases]
    if not known:
        return []
    direction = (vectors[known] * -np.log(share[known])[:, None]).sum(0)
    closeness = vectors @ (direction / max(np.linalg.norm(direction), 1e-9))
    return _offer(names, np.where(closeness > NOISE, closeness, 0) * _usual(names, share), words)


def _usual(names, share):
    # "Soft light" helps more than "light", even though fewer prompts use it.
    return share ** .4 * [name.count(" ") + 1 for name in names]


def _offer(names, scores, words):
    chosen, used = [], set()
    for i in np.argsort(-scores, kind="stable"):
        parts = names[i].split()
        if scores[i] <= 0 or len(chosen) == OFFERED:
            break
        if not words.issuperset(parts) and used.isdisjoint(parts):
            chosen.append(names[i])
            used.update(parts)
    return chosen


def _score(texts, authors):
    """How many of the phrases offered held-out creators go on to use, and the same for simply offering the most
    common wording. A phrase counts by the share of its words that are used. None with too few to tell."""
    names = sorted({authors[text] for text in texts if authors[text]})
    held = set(random.Random(0).sample(names, len(names) // 5))
    learning = [text for text in texts if authors[text] and authors[text] not in held]
    tests = [parts for text in texts if authors[text] in held and len(parts := clauses(text)) > 2][:600]
    if len(tests) < 20 or len(learning) < MINIMUM:
        return None, None
    model = _fit([telling_phrases(clauses(text)) for text in learning], [texts[text] for text in learning])
    used = common = 0
    for parts in tests:
        before, after = parts[:len(parts) // 2], {word for part in parts[len(parts) // 2:] for word in part}
        words = {word for part in before for word in part}
        share_used = lambda phrase: sum(word in after for word in phrase.split()) / (phrase.count(" ") + 1)
        used += sum(map(share_used, _suggest(model, words, telling_phrases(before))))
        common += sum(map(share_used, _offer(model[0], _usual(*model[:2]), words)))
    return round(used / len(tests), 2), round(common / len(tests), 2)


def train(texts, authors):
    """Train on texts, a map of prompt to weight. Returns a description and vectors as signed bytes."""
    if len(texts) < MINIMUM:
        raise ValueError(f"Collect at least {MINIMUM} different prompts before training. This has {len(texts)}.")
    phrases, share, vectors = _fit([telling_phrases(clauses(text)) for text in texts], list(texts.values()))
    score, common = _score(texts, authors)
    return dict(prompts=len(texts), phrases=len(phrases), dimensions=vectors.shape[1], score=score, common=common,
                names=phrases, share=share.round(5).tolist()), np.round(vectors * 127).astype(np.int8).tobytes()


def encode(vectors):
    return base64.b64encode(vectors).decode()
