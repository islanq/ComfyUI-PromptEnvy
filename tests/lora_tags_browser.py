"""Optional Chromium test: LoRA tags, details and weights."""
from editor_page import dismiss_panel, open_editor

with open_editor() as (page, click):
    out = page.locator("textarea").nth(1)
    template = page.locator("textarea").first
    template.fill("portrait, <lora:lighting")
    matches = page.locator(".pe-lora-search .pe-suggestions button")
    matches.first.wait_for()
    assert matches.count() == 3
    template.fill("portrait, <lora:sli sdx light")
    page.wait_for_function("document.querySelectorAll('.pe-lora-search .pe-suggestions button').length === 1")
    assert matches.first.inner_text() == r"SDXL\Sliders\lighting.safetensors"
    # Completing the name of a pasted tag keeps its weight and what follows it.
    found = r"SDXL\Sliders\lighting.safetensors"
    for before, after in (("<lora:sli sdx ligx|:1.11>", ":1.11>"), ("<lora:sdxl ligx|old_name:1.11> , cat", ":1.11> , cat"),
            ("<lora:sli sdx ligx|:0.7:0.4>, dog", ":0.7:0.4>, dog"), ("<lora:sli sdx ligx|:1.11", ":1.11>, "),
            ("<lora:sli sdx ligx|>", ":1.0>"), ("<lora:sli sdx ligx|, (dog:1.2)", ":1.0>, (dog:1.2)"),
            ("<lora-off:sli sdx ligx|:0.3>", ":0.3>")):
        template.fill(before.replace("|", ""))
        template.evaluate("(el,at)=>el.setSelectionRange(at,at)", before.index("|"))
        template.press("Backspace")
        page.wait_for_function("document.querySelectorAll('.pe-lora-search .pe-suggestions button').length === 1")
        template.press("Tab")
        assert template.input_value() == before[:before.index(":") + 1] + found + after
    template.evaluate("el=>el.setSelectionRange(16,16)")
    template.dispatch_event("click")
    assert not matches.count()
    template.fill("portrait, <lora:LiGhT sli KREA")
    page.wait_for_function("document.querySelectorAll('.pe-lora-search .pe-suggestions button').length === 1")
    template.press("Tab")
    path = "Krea2/Sliders/lighting_v1.safetensors"
    assert template.input_value() == f"portrait, <lora:{path}:1.0>, "
    page.get_by_role("button", name="+ lit_style", exact=True).click()
    assert template.input_value().endswith(">, lit_style, ")
    # The name under the prompt opens the LoRA window with its details beside the grid.
    info = page.get_by_label("LoRA info " + path)
    info.click()
    details = page.locator(".pe-catalog .pe-lora-details")
    details.get_by_text("Trigger words", exact=True).wait_for()
    assert "Krea2" in details.inner_text()
    assert details.locator("section > b").all_inner_texts()[:3] == ["Trigger words", "Usual weight", "Your stats"]
    assert details.get_by_role("button", name="✓ lit_style").is_disabled()
    stats = details.locator(".pe-lora-stats")
    assert "0.72\naverage weight" in stats.inner_text() and "0.4 to 1" in stats.inner_text()
    assert "krea2_turbo 88%" in stats.inner_text()
    details.get_by_role("button", name="Use 0.75").click()
    assert f"<lora:{path}:0.75>, lit_style" in template.input_value()
    assert details.get_by_role("button", name="✓ Using 0.75").is_disabled()
    details.get_by_label("LoRA notes").fill("Best at dusk")
    details.get_by_label("Personal triggers").fill("sunbeams")
    details.get_by_text("Save", exact=True).click()
    details.get_by_text("Saved.", exact=True).wait_for()
    assert page.evaluate("lookupCalls.at(-1).personal_notes") == "Best at dusk"
    details.get_by_role("button", name="+ sunbeams").click()
    assert ":0.75>, sunbeams, lit_style" in template.input_value()
    assert details.get_by_role("button", name="Potential mismatch").is_disabled()
    details.get_by_role("button", name="+ light · -0.5").click()
    assert "<lora:Krea2/Style/light.safetensors:-0.5>" in template.input_value()
    details.get_by_text("Remove", exact=True).click()
    assert path not in template.input_value() and details.get_by_role("button", name="Add at 0.75").is_enabled()
    page.keyboard.press("Escape")
    page.locator(".pe-catalog").wait_for(state="detached")
    template.fill(f"portrait, <lora:{path}:1.0>, ")
    page.get_by_label("Add LoRA to positive").click()
    search = page.get_by_label("Search LoRA catalog")
    assert search.evaluate("el => el === document.activeElement")
    pages = page.locator(".pe-catalog").get_by_role("toolbar", name="LoRA window")
    pages.get_by_text("Manage").click()
    assert search.is_hidden()
    folders = page.locator(".pe-lora-manage")
    folders.get_by_text("1. /comfy/models/loras · Available").wait_for()
    folders.get_by_text("2. /extra · Missing").wait_for()
    folders.get_by_label("Additional LoRA folders").fill("relative")
    folders.get_by_text("Download lora_paths.txt").click()
    assert "absolute paths" in folders.inner_text()
    folders.get_by_label("Additional LoRA folders").fill("D:/LoRA collection\n/mnt/extra")
    with page.expect_download() as paths:
        folders.get_by_text("Download lora_paths.txt").click()
    assert paths.value.path().read_text().splitlines() == ["D:/LoRA collection", "/mnt/extra"]
    folders.get_by_text("Check for new files", exact=True).click()
    page.get_by_text("Up to date. 4 LoRAs found.").wait_for()
    pages.get_by_text("Browse").click()
    search.fill("moss light")
    page.get_by_label("Add MOSS/Style/lighting.safetensors").click()
    dismiss_panel(page.locator(".pe-catalog"))
    assert template.input_value() == f"portrait, <lora:{path}:1.0>, <lora:MOSS/Style/lighting.safetensors:1.0>"
    fold = page.locator(".pe-lora-toolbar").get_by_title("Hide the LoRA list")
    assert fold.get_attribute("title") == "Hide the LoRA list"
    fold.click()
    page.locator(".pe-lora-row").first.wait_for(state="hidden")
    page.locator(".pe-lora-toolbar").get_by_title("Show the LoRA list").click()
    page.wait_for_function("!document.getAnimations().some(item => item.effect.target.matches('.pe-lora-panel') && item.playState === 'running')")
    slider = page.get_by_label("Weight slider " + path)
    slider.press("ArrowRight")
    page.keyboard.press("ArrowRight")
    weight = page.get_by_label("Weight " + path)
    assert weight.input_value() == "1.1"
    weight.fill("-0.45")
    weight.press("Enter")
    page.get_by_label("Move " + path, exact=True).press("ArrowDown")
    assert template.input_value().endswith(f"<lora:{path}:-0.45>")
    page.keyboard.press("ArrowUp")
    grip, last = (page.get_by_label("Move " + name, exact=True).bounding_box() for name in (path, "MOSS/Style/lighting.safetensors"))
    page.mouse.move(grip["x"] + 5, grip["y"] + 8)
    page.mouse.down()
    page.mouse.move(last["x"] + 5, last["y"] + 8, steps=5)
    page.mouse.up()
    assert template.input_value().endswith(f"<lora:{path}:-0.45>")
    page.get_by_label("Use " + path).click()
    assert page.get_by_label("Use " + path).get_attribute("aria-checked") == "false"
    click("resolve")
    page.wait_for_selector('[data-action=lock]:enabled')
    assert out.input_value() == "portrait, <lora:MOSS/Style/lighting.safetensors:1.0>"
    click("save")
    page.wait_for_selector("dialog", state="detached")
    page.evaluate("launch()")
    page.wait_for_selector('[data-action=lock]:enabled')
    assert path not in out.input_value()
    page.get_by_label("Use " + path).click()
    assert weight.input_value() == "-0.45"
    print("LoRA tags, details and weights checks passed")
