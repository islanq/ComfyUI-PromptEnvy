"""Optional Chromium smoke test. Run from the repository root with Playwright installed."""
import re
from browser import extension, launch, serve_extension, web
from test_node import package
from playwright.sync_api import expect, sync_playwright
from pathlib import Path
from types import SimpleNamespace
import sys

def dismiss_panel(panel):
    panel.locator("header .pe-button-close").click()

def close_is_at_right(panel):
    """The editor's own header rules must not move the close button of windows opened inside it."""
    header = panel.locator("header").bounding_box()
    close = panel.locator("header .pe-button-close").bounding_box()
    assert abs(header["x"] + header["width"] - close["x"] - close["width"]) < 2, "close button left the top right"


with sync_playwright() as pw:
    browser=launch(pw)
    page=browser.new_page()
    serve_extension(page)
    page.expose_function('preview',package.preview)
    page.expose_function('testCondition', package.test_condition)
    page.expose_function('previewClients',package.preview_clients)
    page.route("http://local.test/", lambda route: route.fulfill(body="<body></body>", content_type="text/html"))
    page.goto("http://local.test/")
    from tempfile import TemporaryDirectory
    from promptenvy.memory import memory
    from promptenvy.history import history
    collections_dir = TemporaryDirectory()
    from promptenvy.transfer import export_data, restore
    def transfer_api(data):
        paths = {key:Path(collections_dir.name)/key for key in ("snippets","memory","history")}
        root = Path(collections_dir.name) / "wildcards"
        root.mkdir(exist_ok=True)
        if data["action"] == "restore":
            return restore(paths, data["bundle"], root)
        return export_data(paths, data.get("templates"), root)
    page.expose_function("transferApi", transfer_api)
    page.expose_function("memoryApi", lambda data: memory(Path(collections_dir.name)/"memory", data))
    page.expose_function("collectionsApi", lambda data: history(Path(collections_dir.name)/"db", "POST", data))
    page.route("**/promptenvy/lora-thumbnail?*", lambda route: route.fulfill(content_type="image/svg+xml",
               body='<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60"/>'))
    page.evaluate("""() => {
    window.app={registerExtension(ext){window.ext=ext}};
    window.api=Object.assign(new EventTarget(), {apiURL:path=>path, async fetchApi(url,opts){
        if(url.endsWith("/promptenvy/setting")) {
            window.settingRequest = JSON.parse(opts.body);
            return {ok:true};
        }
        if(url.endsWith("/promptenvy/ai-presets")) {
            const data = JSON.parse(opts.body);
            if (data.action === "update") window.updatedPreset = data;
            return {ok:true,json:()=>({presets:[{name:"Lighting",instructions:"Use natural lighting"}]})};
        }
        if(url.endsWith("/promptenvy/local-ai")) {
            const data = JSON.parse(opts.body);
            if (data.action === "status") return {ok:true,json:()=>window.nativeJob || {phase:"Idle"}};
            if (data.action === "eject") {
                window.ejected = data.job;
                window.nativeJob = null;
                return {ok:true,json:()=>({phase:"Idle"})};
            }
            (window.localCalls ??= []).push(data);
            if (data.action === "models" && data.provider === "comfy")
                return {ok:true,json:()=>({models:data.refresh ? ["new.safetensors"] : ["old.safetensors","twin.safetensors"],encoder_types:["krea2","wan"],paths:{"old.safetensors":"/enc/old"},
                    details:{"old.safetensors":{family:"Qwen3-VL",note:"Built to read images.",writes:true,vision:"ready",vision_tensors:315,locked:false,recycles:true,contents:{files:1,bytes:5e9},strengths:["Long text"],quant:"Q4_K_M",mtp:true,thinking:"switch",tools:true,
                        bytes:5e9,lengths:[{device:"ComfyUI",runs:5,words:48.2,characters:286}],thoughts:[{kind:"Medium",device:"ComfyUI",runs:4,think:6.4,stopped:1}],dings:window.dings ?? [],replies:[{settings:{Instructions:"Custom",Thinking:"Off"},count:3},{settings:{Instructions:"Custom",Thinking:"On"},count:1}],speeds:[{kind:"Text",device:"ComfyUI",runs:3,seconds:1.24,rate:50,load:2,loads:1,recent:[{seconds:1,rate:45,load:2},{seconds:1.4,rate:55,load:null}]}],card:null}}})};
            if (data.action === "speed") return {ok:true,json:()=>({speeds:[{kind:"Speed test",device:"ComfyUI",runs:1,seconds:2,rate:64,load:3,loads:1,recent:[]}]})};
            if (data.action === "tests") {
                window.promptTests ??= [];
                if (data.examples) promptTests = [{id:1,name:"Tags",system_prompt:"",instructions:"Return only tags.",prompt:"a fox",expected:"red fox"}];
                if (data.tests) promptTests = [...promptTests, ...data.tests.map(test => ({...test, id:promptTests.length + 1}))];
                return {ok:true,json:()=>({tests:promptTests,results:window.promptResults ?? []})};
            }
            if (data.action === "evaluate") {
                (window.promptResults ??= []).push({id:promptResults.length + 1,file:"/enc/old",test:data.test,settings:{Temperature:String(data.temperature),Thinking:data.thinking ? "On" : "Off"},
                    reply:data.temperature ? "red fox" : "Here is a descriptive scene of a red fox",seconds:1,created:"now",embedder:null,score:null});
                return {ok:true,json:()=>({id:promptResults.length})};
            }
            if (data.action === "score") {
                for (const result of promptResults) if (data.ids.includes(result.id)) Object.assign(result, {embedder:"/embed/bge.gguf",score:result.settings.Temperature === "0" ? 0.8 : 0.9});
                return {ok:true,json:()=>({scored:data.ids.length})};
            }
            if (data.action === "ding") {
                window.dings = data.id ? data.reason ? dings.map(ding => ({...ding, reason:data.reason})) : [] :
                    [{id:1,settings:data.settings,created:"2026-12-26 12:00",reason:"Ignored instructions",reply:data.reply,messages:data.messages,sampling:data.sampling}];
                return {ok:true,json:()=>({id:1,dings})};
            }
            if (data.action === "lock") return {ok:true,json:()=>({locked:data.locked})};
            if (data.action === "delete") return {ok:true,json:()=>({deleted:true,recycled:true})};
            if (data.action === "lookup") return {ok:true,json:()=>({family:"Qwen3-VL",writes:true,vision:"ready",strengths:[],speeds:[],
                card:{repo:"maker/model",digest:"abc",text:"<b>Vivid</b> captions.",base:"",license:"mit",downloads:1200,likes:3}})};
            if (data.independent) {
                const i = data.sampling.seed - 321;
                if (i === 1) return {ok:false, json:()=>({retryable:true,error:"Incomplete response"})};
                return {ok:true, json:()=>({text:["dawn","","noon","dusk"][i], reasoning:data.thinking ? "Model notes "+i : ""})};
            }
            if (data.provider === "native" && data.action === "models") return {ok:true,json:()=>({
                models:["a","b"], roots:["/models/LLM"], missing:[], entries:{
                    a:{label:"Chat · chat.gguf",role:"Chat",backend:"llama_cpp"}, b:{label:"Embedding · bge.gguf",role:"Embedding",path:"/embed/bge.gguf"}
                }
            })};
            return {ok:true,json:()=>data.action === "models" ? {models:["embed","one","two"]} :
                data.action === "rank" ? {scores:[0.1,0.8],dimensions:2} :
                data.mode === "Alternatives" ? {reasoning:data.thinking ? "Model notes" : "",text:["dawn","noon","dusk"].join(String.fromCharCode(10))} :
                data.sampling ? {text:"scene " + data.sampling.seed, debug:data.debug && {
                    provider:data.provider, model:data.model, seed:data.sampling.seed,
                    messages:[{role:"system",content:"Example system"},{role:"user",content:data.prompt}]}} :
                {text:data.model+" portrait",seconds:1.2,tokens:2}};
        }
        if(url.endsWith("/promptenvy/community")) {
            const body = JSON.parse(opts.body);
            (window.communityRequests ??= []).push(body);
            const set = window.communitySet ??= {id:7,kind:"search",name:"",vaults:[],extra:0,creators:40,busiest:0.06,family:"Krea2",tags:[["portrait",1441]],rating:"PG",sort:"Most Collected",pages:0,received:0,
                fetched:1700000000,prompts:0,promoted:0,downvoted:0,omitted:0,more:true,changed:true,trained:null};
            if (body.action === "list") return {ok:true,json:()=>({families:["Krea2","SDXL"],sorts:["Most Collected","Most Reactions"],sets:[...(window.communityMade ?? []), ...(set.pages ? [set] : [])]})};
            const make = data => { const made = {...set, id:8 + (window.communityMade ??= []).length, vaults:[], trained:null, more:false, tags:[], ...data}; communityMade.push(made); return {ok:true,json:()=>({...made})}; };
            if (body.action === "new_vault") return make({kind:"vault", name:body.name, prompts:0, received:0});
            if (body.action === "merge") return make({kind:"merged", name:body.name});
            if (body.action === "save") { const vault = communityMade.find(row => row.id === body.vault); vault.prompts += body.saved ? 1 : -1; return {ok:true,json:()=>({...vault})}; }
            if (body.action === "vaults") Object.assign(set, {vaults:body.vaults, extra:body.vaults.length, changed:true});
            if (body.action === "collect") Object.assign(set, {pages:set.pages + 1, received:set.received + 200, prompts:set.prompts + 150});
            if (body.action === "gallery") return {ok:true,json:()=>({total:2,items:[1,2].map(image => ({image,positive:"portrait, scene " + image,author:"maker",level:image === 1 ? 1 : 2,url:image === 1 ? "https://image.civitai.com/key/1/original=true/1.jpeg" : "",base:"Krea 2",likes:5,vote:0,saved:0}))})};
            if (body.action === "vote") Object.assign(set, {changed:true, promoted:body.vote === 1 ? 1 : 0});
            if (body.action === "train") Object.assign(set, {changed:false, trained:{prompts:300,phrases:4,dimensions:2,score:1.6,common:1.4,when:1}});
            if (body.action === "embedding") return {ok:true,json:()=>({id:7,family:"Krea2",base:"Krea 2",tags:set.tags,dimensions:2,
                names:["portrait","fog","warm mist","city"],share:[0.5,0.4,0.3,0.4],vectors:btoa(String.fromCharCode(127,0,126,12,120,40,0,127)),loras:[{version:83,mean:0.75,images:4,recorded:3}]})};
            if (body.action === "delete") delete window.communitySet;
            return {ok:true,json:()=>({...set})};
        }
        if(url.endsWith("/promptenvy/transfer")) return {ok:true,json:()=>transferApi(JSON.parse(opts.body))};
        if(url.endsWith("/promptenvy/memory")) return {ok:true,headers:{get:()=>"My%20Profile/memory.sqlite3"},json:()=>memoryApi(JSON.parse(opts.body))};
        if(url.endsWith("/promptenvy/history")) {
            const data=JSON.parse(opts.body);
            if (data.action === "personal_train") return {ok:true,json:()=>({
                documents:4, boosted:2, terms:[{tag:"rim light",count:3,preference:2,neighbors:[]}]
            })};
            if (data.action === "lora_versions") return {ok:true,json:()=>({83:{name:"rain.safetensors",base:""}})};
            if (data.action === "lora_collection") {
                const payload = await collectionsApi(data);
                return {ok:true,json:()=>payload};
            }
            if (data.action === "lora_lookup") (window.lookupCalls ??= []).push(data);
            if (data.action === "lora_lookup") return {ok:true,json:()=>({samples:["data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs="],items:[{name:data.name,
                selected:data.index ?? -1, title:data.alias || (data.provider === "edit" ? "Golden lamp" : "Matched name"), provider:data.provider, notes:"Example notes", base:"Krea2"}]})};
            if (data.action === "lora_usage") return {ok:true,json:()=>({uses:{"Krea2/Style/light.safetensors":3},
                modified:{"MOSS/Style/lighting.safetensors":1700000000000}})};
            if (data.action === "lora_catalog") window.catalogCalls=(window.catalogCalls||0)+1;
            if (data.action === "lora_catalog") return {ok:true,json:()=>({items:data.names.map(name => ({
                name, base:name.split("/")[0].split(String.fromCharCode(92))[0], preview:name.includes("v1"),
                title:name.includes("v1")?"Golden lamp":"",author:"Ada",triggers:["lit_style"]
            }))})};
            if (data.words) window.myTriggers=data.words;
            return {ok:true,json:()=>({title:"Lighting",base:"Krea2",triggers:["lit_style"],
                training:[["sky",50]],words:window.myTriggers||[],current:{weight:0.75},
                stats:{runs:8,total:20,liked:1,rated:2,last:"2026-01-05 12:00:00",average:0.72,lowest:0.4,highest:1,
                    weights:[[0.75,6],[1,2]],models:[["krea2_turbo.safetensors",7]]},
                bases:{"Krea2/Style/light.safetensors":"Krea 2","other.pt":"SDXL"},
                partners:[{name:"Krea2/Style/light.safetensors",weight:-0.5,uses:4,liked:3},
                    {name:"other.pt",weight:0.5,uses:2,liked:2}]})};
        }
        if(url.endsWith("/promptenvy/lora-roots")) return {ok:true,json:()=>[
            {path:"/comfy/models/loras",state:"Available"},{path:"/extra",state:"Missing"}]};
        if(url.endsWith("/condition")) return {ok:true,json:()=>testCondition(JSON.parse(opts.body))};
        if(url.endsWith("/models/loras")) return {ok:true,json:()=>[
            "SDXL/Sliders/lighting.safetensors".replaceAll("/",String.fromCharCode(92)),"Krea2/Sliders/lighting_v1.safetensors",
            "MOSS/Style/lighting.safetensors","Krea2/Style/light.safetensors",
            ...(window.extraModels || [])]};
        if(url.endsWith("/tokens")) return {ok:true,json:()=>JSON.parse(opts.body).texts.map(t=>({
            tokens:t.length, chunks:Math.max(1,Math.ceil(t.length/75))
        }))};
        if(url.endsWith("/list")) return {ok:true,json:()=>({revision:"abc",text:"golden hour",sample:"moonlight"})};
        if(url.endsWith("/wildcards")) return {ok:true,json:()=>["lighting"]};
        try { const value=await preview(JSON.parse(opts.body)); return {ok:true,json:()=>value} }
        catch(e){return {ok:false,json:()=>({error:e.message})}}
    }});
    window.nodeLayout=()=>({size:[300,400],computeSize(){return [300,400]},setSize(size){this.size=size}});
    window.node={comfyClass:"PromptEnvy",properties:{},widgets:Object.entries({
      positive:"{cat|dog}",negative:"blur",seed:4,cleanup:false,locked:false,broadcast:false
    }).map(([name,value])=>({name,value})),addWidget(t,n,v,cb){if(n==="Prompt history") window.openHistory=cb; else if(n==="Seed & cache inspector") window.inspectSeeds=cb; else window.launch=cb},setDirtyCanvas(){},...nodeLayout()};
    }""")
    page.expose_function("bundledTags", lambda: (web / "autocomplete.txt").read_text(encoding="utf-8"))
    page.evaluate("""() => {
        window.prefs = {};
        window.EnvyTrigger = {ids:() => []};
        app.ui = {settings: {addSetting(s){(window.allSettings??={})[s.id]=s;window.setting=s; prefs[s.id]=s.defaultValue},
            setSettingValue(id,value){prefs[id]=value},getSettingValue(id){return prefs[id]}}};
        const realFetch = window.fetch;
        window.fetch = async (url, options) => {
            if (String(url).startsWith("https://image.civitai.com/")) return realFetch(url, options);
            window.lastFetch = [String(url), options.credentials];
            if (url.hostname === "local.test") return new Response(await bundledTags());
            if (url.hostname === "custom.test") return new Response("zebra_lines,1\\nzebra_stripes,20");
            return new Response("<html>error</html>");
        };
    }""")
    page.evaluate("""async base => {
        await import(base + "promptenvy.js");
        const history = {...await import(base + "history.js"), ...await import(base + "history_store.js")};
        window.testLearned = history.learned;
        window.loadSuggestions = async () => {
            // Refreshes on registration. Keep the current preferences instead of resetting their defaults.
            history.setupHistory({ui:{settings:{...app.ui.settings, addSetting(){}}}},
                {fetchApi:(...args) => api.fetchApi(...args), addEventListener(){}}, console.warn);
            await new Promise(resolve => setTimeout(resolve));
        };
    }""", extension)
    page.add_style_tag(content="dialog {position:absolute!important; inset:0 auto auto 0!important; margin:0!important}")
    page.evaluate("""() => {
        window.entries = [];
        const original = api.fetchApi;
        api.fetchApi = async (url, opts) => {
            if (!url.endsWith("/snippets")) return original(url, opts);
            const data = JSON.parse(opts.body);
            if (data.action === "save") entries.push(data.item);
            return {ok:true,json:()=>({items:entries})};
        };
        const menu = {...nodeLayout(), comfyClass:"PromptEnvy", properties:{promptEnvyRecipe:"saved",promptEnvyVariables:[{name:"Hair"}]},
            widgets:[], configure(info){info.widgets_values.forEach((v,i)=>this.widgets.filter(w=>w.serialize!==false)[i].value=v)},
            addWidget(type,name,value,callback,options={}) {
                const w = {name,type,value,options,callback};
                this.widgets.push(w);
                return w;
            }};
        const custom = ext.getCustomWidgets();
        for (const key of ["positive","negative","seed","control_after_generate","cleanup","locked"])
            menu.addWidget("text",key,null);
        custom.PROMPTENVY_RECIPE(menu, "recipe");
        menu.addWidget("toggle","broadcast",false);
        menu.addWidget("text","director","Main");
        custom.PROMPTENVY_LIBRARY(menu, "macros");
        custom.PROMPTENVY_VARIABLES(menu, "variables");
        custom.PROMPTENVY_SEED_SOURCE(menu, "seed_source");
        ext.nodeCreated(menu);
        const visible = menu.widgets.slice(2).filter(w=>!w.hidden);
        const labels = visible.map(w=>w.label ?? w.name).join("|");
        if (visible.some(w=>!w.tooltip && !w.options.tooltip) || labels !==
            "Seed source|Seed|Seed Control|Locked|Broadcast|Snippets|Prompt History|Seed & Cache Inspector|Edit Prompt|Resolve & Preview")
            throw Error("Unexpected PromptEnvy control layout: " + labels);
        if (menu.widgets.filter(w=>w.type === "button" && !w.hidden).some(w=>!w.options.iconClass?.includes("pe-node-icon-")))
            throw Error("A PromptEnvy node button has no icon");
        menu.configure({widgets_values:["cat","blur",7,"fixed",true,false,"","","Studio",true,""]});
        const saved = menu.widgets.filter(w=>w.serialize!==false);
        saved[7].callback(true);
        if (saved[8].hidden) throw Error("Director hidden during broadcast");
        if (saved[7].value !== true || saved[8].value !== "Studio" || saved[9].value !== "" ||
            saved[6].serializeValue() !== "saved" || JSON.parse(saved[10].serializeValue()).definitions[0].name !== "Hair")
            throw Error("Workflow values lost");
        ext.nodeCreated(node);
        window.condition = {comfyClass:"PromptEnvyCondition", inputs:[{name:"text",link:1}],
            widgets:Object.entries({source:"text",operator:"whole phrase",key:"",query:"cat",text:"",
                invert:false,true_index:5,false_index:2}).map(([name,value])=>({name,value})),
            getInputNode:()=>node,getInputLink:()=>({origin_slot:0}),setDirtyCanvas(){},
            addWidget(t,n,v,cb){return window.ruleButton={name:n,label:n,callback:cb}}};
        condition.widgets.push(ext.getCustomWidgets().PROMPTENVY_HISTORY_COUNT(condition,"history_count").widget);
        ext.nodeCreated(condition);
        window.client = {comfyClass:"EnvyousClient", setDirtyCanvas(){}, widgets:Object.entries({
            name:"Hair", template:"silver", mode:"Envyous Client", director:"Main", seed_mode:"inherit",seed_value:0,family:""
        }).map(([name,value])=>({name,value}))};
        const other = (key,value) => ({...client, widgets:client.widgets.map(w=>w.name===key?{...w,value}:w)});
        node.graph = {_nodes:[node,client,{...client,mode:2},{...client,mode:4},
            other("mode","Standalone"),other("director","Other")]};
        const fetch = api.fetchApi;
        api.fetchApi = async (url,opts) => {
            if (!url.endsWith("/director")) return fetch(url,opts);
            return {ok:true,json:()=>previewClients(JSON.parse(opts.body))};
        };
        launch();
    }""")
    page.evaluate("ruleButton.callback()")
    expect(page.get_by_role("button", name=re.compile(r"^Check prompts, \d+ found$"))).to_be_visible()
    # Buttons that show only an icon still need a name and a tooltip.
    unnamed = page.locator(".pe-editor[open] .pe-icon-button").evaluate_all(
        "buttons => buttons.filter(b => !b.ariaLabel || !b.title || !b.querySelector('svg')).map(b => b.outerHTML)")
    assert unnamed == [], unnamed
    assert page.evaluate("ruleButton.label") in ("Test · True · Index 5 · text", "Test · False · Index 2 · text")
    page.evaluate('condition.onExecuted({promptenvy_branch:["True · Index 5 · text"]})')
    assert page.evaluate("ruleButton.label").startswith("Last run · True")
    assert page.evaluate("""async () => {
        const fetch = api.fetchApi;
        condition.widgets[0].value = "history matches";
        api.fetchApi = async url => ({ok:url.includes("count=1"),json:()=>({count:42})});
        const count = await ruleButton.serializeValue();
        api.fetchApi = fetch;
        return count;
    }""") == "42"
    director = page.locator(".pe-editor[open]")
    toggle = director.get_by_role("switch", name="Director broadcast")
    fetch_clients = director.get_by_text("Fetch clients", exact=True)
    assert not fetch_clients.is_visible()
    toggle.click()
    fetch_clients.click()
    director.locator(".pe-client summary").click()
    director.get_by_text("Variables", exact=True).click()
    director.get_by_text("+ Add variable").click()
    director.get_by_label("Variable name").fill("Light")
    director.get_by_label("Variable template").fill("gold")
    director.get_by_label("Hair client template").fill("{{Light}}")
    # Changing a variable resolves again, which briefly disables its lock.
    page.wait_for_selector('[data-action=lock]:enabled')
    page.wait_for_function("document.querySelector('.pe-vars span').textContent === 'gold'")
    director.locator(".pe-vars").get_by_text("Lock", exact=True).click()
    assert director.locator(".pe-vars").get_by_text("Reroll").is_disabled()
    mem = page.locator(".pe-memory")
    page.locator('[data-action=memory]').click()
    mem.get_by_label("Memory name").fill("Light set")
    mem.get_by_text("Save variables", exact=True).click()
    mem.get_by_text("Restore variables", exact=True).wait_for()
    dismiss_panel(mem)
    director.locator(".pe-vars").get_by_text("Unlock", exact=True).click()
    page.locator('[data-action=memory]').click()
    page.once("dialog", lambda confirm: confirm.accept())
    mem.get_by_text("Restore variables", exact=True).click()
    page.wait_for_selector(".pe-memory", state="detached")
    assert director.locator(".pe-vars").get_by_text("Reroll").is_disabled()
    fetch_clients.click()
    page.wait_for_function("document.querySelector('.pe-client textarea[readonly]').value === 'gold'")
    director.locator(".pe-mappings summary").click()
    director.get_by_text("+ Add mapping").click()
    director.get_by_label("Rule name").fill("Lighting")
    director.get_by_label("Mapping family").fill("Krea2")
    director.get_by_label("Replacement LoRA", exact=True).fill("krea sli light")
    director.get_by_label("Replacement LoRA matches").select_option("Krea2/Sliders/lighting_v1.safetensors")
    director.get_by_label("Mapping weight").fill("0.6")
    director.get_by_label("Hair target family").fill("Krea2")
    director.get_by_label("Hair client template").fill("{{Light}}, {{LoRA.Lighting}}")
    page.wait_for_function("document.querySelector('.pe-client textarea[readonly]').value === 'gold, <lora:Krea2/Sliders/lighting_v1.safetensors:0.6>'")
    page.wait_for_selector('[data-action=lock]:enabled')
    director.get_by_text("Save templates", exact=True).click()
    assert page.evaluate('client.widgets[1].value === "{{Light}}, {{LoRA.Lighting}}" && client.widgets[6].value === "Krea2" && node.properties.promptEnvyVariables[0].locked === "gold"')
    page.evaluate("launch()")
    assert director.locator(".pe-client").count() == 1
    assert director.get_by_label("Mapping family").input_value() == "Krea2"
    toggle.click()
    assert not director.locator(".pe-client").is_visible()
    # Arrow keys move through the tools. Resolve gives focus back when it finishes.
    focused = "document.activeElement.dataset.action"
    page.locator("[data-action=library]").focus()
    page.keyboard.press("ArrowRight")
    assert page.evaluate(focused) == "pairs"
    page.keyboard.press("End")
    assert page.evaluate(focused) == "broadcast"
    page.keyboard.press("ArrowRight")
    assert page.evaluate(focused) == "library"
    assert page.locator(".pe-toolbar button[tabindex='0']").count() == 1
    page.locator("[data-action=resolve]").press("Enter")
    page.wait_for_selector("[data-action=lock]:enabled")
    assert page.evaluate(focused) == "resolve"
    director.get_by_role("button", name="Close Resolve & Preview", exact=True).click()
    page.evaluate("""() => {
        node.graph={};
        launch();
    }""")
    page.set_default_timeout(3000)
    def click(action): page.locator('[data-action='+action+']').click()
    out=page.locator('textarea').nth(1)
    page.wait_for_selector('[data-action=lock]:enabled')
    click("memory")
    mem = page.locator(".pe-memory")
    mem.get_by_label("Memory name").fill("Test note")
    mem.get_by_label("Temporary snippet").fill("misty forest")
    mem.get_by_text("Save snippet", exact=True).click()
    mem.get_by_text("Saved to session.").wait_for()
    mem.locator("input").first.fill("Film")
    mem.get_by_text("Copy to project").click()
    mem.get_by_text("Saved to project.").wait_for()
    page.get_by_text("Saved to My Profile/memory.sqlite3", exact=True).wait_for()
    mem.get_by_text("Copy to global").click()
    mem.get_by_text("Saved to global.").wait_for()
    mem.get_by_label("Memory scope").select_option("session")
    mem.get_by_text("Save preview", exact=True).click()
    mem.get_by_text("Restore preview").wait_for()
    dismiss_panel(mem)
    page.wait_for_selector(".pe-memory", state="detached")
    saved_output = out.input_value()
    out.fill("temporary edit")
    click("memory")
    page.once("dialog", lambda confirm: confirm.accept())
    mem.get_by_text("Restore preview", exact=True).click()
    page.wait_for_selector(".pe-memory", state="detached")
    assert out.input_value() == saved_output
    import json
    click("transfer")
    transfer = page.locator(".pe-transfer")
    with page.expect_download() as exported:
        transfer.get_by_text("Download profile backup").click()
    backup_file = exported.value.path()
    bundle = json.loads(backup_file.read_text())
    assert bundle["kind"] == "backup" and "browser" in bundle
    bundle["browser"]["pairs"] = [dict(name="Travel", positive="sea", negative="haze")]
    bundle["browser"]["recipes"] = [["Travel", json.dumps({"steps":[{"type":"dedupe"}]})]]
    bundle["browser"]["preferences"]["Wildcards.Watch"] = True
    upload_bundle = transfer.locator('input[type="file"]')
    upload_bundle.set_input_files({"name":"restore.json", "mimeType":"application/json", "buffer":json.dumps(bundle).encode()})
    transfer.get_by_text("Merge backup", exact=True).click()
    transfer.get_by_text("Backup merged.", exact=False).wait_for()
    assert not page.evaluate("prefs['PromptEnvy.Wildcards.Watch']")
    assert page.evaluate("JSON.parse(localStorage.getItem('PromptEnvy.recipes.v1'))[0][0]") == "Travel"
    page.evaluate("localStorage.removeItem('PromptEnvy.recipes.v1');localStorage.removeItem('promptenvy.pairs.v1')")
    with page.expect_download() as portable:
        transfer.get_by_text("Export prompt bundle", exact=True).click()
    draft = json.loads(portable.value.path().read_text())
    assert draft["kind"] == "prompt" and "browser" not in draft
    dismiss_panel(transfer)
    transfer.wait_for(state="detached")
    editor = page.locator("dialog")
    def centered():
        box = editor.bounding_box()
        for axis, size in (("x", "width"), ("y", "height")):
            assert abs(2 * box[axis] + box[size] - page.viewport_size[size]) < 2
    centered()
    page.wait_for_selector('output[data-level=ok]')
    before_check = out.input_value()
    out.fill("day, night, (fog:0.4), (fog:1.2), blur")
    click("critique")
    review = page.locator(".pe-critique")
    review.get_by_text("Opposing tags").wait_for()
    review.get_by_text("Both positive and negative").wait_for()
    review.get_by_text("Different weights").wait_for()
    review.get_by_text("positive · (fog:1.2)").click()
    assert out.evaluate("el => el.value.slice(el.selectionStart, el.selectionEnd)") == "(fog:1.2)"
    assert out.input_value() == "day, night, (fog:0.4), (fog:1.2), blur"
    out.fill(before_check)
    out.fill("a" * 76)
    page.wait_for_selector('output[data-level=over]')
    page.evaluate("""() => {
        prefs["PromptEnvy.Tokens.Encoder"]="Qwen 3.5";
        document.dispatchEvent(new Event("promptenvy-encoder"));
    }""")
    page.get_by_text("Qwen 3.5 76 tokens", exact=True).wait_for()
    page.evaluate("""() => {
        prefs["PromptEnvy.Tokens.Budget"]=64;
        document.dispatchEvent(new Event("promptenvy-encoder"));
    }""")
    page.wait_for_selector('output[data-level=over]')
    assert page.locator('output[data-level=over]').inner_text() == "Qwen 3.5 76 / 64"
    page.get_by_role("button", name="Focus", exact=True).click()
    assert editor.bounding_box()["width"] > 1100
    page.get_by_role("button", name="Exit focus").click()
    click("stash")
    stash = page.locator(".pe-stash")
    stash.wait_for()
    close_is_at_right(stash)
    dismiss_panel(stash)
    stash.wait_for(state="detached")
    click("lists")
    close_is_at_right(page.locator(".pe-wildcards"))
    page.get_by_role("button", name="Test draft").click()
    page.get_by_text("Seed 4 · moonlight").wait_for()
    page.locator(".pe-panel-small header .pe-button-close").click()
    page.wait_for_selector(".pe-panel-small", state="detached")
    page.locator("summary").last.click()
    editor.evaluate("el => el.style.width='900px'")
    click("close")
    page.wait_for_selector("dialog", state="detached")
    # Drive the watch endpoint with real files. Shorten only its poll timer.
    from promptenvy.wildcard_editor import edit_list
    with TemporaryDirectory() as folder:
        root = Path(folder)
        light = root / "lighting.txt"
        light.write_text("day")
        page.expose_function("diskWatch", lambda version, name: package.watch_wildcards(version, name, root))
        page.expose_function("diskEdit", lambda data: edit_list(data, root))
        page.evaluate("""() => {
            window.oldApi = api.fetchApi;
            window.oldTimer = window.setTimeout;
            window.setTimeout = (fn, ms, ...args) => oldTimer(fn, ms === 3000 ? 100 : ms, ...args);
            prefs["PromptEnvy.Wildcards.Watch"] = true;
            window.polls = 0;
            api.fetchApi = async (url, opts) => {
                if (url.includes("/wildcards/watch?")) {
                    polls++;
                    const params = new URLSearchParams(url.split("?")[1]);
                    const state = await diskWatch(params.get("version"),params.get("name"));
                    return {ok:true,json:()=>state};
                }
                if (url.endsWith("/list")) return {ok:true,json:()=>diskEdit(JSON.parse(opts.body))};
                return oldApi(url, opts);
            };
            launch();
        }""")
        page.wait_for_selector('[data-action=lock]:enabled')
        preview_before = out.input_value()
        click("lists")
        draft = page.get_by_label("List contents")
        page.wait_for_function("document.querySelector('.pe-wildcards textarea')?.value === 'day'")
        light.write_text("night")
        (root / "sky.json").write_text('["blue"]')
        page.wait_for_function("document.querySelector('.pe-wildcards textarea').value === 'night'")
        page.wait_for_selector('.pe-wildcards option[value=sky]', state="attached")
        draft.fill("unsaved")
        light.write_text("dusk")
        page.get_by_text("File changed on disk", exact=False).wait_for()
        assert draft.input_value() == "unsaved"
        assert page.get_by_text("Save shared list").is_disabled()
        light.unlink()
        page.get_by_text("File removed", exact=False).wait_for()
        assert draft.input_value() == "unsaved"
        light.write_text("dawn")
        page.once("dialog", lambda confirm: confirm.accept())
        page.get_by_text("Reload from disk").click()
        page.wait_for_function("document.querySelector('.pe-wildcards textarea').value === 'dawn'")
        page.locator(".pe-wildcards header button").click()
        assert out.input_value() == preview_before
        click("close")
        page.wait_for_selector("dialog", state="detached")
        polls = page.evaluate("polls")
        page.wait_for_timeout(250)
        assert polls == page.evaluate("polls")
        page.evaluate("""() => {
            api.fetchApi = oldApi;
            window.setTimeout = oldTimer;
            prefs["PromptEnvy.Wildcards.Watch"] = false;
        }""")
    page.evaluate("""() => {
        const key = "PromptEnvy.editor.layout.v1";
        const layout = JSON.parse(localStorage.getItem(key));
        window.savedLayout = {...layout, inset:"20px auto auto 12px"};
        localStorage.setItem(key,JSON.stringify(savedLayout));
        prefs["PromptEnvy.Windows.RememberSize"] = false;
        launch();
    }""")
    assert editor.evaluate("el => !el.style.width && el.style.left === '12px'")
    click("close")
    page.wait_for_selector("dialog", state="detached")
    page.evaluate("""() => {
        localStorage.setItem("PromptEnvy.editor.layout.v1",JSON.stringify(savedLayout));
        prefs["PromptEnvy.Windows.RememberSize"] = true;
        prefs["PromptEnvy.Windows.RememberPlacement"] = false;
        launch();
    }""")
    assert editor.evaluate("el => !el.style.inset")
    page.evaluate('prefs["PromptEnvy.Windows.RememberPlacement"] = true')
    assert editor.bounding_box()["width"] == 900
    assert not page.locator("details").last.evaluate("el => el.open")
    page.locator("summary").last.click()
    template = page.locator("textarea").first
    def slide(handle, distance):
        rect = handle.bounding_box()
        x, y = rect["x"] + rect["width"]/2, rect["y"] + rect["height"]/2
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x + distance, y, steps=5)
        page.mouse.up()

    divider = page.locator(".pe-editor .pe-grip").first
    original_width = template.bounding_box()["width"]
    slide(divider, 90)
    assert template.bounding_box()["width"] > original_width + 65
    assert page.locator("textarea").nth(2).bounding_box()["width"] == template.bounding_box()["width"]
    divider.dblclick()
    assert abs(template.bounding_box()["width"] - original_width) < 2
    def expect_result(text):
        """Wait for the recipe's final text."""
        recipe.get_by_role("button", name="Result", exact=True).hover()
        recipe.locator(".pe-recipe-text[aria-busy=false]").filter(has_text=re.compile("^" + re.escape(text) + "$")).wait_for()

    template.fill("(cat:1.7), mist, blur")
    click("recipe")
    recipe = page.locator(".pe-recipes")
    for kind in ("ban", "weights"):
        recipe.get_by_label("Cleanup step").select_option(kind)
        recipe.get_by_role("button", name="Add step").click()
    recipe.get_by_label("Tags to remove").fill("mist, blur")
    recipe.get_by_label("Always keep").fill("MIST, sky")
    recipe.get_by_label("Target weight").fill("1.2")
    expect_result("(cat:1.2), mist")
    # Pointing at a step shows its text with that step's changes marked.
    cards, text = recipe.locator(".steps article"), recipe.locator(".pe-recipe-text")
    assert cards.locator(".pe-step-number").all_inner_texts() == ["1", "2"]
    assert text.locator("ins").all_inner_texts() == ["1.2"] and not text.locator("del").count()
    cards.first.hover()
    recipe.get_by_text("After step 1 · Remove tags · 1 change", exact=True).wait_for()
    assert text.locator("del").all_inner_texts() == [", blur"] and "1.7" in text.inner_text()
    recipe.get_by_role("button", name="Step 2, Normalize weights, 1 change").hover()
    assert text.locator("del").all_inner_texts() == ["1.7"] and text.locator("ins").all_inner_texts() == ["1.2"]
    # The step stays on show while the pointer is over the text, and typing in a rule shows its step.
    text.hover()
    assert "After step 2" in recipe.inner_text()
    recipe.get_by_label("Tags to remove").fill("mist, blur, dog")
    recipe.get_by_text("After step 1 · Remove tags · 1 change", exact=True).wait_for()
    recipe.get_by_role("button", name="Before", exact=True).hover()
    assert text.inner_text() == "(cat:1.7), mist, blur"
    recipe.get_by_label("Target weight").fill("high")
    recipe.get_by_text("Step 2 (weights)", exact=False).wait_for()
    dismiss_panel(recipe)
    recipe.wait_for(state="detached")
    template.fill("blue_sky, blue_sky, cloud")
    click("recipe")
    recipe = page.locator(".pe-recipes")
    recipe.get_by_label("Cleanup step").select_option("dedupe")
    recipe.get_by_role("button", name="Add step").click()
    recipe.get_by_label("Cleanup step").select_option("underscores")
    recipe.get_by_role("button", name="Add step").click()
    expect_result("blue sky, cloud")
    recipe.get_by_title("Move up").last.click()
    assert "Underscores" in recipe.locator(".steps article").first.inner_text()
    cards = recipe.locator(".steps article")
    cards.first.drag_to(cards.last)
    assert "duplicate" in cards.first.inner_text()
    cards.last.locator("input").uncheck()
    expect_result("blue_sky, cloud")
    assert "Off" in cards.last.inner_text()
    cards.last.locator("input").check()
    expect_result("blue sky, cloud")
    recipe.get_by_label("Recipe name").fill("Sky")
    recipe.get_by_role("button", name="Save", exact=True).click()
    with page.expect_download() as exported:
        recipe.get_by_role("button", name="Export JSON").click()
    recipe.locator("input[type=file]").set_input_files(exported.value.path())
    expect_result("blue sky, cloud")
    assert not recipe.get_by_role("button", name="Apply recipe").count()
    recipe.get_by_role("button", name="New recipe").click()
    recipe.get_by_label("Cleanup step").select_option("replace")
    recipe.get_by_role("button", name="Add step").click()
    recipe.get_by_label("Find", exact=True).fill("cloud")
    recipe.get_by_label("Replace with").fill("blue_sky")
    recipe.get_by_label("Recipe name").fill("Swap")
    recipe.get_by_role("button", name="Save", exact=True).click()
    recipe.get_by_role("button", name="New bundle").click()
    for label in ["Swap", "Sky"]:
        recipe.get_by_label("Bundle recipe").select_option(label)
        recipe.get_by_role("button", name="Add recipe").click()
    expect_result("blue sky")
    # Steps inside a bundle are numbered under their card.
    inner = recipe.get_by_role("button", name="2.1 Remove duplicate tags")
    inner.hover()
    recipe.get_by_text("After step 2.1 · Remove duplicate tags · 1 change", exact=True).wait_for()
    assert inner.get_attribute("aria-pressed") == "true"
    recipe.get_by_title("Move up").last.click()
    # Pointing at a step before the preview has updated still shows that step.
    recipe.get_by_role("button", name="1.2 Underscores to spaces").hover()
    recipe.get_by_text("After step 1.2 · Underscores to spaces", exact=False).wait_for()
    expect_result("blue sky, blue_sky")
    recipe.get_by_title("Move down").first.click()
    assert recipe.get_by_label("Dry run sample").input_value() == "positive"
    recipe.get_by_placeholder("Bundle name").fill("Bundle draft")
    recipe.get_by_role("button", name="Save", exact=True).click()
    page.once("dialog", lambda d: d.accept("Swap then clean"))
    recipe.get_by_role("button", name="Rename").click()
    assert recipe.get_by_label("Bundle name").input_value() == "Swap then clean"
    recipe.get_by_label("Saved recipes").select_option("Swap")
    page.once("dialog", lambda d: d.accept("Replace"))
    recipe.get_by_role("button", name="Rename").click()
    recipe.get_by_label("Saved recipes").select_option("Swap then clean")
    assert "Replace" in recipe.locator(".steps article").first.inner_text()
    dismiss_panel(recipe)
    recipe.wait_for(state="detached")
    assert page.locator('[data-action="cleanup"]').is_hidden()
    assert page.get_by_label("positive cleanup").input_value() == ""
    page.locator("summary").first.click()
    page.get_by_label("positive cleanup").select_option(label="Bundle · Swap then clean")
    page.wait_for_selector('[data-action=lock]:enabled')
    assert out.input_value() == "blue sky"
    page.get_by_label("Apply cleanup", exact=True).uncheck()
    page.wait_for_selector('[data-action=lock]:enabled')
    assert out.input_value() != "blue sky"
    page.get_by_label("Apply cleanup", exact=True).check()
    page.wait_for_selector('[data-action=lock]:enabled')
    assert out.input_value() == "blue sky"
    assert page.get_by_label("negative cleanup").input_value() == ""
    assert not page.locator("details").first.evaluate("el=>el.open")
    page.locator("summary").first.click()
    page.get_by_label("positive cleanup").select_option(label="Recipe · Sky")
    page.wait_for_selector('[data-action=lock]:enabled')
    chips = page.locator("details").first.locator(".pe-chip")
    assert chips.count() == 2
    assert out.input_value() == "blue sky"
    chips.first.get_by_title("Pause Bundle · Swap then clean").click()
    page.wait_for_selector('[data-action=lock]:enabled')
    assert out.input_value() == "blue sky, cloud"
    chips.first.get_by_title("Resume Bundle · Swap then clean").click()
    page.wait_for_selector('[data-action=lock]:enabled')
    assert out.input_value() == "blue sky"
    chips.first.drag_to(chips.last)
    page.wait_for_selector('[data-action=lock]:enabled')
    assert "Recipe · Sky" in chips.first.inner_text()
    assert out.input_value() == "blue sky, blue sky"
    chips.last.get_by_role("button", name="Remove Bundle · Swap then clean").click()
    page.wait_for_selector('[data-action=lock]:enabled')
    assert out.input_value() == "blue sky, cloud"
    template.fill("portrait, ")
    click("library")
    library = page.locator(".pe-library")
    library.wait_for()
    # Default size, then the smallest: the buttons under both columns stay in view without scrolling.
    for height in ("", "1px"):
        library.evaluate("(dialog, height) => { dialog.style.height = height; }", height)
        view = library.locator(".pe-container").bounding_box()
        for name in ("New", "Import file", "Export JSON", "Save snippet", "Delete"):
            button = library.get_by_role("button", name=name, exact=True).bounding_box()
            assert button["y"] + button["height"] <= view["y"] + view["height"] + 1, name + " is cut off"
    library.evaluate("dialog => { dialog.style.height = ''; }")
    box = library.bounding_box()
    page.mouse.move(box["x"] + box["width"] - 4, box["y"] + box["height"] - 4)
    page.mouse.down()
    page.mouse.move(box["x"] + box["width"] + 86, box["y"] + box["height"] + 26, steps=5)
    page.mouse.up()
    assert library.bounding_box()["width"] > box["width"] + 40
    start_left = library.bounding_box()["x"]
    slide(library.locator("header strong"), 40)
    assert library.bounding_box()["x"] > start_left + 30
    before = page.get_by_label("Snippet text").bounding_box()["width"]
    slide(library.locator(".pe-grip"), -72)
    assert page.get_by_label("Snippet text").bounding_box()["width"] > before + 50
    saved_width = library.bounding_box()["width"]
    saved_column = page.get_by_label("Snippet text").bounding_box()["width"]
    library.locator("header button").click()
    library.wait_for(state="detached")
    click("library")
    assert abs(library.bounding_box()["width"] - saved_width) < 2
    assert abs(page.get_by_label("Snippet text").bounding_box()["width"] - saved_column) < 2
    page.get_by_label("Snippet name").fill("studio")
    page.get_by_label("Snippet text").fill("soft light")
    library.get_by_role("button", name="Favorite", exact=True).click()
    page.get_by_role("button", name="Save snippet").click()
    library.locator("option", has_text="★ studio").wait_for(state="attached")
    assert library.get_by_role("button", name="Favorite", exact=True).get_attribute("aria-pressed") == "true"
    library.get_by_role("button", name="Favorites only").click()
    assert library.get_by_label("Saved snippets").locator("option").count() == 1
    page.get_by_role("button", name="Insert macro").click()
    assert template.input_value() == "portrait, {{@studio}}"
    click("resolve")
    page.wait_for_selector('[data-action=lock]:enabled')
    assert out.input_value() == "portrait, soft light"
    page.evaluate("""async () => {
        entries.push({name:"private",text:"not referenced"});
        const test = {...node, addWidget(){return {}}, widgets:[
            {name:"positive",value:"{{@studio}}"}, {name:"negative",value:""}, {name:"locked",value:false}]};
        const {widget}=ext.getCustomWidgets().PROMPTENVY_LIBRARY(test,"macros");
        window.snapshot=await widget.serializeValue();
    }""")
    assert page.evaluate("snapshot") == '{"studio":"soft light"}'
    page.wait_for_selector(".pe-library", state="detached")
    click("close")
    page.wait_for_selector("dialog", state="detached")
    page.evaluate("launch()")
    page.wait_for_selector('[data-action=lock]:enabled')
    title = page.locator("header strong")
    handle = title.bounding_box()
    x, y = handle["x"] + 10, handle["y"] + 10
    start = editor.bounding_box()
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + 100, y + 35)
    page.mouse.up()
    moved = editor.bounding_box()
    assert abs(moved["x"] - start["x"] - 100) < 1
    assert abs(moved["y"] - start["y"] - 35) < 1
    page.set_viewport_size({"width": 880, "height": 640})
    page.wait_for_function("() => document.querySelector('dialog').getBoundingClientRect().right <= innerWidth")
    title.dblclick()
    centered()
    out.fill('edited')
    click('reroll')
    click('undo')
    assert out.input_value()=='edited'
    click('redo')
    assert out.input_value() in ('cat','dog')
    click('undo')
    click('lock')
    assert page.evaluate('node.widgets[0].value==="edited" && node.widgets[4].value')
    page.wait_for_selector('dialog',state='detached')
    page.evaluate('node.widgets[0].value="edited, <lora:manual:0.8>"; launch()')
    assert page.get_by_label("positive template", exact=True).input_value() == "edited, <lora:manual:0.8>"
    page.get_by_label("Weight manual", exact=True).wait_for()
    click('restore')
    assert page.evaluate('node.widgets[0].value==="{cat|dog}" && !node.widgets[4].value')
    page.wait_for_selector('dialog',state='detached')
    page.evaluate('node.widgets[0].value="<lora:manual:0.8>"; launch()')
    page.get_by_label("Weight manual", exact=True).wait_for()
    page.wait_for_selector('[data-action=lock]:enabled')
    panel = page.locator(".pe-lora-panel").first
    items = panel.locator(".pe-lora-items")
    height = items.bounding_box()["height"]
    handle = panel.locator(".pe-lora-resize").bounding_box()
    x, y = handle["x"] + handle["width"] / 2, handle["y"] + handle["height"] / 2
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x, y - 120, steps=8)
    page.mouse.up()
    assert items.bounding_box()["height"] > height
    click("close")
    page.wait_for_selector("dialog", state="detached")
    page.evaluate('node.widgets[0].value="__missing__"; launch()')
    page.get_by_text("Unknown or unsafe",exact=False).wait_for()
    assert page.locator('[data-action=lock]').is_disabled()
    template = page.locator("textarea").first
    template.fill("{round(rand.float(2,4))}")
    template.evaluate("f => f.setSelectionRange(18,18)")
    page.wait_for_function("document.querySelectorAll('.pe-pair-active.pe-depth-1').length === 2")
    template.evaluate("f => f.setSelectionRange(7,7)")
    page.wait_for_function("document.querySelectorAll('.pe-pair-active.pe-depth-0').length === 2")
    template.fill("cat __lighting__ " * 80)
    assert template.evaluate("""field => {
        const layer = field.previousElementSibling;
        return field.clientWidth === layer.clientWidth &&
            Math.abs(field.scrollHeight - layer.scrollHeight) < 3;
    }""")
    template.evaluate("field => field.scrollTop = 120")
    page.wait_for_function("() => document.querySelector('.pe-code div').scrollTop === 120")
    template.fill("__lig")
    template.press("Tab")
    assert template.input_value() == "__lighting__, "
    assert page.locator(".pe-token-2").first.inner_text() == "__lighting__"
    click("resolve")
    page.wait_for_selector('[data-action=lock]:enabled')
    out.fill("cat")
    out.select_text()
    out.press("Control+ArrowUp")
    assert out.input_value() == "(cat:1.1)"
    out.press("Control+ArrowDown")
    assert out.input_value() == "(cat:1)"
    page.evaluate("""async () => {
        const original = api.fetchApi;
        prefs["PromptEnvy.History.Learning"] = 50;
        api.fetchApi = async () => ({ok:true, json:()=>({entries:[
            {positive:"portrait, soft light", negative:"blur", rating:5, context:{models:["Krea2/base.safetensors"]}},
            {positive:"portrait, weak light", negative:"", rating:1},
        ]})});
        await loadSuggestions();
        api.fetchApi = original;
    }""")
    template.fill("portrait")
    page.get_by_label("Suggestions for positive").click()
    ideas = page.locator(".pe-recommendations[open]")
    ideas.get_by_text("1 run · 1 liked · with portrait", exact=True).wait_for()
    assert not ideas.get_by_text("weak light").count()
    page.evaluate('prefs["PromptEnvy.Community.CivitaiKey"]="test-prefill"')
    ideas.get_by_text("Community", exact=True).click()
    community = page.locator(".pe-community")
    collect = community.get_by_role("button", name="Collect prompts")
    collect.wait_for()
    assert page.evaluate("communityRequests.map(r => r.action)") == ["list"], "Opening the window asks Civitai nothing"
    community.get_by_text("Civitai account").click()
    assert community.get_by_label("Civitai API key").input_value() == "test-prefill"
    community.get_by_label("Civitai API key").fill("")
    community.get_by_label("Model family").select_option("Krea2")
    community.get_by_label("Images to search").select_option("1000")
    community.get_by_label("Maximum rating").select_option("R")
    assert page.evaluate('prefs["PromptEnvy.Community.MaximumRating"]') == "R"
    fetched = []
    def picture(route):
        fetched.append(route.request.url)
        route.fulfill(content_type="image/svg+xml", headers={"Access-Control-Allow-Origin":"*"},
                      body='<svg xmlns="http://www.w3.org/2000/svg" width="300" height="400"><rect width="300" height="400" fill="teal"/></svg>')
    page.route("https://image.civitai.com/**", picture)
    assert collect.evaluate("""button => {
        button.click();
        return document.querySelector(".pe-community nav").inert;
    }"""), "The sidebar waits, so Stop stays in reach"
    community.get_by_text("750 prompts from 1,000 images", exact=False).wait_for()
    requests = page.evaluate("communityRequests.filter(r => r.action === 'collect')")
    assert requests[0] == dict(action="collect", family="Krea2", tags=[], rating="R", sort="Most Collected")
    assert requests[1:] == [dict(action="collect", id=7)] * 4
    assert community.get_by_role("button", name="Use for suggestions").is_disabled()
    card = community.locator("article").first
    assert card.locator("a").get_attribute("href") == "https://civitai.com/images/1"
    assert community.locator("article").nth(1).locator("a").get_attribute("href") == "https://civitai.red/images/2"
    assert community.get_by_role("button", name="Show more").is_hidden()
    card.get_by_label("Promote").click()
    community.locator("option", has_text="Promoted · 1").wait_for(state="attached")
    assert card.get_by_label("Promote").get_attribute("aria-pressed") == "true"
    assert page.evaluate("communityRequests.at(-1)") == dict(action="vote", id=7, image=1, vote=1)
    card.get_by_label("Save to vault").click()
    community.get_by_text("Saved to Favorites · 1 prompt.").wait_for()
    assert card.get_by_label("Save to vault").get_attribute("aria-pressed") == "true"
    assert page.evaluate("communityRequests.slice(-2)") == [dict(action="new_vault", name="Favorites"), dict(action="save", id=7, image=1, vault=8, saved=True)]
    card.locator("a").hover()
    zoom = page.locator(".pe-image-zoom")
    zoom.locator('img[src*="/width=1200/"]').wait_for()
    assert zoom.bounding_box()["height"] > card.locator("img").bounding_box()["height"] * 1.5
    with page.expect_download() as download:
        page.keyboard.press("s")
    assert download.value.suggested_filename.startswith("civitai-1.svg")
    assert any("/original=true/" in url for url in fetched), "Saves the original, not the larger copy"
    page.keyboard.press("Escape")
    zoom.wait_for(state="detached")
    assert community.is_visible(), "Escape closes the view, not the window"
    page.mouse.move(1, 1)
    sidebar = community.get_by_role("navigation")
    community.locator("article").nth(1).locator("a").drag_to(sidebar.get_by_role("button", name="Favorites"))
    community.get_by_text("Saved to Favorites · 2 prompts.").wait_for()
    assert community.locator("article").nth(1).get_by_label("Save to vault").get_attribute("aria-pressed") == "true"
    assert page.evaluate("communityRequests.at(-1)") == dict(action="save", id=7, image=2, vault=8, saved=True)
    card.locator("a").drag_to(sidebar.get_by_role("button", name="Krea2 · portrait"))
    assert page.evaluate("communityRequests.at(-1).image") == 2, "Only vaults accept images"
    card.locator("a").drag_to(sidebar.get_by_role("button", name="New vault"))
    community.get_by_label("Vault name").fill("Dropped")
    community.get_by_role("button", name="Create vault").click()
    community.get_by_text("Saved to Dropped.").wait_for()
    assert page.evaluate("communityRequests.find(r => r.vault === 9)") == dict(action="save", id=7, image=1, vault=9, saved=True)
    page.evaluate("communityMade.pop()")
    card.wait_for()
    height = card.locator("a").bounding_box()["height"]
    community.get_by_label("Image size").fill("400")
    assert card.locator("a").bounding_box()["height"] > height * 1.8
    assert page.evaluate("localStorage.getItem('PromptEnvy.Community.ThumbnailSize')") == "400"
    # The page tabs scroll away, then return on scrolling up a little.
    scroller = community.locator(".pe-community-body > div")
    tabs_shown = """() => {
        const tabs = document.querySelector(".pe-community main > .pe-toolbar").getBoundingClientRect();
        return tabs.top >= document.querySelector(".pe-community-body").getBoundingClientRect().top - 1;
    }"""
    scroller.evaluate("el => { el.scrollTop = el.scrollHeight; }")
    page.wait_for_function("!(" + tabs_shown + ")()")
    scroller.evaluate("el => { el.scrollTop -= 20; }")
    page.wait_for_function(tabs_shown)
    assert scroller.evaluate("el => el.scrollTop") > 100, "The tabs return without scrolling to the top"
    community.get_by_role("navigation").get_by_role("button", name="Krea2 · portrait").click()
    community.get_by_role("group", name="Also train with").get_by_label("Favorites").check()
    community.get_by_text("Vaults add 1.", exact=False).wait_for()
    community.get_by_role("button", name="Merge collections…").click()
    choices = community.get_by_role("group", name="Collections to merge")
    choices.get_by_label("Favorites").check()
    assert community.get_by_role("button", name="Choose at least two").is_disabled()
    choices.get_by_label("Krea2 · portrait").check()
    community.get_by_role("button", name="Merge 2").click()
    community.get_by_text("Merged. The originals are unchanged.").wait_for()
    assert page.evaluate("communityRequests.find(r => r.action === 'merge')") == dict(action="merge", ids=[8, 7], name="Favorites + Krea2 · portrait")
    community.get_by_role("navigation").get_by_role("button", name="Krea2 · portrait").last.click()
    community.get_by_role("heading", name="Krea2 · portrait", exact=True).wait_for()
    community.get_by_role("button", name="Train embedding").click()
    community.get_by_text("1.6 of 6", exact=True).wait_for()
    community.get_by_text("Yes. It guesses 14% better", exact=False).wait_for()
    community.get_by_text("By 40 creators. The busiest made 6%.").wait_for()
    community.get_by_text("Preview only.", exact=False).wait_for()
    trial = community.get_by_label("Try a phrase or prompt")
    trial.fill("portrait")
    community.get_by_label("Personal to community balance").fill("100")
    community.locator(".pe-insights li", has_text="warm mist").get_by_text("New", exact=True).wait_for()
    community.get_by_text("At 100% community, 2 of 2 suggestions come mostly from the community", exact=False).wait_for()
    trial.fill("city")
    trial.fill("portrait")
    risen = community.locator(".pe-insights ol").first.locator("li").first
    assert risen.locator("b").inner_text() == "▲"
    assert risen.evaluate("el => el.getAnimations().length") >= 1
    page.wait_for_function("el => !el.getAnimations().length", arg=risen.element_handle())
    trial.fill("zzz")
    community.get_by_text("Neither side knows", exact=False).wait_for()
    community.get_by_label("Personal to community balance").fill("50")
    community.get_by_role("button", name="Explore", exact=True).click()
    graph = community.get_by_role("group", name="Closest phrases")
    graph.get_by_role("button", name="fog").click()
    assert community.get_by_label("Explore a word or phrase").input_value() == "fog"
    community.get_by_role("button", name="Back", exact=True).click()
    assert community.get_by_label("Explore a word or phrase").input_value() == "portrait"
    community.get_by_role("button", name="Use for suggestions").click()
    community.get_by_text("Suggesting from Krea2 · portrait", exact=False).wait_for()
    marked = sidebar.get_by_role("button", name="Krea2 · portrait").last
    marked.get_by_text("● In use").wait_for()
    assert marked.evaluate("el => getComputedStyle(el).fontWeight") == "700"
    assert sidebar.get_by_text("In use").count() == 1
    community.get_by_label("Personal to community balance").fill("100")
    community.get_by_text("100% Community").wait_for()
    community.get_by_text("Your history 0%").wait_for()
    assert page.evaluate('prefs["PromptEnvy.Community.Balance"]') == 100
    community.get_by_label("Close Community").click()
    ideas.get_by_text("Community with portrait", exact=False).first.wait_for()
    assert not ideas.get_by_role("button", name="soft light").count(), "Community only leaves history out"
    ideas.get_by_text("mean 0.75 from 3", exact=False).wait_for()
    dismiss_panel(ideas)
    page.evaluate('prefs["PromptEnvy.Autocomplete.NextWords"] = true')
    template.fill("portrait")
    template.press("End")
    template.press_sequentially(", ")
    page.locator(".pe-suggestions .pe-from-community", has_text="warm mist").wait_for()
    template.press("Escape")
    page.evaluate("""() => {
        delete prefs["PromptEnvy.Autocomplete.NextWords"];
        document.dispatchEvent(new Event("promptenvy-history-changed"));
    }""")
    template.fill("portrait")
    page.get_by_label("Suggestions for positive").click()
    ideas.get_by_text("Community", exact=True).click()
    community.get_by_role("button", name="Stop using").click()
    community.get_by_text("Suggesting from your history only").wait_for()
    assert page.evaluate("localStorage.getItem('PromptEnvy.Community.Embedding')") is None
    community.get_by_role("button", name="Delete…").click()
    page.get_by_role("button", name="Delete", exact=True).click()
    collect.wait_for()
    assert page.evaluate("communityRequests.at(-2)") == dict(action="delete", id=7)
    page.evaluate('prefs["PromptEnvy.Community.CivitaiKey"]=""; prefs["PromptEnvy.Community.MaximumRating"]="PG"')
    community.get_by_label("Close Community").click()
    ideas.get_by_role("button", name="soft light").click()
    assert template.input_value() == "portrait, soft light"
    page.evaluate("""async () => {
        prefs["PromptEnvy.History.Learning"] = 0;
        await loadSuggestions();
    }""")
    page.get_by_label("Suggestions for positive").click()
    ideas.get_by_text("Personal · Train from history").click()
    ideas.get_by_role("button", name="Train personal").click()
    ideas.get_by_text("Personal frequency 3/4 tag sets", exact=False).wait_for()
    dismiss_panel(ideas)
    template.fill("portrait, ri")
    page.locator('.pe-suggestions button[title*="Personal frequency"]').wait_for()
    template.press("Escape")
    page.get_by_label("Suggestions for positive").click()
    ideas.get_by_text("Personal · 4 tag sets", exact=False).click()
    ideas.get_by_role("button", name="Forget personal").click()
    ideas.get_by_text("Personal · Train from history").wait_for()
    dismiss_panel(ideas)
    page.get_by_label("Suggestions for positive").click()
    ideas.get_by_text("Local AI", exact=True).click()
    ai = page.locator(".pe-ai")
    assert ai.get_by_label("AI provider").input_value() == "native"
    ai.get_by_label("Embedding model", exact=True).select_option(index=1)
    assert ai.get_by_label("Embedding model", exact=True).input_value() == "b"
    page.evaluate("window.nativeJob = {job:'test-id',model:'test.gguf',phase:'Loading',device:'CPU',seconds:9}")
    ai.get_by_text("Native AI: test.gguf · Loading · CPU · 9s").wait_for()
    # One star stays in place and changes colour, instead of starting over with each report.
    star = ai.locator(".pe-monitor .pe-star")
    star.evaluate("el => { window.star = el; }")
    color = "getComputedStyle(star).backgroundColor"
    page.wait_for_timeout(900)
    loading = page.evaluate(color)
    page.evaluate("window.nativeJob = {job:'test-id',model:'test.gguf',phase:'Generating',device:'CPU',seconds:12}")
    ai.locator(".pe-monitor[data-state=generating]").wait_for()
    page.wait_for_timeout(900)
    assert page.evaluate("star.isConnected && getComputedStyle(star).animationName") == "pe-working"
    assert page.evaluate(color) != loading
    ai.get_by_text("Force eject").click()
    page.wait_for_function("window.ejected === 'test-id'")
    page.evaluate("window.nativeJob = {job:'kept-id',model:'test.gguf',phase:'Loaded',device:'CPU',expires:290}")
    ai.get_by_text("Native AI: test.gguf · Loaded · frees in 5 min").wait_for()
    assert page.evaluate("star.isConnected && getComputedStyle(star).animationName") == "none"
    ai.get_by_role("button", name="Free VRAM", exact=True).click()
    page.wait_for_function("window.ejected === 'kept-id'")
    ai.get_by_label("Chat model", exact=True).select_option(index=1)
    assert ai.get_by_label("Chat model", exact=True).input_value() == "a"
    ai.get_by_label("GGUF device").select_option("Partial GPU")
    ai.get_by_label("Partial GPU layers").fill("12")
    ai.get_by_label("Candidate tags").fill("fog, rain")
    ai.get_by_text("Rank tags").click()
    assert page.evaluate("localCalls.at(-1).layers === 12 && localCalls.at(-1).model === 'b'")
    ai.get_by_label("AI provider").select_option("ollama")
    ai.get_by_text("Discover models", exact=True).click()
    ai.get_by_label("Embedding model", exact=True).select_option("embed")
    ai.get_by_label("Candidate tags").fill("rain, fog")
    ai.get_by_text("Rank tags").click()
    assert ai.get_by_label("Candidate tags").input_value() == "fog, rain"
    ai.get_by_label("Chat model", exact=True).select_option("one")
    ai.get_by_label("Compare model", exact=True).select_option("two")
    ai.get_by_text("Expand prompt").click()
    ai.get_by_text("Replace template").nth(1).wait_for()
    assert template.input_value() == "portrait, ri"
    assert page.evaluate("localCalls.slice(-2).every(c=>c.tags.join() === 'fog,rain')")
    ai.get_by_text("Replace template").nth(1).click()
    assert template.input_value() == "two portrait"
    page.evaluate("""localStorage.setItem("PromptEnvy.Rewrite.model", JSON.stringify({
        provider:"ollama",model:"one",label:"one"}))""")
    template.evaluate("el=>{el.focus();el.setSelectionRange(4,12)}")
    toolbar = page.locator(".pe-rewrite:visible")
    zen = toolbar.locator(".pe-zen-body")
    final = zen.get_by_label("Final result", exact=True)
    def action(name): return zen.locator(".pe-zen-actions").get_by_role("button", name=name, exact=True)
    def generated(): return "scene " + str(page.evaluate("localCalls.at(-1).sampling.seed"))
    toolbar.get_by_label("Instruction preset").select_option("Rewrite")
    toolbar.get_by_role("button", name="Launch", exact=True).click()
    action("Regenerate").click()
    expect(action("Replace")).to_be_enabled()
    assert page.evaluate("localCalls.at(-1).prompt === 'portrait' && !('before' in localCalls.at(-1)) && !('after' in localCalls.at(-1))")
    action("Replace").click()
    assert template.input_value() == "two " + generated()
    template.press("Control+z")
    assert template.input_value() == "two portrait"
    template.evaluate("el=>el.setSelectionRange(0,3)")
    toolbar.get_by_role("button", name="Open Zen", exact=True).click()
    zen.get_by_label("Custom instructions").fill("Use natural lighting")
    page.once("dialog", lambda prompt: prompt.accept("Lighting"))
    zen.get_by_role("button", name="Save preset", exact=True).click()
    action("Generate").click()
    action("Append").click()
    assert page.evaluate("localCalls.at(-1).instructions === 'Use natural lighting'")
    assert template.input_value() == f"two, {generated()} portrait"
    template.fill("two, one portrait portrait")
    template.evaluate("el=>{el.focus();el.setSelectionRange(0,3)}")
    toolbar.get_by_role("button", name="Open Zen", exact=True).click()
    assert zen.get_by_label("Selected text").input_value() == "two"
    grip = toolbar.locator(".pe-zen-grip")
    box = grip.bounding_box()
    page.mouse.move(box["x"]+30,box["y"]+12)
    page.mouse.down()
    page.mouse.move(box["x"]+100,box["y"]+12,steps=5)
    page.mouse.up()
    assert grip.bounding_box()["x"] > box["x"] + 50
    toolbar.evaluate("el => Object.assign(el.style, {width:'690px',height:'480px'})")
    toolbar.get_by_role("button", name="Compact", exact=True).click()
    assert toolbar.bounding_box()["width"] < 500
    toolbar.get_by_role("button", name="Open Zen", exact=True).click()
    assert toolbar.bounding_box()["width"] == 690 and toolbar.bounding_box()["height"] == 480
    toolbar.get_by_role("button", name="Close Zen", exact=True).click()
    template.evaluate("el=>{el.focus();el.setSelectionRange(0,0);el.setSelectionRange(0,3)}")
    toolbar.get_by_role("button", name="Open Zen", exact=True).click()
    assert toolbar.bounding_box()["width"] == 690 and toolbar.bounding_box()["height"] == 480
    grip.dblclick()
    def move_and_resize(window):
        box = window.bounding_box()
        assert box["x"] > 0 and box["y"] > 0
        page.mouse.move(box["x"] + 50, box["y"] + 24)
        page.mouse.down()
        page.mouse.move(box["x"] + 100, box["y"] + 52)
        page.mouse.up()
        moved = window.bounding_box()
        assert moved["x"] > box["x"] + 40 and moved["y"] > box["y"] + 20
        x, y = moved["x"] + moved["width"] - 10, moved["y"] + moved["height"] - 10
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x - 90, y - 60, steps=5)
        page.mouse.up()
        resized = window.bounding_box()
        assert resized["width"] < moved["width"] - 70 and resized["height"] < moved["height"] - 40
        return resized

    update = zen.get_by_role("button", name="Update preset", exact=True)
    update.click()
    popup = toolbar.locator(".pe-update-preset")
    preset_box = move_and_resize(popup)
    popup.get_by_text("Cancel", exact=True).click()
    popup.wait_for(state="detached")
    assert page.evaluate("!window.updatedPreset")
    update.click()
    assert popup.bounding_box() == preset_box
    popup.get_by_role("button", name="Update preset").click()
    page.wait_for_function("window.updatedPreset?.name === 'Lighting'")
    choose_model = toolbar.locator(".pe-model-bar > button")
    def model(key): return toolbar.locator(f'.pe-model-row[data-model="{key}"]')
    source = toolbar.get_by_label("Model source", exact=True)
    search = toolbar.get_by_label("Search models", exact=True)
    def rescan():
        toolbar.get_by_role("button", name="Rescan", exact=True).click()
        page.wait_for_function("![...document.querySelectorAll('.pe-model-source button')].some(b => b.disabled)")
    choose_model.click()
    assert source.input_value() == "ollama" and search.evaluate("el => el === document.activeElement")
    rescan()
    assert page.evaluate("localCalls.at(-1).refresh")
    source.select_option("host")
    model("comfy:old.safetensors").click()
    assert "old · ComfyUI" in choose_model.inner_text()
    assert model("comfy:old.safetensors").get_attribute("aria-pressed") == "true" and zen.is_hidden()
    details = toolbar.get_by_role("region", name="Model details")
    assert "50 tok/s" in model("comfy:old.safetensors").inner_text() and "Built to read images." in details.inner_text()
    badges = model("comfy:old.safetensors").locator(".pe-model-badge")
    assert [badge.get_attribute("aria-label") or badge.inner_text() for badge in badges.all()] == ["Q4_K_M", "MTP", "Sees images", "Thinking", "Tool calling"]
    assert "315 vision tensors" in details.inner_text()
    assert "Average think time · Medium 6.4 s (stopped at the limit in 1 of 4)" in details.inner_text()
    assert "Average reply · 48 words · 286 characters (5 replies)" in details.inner_text()
    # Each encoder keeps its own type.
    kind = toolbar.get_by_label("Encoder type", exact=True)
    kind.select_option("wan")
    model("comfy:twin.safetensors").click()
    assert kind.input_value() == "krea2"
    kind.select_option("krea2")
    model("comfy:old.safetensors").click()
    assert kind.input_value() == "wan"
    assert page.evaluate("JSON.parse(localStorage['PromptEnvy.Rewrite.comfyModel']).encoder_type") == "wan"
    # The dashboard names the models scripts use, and marks them in the list.
    defaults = toolbar.locator(".pe-model-defaults")
    assert "local.textGen · Not set" in defaults.inner_text() and "local.ggufGen · Chat · chat (the only one)" in defaults.inner_text()
    toolbar.get_by_role("button", name="Use for scripts", exact=True).click()
    defaults.get_by_text("old", exact=True).wait_for()
    marked = [row.get_attribute("data-model") for row in toolbar.locator(".pe-model-row:has(.pe-badge-default)").all()]
    assert "comfy:old.safetensors" in marked and "comfy:twin.safetensors" not in marked
    details.get_by_text("Script default").wait_for()
    kind.select_option("krea2")
    toolbar.get_by_role("button", name="Analytics", exact=True).click()
    analytics = toolbar.get_by_role("region", name="Analytics")
    bar = analytics.get_by_role("button", name="old, 50 tok/s, ComfyUI, 3 runs")
    assert bar.get_attribute("aria-pressed") == "true" and details.is_hidden() and "different lengths" in analytics.inner_text()
    bar.focus()
    assert "recent 45 tok/s to 55 tok/s" in analytics.locator(".pe-analytics-tip").inner_text()
    analytics.get_by_role("button", name="Think time", exact=True).click()
    analytics.get_by_role("button", name="old, 6.4 s, ComfyUI, 4 runs").wait_for(timeout=3000)
    assert analytics.get_by_label("Level", exact=True).input_value() == "Medium"
    analytics.get_by_role("button", name="Reply length", exact=True).click()
    longest = analytics.get_by_role("button", name="old, 48 words, ComfyUI, 5 runs")
    longest.focus()
    assert "286 characters" in analytics.locator(".pe-analytics-tip").inner_text() and analytics.get_by_label("Level", exact=True).is_hidden()
    analytics.get_by_role("button", name="Loading time", exact=True).click()
    analytics.get_by_role("button", name="old, 2.0 s, ComfyUI, 1 run").wait_for(timeout=3000)
    analytics.get_by_role("button", name="Writing speed", exact=True).click()
    analytics.get_by_role("button", name=re.compile("^Test ")).click()
    analytics.get_by_role("button", name="twin, 64 tok/s, ComfyUI, 1 run").wait_for(timeout=3000)
    # A double-click on a point or bar leaves the charts for that model's details.
    analytics.locator("svg g").last.dblclick()
    assert analytics.is_hidden() and details.is_visible()
    toolbar.get_by_role("button", name="Analytics", exact=True).click()
    analytics.get_by_role("button", name="old, 64 tok/s, ComfyUI, 1 run").dblclick()
    assert analytics.is_hidden() and model("comfy:old.safetensors").get_attribute("aria-pressed") == "true"
    filters = toolbar.get_by_role("group", name="Filter models")
    filters.get_by_label("Sees images").check()
    assert model("comfy:old.safetensors").is_visible() and model("comfy:twin.safetensors").count() == 0
    filters.get_by_label("GGUF").check()
    assert toolbar.get_by_text("No models match.").is_visible()
    filters.get_by_label("ComfyUI").check()
    assert model("comfy:old.safetensors").is_visible()
    for name in ("Sees images", "GGUF", "ComfyUI"):
        filters.get_by_label(name).uncheck()
    toolbar.get_by_role("button", name="Analytics", exact=True).click()
    analytics.get_by_role("button", name="Error rate", exact=True).click()
    analytics.get_by_role("button", name="old, 0%, 0 of 4 replies").wait_for(timeout=3000)
    analytics.get_by_label("Compare by").select_option("Thinking")
    assert analytics.get_by_role("button", name="old · On, 0%, 0 of 1 reply").is_visible()
    # Prompt tests run on the models shown, then rank them by similarity.
    analytics.get_by_role("button", name="Prompt tests", exact=True).click()
    analytics.get_by_role("button", name="Add examples").click()
    analytics.get_by_label("Tags", exact=True).wait_for()
    analytics.get_by_role("button", name="Add test").click()
    for name, text in (("Name", "Fox"), ("Instructions", "Return only the prompt."), ("Prompt", "fox"), ("Expected result", "a red fox")):
        analytics.locator("form").get_by_label(name, exact=True).fill(text)
    analytics.get_by_role("button", name="Save test").click()
    analytics.get_by_label("Fox", exact=True).uncheck()
    filters.get_by_label("Sees images").check()
    analytics.get_by_label("Temperatures").fill("0, 0.7")
    # Tests can't start while other work runs, and can start again afterwards.
    press = """names => { for (const name of names) [...document.querySelectorAll('.pe-model-picker button')].find(b => b.textContent === name).click(); }"""
    for before, after in (("Unlocked", "Locked"), ("Locked", "Unlocked")):
        page.evaluate(press, [before, "Run 2 replies"])
        toolbar.locator(".pe-model-options button", has_text=re.compile(f"^{after}$")).wait_for(state="attached")
        expect(analytics.get_by_role("button", name="Run 2 replies")).to_be_enabled()
    analytics.get_by_role("button", name="Run 2 replies").click()
    ranked = analytics.get_by_role("group", name="Models by similarity").get_by_role("button")
    expect(ranked).to_have_count(2)
    assert ranked.first.get_attribute("aria-label") == "old, Temperature 0.7 · Thinking Off, similarity 0.90, 1 of 1 tests"
    assert ranked.last.get_attribute("aria-label").endswith("similarity 0.80, 1 of 1 tests, 1 with extra text")
    analytics.locator(".pe-tests details summary").first.click()
    assert "red fox" in analytics.locator(".pe-tests details pre").first.inner_text()
    filters.get_by_label("Sees images").uncheck()
    analytics.get_by_role("button", name="Writing speed", exact=True).click()
    assert page.evaluate("localCalls.filter(c => c.action === 'speed' && c.provider === 'comfy').map(c => c.encoder_type).join()") == "krea2,krea2"
    toolbar.get_by_role("button", name="Analytics", exact=True).click()
    toolbar.get_by_role("button", name="Larger text", exact=True).click()
    assert page.evaluate("document.querySelector('.pe-model-picker').style.zoom") == "1.15"
    toolbar.get_by_role("button", name="Smaller text", exact=True).click()
    details.get_by_role("button", name="Unlocked", exact=True).click()
    details.get_by_role("button", name="Locked", exact=True).wait_for(timeout=3000)
    delete = details.get_by_role("button", name="Delete…", exact=True)
    assert delete.is_disabled()
    details.get_by_role("button", name="Locked", exact=True).click()
    details.get_by_role("button", name="Unlocked", exact=True).wait_for(timeout=3000)
    delete.click()
    question = page.get_by_role("dialog", name="Delete model")
    assert "Recycle Bin" in question.inner_text() and question.get_by_role("button", name="Cancel").evaluate("e => e === document.activeElement")
    page.keyboard.press("Escape")
    assert question.count() == 0 and details.is_visible()
    toolbar.get_by_role("group", name="Model family").get_by_role("button", name="Qwen3-VL 1", exact=True).click()
    assert toolbar.locator(".pe-model-row").count() == 1
    details.get_by_role("button", name="Look up", exact=True).click()
    details.get_by_text("<b>Vivid</b> captions.").wait_for(timeout=3000)
    assert details.get_by_role("link", name="maker/model").get_attribute("href") == "https://huggingface.co/maker/model"
    delete.click()
    question.get_by_role("button", name="Delete", exact=True).click()
    toolbar.get_by_text("moved to the Recycle Bin").wait_for(timeout=3000)
    assert page.evaluate("localCalls.filter(c => c.action === 'delete').map(c => c.model)") == ["old.safetensors"]
    model("comfy:new.safetensors").wait_for(timeout=3000)
    assert model("comfy:old.safetensors").count() == 0 and "Choose a model" in choose_model.inner_text()
    source.select_option("ollama")
    model("ollama:one").wait_for(timeout=3000)
    search.fill("ne o")
    search.press("Enter")
    assert "one · Ollama" in choose_model.inner_text()
    search.press("Escape")
    assert search.is_hidden() and choose_model.evaluate("el => el === document.activeElement")
    zen.locator("[data-context]").check()
    zen.get_by_text("Generation settings", exact=True).click()
    zen.get_by_label("Runs", exact=True).fill("2")
    zen.get_by_label("AI seed").fill("123")
    action("Generate").click()
    page.wait_for_function("document.querySelectorAll('.pe-zen-options button').length === 2")
    assert page.evaluate("localCalls.slice(-2).map(c=>c.sampling.seed).join() === '123,124'")
    assert page.evaluate("localCalls.at(-1).include_context && localCalls.at(-1).after === ', one portrait portrait'")
    toolbar.get_by_role("button", name="Debug", exact=True).click()
    debug = page.locator(".pe-model-debug")
    trace = debug.locator("pre").inner_text()
    assert "Seed 123" in trace and "Seed 124" in trace and "Example system" in trace
    resized = move_and_resize(debug)
    dismiss_panel(debug)
    # Debug opens inside Zen, so the workspace and its choices stay.
    def choices_kept():
        assert zen.is_visible()
        assert page.locator(".pe-zen-options button").count() == 2
    choices_kept()
    toolbar.get_by_role("button", name="Debug", exact=True).click()
    assert debug.bounding_box() == resized
    dismiss_panel(debug)
    choices_kept()
    zen.get_by_label("Runs", exact=True).fill("2")
    zen.get_by_label("AI seed").fill("123")
    action("Regenerate").click()
    page.wait_for_function("document.querySelectorAll('.pe-zen-options button').length === 2")
    zen.locator(".pe-zen-options").get_by_text("scene 124", exact=True).hover()
    assert final.input_value() == "scene 124"
    zen.locator(".pe-zen-options").get_by_text("scene 124", exact=True).click()
    zen.locator(".pe-zen-options").get_by_text("scene 123", exact=True).hover()
    assert final.input_value() == "scene 123"
    grip.hover()
    assert final.input_value() == "scene 124"
    zen.get_by_label("Random", exact=True).check()
    action("Regenerate").click()
    page.wait_for_function("document.querySelectorAll('.pe-zen-options button').length === 2 && localCalls.at(-1).sampling.seed !== 124")
    start = int(zen.get_by_label("AI seed").input_value())
    assert start >= 0 and page.evaluate("localCalls.slice(-2).map(c=>c.sampling.seed)") == [start,(start+1)%2147483648]
    zen.get_by_label("AI seed").fill("321")
    zen.get_by_label("Runs", exact=True).fill("4")
    zen.get_by_label("Thinking", exact=True).check()
    zen.get_by_label("Rewrite template", exact=True).select_option("Alternatives")
    action("Generate").click()
    zen.get_by_text("Model thinking").click()
    assert zen.get_by_text("Model notes 0").is_visible()
    assert page.evaluate("localCalls.slice(-4).map(c=>c.sampling.seed).join() === '321,322,323,324'")
    zen.locator(".pe-zen-options").get_by_text("dusk", exact=True).hover()
    assert zen.get_by_label("Final result").input_value() == "dusk"
    assert zen.get_by_text("Model notes 3").is_visible()
    zen.locator(".pe-zen-options").get_by_text("noon", exact=True).click()
    grip.hover()
    assert final.input_value() == "noon"
    assert zen.get_by_text("Model notes 2").is_visible()
    action("Replace").click()
    assert template.input_value() == "noon, one portrait portrait"
    template.fill("")
    page.evaluate("""localStorage.setItem("PromptEnvy.Rewrite.model", JSON.stringify({
        provider:"native",model:"a", label:"Chat · chat.gguf"}))""")
    template.locator("xpath=ancestor::label[1]").get_by_role("button", name="Vision", exact=True).click()
    assert zen.get_by_label("Rewrite template", exact=True).input_value() == "Describe image"
    import base64
    png = page.evaluate("document.createElement('canvas').toDataURL().split(',')[1]")
    zen.locator("input[type=file]").set_input_files([
        dict(name="test.png", mimeType="image/png", buffer=base64.b64decode(png))] * 2)
    zen.get_by_text("Remove 2").click(timeout=3000)
    zen.get_by_text("Advanced image options", exact=True).click()
    zen.get_by_label("Vision handler").select_option("qwen3")
    zen.get_by_label("Vision backend").select_option("jamepeng")
    zen.get_by_label("Runs", exact=True).fill("1")
    action("Generate").click()
    page.wait_for_function("localCalls.at(-1).images?.length === 1", timeout=3000)
    assert page.evaluate("localCalls.at(-1).vision_handler === 'qwen3' && localCalls.at(-1).vision_backend === 'jamepeng'")
    assert page.evaluate("localCalls.at(-1).prompt === '' && localCalls.at(-1).images[0].startsWith('/9j/')")
    action("Replace").click()
    assert template.input_value().startswith("scene ")
    template.fill("")
    template.locator("xpath=ancestor::label[1]").get_by_role("button", name="Vision", exact=True).click()
    choose_model.click()
    model("comfy:old.safetensors").click()
    toolbar.get_by_role("button", name="Done", exact=True).click()
    assert zen.get_by_label("Vision projector").is_hidden()
    assert zen.get_by_label("Vision backend").is_hidden()
    zen.locator("input[type=file]").set_input_files(dict(name="test.png", mimeType="image/png", buffer=base64.b64decode(png)))
    zen.get_by_text("Remove 1").wait_for(timeout=3000)
    action("Generate").click()
    page.wait_for_function("localCalls.at(-1).provider === 'comfy' && localCalls.at(-1).images?.length === 1", timeout=3000)
    assert page.evaluate("!('projector' in localCalls.at(-1)) && localCalls.at(-1).encoder_type === 'krea2'")
    action("Replace").click()
    assert template.input_value().startswith("scene ")
    template.fill("portrait, <lora:lighting")
    matches = page.locator(".pe-lora-search .pe-suggestions button")
    matches.first.wait_for()
    assert matches.count() == 3
    template.fill("portrait, <lora:sli sdx light")
    page.wait_for_function("document.querySelectorAll('.pe-lora-search .pe-suggestions button').length === 1")
    assert matches.first.inner_text() == r"SDXL\Sliders\lighting.safetensors"
    # Completing the name of a pasted tag keeps its weight and what follows it.
    found = r"SDXL\Sliders\lighting.safetensors"
    for before, after in (("<lora:sli sdx ligx|:1.11>", ":1.11>"), ("<lora:sdxl ligx|old_name:1.11> , cat", ":1.11> , cat"),
            ("<lora:sli sdx ligx|:0.7:0.4>, dog", ":0.7:0.4>, dog"), ("<lora:sli sdx ligx|:1.11", ":1.11>, "),
            ("<lora:sli sdx ligx|>", ":1.0>"), ("<lora:sli sdx ligx|, (dog:1.2)", ":1.0>, (dog:1.2)"),
            ("<lora-off:sli sdx ligx|:0.3>", ":0.3>")):
        template.fill(before.replace("|", ""))
        template.evaluate("(el,at)=>el.setSelectionRange(at,at)", before.index("|"))
        template.press("Backspace")
        page.wait_for_function("document.querySelectorAll('.pe-lora-search .pe-suggestions button').length === 1")
        template.press("Tab")
        assert template.input_value() == before[:before.index(":") + 1] + found + after
    template.evaluate("el=>el.setSelectionRange(16,16)")
    template.dispatch_event("click")
    assert not matches.count()
    template.fill("portrait, <lora:LiGhT sli KREA")
    page.wait_for_function("document.querySelectorAll('.pe-lora-search .pe-suggestions button').length === 1")
    template.press("Tab")
    path = "Krea2/Sliders/lighting_v1.safetensors"
    assert template.input_value() == f"portrait, <lora:{path}:1.0>, "
    page.get_by_role("button", name="+ lit_style", exact=True).click()
    assert template.input_value().endswith(">, lit_style, ")
    # The name under the prompt opens the LoRA window with its details beside the grid.
    info = page.get_by_label("LoRA info " + path)
    info.click()
    details = page.locator(".pe-catalog .pe-lora-details")
    details.get_by_text("Trigger words", exact=True).wait_for()
    assert "Krea2" in details.inner_text()
    assert details.locator("section > b").all_inner_texts()[:3] == ["Trigger words", "Usual weight", "Your stats"]
    assert details.get_by_role("button", name="✓ lit_style").is_disabled()
    stats = details.locator(".pe-lora-stats")
    assert "0.72\naverage weight" in stats.inner_text() and "0.4 to 1" in stats.inner_text()
    assert "krea2_turbo 88%" in stats.inner_text()
    details.get_by_role("button", name="Use 0.75").click()
    assert f"<lora:{path}:0.75>, lit_style" in template.input_value()
    assert details.get_by_role("button", name="✓ Using 0.75").is_disabled()
    details.get_by_label("LoRA notes").fill("Best at dusk")
    details.get_by_label("Personal triggers").fill("sunbeams")
    details.get_by_text("Save", exact=True).click()
    details.get_by_text("Saved.", exact=True).wait_for()
    assert page.evaluate("lookupCalls.at(-1).personal_notes") == "Best at dusk"
    details.get_by_role("button", name="+ sunbeams").click()
    assert ":0.75>, sunbeams, lit_style" in template.input_value()
    assert details.get_by_role("button", name="Potential mismatch").is_disabled()
    details.get_by_role("button", name="+ light · -0.5").click()
    assert "<lora:Krea2/Style/light.safetensors:-0.5>" in template.input_value()
    details.get_by_text("Remove", exact=True).click()
    assert path not in template.input_value() and details.get_by_role("button", name="Add at 0.75").is_enabled()
    page.keyboard.press("Escape")
    page.locator(".pe-catalog").wait_for(state="detached")
    template.fill(f"portrait, <lora:{path}:1.0>, ")
    page.get_by_label("Add LoRA to positive").click()
    search = page.get_by_label("Search LoRA catalog")
    assert search.evaluate("el => el === document.activeElement")
    pages = page.locator(".pe-catalog").get_by_role("toolbar", name="LoRA window")
    pages.get_by_text("Manage").click()
    assert search.is_hidden()
    folders = page.locator(".pe-lora-manage")
    folders.get_by_text("1. /comfy/models/loras · Available").wait_for()
    folders.get_by_text("2. /extra · Missing").wait_for()
    folders.get_by_label("Additional LoRA folders").fill("relative")
    folders.get_by_text("Download lora_paths.txt").click()
    assert "absolute paths" in folders.inner_text()
    folders.get_by_label("Additional LoRA folders").fill("D:/LoRA collection\n/mnt/extra")
    with page.expect_download() as paths:
        folders.get_by_text("Download lora_paths.txt").click()
    assert paths.value.path().read_text().splitlines() == ["D:/LoRA collection", "/mnt/extra"]
    folders.get_by_text("Check for new files", exact=True).click()
    page.get_by_text("Up to date. 4 LoRAs found.").wait_for()
    pages.get_by_text("Browse").click()
    search.fill("moss light")
    page.get_by_label("Add MOSS/Style/lighting.safetensors").click()
    dismiss_panel(page.locator(".pe-catalog"))
    assert template.input_value() == f"portrait, <lora:{path}:1.0>, <lora:MOSS/Style/lighting.safetensors:1.0>"
    fold = page.locator(".pe-lora-toolbar").get_by_title("Hide the LoRA list")
    assert fold.get_attribute("title") == "Hide the LoRA list"
    fold.click()
    assert page.locator(".pe-lora-row").first.is_hidden()
    page.locator(".pe-lora-toolbar").get_by_title("Show the LoRA list").click()
    slider = page.get_by_label("Weight slider " + path)
    slider.press("ArrowRight")
    page.keyboard.press("ArrowRight")
    weight = page.get_by_label("Weight " + path)
    assert weight.input_value() == "1.1"
    weight.fill("-0.45")
    weight.press("Enter")
    page.get_by_label("Move " + path, exact=True).press("ArrowDown")
    assert template.input_value().endswith(f"<lora:{path}:-0.45>")
    page.keyboard.press("ArrowUp")
    grip, last = (page.get_by_label("Move " + name, exact=True).bounding_box() for name in (path, "MOSS/Style/lighting.safetensors"))
    page.mouse.move(grip["x"] + 5, grip["y"] + 8)
    page.mouse.down()
    page.mouse.move(last["x"] + 5, last["y"] + 8, steps=5)
    page.mouse.up()
    assert template.input_value().endswith(f"<lora:{path}:-0.45>")
    page.get_by_label("Use " + path).click()
    assert page.get_by_label("Use " + path).get_attribute("aria-checked") == "false"
    click("resolve")
    page.wait_for_selector('[data-action=lock]:enabled')
    assert out.input_value() == "portrait, <lora:MOSS/Style/lighting.safetensors:1.0>"
    click("save")
    page.wait_for_selector("dialog", state="detached")
    page.evaluate("launch()")
    page.wait_for_selector('[data-action=lock]:enabled')
    assert path not in out.input_value()
    page.get_by_label("Use " + path).click()
    assert weight.input_value() == "-0.45"
    template.fill("sky, <lora-off:Krea2/Style/light.safetensors:-0.7>")
    def browse():
        page.get_by_label("Add LoRA to positive").click()
        dialog = page.locator(".pe-catalog")
        dialog.get_by_text("Golden lamp").first.wait_for()
        return dialog
    page.evaluate("""window.extraModels = Array.from({length:125}, (_, i) =>
        "Other/Sliders/" + "long_path_".repeat(6) + i + (i%2 ? "_v1" : "") + ".safetensors")""")
    catalog = browse()
    cards = catalog.locator("main article")
    catalog.get_by_text("129 LoRAs", exact=True).wait_for()
    assert cards.count() == 60
    catalog.locator("main").evaluate("el => { el.scrollTop = el.scrollHeight; }")
    page.wait_for_function("document.querySelectorAll('.pe-catalog article').length === 120")
    # Folders narrow the grid, and a second click takes a LoRA out and remembers its weight.
    tree = catalog.locator(".pe-lora-tree")
    tree.get_by_title("Krea2/", exact=True).click()
    tree.get_by_title("Krea2/Sliders/", exact=True).click()
    assert cards.count() == 1
    before = template.input_value()
    template.evaluate("(el,tag)=>{el.value+=tag;el.dispatchEvent(new Event('input'))}", ", <lora:lighting_v1:0.65>")
    tree.get_by_title("All LoRAs", exact=True).click()
    card = catalog.get_by_label("Add " + path)
    assert card.get_attribute("aria-pressed") == "true"
    card.click()
    assert template.input_value() == before and card.get_attribute("aria-pressed") == "false"
    card.click()
    assert template.input_value() == before + ", <lora:lighting_v1:0.65>"
    card.click()
    order = catalog.get_by_label("Sort LoRAs")
    order.select_option("used")
    assert "used 3×" in cards.first.inner_text()
    order.select_option("newest")
    assert "MOSS/Style/lighting.safetensors" in cards.first.inner_text()
    order.select_option("name")
    catalog.get_by_label("Show one LoRA per line").click()
    assert cards.first.bounding_box()["height"] < 60
    catalog.get_by_label("Show LoRAs as cards").click()
    about = cards.first.get_by_title("Details", exact=True)
    about.click()
    lookup_panel = catalog.locator(".pe-lora-details")
    lookup_panel.get_by_text("average weight").wait_for()
    lookup_panel.get_by_label("LoRA notes").fill("Not saved yet")
    lookup_panel.get_by_text("Look up", exact=True).click()
    lookup_panel.get_by_text("Example notes", exact=True).wait_for()
    assert lookup_panel.get_by_label("LoRA notes").input_value() == "Not saved yet"
    lookup_panel.get_by_role("button", name="Sample 1").click()
    lookup_panel.get_by_text("Thumbnail updated.", exact=True).wait_for()
    lookup_panel.get_by_label("Display name").fill("Custom light")
    lookup_panel.get_by_text("Save", exact=True).click()
    lookup_panel.get_by_text("Saved.", exact=True).wait_for()
    # Escape closes the details first and returns to the card.
    page.keyboard.press("Escape")
    lookup_panel.wait_for(state="detached")
    assert catalog.is_visible() and about.evaluate("el => el === document.activeElement")
    assert cards.first.locator("b").inner_text() == "Custom light"
    pages = catalog.get_by_role("toolbar", name="LoRA window")
    pages.get_by_text("Manage").click()
    catalog.get_by_text("Reload all details", exact=True).click()
    catalog.get_by_text("Up to date. 129 LoRAs found.").wait_for()
    pages.get_by_text("Browse").click()
    cards.first.get_by_title("Details", exact=True).wait_for()
    for width, height in [(1000, 680), (440, 550)]:
        page.set_viewport_size({"width":width, "height":height})
        assert cards.evaluate_all("""rows => rows.every(card => {
            const box = card.getBoundingClientRect();
            return ["figure", "b", ".pe-card-icon:last-child"].every(selector => {
                const el = card.querySelector(selector);
                const r = el.getBoundingClientRect();
                return r.height > 0 && r.top >= box.top && r.bottom <= box.bottom &&
                    r.left >= box.left && r.right <= box.right &&
                    (selector !== "b" || el.textContent.trim().length > 0);
            });
        })"""), "LoRA card clipped a preview, name or action"
    cards.last.locator(".pe-lora-card").scroll_into_view_if_needed()
    assert cards.last.locator(".pe-lora-card").is_enabled()
    page.set_viewport_size({"width":1280,"height":720})
    catalog.get_by_label("Model family").select_option("Krea2")
    assert catalog.locator("main article").count() == 2
    catalog.get_by_label("Search LoRA catalog").fill("lit_style sli ada gold")
    assert catalog.locator("main article").count() == 1
    page.wait_for_function("document.querySelector('.pe-catalog img')?.naturalWidth === 120")
    catalog.get_by_label("Favorite " + path).click()
    catalog.locator("button[aria-pressed=true]").wait_for()
    catalog.get_by_label("Add " + path).click()
    pages.get_by_text("Stacks").click()
    catalog.get_by_text("No stacks yet", exact=False).wait_for()
    catalog.get_by_label("Stack name").fill("Lighting")
    catalog.get_by_text("Save current stack").click()
    catalog.get_by_text("Stack saved.").wait_for()
    dismiss_panel(catalog)
    template.fill("portrait")
    count = page.evaluate("catalogCalls")
    catalog = browse()
    assert page.evaluate("catalogCalls") == count
    catalog.get_by_label("Favorites only").click()
    assert catalog.locator("main article").count() == 1
    pages.get_by_text("Stacks").click()
    stack = catalog.locator(".pe-stack-card")
    assert stack.locator("header").inner_text().split("\n") == ["Lighting", "2 LoRAs"]
    assert "off · -0.7" in stack.inner_text() and "0.65" in stack.inner_text()
    template.evaluate("el => { el.value = 'fog, <lora:z:1>, cat, <lora:y:1>'; }")
    catalog.get_by_label("Replace Lighting").click()
    assert template.input_value() == "fog, <lora-off:Krea2/Style/light.safetensors:-0.7>, <lora:lighting_v1:0.65>, cat"
    # Without LoRAs to swap, Replace keeps the prompt and adds the stack.
    template.evaluate("el => { el.value = 'fog, cat'; }")
    catalog.get_by_label("Replace Lighting").click()
    assert template.input_value() == "fog, cat, <lora-off:Krea2/Style/light.safetensors:-0.7>, <lora:lighting_v1:0.65>"
    # Add skips a LoRA whose tag is written differently.
    template.evaluate("(el, path) => { el.value = 'fog, <lora:' + path + ':1>'; }", path)
    catalog.get_by_label("Add Lighting").click()
    assert template.input_value() == f"fog, <lora:{path}:1>, <lora-off:Krea2/Style/light.safetensors:-0.7>"
    catalog.get_by_label("Add Lighting").click()
    catalog.get_by_text("These LoRAs are already in the template.").wait_for()
    catalog.get_by_label("Stack name").fill("Lighting")
    catalog.get_by_text("Save current stack").click()
    page.locator(".pe-prompt-dialog").get_by_text("Cancel", exact=True).click()
    catalog.get_by_label("Rename Lighting").click()
    catalog.get_by_label("New name for Lighting").fill("Evening")
    page.keyboard.press("Enter")
    catalog.get_by_label("Delete Evening").click()
    page.locator(".pe-prompt-dialog").get_by_role("button", name="Delete", exact=True).click()
    catalog.get_by_text("No stacks yet", exact=False).wait_for()
    template.evaluate("el => { el.value = 'portrait'; }")
    catalog.get_by_label("Stack name").fill("Empty")
    dismiss_panel(catalog)
    # Save as stack opens on the Stacks page, ready for a name.
    template.fill(f"portrait, <lora-off:Krea2/Style/light.safetensors:-0.7>, <lora:lighting_v1:0.65>")
    page.get_by_label("More LoRA actions").click()
    page.get_by_text("Save as stack").click()
    assert catalog.get_by_label("Stack name").evaluate("el => el === document.activeElement")
    dismiss_panel(catalog)
    assert template.input_value() == f"portrait, <lora-off:Krea2/Style/light.safetensors:-0.7>, <lora:lighting_v1:0.65>"
    collections_dir.cleanup()
    template.fill("sky, <lora:z:1>, cat, <lora:a:0.7>")
    more = page.get_by_label("More LoRA actions")
    more.click()
    page.get_by_text("Sort LoRAs A–Z").click()
    assert template.input_value() == "sky, <lora:a:0.7>, cat, <lora:z:1>"
    page.get_by_role("button", name="Remove a", exact=True).click()
    assert template.input_value() == "sky, cat, <lora:z:1>"
    # Two folders hold a lighting.safetensors, so that path stays.
    template.fill(f"<lora:MOSS/Style/lighting.safetensors:1>, <lora:{path}:0.5>")
    more.click()
    page.get_by_text("Strip paths").click()
    page.get_by_text("Kept 1 folder.", exact=False).wait_for()
    assert template.input_value() == "<lora:MOSS/Style/lighting.safetensors:1>, <lora:lighting_v1.safetensors:0.5>"
    template.fill("<lora:style:1> (cat:1.3)\n# note")
    assert page.locator(".pe-code").first.locator(".pe-token-1").count() == 1
    assert page.locator(".pe-token-0").count() == 1
    assert page.locator('[data-action=lock]').is_disabled()
    click("save")
    assert page.evaluate('node.widgets[0].value.startsWith("<lora:") && !node.widgets[4].value')
    page.wait_for_selector("dialog", state="detached")
    page.evaluate("""() => {
        const field = document.createElement("textarea");
        document.body.append(field);
        node.widgets[0].inputEl = field;
        field.oninput = () => node.widgets[0].value = field.value;
        ext.nodeCreated(node);
        api.fetchApi = () => new Promise(resolve => window.finishLoad = () =>
            resolve({ok:true,json:()=>["lighting","style/night","atmospheric_details_bright"]}));
    }""")
    field = page.locator("textarea")
    field.press_sequentially("__")
    page.get_by_text("Loading wildcards…").wait_for()
    page.evaluate("finishLoad()")
    page.get_by_text("__lighting__").wait_for()
    field.press("ArrowDown")
    field.press("Enter")
    assert page.evaluate('node.widgets[0].value === "__style/night__"')
    field.fill("__lighting__, __at d brigh__")
    field.press("Enter")
    assert field.input_value() == "__lighting__, __atmospheric_details_bright__"
    field.fill("__style/night__")
    field.press_sequentially(", __LIG")
    page.get_by_text("__lighting__").click()
    assert field.input_value() == "__style/night__, __lighting__, "
    field.blur()
    page.evaluate("api.fetchApi = async () => ({ok:false})")
    field.fill("__")
    page.get_by_text("Wildcard list unavailable", exact=False).wait_for()
    field.press("Escape")
    assert not page.locator(".pe-suggestions").count()
    # Ordinary completions work even when wildcard discovery is unavailable.
    menu = page.locator(".pe-suggestions [role=option]")
    field.fill("portrait, so")
    assert menu.first.inner_text() == "soft window light"
    field.press("Tab")
    assert field.input_value() == "portrait, soft window light, "
    field.fill("landscape, so")
    assert menu.first.inner_text() == "soft morning mist"
    field.press("Enter")
    assert field.input_value() == "landscape, so\n"
    field.fill("portrait, soft window light, so")
    assert "soft window light" not in menu.all_inner_texts()
    field.fill("portrait, ")
    field.press("Control+Space")
    assert menu.first.inner_text() == "soft window light"
    field.press("Escape")
    field.fill("<lora:krea sli light")
    assert menu.first.inner_text() == path
    field.press("Escape")
    for literal in ("{{so", "(so", "# so", "s"):
        field.fill(literal)
        assert not menu.count()
    field.fill("ed")
    assert menu.first.inner_text() == "edited"  # Learned from Lock preview.
    field.press("Escape")
    page.evaluate("""() => {
        const other = document.createElement("textarea");
        document.body.append(other);
        ext.nodeCreated({...node, addWidget(){}, widgets:[{name:"positive", inputEl:other}]});
    }""")
    page.locator("textarea").last.fill("ed")
    assert not menu.count()
    page.evaluate("launch()")
    negative = page.locator("dialog textarea").nth(2)
    negative.fill("jp")
    assert menu.first.inner_text() == "jpeg artifacts"
    negative.press("Tab")
    assert negative.input_value() == "jpeg artifacts, "
    negative.fill("ed")
    assert not menu.count()
    page.evaluate("""() => {
        window.events = new EventTarget();
        api.addEventListener = events.addEventListener.bind(events);
        api.apiURL = path => path;
        ext.setup();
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
        api.fetchApi = async (url, opts) => url === "/promptenvy/history?texts=1" ? {ok:true, json:() => ({positive:[], negative:[
            "a chair by soft window light from the left, calm", "a lamp in soft window light from the left, warm",
            "a vase near soft window light, film grain"]})} : realApi(url, opts);
        window.dispatchEvent(new Event("promptenvy-history-changed"));
    }""")
    negative.focus()
    negative.fill("a table and soft wi")
    page.locator(".pe-next-word").first.wait_for()
    negative.press("Tab")
    assert negative.input_value() == "a table and soft window "
    guesses = page.locator(".pe-next-word")
    assert guesses.locator("small").first.inner_text() == "3 prompts"
    assert [text.split("\n")[0] for text in guesses.all_inner_texts()] == ["light", "light from the left"]
    negative.press("ArrowUp")
    negative.press("Tab")
    assert negative.input_value() == "a table and soft window light from the left "
    negative.fill("a table and soft wi here")
    negative.evaluate("el => {el.setSelectionRange(19,19); el.dispatchEvent(new Event('input'))}")
    negative.press("Tab")
    assert negative.input_value() == "a table and soft window here"
    assert negative.evaluate("el => el.selectionStart") == len("a table and soft window ")
    negative.fill("sof")
    assert negative.evaluate("() => !document.querySelector('.pe-suggestions').firstChild.matches('.pe-next-word')"), "Tags come first"
    assert page.locator(".pe-suggestions [role=option]").count() == 6
    assert guesses.last.inner_text().startswith("soft window light")
    negative.fill("```soft wi")
    assert not page.locator(".pe-next-word").count()
    page.evaluate('prefs["PromptEnvy.Autocomplete.NextWords"] = false')
    negative.fill("a table and soft wi")
    assert not page.locator(".pe-next-word").count()
    page.evaluate('prefs["PromptEnvy.Autocomplete.NextWords"] = true')
    page.evaluate("""() => {
        api.fetchApi = async (url, opts) => url === "/promptenvy/history?texts=1" ?
            {ok:true, json:() => ({positive:[], negative:[]})} : realApi(url, opts);
        window.dispatchEvent(new Event("promptenvy-history-changed"));
    }""")
    negative.fill("long ha")
    page.get_by_text("long_hair", exact=True).wait_for()
    negative.press("Tab")
    assert negative.input_value() == "long_hair, "
    negative.fill("long_hair, long_ha")
    assert "long_hair" not in menu.all_inner_texts()
    page.evaluate("setting.onChange('https://custom.test/tags.txt')")
    negative.fill("zebra_")
    page.get_by_text("zebra_stripes", exact=True).wait_for()
    assert menu.first.inner_text() == "zebra_stripes"
    assert page.evaluate("lastFetch") == ["https://custom.test/tags.txt", "omit"]
    negative.fill("long ha")
    assert "long_hair" not in menu.all_inner_texts()
    page.evaluate("setting.onChange('https://invalid.test')")
    page.get_by_text("long_hair", exact=True).wait_for()
    page.evaluate("""() => new Promise(resolve => {
        document.addEventListener("promptenvy-dictionary", () => resolve(), {once:true});
        setting.onChange("");
    })""")
    page.evaluate('prefs["PromptEnvy.Autocomplete.MaxSuggestions"] = 2; prefs["PromptEnvy.Autocomplete.RemoveUnderscores"] = true')
    negative.fill("lo")
    assert menu.count() == 2
    page.evaluate('prefs["PromptEnvy.Autocomplete.MaxSuggestions"] = 15')
    negative.fill("bl")
    assert menu.count() == 15
    negative.fill("long ha, portrait")
    negative.evaluate("el => {el.setSelectionRange(7,7); el.dispatchEvent(new Event('input'))}")
    page.get_by_text("long hair", exact=True).click()
    assert negative.input_value() == "long hair, portrait"
    assert negative.evaluate("el => el.selectionStart") == len("long hair, ")
    negative.fill("long_ha")
    negative.press("Tab")
    assert negative.input_value() == "long hair, "
    click("dictionary")
    page.get_by_label("Search bundled tags").fill("long ha")
    page.locator(".pe-picks").get_by_text("long hair", exact=True).click()
    custom = page.locator("#pe-words")
    assert custom.input_value() == "long_hair"
    custom.fill("long_hair\nlong hair\nlofty_studio\nMy_Custom_Phrase")
    page.get_by_text("Save dictionary", exact=True).click()
    page.wait_for_selector("#pe-words", state="detached")
    assert page.evaluate("prefs['PromptEnvy.Autocomplete.PersonalWords']") == "long_hair, lofty_studio, My_Custom_Phrase"
    negative.fill("lo")
    assert menu.all_inner_texts()[:2] == ["long hair", "lofty studio"]
    assert menu.all_inner_texts().count("long hair") == 1
    negative.fill("my cu")
    assert menu.first.inner_text() == "My Custom Phrase"
    negative.press("Tab")
    assert negative.input_value() == "My Custom Phrase, "
    page.evaluate('prefs["PromptEnvy.Autocomplete.RemoveUnderscores"] = false')
    negative.fill("my_cu")
    assert menu.first.inner_text() == "My_Custom_Phrase"
    negative.press("Tab")
    assert negative.input_value() == "My_Custom_Phrase, "
    click("dictionary")
    assert "lofty_studio" in custom.input_value()
    custom.fill("")
    page.get_by_text("Save dictionary", exact=True).click()
    page.wait_for_selector("#pe-words", state="detached")
    negative.fill("lo")
    assert "lofty_studio" not in menu.all_inner_texts()
    page.evaluate("document.querySelector('dialog').close()")
    page.wait_for_selector("dialog", state="detached")
    from tempfile import TemporaryDirectory
    from promptenvy.memory import memory
    from promptenvy.history import history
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
        assert menu.first.inner_text() == "quartzite"
        page.evaluate("openHistory()")
        page.get_by_role("button", name="Reroll").click()
        assert page.evaluate('node.widgets[2].value===73 && !node.widgets[4].value')
        page.evaluate("openHistory()")
        page.locator("article").get_by_role("button", name="Delete").click()
        page.locator(".pe-prompt-dialog").get_by_role("button", name="Delete").click()
        page.get_by_text("No matching prompts.").wait_for()
        page.locator(".pe-history input[type=file]").set_input_files({
            "name": "test.csv", "mimeType": "text/csv", "buffer": b'positive,seed\nclouds,43'})
        page.locator("article", has_text="clouds").wait_for()
        import json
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
        dash.get_by_text("Save 1 token", exact=False).wait_for(timeout=3000)
        dash.get_by_text("Try in draft").click()
        assert draft.input_value() == "sun, trees"
        page.evaluate("window.noTokenizer = true")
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
        page.evaluate("""() => {
            const fetch = api.fetchApi;
            api.fetchApi = async (url, opts) => {
                if (url.endsWith("/resolve")) {
                    const result = await preview(JSON.parse(opts.body));
                    return {ok:true, json:()=>result};
                }
                return fetch(url, opts);
            };
            launch();
        }""")
        page.get_by_label("positive template").fill("sun, sun, trees")
        click("resolve")
        review = page.locator(".pe-wording-review")
        page.get_by_label("Check positive wording in preview").click(timeout=4000)
        review.get_by_text("Remove repeated tags", exact=False).wait_for(timeout=4000)
        assert page.locator(".pe-wording-mark").count() == 1
        review.get_by_text("Remove repeated tags", exact=False).click()
        assert page.get_by_label("positive preview").input_value() == "sun, trees"
        assert page.get_by_label("positive template").input_value() == "sun, sun, trees"
        click("undo")
        assert page.get_by_label("positive preview").input_value() == "sun, sun, trees"
        page.get_by_label("Check positive wording in template").click()
        review.get_by_label("Dismiss").click()
        assert not page.locator(".pe-wording-mark").count()
        history(db, "POST", dict(action="import", filename="phrases.json", content=json.dumps([
            {"positive":"early morning light, river, forest"}, {"positive":"dawn, river, forest"}])))
        draft = page.get_by_label("positive template")
        draft.fill("early morning light, river")
        check = page.get_by_label("Check positive wording in template")
        check.click()
        review.get_by_text("Prefer", exact=True).click(timeout=4000)
        review.get_by_text("Preferred wording").wait_for(timeout=4000)
        review.get_by_text("Hide", exact=True).click()
        review.get_by_text("No repeated tags", exact=False).wait_for(timeout=4000)
        review.get_by_text("Vocabulary").click()
        vocab = page.locator(".pe-vocab")
        rules = vocab.get_by_label("Saved rules")
        rules.select_option(index=0, timeout=4000)
        assert vocab.get_by_label("Alternative phrase").input_value() == "dawn"
        vocab.get_by_label("Preference", exact=True).select_option("synonym")
        vocab.get_by_text("Save rule").click()
        rules.locator("option").filter(has_text="positive · synonym").wait_for(state="attached",timeout=4000)
        with page.expect_download() as backup:
            vocab.get_by_text("Export JSON").click()
        rules.select_option(index=0)
        vocab.get_by_text("Remove rule").click()
        vocab.get_by_text("0 saved rules", exact=False).wait_for(timeout=4000)
        vocab.locator("input[type=file]").set_input_files({"name":"vocab.json","mimeType":"application/json",
            "buffer":backup.value.path().read_bytes()})
        vocab.get_by_text("Imported 1.", exact=False).wait_for(timeout=4000)
        vocab.get_by_label("Original phrase").fill("boy")
        vocab.get_by_label("Alternative phrase").fill("man")
        vocab.get_by_label("Preference", exact=True).select_option("prefer")
        vocab.get_by_text("Save rule").click()
        vocab.get_by_text("2 saved rules", exact=False).wait_for()
        dismiss_panel(vocab)
        review.get_by_text("Personal synonym").wait_for(timeout=4000)
        review.get_by_text("early morning light → dawn", exact=False).click(timeout=4000)
        assert draft.input_value() == "dawn, river"
        draft.fill("There was a boy")
        page.locator(".pe-suggestions").get_by_text("man", exact=True).wait_for()
        draft.press("Tab")
        assert draft.input_value() == "There was a man"
        draft.fill("There was a boy working on a car, cowboy, __boy__")
        assert page.locator(".pe-wording-mark").all_text_contents() == ["boy"]
        draft.fill("There was a boy working on a car")
        click("resolve")
        page.wait_for_function("document.querySelectorAll('.pe-wording-mark').length === 2")
        page.get_by_label("Check positive wording in preview").click()
        review.get_by_text("boy → man", exact=False).click()
        assert page.get_by_label("positive preview").input_value() == "There was a man working on a car"
        draft.fill("dawn, river")
        assert page.locator('[data-action=lock]').is_disabled()
        page.evaluate("""() => {
            const fetch = api.fetchApi;
            api.fetchApi = async (url, opts) => {
                if (url.endsWith("/history") && opts.method === "POST") {
                    await new Promise(resolve => window.releaseWording = resolve);
                }
                return fetch(url, opts);
            };
        }""")
        check.click()
        page.wait_for_function("!!window.releaseWording", timeout=3000)
        draft.fill("new text")
        page.evaluate("releaseWording()")
        assert not review.is_visible()
        assert draft.input_value() == "new text"
        click("close")
    page.wait_for_selector("dialog", state="detached")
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
    page.evaluate("node.graph={_nodes:[node]}")
    page.evaluate("node.inputs=[{link:0}]; launch()")
    assert page.locator('[data-action=resolve]').is_enabled()
    assert page.locator('[data-action=library]').is_enabled()
    page.get_by_label("positive template").fill("{{caption}}, {{@studio}}")
    page.get_by_label("positive cleanup").select_option(label="Bundle · Swap then clean")
    page.get_by_label("positive cleanup").select_option(label="Recipe · Sky")
    page.get_by_label("negative cleanup").select_option(label="Recipe · Replace")
    click("save")
    assert page.evaluate('node.widgets[0].value === "{{caption}}, {{@studio}}"')
    import json
    plan = json.loads(page.evaluate("node.properties.promptEnvyRecipe"))
    assert [s["type"] for s in plan["positive"]] == ["replace", "dedupe", "underscores", "dedupe", "underscores"]
    assert [s["type"] for s in plan["negative"]] == ["replace"]
    assert package.PromptEnvy().generate("cloud, blue_sky", "cloud", 4, True, False,
        recipe=json.dumps(plan))[:2] == ("blue sky", "blue_sky")
    page.wait_for_selector("dialog", state="detached")
    page.evaluate("launch()")
    assert page.locator("details").first.locator(".pe-chip").count() == 2
    page.get_by_title("Pause Recipe · Sky").click()
    click("save")
    page.wait_for_selector("dialog", state="detached")
    assert len(json.loads(page.evaluate("node.properties.promptEnvyRecipe"))["positive"]) == 3
    page.evaluate("launch()")
    page.get_by_title("Resume Recipe · Sky").click()
    assert page.locator(".pe-chip.pe-paused").count() == 0
    page.get_by_label("positive cleanup").select_option("off")
    assert not page.locator("details").first.locator(".pe-chip").count()
    assert page.locator("details").last.locator(".pe-chip").count() == 1
    click("pairs")
    pairs = page.locator(".pe-pairs")
    pairs.get_by_label("Pair name").fill("Studio")
    pairs.get_by_text("Save current templates").click()
    with page.expect_download() as export:
        pairs.get_by_role("button", name="Export JSON").click()
    data = json.loads(export.value.path().read_text())
    assert data[0]["positive"] == "{{caption}}, {{@studio}}"
    upload = pairs.locator("input[type=file]")
    def import_pairs(records):
        upload.set_input_files({"name":"pairs.json", "mimeType":"application/json",
                                "buffer":json.dumps(records).encode()})
    other = {"name":"Outdoor", "positive":"forest\n__lighting__", "negative":"rain"}
    import_pairs([other, {"name":"broken"}])
    pairs.get_by_text("Invalid prompt pair file.").wait_for()
    assert pairs.locator("option").count() == 2
    import_pairs(data + [other])
    pairs.get_by_text("Imported 1. Skipped 1 duplicate names.").wait_for()
    assert pairs.get_by_label("Pair negative").input_value() == "rain"
    pairs.get_by_text("Replace both templates").click()
    assert page.get_by_label("positive template").input_value() == other["positive"]
    assert page.get_by_label("negative template").input_value() == "rain"
    assert page.locator("details").last.locator(".pe-chip").count() == 1
    click("pairs")
    pairs.get_by_label("Saved pairs").select_option("Studio")
    pairs.get_by_text("Replace both templates").click()
    assert page.get_by_label("positive template").input_value() == data[0]["positive"]
    # Exercise actual PNG chunks and EXIF in the editor, without uploading files.
    from io import BytesIO
    from PIL import Image
    from PIL.PngImagePlugin import PngInfo
    import base64
    image = Image.new("RGB", (8, 8))
    panel = page.locator(".pe-image-import")
    def drop(fmt, **options):
        stream = BytesIO()
        image.save(stream, fmt, **options)
        page.locator('[data-action=import-image]').evaluate("""(button, encoded) => {
            const dt = new DataTransfer();
            dt.items.add(new File([Uint8Array.from(atob(encoded), c=>c.charCodeAt(0))], "sample"));
            button.closest("dialog").dispatchEvent(new DragEvent("drop", {dataTransfer:dt,bubbles:true}));
        }""", base64.b64encode(stream.getvalue()).decode())
        panel.wait_for()
    def dismiss(text=None):
        if text:
            panel.get_by_text(text, exact=True).click()
        else:
            dismiss_panel(panel)
        panel.wait_for(state="detached")
    png = PngInfo()
    png.add_text("parameters", "forest\nNegative prompt: haze\nSteps: 25")
    stream = BytesIO()
    image.save(stream, "PNG", pnginfo=png)
    click("import-image")
    close_is_at_right(panel)
    with page.expect_file_chooser() as chooser:
        panel.get_by_text("Choose image").click()
    chooser.value.set_files({"name":"test.png","mimeType":"image/png","buffer":stream.getvalue()})
    panel.get_by_label("Prompt source").wait_for()
    assert panel.get_by_label("Imported negative").input_value() == "haze"
    dismiss()
    drop("PNG")
    panel.get_by_text("No supported prompt", exact=False).wait_for()
    dismiss()
    info = PngInfo()
    info.add_itxt("promptenvy", json.dumps({"tiles":[{"positive":"sky","negative":"fog"},
        {"positive":"海","negative":"","templates":{"positive":"__sea__","negative":"rain"}}]}, ensure_ascii=False), zip=True)
    drop("PNG", pnginfo=info)
    panel.get_by_label("Prompt source").select_option(label="Tile 2 · resolved")
    assert panel.locator("textarea").first.input_value() == "海"
    panel.get_by_label("Prompt source").select_option(label="Tile 2 · templates")
    assert panel.locator("textarea").first.input_value() == "__sea__"
    dismiss()
    assert page.get_by_label("positive template").input_value() == data[0]["positive"]
    exif = Image.Exif()
    exif[0x0110] = "prompt:" + json.dumps({"1":{"class_type":"KSampler","inputs":{"positive":["2",0],"negative":["3",0]}},
        "2":{"class_type":"CLIPTextEncode","inputs":{"text":"beach"}},
        "3":{"class_type":"CLIPTextEncode","inputs":{"text":"clouds"}}})
    drop("WEBP", exif=exif)
    panel.get_by_label("Prompt source").wait_for()
    assert panel.get_by_label("Imported negative").input_value() == "clouds"
    dismiss("Apply to templates")
    assert page.get_by_label("positive template").input_value() == "beach"
    exif = Image.Exif()
    exif[0x8769] = {0x9286:b"UNICODE\0" + "猫\nNegative prompt: blur\nSteps: 20, Seed: 5".encode("utf-16-be")}
    drop("JPEG", exif=exif)
    panel.get_by_label("Prompt source").wait_for()
    panel.locator("[type=checkbox]").last.uncheck()
    dismiss("Apply to templates")
    assert page.get_by_label("positive template").input_value() == "猫"
    assert page.get_by_label("negative template").input_value() == "clouds"
    workflow = PngInfo()
    workflow.add(b"comf", b"workflow\0" + json.dumps(json.dumps({"nodes":[{"type":"Custom","note":"river"}]})).encode())
    positive = page.get_by_label("positive template")
    positive.fill("a  view")
    positive.evaluate("el => el.setSelectionRange(2,2)")
    for action, expected in [("Insert selection at cursor","a river view"),
                             ("Replace prompt with selected text","river"),
                             ("Append prompt with selected text","river river")]:
        drop("PNG",pnginfo=workflow)
        panel.locator("[data-workflow] summary").click()
        code = panel.get_by_label("Embedded workflow JSON")
        assert '\n  "nodes"' in code.input_value()
        code.evaluate("el=>{const i=el.value.indexOf('river');el.focus();el.setSelectionRange(i,i+5)}")
        dismiss(action)
        assert positive.input_value() == expected
    print("Browser checks passed")
    browser.close()
