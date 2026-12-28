"""Optional Chromium test: Suggestions in the text boxes Nodes 2.0 draws on nodes."""
from editor_page import add_prompt_box, open_editor

DRAW = """() => {
    document.querySelector("[data-part=widget-textarea]")?.remove();
    const box = document.createElement("div"), label = document.createElement("label"), field = document.createElement("textarea");
    node.id ??= 1;
    box.dataset.nodeId = node.id;
    box.dataset.part = "widget-textarea";
    label.textContent = node.widgets[0].label || node.widgets[0].name;
    label.htmlFor = field.id = "drawn";
    field.value = node.widgets[0].value = "";
    field.oninput = () => node.widgets[0].value = field.value;
    box.append(label, field);
    document.body.append(box);
    (app.canvas ??= {}).graph = {getNodeById:id => String(id) === String(node.id) ? node : null};
}"""

with open_editor() as (page, click):
    page.evaluate("document.querySelector('dialog').close()")
    add_prompt_box(page)
    # The widget keeps a box of its own that is not on the page.
    page.evaluate("node.widgets[0].inputEl.remove()")
    field, menu = page.locator("#drawn"), page.locator(".pe-suggestions [role=option]")
    # Nodes 2.0 replaces the box freely, and shows the name a user gave the widget.
    for label in (None, "My prompt"):
        page.evaluate("label => node.widgets[0].label = label", label)
        page.evaluate(DRAW)
        field.click()
        field.press_sequentially("portrait, so")
        menu.first.wait_for()
        assert page.locator(".pe-suggestions").count() == 1
        field.press("Tab")
        assert page.evaluate("node.widgets[0].value") == "portrait, soft window light, "
        field.press("Escape")
    # A box for another widget is left alone.
    page.evaluate(DRAW)
    page.evaluate("document.querySelector('[for=drawn]').textContent = 'other'")
    field.click()
    field.press_sequentially("portrait, so")
    assert field.get_attribute("aria-autocomplete") is None
