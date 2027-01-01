"""Optional Chromium test: Prompt History and its dashboard."""
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import json
import sys
from editor_page import add_prompt_box, connect_events, dismiss_panel, history, open_editor, package

with open_editor() as (page, click):
    click("close")
    page.wait_for_selector("dialog", state="detached")
    add_prompt_box(page)
    connect_events(page)
    menu = page.locator(".pe-suggestions [role=option]")
    with TemporaryDirectory() as tmp:
        db = Path(tmp) / "history.sqlite3"
        sys.modules["folder_paths"] = SimpleNamespace(get_temp_directory=lambda: tmp)
        page.route("**/view?*", lambda route: route.fulfill(status=404) if "missing.png" in route.request.url
                   else route.fulfill(content_type="image/svg+xml", body='<svg xmlns="http://www.w3.org/2000/svg" width="2048" height="1024"/>'))
        page.expose_function("storage", lambda method, data: history(db, method, data))
        result = package.PromptEnvy().generate("{quartzite|quartzite}", "blur", 72, False, False, unique_id="1")
        page.evaluate("""ui => {
            window.output = ui;
            api.fetchApi = async (url, opts) => {
                if (url.endsWith("/tokens")) return {ok:!window.noTokenizer,
                    json:()=>JSON.parse(opts.body).texts.map(t=>({tokens:t.split(" ").length}))};
                if (url === "/history/job") return {ok:true,json:()=>({job:{
                    prompt:[0,"job",{
                        1:{inputs:{broadcast:true,variables:JSON.stringify({
                            definitions:[{name:"Light",template:"{gold|red}",roll:3}],
                            values:{Light:"gold"},family:"XL",
                            mappings:[{name:"Mood",family:"XL",path:"mood.safetensors",weight:0.6}]
                        })}}, 2:{inputs:{ckpt_name:"base.safetensors"}},
                        10:{class_type:"EnvyousClient",inputs:{mode:"Envyous Client",director:"Main",
                            name:"Hair",template:"{{Light}} hair",family:"Flux",seed_mode:"fixed",seed_value:128,
                            snapshot:JSON.stringify({text:"gold hair",seed:128})}},
                        11:{inputs:{text:["10",0],clip:["2",1]}},
                        3:{inputs:{model:["2",0],lora_name:"light.safetensors"}},
                        4:{inputs:{text:["1",0],model:["6",0],clip:["7",0]}},
                        7:{inputs:{clip:["8",0]}},
                        8:{inputs:{clip_name1:"clip_l.safetensors",clip_name2:"t5.safetensors"}},
                        9:{inputs:{clip_name:"unused.safetensors"}},
                        6:{class_type:"PromptEnvyApplyLoRAs",inputs:{model:["3",0],lora_stack:["1",3]}},
                        5:{inputs:{ckpt_name:"other.safetensors"}}
                    }],
                    outputs:{1:output,6:{promptenvy_applied:["Krea/skin.safetensors"]},4:{images:[{type:"output",filename:"a & b.png",subfolder:"Feb"},
                        {type:"output",filename:"missing.png"},{type:"temp",filename:"preview.png"}]},5:{images:[{type:"output",filename:"other.png"}]}}
                }})};
                const data = opts.body ? JSON.parse(opts.body) : Object.fromEntries(new URL(url, "http://test").searchParams);
                const payload = await storage(opts.method || "GET", data);
                if (data.action === "context") window.contextSaved = payload.updated;
                return {ok:true,json:()=>payload};
            };
            node.onExecuted(output);
        }""", result["ui"])
        assert not db.exists()
        page.evaluate("""() => {
            prefs["PromptEnvy.History.Record"]=true;
            prefs["PromptEnvy.History.Learning"]=100;
            node.onExecuted(output);
            node.onExecuted(output);
            const detail = {prompt_id:"job", output};
            events.dispatchEvent(new CustomEvent("executed", {detail}));
            events.dispatchEvent(new CustomEvent("execution_success", {detail}));
        }""")

        page.wait_for_function("() => window.contextSaved", timeout=4000)
        page.evaluate("openHistory()")
        page.locator("article .pe-history-text", has_text="quartzite").wait_for()
        assert page.locator("article").count() == 1
        card = page.locator("article")
        chips = card.locator(".pe-history-chip")
        named = {chip.get_attribute("title"): chip.inner_text() for chip in chips.all()}
        assert named["Model · base.safetensors"] == "base" and named["LoRA · light.safetensors"] == "light"
        assert named["LoRA · Krea/skin.safetensors"] == "skin", "Chips leave out folders, tooltips keep them"
        assert "CLIP · clip_l.safetensors" in named and "CLIP · t5.safetensors" in named
        assert named["CLIP · Embedded · base.safetensors"] == "Embedded · base"
        assert not any("unused" in name or "other" in name for name in named)
        assert card.locator("a").count() == 1
        assert "filename=a+%26+b.png" in card.locator("a").get_attribute("href")
        page.get_by_role("button", name="Compare", exact=True).click()
        assert "quartzite" in page.locator("aside").inner_text()
        panel = page.locator("aside")
        page.wait_for_function("document.querySelector('aside img')?.naturalWidth === 2048")
        panel.get_by_label("Next image").click()
        panel.get_by_text("Preview unavailable").wait_for()
        assert "2/3" in card.locator("figcaption").inner_text()
        panel.get_by_label("Previous image").click()
        assert "a & b.png" in panel.locator("figcaption").inner_text()
        # Favorite, rating and tags save as they change, in the order they were clicked.
        card.get_by_role("button", name="Favorite", exact=True).click()
        card.get_by_role("button", name="4 stars").click()
        card.get_by_role("button", name="5 stars").click()
        card.get_by_role("button", name="Add tags").click()
        card.get_by_label("Tags", exact=True).fill("crystal, blue")
        page.keyboard.press("Enter")
        chips.filter(has_text="blue").wait_for()
        assert card.get_by_role("button", name="Edit tags").evaluate("el => el === document.activeElement")
        card.get_by_text("Saved", exact=True).wait_for()
        page.wait_for_timeout(200)
        entry = history(db, "GET", {})["entries"][0]
        assert (entry["favorite"], entry["rating"], entry["tags"]) == (1, 5, "crystal, blue")
        card.get_by_role("button", name="Edit tags").click()
        card.get_by_label("Tags", exact=True).fill("dropped")
        page.keyboard.press("Escape")
        assert page.locator(".pe-history").is_visible() and not chips.filter(has_text="dropped").count()
        # A failed save puts back what the server kept.
        page.evaluate("() => { window.keptFetch = api.fetchApi; api.fetchApi = async () => { throw Error('offline'); }; }")
        card.get_by_role("button", name="5 stars").click()
        page.wait_for_function("document.querySelector('article [data-on]')")
        page.evaluate("() => { api.fetchApi = keptFetch; }")
        assert card.locator("[data-on]").count() == 5
        # Search runs while typing. Favorites is a toggle.
        page.get_by_label("Search history").fill("nothing like it")
        page.get_by_text("No matching prompts.").wait_for()
        page.get_by_label("Search history").fill("")
        card.wait_for()
        page.get_by_role("button", name="Favorites", exact=True).click()
        page.locator('.pe-history button[aria-pressed="true"]', has_text="Favorites").wait_for()
        card.wait_for()
        card.locator("summary").click()
        assert "gold hair" in card.inner_text()
        page.evaluate("node.graph={_nodes:[node]}; node.widgets[2].value=999")
        card.get_by_text("Restore snapshot").click()
        page.get_by_text("Expected one active client",exact=False).wait_for()
        assert page.evaluate("node.widgets[2].value===999")
        page.evaluate("node.graph._nodes.push(client)")
        card.get_by_label("Lock all recorded variable values").check()
        page.once("dialog", lambda d: d.accept())
        card.get_by_text("Restore snapshot").click()
        assert page.evaluate("""node.widgets[2].value===72 && node.widgets[5].value &&
            node.properties.promptEnvyVariables[0].roll===3 && node.properties.promptEnvyVariables[0].locked==="gold" &&
            node.properties.promptEnvyMappings[0].weight===0.6 && node.properties.promptEnvyFamily==="XL" &&
            client.widgets[1].value==="{{Light}} hair" && client.widgets[4].value==="fixed" &&
            client.widgets[5].value===128 && client.widgets[6].value==="Flux" """)
        page.evaluate("node.graph={}; node.widgets[5].value=false; openHistory()")
        page.get_by_role("button", name="Use exact text").click()
        assert page.evaluate('node.widgets[0].value==="quartzite" && node.widgets[4].value')
        page.locator("textarea").first.fill("quar")
        # Once earlier prompts have loaded, a second line says how many used it.
        assert menu.first.inner_text().splitlines()[0] == "quartzite"
        page.evaluate("openHistory()")
        page.get_by_role("button", name="Reroll").click()
        assert page.evaluate('node.widgets[2].value===73 && !node.widgets[4].value')
        page.evaluate("openHistory()")
        page.locator("article").get_by_role("button", name="Delete").click()
        page.locator(".pe-prompt-dialog").get_by_role("button", name="Delete").click()
        page.get_by_text("No recorded runs").wait_for()
        page.locator(".pe-history input[type=file]").set_input_files({
            "name": "test.csv", "mimeType": "text/csv", "buffer": b'positive,seed\nclouds,43'})
        page.locator("article", has_text="clouds").wait_for()
        records = [dict(positive=f"test{i}",rating=3+i,seed=17,context={"images":[{"filename":f"{i}.png"}]}) for i in (1,2)]
        page.locator(".pe-history input[type=file]").set_input_files({
            "name":"images.json","mimeType":"application/json","buffer":json.dumps(records).encode()})
        page.locator("article", has_text="test2").wait_for()
        for i in (0,1):
            page.locator("article").nth(i).get_by_role("button", name="Compare").click()
        assert panel.locator("img").count() == 2
        panel.get_by_text("Prefer A", exact=True).click()
        panel.get_by_text("Preferred prompt · A").wait_for()
        assert history(db, "GET", {})["entries"][0]["preferred"]
        page.wait_for_function("""() => {
            const scores = {};
            testLearned(app, "positive", new Set(), (tag, score) => scores[tag] = score);
            return scores.test2 > scores.test1;
        }""", timeout=3000)
        panel.get_by_text("Prefer B", exact=True).click()
        panel.get_by_text("Preferred prompt · B").wait_for()
        panel.get_by_text("Clear preference").click()
        panel.get_by_text("No preference", exact=True).wait_for()
        assert not any(row["preferred"] for row in history(db, "GET", {})["entries"])
        left, right = [el.bounding_box() for el in panel.locator("img").all()]
        assert left["x"] < right["x"] and left["y"] == right["y"]
        assert left["width"] < 400
        page.set_viewport_size({"width":480,"height":720})
        assert panel.locator("img").last.bounding_box()["y"] > panel.locator("img").first.bounding_box()["y"]
        page.set_viewport_size({"width":1280,"height":720})
        panel.get_by_text("Remove from comparison").first.click()
        page.locator("article").last.get_by_role("button", name="Compare").click()
        panel.get_by_text("No saved image").wait_for()
        assert "Different seeds" in panel.inner_text()
        assert not panel.get_by_text("Prefer A", exact=True).count()
        missing_run = history(db, "GET", {})["entries"][1]["run"]
        history(db, "POST", dict(action="context", run=missing_run,
                                 context={"images":[{"filename":"missing.png"}]}))
        def check_header(window):
            assert window.evaluate("""el => {
                const bar = el.querySelector(".pe-history-bar");
                const top = bar.getBoundingClientRect().top;
                el.scrollTop = el.scrollHeight;
                const pinned = el.scrollTop > 0 && Math.abs(bar.getBoundingClientRect().top-top) < 2;
                el.scrollTop = 0;
                return pinned;
            }""")
        check_header(page.locator(".pe-history"))
        page.get_by_role("button", name="Dashboard", exact=True).click()
        dash = page.locator(".pe-dashboard")
        dash.locator(".stats").wait_for(timeout=4000)
        page.set_viewport_size({"width":480,"height":420})
        check_header(dash)
        page.set_viewport_size({"width":1280,"height":720})
        assert dash.locator(".stats b").first.inner_text() == "3"
        assert dash.locator(".days button").count() == 30
        assert dash.locator(".pe-showcase a").count() == 2
        assert "filename=2.png" in dash.locator(".pe-showcase a").first.get_attribute("href")
        assert "5 ★" in dash.locator(".pe-showcase a").first.inner_text()
        dash.locator(".pe-showcase a").last.scroll_into_view_if_needed()
        dash.locator(".pe-showcase").get_by_text("Image unavailable", exact=False).wait_for(timeout=4000)
        pages = dash.get_by_role("toolbar", name="Dashboard pages")
        pages.get_by_text("Words").click()
        assert dash.locator(".stats").is_hidden()
        dash.locator(".rank").filter(has_text="test2").first.click()
        assert "1 run · 1 liked · 5.0 ★" in dash.locator(".pe-word-detail").inner_text()
        pages.get_by_text("Learning").click()
        dash.get_by_text("Record at least 20 different prompts", exact=False).wait_for(timeout=4000)
        pages.get_by_text("Setup").click()
        pages.get_by_text("Overview").click()
        dash.evaluate("el=>el.scrollTop=0")
        bounds = dash.bounding_box()
        page.mouse.move(bounds["x"]+bounds["width"]-4, bounds["y"]+bounds["height"]-4)
        page.mouse.down()
        page.mouse.move(bounds["x"]+bounds["width"]-120, bounds["y"]+bounds["height"]-85, steps=8)
        page.mouse.up()
        assert dash.bounding_box()["width"] < bounds["width"] - 50
        width = dash.bounding_box()["width"]
        dismiss_panel(dash)
        page.locator("article").first.get_by_role("button", name="Explore wording").click()
        draft = dash.get_by_label("Wording draft")
        assert draft.input_value() == "test2"
        assert abs(dash.bounding_box()["width"] - width) < 2
        draft.fill("sun, sun, trees")
        dash.get_by_text("Find alternatives").click()
        dash.get_by_text("Save 1 word", exact=False).wait_for(timeout=3000)
        dash.get_by_text("Try in draft").click()
        assert draft.input_value() == "sun, trees"
        page.evaluate("window.noTokenizer = true; prefs['PromptEnvy.Tokens.Encoder'] = 'CLIP-L'")
        draft.fill("moon, moon")
        dash.get_by_text("Find alternatives").click()
        dash.get_by_text("Token counts unavailable", exact=False).wait_for(timeout=3000)
        page.evaluate("window.noTokenizer = false")
        pages.get_by_text("Overview").click()
        dash.get_by_label("Dashboard period").select_option("7")
        dash.locator(".days button").last.wait_for()
        assert dash.locator(".days button").count() == 7
        dash.locator(".days button").last.click()
        assert "3 runs" in dash.locator(".days + .axis").inner_text()
        dash.get_by_label("Prompt side").select_option("negative")
        dash.locator(".stats").wait_for()
        assert "clouds" not in dash.inner_text()
        assert not dash.locator(".rank").filter(has_text="test2").count()
        assert dash.locator(".pe-showcase a").count() == 2
        dash.get_by_label("Rank by").select_option("likes")
        dash.locator(".stats").wait_for()
        page.set_viewport_size({"width":420,"height":720})
        # The sticky bar still offsets the old 20px padding, 4px more than the shared modal has.
        assert dash.evaluate("el=>el.scrollWidth <= el.clientWidth")
        dismiss_panel(dash)
        page.set_viewport_size({"width":1280,"height":720})
        with page.expect_download() as export:
            page.get_by_role("button", name="Export JSON").click()
        assert '"clouds"' in export.value.path().read_text()
        page.locator(".pe-history header button").click()
        page.wait_for_selector("dialog", state="detached")
    print("Prompt History and its dashboard checks passed")
