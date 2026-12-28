"""Optional Chromium test: Resolve & Preview window."""
from editor_page import close_is_at_right, dismiss_panel, open_editor, slide

with open_editor() as (page, click):
    out = page.locator("textarea").nth(1)
    editor = page.locator("dialog")
    def centered():
        box = editor.bounding_box()
        for axis, size in (("x", "width"), ("y", "height")):
            assert abs(2 * box[axis] + box[size] - page.viewport_size[size]) < 2
    centered()
    # Words and characters are counted in the browser. Tokens come from the server when chosen in settings.
    text = page.get_by_label("positive template", exact=True).input_value()
    page.locator("output").first.get_by_text("word").first.wait_for()
    assert str(len(text)) + " character" in page.locator("output").first.get_attribute("title")
    page.evaluate("""() => {
        prefs["PromptEnvy.Tokens.Encoder"]="CLIP-L";
        document.dispatchEvent(new Event("promptenvy-encoder"));
    }""")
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
    divider = page.locator(".pe-editor .pe-grip").first
    original_width = template.bounding_box()["width"]
    slide(page, divider, 90)
    assert template.bounding_box()["width"] > original_width + 65
    assert page.locator("textarea").nth(2).bounding_box()["width"] == template.bounding_box()["width"]
    divider.dblclick()
    assert abs(template.bounding_box()["width"] - original_width) < 2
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
    print("Resolve & Preview window checks passed")
