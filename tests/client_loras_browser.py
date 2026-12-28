"""Optional Chromium regression for the LoRA list on an Envyous Client."""
from playwright.sync_api import expect, sync_playwright
from browser import extension, launch, serve_extension

with sync_playwright() as pw:
    browser = launch(pw)
    page = browser.new_page(viewport={"width":900,"height":700})
    page.set_default_timeout(5000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    serve_extension(page)
    page.route("http://local.test/", lambda route: route.fulfill(content_type="text/html", body='<main style="width:380px;margin-top:300px"></main>'))
    page.goto("http://local.test/")
    page.evaluate("""async url => {
        window.app = {ui:{settings:{getSettingValue() {}}}, canvas:{}};
        window.api = {fetchApi:async () => Response.json([]), apiURL:path => path};
        const {setupClientLoras} = await import(url + "director/client_loras.js");
        const template = {name:"template", value:"rain", callback(value) { this.value = value; }};
        window.node = {
            properties:{}, size:[400, 300], widgets:[{name:"name"}, template, {name:"seed_mode"}],
            computeSize() { return [210, 200 + this.widgets[2].options.getMinHeight()]; },
            setSize(size) { this.size = size; },
            configure() {},
            addDOMWidget(name, type, element, options) {
                document.querySelector("main").append(element);
                const field = {name, type, element, options};
                this.widgets.push(field);
                return field;
            },
        };
        window.LiteGraph = {vueNodesMode:true};
        setupClientLoras(node);
        window.say = text => template.callback(text);
        window.text = () => template.value;
    }""", extension)
    box = page.locator(".pe-node-loras")
    # It sits under the text and is not saved, so older workflows keep their values.
    assert page.evaluate("node.widgets.map(w => w.name)") == ["name", "template", "Client LoRAs", "seed_mode"]
    assert page.evaluate("node.widgets[2].serialize") is False
    expect(box).to_contain_text("LoRAs · none yet")
    expect(box.get_by_role("button", name="Add LoRA")).to_be_visible()

    # Text typed on the node reaches the list, which starts closed.
    page.evaluate("say('rain, <lora:weather/storm:0.8>, night, <lora:lamp:1.2>')")
    expect(box).to_contain_text("LoRAs · 2 of 2 on")
    rows = box.locator(".pe-lora-item")
    expect(rows.first).to_be_hidden()

    # It opens upward: the bar stays in place and the node keeps its size.
    bar = box.locator(".pe-lora-toolbar")
    place, size = bar.bounding_box(), page.evaluate("node.size")
    box.get_by_role("button", name="Show the LoRA list").click()
    expect(rows).to_have_count(2)
    # Wait for the slide to end.
    page.wait_for_function("document.getAnimations().length === 0")
    assert abs(bar.bounding_box()["y"] - place["y"]) < 1
    assert rows.last.bounding_box()["y"] < place["y"]

    # Changing a LoRA redraws the list without sliding it again.
    box.get_by_role("switch", name="Use lamp").click()
    assert page.evaluate("document.querySelectorAll('.pe-lora-fold').length === 1 && !document.querySelector('.pe-lora-fold').getAnimations().length")
    box.get_by_role("switch", name="Use lamp").click()
    assert page.evaluate("node.size") == size

    # Edits change only the tags.
    box.get_by_role("switch", name="Use lamp").click()
    box.get_by_label("Weight weather/storm", exact=True).fill("0.5")
    box.get_by_label("Weight weather/storm", exact=True).press("Enter")
    assert page.evaluate("text()") == "rain, <lora:weather/storm:0.5>, night, <lora-off:lamp:1.2>"
    expect(box).to_contain_text("LoRAs · 1 of 2 on")

    # Strip shortens the tags, and is off when no folder is left.
    strip = box.get_by_role("button", name="Strip paths")
    strip.click()
    page.wait_for_function("text() === 'rain, <lora:storm:0.5>, night, <lora-off:lamp:1.2>'")
    expect(strip).to_be_disabled()
    box.get_by_role("button", name="Hide the LoRA list").click()
    expect(rows.first).to_be_hidden()
    assert not errors, errors
    browser.close()
print("Client LoRA list checks passed")
