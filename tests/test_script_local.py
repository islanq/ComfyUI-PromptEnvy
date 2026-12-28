from pathlib import Path
import sys
from unittest import TestCase
from unittest.mock import patch

from test_node import package
from promptenvy.ai import comfy_ai, native_ai, native_models
from promptenvy.shared import script_settings as settings
from promptenvy.prompts.engine import resolve


class LocalScripts(TestCase):
    def test_binding(self):
        for order in ("As written", "Local text first", "Functions first"):
            text = "${thing={apples|oranges}}\nI like ${thing}, because ${thing} is my favorite thing.\n${thing}"
            result = resolve(text, 1, {}, order=order)
            self.assertEqual(result, "I like apples, because apples is my favorite thing.\napples")
            self.assertEqual(resolve("${thing=__fruit__}${if thing==pear?${thing}|__missing__}", 1, {},
                                     overrides={"fruit": ["pear"]}, order=order), "pear")
            self.assertEqual(resolve("${x=a}${if x==b?__missing__|__sky__}", 1, {},
                                     overrides={"sky": ["blue"]}, order=order), "blue")
            self.assertEqual(resolve("${x=3}{rand.int(${x},3)}", 1, {}, order=order), "3")
        self.assertEqual(resolve('${x=blue, red}{text.concat("colors: ${x}")}', 1, {}), "colors: blue, red")
        for text in ("${thing}", "${x=${x}}", "${x=a}${x=b}", "${if x==cat?yes|no}"):
            with self.assertRaises(ValueError):
                resolve(text, 1, {})

    def test_textgen(self):
        catalog = dict(models=["demo.safetensors"], encoder_types=["krea2"])
        with patch.object(comfy_ai, "discover", return_value=catalog), patch.object(
                comfy_ai, "infer", return_value=("gray, sky", "notes")) as infer:
            text = '${x={local.textGen("Summarize", "clouds, rain")}}\n${x} / ${x}'
            self.assertEqual(resolve(text, 3, {}), "gray, sky / gray, sky")
            infer.assert_called_once()
            data, messages, options = infer.call_args.args
            self.assertEqual(data["model"], "demo.safetensors")
            self.assertEqual(messages[1]["content"], "clouds, rain")
            self.assertFalse(infer.call_args.kwargs["queued"])
            with patch.dict(settings._profiles, {"job": ("", "PG", "", "As written", ("", "", "", 0))}):
                package.PromptEnvy().generate(text, "", 3, False, False, script_scope="job")
            self.assertTrue(infer.call_args.kwargs["queued"])
            self.assertEqual(infer.call_args.args[2]["seed"], options["seed"])
            self.assertFalse(settings.in_worker())

    def test_gguf(self):
        catalog = dict(entries={"hash":dict(backend="llama_cpp", role="Chat")})
        paths = {"hash":Path("/models/test.gguf")}
        response = {"choices":[{"message":{"content":"__literal__"}}]}
        with patch.dict(sys.modules, folder_paths=object()), patch.object(native_models, "discover", return_value=(
                catalog, paths)), patch.object(native_ai, "infer", return_value=response) as infer:
            text = '${obj=sky}{local.ggufGen("describe", ${obj}, "test.gguf", 5, 128, 0.8, 30, 0.9, -1, 4096)}'
            self.assertEqual(resolve(text, 2, {}), "__literal__")
            path, request, options = infer.call_args.args
            self.assertEqual(path, paths["hash"])
            self.assertEqual(request["messages"][1]["content"], "sky")
            self.assertEqual((request["seed"], request["max_tokens"]), (5, 128))
            self.assertEqual(options, dict(context=4096, layers=-1))
            with self.assertRaises(ValueError):
                resolve(text.replace("test.gguf", "other.gguf"), 2, {})

    def test_textgen_queue_without_settings_handle(self):
        from types import SimpleNamespace
        script = '{local.textGen("describe", "sky")}'
        node = package.PromptEnvy()
        args = dict(positive=script, negative="", locked=False)
        self.assertNotEqual(node.IS_CHANGED(**args), node.IS_CHANGED(**args))
        self.assertTrue(node.IS_CHANGED(positive=script, locked=True))
        self.assertEqual(node.IS_CHANGED(positive="sky", locked=False),
                         node.IS_CHANGED(positive="sky", locked=False))
        context = SimpleNamespace(get_executing_context=lambda: object())
        catalog = dict(models=["demo"], encoder_types=["krea2"])
        with patch.dict(sys.modules, {"comfy_execution.utils": context}), patch.object(
                comfy_ai, "discover", return_value=catalog), patch.object(
                comfy_ai, "infer", side_effect=[("blue", ""), ("gold", "")]) as infer:
            for expected in ("blue", "gold"):
                result = node.generate(**args, seed=1, cleanup=False, unique_id="23")
                self.assertTrue(infer.call_args.kwargs["queued"])
                self.assertEqual(result["result"][0], expected)
