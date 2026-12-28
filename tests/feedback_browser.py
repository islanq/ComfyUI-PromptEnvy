"""How Resolve & Preview shows outdated previews and problems, its shortcuts, and the More menu. Optional."""
from editor_page import dismiss_panel, open_editor

with open_editor() as (page, click):
    page.on("pageerror", lambda error: (_ for _ in ()).throw(error))
    template = page.get_by_label("positive template", exact=True)
    preview = page.get_by_label("positive preview", exact=True)
    outdated = page.locator(".pe-outdated").first
    failed = page.locator(".pe-editor .pe-failed")
    status = page.locator(".pe-editor-status [role=status]")
    ready = lambda: page.wait_for_selector("[data-action=lock]:enabled")
    seed = lambda: page.locator(".pe-editor > header strong + span").text_content()

    # An edit marks both previews outdated. Ctrl+Enter resolves and keeps the cursor in the template.
    assert outdated.is_hidden()
    template.fill("a red fox")
    assert outdated.is_visible() and "Ctrl" in status.text_content()
    page.keyboard.press("Control+Enter")
    ready()
    assert outdated.is_hidden() and preview.input_value() == "a red fox"
    assert page.evaluate("document.activeElement.ariaLabel") == "positive template"
    before = seed()
    page.keyboard.press("Control+Shift+Enter")
    page.wait_for_function("old => document.querySelector('.pe-editor > header strong + span').textContent !== old", arg=before)
    ready()

    # A choice with a missing brace is a problem. The next edit clears the message.
    template.fill("a {red|gray fox")
    click("resolve")
    failed.wait_for()
    assert "no match" in failed.text_content() and page.locator("[data-action=lock]").is_enabled()
    template.fill("a fox")
    assert failed.count() == 0
    click("resolve")
    ready()
    assert failed.count() == 0 and "Lock" in status.text_content()

    # A failed resolve looks the same and leaves the preview outdated.
    page.evaluate("() => { window.realFetch = api.fetchApi; api.fetchApi = async () => ({ok:false, json:() => ({error:'Server said no'})}); }")
    template.fill("a wolf")
    click("resolve")
    failed.wait_for()
    assert "Server said no" in failed.text_content() and outdated.is_visible()
    page.evaluate("() => { api.fetchApi = realFetch; }")
    click("resolve")
    ready()

    # More opens and closes from its button, closes with Escape before the editor does, and opens its tools.
    more, menu = page.locator("[data-action=more]"), page.locator(".pe-editor > .pe-menu")
    more.click()
    assert menu.is_visible()
    more.click()
    assert menu.is_hidden()
    more.press("Enter")
    assert page.evaluate("document.activeElement.dataset.action") == "pairs"
    page.keyboard.press("Escape")
    assert menu.is_hidden() and page.locator(".pe-editor").is_visible()
    click("transfer")
    dismiss_panel(page.locator(".pe-transfer"))
    assert menu.is_hidden()

    # The tools stay on one row when the editor is narrow.
    page.locator(".pe-editor").evaluate("el => el.style.width = '736px'")
    assert page.locator(".pe-editor .pe-toolbar").bounding_box()["height"] < 45
    page.locator(".pe-editor").evaluate("el => el.style.width = ''")

    # The prompt tools show their names in a wide column and keep them for screen readers in a narrow one.
    label = page.get_by_label("Suggestions for positive").locator(".pe-label")
    page.set_viewport_size({"width":1500, "height":900})
    page.locator(".pe-editor").evaluate("el => el.style.width = '1200px'")
    assert label.is_visible()
    page.locator(".pe-editor").evaluate("el => el.style.width = '800px'")
    assert label.is_hidden() and page.get_by_label("Suggestions for positive").is_visible()

    # Windows with nothing to show say what to do next, and only turn recording on when asked.
    page.locator(".pe-editor").evaluate("el => el.style.width = ''")
    click("stash")
    assert "Add to stash" in page.locator(".pe-stash .pe-empty").text_content()
    dismiss_panel(page.locator(".pe-stash"))
    click("critique")
    assert "No issues found" in page.locator(".pe-critique .pe-empty").text_content()
    dismiss_panel(page.locator(".pe-critique"))
    recording = "prefs['PromptEnvy.History.Record']"
    page.evaluate(recording + " = false")
    page.get_by_label("Suggestions for positive").click()
    empty = page.locator(".pe-recommendations .pe-empty")
    assert "Recording is off" in empty.text_content() and not page.evaluate(recording)
    empty.get_by_role("button", name="Turn on recording").click()
    page.wait_for_function(recording)
    page.locator(".pe-recommendations .pe-empty", has_text="No suggestions yet").wait_for()
    print("Outdated previews, problems, shortcuts, More and empty windows checks passed")
