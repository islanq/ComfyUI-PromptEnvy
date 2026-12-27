"""Words and recurring phrases in prompt text."""
from collections import Counter
import re

# Code, comments, LoRA tags, wildcards, macros and weights say nothing about wording.
SKIPPED = re.compile(r"```[\s\S]*?(?:```|\Z)|^[ \t]*#.*$|\{\w+\.[\w.]+\([^\n]*?\)[ \t]*\}|<[^<>]*>"
                     r"|__\S+?__|\{\{[^{}]*\}\}|\$\{[^{}]*\}|:\s*[+-]?[\d.]+(?=\s*\))", re.M)
CLAUSE = re.compile(r"[,;:!?()\[\]{}|\n\"“”]+|\.(?=\s|$)")
WORD = re.compile(r"[^\W_]+(?:['’-][^\W_]+)*")
LONGEST = 6
# Too common to say anything about someone's prompts, and poor places for a phrase to start or end.
COMMON = frozenset("""a an and are as at be been being but by for from had has have he her his if in into is it its
    of on or over she so than that the their them then there these they this to under up was were which while who
    with within""".split())


def clauses(text):
    """Lowercase words grouped by the punctuation around them, without code, tags and weights."""
    text = SKIPPED.sub(",", text).replace("_", " ").casefold()
    return [words for words in map(WORD.findall, CLAUSE.split(text)) if words]


def telling_phrases(parts):
    """Every run of one to three words that starts and ends with a telling one."""
    return {" ".join(gram) for words in parts for size in (1, 2, 3) for gram in zip(*(words[i:] for i in range(size)))
            if gram[0] not in COMMON and gram[-1] not in COMMON and not all(word.isdigit() for word in gram)}


class Corpus:
    def __init__(self, prompts):
        """Count prompts containing each word and recurring phrase. prompts maps text to whether it was liked."""
        self.documents = [(clauses(text), liked) for text, liked in prompts.items()]
        self.uses, self.likes = Counter(), Counter()
        # One bit per prompt, to count how often two words or phrases share a prompt.
        self.prompts = Counter()
        for size in range(1, LONGEST + 1):
            found, liked_found = Counter(), Counter()
            for index, (document, liked) in enumerate(self.documents):
                grams = {gram for words in document for gram in zip(*(words[i:] for i in range(size)))
                         if size == 1 or (gram[:-1] in self.uses and gram[1:] in self.uses)}
                found.update(grams)
                for gram in grams:
                    self.prompts[gram] |= 1 << index
                if liked:
                    liked_found.update(grams)
            if size == 1:
                self.words = len(found)
            # A phrase can only recur if the shorter phrases inside it do.
            recurring = {gram: count for gram, count in found.items() if count > 1}
            if not recurring:
                break
            self.uses.update(recurring)
            self.likes.update({gram: liked_found[gram] for gram in recurring})

    def pairs(self, gram, others, following, limit=5):
        """What prompts containing gram mention more than prompts do overall, as [label, share with, share overall]."""
        chosen, rows = [set(gram) | set(following)], []
        for other in others:
            shared = (self.prompts[gram] & self.prompts[other]).bit_count()
            share, usual = shared / self.uses[gram], self.uses[other] / len(self.documents)
            if shared > 2 and share - usual >= .1:
                rows.append((share - usual, other, share, usual))
        for _, other, share, usual in sorted(rows, key=lambda row: (-row[0], -len(row[1]), row[1])):
            if len(chosen) <= limit and not any(set(other) & words for words in chosen):
                chosen.append(set(other))
                yield [" ".join(other), round(share, 2), round(usual, 2)]

    def top(self, phrases, order="uses", limit=20):
        """The words or phrases worth showing, with the words that most often come next."""
        counts = self.likes if order == "likes" else self.uses
        ranked = [gram for gram in self.uses if counts[gram] and (len(gram) > 1) == phrases
                  and gram[0] not in COMMON and gram[-1] not in COMMON and not all(word.isdigit() for word in gram)]
        # Longer phrases say more, so weigh them by length before dropping near copies.
        ranked.sort(key=lambda gram: (-counts[gram] * len(gram), -len(gram), gram))
        chosen = []
        for gram in ranked:
            words = set(gram)
            if phrases and any(len(words & set(other)) >= .6 * min(len(words), len(set(other))) for other in chosen):
                continue
            chosen.append(gram)
            if len(chosen) == limit:
                break
        others = sorted((gram for gram in self.uses if len(gram) < 4 and gram[0] not in COMMON and gram[-1] not in COMMON
                         and not all(word.isdigit() for word in gram)), key=lambda gram: -self.uses[gram])[:1000]
        following = {gram: Counter() for gram in chosen}
        sizes = {len(gram) for gram in chosen}
        for document, _ in self.documents:
            for words in document:
                for size in sizes:
                    for i in range(len(words) - size + 1):
                        gram = tuple(words[i:i + size])
                        if gram in following:
                            following[gram]["".join(words[i + size:i + size + 1])] += 1
        chosen.sort(key=lambda gram: (-counts[gram], gram))
        return [dict(label=" ".join(gram), uses=self.uses[gram], likes=self.likes[gram],
                     pairs=list(self.pairs(gram, others, dict(following[gram].most_common(5)))),
                     next=[[word, round(count / following[gram].total(), 2)]
                           for word, count in following[gram].most_common(6) if word][:5]) for gram in chosen]
