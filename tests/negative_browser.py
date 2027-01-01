"""Optional Chromium test: The Enable negative prompts setting, and several recipes in Pre-preview cleanup."""
from editor_page import connect_events, open_editor

SETTING = "PromptEnvy.Display.NegativePrompts"

with open_editor() as (page, click):
    connect_events(page)
    page.evaluate("""() => {
        app.graph = {_nodes:[node]};
        window.setNegative = async on => {
            allSettings["PromptEnvy.Display.NegativePrompts"].onChange(on);
            prefs["PromptEnvy.Display.NegativePrompts"] = on;
            await new Promise(resolve => setTimeout(resolve));
        };
    }""")
    hidden = "node.widgets.find(field => field.name === 'negative').hidden"
    assert page.evaluate("id => allSettings[id].defaultValue", SETTING) is False
    panel = page.locator(".pe-editor details.pe-prompt").nth(1)
    assert panel.is_visible() and not page.evaluate(hidden)

    # Switching it off hides the prompt everywhere at once, even with text in it. The text is kept.
    page.evaluate("setNegative(false)")
    assert page.evaluate(hidden) and panel.is_hidden()
    assert page.evaluate("node.widgets.find(field => field.name === 'negative').value") == "blur"

    # A connection that carries the negative prompt keeps it in view.
    for output, shown in (("negative", True), ("negative_clean", True), ("adapter", True), ("lora_stack", True), ("positive", False)):
        page.evaluate("name => {node.outputs = [{name, links:[1]}]; return setNegative(false)}", output)
        assert page.evaluate(hidden) is not shown, output
    page.evaluate("node.outputs = []; setNegative(false)")

    page.evaluate("""localStorage.setItem("PromptEnvy.recipes.v1", JSON.stringify([
        ["Swap", JSON.stringify({steps:[{type:"replace", a:"cloud", b:"blue_sky"}]})],
        ["Sky", JSON.stringify({steps:[{type:"underscores"}, {type:"dedupe"}]})]]))""")
    page.get_by_label("positive template").fill("cloud, blue sky")
    click("pre-preview")
    cleanup = page.locator(".pe-pre-preview")
    add = cleanup.get_by_label("Add a recipe to the positive template")
    assert not cleanup.get_by_label("Add a recipe to the negative template").count()
    for label in ("Recipe · Sky", "Recipe · Swap"):
        add.select_option(label=label)
    chips = cleanup.locator(".pe-chip")
    assert chips.all_inner_texts() == ["1 · Recipe · Sky", "2 · Recipe · Swap"]
    chips.last.get_by_title("Move earlier").click()
    assert chips.all_inner_texts() == ["1 · Recipe · Swap", "2 · Recipe · Sky"]
    chips.last.get_by_title("Pause").click()
    assert cleanup.locator(".pe-paused").count() == 1
    chips.last.get_by_title("Resume").click()
    cleanup.get_by_role("button", name="Save settings").click()
    cleanup.wait_for(state="detached")
    saved = page.evaluate("node.properties.promptEnvyPrePreview.positive")
    assert [step["type"] for step in saved["steps"]] == ["replace", "underscores", "dedupe"]
    assert [item["title"] for item in saved["chain"]] == ["Recipe · Swap", "Recipe · Sky"]

    # An older workflow's single recipe becomes the first item. The negative side returns with the setting.
    page.evaluate("""() => {
        node.properties.promptEnvyPrePreview = {positive:{title:"Recipe · Swap", steps:[{type:"replace", a:"cloud", b:"blue_sky"}]}};
        return setNegative(true);
    }""")
    assert panel.is_visible()
    click("pre-preview")
    assert chips.all_inner_texts() == ["1 · Recipe · Swap"]
    assert cleanup.get_by_label("Add a recipe to the negative template").is_visible()
    chips.get_by_title("Remove").click()
    cleanup.get_by_role("button", name="Save settings").click()
    cleanup.wait_for(state="detached")
    assert page.evaluate("node.properties.promptEnvyPrePreview === undefined")
    print("Negative prompt setting and pre-preview recipe checks passed")
