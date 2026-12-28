import json
import sqlite3
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import numpy as np

from test_node import package
from promptenvy.records import community, embedding
from promptenvy.records.intelligence import analyze


def sample(identifier, **edits):
    item = dict(id=identifier, type="image", browsingLevel=1, baseModel="Krea 2", username="author" + str(identifier % 7),
                url=f"https://image.civitai.com/key/{identifier}/original=true/{identifier}.jpeg",
                tags=[dict(id=1441, name="portrait")], stats=dict(likeCount=identifier, heartCount=2, commentCount=90),
                meta=dict(prompt=f"prompt {identifier}", civitaiResources=[
                    dict(type="lora", modelVersionId=3, weight=0.0), dict(type="lora", modelVersionId=5)]))
    return {**item, **edits}


def page(items, cursor=None):
    return dict(items=items, metadata=dict(nextCursor=cursor) if cursor else {})


def scenes(start=0, count=80):
    """Two kinds of prompt that never share wording."""
    return [sample(i, meta=dict(sample(i)["meta"], prompt=("rocky coast, crashing waves, salt spray, take " if i % 2 else
                                         "city street, neon signs, wet asphalt, take ") + str(i))) for i in range(start, start + count)]


class CommunityTests(TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.db = Path(tmp.name) / "community.sqlite3"

    def call(self, action, **data):
        return community.community(self.db, dict(data, action=action))

    def collect(self, *pages, **data):
        request = dict(family="Krea2", tags=[], rating="PG", sort="Most Collected")
        with patch.object(community, "_get", side_effect=pages) as get:
            result = self.call("collect", **({} if "id" in data else request) | data)
        return result, get

    def test_collect_by_family_and_tags(self):
        made, get = self.collect(page([sample(1), sample(2, meta=None), sample(3, baseModel="Pony"), sample(4, tags=[]),
                                       sample(5, browsingLevel=2), sample(6, type="video")], "a:b/c"), tags=["Portrait"])
        self.assertEqual((made["prompts"], made["received"], made["more"], made["tags"]), (1, 6, True, [["portrait", 1441]]))
        query = parse_qs(urlsplit(get.call_args.args[0]).query)
        self.assertEqual(query["baseModels"], ["Krea 2,Krea 2 Turbo"])
        self.assertEqual((query["tags"], query["browsingLevel"], query["sort"]), (["1441"], ["1"], ["Most Collected"]))
        again, get = self.collect(tags=["portrait"])
        self.assertEqual(again["id"], made["id"])
        get.assert_not_called()
        more, get = self.collect(page([sample(1), sample(7)]), id=made["id"])
        self.assertIn("cursor=a%3Ab%2Fc", get.call_args.args[0])
        self.assertEqual((more["prompts"], more["more"]), (2, False))
        with self.assertRaisesRegex(ValueError, "Nothing more"):
            self.collect(id=made["id"])

    def test_page_limit(self):
        made, _ = self.collect(page([sample(1)], "c1"))
        for i in range(2, community.MAX_PAGES + 1):
            made, _ = self.collect(page([sample(i)], "c" + str(i)), id=made["id"])
        self.assertFalse(made["more"])

    def test_failures_keep_what_was_collected(self):
        with self.assertRaisesRegex(ValueError, "offline"):
            self.collect(ValueError("offline"))
        self.assertEqual(self.call("list")["sets"], [])
        made, _ = self.collect(page([sample(1)], "next"))
        with self.assertRaisesRegex(ValueError, "offline"):
            self.collect(ValueError("offline"), id=made["id"])
        self.assertEqual(self.call("list")["sets"], [made])
        self.assertFalse(community._busy.locked())

    def test_rejects_bad_requests(self):
        for data in (dict(family="Other"), dict(rating="all"), dict(sort="Newest"), dict(tags="sky"), dict(tags=["not a tag at all"]),
                     dict(tags=["sky"] * 9), dict(token="bad\nkey"), dict(id=99)):
            with self.assertRaises(ValueError):
                self.collect(**data)
        for action in ("gallery", "vote", "train", "embedding", "delete", "other"):
            with self.assertRaises(ValueError):
                self.call(action, id=1)

    def test_keys_stay_apart_and_unsaved(self):
        first, get = self.collect(page([sample(1)], "next"), token="fake-key-a")
        self.assertEqual(get.call_args.args[1], "fake-key-a")
        second, _ = self.collect(page([sample(1)], "next"))
        self.assertNotEqual(first["id"], second["id"])
        with self.assertRaisesRegex(ValueError, "different Civitai API key"):
            self.collect(id=first["id"])
        self.assertNotIn(b"fake-key", self.db.read_bytes())

    def test_rate_limit(self):
        from urllib.error import HTTPError
        error = ValueError("rate limited")
        error.__cause__ = HTTPError("endpoint", 429, "", {}, None)
        with patch.object(community, "_next_request", 0), patch.object(community, "_fetch", side_effect=error) as fetch:
            for _ in range(2):
                with self.assertRaisesRegex(ValueError, "rate limit"):
                    self.call("collect", family="Krea2", tags=[], rating="PG", sort="Most Collected")
            fetch.assert_called_once()

    def test_gallery_and_votes(self):
        made, _ = self.collect(page([*(sample(i) for i in range(1, 31)), sample(40, browsingLevel=4, url="https://other.test/x.png")]), rating="R")
        number = made["id"]
        self.assertEqual((made["creators"], made["busiest"]), (7, round(5 / 31, 3)))
        shown = self.call("gallery", id=number, rating="PG")
        self.assertEqual((shown["total"], len(shown["items"])), (30, community.GALLERY))
        self.assertEqual({key: shown["items"][0][key] for key in ("image", "likes", "author", "vote", "level")},
                         dict(image=30, likes=32, author="author2", vote=0, level=1))
        self.assertEqual(len(self.call("gallery", id=number, rating="PG", offset=community.GALLERY)["items"]), 6)
        rated = self.call("gallery", id=number, rating="R")
        self.assertEqual((rated["total"], rated["items"][0]["url"], rated["items"][0]["level"]), (31, "", 4), "Only Civitai images are shown")
        self.assertEqual(self.call("gallery", id=number, rating="PG", query="PROMPT 12")["total"], 1)
        self.assertEqual(self.call("vote", id=number, image=30, vote=1)["promoted"], 1)
        self.call("vote", id=number, image=29, vote=-2)
        self.assertEqual([item["image"] for item in self.call("gallery", id=number, rating="PG", vote=-2)["items"]], [29])
        for vote in (2, True, None):
            with self.assertRaises(ValueError):
                self.call("vote", id=number, image=30, vote=vote)

    def test_train(self):
        made, _ = self.collect(page(scenes(), "next"))
        number = made["id"]
        with self.assertRaisesRegex(ValueError, "Train this"):
            self.call("embedding", id=number)
        trained = self.call("train", id=number)
        self.assertFalse(trained["changed"])
        self.assertEqual(trained["trained"]["prompts"], 80)
        model = self.call("embedding", id=number)
        self.assertEqual((model["family"], model["base"], len(model["names"])), ("Krea2", "Krea 2", len(model["share"])))
        self.assertEqual(model["loras"], [dict(version=3, images=80, recorded=80, mean=0), dict(version=5, images=80, recorded=0, mean=None)])
        self.assertTrue(self.call("vote", id=number, image=1, vote=-1)["changed"])
        # Leaving out every coast prompt takes its wording with it, and too few remain to train.
        for item in range(1, 80, 2):
            self.call("vote", id=number, image=item, vote=-2)
        with self.assertRaisesRegex(ValueError, "at least 50"):
            self.call("train", id=number)
        forest = [sample(i, meta=dict(prompt=f"pine forest, drifting pollen, take {i}")) for i in range(200, 240)]
        self.collect(page(scenes(100, 80) + forest), id=number)
        for item in range(101, 180, 2):
            self.call("vote", id=number, image=item, vote=-2)
        self.call("train", id=number)
        self.assertNotIn("crashing waves", self.call("embedding", id=number)["names"])

    def test_votes_survive_collecting_again(self):
        made, _ = self.collect(page([sample(1)], "next"))
        self.call("vote", id=made["id"], image=1, vote=1)
        made, _ = self.collect(page([sample(1, stats=dict(likeCount=500)), sample(2)]), id=made["id"])
        self.assertEqual((made["prompts"], made["promoted"]), (2, 1))
        self.assertEqual(self.call("gallery", id=made["id"])["items"][0]["likes"], 500)

    def test_delete_leaves_the_rest(self):
        first, _ = self.collect(page([sample(1)]))
        second, _ = self.collect(page([sample(1)]), rating="R")
        self.call("delete", id=first["id"])
        self.assertEqual([row["id"] for row in self.call("list")["sets"]], [second["id"]])
        db = sqlite3.connect(self.db)
        self.addCleanup(db.close)
        self.assertEqual(db.execute("SELECT DISTINCT collection FROM prompts").fetchall(), [(second["id"],)])


    def test_merge(self):
        first, _ = self.collect(page([sample(1), sample(2)]))
        second, _ = self.collect(page([sample(2), sample(3, baseModel="Pony")]), family="Pony")
        third, _ = self.collect(page([sample(2), sample(3)]), rating="R")
        self.call("vote", id=third["id"], image=2, vote=1)
        merged = self.call("merge", ids=[first["id"], third["id"]], name=" Both ")
        self.assertEqual({key: merged[key] for key in ("name", "kind", "family", "rating", "prompts", "promoted", "received", "more")},
                         dict(name="Both", kind="merged", family="Krea2", rating="R", prompts=3, promoted=1, received=4, more=False))
        self.assertEqual(self.call("merge", ids=[first["id"], second["id"]], name="Mix")["family"], "Mixed")
        self.assertEqual(self.call("gallery", id=first["id"])["total"], 2)
        for data in (dict(ids=[first["id"]]), dict(ids=[first["id"]] * 2), dict(ids=[first["id"], 99]), dict(ids=[first["id"], third["id"]], name=" ")):
            with self.assertRaises(ValueError):
                self.call("merge", **{"name": "x", **data})

    def test_vaults(self):
        source, _ = self.collect(page(scenes(count=60)))
        other, _ = self.collect(page(scenes(count=20)), rating="R")
        vault = self.call("new_vault", name="Coast")
        self.assertEqual((vault["kind"], vault["prompts"], vault["family"]), ("vault", 0, "Mixed"))
        with self.assertRaises(ValueError):
            self.call("new_vault", name=" ")
        for image in range(1, 60, 2):
            vault = self.call("save", id=source["id"], vault=vault["id"], image=image, saved=True)
        self.assertEqual((vault["prompts"], vault["promoted"], vault["family"]), (30, 30, "Krea2"))
        shown = self.call("gallery", id=source["id"], vault=vault["id"])["items"]
        self.assertEqual({item["image"] % 2: item["saved"] for item in shown}, {0: 0, 1: 1})
        with self.assertRaisesRegex(ValueError, "at least 50"):
            self.call("train", id=vault["id"])
        with self.assertRaisesRegex(ValueError, "at least 50"):
            self.call("train", id=other["id"])

        # Its prompts join another training, count as promoted and mark it as changed when they change.
        second = self.call("new_vault", name="City")
        for image in range(20, 60, 2):
            self.call("save", id=source["id"], vault=second["id"], image=image, saved=True)
        joined = self.call("vaults", id=other["id"], vaults=[vault["id"], second["id"]])
        self.assertEqual((joined["vaults"], joined["extra"]), ([vault["id"], second["id"]], 40))
        self.assertEqual(self.call("train", id=other["id"])["trained"]["prompts"], 60)
        self.call("save", id=source["id"], vault=vault["id"], image=59, saved=False)
        state = {row["id"]: row for row in self.call("list")["sets"]}
        self.assertEqual((state[other["id"]]["changed"], state[other["id"]]["extra"], state[vault["id"]]["prompts"]), (True, 39, 29))
        # Leaving a prompt out of a collection wins over its vaults.
        self.call("vote", id=other["id"], image=1, vote=-2)
        self.assertEqual(self.call("train", id=other["id"])["trained"]["prompts"], 58)

        for data in (dict(id=other["id"], vaults=[source["id"]]), dict(id=vault["id"], vaults=[second["id"]]), dict(id=other["id"], vaults=None)):
            with self.assertRaises(ValueError):
                self.call("vaults", **data)
        with self.assertRaises(ValueError):
            self.call("save", id=source["id"], vault=other["id"], image=1, saved=True)
        # A vault outlives the collection it came from, and deleting it frees the trainings that used it.
        self.call("delete", id=source["id"])
        self.assertEqual(self.call("gallery", id=vault["id"])["total"], 29)
        self.call("delete", id=vault["id"])
        state = {row["id"]: row for row in self.call("list")["sets"]}
        self.assertEqual((state[other["id"]]["vaults"], state[other["id"]]["changed"]), ([second["id"]], True))

    def test_earlier_databases_are_upgraded(self):
        made, _ = self.collect(page([sample(1)], "next"))
        self.call("vote", id=made["id"], image=1, vote=1)
        db = sqlite3.connect(self.db)
        for column in ("kind", "name", "vaults"):
            db.execute(f"ALTER TABLE sets DROP COLUMN {column}")
        db.commit()
        db.close()
        self.assertEqual(self.call("list")["sets"], [made | dict(promoted=1)])


class EmbeddingTests(TestCase):
    texts = {item["meta"]["prompt"]: 1 for item in scenes()}

    def test_wording_from_the_same_prompts_is_close(self):
        parts = [embedding.telling_phrases(embedding.clauses(text)) for text in self.texts]
        model = embedding._fit(parts, [1] * len(parts))
        offered = embedding._suggest(model, {"rocky", "coast"}, {"rocky coast"})
        self.assertIn("crashing waves", offered)
        self.assertFalse({"neon signs", "wet asphalt", "rocky coast"} & set(offered))
        self.assertEqual(embedding._suggest(model, {"unseen"}, {"unseen"}), [])
        # Rounding differs between processors and can leave unrelated wording barely above zero.
        names, share, vectors = model
        nudged = vectors + 1e-7 * vectors[names.index("rocky coast")]
        self.assertFalse({"neon signs", "wet asphalt"} & set(embedding._suggest((names, share, nudged), {"rocky", "coast"}, {"rocky coast"})))

    def test_phrases_come_before_more_common_words(self):
        light, soft_light, rare = embedding._usual(["light", "soft light", "odd lamp glow"], np.array([.4, .1, .003]))
        self.assertGreater(soft_light, light)
        self.assertGreater(light, rare)

    def test_promoted_prompts_count_more(self):
        even = embedding.train(self.texts, dict.fromkeys(self.texts))[0]
        liked = embedding.train({text: 3 if "coast" in text else 1 for text in self.texts}, dict.fromkeys(self.texts))[0]
        share = lambda model: model["share"][model["names"].index("rocky coast")]
        self.assertEqual((share(even), share(liked)), (.5, .75))

    def test_score_needs_other_creators(self):
        self.assertIsNone(embedding.train(self.texts, dict.fromkeys(self.texts))[0]["score"])
        many = {item["meta"]["prompt"]: "author" + str(item["id"] % 10) for item in scenes(count=200)}
        trained = embedding.train(dict.fromkeys(many, 1), many)[0]
        self.assertGreater(trained["score"], 0)
        self.assertIsNotNone(trained["common"])

    def test_nothing_in_common(self):
        with self.assertRaisesRegex(ValueError, "No wording repeats"):
            embedding.train({f"alpha{i} beta{i}": 1 for i in range(60)}, {f"alpha{i} beta{i}": None for i in range(60)})


class PersonalTests(TestCase):
    def test_tag_overlap(self):
        lab = analyze([dict(positive=prompt) for prompt in ("Rain, rain, (rim_light:1.2), street", "rim light, STREET, rain",
                                                            "rain, rim light, fog", "rain, forest, <lora:hidden:1>")])
        self.assertEqual((lab["documents"], lab["unique"]), (3, 5))
        rain, light = lab["terms"]
        self.assertEqual((rain["tag"], rain["count"], light["tag"]), ("rain", 3, "rim light"))
        self.assertEqual(rain["neighbors"], [dict(tag="rim light", shared=2, cosine=0.8165)])
        self.assertEqual(analyze([])["terms"], [])
