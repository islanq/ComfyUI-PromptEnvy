"""Optional Chromium test: Seed sources, node notices and the inspector."""
from editor_page import connect_events, dismiss_panel, open_editor

with open_editor() as (page, click):
    click("close")
    page.wait_for_selector("dialog", state="detached")
    connect_events(page)
    page.evaluate("""() => {
        // A node that worked around a problem shows a notice that fades by itself.
        const notices = [];
        app.extensionManager = {toast:{add:notice => notices.push(notice)}};
        events.dispatchEvent(new CustomEvent("promptenvy-warning", {detail:{message:"Could not read 'stepz'"}}));
        delete app.extensionManager;
        if (notices.length !== 1 || notices[0].severity !== "warn" || notices[0].detail !== "Could not read 'stepz'" || !notices[0].life)
            throw new Error("Missing warning notice: " + JSON.stringify(notices));
        const source = {id:8, comfyClass:"EnvySeed", widgets:[],
            addWidget(type,name,value,callback,options={}) {
                const w = {type,name,value,callback,options};
                this.widgets.push(w);
                return w;
            }};
        source.addWidget("text","identity","Main");
        const number = source.addWidget("number","seed",-1);
        source.graph = app.rootGraph = {_nodes:[source]};
        ext.nodeCreated(source);
        const last = source.widgets.at(-1);
        for (const seed of [0, 421727002165313, 72]) {
            events.dispatchEvent(new CustomEvent("promptenvy-seeds",
                {detail:{draws:[{id:"8",identity:"Main",seed}]}}));
            if (last.disabled || last.label !== "♻️ " + seed || number.value !== -1)
                throw Error("Missing broadcast draw");
        }
        last.callback();
        if (!last.disabled || number.value !== 72) throw Error("Did not lock last draw");
        delete app.rootGraph;
        const savedFetch = api.fetchApi;
        api.fetchApi = async (url,opts) => {
            if (url !== "/promptenvy/setting") return savedFetch(url,opts);
            window.settingRequest = JSON.parse(opts.body);
            return {ok:true};
        };
        const id = "PromptEnvy.LoRAs.DisplayLoaded";
        const log = ext.getCustomWidgets().PROMPTENVY_LOG_LORAS({
            addWidget:()=>({options:{}})
        }, "display_loras").widget;
        window.settingRequest = null;
        allSettings[id].onChange(false);
        if (settingRequest) throw Error("Announced startup setting");
        for (const enabled of [true,false]) {
            prefs[id] = enabled;
            allSettings[id].onChange(enabled);
            if (settingRequest.key !== "DisplayLoaded" || settingRequest.enabled !== enabled ||
                log.serializeValue() !== enabled) throw Error("LoRA setting not forwarded");
        }
        api.fetchApi = savedFetch;
    }""")
    page.evaluate("app.graph = {serialize:() => ({id:'inspected'})}; inspectSeeds()")
    inspector = page.locator(".pe-inspector")
    inspector.get_by_text("Start monitoring", exact=True).click()
    page.evaluate("""() => {
        window.realApi = api.fetchApi;
        const history = {};
        api.fetchApi = async url => ({ok:true,json:()=>url.startsWith("/history/") ? history : {workflows:[],runs:[]}});
        window.runInspected = (id, color, seed) => {
            const graph = {
                1:{class_type:"PromptEnvy", inputs:{seed:7,broadcast:true,variables:JSON.stringify({values:{Hair:color}})}},
                2:{class_type:"EnvyousClient", inputs:{mode:"Envyous Client",name:"Upscale",seed_mode:"derived",
                    template:"{{Hair}}", snapshot:JSON.stringify({text:color,seed})}},
                3:{class_type:"KSampler",inputs:{seed:["2",1]}},
                4:{class_type:"KSampler",inputs:{seed:8}},
                5:{class_type:"Unused",inputs:{secret:"never display this"}}
            };
            history[id]={prompt:[0,id,graph,{extra_pnginfo:{workflow:{id:"inspected"}}}]};
            function send(type, data={}) {
                events.dispatchEvent(new CustomEvent(type,{detail:{prompt_id:id,...data}}));
            }
            send("execution_start");
            send("execution_cached",{nodes:["4"]});
            send("executing",{node:"2"});
            events.dispatchEvent(new CustomEvent("executing",{detail:"3"}));
            send("execution_success");
        };
        runInspected("jobA","blue",15);
    }""")
    inspector.get_by_text("No baseline").first.wait_for()
    inspector.get_by_role("button", name="Node", exact=True).click()
    page.evaluate('runInspected("jobB","green",9007199254740991)')
    inspector.get_by_text("9007199254740991 ← #2", exact=True).wait_for()
    rows = inspector.locator("tbody tr")
    assert "Started" in rows.nth(1).inner_text() and "{{Hair}}" in rows.nth(1).inner_text()
    assert "upstream #2" in rows.nth(2).inner_text() and "previous seed 15" in rows.nth(2).inner_text()
    assert "Cached" in rows.nth(3).inner_text() and "Unchanged" in rows.nth(3).inner_text()
    assert "Unknown" in rows.nth(4).inner_text() and "never display this" not in inspector.inner_text()
    inspector.get_by_label("Show nodes").select_option(label="Changed")
    assert rows.count() == 3
    inspector.get_by_label("Inspected run").select_option("jobA")
    assert rows.count() == 0
    inspector.get_by_text("Stop monitoring").click()
    inspector.get_by_text("Clear live", exact=True).click()
    dismiss_panel(inspector)
    page.evaluate("api.fetchApi = realApi; app.graph = {_nodes:[]}")
    page.evaluate("""() => {
        window.originalPreviewApi = api.fetchApi;
        node.id = 1;
        node.inputs = [{name:"seed",link:12}];
        window.probeSeed = 71;
        window.hooks = 0;
        window.externalWidget = {name:"seed",value:1};
        node.getInputNode = () => ({widgets:[externalWidget,{afterQueued(){hooks++}}]});
        app.graphToPrompt = async () => ({output:{
            1:{inputs:{seed:["2",0]}},2:{class_type:"DemoSeed",inputs:{seed:probeSeed}},
            3:{class_type:"SaveImage",inputs:{}}}});
        api.fetchApi = async (url, opts) => {
            if (url === "/prompt") {
                const {prompt} = JSON.parse(opts.body);
                if (prompt[3] || !prompt[2]) throw Error("Bad preview scope");
                window.probeId = Object.keys(prompt).find(k => k.startsWith("envy_preview_"));
                return {ok:true,json:()=>({prompt_id:"probe"})};
            }
            if (url === "/history/probe") return {ok:true,json:()=>({probe:{outputs:{
                [probeId]:{envy_preview:[JSON.stringify({positive:"connected",negative:"",seed:probeSeed})]}
            }}})};
            return originalPreviewApi(url,opts);
        };
        launch();
    }""")
    page.get_by_text("External Seed: pending").wait_for()
    click("resolve")
    page.get_by_text("Current external seed: 71", exact=True).wait_for()
    click("resolve")
    page.get_by_text("likely FIXED", exact=False).wait_for()
    page.evaluate("probeSeed=72")
    click("reroll")
    page.get_by_text("possibly randomized", exact=False).wait_for()
    assert page.evaluate("hooks") == 3
    assert page.evaluate("externalWidget.value") == 72
    assert page.get_by_label("positive preview").input_value() == "connected"
    click("close")
    page.wait_for_selector("dialog", state="detached")
    page.evaluate("""() => {
        api.fetchApi = originalPreviewApi;
        node.inputs = [];
        window.seedA = {id:2,comfyClass:"EnvySeed",widgets:[{name:"identity",value:"A"},{name:"seed",value:20}]};
        window.seedB = {id:3,comfyClass:"EnvySeed",widgets:[{name:"identity",value:"B"},{name:"seed",value:30}]};
        node.graph = {_nodes:[node,seedA,seedB]};
        launch();
    }""")
    page.get_by_text("External Seed: 20").wait_for()
    page.get_by_label("Seed source").select_option(index=2)
    assert page.get_by_label("Broadcast seed").input_value() == "30"
    page.get_by_text("Randomize each time", exact=False).click()
    assert page.evaluate("seedB.widgets[1].value") == -1
    click("resolve")
    page.wait_for_selector("[data-action=resolve]:enabled")
    last = int(page.locator(".pe-editor header span").first.inner_text().split(": ")[1].split(" ·")[0])
    page.get_by_text("Use Last Seed", exact=False).click()
    assert page.evaluate("seedB.widgets[1].value") == last
    page.get_by_text("New Fixed Random Seed", exact=False).click()
    assert page.evaluate("seedB.widgets[1].value >= 0 && seedA.widgets[1].value === 20")
    click("close")
    page.wait_for_selector("dialog", state="detached")
    print("Seed sources, node notices and the inspector checks passed")
