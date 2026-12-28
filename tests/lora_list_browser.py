"""Optional Chromium regression for the LoRA list under a prompt box on the node, outside any window."""
from playwright.sync_api import expect, sync_playwright
from browser import extension, launch, serve_extension

with sync_playwright() as pw:
    browser = launch(pw)
    page = browser.new_page(viewport={"width":900,"height":600})
    page.set_default_timeout(5000)
    serve_extension(page)
    page.route("http://local.test/", lambda route: route.fulfill(content_type="text/html",
        body='<body style="background:#3a5a8a"><textarea aria-label="Prompt" rows="8" cols="60"></textarea></body>'))
    page.goto("http://local.test/")
    # No PromptEnvy window has opened, so nothing else has loaded the styles.
    page.evaluate("""async url => {
        const {loraSearch} = await import(url + "lora/lora_search.js");
        const names = ["Krea2/lighting.safetensors", "Krea2/portrait.safetensors"];
        const api = {fetchApi:async () => Response.json(names), apiURL:path => path};
        const field = document.querySelector("textarea");
        const search = loraSearch(field, api, () => 10);
        field.addEventListener("input", () => search(true));
    }""", extension)
    page.get_by_label("Prompt").press_sequentially("<lora:")
    menu = page.locator(".pe-lora-search")
    rows = menu.get_by_role("option")
    expect(rows).to_have_count(2)
    # ComfyUI's theme is missing here, so these are the fallback colors.
    expect(menu).to_have_css("background-color", "rgb(23, 26, 25)")
    expect(menu).to_have_css("color", "rgb(230, 235, 232)")
    expect(rows.first).to_have_css("background-color", "rgb(29, 58, 44)")
    page.keyboard.press("ArrowDown")
    expect(rows.last).to_have_css("background-color", "rgb(29, 58, 44)")
    # The list follows ComfyUI's theme like the windows do.
    page.evaluate("document.documentElement.style.setProperty('--comfy-menu-bg', '#ffffff')")
    expect(menu).to_have_css("background-color", "rgb(255, 255, 255)")
    browser.close()
print("LoRA list checks passed")
