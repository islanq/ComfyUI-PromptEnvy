import sys
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch

from test_node import package
from promptenvy import comfy_ai


class TextGenLifecycle(TestCase):
    def test_private_encoder_lifetime(self):
        events = []
        other = SimpleNamespace(owner=object(), release=Mock())
        states = [other]
        manager = SimpleNamespace(EPHEMERAL_MODELS=states,
            unload_model_and_clones=lambda p, unload_additional_models: events.append(
                ("unload", p, unload_additional_models)))
        loader = Mock()
        clips = [SimpleNamespace(patcher=object()) for _ in range(2)]
        loader.load_clip.side_effect = [(clip,) for clip in clips]

        def generate(clip, **sampling):
            states.append(SimpleNamespace(owner=clip.patcher,
                release=lambda: events.append(("release", clip.patcher))))
            if clip is clips[0]:
                raise RuntimeError("generation failed")
            self.assertEqual(sampling, comfy_ai.sampling({}))
            return [42]

        for clip in clips:
            clip.tokenize = Mock(return_value=clip)
            clip.generate = generate
            clip.decode = Mock(return_value="<think>notes</think>sunset")

        sd = SimpleNamespace(load_clip=lambda: None)
        modules = {"comfy.sd": sd, "nodes": SimpleNamespace(CLIPLoader=lambda: loader),
                   "server": SimpleNamespace(PromptServer=SimpleNamespace(instance=object())),
                   "comfy": SimpleNamespace(model_management=manager, sd=sd)}
        catalog = dict(models=["demo"], encoder_types=["krea2"])
        args = (dict(model="demo", encoder_type="krea2"), [{"content":"write"}, {"content":"sky"}],
                comfy_ai.sampling({}))
        with patch.dict(sys.modules, modules), patch.object(comfy_ai, "discover", return_value=catalog):
            with self.assertRaisesRegex(ValueError, "generation failed"):
                comfy_ai.infer(*args, queued=True)
            self.assertEqual(comfy_ai.infer(*args, queued=True), ("sunset", "notes"))
        self.assertEqual(events, [event for clip in clips for event in (
            ("release", clip.patcher), ("unload", clip.patcher, False))])
        other.release.assert_not_called()
        self.assertEqual(comfy_ai.status()["phase"], "Idle")

    def test_generation_does_not_leak_thread_state(self):
        import threading
        from contextlib import nullcontext
        local = threading.local()
        parent = threading.current_thread()
        threads = []

        def native(*args, queued):
            self.assertTrue(queued)
            self.assertFalse(hasattr(local, "state"))
            local.state = True
            threads.append(threading.current_thread())
            return "sunset", ""

        with patch.dict(sys.modules, {"torch": SimpleNamespace(inference_mode=nullcontext)}), \
                patch.object(comfy_ai, "_infer", side_effect=native):
            for _ in range(2):
                self.assertEqual(comfy_ai.infer({}, [], {}, queued=True), ("sunset", ""))
                self.assertIsNot(parent, threads[-1])
                self.assertFalse(threads[-1].is_alive())
                self.assertFalse(hasattr(local, "state"))

    def test_only_private_queue_encoder_disables_dynamic_loading(self):
        def load_clip(ckpt_paths, embedding_directory, clip_type, disable_dynamic=False):
            return ckpt_paths, embedding_directory, clip_type, disable_dynamic

        sd = SimpleNamespace(load_clip=load_clip, CLIPType=SimpleNamespace(KREA2=42, STABLE_DIFFUSION=0))
        paths = SimpleNamespace(get_full_path_or_raise=lambda folder, name: folder + "/" + name,
                                get_folder_paths=lambda folder: [folder])
        standard = Mock()
        standard.load_clip.return_value = ("standard",)
        with patch.dict(sys.modules, {"comfy": SimpleNamespace(sd=sd), "comfy.sd": sd,
                                      "folder_paths": paths, "nodes": SimpleNamespace(CLIPLoader=lambda: standard)}):
            self.assertEqual(comfy_ai._load_encoder("demo", "krea2", True),
                             (["text_encoders/demo"], ["embeddings"], 42, True))
            self.assertEqual(comfy_ai._load_encoder("demo", "krea2", False), "standard")
            standard.load_clip.assert_called_once_with("demo", type="krea2")

    def test_zen_direct_sampling(self):
        def generate(tokens, seed, mtp, do_sample):
            self.assertEqual((tokens, seed, mtp, do_sample), ([1], 27, False, False))
            return [2]

        clip = SimpleNamespace(tokenize=Mock(return_value=[1]), generate=generate,
                               decode=lambda ids: "sky" if ids == [1] else "sunset")
        server = Mock()
        server.prompt_queue.get_tasks_remaining.return_value = 0
        data = dict(model="demo", encoder_type="krea2", mtp="off", use_default_template=False)
        catalog = dict(models=["demo"], encoder_types=["krea2"])
        messages = [{"content":"write"}, {"content":"sky"}]
        options = comfy_ai.sampling({"sampling":{"seed":27, "do_sample":False}})
        with patch.dict(sys.modules, {"server": SimpleNamespace(PromptServer=SimpleNamespace(instance=server))}), \
                patch.object(comfy_ai, "discover", return_value=catalog), \
                patch.object(comfy_ai, "_load_encoder", return_value=clip):
            self.assertEqual(comfy_ai.infer(data, messages, options), ("sunset", ""))
            clip.tokenize.assert_called_once_with("write\n\nsky", min_length=1, skip_template=True,
                                                  system_prompt="", thinking=False)
            clip.decode = lambda ids: "<think>unfinished"
            with self.assertRaisesRegex(ValueError, "during thinking"):
                comfy_ai.infer(data, messages, options)
