from contextlib import closing
import json
import os
import sqlite3
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch

from test_node import package
from promptenvy.comfy_nodes import director
from promptenvy.lora import loras


class LoRATests(TestCase):
    def test_existing_outputs_and_stack(self):
        node = package.PromptEnvy()
        self.assertEqual(node.RETURN_NAMES[:3], ("positive", "negative", "metadata"))
        text = "sky, <lora:Krea/light.safetensors:-0.5>, mist, <lora-off:skip:1>"
        neg = "<lora:detail:1:0.2>, noise, <lora:none:0>"
        output = node.generate(text, neg, 7, False, False, unique_id="1")["result"]
        self.assertEqual(output[0], text.split(", <lora-off")[0])
        self.assertEqual(output[1], neg)
        self.assertEqual(output[3], [("Krea/light.safetensors", -.5, -.5), ("detail", 1, .2)])
        self.assertEqual(output[4:7], ("sky, mist", "noise", None))
        locked = node.generate(text, neg, 7, True, True)
        self.assertEqual(locked[0], text)
        self.assertEqual(locked[3:7], output[3:7])
        self.assertEqual(loras.extract(" untouched, ,  ", ""), ([], " untouched, ,  ", ""))

    def test_logging_fallback_is_client_specific(self):
        loras.set_display("viewer", True)
        for kind in ("PromptEnvyApplyLoRAs", "EnvyAdaptationLoader"):
            fields = {}
            data = {"prompt":{"1":{"class_type":kind, "inputs":fields}}}
            director.prepare(dict(data, client_id="other"))
            self.assertNotIn("display_loras", fields)
            director.prepare(dict(data, client_id="viewer"))
            self.assertIs(fields["display_loras"], True)
            fields["display_loras"] = False
            director.prepare(dict(data, client_id="viewer"))
            self.assertIs(fields["display_loras"], False)
        loras.set_display("viewer", False)

    def test_loader(self):
        node = package.NODE_CLASS_MAPPINGS["PromptEnvyApplyLoRAs"]()
        self.assertEqual(node.apply_stack("model", [], "clip"), ("model", "clip"))
        folders = Mock()
        folders.get_filename_list.return_value = ["A/light.safetensors", "B/light.safetensors"]
        load = Mock(side_effect=lambda model, clip, name, m, c:
                    (model + [m], clip + [c] if clip is not None else None))
        with patch.dict(sys.modules, folder_paths=folders,
                        nodes=SimpleNamespace(LoraLoader=lambda: SimpleNamespace(load_lora=load))):
            stack = [(r"A\light", .5, .7), ("B/light.safetensors", -1, 0)]
            with self.assertLogs(level="WARNING") as warnings:
                self.assertEqual(node.apply_stack([], stack + [("missing", 1, 1)], []), ([.5, -1], [.7, 0]))
            self.assertIn("missing", warnings.output[0])
            self.assertIn("removing", warnings.output[0])
            load.reset_mock()
            self.assertEqual(node.apply_stack([], stack, []), ([.5, -1], [.7, 0]))
            self.assertEqual(load.call_args_list[0].args[2], "A/light.safetensors")
            self.assertEqual(node.apply_stack([], stack), ([.5, -1], None))
            self.assertEqual(load.call_args_list[-2].args[4], 0)
            info = node.apply_stack([], stack, [], unique_id="2")
            self.assertEqual(info["ui"]["promptenvy_applied"], ["A/light.safetensors", "B/light.safetensors"])

    def test_invalid_and_ambiguous(self):
        for name in ("../light", "/tmp/light", r"C:\light"):
            with self.assertRaises(ValueError):
                loras.resolve_stack([(name, 1, 1)], ["light.pt", "light.safetensors"])
        with self.assertRaises(ValueError):
            loras.resolve_stack([("light.pt", float("nan"), 1)], ["light.pt"])

    def test_disappeared_file_is_skipped_but_corrupt_file_is_not(self):
        folders = SimpleNamespace(get_filename_list=lambda _: ["gone.safetensors", "ok.safetensors"])
        load = Mock(side_effect=[FileNotFoundError("gone"), ("patched", "clip")])
        with patch.dict(sys.modules, folder_paths=folders,
                        nodes=SimpleNamespace(LoraLoader=lambda: SimpleNamespace(load_lora=load))):
            with self.assertLogs(level="WARNING"):
                result = loras.ApplyLoRAs().apply_stack("model", [("gone.safetensors", 1, 1), ("ok.safetensors", 1, 1)], "clip", unique_id="1")
            self.assertEqual(result["result"], ("patched", "clip"))
            self.assertEqual(result["ui"]["promptenvy_applied"], ["ok.safetensors"])
            load.side_effect = RuntimeError("corrupt weights")
            with self.assertRaisesRegex(RuntimeError, "corrupt weights"):
                loras.ApplyLoRAs().apply_stack("model", [("ok.safetensors", 1, 1)], "clip")

    def test_registered_folders(self):
        with TemporaryDirectory() as tmp:
            path = Path(tmp)
            config = path / "lora_paths.txt"
            config.write_text(f"# ignore\n\n{path}\n{path / 'missing'}\n", encoding="utf-8-sig")
            folders = Mock()
            loras.register_paths(folders, config)
            calls = folders.add_model_folder_path.call_args_list
            self.assertEqual([c.args[0] for c in calls], ["loras", "loras"])
            folders.get_folder_paths.return_value = [c.args[1] for c in calls]
            self.assertEqual([r["state"] for r in loras.roots(folders)], ["Available", "Missing"])

    def test_local_metadata(self):
        import json
        from promptenvy.lora.lora_info import metadata, HEADER_LIMIT
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "light.safetensors"
            header = json.dumps({"__metadata__": {
                "modelspec.title":"Light",
                "trigger_words":json.dumps(["sun", "rain", "__unsafe__", "<lora:bad:1>"]),
                "ss_tag_frequency":json.dumps({"a":{"sun":8, "sky":3}, "b":{"sky":6}}),
            }}).encode()
            path.write_bytes(len(header).to_bytes(8, "little") + header + b"weights")
            path.with_suffix(".civitai.info").write_text(json.dumps(
                {"baseModel":"Krea2", "trainedWords":["Sun", "glow"]}))
            result = metadata(path)
            self.assertEqual(result["triggers"], ["Sun", "glow", "rain"])
            self.assertEqual(result["training"], [("sky", 9)])
            self.assertEqual(result["base"], "Krea2")
            self.assertEqual(result["title"], "Light")
            path.write_bytes((HEADER_LIMIT + 1).to_bytes(8, "little") + header)
            self.assertFalse(metadata(path)["title"])
            path.write_bytes(b"bad")
            path.with_suffix(".civitai.info").write_text("bad")
            self.assertFalse(metadata(path)["triggers"])

    def test_lora_usage(self):
        from promptenvy.records.history import history
        with TemporaryDirectory() as tmp:
            file = Path(tmp) / "light.safetensors"
            file.touch()
            os.utime(file, (1700000000, 1700000000))
            folders = Mock()
            folders.get_filename_list.return_value = ["A\\light.safetensors", "gone.pt"]
            folders.get_full_path.side_effect = lambda kind, name: str(file) if "light" in name else None
            db = Path(tmp) / "db"
            with patch.dict(sys.modules, folder_paths=folders):
                history(db, "POST", dict(action="lora_usage"))
                with closing(sqlite3.connect(db)) as con, con:
                    for run in "ab":
                        con.execute("INSERT INTO prompts (run, payload) VALUES (?,?)",
                                    (run, json.dumps({"context": {"loras": ["A/light.safetensors", "removed.pt"]}})))
                result = history(db, "POST", dict(action="lora_usage"))
        self.assertEqual(result["uses"], {"A\\light.safetensors": 2})
        self.assertEqual(result["modified"], {"A\\light.safetensors": 1700000000000})

    def test_lora_memory_and_recommendations(self):
        from promptenvy.records.history import history
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            folders = Mock()
            folders.get_filename_list.return_value = ["A/light.safetensors", "sky.pt", "bad.pt"]
            file = root / "light.safetensors"
            file.touch()
            folders.get_full_path.return_value = str(file)
            name = "A/light.safetensors"
            def info(user="me", **kwargs):
                with patch.dict(sys.modules, folder_paths=folders):
                    return history(root/user, "POST", dict(action="lora_info", name=name, **kwargs))
            info(words=["light_style", "sun"])
            self.assertEqual(info()["words"], ["light_style", "sun"])
            self.assertEqual(info("other")["words"], [])
            with self.assertRaises(ValueError):
                info(words=["{a|b}"])
            for i, rating in enumerate([0, 5, 1]):
                partner = "bad.pt" if rating == 1 else "sky.pt"
                weight = 0.5 if rating == 5 else 1
                text = f"<lora:{name}:0.8>, <lora:{partner}:{weight}>"
                item = dict(positive=text, negative="", templates=dict(positive=text, negative=""),
                            locked=False, cleanup=False, seed=i, run=str(i)*32,
                            context=dict(loras=[name, partner, "removed.pt"]))
                history(root/"me", "POST", item)
                history(root/"me", "PATCH", dict(id=i+1, favorite=False, rating=rating, tags=""))
            sky = root / "sky.pt"
            sky.touch()
            file.with_suffix(".civitai.info").write_text('{"baseModel":"Krea2"}')
            sky.with_suffix(".civitai.info").write_text('{"baseModel":"SDXL"}')
            folders.get_full_path.side_effect = lambda _, key: str(sky if key == "sky.pt" else file)
            result = info()
            self.assertEqual(result["bases"], {name:"Krea2", "sky.pt":"SDXL"})
            self.assertEqual(result["partners"], [dict(name="sky.pt", uses=2, liked=1, weight=0.5)])
            self.assertEqual(result["current"]["weight"], .8)
            # A tag without its folder still counts.
            text = "<lora:light:0.4>, <lora-off:sky.pt:3>"
            history(root/"me", "POST", dict(positive=text, negative="", templates=dict(positive=text, negative=""), locked=False,
                    cleanup=False, seed=9, run="9"*32, context=dict(loras=[name], models=["krea.safetensors"])))
            stats = info()["stats"]
            self.assertTrue(stats.pop("last"))
            self.assertEqual(stats, dict(runs=4, total=4, liked=1, rated=2, average=.7, lowest=.4, highest=.8,
                                         weights=[(.8, 3), (.4, 1)], models=[("krea.safetensors", 1)]))
            info(words=[])
            self.assertFalse(info()["words"])

    def test_catalog_thumbnails_and_metadata(self):
        from io import BytesIO
        from promptenvy.lora.lora_browser import thumbnail
        from promptenvy.records.history import history
        from PIL import Image
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            file = root / "sun.safetensors"
            file.touch()
            folders = Mock()
            folders.get_filename_list.return_value = [file.name]
            folders.get_full_path.return_value = str(file)
            def describe():
                with patch.dict(sys.modules, folder_paths=folders):
                    return history(root / "db", "POST", dict(action="lora_catalog",
                                   names=[file.name, "../other.pt"]))["items"]
            self.assertIsNone(thumbnail(folders, "../sun.safetensors"))
            folders.get_full_path.assert_not_called()
            self.assertEqual(len(describe()), 1)
            self.assertFalse(describe()[0]["preview"])
            file.with_suffix(".civitai.info").write_text('{"baseModel":"SDXL","trainedWords":["sun"]}')
            preview = root / "sun.preview.png"
            Image.new("RGB", (768, 400)).save(preview)
            item = describe()[0]
            self.assertTrue(item["preview"])
            self.assertEqual(item["base"], "SDXL")
            self.assertEqual(item["triggers"], ["sun"])
            with Image.open(BytesIO(thumbnail(folders, file.name))) as image:
                self.assertEqual(image.size, (384, 200))
                self.assertEqual(image.format, "JPEG")
            preview.write_bytes(b"missing")
            self.assertIsNone(thumbnail(folders, file.name))

    def test_collections(self):
        from promptenvy.records.history import history
        with TemporaryDirectory() as tmp:
            def change(op, user="a", **data):
                return history(Path(tmp) / user, "POST", dict(action="lora_collection", operation=op, **data))
            tags = ["<lora-off:folder/model.safetensors:-0.2>", "<lora:test:1:0.7>"]
            change("favorite", name=r"folder\model.safetensors", enabled=True)
            change("save", name="Light", tags=tags)
            self.assertEqual(change("list", "b"), dict(stacks=[], favorites=[]))
            self.assertEqual(change("list")["favorites"], ["folder/model.safetensors"])
            with self.assertRaises(ValueError):
                change("save", name="Light", tags=tags)
            with self.assertRaises(ValueError):
                change("save", name="Unsafe", tags=["cat, <lora:test:0.5>"])
            self.assertEqual(change("list")["stacks"][0]["tags"], tags)
            change("save", name="Light", tags=tags[::-1], overwrite=True)
            self.assertEqual(change("list")["stacks"][0]["tags"], tags[::-1])
            change("rename", old_name="Light", name="Renamed")
            self.assertEqual(change("list")["stacks"], [{"name":"Renamed", "tags":tags[::-1]}])
            change("save", name="Other", tags=tags)
            with self.assertRaises(ValueError):
                change("rename", old_name="Renamed", name="Other")
            self.assertEqual(len(change("list")["stacks"]), 2)
            change("delete", name="Other")
            self.assertFalse(change("delete", name="Renamed")["stacks"])
            self.assertFalse(change("favorite", name="folder/model.safetensors", enabled=False)["favorites"])

    def test_exact_lookup(self):
        import hashlib
        import json
        from io import BytesIO
        from PIL import Image
        from promptenvy.records.history import history
        with TemporaryDirectory() as tmp, patch("promptenvy.lora.lora_lookup._fetch") as fetch:
            path = Path(tmp) / "Memory_Works.safetensors"
            path.write_bytes(b"model")
            digest = hashlib.sha256(b"model").hexdigest()
            folders = Mock()
            folders.get_filename_list.return_value = [path.name]
            folders.get_full_path.return_value = str(path)

            def request(provider=None, **extra):
                data = dict(action="lora_catalog", names=[path.name])
                if provider:
                    data = dict(action="lora_lookup", name=path.name, provider=provider, repo="studio/model", **extra)
                with patch.dict(sys.modules, folder_paths=folders):
                    response = history(Path(tmp) / "db", "POST", data)
                    return response["samples"] if provider == "samples" else response["items"][0]

            self.assertEqual(request()["title"], "Memory Works")
            path.with_suffix(".civitai.info").write_text('{"model":{"name":"Friendly"},"trainedWords":["local trigger"]}')
            self.assertEqual(request()["title"], "Friendly")
            fetch.assert_not_called()
            version = dict(id=83, modelId=12, model=dict(name="Published"), files=[dict(hashes=dict(SHA256=digest.upper()))],
                           trainedWords=["remote trigger", "LOCAL TRIGGER", " remote trigger ", "<bad>", 42],
                           description="<p>Soft focus</p>", images=[dict(url="https://image.civitai.com/test")])
            image = BytesIO()
            Image.new("RGB", (10, 10)).save(image, "PNG")
            second = BytesIO()
            Image.new("RGB", (10, 10), "red").save(second, "PNG")
            path.with_suffix(".png").write_bytes(image.getvalue())
            version["images"].extend([dict(url="https://image.civitai.com/2"),
                                      dict(url="https://example.org/3")])
            fetch.side_effect = [json.dumps(version), image.getvalue(), second.getvalue()]
            item = request("civitai.com")
            with patch.dict(sys.modules, folder_paths=folders):
                matches = history(Path(tmp) / "db", "POST", dict(action="lora_versions", versions=[83]))
                self.assertEqual(matches[83]["name"], path.name)
            self.assertTrue(item["cover"].startswith("data:image/jpeg;base64,"))
            self.assertEqual(item["notes"], "Soft focus")
            self.assertEqual(item["original_url"], "https://civitai.com/models/12?modelVersionId=83")
            self.assertEqual(request()["title"], "Published")
            self.assertEqual(item["triggers"], ["local trigger", "remote trigger"])
            with patch.dict(sys.modules, folder_paths=folders):
                db_path = Path(tmp) / "db"
                history(db_path, "POST", dict(action="lora_info", name=path.name, words=["my trigger"]))
                info = history(db_path, "POST", dict(action="lora_info", name=path.name))
                self.assertEqual(info["triggers"], ["local trigger", "remote trigger"])
                self.assertEqual(info["words"], ["my trigger"])
            self.assertEqual(request()["triggers"], item["triggers"])
            samples = request("samples")
            self.assertEqual(len(samples), 2)
            self.assertTrue(item["preview"])
            self.assertNotIn("samples", request())
            request("select", index=1)
            self.assertEqual(request()["cover"], samples[1])
            with self.assertRaises(ValueError):
                request("select", index=2)
            self.assertEqual(request("select", index=-1)["cover"], samples[0])
            request("edit", alias="Custom")
            self.assertEqual(request()["title"], "Custom")
            self.assertEqual(request()["original"], "Published")
            original_url = "https://civitai.com/models/12?modelVersionId=83"
            self.assertEqual(request("edit", original_url=original_url)["original_url"], original_url)
            self.assertEqual(request()["original_url"], original_url)
            with self.assertRaises(ValueError):
                request("edit", original_url="javascript:alert(1)")
            self.assertEqual(request()["original_url"], original_url)
            self.assertEqual(request("edit", original_url="")["original_url"], "")
            request("edit", original_url=original_url)
            notes = "Use at 0.6\nKeep the grain."
            self.assertEqual(request("edit", personal_notes=notes)["personal_notes"], notes)
            self.assertEqual(request()["personal_notes"], notes)
            fetch.side_effect = [json.dumps(version), ValueError("HTTP 403"), ValueError("HTTP 403")]
            failed = request("civitai.com")
            self.assertIn("HTTP 403", failed["sampleStatus"])
            self.assertEqual(failed["personal_notes"], notes)
            self.assertEqual(request("samples"), samples)
            version.update(description="", modelId=12, images=[])
            fetch.side_effect = [json.dumps(version), b'{"id":12,"description":"Model notes"}']
            red = request("civitai.red")
            self.assertEqual(red["notes"], "Model notes")
            self.assertEqual(red["original_url"], "https://civitai.red/models/12?modelVersionId=83")
            version["files"] = []
            fetch.side_effect = [json.dumps(version)]
            with self.assertRaises(ValueError):
                request("civitai.red")
            self.assertEqual(request()["title"], "Custom")
            cleared = request("clear")
            self.assertEqual(cleared["title"], "Custom")
            self.assertEqual(cleared["triggers"], ["local trigger"])
            self.assertEqual(cleared["words"], ["my trigger"])
            self.assertEqual(cleared["personal_notes"], notes)
            self.assertEqual(request("samples"), [])
            self.assertEqual(request("edit", alias="")["title"], "Friendly")
            model = dict(sha="a"*40, siblings=[dict(rfilename="x", lfs=dict(sha256=digest))])
            fetch.side_effect = [json.dumps(model), b"README"]
            hf = request("huggingface.co")
            self.assertEqual(hf["notes"], "README")
            self.assertEqual(hf["original_url"], "https://huggingface.co/studio/model")
            self.assertEqual(request()["original_url"], hf["original_url"])
            path.write_bytes(b"new model")
            self.assertNotIn("provider", request())

    def test_lookup_resolves_prompt_names_to_registered_path(self):
        import hashlib
        import json
        from promptenvy.records.history import history
        with TemporaryDirectory() as tmp, patch("promptenvy.lora.lora_lookup._fetch") as fetch:
            path = Path(tmp) / "model.safetensors"
            path.write_bytes(b"model")
            canonical = r"Krea2\Style\model.safetensors"
            folders = Mock()
            folders.get_filename_list.return_value = [canonical]
            folders.get_full_path.side_effect = lambda category, name: str(path) if name == canonical else None
            version = dict(id=83, modelId=12, model=dict(name="Published"), description="Notes",
                           files=[dict(hashes=dict(SHA256=hashlib.sha256(b"model").hexdigest()))],
                           trainedWords=["remote trigger"], images=[])
            fetch.return_value = json.dumps(version)
            with patch.dict(sys.modules, folder_paths=folders):
                for name in (canonical, "Krea2/Style/model.safetensors", "Krea2/Style/model", "model.safetensors", "MODEL"):
                    result = history(Path(tmp)/"db", "POST", dict(action="lora_lookup", name=name, provider="civitai.com"))
                    item = result["items"][0]
                    self.assertEqual(item["name"], canonical)
                    self.assertEqual(item["original_url"], "https://civitai.com/models/12?modelVersionId=83")
                    self.assertEqual(item["triggers"], ["remote trigger"])
                info = history(Path(tmp)/"db", "POST", dict(action="lora_info", name="model"))
                self.assertEqual(info["triggers"], ["remote trigger"])
                self.assertEqual(info["original_url"], item["original_url"])
                fetch.reset_mock()
                folders.get_filename_list.return_value = [canonical, r"Other\model.safetensors"]
                for name in ("model", "missing", "../model", r"C:\model.safetensors"):
                    with self.assertRaises(ValueError):
                        history(Path(tmp)/"db", "POST", dict(action="lora_lookup", name=name, provider="civitai.com"))
                fetch.assert_not_called()

    def test_sample_redirects(self):
        from urllib.request import Request
        from promptenvy.lora.lora_lookup import SampleRedirect
        handler = SampleRedirect()
        image = Request("https://image.civitai.com/path/width=450/file.jpeg")
        blob = "https://blobs-b2.civitai.com/path/file.jpeg"
        def redirect(source, target):
            return handler.redirect_request(source, None, 301, "Moved", {}, target)
        self.assertEqual(redirect(image, blob).full_url, blob)
        self.assertIsNone(redirect(Request("https://civitai.com/api/v1/model-versions/by-hash/test"), blob))
        for target in ("http://blobs-b2.civitai.com/file", "https://blobs-b2.civitai.com.evil.example/",
                       "https://127.0.0.1/", "https://image.civitai.com@evil.example/"):
            self.assertIsNone(redirect(image, target))


class LoRACatalogTests(TestCase):
    def test_local_filename_and_ambiguity(self):
        names = ["Krea2/lighting.safetensors"]
        self.assertEqual(loras.resolve_stack([("lighting", .7, .5)], names),
                         [(names[0], .7, .5)])
        with self.assertLogs(level="WARNING"):
            self.assertEqual(loras.resolve_stack([("lighting", 1, 1)], names + ["SDXL/lighting.safetensors"]), [])

    def test_scan_and_reconcile(self):
        from promptenvy.lora import lora_catalog

        with TemporaryDirectory() as temp:
            root = Path(temp)
            names = ["KR2/light_KR2_v1.safetensors", "copy.safetensors"]
            model = root / "model"
            model.write_bytes(b"model content")
            folders = SimpleNamespace(get_filename_list=lambda _: names,
                                      get_full_path=lambda *_: str(model))
            with patch.object(lora_catalog, "ROOT", root):
                self.assertFalse(lora_catalog.fingerprints(folders))
                groups = lora_catalog.fingerprints(folders, scan=True)
                digest, copies = next(iter(groups.items()))
                self.assertEqual(copies, names)
                item = {"meta":{"civitaiResources":[{"type":"lora", "hash":digest, "weight":.9}]}}
                prompt, skipped = lora_catalog.reconcile("sky <lora:their/Light_Krea2_v1:0.4>", item, folders)
                self.assertEqual(prompt, "sky <lora:KR2/light_KR2_v1.safetensors:0.4>")
                self.assertFalse(skipped)
                self.assertEqual(lora_catalog.reconcile("sky", item, folders)[0],
                                 "sky <lora:KR2/light_KR2_v1.safetensors:0.9>")
                model.write_bytes(b"changed")
                self.assertFalse(lora_catalog.fingerprints(folders))

    def test_duplicate_scan_returns_while_hashing_and_joins_existing_scan(self):
        from threading import Event
        from promptenvy.lora import lora_catalog

        started, release, finished = Event(), Event(), Event()

        def fingerprints(*args, **kwargs):
            started.set()
            release.wait(2)
            return {"digest": ["one.safetensors", "two.safetensors"]}

        run = lora_catalog._scan_duplicates

        def worker():
            try:
                run()
            finally:
                finished.set()

        with patch.dict(sys.modules, {"folder_paths": SimpleNamespace()}), \
                patch.object(lora_catalog, "_scan_state", {"state": "idle"}), \
                patch.object(lora_catalog, "_scan_duplicates", worker), \
                patch.object(lora_catalog, "fingerprints", side_effect=fingerprints) as scan:
            try:
                self.assertEqual(lora_catalog.duplicate_scan(start=True)["state"], "running")
                self.assertTrue(started.wait(2))
                self.assertEqual(lora_catalog.duplicate_scan()["state"], "running")
                self.assertEqual(lora_catalog.duplicate_scan(start=True)["state"], "running")
            finally:
                release.set()
                self.assertTrue(finished.wait(2))
            scan.assert_called_once()
            self.assertEqual(lora_catalog.duplicate_scan(), {"state": "complete", "indexed": 2})

    def test_links_to_one_file(self):
        from promptenvy.lora import lora_catalog, lora_files
        with TemporaryDirectory() as tmp, patch.object(lora_catalog, "ROOT", Path(tmp)):
            root = Path(tmp).resolve() / "loras"
            for name in ("real/light.pt", "copy/light.pt"):
                (root / name).parent.mkdir(parents=True)
                (root / name).write_bytes(b"same")
            os.link(root / "real/light.pt", root / "hard.pt")
            names = ["copy/light.pt", "hard.pt", "real/light.pt"]
            broken = []
            try:
                os.symlink(root / "real/light.pt", root / "another name.pt")
                broken.append("another name.pt")
            except OSError:
                pass  # Windows allows this only in developer mode or as administrator.
            if os.name == "nt":
                import _winapi
                _winapi.CreateJunction(str(root / "real"), str(root / "family"))
            else:
                os.symlink(root / "real", root / "family")
            broken.append("family/light.pt")
            names = sorted(names + broken)
            folders = SimpleNamespace(get_filename_list=lambda kind: names,
                                      get_full_path=lambda kind, name: str(root / name) if (root / name).is_file() else None)
            lora_catalog.fingerprints(folders, scan=True)
            group, = lora_files.copies(folders)["groups"]
            found = {copy["name"]: copy for copy in group}
            self.assertEqual(len(group), 2)
            self.assertEqual(found.pop("copy/light.pt")["links"], [])
            # The page shows a real name, and only the links stop working with it. A hard link keeps the content.
            (name, copy), = found.items()
            self.assertIn(name, ("hard.pt", "real/light.pt"))
            real = lora_files.links(folders, "real/light.pt")
            self.assertEqual(real, dict(link="", links=[dict(name=n, breaks=n in broken) for n in names if n not in ("real/light.pt", "copy/light.pt")]))
            if "another name.pt" in broken:
                link = lora_files.links(folders, "another name.pt")
                self.assertEqual(link["link"], str(root / "real/light.pt"))
                self.assertFalse(any(other["breaks"] for other in link["links"]))

    def test_delete_keeps_one_copy_and_what_was_saved(self):
        from promptenvy.lora import lora_catalog, lora_files
        from promptenvy.records.history import history
        with TemporaryDirectory() as tmp, patch.object(lora_catalog, "ROOT", Path(tmp)):
            root = Path(tmp) / "loras"
            for name, content in {"a/light.safetensors": b"same", "b/light.safetensors": b"same", "b/other.safetensors": b"other"}.items():
                (root / name).parent.mkdir(parents=True, exist_ok=True)
                (root / name).write_bytes(content)
            os.link(root / "b/light.safetensors", root / "b/linked.safetensors")
            folders = SimpleNamespace(
                get_filename_list=lambda kind: [p.relative_to(root).as_posix() for p in sorted(root.rglob("*.safetensors"))],
                get_full_path=lambda kind, name: str(root / name) if (root / name).is_file() else None)

            def request(action, **data):
                with patch.dict(sys.modules, folder_paths=folders):
                    return history(Path(tmp) / "db", "POST", dict(data, action=action))

            def recycle(paths):
                for path in paths:
                    path.unlink()

            old, keep = "a/light.safetensors", "b/light.safetensors"
            for name in ("light.json", "light.preview.png", "light.safetensors.txt", "light.v2.safetensors", "light.v2.json", "lighter.json"):
                (root / "b" / name).write_bytes(name.encode())
            self.assertEqual(request("lora_copies")["groups"], [])
            lora_catalog.fingerprints(folders, scan=True)
            # The linked name is the same file, so it isn't offered as a copy.
            found = request("lora_copies")
            self.assertEqual([[copy["name"] for copy in group] for group in found["groups"]], [[old, keep]])
            self.assertEqual([copy["folder"] for copy in found["groups"][0]], [str(root / "a"), str(root / "b")])
            self.assertEqual([copy["beside"] for copy in found["groups"][0]], [[], ["light.json", "light.preview.png", "light.safetensors.txt"]])
            with patch.object(lora_files.subprocess, "Popen") as opened:
                for bad in ("light", "../db", None):
                    with self.assertRaises(ValueError):
                        lora_files.reveal(folders, bad)
                opened.assert_not_called()
                lora_files.reveal(folders, keep)
                opened.assert_called_once()
                if os.name == "nt":
                    self.assertEqual(opened.call_args[0][0], f'explorer /select,"{root / keep}"')
            self.assertEqual((found["indexed"], found["total"]), (5, 5))
            request("lora_info", name=old, words=["glow"])
            request("lora_lookup", name=old, provider="edit", alias="Lamp", original_url="", personal_notes="Use 0.6")
            request("lora_collection", operation="favorite", name=old, enabled=True)
            request("lora_collection", operation="save", name="Set", tags=["<lora-off:a/light:0.5:0.2>", "<lora:b/other.safetensors:1>"])
            with patch.object(lora_files, "recycle", side_effect=recycle) as bin:
                for bad in (dict(name="light"), dict(name="../db"), dict(name=None), dict(name=old, keep="b/other.safetensors"),
                            dict(name=old, keep=old), dict(name=keep, keep="b/linked.safetensors"), dict(name=old, keep="gone")):
                    with self.assertRaises(ValueError):
                        request("lora_delete", **bad)
                bin.assert_not_called()
                bin.side_effect = OSError
                with self.assertRaisesRegex(ValueError, "Could not delete"):
                    request("lora_delete", name=old, keep=keep)
                bin.side_effect = recycle
                request("lora_delete", name=old, keep=keep)
                self.assertFalse((root / old).exists())
                self.assertTrue((root / keep).is_file())
                item = request("lora_catalog", names=[keep])["items"][0]
                self.assertEqual((item["title"], item["words"], item["personal_notes"]), ("Lamp", ["glow"], "Use 0.6"))
                saved = request("lora_collection", operation="list")
                self.assertEqual(saved["favorites"], [keep])
                self.assertEqual(saved["stacks"][0]["tags"], [f"<lora-off:{keep}:0.5:0.2>", "<lora:b/other.safetensors:1>"])
                self.assertEqual(request("lora_copies")["groups"], [])
                # The scan must still describe the kept file.
                (root / old).write_bytes(b"same")
                lora_catalog.fingerprints(folders, scan=True)
                (root / keep).write_bytes(b"changed")
                with self.assertRaisesRegex(ValueError, "Scan again"):
                    request("lora_delete", name=old, keep=keep)
                request("lora_delete", name="b/other.safetensors")
                self.assertFalse((root / "b/other.safetensors").exists())
