"""Count prompt content with local ComfyUI tokenizers, without model weights."""
from functools import lru_cache
from pathlib import Path
from threading import Lock

_lock = Lock()
FAMILIES = ("CLIP-L", "LongCLIP", "Qwen 2.5 / 3 / VL / Krea 2", "Qwen 3.5",
            "T5-XXL", "UMT5-XXL", "Gemma 2")


def sentencepiece(family, filename):
    import folder_paths
    from safetensors import safe_open

    prefix = "umt5" if family == "UMT5-XXL" else "gemma2"
    names = folder_paths.get_filename_list("text_encoders")
    for name in sorted(names):
        stem = Path(name).stem.lower().replace("_", "").replace("-", "")
        if not name.lower().endswith(".safetensors"):
            continue
        if filename and name != filename:
            continue
        if not filename and not stem.startswith(prefix):
            continue
        path = folder_paths.get_full_path("text_encoders", name)
        if not path:
            continue
        with safe_open(path, framework="pt", device="cpu") as handle:
            if "spiece_model" in handle.keys():
                return handle.get_tensor("spiece_model")
    raise RuntimeError("Missing embedded SentencePiece tokenizer")


@lru_cache(maxsize=2)
def tokenizer(family, filename):
    from comfy.sd1_clip import SDTokenizer

    if family == "CLIP-L":
        return SDTokenizer()
    if family == "LongCLIP":
        return SDTokenizer(max_length=248)
    if family == "T5-XXL":
        from comfy.text_encoders.sd3_clip import T5XXLTokenizer
        return T5XXLTokenizer()
    if family == "Gemma 2":
        from comfy.text_encoders.lumina2 import Gemma2BTokenizer
        return Gemma2BTokenizer(tokenizer_data={"spiece_model": sentencepiece(family, filename)})
    if family == "UMT5-XXL":
        from comfy.text_encoders.wan import UMT5XXlTokenizer
        return UMT5XXlTokenizer(tokenizer_data={"spiece_model": sentencepiece(family, filename)})
    if family == "Qwen 3.5":
        from comfy.text_encoders.qwen35 import Qwen35Tokenizer
        return Qwen35Tokenizer()
    from comfy.text_encoders.qwen_image import Qwen25_7BVLITokenizer
    return Qwen25_7BVLITokenizer()


def counts(data):
    # Older clients post a bare list of CLIP-L fields.
    if isinstance(data, list):
        data = {"texts": data}
    if not isinstance(data, dict):
        raise ValueError("Expected a token count request")
    texts = data.get("texts")
    family = data.get("family", "CLIP-L")
    filename = data.get("filename", "")
    if family not in FAMILIES or not isinstance(filename, str) or len(filename) > 512:
        raise ValueError("Invalid encoder selection")
    if not isinstance(texts, list) or len(texts) > 4 or any(
            not isinstance(t, str) or len(t) > 65536 for t in texts):
        raise ValueError("Expected up to four prompt fields")
    if family not in ("UMT5-XXL", "Gemma 2"):
        filename = ""
    result = []
    with _lock:
        encoder = tokenizer(family, filename)
        for text in texts:
            batches = encoder.tokenize_with_weights(text, return_word_ids=True)
            total = sum(word_id != 0 for batch in batches for _, _, word_id in batch)
            result.append({"tokens": total, "chunks": len(batches)})
    return result
