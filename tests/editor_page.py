"""The editor on a test page, with its API answered in the page, for the optional Chromium tests."""
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import sync_playwright

from browser import extension, launch, serve_extension, web
from test_node import package
from promptenvy.comfy_nodes import director
from promptenvy.api import previews
from promptenvy.records.history import history
from promptenvy.records.memory import memory
from promptenvy.records.transfer import export_data, restore


def dismiss_panel(panel):
    panel.locator("header .pe-button-close").click()


def close_is_at_right(panel):
    """The editor's own header rules must not move the close button of windows opened inside it."""
    header = panel.locator("header").bounding_box()
    close = panel.locator("header .pe-button-close").bounding_box()
    assert abs(header["x"] + header["width"] - close["x"] - close["width"]) < 2, "close button left the top right"


def slide(page, handle, distance):
    rect = handle.bounding_box()
    x, y = rect["x"] + rect["width"]/2, rect["y"] + rect["height"]/2
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + distance, y, steps=5)
    page.mouse.up()


def add_prompt_box(page):
    """Give the node its own prompt box, as ComfyUI does."""
    page.evaluate("""() => {
        const field = document.createElement("textarea");
        document.body.append(field);
        node.widgets[0].inputEl = field;
        field.oninput = () => node.widgets[0].value = field.value;
        ext.nodeCreated(node);
    }""")


def connect_events(page):
    """Finish starting the extension, with ComfyUI's messages sent through window.events."""
    page.evaluate("""() => {
        window.events = new EventTarget();
        api.addEventListener = events.addEventListener.bind(events);
        api.apiURL = path => path;
        app.canvas ??= {setDirty() {}, ds:{scale:1, offset:[0, 0]}};
        ext.setup();
    }""")


@contextmanager
def open_editor():
    """Yield the page with Resolve & Preview open, and a function that clicks one of its actions."""
    with sync_playwright() as pw, TemporaryDirectory() as profile:
        browser = launch(pw)
        page = browser.new_page()
        set_up(page, Path(profile))
        page.evaluate("launch()")
        page.wait_for_selector("[data-action=lock]:enabled", timeout=10000)
        page.set_default_timeout(3000)
        def click(action):
            if page.locator(f".pe-menu [data-action={action}]").count():
                page.locator("[data-action=more]").click()
            page.locator(f"[data-action={action}]").click()
        yield page, click
        browser.close()


def set_up(page, folder):
    serve_extension(page)
    page.expose_function('preview',previews.preview)
    page.expose_function('testCondition', previews.test_condition)
    page.expose_function('previewClients',director.preview_clients)
    page.route("http://local.test/", lambda route: route.fulfill(body="<body></body>", content_type="text/html"))
    page.goto("http://local.test/")
    def transfer_api(data):
        paths = {key:folder/key for key in ("snippets","memory","history","presets","system_prompt")}
        root = folder / "wildcards"
        root.mkdir(exist_ok=True)
        if data["action"] == "restore":
            return restore(paths, data["bundle"], root)
        return export_data(paths, data.get("templates"), root)
    page.expose_function("transferApi", transfer_api)
    page.expose_function("memoryApi", lambda data: memory(folder/"memory", data))
    page.expose_function("collectionsApi", lambda data: history(folder/"db", "POST", data))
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
                        bytes:5e9,lengths:[{device:"ComfyUI",runs:5,words:48.2,characters:286}],thoughts:[{kind:"Medium",device:"ComfyUI",runs:4,think:6.4,stopped:1}],dings:window.dings ?? [],outcomes:window.outcomes,replies:[{settings:{Instructions:"Custom",Thinking:"Off"},count:3},{settings:{Instructions:"Custom",Thinking:"On"},count:1}],speeds:[{kind:"Text",device:"ComfyUI",runs:3,seconds:1.24,rate:50,load:2,loads:1,recent:[{seconds:1,rate:45,load:2},{seconds:1.4,rate:55,load:null}]}],card:null}}})};
            if (data.action === "speed") return {ok:true,json:()=>({speeds:[{kind:"Speed test",device:"ComfyUI",runs:1,seconds:2,rate:64,load:3,loads:1,recent:[]}]})};
            if (data.action === "tests") {
                window.promptTests ??= [];
                if (data.examples) promptTests = [{id:1,name:"Tags",system_prompt:"",instructions:"Return only tags.",prompt:"a fox",expected:"red fox"}];
                if (data.tests) promptTests = [...promptTests, ...data.tests.map(test => ({...test, id:promptTests.length + 1}))];
                return {ok:true,json:()=>({tests:promptTests,results:window.promptResults ?? []})};
            }
            if (data.action === "evaluate") {
                (window.promptResults ??= []).push({id:promptResults.length + 1,file:"/enc/old",test:data.test,settings:{Temperature:String(data.temperature),Thinking:data.thinking ? "On" : "Off"},
                    reply:data.temperature ? "red fox" : "Here is a descriptive scene of a red fox",extra:!data.temperature,seconds:1,created:"now",embedder:null,score:null});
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
                {text:window.expanded ?? data.model+" portrait",seconds:1.2,tokens:2}};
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
        // These checks cover both prompts. tests/negative_browser.py covers the setting.
        window.prefs = {"PromptEnvy.Display.NegativePrompts":true};
        window.EnvyTrigger = {ids:() => []};
        app.ui = {settings: {addSetting(s){(window.allSettings??={})[s.id]=s;window.setting=s; if (s.id !== "PromptEnvy.Display.NegativePrompts") prefs[s.id]=s.defaultValue},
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
        const history = {...await import(base + "history/history.js"), ...await import(base + "history/history_store.js")};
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
            if (data.action === "delete") entries = entries.filter(item => item.name !== data.name);
            return {ok:true,json:()=>({items:entries})};
        };
        ext.nodeCreated(node);
        window.client = {comfyClass:"EnvyousClient", setDirtyCanvas(){}, widgets:Object.entries({
            name:"Hair", template:"silver", mode:"Envyous Client", director:"Main", seed_mode:"inherit",seed_value:0,family:""
        }).map(([name,value])=>({name,value}))};
        node.graph = {};
    }""")
