"""Optional Chromium test: Snippets."""
from editor_page import open_editor, slide

with open_editor() as (page, click):
    out = page.locator("textarea").nth(1)
    template = page.locator("textarea").first
    template.fill("portrait, ")
    click("library")
    library = page.locator(".pe-library")
    library.wait_for()
    # Default size, then the smallest: the buttons under both columns stay in view without scrolling.
    for height in ("", "1px"):
        library.evaluate("(dialog, height) => { dialog.style.height = height; }", height)
        view = library.locator(".pe-container").bounding_box()
        for name in ("New", "Import file", "Export JSON", "Save snippet", "Delete"):
            button = library.get_by_role("button", name=name, exact=True).bounding_box()
            assert button["y"] + button["height"] <= view["y"] + view["height"] + 1, name + " is cut off"
    library.evaluate("dialog => { dialog.style.height = ''; }")
    box = library.bounding_box()
    page.mouse.move(box["x"] + box["width"] - 4, box["y"] + box["height"] - 4)
    page.mouse.down()
    page.mouse.move(box["x"] + box["width"] + 86, box["y"] + box["height"] + 26, steps=5)
    page.mouse.up()
    assert library.bounding_box()["width"] > box["width"] + 40
    start_left = library.bounding_box()["x"]
    slide(page, library.locator("header strong"), 40)
    assert library.bounding_box()["x"] > start_left + 30
    before = page.get_by_label("Snippet text").bounding_box()["width"]
    slide(page, library.locator(".pe-grip"), -72)
    assert page.get_by_label("Snippet text").bounding_box()["width"] > before + 50
    saved_width = library.bounding_box()["width"]
    saved_column = page.get_by_label("Snippet text").bounding_box()["width"]
    library.locator("header button").click()
    library.wait_for(state="detached")
    click("library")
    assert abs(library.bounding_box()["width"] - saved_width) < 2
    assert abs(page.get_by_label("Snippet text").bounding_box()["width"] - saved_column) < 2
    page.get_by_label("Snippet name").fill("studio")
    page.get_by_label("Snippet text").fill("soft light")
    library.get_by_role("button", name="Favorite", exact=True).click()
    page.get_by_role("button", name="Save snippet").click()
    library.locator("option", has_text="★ studio").wait_for(state="attached")
    assert library.get_by_role("button", name="Favorite", exact=True).get_attribute("aria-pressed") == "true"
    library.get_by_role("button", name="Favorites only").click()
    assert library.get_by_label("Saved snippets").locator("option").count() == 1
    page.get_by_role("button", name="Insert macro").click()
    assert template.input_value() == "portrait, {{@studio}}"
    click("resolve")
    page.wait_for_selector('[data-action=lock]:enabled')
    assert out.input_value() == "portrait, soft light"
    page.evaluate("""async () => {
        entries.push({name:"private",text:"not referenced"});
        const test = {...node, addWidget(){return {}}, widgets:[
            {name:"positive",value:"{{@studio}}"}, {name:"negative",value:""}, {name:"locked",value:false}]};
        const {widget}=ext.getCustomWidgets().PROMPTENVY_LIBRARY(test,"macros");
        window.snapshot=await widget.serializeValue();
    }""")
    assert page.evaluate("snapshot") == '{"studio":"soft light"}'
    page.wait_for_selector(".pe-library", state="detached")
    click("library")
    library.get_by_label("Saved snippets").select_option("studio")
    library.get_by_role("button", name="Delete", exact=True).click()
    page.locator(".pe-prompt-dialog").get_by_role("button", name="Delete", exact=True).click()
    library.locator("option", has_text="studio").wait_for(state="detached")
    print("Snippets checks passed")
