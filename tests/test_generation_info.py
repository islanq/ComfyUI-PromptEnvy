import json
from unittest import TestCase
from unittest.mock import patch

from test_node import package
from promptenvy.comfy_nodes import director
from promptenvy.comfy_nodes.seeds import MAX


def node(kind, **inputs):
    return {"class_type": kind, "inputs": inputs}


class GenerationInfoTests(TestCase):
    def test_repeater_sources_and_wrap(self):
        repeat = package.NODE_CLASS_MAPPINGS["EnvySeedRepeater"]().repeat
        graph = {
            "a": node("EnvySeed", seed=-1),
            "b": node("EnvySeed", seed=0),
            "c": node("EnvySeedRepeater", seed=99, source="a", mode="Fixed", offset=42),
            "d": node("EnvySeedRepeater", seed=99, source="a", mode="Offset +", offset=1),
            "e": node("EnvySeedRepeater", seed=99, source="b", mode="Offset -", offset=1),
            "f": node("EnvySeedRepeater", seed=99, source="local", mode="Offset -", offset=9),
            "g": node("EnvySeedRepeater", seed=["b",0], source="a", mode="Fixed", offset=1),
        }
        with patch("promptenvy.comfy_nodes.seeds.secrets.randbits", return_value=MAX) as draw:
            director.prepare({"prompt":graph})
            draw.assert_called_once()
        for key, value in zip("cdefg", [MAX,0,MAX,90,0]):
            self.assertEqual(repeat(**graph[key]["inputs"])["result"], (value,))

    def test_sampler_scope_and_refresh(self):
        graph = {
            "p":node("PromptEnvy", seed=9),
            "i":node("EnvyInfo", info=["p",7]),
            "enc":node("CLIPTextEncode", text=["p",4]),
            "loader":node("CheckpointLoaderSimple", ckpt_name="demo.safetensors"),
            "latent":node("EmptyLatentImage", width=832, height=1216, batch_size=2),
            "s":node("EnvySeed", seed=9),
            "r":node("EnvySeedRepeater", seed=1, source="s", mode="Offset +", offset=2),
            "base":node("KSampler", seed=["r",0], positive=["enc",0], model=["loader",0],
                        latent_image=["latent",0], sampler_name="euler", scheduler="normal",
                        steps=30, cfg=5, denoise=1.0),
            "detail":node("KSamplerAdvanced", noise_seed=42, latent_image=["base",0], steps=12),
            "other":node("KSampler", steps=999, seed=["i",3]),
        }
        info = package.PromptEnvy().generate("sky, <lora:sun:0.5>", "fog", 9, False, False)[7]
        reader = package.NODE_CLASS_MAPPINGS["EnvyInfo"]()
        director.prepare({"prompt":graph})
        def read():
            result = reader.read(info, graph["i"]["inputs"]["passes"])
            return dict(zip(reader.RETURN_NAMES,result,strict=True))
        data = read()
        self.assertEqual(data["seed"],9)
        self.assertEqual(data["sampler_seed"],11)
        self.assertEqual(data["resolution"],"832x1216")
        self.assertEqual(data["model"],"demo.safetensors")
        self.assertEqual(data["positive_clean"],"sky")
        self.assertEqual(data["loras"],"<lora:sun:0.5>")
        self.assertEqual(data["steps"],30)
        self.assertEqual([r["id"] for r in json.loads(data["all_info"])["passes"]],["base","detail"])
        graph["base"]["inputs"]["steps"] = 40
        director.prepare({"prompt":graph})
        self.assertEqual(read()["steps"],40)
        self.assertEqual(reader.read(info)[6],-1)

    def test_chained_loras_and_model(self):
        base, = package.adapters.EnvyLoadAdapter().load("weights")
        generate = package.PromptEnvy().generate
        first = generate("<lora:portrait:0.5>", "", 3, False, False, adapter=base)[6]
        info = generate("eyes, <lora:light:1:0.2>", "", 3, False, False, adapter=first)[7]
        graph = {"p":node("PromptEnvy", adapter=["source",0]),
                 "source":node("EnvyLoadAdapter", model=["model",0], clip=["clip",0]),
                 "model":node("UNETLoader", unet_name="base.safetensors"),
                 "clip":node("CLIPLoader", clip_name="encoder.safetensors"),
                 "i":node("EnvyInfo", info=["p",7]),
                 "loader":node("EnvyAdaptationLoader", adapter=["p",6]),
                 "s":node("KSampler", model=["loader",0], steps=20)}
        director.prepare({"prompt":graph})
        result = package.EnvyInfo().read(info, graph["i"]["inputs"]["passes"])
        self.assertEqual(result[14],"base.safetensors")
        self.assertEqual(result[17],[("portrait",0.5,0.5),("light",1,0.2)])
        self.assertEqual(json.loads(result[18])["passes"][0]["clip_name"],"encoder.safetensors")

    def test_custom_sampler(self):
        graph = {"p":node("PromptEnvy"), "i":node("EnvyInfo",info=["p",7]),
                 "noise":node("RandomNoise", noise_seed=77),
                 "sched":node("BasicScheduler", scheduler="karras", steps=25, denoise=0.4),
                 "select":node("KSamplerSelect", sampler_name="euler"),
                 "g":node("CFGGuider",positive=["p",0],cfg=0.0),
                 "s":node("SamplerCustomAdvanced",noise=["noise",0],sampler=["select",0],
                          guider=["g",0],sigmas=["sched",0],latent_image=["unknown",0])}
        director.prepare({"prompt":graph})
        record, = json.loads(graph["i"]["inputs"]["passes"])
        self.assertEqual((record["sampler_seed"],record["cfg"],record["sampler"],record["steps"]),
                         (77,0,"euler",25))
