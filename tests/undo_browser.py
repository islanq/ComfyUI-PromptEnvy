"""Undo and redo in Resolve & Preview, text kept after closing, and where windows put the cursor. Optional."""
from browser import extension
from editor_page import open_editor

with open_editor() as (page, click):
    template = page.get_by_label("positive template", exact=True)
    preview = page.get_by_label("positive preview", exact=True)
    ready = lambda: page.wait_for_selector("[data-action=lock]:enabled")
    focused = lambda: page.evaluate("document.activeElement.ariaLabel || document.activeElement.className")
    note = page.get_by_text("You closed this editor with unsaved edits")
    lit = lambda: "pe-button-primary" in page.locator("[data-action=save]").evaluate("el => el.className")

    def reopen():
        page.wait_for_selector(".pe-editor", state="detached")
        page.evaluate("launch()")
        ready()

    # The editor starts in the template. Typing is one step for the button and for Ctrl+Z.
    first = template.input_value()
    assert focused() == "positive template"
    assert not lit() and page.locator("[data-action=undo]").is_disabled()
    page.keyboard.press("Control+End")
    page.keyboard.type(", red hat")
    assert lit()
    click("undo")
    assert template.input_value() == first and not lit()
    assert preview.is_enabled(), "undo restores the preview that matched the template"
    click("redo")
    assert template.input_value() == first + ", red hat"
    template.focus()
    page.keyboard.press("Control+z")
    assert template.input_value() == first and focused() == "positive template"
    page.keyboard.press("Control+Shift+z")
    assert template.input_value() == first + ", red hat"

    # Closing changes nothing on the node. Undo brings the text back after reopening.
    page.keyboard.press("Escape")
    page.wait_for_timeout(100)
    if page.locator(".pe-editor").count():
        page.keyboard.press("Escape")
    reopen()
    assert template.input_value() == first and note.is_visible()
    click("undo")
    assert template.input_value() == first + ", red hat" and note.is_hidden() and lit()
    click("undo")
    assert template.input_value() == first
    click("redo")
    click("save")
    reopen()
    assert template.input_value() == first + ", red hat" and note.is_hidden() and not lit()

    # Preview edits survive too, ready to lock.
    preview.fill("my own words")
    click("close")
    reopen()
    assert note.is_visible()
    click("undo")
    assert preview.input_value() == "my own words"
    click("lock")
    assert page.evaluate("node.widgets[0].value") == "my own words"
    reopen()
    assert note.is_hidden()

    # Opening a window and pressing Enter leaves it open.
    for action, name in {"library":"Search", "lists":"Search", "history":"Search", "stash":"pe-stash", "transfer":"pe-transfer"}.items():
        click(action)
        window = page.locator("dialog.pe-modal[open]").nth(1)
        window.wait_for()
        page.wait_for_function("name => (document.activeElement.ariaLabel + document.activeElement.className).includes(name)", arg=name)
        page.keyboard.press("Enter")
        assert window.is_visible(), action
        window.locator("header .pe-button-close").click()
    click("close")
    page.wait_for_selector(".pe-editor", state="detached")

    # Edit Prompt offers the text it was closed on.
    page.evaluate("node.widgets.find(w => w.name === 'locked').value = false")
    quick = page.locator(".pe-quick-prompt[open]")
    text, back = quick.locator("#pe-quick-positive"), quick.get_by_text("Bring back unsaved text")
    edit = lambda: (page.evaluate("async path => (await import(path)).openPromptInput(node)", extension + "editor/quick_prompt.js"), quick.wait_for())
    edit()
    assert back.is_hidden()
    text.fill("half an idea")
    quick.locator("> header .pe-button-close").click()
    page.wait_for_selector(".pe-quick-prompt", state="detached")
    edit()
    assert text.input_value() == "my own words"
    back.click()
    assert text.input_value() == "half an idea" and back.is_hidden()
    quick.get_by_text("Save prompt").click()
    assert page.evaluate("node.widgets[0].value") == "half an idea"
    page.wait_for_selector(".pe-quick-prompt", state="detached")
    edit()
    assert back.is_hidden()

print("Undo checks passed: typing steps, shortcuts, text kept after closing, first focus and Edit Prompt.")
