"""Optional Chromium test: Node controls, Condition and Director."""
import re
from playwright.sync_api import expect
from editor_page import dismiss_panel, open_editor

with open_editor() as (page, click):
    click("close")
    page.wait_for_selector("dialog", state="detached")
    page.evaluate("""() => {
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
        window.condition = {comfyClass:"PromptEnvyCondition", inputs:[{name:"text",link:1}],
            widgets:Object.entries({source:"text",operator:"whole phrase",key:"",query:"cat",text:"",
                invert:false,true_index:5,false_index:2}).map(([name,value])=>({name,value})),
            getInputNode:()=>node,getInputLink:()=>({origin_slot:0}),setDirtyCanvas(){},
            addWidget(t,n,v,cb){return window.ruleButton={name:n,label:n,callback:cb}}};
        condition.widgets.push(ext.getCustomWidgets().PROMPTENVY_HISTORY_COUNT(condition,"history_count").widget);
        ext.nodeCreated(condition);
        const other = (key,value) => ({...client, widgets:client.widgets.map(w=>w.name===key?{...w,value}:w)});
        node.graph = {_nodes:[node,client,{...client,mode:2},{...client,mode:4},
            other("mode","Standalone"),other("director","Other")]};
        const fetch = api.fetchApi;
        api.fetchApi = async (url,opts) => {
            if (!url.endsWith("/director")) return fetch(url,opts);
            return {ok:true,json:()=>previewClients(JSON.parse(opts.body))};
        };
        launch();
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
    page.locator('[data-action=more]').click()
    page.locator('[data-action=memory]').click()
    mem.get_by_label("Memory name").fill("Light set")
    mem.get_by_text("Save variables", exact=True).click()
    mem.get_by_text("Restore variables", exact=True).wait_for()
    dismiss_panel(mem)
    director.locator(".pe-vars").get_by_text("Unlock", exact=True).click()
    page.locator('[data-action=more]').click()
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
    assert page.evaluate(focused) == "lists"
    page.keyboard.press("End")
    assert page.evaluate(focused) == "more"
    page.keyboard.press("ArrowRight")
    assert page.evaluate(focused) == "library"
    assert page.locator(".pe-toolbar button[tabindex='0']").count() == 1
    page.locator("[data-action=resolve]").press("Enter")
    page.wait_for_selector("[data-action=lock]:enabled")
    assert page.evaluate(focused) == "resolve"
    director.get_by_role("button", name="Close Resolve & Preview", exact=True).click()
    print("Node controls, Condition and Director checks passed")
