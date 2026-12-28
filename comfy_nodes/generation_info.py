"""Collect configured sampling passes without executing downstream branches."""
from collections import defaultdict, deque
import json

from ..lora.loras import extract
from .seeds import adjusted


def link(value):
    if isinstance(value, list) and len(value) == 2 and isinstance(value[0], (str, int)) and type(value[1]) is int:
        return str(value[0])


def _downstream(graph):
    """The nodes that read each node's outputs."""
    downstream = defaultdict(set)
    for key, node in graph.items():
        for value in node.get("inputs", {}).values():
            parent = link(value)
            if parent is None:
                continue
            # A seed or step count alone does not associate a prompt with a sampler.
            if graph.get(parent, {}).get("class_type") == "EnvyInfo" and value[1] not in (0, 1, 2, 15, 16, 17):
                continue
            downstream[parent].add(key)
    return downstream


def _literal(graph, value, depth=0):
    """A typed-in value, or one that comes from a seed or primitive node. None for anything only known while running."""
    parent = link(value)
    if parent is None:
        return value if type(value) in (int, float, str) else None
    if depth >= 16 or value[1] != 0:
        return None
    node = graph.get(parent, {})
    fields = node.get("inputs", {})
    kind = node.get("class_type", "")
    if kind in ("EnvySeed", "Seed (rgthree)"):
        return _literal(graph, fields.get("seed"), depth + 1)
    if kind == "EnvySeedRepeater":
        seed = _literal(graph, fields.get("seed"), depth + 1)
        offset = _literal(graph, fields.get("offset", 1), depth + 1)
        try:
            return adjusted(seed, fields.get("mode", "Fixed"), offset)
        except (KeyError, ValueError, TypeError):
            return None
    if kind.startswith("Primitive") or kind in ("INT", "FLOAT", "STRING"):
        return _literal(graph, fields.get("value"), depth + 1)


def _model_files(graph, model):
    """Names of the files loaded along a model link, through LoRAs and other patches."""
    files = {}
    seen = set()
    while link(model) in graph and link(model) not in seen:
        seen.add(link(model))
        inputs = graph[link(model)].get("inputs", {})
        for name in ("ckpt_name", "unet_name", "clip_name", "vae_name"):
            if name in inputs:
                files[name] = _literal(graph, inputs[name])
        clip = graph.get(link(inputs.get("clip")), {}).get("inputs", {})
        for name in ("clip_name", "clip_name1", "clip_name2", "clip_name3", "clip_name4"):
            if name in clip:
                files[name] = _literal(graph, clip[name])
        model = inputs.get("model", inputs.get("adapter"))
    return files


def _sampler_settings(graph, key):
    """One sampler's settings. Advanced samplers take some from separate sampler, sigmas, noise and guider nodes."""
    node = graph[key]
    fields = node["inputs"]
    record = {"id": key, "type": node["class_type"]}
    # Follow only the sampling inputs, never unrelated upstream branches.
    for channel, names in {
        "sampler": ("sampler_name",), "sigmas": ("scheduler", "steps", "denoise"),
        "noise": ("noise_seed",), "guider": ("cfg", "model"),
        "latent_image": ("width", "height", "batch_size"),
    }.items():
        upstream = graph.get(link(fields.get(channel)), {}).get("inputs", {})
        for name in names:
            value = fields.get(name, upstream.get(name))
            record[name] = value if name == "model" else _literal(graph, value)
    noise_seed = record.pop("noise_seed")
    record["sampler_seed"] = _literal(graph, fields.get("seed", noise_seed))
    record["sampler"] = record.pop("sampler_name")
    record.update(_model_files(graph, record.pop("model")))
    for name in ("start_at_step", "end_at_step", "add_noise", "return_with_leftover_noise"):
        if name in fields:
            record[name] = _literal(graph, fields[name])
    return {k: v for k, v in record.items() if v is not None}


def sampling_passes(graph, root):
    """Settings of every sampler that depends on root, nearest first."""
    downstream = _downstream(graph)
    passes = []
    todo, visited = deque([root]), {root}
    while todo:
        key = todo.popleft()
        for child in sorted(downstream[key]):
            if child not in visited:
                todo.append(child)
                visited.add(child)
        node = graph.get(key, {})
        fields = node.get("inputs", {})
        if "sampler" in node.get("class_type", "").lower() and ("latent_image" in fields or "steps" in fields):
            passes.append(_sampler_settings(graph, key))
    return passes


def bind_info(prompt):
    for node in prompt.values():
        if not isinstance(node, dict) or node.get("class_type") != "EnvyInfo":
            continue
        fields = node.get("inputs", {})
        root = link(fields.get("info"))
        if root in prompt:
            # A literal cache dependency on relevant settings only. No sampler back-edge.
            fields["passes"] = json.dumps(sampling_passes(prompt, root), ensure_ascii=False)


class EnvyInfo:
    CATEGORY = "PromptEnvy"
    FUNCTION = "read"
    DESCRIPTION = "Unpack resolved prompts and the nearest linked sampler. Full JSON includes all configured passes. Unknown numbers return -1."
    RETURN_NAMES = ("prompt", "negative", "loras", "seed", "scheduler", "sampler", "steps",
                    "resolution", "denoise", "cfg", "width", "height", "batch_size", "sampler_seed",
                    "model", "positive_clean", "negative_clean", "lora_stack", "all_info",
                    "source_url", "source_resolution", "source_tags", "source_loras", "api_sources")
    RETURN_TYPES = ("STRING", "STRING", "STRING", "INT", "STRING", "STRING", "INT",
                    "STRING", "FLOAT", "FLOAT", "INT", "INT", "INT", "INT",
                    "STRING", "STRING", "STRING", "LORA_STACK", "STRING",
                    "STRING", "STRING", "STRING", "STRING", "STRING")

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"info": ("ENVY_INFO",)}, "optional": {"passes": ("ENVY_INFO_PASSES",)}}

    def read(self, info, passes="[]"):
        data = json.loads(info)
        records = json.loads(passes)
        first = records[0] if records else {}
        pos, neg = data["positive"], data["negative"]
        stack, clean, clean_neg = extract(pos, neg)
        if "adapter_loras" in data:
            stack = [tuple(entry) for entry in data["adapter_loras"]]
        tags = ", ".join(f"<lora:{name}:{m}" + (f":{c}" if c != m else "") + ">" for name, m, c in stack)

        def integer(key):
            return first[key] if type(first.get(key)) is int else -1

        def number(key):
            return float(first[key]) if type(first.get(key)) in (float, int) else -1.0

        width, height = integer("width"), integer("height")
        resolution = f"{width}x{height}" if min(width, height) > 0 else ""
        data.update(passes=records, loras=stack, positive_clean=clean, negative_clean=clean_neg)
        sources = data.get("api_sources", [])
        image = sources[0]["image"] if sources else {}
        size = f"{image['width']}x{image['height']}" if image.get("width") and image.get("height") else ""
        meta = image.get("meta") or {}
        resources = meta.get("civitaiResources") or meta.get("resources") or image.get("resources") or []
        loras = [r for r in resources if isinstance(r, dict) and str(r.get("type")).lower() in ("lora", "locon", "lycoris")]
        return (pos, neg, tags, data["seed"], str(first.get("scheduler", "")), str(first.get("sampler", "")),
                integer("steps"), resolution, number("denoise"), number("cfg"), width, height,
                integer("batch_size"), integer("sampler_seed"), str(first.get("ckpt_name") or first.get("unet_name") or ""),
                clean, clean_neg, stack, json.dumps(data, ensure_ascii=False),
                str(image.get("url") or ""), size, json.dumps(image.get("tags") or [], ensure_ascii=False),
                json.dumps(loras, ensure_ascii=False), json.dumps(sources, ensure_ascii=False))
