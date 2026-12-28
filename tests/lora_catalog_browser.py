"""Optional Chromium test: LoRA catalog and stacks."""
from editor_page import dismiss_panel, open_editor

with open_editor() as (page, click):
    template = page.locator("textarea").first
    path = "Krea2/Sliders/lighting_v1.safetensors"
    template.fill("sky, <lora-off:Krea2/Style/light.safetensors:-0.7>")
    def browse():
        page.get_by_label("Add LoRA to positive").click()
        dialog = page.locator(".pe-catalog")
        dialog.get_by_text("Golden lamp").first.wait_for()
        return dialog
    page.evaluate("""window.extraModels = Array.from({length:125}, (_, i) =>
        "Other/Sliders/" + "long_path_".repeat(6) + i + (i%2 ? "_v1" : "") + ".safetensors")""")
    catalog = browse()
    cards = catalog.locator("main article")
    catalog.get_by_text("129 LoRAs", exact=True).wait_for()
    assert cards.count() == 60
    catalog.locator("main").evaluate("el => { el.scrollTop = el.scrollHeight; }")
    page.wait_for_function("document.querySelectorAll('.pe-catalog article').length === 120")
    # Folders narrow the grid, and a second click takes a LoRA out and remembers its weight.
    tree = catalog.locator(".pe-lora-tree")
    tree.get_by_title("Krea2/", exact=True).click()
    tree.get_by_title("Krea2/Sliders/", exact=True).click()
    assert cards.count() == 1
    before = template.input_value()
    template.evaluate("(el,tag)=>{el.value+=tag;el.dispatchEvent(new Event('input'))}", ", <lora:lighting_v1:0.65>")
    tree.get_by_title("All LoRAs", exact=True).click()
    card = catalog.get_by_label("Add " + path)
    assert card.get_attribute("aria-pressed") == "true"
    card.click()
    assert template.input_value() == before and card.get_attribute("aria-pressed") == "false"
    card.click()
    assert template.input_value() == before + ", <lora:lighting_v1:0.65>"
    card.click()
    order = catalog.get_by_label("Sort LoRAs")
    order.select_option("used")
    assert "used 3×" in cards.first.inner_text()
    order.select_option("newest")
    assert "MOSS/Style/lighting.safetensors" in cards.first.inner_text()
    order.select_option("name")
    catalog.get_by_label("Show one LoRA per line").click()
    assert cards.first.bounding_box()["height"] < 60
    catalog.get_by_label("Show LoRAs as cards").click()
    about = cards.first.get_by_title("Details", exact=True)
    about.click()
    lookup_panel = catalog.locator(".pe-lora-details")
    lookup_panel.get_by_text("average weight").wait_for()
    lookup_panel.get_by_label("LoRA notes").fill("Not saved yet")
    lookup_panel.get_by_text("Look up", exact=True).click()
    lookup_panel.get_by_text("Example notes", exact=True).wait_for()
    assert lookup_panel.get_by_label("LoRA notes").input_value() == "Not saved yet"
    lookup_panel.get_by_role("button", name="Sample 1").click()
    lookup_panel.get_by_text("Thumbnail updated.", exact=True).wait_for()
    lookup_panel.get_by_label("Display name").fill("Custom light")
    lookup_panel.get_by_text("Save", exact=True).click()
    lookup_panel.get_by_text("Saved.", exact=True).wait_for()
    # Escape closes the details first and returns to the card.
    page.keyboard.press("Escape")
    lookup_panel.wait_for(state="detached")
    assert catalog.is_visible() and about.evaluate("el => el === document.activeElement")
    assert cards.first.locator("b").inner_text() == "Custom light"
    pages = catalog.get_by_role("toolbar", name="LoRA window")
    pages.get_by_text("Manage").click()
    catalog.get_by_text("Reload all details", exact=True).click()
    catalog.get_by_text("Up to date. 129 LoRAs found.").wait_for()
    pages.get_by_text("Browse").click()
    cards.first.get_by_title("Details", exact=True).wait_for()
    for width, height in [(1000, 680), (440, 550)]:
        page.set_viewport_size({"width":width, "height":height})
        assert cards.evaluate_all("""rows => rows.every(card => {
            const box = card.getBoundingClientRect();
            return ["figure", "b", ".pe-card-icon:last-child"].every(selector => {
                const el = card.querySelector(selector);
                const r = el.getBoundingClientRect();
                return r.height > 0 && r.top >= box.top && r.bottom <= box.bottom &&
                    r.left >= box.left && r.right <= box.right &&
                    (selector !== "b" || el.textContent.trim().length > 0);
            });
        })"""), "LoRA card clipped a preview, name or action"
    cards.last.locator(".pe-lora-card").scroll_into_view_if_needed()
    assert cards.last.locator(".pe-lora-card").is_enabled()
    page.set_viewport_size({"width":1280,"height":720})
    catalog.get_by_label("Model family").select_option("Krea2")
    assert catalog.locator("main article").count() == 2
    catalog.get_by_label("Search LoRA catalog").fill("lit_style sli ada gold")
    assert catalog.locator("main article").count() == 1
    page.wait_for_function("document.querySelector('.pe-catalog img')?.naturalWidth === 120")
    catalog.get_by_label("Favorite " + path).click()
    catalog.locator("button[aria-pressed=true]").wait_for()
    catalog.get_by_label("Add " + path).click()
    pages.get_by_text("Stacks").click()
    catalog.get_by_text("No stacks yet", exact=False).wait_for()
    catalog.get_by_label("Stack name").fill("Lighting")
    catalog.get_by_text("Save current stack").click()
    catalog.get_by_text("Stack saved.").wait_for()
    dismiss_panel(catalog)
    template.fill("portrait")
    count = page.evaluate("catalogCalls")
    catalog = browse()
    assert page.evaluate("catalogCalls") == count
    catalog.get_by_label("Favorites only").click()
    assert catalog.locator("main article").count() == 1
    pages.get_by_text("Stacks").click()
    stack = catalog.locator(".pe-stack-card")
    assert stack.locator("header").inner_text().split("\n") == ["Lighting", "2 LoRAs"]
    assert "off · -0.7" in stack.inner_text() and "0.65" in stack.inner_text()
    template.evaluate("el => { el.value = 'fog, <lora:z:1>, cat, <lora:y:1>'; }")
    catalog.get_by_label("Replace Lighting").click()
    assert template.input_value() == "fog, <lora-off:Krea2/Style/light.safetensors:-0.7>, <lora:lighting_v1:0.65>, cat"
    # Without LoRAs to swap, Replace keeps the prompt and adds the stack.
    template.evaluate("el => { el.value = 'fog, cat'; }")
    catalog.get_by_label("Replace Lighting").click()
    assert template.input_value() == "fog, cat, <lora-off:Krea2/Style/light.safetensors:-0.7>, <lora:lighting_v1:0.65>"
    # Add skips a LoRA whose tag is written differently.
    template.evaluate("(el, path) => { el.value = 'fog, <lora:' + path + ':1>'; }", path)
    catalog.get_by_label("Add Lighting").click()
    assert template.input_value() == f"fog, <lora:{path}:1>, <lora-off:Krea2/Style/light.safetensors:-0.7>"
    catalog.get_by_label("Add Lighting").click()
    catalog.get_by_text("These LoRAs are already in the template.").wait_for()
    catalog.get_by_label("Stack name").fill("Lighting")
    catalog.get_by_text("Save current stack").click()
    page.locator(".pe-prompt-dialog").get_by_text("Cancel", exact=True).click()
    catalog.get_by_label("Rename Lighting").click()
    catalog.get_by_label("New name for Lighting").fill("Evening")
    page.keyboard.press("Enter")
    catalog.get_by_label("Delete Evening").click()
    page.locator(".pe-prompt-dialog").get_by_role("button", name="Delete", exact=True).click()
    catalog.get_by_text("No stacks yet", exact=False).wait_for()
    template.evaluate("el => { el.value = 'portrait'; }")
    catalog.get_by_label("Stack name").fill("Empty")
    dismiss_panel(catalog)
    # Save as stack opens on the Stacks page, ready for a name.
    template.fill(f"portrait, <lora-off:Krea2/Style/light.safetensors:-0.7>, <lora:lighting_v1:0.65>")
    page.get_by_label("More LoRA actions").click()
    page.get_by_text("Save as stack").click()
    assert catalog.get_by_label("Stack name").evaluate("el => el === document.activeElement")
    dismiss_panel(catalog)
    assert template.input_value() == f"portrait, <lora-off:Krea2/Style/light.safetensors:-0.7>, <lora:lighting_v1:0.65>"
    template.fill("sky, <lora:z:1>, cat, <lora:a:0.7>")
    more = page.get_by_label("More LoRA actions")
    more.click()
    page.get_by_text("Sort LoRAs A–Z").click()
    assert template.input_value() == "sky, <lora:a:0.7>, cat, <lora:z:1>"
    page.get_by_role("button", name="Remove a", exact=True).click()
    assert template.input_value() == "sky, cat, <lora:z:1>"
    # Two folders hold a lighting.safetensors, so that path stays.
    template.fill(f"<lora:MOSS/Style/lighting.safetensors:1>, <lora:{path}:0.5>")
    more.click()
    page.get_by_text("Strip paths").click()
    page.get_by_text("Kept 1 folder.", exact=False).wait_for()
    assert template.input_value() == "<lora:MOSS/Style/lighting.safetensors:1>, <lora:lighting_v1.safetensors:0.5>"
    template.fill("<lora:style:1> (cat:1.3)\n# note")
    assert page.locator(".pe-code").first.locator(".pe-token-1").count() == 1
    assert page.locator(".pe-token-0").count() == 1
    assert page.locator('[data-action=lock]').is_disabled()
    click("save")
    assert page.evaluate('node.widgets[0].value.startsWith("<lora:") && !node.widgets[4].value')
    page.wait_for_selector("dialog", state="detached")
    print("LoRA catalog and stacks checks passed")
