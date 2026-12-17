"""Measure standard CLIP-L chunks without loading a model."""
from functools import lru_cache
from threading import Lock

_lock = Lock()


@lru_cache(maxsize=1)
def tokenizer():
    from comfy.sd1_clip import SDTokenizer
    return SDTokenizer()


def counts(texts):
    if not isinstance(texts, list) or len(texts) > 4 or any(
            not isinstance(t, str) or len(t) > 65536 for t in texts):
        raise ValueError("Expected up to four prompt fields")
    result = []
    with _lock:
        for text in texts:
            batches = tokenizer().tokenize_with_weights(text, return_word_ids=True)
            total = sum(word_id != 0 for batch in batches for _, _, word_id in batch)
            result.append({"tokens": total, "chunks": len(batches)})
    return result
