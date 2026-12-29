"""Optional Chromium test: the editor's tool row, and sections that slide open and closed."""
from editor_page import extension, open_editor

with open_editor() as (page, click):
    page.evaluate("async base => (await import(base + 'shared/button_style.js')).setupButtonStyle()", extension)
    page.set_viewport_size({"width":1500, "height":950})
    more, menu = page.locator("[data-action=more]"), page.locator(".pe-editor > .pe-menu")
    row = page.locator(".pe-editor .pe-toolbar")
    def order(): return row.locator("button").evaluate_all("all => all.map(b => b.dataset.action)")
    def look(name):
        more.click()
        menu.get_by_role("button", name=name).click()

    # A few tools show their names and the rest are under More.
    named = ["library", "lists", "history", "critique", "broadcast", "more"]
    assert order() == named and row.get_by_text("Snippets").is_visible()
    look("Show all tools as icons")
    icons = ["library", "pairs", "lists", "import-image", "history", "memory", "stash", "pre-preview", "critique", "broadcast", "more"]
    assert order() == icons and row.locator("button[tabindex='0']").count() == 1
    stash = page.locator("[data-action=stash]")
    assert stash.locator(".pe-label").bounding_box()["width"] <= 1
    stash.hover()
    assert stash.get_attribute("title").startswith("Stash · ")

    # Press and hold, then drag. A lifted tool doesn't open, and a quick drag moves nothing.
    def drag(hold, end):
        box, goal = stash.bounding_box(), page.locator(f"[data-action={end}]").bounding_box()
        y = box["y"] + box["height"] / 2
        page.mouse.move(box["x"] + box["width"] / 2, y)
        page.mouse.down()
        page.wait_for_timeout(hold)
        page.mouse.move(goal["x"] + 4, y, steps=8)
        page.mouse.up()
    drag(0, "pairs")
    assert order() == icons
    drag(500, "pairs")
    moved = ["library", "stash", "pairs", "lists", "import-image", "history", "memory", "pre-preview", "critique", "broadcast", "more"]
    assert order() == moved and page.locator("dialog[open]").count() == 1
    assert page.locator("[data-lifted]").count() == 0

    # Shift and an arrow key does the same, and the order is kept for next time.
    stash.focus()
    page.keyboard.press("Shift+ArrowLeft")
    assert order()[:2] == ["stash", "library"] and page.evaluate("document.activeElement.dataset.action") == "stash"
    page.keyboard.press("ArrowRight")
    assert page.evaluate("document.activeElement.dataset.action") == "library"
    page.get_by_role("button", name="Close Resolve & Preview", exact=True).click()
    page.evaluate("launch()")
    page.wait_for_selector("[data-action=lock]:enabled")
    assert order()[:2] == ["stash", "library"]
    look("Reset icon order")
    assert order() == icons
    look("Show tool names")
    assert order() == named
    click("stash")
    page.locator(".pe-stash").wait_for()
    page.keyboard.press("Escape")

    # Sections and the LoRA list slide, and can be turned back halfway.
    slide = """async ([control, boxes, turn]) => {
        const all = boxes.map(box => document.querySelector(box)), size = () => all.map(box => Math.round(box.getBoundingClientRect().height));
        const wait = time => new Promise(done => setTimeout(done, time)), button = document.querySelector(control), start = size();
        button.click();
        await wait(110);
        const middle = size();
        if (turn) button.click();
        await wait(500);
        return [start, middle, size()];
    }"""
    prompt = ".pe-prompt:nth-of-type(1)"
    page.emulate_media(reduced_motion="no-preference")
    def between(start, middle, end): return min(start, end) < middle < max(start, end)
    for opened in (False, True):
        [start], [middle], [end] = page.evaluate(slide, [prompt + " summary", [prompt], False])
        assert between(start, middle, end), (start, middle, end)
        assert page.locator(prompt).evaluate("e => e.open") == opened
    [start], [middle], [end] = page.evaluate(slide, [prompt + " summary", [prompt], True])
    assert middle < start == end and page.locator(prompt).evaluate("e => e.open && !('closing' in e.dataset)")
    page.get_by_label("positive template", exact=True).fill("a cat, <lora:one:0.8>, <lora:two:0.8>")
    panel = ".pe-editor .pe-lora-panel"
    for expanded in ("false", "true"):
        (start, _), (middle, _), (end, _) = page.evaluate(slide, [panel + " .pe-lora-toggle", [panel, prompt], False])
        assert between(start, middle, end), (start, middle, end)
        assert page.locator(panel + " .pe-lora-toggle").get_attribute("aria-expanded") == expanded
    # Without motion, sections open and close at once.
    page.emulate_media(reduced_motion="reduce")
    assert page.evaluate("s => { document.querySelector(s + ' summary').click(); return document.querySelector(s).open; }", prompt) is False
    print("Tool row and sliding section checks passed")
