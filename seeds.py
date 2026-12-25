"""Queue-local seed broadcasts. Never keep a process-global last seed."""
import secrets

MAX = 2**53 - 1


def draw(seed):
    if type(seed) is not int or not -1 <= seed <= MAX:
        raise ValueError("Seed must be -1 or a nonnegative safe integer.")
    return secrets.randbits(53) if seed == -1 else seed


class EnvySeed:
    CATEGORY = "PromptEnvy"
    FUNCTION = "emit"
    RETURN_TYPES = ("INT",)
    RETURN_NAMES = ("seed",)
    DESCRIPTION = "Broadcast one shared seed per queue. Set -1 for random, or enter a fixed integer."

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "identity": ("STRING", {"default": "EnvySeed 01", "tooltip": "Name shown in seed source menus."}),
            "seed": ("INT", {"default": -1, "min": -1, "max": MAX, "control_after_generate": False,
                             "tooltip": "-1 draws a new seed each queue. Zero and higher are fixed."}),
        }}

    @classmethod
    def IS_CHANGED(cls, seed, **kwargs):
        return float("nan") if seed == -1 else seed

    def emit(self, identity, seed):
        value = draw(seed)
        return {"ui": {"envy_seed": [value]}, "result": (value,)}


def bind_seeds(prompt):
    sources = {}
    for key, node in prompt.items():
        if not isinstance(node, dict) or node.get("class_type") != "EnvySeed":
            continue
        fields = node.get("inputs", {})
        value = fields.get("seed")
        if type(value) is int and -1 <= value <= MAX:
            fields["seed"] = sources[str(key)] = draw(value)
        elif isinstance(value, list):
            sources[str(key)] = [str(key), 0]
    if not sources:
        return
    for node in prompt.values():
        if not isinstance(node, dict) or node.get("class_type") not in ("PromptEnvy", "EnvyousClient", "EnvySeedRepeater"):
            continue
        fields = node.get("inputs", {})
        if node["class_type"] == "EnvySeedRepeater" and fields.get("mode") in ("Locked", "Increment", "Decrement"):
            continue
        client = node["class_type"] == "EnvyousClient"
        key = "seed_value" if client else "seed"
        value = fields.get(key)
        if isinstance(value, list):
            if len(value) == 2 and value[1] == 0 and str(value[0]) in sources:
                fields[key] = sources[str(value[0])]
        else:
            selected = fields.get("source" if node["class_type"] == "EnvySeedRepeater" else "seed_source", "")
            if selected == "local":
                continue
            fields[key] = sources.get(str(selected), next(iter(sources.values())))
        if client:
            fields["seed_mode"] = "fixed"


def adjusted(seed, mode, offset, unique_id=""):
    if type(seed) is not int or not 0 <= seed <= MAX or type(offset) is not int or not 0 <= offset <= MAX:
        raise ValueError("Seed and offset must be nonnegative safe integers")
    if mode == "Derived":
        for char in str(unique_id):
            seed = (seed * 31 + ord(char)) % (MAX + 1)
        return (seed * 6364136223846793005 + 1442695040888963407) % (MAX + 1)
    return (seed + {"Fixed": 0, "Locked": 0, "Increment": 0, "Decrement": 0, "Offset +": offset, "Offset -": -offset}[mode]) % (MAX + 1)


class EnvySeedRepeater:
    CATEGORY = "PromptEnvy"
    FUNCTION = "repeat"
    RETURN_TYPES = ("INT",)
    RETURN_NAMES = ("seed",)
    DESCRIPTION = "Follow or derive from a broadcast, step a seed on each queue, or use a local seed."

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "seed": ("INT", {"default": 0, "min": -1, "max": MAX, "control_after_generate": False}),
            "source": ("ENVY_REPEATER_SOURCE",),
            "mode": (["Fixed", "Offset -", "Offset +", "Derived", "Increment", "Decrement", "Locked"], {"default": "Offset +"}),
            "offset": ("INT", {"default": 1, "min": 0, "max": MAX}),
        }, "hidden": {"unique_id": "UNIQUE_ID"}}

    @classmethod
    def IS_CHANGED(cls, seed, **kwargs):
        return float("nan") if seed == -1 else seed

    def repeat(self, seed, source, mode, offset, unique_id=""):
        seed = draw(seed)
        value = adjusted(seed, mode, offset, unique_id)
        return {"ui": {"envy_received": [seed], "envy_adjusted": [value]}, "result": (value,)}
