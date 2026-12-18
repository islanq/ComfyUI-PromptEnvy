"""Local, per-collection baseline for the Intelligence Lab."""
from collections import defaultdict
from math import sqrt
import re

from .engine import split_tags
from .wording import eligible, normalize


def _document(row):
    tags = set()
    for tag in split_tags(row["positive"]):
        emphasis = re.fullmatch(r"\(([^():]+)(?::-?[\d.]+)?\)", tag)
        if emphasis:
            tag = emphasis[1].strip()
        if eligible(tag):
            tags.add(normalize(tag))
    return frozenset(tags)


def analyze(rows):
    # Each bit represents one distinct positive prompt, regardless of image count.
    documents = set()
    vectors = defaultdict(int)
    weights = defaultdict(list)
    for row in rows:
        for resource in row["loras"]:
            weights[resource["version"]].append(resource["weight"])
        document = _document(row)
        if not document or document in documents:
            continue
        bit = 1 << len(documents)
        documents.add(document)
        for tag in document:
            vectors[tag] |= bit

    counts = {tag: bits.bit_count() for tag, bits in vectors.items()}
    vocabulary = sorted((t for t in counts if counts[t] >= 2), key=lambda t: (-counts[t], t))[:200]
    terms = []
    for tag in vocabulary:
        neighbors = []
        for other in vocabulary:
            if other == tag:
                continue
            shared = (vectors[tag] & vectors[other]).bit_count()
            if shared >= 2:
                cosine = shared / sqrt(counts[tag] * counts[other])
                neighbors.append(dict(tag=other, shared=shared, cosine=round(cosine, 4)))
        neighbors.sort(key=lambda n: (-n["cosine"], -n["shared"], n["tag"]))
        terms.append(dict(tag=tag, count=counts[tag], neighbors=neighbors[:8]))

    loras = []
    for version in sorted(weights, key=lambda v: (-len(weights[v]), v))[:10]:
        known = [w for w in weights[version] if w is not None]
        loras.append(dict(version=version, images=len(weights[version]), recorded=len(known),
                          mean=round(sum(known) / len(known), 3) if known else None))
    return dict(documents=len(documents), unique=len(counts), terms=terms, loras=loras)


def _fit(docs, terms):
    import numpy as np

    labels = [term["tag"] for term in terms]
    if len(labels) < 4:
        raise ValueError("Collect more examples with at least four recurring tags.")
    presence = np.array([[tag in doc for tag in labels] for doc in docs], dtype=float)
    joint = presence.T @ presence
    counts = joint.diagonal().copy()
    # Positive pointwise mutual information discounts ubiquitous context tags.
    ratio = joint * len(docs) / np.outer(counts, counts)
    context = np.log2(np.maximum(1, ratio))
    np.fill_diagonal(context, 0)
    context[joint < 2] = 0
    if not context.any():
        raise ValueError("No distinctive recurring pairs yet. Collect more pages.")
    try:
        u, singular, _ = np.linalg.svd(context, full_matrices=False)
    except np.linalg.LinAlgError as exc:
        raise ValueError("Could not factor the tag matrix.") from exc
    size = min(32, len(labels) // 2, int((singular > 1e-9).sum()))
    vectors = u[:, :size] * np.sqrt(singular[:size])
    vectors /= np.maximum(np.linalg.norm(vectors, axis=1, keepdims=True), 1e-10)
    similarity = vectors @ vectors.T
    neighbors = {}
    for i, tag in enumerate(labels):
        neighbors[tag] = [
            dict(tag=labels[j], cosine=round(float(similarity[i, j]), 4), shared=int(joint[i, j]))
            for j in np.argsort(-similarity[i], kind="stable")
            if i != j and similarity[i, j] > 0.0001
        ][:8]
    return dict(dimensions=size, vectors=dict(zip(labels, vectors.round(6).tolist())), neighbors=neighbors)


def train(rows):
    docs = {_document(row) for row in rows} - {frozenset()}
    if len(docs) < 10:
        raise ValueError("Collect at least 10 distinct positive tag sets before training.")
    model = _fit(docs, analyze(rows)["terms"])
    # Evaluate a separate fit, keeping creators together and excluding copied prompts.
    authors = sorted({row["author"] for row in rows if row["author"]})
    if len(authors) < 5:
        return model
    held = set(authors[::5])
    retained = set(authors) - held
    learning = [row for row in rows if row["author"] in retained]
    seen = {_document(row) for row in learning}
    seen.discard(frozenset())
    test = {_document(row) for row in rows if row["author"] in held} - seen
    terms = analyze(learning)["terms"]
    try:
        learned = _fit(seen, terms)["neighbors"]
    except ValueError:
        return model
    baseline = {term["tag"]: term["neighbors"] for term in terms}
    scores = dict(queries=0, overlap=0, learned=0)
    for doc in test:
        known = doc.intersection(baseline)
        if len(known) < 2:
            continue
        for tag in known:
            scores["queries"] += 1
            for name, table in (("overlap", baseline), ("learned", learned)):
                scores[name] += int(any(n["tag"] in known for n in table[tag]))
    if scores["queries"]:
        model["evaluation"] = scores
    return model
