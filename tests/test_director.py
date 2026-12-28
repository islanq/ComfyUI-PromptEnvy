from copy import deepcopy
from unittest import TestCase

from test_node import package
from promptenvy.api import previews
from promptenvy.comfy_nodes.director import prepare, preview_clients, MAX


def client(name, template, **options):
    fields = dict(name=name, template=template, director="Main", mode="Envyous Client",
                  seed_mode="derived", seed_value=0)
    fields.update(options)
    return {"class_type": "EnvyousClient", "inputs": fields}


def emit(node):
    return package.NODE_CLASS_MAPPINGS["EnvyousClient"]().emit(**node["inputs"])


class DirectorTests(TestCase):
    def setUp(self):
        self.graph = {"prompt": {
            "1": {"class_type": "PromptEnvy", "inputs": {"seed": MAX}},
            "2": client("Hair", "{silver|red}, __lighting__"),
            "3": client("Base", "{{Hair}}, {{Hair}}, <lora:portrait:0.8>", seed_mode="inherit"),
            "4": client("Upscale", "{{Hair}}", seed_mode="offset", seed_value=1),
        }}

    def test_shared_context(self):
        graph = prepare(self.graph)["prompt"]
        hair, seed, *_ = emit(graph["2"])
        self.assertLessEqual(seed, MAX)
        text, master, stack, clean, adapter = emit(graph["3"])
        self.assertIsNone(adapter)
        self.assertEqual(master, MAX)
        self.assertEqual(clean, f"{hair}, {hair}")
        self.assertIn("<lora:", text)
        self.assertEqual(stack, [("portrait", .8, .8)])
        self.assertEqual(emit(graph["4"])[:2], (hair, 0))
        preview = preview_clients(dict(seed=MAX, clients=[graph[k]["inputs"] for k in "234"]))
        self.assertEqual(preview[1], {"text": text, "seed": master})

    def test_snapshot_isolation(self):
        original = deepcopy(prepare(self.graph)["prompt"])
        self.graph["prompt"]["4"]["inputs"]["template"] = "different"
        graph = prepare(self.graph)["prompt"]
        self.assertEqual(graph["3"], original["3"])
        self.assertNotEqual(graph["4"], original["4"])
        graph["2"]["inputs"]["template"] = "green"
        prepare(self.graph)
        self.assertNotEqual(graph["3"], original["3"])
        self.assertNotIn("green", emit(original["3"])[0])
        self.assertEqual(emit(graph["2"])[1], emit(original["2"])[1])

    def test_groups_and_standalone(self):
        graph = self.graph["prompt"]
        graph["5"] = client("Hair", "blue", mode="Standalone", seed_value=10)
        graph["6"] = client("Hair", "brown", director="Other", seed_mode="fixed", seed_value=9)
        graph["7"] = {"class_type": "PromptEnvy", "inputs": {"director":"Other", "seed":2}}
        prepare(self.graph)
        self.assertEqual(emit(graph["5"])[:2], ("blue", 10))
        self.assertEqual(emit(graph["6"])[:2], ("brown", 9))
        self.assertNotIn("brown", emit(graph["3"])[0])

    def test_invalid_dependencies(self):
        graph = self.graph["prompt"]
        for text, message in [("{{Base}}", "Circular"), ("{{Missing}}", "Missing")]:
            graph["2"]["inputs"]["template"] = text
            prepare(self.graph)
            with self.assertRaisesRegex(ValueError, message):
                emit(graph["3"])
        graph["5"] = client("Hair", "duplicate")
        prepare(self.graph)
        with self.assertRaisesRegex(ValueError, "exactly one client"):
            emit(graph["2"])
        graph["1"]["inputs"]["seed"] = ["9", 0]
        prepare(self.graph)
        with self.assertRaisesRegex(ValueError, "local integer"):
            emit(graph["3"])

    def test_broadcast_filters_directors(self):
        graph = self.graph["prompt"]
        graph["1"]["inputs"]["broadcast"] = False
        prepare(self.graph)
        with self.assertRaisesRegex(ValueError, "Director broadcast"):
            emit(graph["3"])
        graph["5"] = {"class_type": "PromptEnvy", "inputs": {"seed": 7, "broadcast": True}}
        prepare(self.graph)
        self.assertEqual(emit(graph["3"])[1], 7)
        graph["1"]["inputs"]["broadcast"] = True
        prepare(self.graph)
        with self.assertRaisesRegex(ValueError, "exactly one"):
            emit(graph["3"])

    def test_shared_variables(self):
        import json
        graph = self.graph["prompt"]
        definitions = [dict(name="Eyes", template="{green|blue}"),
                       dict(name="Face", template="{{Eyes}} eyes")]
        graph["1"]["inputs"].update(variables=json.dumps(definitions), broadcast=True)
        graph["2"]["inputs"]["template"] = "{{Face}}"
        prepare(self.graph)
        main = package.PromptEnvy().generate("{{Face}}", "{{Eyes}}", cleanup=False, locked=False,
                                             **graph["1"]["inputs"])
        self.assertEqual(main[0], emit(graph["2"])[0])
        self.assertEqual(main[0], main[1] + " eyes")
        self.assertIn(main[0], emit(graph["3"])[0])
        self.assertEqual(main[0], previews.preview(dict(positive="{{Face}}", negative="", seed=MAX,
                                                       cleanup=False, variables=definitions))["positive"])

    def test_broadcaster_prompt_uses_the_generated_output(self):
        graph = self.graph["prompt"]
        graph["1"]["inputs"].update(seed=23, positive="{{caption}}, {mist|clouds}, <lora:style:0.7>",
                                    negative="", cleanup=False, locked=False, caption=["source", 0])
        graph["2"]["inputs"]["template"] = "{{Main.prompt}}"
        graph["3"]["inputs"]["template"] = "{{Hair}}, fine detail"
        graph["4"]["inputs"]["template"] = "an unrelated client"
        prepare(self.graph)
        self.assertEqual(graph["2"]["inputs"]["director_prompt"], ["1", 0])
        self.assertEqual(graph["3"]["inputs"]["director_prompt"], ["1", 0])
        self.assertNotIn("director_prompt", graph["4"]["inputs"])
        settings = dict(graph["1"]["inputs"], caption="a forest")
        positive = package.PromptEnvy().generate(**settings)[0]
        graph["3"]["inputs"]["director_prompt"] = positive
        self.assertEqual(emit(graph["3"])[0], positive + ", fine detail")
        self.assertEqual(emit(graph["3"])[2], [("style", .7, .7)])

    def test_broadcaster_preview_and_literal_text(self):
        template = "{{Detail Pass.Prompt}}, fine detail"
        data = dict(seed=23, director="Detail Pass", clients=[client("Upscale", template)["inputs"]])
        self.assertIn("Resolve the Director prompt", preview_clients(data)[0]["error"])
        positive = "# literal line\n{red|blue}, __unavailable_list__, {rand.int(1,9)}"
        data["director_prompt"] = positive
        self.assertEqual(preview_clients(data)[0]["text"], positive + ", fine detail")
        data["clients"][0]["template"] = "{{Main.prompt}}"
        self.assertIn("{{Detail Pass.prompt}}", preview_clients(data)[0]["error"])

    def test_broadcaster_text_and_lora_references(self):
        positive = "forest, <lora:one:1:0.5>, <lora-off:skip:1>, mist, <lora:two:-0.4>"
        text = client("Text", "{{Main.text}}")
        loras = client("LoRAs", "{{Main.loras}}")
        graph = {"1": {"class_type": "PromptEnvy", "inputs": {"seed": 23}}, "2": text, "3": loras}
        prepare({"prompt": graph})
        expected = ("forest, mist", "<lora:one:1:0.5>, <lora:two:-0.4>")
        for node, result in zip((text, loras), expected):
            self.assertEqual(node["inputs"]["director_prompt"], ["1", 0])
            node["inputs"]["director_prompt"] = positive
            self.assertEqual(emit(node)[0], result)
        preview = preview_clients(dict(seed=23, director_prompt=positive, clients=[text["inputs"], loras["inputs"]]))
        self.assertEqual(tuple(row["text"] for row in preview), expected)

    def test_lora_mapping_named_prompt_keeps_its_namespace(self):
        mapping = dict(name="prompt", family="Krea2", path="style.safetensors", weight=1)
        result = preview_clients(dict(seed=23, clients=[client("Upscale", "{{LoRA.prompt}}")["inputs"]],
                                      variables=dict(family="Krea2", mappings=[mapping])))
        self.assertEqual(result["clients"][0]["text"], "<lora:style.safetensors:1>")

    def test_client_replaces_inherited_lora_for_its_family(self):
        import json
        source = "krea2_turbo_distill_8Step_r256"
        target = "krea2_turbo_ultra_4steps.safetensors"
        positive = f"forest, <lora:tools\\{source}.safetensors:1>, <lora:other:0.8>"
        rule = dict(name="turbo sub", family="Krea2 Turbo", source=source.casefold(), path=target, weight=.4)
        disabled = dict(name="raw skip", family="Krea2 Raw", source=f"tools/{source}.safetensors", disabled=True)
        settings = dict(family="Krea2", mappings=[rule, disabled, dict(name="", family="", source="")])
        clients = [client("Turbo", "{{Main.prompt}}", family="Krea2 Turbo"),
                   client("Raw", "{{Main.prompt}}", family="Krea2 Raw"),
                   client("Base", "{{Main.prompt}}")]
        data = dict(seed=23, director_prompt=positive, variables=settings, clients=[node["inputs"] for node in clients])
        expected = f"forest, <lora:{target}:0.4>, <lora:other:0.8>"
        self.assertEqual([row["text"] for row in preview_clients(data)["clients"]],
                         [expected, "forest, <lora:other:0.8>", positive])

        graph = {"1": {"class_type": "PromptEnvy", "inputs": {
            "positive": positive, "negative": "", "seed": 23, "cleanup": False, "locked": False,
            "broadcast": True, "variables": json.dumps(settings),
        }}, "2": clients[0]}
        prepare({"prompt": graph})
        base = package.PromptEnvy().generate(**graph["1"]["inputs"])[0]
        self.assertEqual(base, positive)
        graph["2"]["inputs"]["director_prompt"] = base
        self.assertEqual(emit(graph["2"])[0], expected)
        self.assertEqual(emit(graph["2"])[2], [(target, .4, .4), ("other", .8, .8)])

        from promptenvy.records.history import validate_snapshot
        saved = validate_snapshot(dict(version=1, director="Main", mappings=[rule]))
        self.assertEqual(saved["mappings"][0]["source"], source.casefold())

    def test_relative_source_matches_bare_name_and_can_keep_same_lora(self):
        from promptenvy.comfy_nodes.director import mapping_table, map_loras
        filename = "tool.safetensors"
        rule = dict(name="Lower weight", family="Turbo", source="tools/" + filename,
                    path="tools/" + filename, weight=.4)
        table = mapping_table(dict(mappings=[rule]), client=True)
        self.assertEqual(map_loras(f"<lora:{filename}:1>", table, "Turbo", client=True),
                         f"<lora:tools/{filename}:0.4>")
        self.assertEqual(map_loras(f"<lora:other/{filename}:1>", table, "Turbo", client=True),
                         f"<lora:other/{filename}:1>")
        table = mapping_table(dict(mappings=[rule, dict(rule, source="other/" + filename)]), client=True)
        with self.assertRaisesRegex(ValueError, "Use its relative path"):
            map_loras(f"<lora:{filename}:1>", table, "Turbo", client=True)

    def test_broadcaster_prompt_rejects_circular_graph_link(self):
        graph = self.graph["prompt"]
        graph["1"]["inputs"]["caption"] = ["2", 0]
        graph["2"]["inputs"]["template"] = "{{Main.prompt}}"
        prepare(self.graph)
        self.assertNotIn("director_prompt", graph["2"]["inputs"])
        with self.assertRaisesRegex(ValueError, "Circular dependency"):
            emit(graph["2"])

    def test_variable_rolls_locks_and_errors(self):
        variables = [dict(name="A", template="{x|y|z}"), dict(name="B", template="__lighting__")]
        def values(seed=4):
            return preview_clients(dict(seed=seed, clients=[], variables=variables))["values"]
        initial = values()
        variants = set()
        for roll in range(16):
            variables[0]["roll"] = roll
            variants.add(values()["A"])
            self.assertEqual(initial["B"], values()["B"])
        self.assertGreater(len(variants), 1)
        variables[0]["locked"] = initial["A"]
        self.assertEqual(values(100)["A"], initial["A"])
        variables[1]["template"] = "{{B}}"
        with self.assertRaisesRegex(ValueError, "Circular"):
            values()

    def test_lora_mapping_per_consumer(self):
        import json
        settings = dict(family="SDXL", definitions=[], mappings=[
            dict(name="Character", family="SDXL", path="XL/alice.safetensors", weight=0.8),
            dict(name="Character", family="Krea2", path="KR/alice.safetensors", weight=-0.4),
            dict(name="Character", family="Flux", disabled=True)])
        graph = self.graph["prompt"]
        graph["1"]["inputs"].update(broadcast=True, variables=json.dumps(settings))
        graph["2"] = client("Hair", "portrait, {{LoRA.Character}}")
        graph["3"] = client("Base", "{{Hair}}", family="krea2")
        graph["4"] = client("Upscale", "{{Hair}}, detailed", family="Flux")
        prepare(self.graph)
        self.assertEqual(emit(graph["2"])[2], [("XL/alice.safetensors", .8, .8)])
        self.assertEqual(emit(graph["3"])[2], [("KR/alice.safetensors", -.4, -.4)])
        self.assertEqual(emit(graph["4"])[0], "portrait, detailed")
        self.assertEqual(emit(graph["4"])[2], [])
        self.assertEqual(emit(graph["3"])[3], "portrait")
        original = graph["2"]["inputs"]["snapshot"]
        settings["mappings"][1]["weight"] = 0.9
        graph["1"]["inputs"]["variables"] = json.dumps(settings)
        prepare(self.graph)
        self.assertEqual(original, graph["2"]["inputs"]["snapshot"])
        self.assertEqual(emit(graph["3"])[2][0][1], .9)
        result = package.PromptEnvy().generate("{{LoRA.Character}}", "", cleanup=False, locked=False,
                                               **graph["1"]["inputs"])
        self.assertEqual(result[3], emit(graph["2"])[2])
        preview = previews.preview(dict(positive="{{LoRA.Character}}", negative="", cleanup=False,
                                       seed=42, variables=settings))
        self.assertEqual(preview["positive"], result[0])

    def test_mapping_errors(self):
        from promptenvy.comfy_nodes.director import mapping_table, map_loras
        row = dict(name="Light", family="XL", path="one.safetensors")
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            mapping_table(dict(mappings=[row, row]))
        with self.assertRaisesRegex(ValueError, "relative"):
            mapping_table(dict(mappings=[dict(row, path="../invalid")]))
        with self.assertRaisesRegex(ValueError, "weight"):
            mapping_table(dict(mappings=[dict(row, weight=float("nan"))]))
        with self.assertRaisesRegex(ValueError, "No LoRA mapping"):
            map_loras("{{LoRA.Light}}", mapping_table(dict(mappings=[row])), "Flux")
