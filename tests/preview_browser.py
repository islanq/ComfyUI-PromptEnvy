"""Optional Chromium smoke test. Run from the repository root with Playwright installed."""
from test_node import package
from playwright.sync_api import sync_playwright
from pathlib import Path
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
    page=browser.new_page()
    page.expose_function('preview',package.preview)
    page.set_content('<body></body>')
    page.evaluate("""() => {
    window.app={registerExtension(ext){window.ext=ext}};
    window.api={async fetchApi(url,opts){
        try { const value=await preview(JSON.parse(opts.body)); return {ok:true,json:()=>value} }
        catch(e){return {ok:false,json:()=>({error:e.message})}}
    }};
    window.node={comfyClass:"PromptEnvy",properties:{},widgets:Object.entries({
      positive:"{cat|dog}",negative:"blur",seed:4,cleanup:false,locked:false
    }).map(([name,value])=>({name,value})),addWidget(t,n,v,cb){window.launch=cb},setDirtyCanvas(){}};
    }""")
    page.add_script_tag(content=Path('web/promptenvy.js').read_text().split('\n',2)[2])
    page.evaluate('ext.nodeCreated(node); launch()')
    page.set_default_timeout(3000)
    def click(action): page.locator('[data-action='+action+']').click()
    out=page.locator('textarea').nth(1)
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
    page.evaluate('launch()')
    click('restore')
    assert page.evaluate('node.widgets[0].value==="{cat|dog}" && !node.widgets[4].value')
    page.wait_for_selector('dialog',state='detached')
    page.evaluate('node.widgets[0].value="__missing__"; launch()')
    page.get_by_text("Unknown or unsafe",exact=False).wait_for()
    assert page.locator('[data-action=lock]').is_disabled()
    print("Browser checks passed")
    browser.close()
