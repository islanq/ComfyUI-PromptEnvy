import json
from unittest import TestCase
from unittest.mock import patch

from test_node import package
from promptenvy.api import prompt_queue
from test_director import client, emit
from promptenvy.comfy_nodes.director import prepare
from promptenvy.comfy_nodes.seeds import EnvySeed, MAX


class SeedTests(TestCase):
    def test_random_shared_once_and_explicit_priority(self):
        graph = {
            "a": dict(class_type="EnvySeed", inputs=dict(identity="A", seed=-1)),
            "b": dict(class_type="EnvySeed", inputs=dict(identity="B", seed=0)),
            "main": dict(class_type="PromptEnvy", inputs=dict(seed=1, broadcast=True)),
            "passive": client("Face", "face"),
            "chosen": client("Eyes", "eyes", seed_source="b"),
            "wired": client("Detail", "detail", seed_source="b", seed_value=["a", 0]),
            "local": client("Solo", "solo", mode="Standalone", seed_source="local", seed_value=17),
            "wired_main": dict(class_type="PromptEnvy", inputs=dict(seed=["b", 0], broadcast=False)),
        }
        with patch("promptenvy.comfy_nodes.seeds.secrets.randbits", return_value=MAX) as draw:
            prepare(dict(prompt=graph))
            draw.assert_called_once_with(53)
        self.assertEqual(graph["main"]["inputs"]["seed"], MAX)
        self.assertEqual(EnvySeed().emit(**graph["a"]["inputs"])["result"], (MAX,))
        self.assertEqual(emit(graph["passive"])[1], MAX)
        self.assertEqual(emit(graph["wired"])[1], MAX)
        self.assertEqual(emit(graph["chosen"])[1], 0)
        self.assertEqual(emit(graph["local"])[1], 17)
        self.assertEqual(graph["wired_main"]["inputs"]["seed"], 0)

    def test_broadcast_draw_reaches_only_queuing_browser(self):
        from unittest.mock import Mock
        send = Mock()
        for value in (0, 421727002165313, MAX):
            graph = {"8": dict(class_type="EnvySeed", inputs=dict(seed=-1, identity="Main")),
                     "9": dict(class_type="EnvySeed", inputs=dict(seed=123, identity="Fixed")),
                     "1": dict(class_type="PromptEnvy", inputs=dict(seed=2, seed_source="8"))}
            with patch("promptenvy.comfy_nodes.seeds.secrets.randbits", return_value=value) as draw:
                prompt_queue.prepare_queue(dict(prompt=graph, client_id="browser"), send)
                draw.assert_called_once()
            self.assertEqual(graph["1"]["inputs"]["seed"], value)
            send.assert_called_once_with("promptenvy-seeds", {"stamp":graph["8"]["envy_draw_time"], "draws":[
                {"id":"8", "seed":value, "identity":"Main"}]}, "browser")
            send.reset_mock()
        graph["8"]["inputs"]["seed"] = -1
        prompt_queue.prepare_queue(dict(prompt=graph), send)
        send.assert_not_called()

    def test_external_master(self):
        variables = json.dumps([dict(name="Hair", template="{silver|red}")])
        graph = {
            "seed": dict(class_type="OtherSeed", inputs={}),
            "main": dict(class_type="PromptEnvy", inputs=dict(seed=["seed", 0], variables=variables)),
            "face": client("Face", "{{Hair}}", seed_mode="inherit"),
            "crop": client("Crop", "{{Face}}", seed_mode="offset", seed_value=1),
        }
        prepare(dict(prompt=graph))
        for key in ("face", "crop"):
            fields = graph[key]["inputs"]
            self.assertEqual(fields["master_seed"], ["seed", 0])
            fields["master_seed"] = 21
        expected = package.PromptEnvy().generate("{{Hair}}", "", 21, False, False,
                                                 broadcast=True, variables=variables)[0]
        self.assertEqual(emit(graph["face"])[:2], (expected, 21))
        self.assertEqual(emit(graph["crop"])[:2], (expected, 22))

    def test_preview_output(self):
        output = package.SeedPreview().preview_branch(positive="{{caption}}", caption="tree",
            negative="blur", seed=123, locked=False, cleanup=False, unique_id="preview")
        data = json.loads(output["ui"]["envy_preview"][0])
        self.assertEqual((data["seed"], data["positive"]), (123, "tree"))
        self.assertNotIn("promptenvy_run", output["ui"])

    def test_external_client_reference(self):
        graph = {
            "src": dict(class_type="OtherSeed", inputs={}),
            "main": dict(class_type="PromptEnvy", inputs=dict(seed=9)),
            "hair": client("Hair", "{silver|red}", seed_value=["src", 0]),
            "crop": client("Crop", "{{Hair}} hair", seed_mode="inherit"),
            "other": client("Other", "sky"),
        }
        prepare(dict(prompt=graph))
        self.assertEqual(graph["crop"]["inputs"]["peer_seed_1"], ["src", 0])
        self.assertNotIn("peer_seed_1", graph["other"]["inputs"])
        graph["crop"]["inputs"]["peer_seed_1"] = 81
        graph["hair"]["inputs"]["seed_value"] = 81
        hair, seed, *_ = emit(graph["hair"])
        self.assertEqual(seed, 81)
        self.assertEqual(emit(graph["crop"])[:2], (hair + " hair", 9))
