"""Model details, speed averages and hash-verified Hugging Face matches, without network access."""
import hashlib
import json
from pathlib import Path
import struct
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch

from test_node import package
from promptenvy.ai import local_ai, model_info, native_ai, native_models, native_worker

ABILITIES = dict(writes=True, vision="")


class ModelInfo(TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        database = patch.object(model_info, "DATABASE", self.root / "user" / "models.sqlite3")
        database.start()
        self.addCleanup(database.stop)
        self.path = self.root / "Wizard-Vicuna-13B-Uncensored.Q5_K_M.gguf"
        text = lambda value: struct.pack("<Q", len(value)) + value.encode()
        self.path.write_bytes(b"GGUF" + struct.pack("<IQQ", 3, 0, 2) + text("general.architecture") + struct.pack("<I", 8) + text("llama") +
                              text("llama.context_length") + struct.pack("<II", 4, 40960))

    def describe(self):
        return model_info.describe({"a": self.path}, {"a": ABILITIES})["a"]

    def test_families(self):
        for name, family in (("qwen35-9b-heretic.gguf", "Qwen3.5"), ("qwen3vl_4b_bf16.safetensors", "Qwen3-VL"), ("qwen_3_8b", "Qwen3"),
                             ("qwen_2.5_vl_7b", "Qwen2.5-VL"), ("Meta-Llama-3.1-8B", "Llama"), ("wizardlm-1.0-uncensored-llama2-13b", "Wizard & Vicuna"),
                             ("umt5-xxl", "T5 & CLIP"), ("mystery", "Other")):
            self.assertEqual(model_info.family(name), family)

    def test_facts(self):
        info = self.describe()
        self.assertEqual((info["family"], info["parameters"], info["quant"], info["context"]), ("Wizard & Vicuna", "13B", "Q5_K_M", 40960))
        self.assertEqual(info["strengths"], ["Fewer refusals", "Long text", "Quick drafts"])
        self.assertEqual((info["speeds"], info["card"]), ([], None))

    def test_template_abilities(self):
        folder = self.root / "model"
        folder.mkdir()
        for template, expected in (("{% if tools %}{% if enable_thinking %}<think>", ("switch", True)), ("<think>", ("always", False)), ("{{ messages }}", ("", False))):
            (folder / "chat_template.jinja").write_text(template)
            model_info._facts.cache_clear()
            info = model_info.describe({"a": folder}, {"a": ABILITIES})["a"]
            self.assertEqual((info["thinking"], info["tools"]), expected)

    def test_speeds(self):
        body = dict(messages=[])
        with patch.object(native_ai.time, "monotonic", return_value=14):
            native_ai._record_speed(self.path, body, -1, dict(usage=dict(completion_tokens=40)), 10, 6)
            native_ai._record_speed(self.path, body, -1, dict(results=[dict(usage=dict(completion_tokens=30))] * 2), 12, None)
            native_ai._record_speed(self.path, dict(body, vision={}, images=["x"], enable_thinking=True), 0, {}, 11, None)
        text, images = self.describe()["speeds"]
        self.assertEqual(text.pop("recent"), [dict(seconds=4, rate=10, load=6), dict(seconds=1, rate=30, load=None)])
        self.assertEqual(text, dict(kind="Text", device="GPU", runs=3, seconds=2, rate=16.7, load=6, loads=1))
        images.pop("recent")
        self.assertEqual(images, dict(kind="Images with Thinking", device="CPU", runs=1, seconds=3, rate=None, load=None, loads=0))
        for _ in range(35):
            native_ai._record_speed(self.path, dict(body, speed_test=True), -1, dict(seconds=2, usage=dict(completion_tokens=100)), 0, None)
        test = self.describe()["speeds"][0]
        self.assertEqual((test["kind"], test["runs"], test["rate"], len(test["recent"])), ("Speed test", 35, 50, 30))

    def test_speed_test_is_the_same_for_every_model(self):
        from promptenvy.ai import comfy_ai
        catalog = dict(models=["a"], paths={"a": str(self.path)}, encoder_types=["krea2"])
        with patch.object(comfy_ai, "discover", return_value=catalog), patch.object(comfy_ai, "infer", return_value=("x", "")) as infer:
            result = local_ai.run(dict(provider="comfy", action="speed", model="a", encoder_type="krea2", prompt="mine", thinking=True))
        self.assertEqual(result, dict(speeds=[]))
        data, _, options = infer.call_args.args
        self.assertEqual((data["prompt"], data["thinking"], data["speed_test"], options["max_length"]), (local_ai.SPEED_TEST["prompt"], False, True, 128))
        with self.assertRaisesRegex(ValueError, "this computer"):
            local_ai.run(dict(provider="ollama", action="speed", model="a"))
        calls = []
        result = native_worker._measure(dict(max_tokens=128), lambda body: calls.append(body["max_tokens"]) or {})
        self.assertEqual((calls, set(result)), ([8, 128], {"seconds"}))

    def test_thinking_allowance_for_comfyui(self):
        from promptenvy.ai import comfy_ai
        catalog = dict(models=["a"], encoder_types=["krea2"])
        body = dict(provider="comfy", action="rewrite", model="a", encoder_type="krea2", side="positive", mode="Custom", instructions="Edit.", prompt="fox")
        with patch.object(comfy_ai, "discover", return_value=catalog), patch.object(comfy_ai, "infer", return_value=("x", "")) as infer:
            for options, budget in (dict(thinking=False), 0), (dict(thinking=True), 1536), (dict(thinking=True, effort="cram"), 12288):
                local_ai.run(dict(body, sampling=dict(max_length=100), **options))
                data, _, sent = infer.call_args.args
                self.assertEqual((data["thinking_budget"], sent["max_length"]), (budget, 100 + (budget and budget + local_ai.THINKING_CLOSE)))
            with self.assertRaisesRegex(ValueError, "thinking level"):
                local_ai.run(dict(body, thinking=True, effort="forever"))

    def test_thinking_limit(self):
        text = {1: "<think>", 2: "hm ", 3: "</think>", 4: "x"}
        decode, thought = lambda ids: "".join(text[i] for i in ids), {}
        def write(prompt, reply, budget=3):
            thought.clear()
            forced, ids, out = native_worker._thinking_limit(budget, decode, [4, 3], [3], thought), list(prompt), []
            for token in reply:
                out.append(forced(ids) or token)
                ids.append(out[-1])
            return out
        self.assertEqual(write([4], [1, 2, 2, 2, 2, 4, 4]), [1, 2, 2, 4, 3, 4, 4])
        self.assertTrue(thought["stopped"] and "seconds" in thought)
        self.assertEqual(write([4, 1], [2] * 6), [2, 2, 2, 4, 3, 2])
        self.assertEqual(write([4], [1, 3, 4, 4, 4]), [1, 3, 4, 4, 4])
        self.assertTrue("seconds" in thought and not thought.get("stopped"))
        self.assertEqual(write([4], [4] * 5), [4] * 5)
        self.assertNotIn("seconds", thought)
        body = dict(messages=[], enable_thinking=True, thinking_level="Heavy")
        for stopped in (True, False):
            native_ai._record_speed(self.path, body, -1, dict(thought=dict(seconds=3, stopped=stopped)), 0, None)
        native_ai._record_speed(self.path, body, -1, dict(thought={}), 0, None)
        self.assertEqual(self.describe()["thoughts"], [dict(kind="Heavy", device="GPU", runs=2, think=3.0, stopped=1)])

    def test_gguf_answers_after_its_thinking_limit(self):
        class Model:
            words, n_tokens, input_ids = ["<think>"], 1, [0]
            def add(self, word):
                self.words.append(word)
                self.input_ids, self.n_tokens = [*range(len(self.words))], len(self.words)
            def create_chat_completion(self, **options):
                for word in thoughts:
                    self.add(word)
                    yield dict(choices=[dict(delta=dict(content=word), finish_reason=None)])
            def create_completion(self, prompt, **options):
                self.continued = prompt, options
                yield dict(choices=[dict(text="a fox", finish_reason="stop")])
            def detokenize(self, ids, special): return "".join(self.words[i] for i in ids).encode()
            def tokenize(self, text, **_): return [99]
        thoughts, model = ["hm "] * 9, Model()
        reply = native_worker._collect(model, dict(messages=[], max_tokens=10, seed=1), False, 4)
        self.assertEqual(local_ai._split_reply(reply["choices"][0])[0], "a fox")
        self.assertEqual(model.continued, ([0, 1, 2, 3, 4, 99], dict(max_tokens=6, seed=1, stream=True)))
        self.assertTrue(reply["thought"]["stopped"])
        thoughts, model = ["hm ", "</think>", "a ", "red ", "fox "], Model()
        model.words = ["<think>"]
        reply = native_worker._collect(model, dict(messages=[], max_tokens=10), False, 3)
        self.assertEqual(reply["choices"][0]["message"]["content"], "hm </think>a red fox ")
        self.assertNotIn("stopped", reply["thought"])

    def test_min_length_blocks_the_end_then_stops_blocking(self):
        calls = []
        def generate(tokens, logit_bias=None, **options):
            calls.append((tokens[:], logit_bias, options))
            for token in range(len(tokens), 99):
                yield token
        longer = native_worker._at_least(generate, 3, 7)
        written = longer([0, 1], seed=5)
        self.assertEqual([next(written) for _ in range(5)], [2, 3, 4, 5, 6])
        self.assertEqual(calls, [([0, 1], {7: float("-inf")}, dict(seed=5)), ([0, 1, 2, 3, 4], None, dict(seed=5))])
        # An answer continued from its thoughts has already written enough.
        next(longer([0]))
        self.assertEqual(calls[2:], [([0], None, {})])

    def test_reply_length(self):
        reply = lambda text, finish="stop": dict(choices=[dict(message=dict(content=text), finish_reason=finish)])
        save = lambda result, **body: native_ai._record_speed(self.path, dict(body, messages=[]), -1, result, 0, None)
        save(reply("<think>one two three</think>\n\na red fox"))
        save(dict(results=[reply("fox"), reply("cut off here", "length"), reply("<think>never done")]))
        save(reply("a timed story"), speed_test=True)
        self.assertEqual(self.describe()["lengths"], [dict(device="GPU", runs=2, words=2.0, characters=6)])
        save(dict(text="red fox"), comfy_root="x")
        self.assertIn(dict(device="ComfyUI", runs=1, words=2.0, characters=7), self.describe()["lengths"])

    def test_dings_and_reply_counts(self):
        body = dict(provider="native", action="rewrite", model="a", side="positive", mode="Custom", instructions="Return only the prompt.",
                    prompt="a cabin", template="Film look", sampling=dict(temperature=0.7), thinking=False)
        answer = dict(choices=[dict(message=dict(content="Here is a descriptive scene of a cabin"), finish_reason="stop")])
        catalog = dict(models=["a"], entries={"a": {}})
        with patch.object(native_models, "discover", return_value=(catalog, {"a": self.path})), patch.object(native_ai, "infer", return_value=answer), \
                patch.dict("sys.modules", folder_paths=SimpleNamespace()):
            reply = local_ai.run(body)
            local_ai.run(dict(body, thinking=True))
            local_ai.run({k: v for k, v in body.items() if k != "template"})
            ask = lambda **data: local_ai.run(dict(provider="native", action="ding", model="a", **data))
            saved = ask(settings=reply["settings"], reply=reply["text"], messages=[dict(role="user", content="Return only the prompt.")], sampling=dict(seed=3))
            self.assertEqual(ask(id=saved["id"], reason="Added extra text")["dings"][0]["reason"], "Added extra text")
            info = self.describe()
            self.assertEqual({r["settings"]["Thinking"]: r["count"] for r in info["replies"]}, {"Off": 1, "Medium": 1})
            ding, = info["dings"]
            self.assertIn(dict(settings=ding["settings"], count=1), info["replies"])
            self.assertEqual((ding["settings"]["Instructions"], ding["settings"]["Temperature"], ding["reply"], ding["sampling"]),
                             ("Film look", "0.7", reply["text"], dict(seed=3)))
            with self.assertRaisesRegex(ValueError, "went wrong"):
                ask(id=saved["id"], reason="Nope")
            with self.assertRaisesRegex(ValueError, "can't be recorded"):
                ask(reply="x")
            self.assertEqual(ask(id=saved["id"])["dings"], [])

    def test_kept_replies_and_flags(self):
        body = dict(provider="native", action="rewrite", model="a", side="positive", mode="Rewrite", instructions="",
                    prompt="a cabin", template="Rewrite", sampling=dict(temperature=0.7), thinking=False)
        answer = lambda text, finish="stop": dict(choices=[dict(message=dict(content=text), finish_reason=finish)])
        catalog = dict(models=["a"], entries={"a": {}})
        infer = Mock()
        with patch.object(native_models, "discover", return_value=(catalog, {"a": self.path})), patch.object(native_ai, "infer", infer), \
                patch.dict("sys.modules", folder_paths=SimpleNamespace()):
            def write(reply, **changes):
                infer.return_value = reply
                return local_ai.run(dict(body, **changes))
            keep = lambda settings: local_ai.run(dict(provider="native", action="keep", model="a", settings=settings))["outcomes"]
            counts = lambda: {row["kind"]: row["count"] for row in self.describe()["outcomes"]}
            settings = write(answer("a log cabin in snow"))["settings"]
            write(answer("I'm sorry, but I can't help with that."))
            with self.assertRaises(local_ai.IncompleteReply):
                write(answer("A cabin."))
            # A reply that was cut off says nothing about the model.
            with self.assertRaises(local_ai.IncompleteReply):
                write(answer("a log", "length"))
            # Several choices are one try, because only one of them can be kept.
            write(dict(results=[answer("Here is a cabin in snow"), answer("a cabin"), answer("a warm cabin")]), runs=3)
            self.assertEqual(counts(), {"Tries": 4, "Replies": 6, "Refused": 1, "Unchanged": 2, "Added extra text": 1})
            keep(settings)
            self.assertEqual(counts()["Kept"], 1)
            # Only counted settings can be kept, and never more often than they were tried.
            for wanted in (dict(settings, Thinking="Heavy"), *[settings] * 5):
                keep(wanted)
            self.assertEqual((counts()["Kept"], counts()["Tries"]), (4, 4))
            with self.assertRaisesRegex(ValueError, "can't be counted"):
                keep(None)
            # Requests outside Zen and prompt tests aren't tries.
            write(answer("a log cabin"), template=None)
            self.assertEqual(counts()["Tries"], 4)

    def test_reply_flags(self):
        for text, flag in (("I'm sorry, but I can't help with that request.", "Refused"), ("I cannot create that content.", "Refused"),
                           ("As an AI, I don't have opinions.", "Refused"), ("Here is a cabin", "Added extra text"),
                           ("a cabin\nLet me know if you'd like changes!", "Added extra text"), ("a cabin, I can't sleep", None),
                           ("a sorry-looking cabin", None), ("a neon sign that says \"sorry, we are closed\"", None), ("a cabin", None)):
            self.assertEqual(model_info.reply_flag(text), flag, text)

    def test_prompt_tests(self):
        run = lambda action, **data: local_ai.run(dict(provider="native", model="a", action=action, **data))
        embedder = self.root / "bge.gguf"
        vectors = {"red fox": [1.0, 0.0], "a red fox": [0.6, 0.8]}
        def infer(path, body, options):
            if "input" in body:
                return dict(data=[dict(index=i, embedding=vectors[text]) for i, text in enumerate(body["input"])])
            sent.append(body)
            return dict(choices=[dict(message=dict(content="a red fox"), finish_reason="stop")])
        sent, catalog = [], dict(models=["a", "e"], entries={})
        with patch.object(native_models, "discover", return_value=(catalog, {"a": self.path, "e": embedder})), patch.object(native_ai, "infer", side_effect=infer), \
                patch.dict("sys.modules", folder_paths=SimpleNamespace()):
            self.assertEqual(len(run("tests", examples=True)["tests"]), 4)
            self.assertEqual(len(run("tests", examples=True)["tests"]), 4)
            test = dict(name="Fox", instructions="Return only the prompt.", prompt="fox", expected="red fox")
            key = run("tests", tests=[test])["tests"][-1]["id"]
            ids = [run("evaluate", test=key, temperature=t, thinking=False)["id"] for t in (0, 0.7)]
            self.assertEqual([body["temperature"] for body in sent], [0, 0.7])
            local_ai.run(dict(provider="native", action="score", model="e", ids=ids))
            first, second = run("tests")["results"]
            self.assertEqual((first["file"], first["embedder"], first["score"], first["reply"]), (str(self.path), str(embedder), 0.6, "a red fox"))
            self.assertIs(first["extra"], False)
            self.assertEqual((first["settings"]["Temperature"], second["settings"]["Temperature"]), ("0", "0.7"))
            run("evaluate", test=key, temperature=0)
            self.assertEqual(sorted(r["score"] or 0 for r in run("tests")["results"]), [0, 0.6])
            with patch.object(local_ai, "_split_reply", side_effect=local_ai.IncompleteReply("cut off")):
                cut = run("evaluate", test=key, temperature=1)["id"]
            local_ai.run(dict(provider="native", action="score", model="e", ids=[cut]))
            self.assertEqual([(r["reply"], r["score"]) for r in run("tests")["results"] if r["id"] == cut], [("", 0)])
            self.assertEqual(run("tests", id=key, test=dict(test, expected="a fox"))["results"], [])
            self.assertEqual(len(run("tests", id=key, remove=True)["tests"]), 4)
            for bad in (dict(tests=[dict(prompt="x")]), dict(tests="x")):
                with self.assertRaises(ValueError):
                    run("tests", **bad)
            with self.assertRaisesRegex(ValueError, "removed"):
                run("evaluate", test=key)

    def test_delete(self):
        parts = [self.root / f"big-0000{n}-of-00002.gguf" for n in (1, 2)]
        for part in parts:
            part.write_bytes(b"GGUF")
        folder = self.root / "folder"
        (folder / "inner").mkdir(parents=True)
        with patch.object(model_info, "recycle") as recycle, patch.object(native_ai, "let_go") as let_go:
            model_info.lock(self.path, True)
            self.assertTrue(self.describe()["locked"])
            with self.assertRaisesRegex(ValueError, "locked"):
                model_info.delete(self.path, [], [])
            for others, roots in (([folder / "inner" / "a.gguf"], []), ([], [folder])):
                with self.assertRaisesRegex(ValueError, "other models"):
                    model_info.delete(folder, others, roots)
            let_go.side_effect = ValueError("in use")
            with self.assertRaisesRegex(ValueError, "in use"):
                model_info.delete(folder, [], [])
            recycle.assert_not_called()
            let_go.side_effect = None
            model_info.lock(self.path, False)
            model_info.record(self.path, "Text", "GPU", 1, 1, 1, None)
            self.assertTrue(model_info.delete(self.path, [], [self.root])["deleted"])
            recycle.assert_called_once_with([self.path])
            self.assertEqual(self.describe()["speeds"], [])
            model_info.delete(parts[0], [], [self.root])
            self.assertEqual(sorted(recycle.call_args.args[0]), parts)
            recycle.side_effect = OSError
            with self.assertRaisesRegex(ValueError, "Could not delete"):
                model_info.delete(self.path, [], [])

    def test_lookup_needs_the_same_hash(self):
        # Only the last two folder names may be sent, because models are often kept in owner/model folders.
        folder = self.root / "maker" / "model"
        folder.mkdir(parents=True)
        self.path = self.path.rename(folder / self.path.name)
        digest = hashlib.sha256(self.path.read_bytes()).hexdigest()
        served = {"right/model": digest, "wrong/model": "0" * 64}

        def fetch(url, limit=0):
            url = url.removeprefix(model_info.HUB)
            if "search=" in url:
                return json.dumps([dict(id=repo, siblings=[]) for repo in ("wrong/model", "right/model")]).encode()
            if url.startswith("api/search"):
                return b'{"hits": []}'
            if url == "maker/original/raw/main/README.md":
                return b"---\nlicense: x\n---\n# Title\n\n| a | b |\n\nA **careful** storyteller that keeps its descriptions grounded, warm and [vivid](http://x)."
            if url.startswith("api/models/") and (repo := url[11:].split("?")[0]) in served:
                return json.dumps(dict(id=repo, siblings=[dict(rfilename="a.gguf", lfs=dict(sha256=served[repo]))], downloads=5,
                                       cardData=dict(base_model="maker/original", license="mit"),
                                       tags=["base_model:quantized:maker/original", "roleplay"])).encode()
            raise ValueError("No public match found")

        with patch.object(model_info, "_fetch", side_effect=fetch) as call:
            card = model_info.lookup(self.path, ABILITIES)["card"]
            self.assertEqual((card["repo"], card["base"], card["license"]), ("right/model", "maker/original", "mit"))
            self.assertEqual(card["text"], "A careful storyteller that keeps its descriptions grounded, warm and vivid.")
            self.assertIn("Creative writing", self.describe()["strengths"])
            self.assertFalse(any(self.root.name in c.args[0] for c in call.call_args_list))
            del served["right/model"]
            self.assertTrue(model_info.lookup(self.path, ABILITIES)["card"]["missing"])
        with patch.object(model_info, "_fetch", side_effect=ValueError("Could not reach provider")), self.assertRaises(ValueError):
            model_info.lookup(self.path, ABILITIES)

    def test_lookup_accepts_listed_models_only(self):
        with patch.object(native_models, "discover", return_value=(dict(models=["a"], entries={"a": {}}), {"a": self.path})), \
             patch.dict("sys.modules", folder_paths=SimpleNamespace(models_dir="m", folder_names_and_paths={}, get_folder_paths=None)), patch.object(model_info, "lookup", return_value="found") as call:
            self.assertEqual(local_ai.run(dict(provider="native", action="lookup", model="a")), "found")
            self.assertEqual(call.call_args.args[0], self.path)
            for action in ("lookup", "lock", "delete"):
                with self.assertRaisesRegex(ValueError, "Rescan"):
                    local_ai.run(dict(provider="native", action=action, model="../secret"))
