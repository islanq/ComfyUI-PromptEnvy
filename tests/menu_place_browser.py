"""Optional Chromium test: Suggestion menus open beside the text being typed."""
from editor_page import add_prompt_box, open_editor

GAP = """([field, menu]) => {
    const box = field.getBoundingClientRect(), style = getComputedStyle(field), scale = box.width / field.offsetWidth;
    const lines = field.value.slice(0, field.selectionEnd).split("\\n").length;
    const line = box.top + (field.clientTop + parseFloat(style.paddingTop) + lines * parseFloat(style.lineHeight) - field.scrollTop) * scale;
    const {top, bottom, left} = menu.getBoundingClientRect();
    return {below:top - line, above:line - parseFloat(style.lineHeight) * scale - bottom, left:left - box.left};
}"""


def gap(page, field, menu):
    menu.wait_for()
    return page.evaluate(GAP, [field.element_handle(), menu.element_handle()])


with open_editor() as (page, click):
    field, menu = page.locator("textarea").first, page.locator(".pe-suggestions")
    for text in ("portrait, so", "one\ntwo\nportrait, so"):
        field.fill(text)
        found = gap(page, field, menu)
        assert 0 <= found["below"] <= 12 and found["left"] > 40, found
    # It stays put while a word is typed.
    before = menu.bounding_box()
    field.press_sequentially("f")
    assert gap(page, field, menu)["left"] == found["left"], (before, menu.bounding_box())

    # The LoRA list lines up with its tag and leaves the line readable.
    field.fill("one\nportrait <lora:")
    search = page.locator(".pe-lora-search")
    page.locator(".pe-lora-search [role=option]").first.wait_for()
    found = gap(page, field, search)
    assert 0 <= found["below"] <= 12 and found["left"] > 40, found
    field.press("Escape")

    # Without room below, it opens above the line.
    page.set_viewport_size(dict(width=1000, height=420))
    field.fill("one\n" * 40 + "portrait, so")
    found = gap(page, field, menu)
    assert min(found["below"], found["above"]) < 0 <= max(found["below"], found["above"]), found
    page.set_viewport_size(dict(width=1280, height=900))
    page.evaluate("document.querySelector('dialog').close()")

    # The canvas zoom scales a node's text box.
    add_prompt_box(page)
    field = page.locator("body > textarea")
    field.evaluate("field => { field.style.cssText += 'line-height:16px;transform:scale(1.5);transform-origin:0 0' }")
    field.fill("one\ntwo, so")
    found = gap(page, field, menu)
    assert 0 <= found["below"] <= 12 and found["left"] > 40, found
