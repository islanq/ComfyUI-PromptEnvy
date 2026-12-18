import hashlib
import json
import sqlite3
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import Mock, patch
from urllib.parse import parse_qs, urlsplit

from test_node import package
from promptenvy import community


def sample(identifier, **edits):
    item = dict(id=identifier, type="image", browsingLevel=1, modelVersionIds=[7], username="author",
                meta=dict(prompt="test", negativePrompt="blur", civitaiResources=[
                    dict(type="lora", modelVersionId=3, weight=0.0),
                    dict(type="lora", modelVersionId=4, weight=-0.5),
                    dict(type="lora", modelVersionId=5)]))
    return {**item, **edits}


class CommunityTests(TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.db = Path(tmp.name) / "community.sqlite3"
        self.file = self.db.with_name("Private model.safetensors")
        self.file.write_bytes(b"checkpoint")
        self.folders = Mock()
        self.folders.get_filename_list.return_value = [self.file.name]
        self.folders.get_full_path.return_value = str(self.file)
        self.version = dict(id=7, modelId=1, model={"type":"Checkpoint","name":"Model"})
        self.page = dict(items=[sample(1), sample(2, meta=None), sample(3, modelVersionIds=[9]),
                                sample(4, browsingLevel=4)], metadata={"nextCursor":"feed:a/b?x=1"})

    def lookup(self, action="lookup", **kwargs):
        data = dict(kind="checkpoints", name=self.file.name, action=action)
        return community.collect(self.db, self.folders, {**data, **kwargs})

    def test_pages_and_cache(self):
        second = dict(items=[sample(1), sample(5)], metadata={})
        with patch.object(community, "_get", side_effect=[self.version, self.page, second]) as get:
            page = self.lookup()
            self.assertEqual((page["received"], page["matched"], page["prompts"], page["weighted"]), (4,2,1,1))
            self.assertEqual(get.call_args_list[0].args[0], "model-versions/by-hash/" + hashlib.sha256(b"checkpoint").hexdigest())
            query = parse_qs(urlsplit(get.call_args_list[1].args[0]).query)
            self.assertEqual(query, dict(modelVersionId=["7"], sort=["Most Collected"], limit=["50"],
                                         withMeta=["true"], browsingLevel=["1"]))
            with patch.object(Path, "open", side_effect=AssertionError("rehashed unchanged model")):
                self.assertTrue(self.lookup()["cached"])
            self.assertEqual(get.call_count, 2)
            page = self.lookup("more", version=7)
            self.assertEqual(page["matched"], 3)
            self.assertFalse(page["more"])
            self.assertIn("cursor=feed%3Aa%2Fb%3Fx%3D1", get.call_args.args[0])
            self.assertNotIn(self.file.name, str(get.call_args_list))
            with self.assertRaises(ValueError):
                self.lookup("more", version=7)
        db = sqlite3.connect(self.db)
        self.addCleanup(db.close)
        raw = db.execute("SELECT payload FROM collections").fetchone()[0]
        self.assertNotIn('"author":"author"', raw.replace(" ", ""))
        loras = json.loads(raw)["samples"][0]["loras"]
        self.assertEqual([row["weight"] for row in loras], [0, -0.5, None])

    def test_change_expiry_and_failed_refresh(self):
        with patch.object(community, "_get", side_effect=[self.version,self.page]*3) as get:
            self.lookup()
            with patch.object(community, "_get", side_effect=ValueError("offline")):
                with self.assertRaisesRegex(ValueError, "offline"):
                    self.lookup("refresh")
                self.assertTrue(self.lookup()["cached"])
            self.file.write_bytes(b"new checkpoint")
            self.assertFalse(self.lookup()["cached"])
            self.assertNotEqual(get.call_args_list[0], get.call_args_list[2])
            with patch.object(community, "TTL", 0):
                self.assertFalse(self.lookup()["cached"])

    def test_restrict_lookup(self):
        with patch.object(community, "_get") as get:
            for data in (dict(name="../other"), dict(kind="loras"), dict(action="invalid")):
                with self.assertRaises(ValueError):
                    self.lookup(**data)
            get.assert_not_called()
        self.assertIsNone(community._sample(sample(1, meta={"civitaiResources":[
            dict(type="checkpoint", modelVersionId=8)]}), 7))
        self.assertIsNone(community._sample(sample(1, type="video"), 7))

    def test_rate_limit(self):
        from urllib.error import HTTPError
        error = ValueError("rate limited")
        error.__cause__ = HTTPError("endpoint", 429, "", {}, None)
        with patch.object(community, "_next_request", 0), patch.object(community, "_fetch", side_effect=error) as fetch:
            for _ in range(2):
                with self.assertRaisesRegex(ValueError, "rate limit"):
                    self.lookup()
            fetch.assert_called_once()

    def test_rating_limits(self):
        levels = [1, 2, 4, 8, 16, 32, 3, True, None, 0]
        page = dict(items=[sample(i+1, browsingLevel=v) for i, v in enumerate(levels)], metadata={})
        with patch.object(community, "_get", side_effect=[self.version, page]*5) as get:
            for n, label in enumerate(["PG", "PG-13", "R", "X", "XXX"], 1):
                result = self.lookup(rating=label)
                self.assertEqual(result["matched"], n)
                self.assertEqual(result["counts"][label], 1)
                query = parse_qs(urlsplit(get.call_args.args[0]).query)
                self.assertEqual(query["browsingLevel"], [str(2**n - 1)])
            self.assertEqual(self.lookup()["matched"], 1)

    def test_private_collections(self):
        with patch.object(community, "_get", side_effect=[self.version, self.page]*3) as get:
            for token in ("", "fake-key-a", "fake-key-b"):
                self.assertFalse(self.lookup(token=token)["cached"])
                self.assertEqual(get.call_args.args[1], token)
                self.assertTrue(self.lookup(token=token)["cached"])
            with self.assertRaises(ValueError):
                self.lookup("more", version=7, rating="R")
            for data in (dict(token="bad\nkey"), dict(rating="unknown")):
                with self.assertRaises(ValueError):
                    self.lookup(**data)
        self.assertNotIn(b"fake-key", self.db.read_bytes())

    def test_lab(self):
        rows = [community._sample(sample(i), 7) for i in range(4)]
        for row, prompt in zip(rows, ["Rain, rain, (rim_light:1.2), street", "rim light, STREET, rain",
                                      "rain, rim light, fog", "rain, forest, <lora:hidden:1>"]):
            row["positive"] = prompt
        lab = community.analyze(rows)
        self.assertEqual((lab["documents"], lab["unique"]), (3, 5))
        rain, light = lab["terms"]
        self.assertEqual((rain["tag"], rain["count"], light["tag"]), ("rain", 3, "rim light"))
        self.assertEqual(rain["neighbors"], [dict(tag="rim light", shared=2, cosine=0.8165)])
        self.assertEqual([l["mean"] for l in lab["loras"]], [0, -0.5, None])
        self.assertEqual(community.analyze([])["terms"], [])

    def test_training_cache_and_evaluation(self):
        items = []
        for i in range(30):
            tags = ["rain, night", "fog, night", "sun, day", "heat, day"][i % 4]
            items.append(sample(i+1, username=str(i), meta={"prompt": f"{tags}, scene {i}"}))
        first = dict(items=items, metadata={"nextCursor": "second"})
        with patch.object(community, "_get", side_effect=[self.version, first, self.page]) as get:
            self.lookup()
            with self.assertRaises(ValueError):
                self.lookup("train", rating="R", version=7)
            trained = self.lookup("train", version=7)["lab"]["trained"]
            self.assertNotIn("vectors", trained)
            self.assertGreater(trained["evaluation"]["queries"], 0)
            self.assertIn("fog", [n["tag"] for n in trained["neighbors"]["rain"]])
            self.assertEqual(self.lookup()["lab"]["trained"], trained)
            self.assertEqual(get.call_count, 2)
            self.assertNotIn("trained", self.lookup("more", version=7)["lab"])

    def test_train_small_and_collect_beyond_five_pages(self):
        pages = [dict(items=[sample(i)], metadata={"nextCursor": str(i)}) for i in range(1, 21)]
        with patch.object(community, "_get", side_effect=[self.version, *pages]):
            self.lookup()
            with self.assertRaisesRegex(ValueError, "10 distinct"):
                self.lookup("train", version=7)
            for i in range(2, 21):
                self.assertEqual(self.lookup("more", version=7)["more"], i < 20)
            with self.assertRaises(ValueError):
                self.lookup("more", version=7)
