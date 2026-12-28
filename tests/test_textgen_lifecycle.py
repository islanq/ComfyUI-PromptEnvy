import sys
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch

from test_node import package
from promptenvy.ai import comfy_ai


class TextGenLifecycle(TestCase):
    def test_zen_direct_sampling(self):
        def generate(tokens, seed, mtp, do_sample):
            self.assertEqual((tokens, seed, mtp, do_sample), ([1], 27, False, False))
            return [2]

        clip = SimpleNamespace(tokenize=Mock(return_value=[1]), generate=generate,
                               decode=lambda ids: "sky" if ids == [1] else "sunset")
        data = dict(model="demo", encoder_type="krea2", mtp="off", use_default_template=False)
        messages = [{"content":"write"}, {"content":"sky"}]
        options = comfy_ai.sampling({"sampling":{"seed":27, "do_sample":False}})
        self.assertEqual(comfy_ai._generate(clip, data, messages, options), ("sunset", ""))
        clip.tokenize.assert_called_once_with("write\n\nsky", min_length=1, skip_template=True,
                                              system_prompt="", thinking=False)
        clip.decode = lambda ids: "<think>unfinished"
        with self.assertRaisesRegex(ValueError, "during thinking"):
            comfy_ai._generate(clip, data, messages, options)

    def test_worker_failure_does_not_retry_in_server(self):
        from promptenvy.ai import native_ai
        server = Mock()
        server.prompt_queue.get_tasks_remaining.return_value = 0
        folders = SimpleNamespace(__file__="/comfy/folder_paths.py", get_folder_paths=lambda kind: ["/embeddings"],
                                  get_full_path_or_raise=lambda kind, name: "/models/demo.safetensors")
        modules = dict(folder_paths=folders, server=SimpleNamespace(PromptServer=SimpleNamespace(instance=server)))
        with patch.dict(sys.modules, modules), patch.object(comfy_ai, "_generate") as generate, patch.object(
                native_ai, "_launch", side_effect=[ValueError("worker failed"), dict(text="sunset", reasoning="")]) as launch:
            args = (dict(model="demo.safetensors", encoder_type="krea2", use_default_template=False), [], {})
            with self.assertRaisesRegex(ValueError, "worker failed"):
                comfy_ai.infer(*args)
            self.assertEqual(comfy_ai.infer(*args), ("sunset", ""))
            self.assertEqual(launch.call_count, 2)
            self.assertFalse(launch.call_args.args[1]["use_default_template"])
            self.assertEqual(launch.call_args.args[1]["embeddings"], ["/embeddings"])
            generate.assert_not_called()
