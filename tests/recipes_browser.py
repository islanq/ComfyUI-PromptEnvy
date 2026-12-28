"""Optional Chromium test: Recipes, cleanup and prompt pairs."""
import json
import re
from editor_page import dismiss_panel, open_editor, package

with open_editor() as (page, click):
    out = page.locator("textarea").nth(1)
    template = page.locator("textarea").first
    def expect_result(text):
        """Wait for the recipe's final text."""
        recipe.get_by_role("button", name="Result", exact=True).hover()
        recipe.locator(".pe-recipe-text[aria-busy=false]").filter(has_text=re.compile("^" + re.escape(text) + "$")).wait_for()

    template.fill("(cat:1.7), mist, blur")
    click("recipe")
    recipe = page.locator(".pe-recipes")
    for kind in ("ban", "weights"):
        recipe.get_by_label("Cleanup step").select_option(kind)
        recipe.get_by_role("button", name="Add step").click()
    recipe.get_by_label("Tags to remove").fill("mist, blur")
    recipe.get_by_label("Always keep").fill("MIST, sky")
    recipe.get_by_label("Target weight").fill("1.2")
    expect_result("(cat:1.2), mist")
    # Pointing at a step shows its text with that step's changes marked.
    cards, text = recipe.locator(".steps article"), recipe.locator(".pe-recipe-text")
    assert cards.locator(".pe-step-number").all_inner_texts() == ["1", "2"]
    assert text.locator("ins").all_inner_texts() == ["1.2"] and not text.locator("del").count()
    cards.first.hover()
    recipe.get_by_text("After step 1 · Remove tags · 1 change", exact=True).wait_for()
    assert text.locator("del").all_inner_texts() == [", blur"] and "1.7" in text.inner_text()
    recipe.get_by_role("button", name="Step 2, Normalize weights, 1 change").hover()
    assert text.locator("del").all_inner_texts() == ["1.7"] and text.locator("ins").all_inner_texts() == ["1.2"]
    # The step stays on show while the pointer is over the text, and typing in a rule shows its step.
    text.hover()
    assert "After step 2" in recipe.inner_text()
    recipe.get_by_label("Tags to remove").fill("mist, blur, dog")
    recipe.get_by_text("After step 1 · Remove tags · 1 change", exact=True).wait_for()
    recipe.get_by_role("button", name="Before", exact=True).hover()
    assert text.inner_text() == "(cat:1.7), mist, blur"
    recipe.get_by_label("Target weight").fill("high")
    recipe.get_by_text("Step 2 (weights)", exact=False).wait_for()
    dismiss_panel(recipe)
    recipe.wait_for(state="detached")
    template.fill("blue_sky, blue_sky, cloud")
    click("recipe")
    recipe = page.locator(".pe-recipes")
    recipe.get_by_label("Cleanup step").select_option("dedupe")
    recipe.get_by_role("button", name="Add step").click()
    recipe.get_by_label("Cleanup step").select_option("underscores")
    recipe.get_by_role("button", name="Add step").click()
    expect_result("blue sky, cloud")
    recipe.get_by_title("Move up").last.click()
    assert "Underscores" in recipe.locator(".steps article").first.inner_text()
    cards = recipe.locator(".steps article")
    cards.first.drag_to(cards.last)
    assert "duplicate" in cards.first.inner_text()
    cards.last.locator("input").uncheck()
    expect_result("blue_sky, cloud")
    assert "Off" in cards.last.inner_text()
    cards.last.locator("input").check()
    expect_result("blue sky, cloud")
    recipe.get_by_label("Recipe name").fill("Sky")
    recipe.get_by_role("button", name="Save", exact=True).click()
    with page.expect_download() as exported:
        recipe.get_by_role("button", name="Export JSON").click()
    recipe.locator("input[type=file]").set_input_files(exported.value.path())
    expect_result("blue sky, cloud")
    assert not recipe.get_by_role("button", name="Apply recipe").count()
    recipe.get_by_role("button", name="New recipe").click()
    recipe.get_by_label("Cleanup step").select_option("replace")
    recipe.get_by_role("button", name="Add step").click()
    recipe.get_by_label("Find", exact=True).fill("cloud")
    recipe.get_by_label("Replace with").fill("blue_sky")
    recipe.get_by_label("Recipe name").fill("Swap")
    recipe.get_by_role("button", name="Save", exact=True).click()
    recipe.get_by_role("button", name="New bundle").click()
    for label in ["Swap", "Sky"]:
        recipe.get_by_label("Bundle recipe").select_option(label)
        recipe.get_by_role("button", name="Add recipe").click()
    expect_result("blue sky")
    # Steps inside a bundle are numbered under their card.
    inner = recipe.get_by_role("button", name="2.1 Remove duplicate tags")
    inner.hover()
    recipe.get_by_text("After step 2.1 · Remove duplicate tags · 1 change", exact=True).wait_for()
    assert inner.get_attribute("aria-pressed") == "true"
    recipe.get_by_title("Move up").last.click()
    # Pointing at a step before the preview has updated still shows that step.
    recipe.get_by_role("button", name="1.2 Underscores to spaces").hover()
    recipe.get_by_text("After step 1.2 · Underscores to spaces", exact=False).wait_for()
    expect_result("blue sky, blue_sky")
    recipe.get_by_title("Move down").first.click()
    assert recipe.get_by_label("Dry run sample").input_value() == "positive"
    recipe.get_by_placeholder("Bundle name").fill("Bundle draft")
    recipe.get_by_role("button", name="Save", exact=True).click()
    page.once("dialog", lambda d: d.accept("Swap then clean"))
    recipe.get_by_role("button", name="Rename").click()
    assert recipe.get_by_label("Bundle name").input_value() == "Swap then clean"
    recipe.get_by_label("Saved recipes").select_option("Swap")
    page.once("dialog", lambda d: d.accept("Replace"))
    recipe.get_by_role("button", name="Rename").click()
    recipe.get_by_label("Saved recipes").select_option("Swap then clean")
    assert "Replace" in recipe.locator(".steps article").first.inner_text()
    recipe.get_by_role("button", name="Duplicate", exact=True).click()
    recipe.get_by_role("button", name="Delete", exact=True).click()
    page.locator(".pe-prompt-dialog").get_by_text("Delete saved item Swap then clean copy?").wait_for()
    page.locator(".pe-prompt-dialog").get_by_role("button", name="Cancel", exact=True).click()
    assert recipe.get_by_label("Saved recipes").input_value() == "Swap then clean copy"
    recipe.get_by_role("button", name="Delete", exact=True).click()
    page.locator(".pe-prompt-dialog").get_by_role("button", name="Delete", exact=True).click()
    recipe.locator("option", has_text="Swap then clean copy").wait_for(state="detached")
    dismiss_panel(recipe)
    recipe.wait_for(state="detached")
    assert page.locator('[data-action="cleanup"]').is_hidden()
    assert page.get_by_label("positive cleanup").input_value() == ""
    page.locator("summary").first.click()
    page.get_by_label("positive cleanup").select_option(label="Bundle · Swap then clean")
    page.wait_for_selector('[data-action=lock]:enabled')
    assert out.input_value() == "blue sky"
    page.get_by_label("Apply cleanup", exact=True).uncheck()
    page.wait_for_selector('[data-action=lock]:enabled')
    assert out.input_value() != "blue sky"
    page.get_by_label("Apply cleanup", exact=True).check()
    page.wait_for_selector('[data-action=lock]:enabled')
    assert out.input_value() == "blue sky"
    assert page.get_by_label("negative cleanup").input_value() == ""
    assert not page.locator("details").first.evaluate("el=>el.open")
    page.locator("summary").first.click()
    page.get_by_label("positive cleanup").select_option(label="Recipe · Sky")
    page.wait_for_selector('[data-action=lock]:enabled')
    chips = page.locator("details").first.locator(".pe-chip")
    assert chips.count() == 2
    assert out.input_value() == "blue sky"
    chips.first.get_by_title("Pause Bundle · Swap then clean").click()
    page.wait_for_selector('[data-action=lock]:enabled')
    assert out.input_value() == "blue sky, cloud"
    chips.first.get_by_title("Resume Bundle · Swap then clean").click()
    page.wait_for_selector('[data-action=lock]:enabled')
    assert out.input_value() == "blue sky"
    chips.first.drag_to(chips.last)
    page.wait_for_selector('[data-action=lock]:enabled')
    assert "Recipe · Sky" in chips.first.inner_text()
    assert out.input_value() == "blue sky, blue sky"
    chips.last.get_by_role("button", name="Remove Bundle · Swap then clean").click()
    page.wait_for_selector('[data-action=lock]:enabled')
    assert out.input_value() == "blue sky, cloud"
    click("close")
    page.wait_for_selector("dialog", state="detached")
    page.evaluate("node.inputs=[{link:0}]; launch()")
    assert page.locator('[data-action=resolve]').is_enabled()
    assert page.locator('[data-action=library]').is_enabled()
    page.get_by_label("positive template").fill("{{caption}}, {{@studio}}")
    page.get_by_label("positive cleanup").select_option(label="Bundle · Swap then clean")
    page.get_by_label("positive cleanup").select_option(label="Recipe · Sky")
    page.get_by_label("negative cleanup").select_option(label="Recipe · Replace")
    click("save")
    assert page.evaluate('node.widgets[0].value === "{{caption}}, {{@studio}}"')
    plan = json.loads(page.evaluate("node.properties.promptEnvyRecipe"))
    assert [s["type"] for s in plan["positive"]] == ["replace", "dedupe", "underscores", "dedupe", "underscores"]
    assert [s["type"] for s in plan["negative"]] == ["replace"]
    assert package.PromptEnvy().generate("cloud, blue_sky", "cloud", 4, True, False,
        recipe=json.dumps(plan))[:2] == ("blue sky", "blue_sky")
    page.wait_for_selector("dialog", state="detached")
    page.evaluate("launch()")
    assert page.locator("details").first.locator(".pe-chip").count() == 2
    page.get_by_title("Pause Recipe · Sky").click()
    click("save")
    page.wait_for_selector("dialog", state="detached")
    assert len(json.loads(page.evaluate("node.properties.promptEnvyRecipe"))["positive"]) == 3
    page.evaluate("launch()")
    page.get_by_title("Resume Recipe · Sky").click()
    assert page.locator(".pe-chip.pe-paused").count() == 0
    page.get_by_label("positive cleanup").select_option("off")
    assert not page.locator("details").first.locator(".pe-chip").count()
    assert page.locator("details").last.locator(".pe-chip").count() == 1
    click("pairs")
    pairs = page.locator(".pe-pairs")
    pairs.get_by_label("Pair name").fill("Studio")
    pairs.get_by_text("Save current templates").click()
    with page.expect_download() as export:
        pairs.get_by_role("button", name="Export JSON").click()
    data = json.loads(export.value.path().read_text())
    assert data[0]["positive"] == "{{caption}}, {{@studio}}"
    upload = pairs.locator("input[type=file]")
    def import_pairs(records):
        upload.set_input_files({"name":"pairs.json", "mimeType":"application/json",
                                "buffer":json.dumps(records).encode()})
    other = {"name":"Outdoor", "positive":"forest\n__lighting__", "negative":"rain"}
    import_pairs([other, {"name":"broken"}])
    pairs.get_by_text("Invalid prompt pair file.").wait_for()
    assert pairs.locator("option").count() == 2
    import_pairs(data + [other])
    pairs.get_by_text("Imported 1. Skipped 1 duplicate names.").wait_for()
    assert pairs.get_by_label("Pair negative").input_value() == "rain"
    pairs.get_by_text("Replace both templates").click()
    assert page.get_by_label("positive template").input_value() == other["positive"]
    assert page.get_by_label("negative template").input_value() == "rain"
    assert page.locator("details").last.locator(".pe-chip").count() == 1
    click("pairs")
    pairs.get_by_label("Saved pairs").select_option("Studio")
    pairs.get_by_text("Replace both templates").click()
    assert page.get_by_label("positive template").input_value() == data[0]["positive"]
    click("pairs")
    pairs.get_by_label("Saved pairs").select_option("Studio")
    pairs.get_by_role("button", name="Delete", exact=True).click()
    page.locator(".pe-prompt-dialog").get_by_role("button", name="Delete", exact=True).click()
    pairs.get_by_text("Pair deleted.").wait_for()
    assert "Studio" not in pairs.locator("option").all_inner_texts()
    print("Recipes, cleanup and prompt pairs checks passed")
