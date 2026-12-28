"""Optional Chromium test: Questions stay on screen, near their button, and can be moved."""
from editor_page import open_editor

ASK = """async ([url, lines, x, y]) => {
    const {showPrompt} = await import(url + "shared/ui.js");
    const button = document.createElement("button");
    button.style.cssText = `position:fixed;left:${x}px;top:${y}px`;
    document.querySelector("dialog").append(button);
    button.onclick = event => showPrompt({title:"Delete files", message:Array(lines).fill("a file").join("\\n"), event, action:"Delete", danger:true})
        .then(answer => { window.answer = answer; button.remove(); });
    button.dispatchEvent(new MouseEvent("click", {bubbles:true, detail:1, clientX:x, clientY:y}));
}"""

with open_editor() as (page, click):
    # ComfyUI 1.61 resets every margin, which pins a plain dialog to the corner.
    page.add_style_tag(content="*, dialog {margin:0; inset:auto}")
    url = page.evaluate("performance.getEntriesByType('resource').map(r => r.name).find(n => n.endsWith('/shared/ui.js')).replace('shared/ui.js', '')")
    page.set_viewport_size(dict(width=1200, height=700))
    question = page.locator(".pe-prompt-dialog")

    def ask(lines, x, y):
        page.evaluate(ASK, [url, lines, x, y])
        question.wait_for()
        return question.bounding_box()

    # A short question opens by its button, below it or above it.
    for y in (100, 600):
        box = ask(2, 500, y)
        assert box["x"] == 480 and (y < box["y"] < y + 40 or y - 40 < box["y"] + box["height"] < y), box
        page.keyboard.press("Escape")
        question.wait_for(state="detached")
    assert page.evaluate("answer") is False and page.locator("dialog[open]").count() == 1, "Escape closes only the question"

    # A long one fits neither way, so it is centered.
    box = ask(18, 60, 350)
    assert abs(box["x"] * 2 + box["width"] - 1200) <= 2 and abs(box["y"] * 2 + box["height"] - 700) <= 2, box
    page.mouse.move(box["x"] + 60, box["y"] + 20)
    page.mouse.down()
    page.mouse.move(box["x"] + 160, box["y"] + 50, steps=4)
    page.mouse.up()
    moved = question.bounding_box()
    assert (round(moved["x"] - box["x"]), round(moved["y"] - box["y"])) == (100, 30), moved
    question.get_by_role("button", name="Delete").click()
    page.wait_for_function("answer === true")
