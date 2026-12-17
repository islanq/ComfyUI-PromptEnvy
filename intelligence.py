"""Local, per-collection baseline for the Intelligence Lab."""
from collections import defaultdict
from math import sqrt
import re

from .engine import split_tags
from .wording import eligible, normalize


def analyze(rows):
    # Each bit represents one distinct positive prompt, regardless of image count.
    documents = set()
    vectors = defaultdict(int)
    weights = defaultdict(list)
    for row in rows:
        for resource in row["loras"]:
            weights[resource["version"]].append(resource["weight"])
        tags = set()
        for tag in split_tags(row["positive"]):
            emphasis = re.fullmatch(r"\(([^():]+)(?::-?[\d.]+)?\)", tag)
            if emphasis:
                tag = emphasis[1].strip()
            if eligible(tag):
                tags.add(normalize(tag))
        document = frozenset(tags)
        if not document or document in documents:
            continue
        bit = 1 << len(documents)
        documents.add(document)
        for tag in tags:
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
