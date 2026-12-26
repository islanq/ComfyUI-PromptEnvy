"""Optional Chromium regression for editable Zen selection drafts."""
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

web = Path(__file__).resolve().parents[1] / "web"
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path="/usr/bin/chromium", args=["--no-sandbox"])
    page = browser.new_page(viewport={"width":1350,"height":1000})
    page.set_default_timeout(5000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    def serve(route):
        path = route.request.url.split("local.test", 1)[1]
        if path == "/":
            return route.fulfill(content_type="text/html", body='<dialog class="pe-quick-prompt"><div>Prompt</div><textarea aria-label="Working prompt">before target after</textarea></dialog>')
        file = web / path.rsplit("/", 1)[-1]
        route.fulfill(path=file) if file.is_file() else route.fulfill(status=404)
    page.route("http://local.test/**", serve)
    page.goto("http://local.test/")
    page.evaluate('''async () => {
        const {attachRewrite}=await import('/web/local_ai.js');
        const {loadUIStyles}=await import('/web/ui.js');
        await loadUIStyles();
        localStorage.setItem('PromptEnvy.Rewrite.model',JSON.stringify({provider:'ollama',model:'fake',label:'Fake'}));
        window.calls=[];
        const api={apiURL:path=>path,async fetchApi(url,options) {
            if(url==='/promptenvy/ai-presets')return Response.json({presets:[]});
            if(url==='/promptenvy/system-prompt')return Response.json({prompt:''});
            const body=JSON.parse(options.body);
            if(body.action==='status')return Response.json({phase:'Idle'});
            if(body.action==='rewrite') {
                calls.push(body);
                if(window.failNext){window.failNext=false;return Response.json({error:"One run failed"},{status:500});}
                if(body.runs>1)return Response.json({results:Array.from({length:body.runs},(_,i)=>({text:"choice "+(i+1),seed:i}))});
                return Response.json({text:body.prompt.replace('new','polished')});
            }
            return Response.json({models:[]});
        }};
        const dialog=document.querySelector('dialog');
        window.working=dialog.querySelector('textarea');
        attachRewrite(dialog,{positive:working},{},api,undefined,
            async()=>({counts:null}),()=>()=>{},{},{quick:true,surrounding:{positive:{before:"outer ",after:" tail"}}});
        dialog.showModal();
    }''')
    working = page.get_by_label("Working prompt")
    source = page.get_by_label("Selected text", exact=True)
    result = page.get_by_label("Final result", exact=True)
    def open_selection():
        working.evaluate("el=>{el.focus();const i=el.value.indexOf('target');el.setSelectionRange(i,i+6)}")
        page.get_by_role("button",name="Local AI",exact=True).click()
        expect(source).to_have_value("target")
        expect(source).to_be_editable()
    open_selection()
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
    page.get_by_role("button",name="Generate",exact=True).click()
    expect(result).to_have_value("polished subject")
    assert page.evaluate("calls.at(-1).prompt") == "new subject"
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
    expect(page.locator('.pe-rewrite > small[role="status"]')).to_have_text("Prompt changed. Select the text again.")
    assert not errors, errors
    browser.close()
print("Zen selection draft checks passed: manual apply/undo, cancel, compact reopen, edited AI input, syntax protection, stale-result reset, deletion, outside-edit guard, contextual projection, sequential failure recovery, native three-run batch and hover preview.")
