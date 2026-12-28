"""Optional Chromium regression for editable Zen selection drafts."""
from playwright.sync_api import sync_playwright, expect
from browser import launch, web

with sync_playwright() as pw:
    browser = launch(pw)
    page = browser.new_page(viewport={"width":1350,"height":1000})
    page.set_default_timeout(5000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    def serve(route):
        path = route.request.url.split("local.test", 1)[1]
        if path == "/":
            return route.fulfill(content_type="text/html", body='<dialog class="pe-quick-prompt"><div>Prompt</div><textarea aria-label="Working prompt">before target after</textarea></dialog>')
        if path == "/scripts/app.js":
            return route.fulfill(content_type="text/javascript", body="export const app={ui:{settings:{getSettingValue(){}}}};")
        file = web / path.removeprefix("/web/")
        route.fulfill(path=file) if file.is_file() else route.fulfill(status=404)
    page.route("http://local.test/**", serve)
    page.goto("http://local.test/")
    page.evaluate('''async () => {
        const {attachRewrite}=await import('/web/ai/rewrite.js');
        const {loadUIStyles}=await import('/web/shared/ui.js');
        const {editorLayout}=await import('/web/shared/windows.js');
        (await import('/web/shared/magnifier.js')).setupMagnifier(() => !window.magnifierOff);
        await loadUIStyles();
        localStorage.setItem('PromptEnvy.Rewrite.model',JSON.stringify({provider:'ollama',model:'fake',label:'Fake'}));
        window.calls=[];
        const api=window.api=Object.assign(new EventTarget(),{clientId:'tab',apiURL:path=>path,async fetchApi(url,options) {
            if(url==='/promptenvy/ai-presets')return Response.json({presets:[]});
            if(url==='/promptenvy/system-prompt')return Response.json({prompt:''});
            const body=JSON.parse(options.body);
            if(body.action==='status')return Response.json({phase:'Idle'});
            if(body.action==='cancel') { window.cancelled=body; return Response.json({phase:'Stopping'}); }
            if(body.action==='ding') { (window.dinged??=[]).push(body); return Response.json({id:4,dings:[]}); }
            if(body.action==='keep') { (window.kept??=[]).push(body); return Response.json({outcomes:[]}); }
            if(body.action==='rewrite') {
                calls.push(body);
                if(window.hold)return new Promise((_,reject)=>options.signal.addEventListener('abort',()=>reject(options.signal.reason)));
                if(window.cutOff){window.cutOff=false;api.dispatchEvent(new CustomEvent('promptenvy-ai',{detail:{request:body.request,text:'<think>going in circles'}}));
                    return Response.json({error:"The reply was cut off."},{status:400});}
                if(window.failNext){window.failNext=false;return Response.json({error:"One run failed"},{status:500});}
                if(body.runs>1)return Response.json({results:Array.from({length:body.runs},(_,i)=>({text:"choice "+(i+1),seed:i}))});
                return Response.json({text:body.prompt.replace('new','polished'),settings:{Instructions:body.template},debug:{messages:[{role:'user',content:'Sent to the model'}]}});
            }
            if(body.provider==='comfy'&&window.comfyModels){window.comfyListed=true;return Response.json(comfyModels);}
            return Response.json({models:[]});
        }});
        const dialog=document.querySelector('dialog');
        window.working=dialog.querySelector('textarea');
        attachRewrite(dialog,{positive:working},{},api,undefined,
            async()=>({counts:null}),editorLayout,{getSettingValue(){}},{quick:true,surrounding:{positive:{before:"outer ",after:" tail"}}});
        dialog.showModal();
    }''')
    working = page.get_by_label("Working prompt")
    # Closing the menu focuses the text again, still selected. That must not open it again.
    tools = page.locator(".pe-rewrite")
    select = lambda word: working.evaluate("(el,word)=>{el.focus();const i=el.value.indexOf(word);el.setSelectionRange(i,i+word.length)}", word)
    for leave in (lambda: tools.get_by_role("button",name="Close selection menu").click(), lambda: page.keyboard.press("Escape")):
        select("target")
        expect(tools).to_be_visible()
        # It opens right under the words, not under the whole box.
        gap = page.evaluate("document.querySelector('.pe-rewrite').getBoundingClientRect().top - working.getBoundingClientRect().top")
        assert 0 < gap < 60, gap
        leave()
        page.wait_for_timeout(150)
        expect(tools).to_be_hidden()
        assert page.evaluate("working.value.slice(working.selectionStart, working.selectionEnd)") == "target"
        select("before")
        expect(tools).to_be_visible()
        page.keyboard.press("ArrowRight")
        expect(tools).to_be_hidden()
    source = page.get_by_label("Selected text", exact=True)
    result = page.get_by_label("Final result", exact=True)
    def open_selection():
        working.evaluate("el=>{el.focus();const i=el.value.indexOf('target');el.setSelectionRange(i,i+6)}")
        page.get_by_role("button",name="Local AI",exact=True).click()
        expect(source).to_have_value("target")
        expect(source).to_be_editable()
    open_selection()
    # Zen reopens as it was left, even partly off screen or after a visit from a smaller browser.
    zen = page.locator(".pe-zen")
    def drag(x, y, right, down):
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x + right, y + down, steps=5)
        page.mouse.up()
    def reopen():
        page.get_by_role("button",name="Close Zen",exact=True).click()
        open_selection()
        return zen.bounding_box()
    box = zen.bounding_box()
    drag(box["x"] + box["width"] - 5, box["y"] + box["height"] - 5, -120, -60)
    grip = page.locator(".pe-zen-grip").bounding_box()
    drag(grip["x"] + 200, grip["y"] + 8, -400, 40)
    source.evaluate("el=>{el.style.height='170px'}")
    left = zen.bounding_box()
    assert left["x"] < -50 and left["width"] < box["width"] - 100
    assert reopen() == left and source.bounding_box()["height"] == 170
    page.set_viewport_size({"width":800,"height":600})
    small = reopen()
    assert small["x"] >= 0 and small["y"] + small["height"] <= 600
    page.set_viewport_size({"width":1350,"height":1000})
    assert reopen() == left
    page.locator(".pe-zen-grip").dblclick(position={"x":200,"y":8})
    # A magnifier shows the text around the end being dragged, and leaves with the button.
    lens = page.locator(".pe-magnifier")
    def magnify(box, start, finish):
        area = box.bounding_box()
        page.mouse.move(area["x"] + start[0], area["y"] + start[1])
        page.mouse.down()
        expect(lens).to_have_count(0)
        page.mouse.move(area["x"] + finish[0], area["y"] + finish[1], steps=6)
    def magnifies(text):
        assert len(text) > 3
        expect(lens.locator("mark")).to_have_text(text, use_inner_text=False)
        view, caret = lens.bounding_box(), lens.locator("i").bounding_box()
        assert abs(caret["x"] - view["x"] - view["width"] / 2) < 3
        page.mouse.up()
        expect(lens).to_have_count(0)
    chosen = "el=>el.value.slice(el.selectionStart,el.selectionEnd)"
    source.fill("a rustic cabin nestled in deep snow, tall pines fading into mist. " * 30)
    for scroll, start, finish in ((0, (40, 20), (220, 45)), (0, (220, 45), (40, 20)), (210, (40, 30), (260, 72))):
        source.evaluate("(el,top)=>{el.setSelectionRange(0,0);el.scrollTop=top}", scroll)
        page.wait_for_timeout(600)
        magnify(source, start, finish)
        page.wait_for_timeout(50)
        assert source.evaluate("el=>el.scrollTop") == scroll
        magnifies(source.evaluate(chosen))
    around = page.locator(".pe-zen-context-result")
    around.evaluate("el=>{el.textContent='soft dawn light over a quiet frozen lake'}")
    magnify(around, (30, 20), (190, 20))
    page.wait_for_timeout(50)
    magnifies(page.evaluate("getSelection().toString()"))
    page.evaluate("window.magnifierOff=true")
    source.evaluate("el=>{el.setSelectionRange(0,0);el.scrollTop=0}")
    magnify(source, (40, 20), (220, 45))
    page.wait_for_timeout(100)
    assert source.evaluate(chosen)
    expect(lens).to_have_count(0)
    page.mouse.up()
    page.evaluate("getSelection().removeAllRanges(); window.magnifierOff=false")
    around.evaluate("el=>el.replaceChildren()")
    source.fill("manual edit")
    expect(working).to_have_value("before target after")
    page.get_by_role("button",name="Compact",exact=True).click()
    page.get_by_role("button",name="Open Zen",exact=True).click()
    expect(source).to_have_value("manual edit")
    page.get_by_role("button",name="Apply text",exact=True).click()
    expect(working).to_have_value("before manual edit after")
    working.press("Control+z")
    expect(working).to_have_value("before target after")

    open_selection()
    source.fill("discard me")
    page.get_by_role("button",name="Close Zen",exact=True).click()
    expect(working).to_have_value("before target after")

    open_selection()
    source.fill("new subject")
    # A server has no status of its own, so the star turns beside the message.
    page.evaluate("window.hold=true")
    page.get_by_role("button",name="Generate",exact=True).click()
    working_status = page.locator(".pe-zen .pe-working")
    expect(working_status).to_have_text("Waiting for local AI…")
    page.locator(".pe-zen").get_by_role("button",name="Cancel",exact=True).click()
    expect(working_status).to_have_count(0)
    page.evaluate("window.hold=false; calls.length=0")
    page.get_by_role("button",name="Generate",exact=True).click()
    expect(result).to_have_value("polished subject")
    assert page.evaluate("calls.at(-1).prompt") == "new subject"
    # The bell saves the reply with what the model was told, takes a reason, and can be undone.
    page.get_by_role("button",name="Didn’t follow instructions").click()
    page.get_by_label("What went wrong").select_option("Added extra text")
    page.wait_for_function("window.dinged?.length === 2")
    first, second = page.evaluate("dinged")
    assert first["reply"] == "polished subject" and first["settings"]["Instructions"] and first["messages"][0]["content"]
    assert second["id"] == 4 and second["reason"] == "Added extra text"
    page.get_by_role("button",name="Recorded").click()
    page.get_by_role("button",name="Didn’t follow instructions").wait_for()
    assert "reason" not in page.evaluate("dinged.at(-1)")
    projection = page.get_by_role("region",name="Contextual finalized result")
    expect(projection).to_be_visible()
    expect(projection).to_have_text("outer before polished subject after tail")
    expect(projection.locator("span")).to_have_text("polished subject")
    page.get_by_label("Runs",exact=True).fill("3")
    page.evaluate("window.failNext=true")
    page.get_by_role("button",name="Regenerate",exact=True).click()
    expect(page.locator(".pe-zen-options button")).to_have_count(2)
    assert len(page.evaluate("calls")) == 4
    expect(source).to_be_enabled()
    page.evaluate("localStorage.setItem('PromptEnvy.Rewrite.model',JSON.stringify({provider:'native',model:'fake',label:'Fake'}))")
    page.get_by_role("button",name="Regenerate",exact=True).click()
    expect(page.locator(".pe-zen-options button")).to_have_count(3)
    assert page.evaluate("calls.at(-1).runs") == 3
    page.locator(".pe-zen-options button").nth(2).hover()
    expect(projection.locator("span")).to_have_text("choice 3")

    # The thinking level appears with Thinking, and is sent with the request.
    level = page.get_by_label("Thinking level",exact=True)
    think = page.locator(".pe-zen-actions").get_by_label("Thinking",exact=True)
    expect(level).to_be_hidden()
    think.check()
    level.fill("3")
    expect(page.locator(".pe-thinking-level output")).to_have_text("Cram session")
    page.get_by_label("Runs",exact=True).fill("1")
    page.get_by_role("button",name="Regenerate",exact=True).click()
    page.wait_for_function("calls.at(-1).effort === 'cram' && calls.at(-1).thinking === true")
    level.fill("1")
    think.uncheck()

    # Text appears while the model writes. Cancel stops the request it belongs to.
    page.get_by_label("Runs",exact=True).fill("1")
    source.fill("new <lora:test:0.7>")
    page.evaluate("window.hold=true")
    page.get_by_role("button",name="Generate",exact=True).click()
    cancel = page.locator(".pe-zen-actions").get_by_role("button",name="Cancel",exact=True)
    expect(cancel).to_be_enabled()
    send = """(text)=>api.dispatchEvent(new CustomEvent('promptenvy-ai',{detail:{request:calls.at(-1).request,text}}))"""
    page.evaluate("api.dispatchEvent(new CustomEvent('promptenvy-ai',{detail:{request:'other tab',text:'not mine'}}))")
    expect(result).to_have_value("")
    page.evaluate(send, "misty @@PE0@@ hills @@PE")
    expect(result).to_have_value("misty <lora:test:0.7> hills ")
    expect(projection.locator("span")).to_have_text("misty <lora:test:0.7> hills ")
    page.evaluate(send, "<think>planning")
    # Thoughts stay out of the result, in a box that starts collapsed.
    thoughts = page.locator(".pe-thinking:visible")
    expect(result).to_have_value("")
    expect(thoughts.locator("summary")).to_have_text("Thinking… 1 word")
    assert thoughts.evaluate("el=>!el.open && el.lastElementChild.textContent") == "planning"
    page.evaluate(send, "<think>planning</think>\nfoggy")
    expect(result).to_have_value("foggy")
    # Switching the surrounding text off and on, or changing its length, keeps text that isn't finished.
    around = page.get_by_label("Show surrounding text")
    def toggle_keeps(text):
        around.uncheck()
        expect(result).to_be_visible()
        expect(result).to_have_value(text)
        around.check()
        expect(projection.locator("span")).to_have_text(text)
        page.get_by_label("Characters before").fill("3")
        expect(projection.locator("span")).to_have_text(text)
        page.get_by_label("Characters before").fill("240")
    toggle_keeps("foggy")
    cancel.click()
    page.wait_for_function("window.cancelled?.request === calls.at(-1).request")
    assert page.evaluate("calls.at(-1).client_id") == "tab"
    # What was written stays, but can't be applied.
    expect(result).to_have_value("foggy")
    expect(page.get_by_text("Unfinished · Generation cancelled.")).to_be_visible()
    toggle_keeps("foggy")
    expect(page.locator(".pe-zen-actions").get_by_role("button",name="Replace",exact=True)).to_be_disabled()
    expect(source).to_be_enabled()
    expect(page.locator('.pe-zen-actions small[role="status"]')).to_have_text("Generation cancelled.")
    page.evaluate(send, "too late")
    expect(result).to_have_value("foggy")
    # A model that runs out of room while thinking leaves its thoughts and the reason.
    page.evaluate("window.hold=false; window.cutOff=true")
    page.get_by_role("button",name="Generate",exact=True).click()
    expect(page.get_by_text("No result · Run 1 · The reply was cut off.")).to_be_visible()
    expect(thoughts.locator("summary")).to_have_text("Model thinking")
    assert thoughts.evaluate("el=>el.lastElementChild.textContent") == "going in circles"
    page.get_by_role("button",name="Generate",exact=True).click()
    expect(result).to_have_value("polished <lora:test:0.7>")
    toggle_keeps("polished <lora:test:0.7>")
    page.evaluate("localStorage.setItem('PromptEnvy.Rewrite.model',JSON.stringify({provider:'ollama',model:'fake',label:'Fake'}))")
    page.get_by_label("Runs",exact=True).fill("1")
    source.fill("new <lora:test:0.7>")
    expect(result).to_have_value("")
    expect(page.get_by_role("button",name="Replace",exact=True).first).to_be_disabled()
    page.get_by_role("button",name="Generate",exact=True).click()
    expect(result).to_have_value("polished <lora:test:0.7>")
    assert page.evaluate("calls.at(-1).prompt") == "new @@PE0@@"
    page.locator('.pe-zen-actions').get_by_role("button",name="Replace",exact=True).click()
    expect(working).to_have_value("before polished <lora:test:0.7> after")

    working.fill("before target after")
    open_selection()
    source.fill("")
    page.get_by_role("button",name="Apply text",exact=True).click()
    expect(working).to_have_value("before  after")

    working.fill("before target after")
    open_selection()
    source.fill("should not overwrite")
    working.evaluate("el=>{el.value='changed externally'}")
    page.get_by_role("button",name="Apply text",exact=True).click()
    expect(working).to_have_value("changed externally")
    expect(page.locator('.pe-zen-actions small[role="status"]')).to_have_text("Prompt changed. Select the text again.")
    page.get_by_role("button",name="Close Zen",exact=True).click()

    # Replacing or appending counts as keeping the reply. Applying your own draft, or a blocked edit, doesn't.
    assert page.evaluate("kept.splice(0).length") == 1
    for name, text in (("Replace", "before polished after"), ("Append", "before target, polished after")):
        working.fill("before target after")
        open_selection()
        source.fill("new")
        page.get_by_role("button",name="Generate",exact=True).click()
        expect(result).to_have_value("polished")
        page.locator(".pe-zen-actions").get_by_role("button",name=name,exact=True).click()
        expect(working).to_have_value(text)
    page.wait_for_function("window.kept?.length === 2")
    first = page.evaluate("kept[0]")
    assert (first["provider"], first["model"]) == ("ollama", "fake") and first["settings"]["Instructions"], first
    working.fill("before target after")
    open_selection()
    page.get_by_role("button",name="Generate",exact=True).click()
    expect(result).to_have_value("target")
    working.evaluate("el=>{el.value='changed externally'}")
    page.locator(".pe-zen-actions").get_by_role("button",name="Replace",exact=True).click()
    expect(page.locator('.pe-zen-actions small[role="status"]')).to_have_text("Prompt changed. Select the text again.")
    assert page.evaluate("kept.length") == 2
    page.get_by_role("button",name="Close Zen",exact=True).click()

    # -1 still means a random seed once ComfyUI's model list, whose seeds start at 0, has loaded.
    page.evaluate("""() => {
        window.comfyModels = {models:['encoder'],encoder_types:['krea2'],details:{},mtp:[],sampling:{seed:[0,0,2147483647]}};
        for (const [key,value] of Object.entries({engine:'comfy',comfyModel:{provider:'comfy',model:'encoder',encoder_type:'krea2'},
            comfySampling:{seed:-1,random:true,runs:1}})) localStorage.setItem('PromptEnvy.Rewrite.'+key,JSON.stringify(value));
    }""")
    working.fill("before target after")
    open_selection()
    page.wait_for_function("window.comfyListed")
    page.get_by_role("button",name="Close Zen",exact=True).click()
    open_selection()
    page.get_by_role("button",name="Generate",exact=True).click()
    expect(result).to_have_value("target")
    assert page.evaluate("calls.at(-1).sampling.seed") >= 0
    assert not errors, errors
    browser.close()
print("Zen selection draft checks passed: manual apply/undo, cancel, compact reopen, edited AI input, syntax protection, stale-result reset, deletion, outside-edit guard, contextual projection, sequential failure recovery, native three-run batch and hover preview.")
