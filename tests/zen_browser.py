"""Optional Chromium test: Selection toolbar and Zen."""
import base64
from playwright.sync_api import expect
from editor_page import dismiss_panel, open_editor

with open_editor() as (page, _):
    template = page.locator("textarea").first
    template.fill("two portrait")
    page.evaluate("""localStorage.setItem("PromptEnvy.Rewrite.model", JSON.stringify({
        provider:"ollama",model:"one",label:"one"}))""")
    template.evaluate("el=>{el.focus();el.setSelectionRange(4,12)}")
    toolbar = page.locator(".pe-rewrite:visible")
    zen = toolbar.locator(".pe-zen-body")
    final = zen.get_by_label("Final result", exact=True)
    def action(name): return zen.locator(".pe-zen-actions").get_by_role("button", name=name, exact=True)
    def generated(): return "scene " + str(page.evaluate("localCalls.at(-1).sampling.seed"))
    toolbar.get_by_label("Instruction preset").select_option("Rewrite")
    toolbar.get_by_role("button", name="Launch", exact=True).click()
    action("Regenerate").click()
    expect(action("Replace")).to_be_enabled()
    assert page.evaluate("localCalls.at(-1).prompt === 'portrait' && !('before' in localCalls.at(-1)) && !('after' in localCalls.at(-1))")
    action("Replace").click()
    assert template.input_value() == "two " + generated()
    template.press("Control+z")
    assert template.input_value() == "two portrait"
    template.evaluate("el=>el.setSelectionRange(0,3)")
    toolbar.get_by_role("button", name="Open Zen", exact=True).click()
    zen.get_by_label("Custom instructions").fill("Use natural lighting")
    page.once("dialog", lambda prompt: prompt.accept("Lighting"))
    zen.get_by_role("button", name="Save preset", exact=True).click()
    action("Generate").click()
    action("Append").click()
    assert page.evaluate("localCalls.at(-1).instructions === 'Use natural lighting'")
    assert template.input_value() == f"two, {generated()} portrait"
    template.fill("two, one portrait portrait")
    template.evaluate("el=>{el.focus();el.setSelectionRange(0,3)}")
    toolbar.get_by_role("button", name="Open Zen", exact=True).click()
    assert zen.get_by_label("Selected text").input_value() == "two"
    grip = toolbar.locator(".pe-zen-grip")
    box = grip.bounding_box()
    page.mouse.move(box["x"]+30,box["y"]+12)
    page.mouse.down()
    page.mouse.move(box["x"]+100,box["y"]+12,steps=5)
    page.mouse.up()
    assert grip.bounding_box()["x"] > box["x"] + 50
    toolbar.evaluate("el => Object.assign(el.style, {width:'690px',height:'480px'})")
    toolbar.get_by_role("button", name="Compact", exact=True).click()
    assert toolbar.bounding_box()["width"] < 500
    toolbar.get_by_role("button", name="Open Zen", exact=True).click()
    assert toolbar.bounding_box()["width"] == 690 and toolbar.bounding_box()["height"] == 480
    toolbar.get_by_role("button", name="Close Zen", exact=True).click()
    template.evaluate("el=>{el.focus();el.setSelectionRange(0,0);el.setSelectionRange(0,3)}")
    toolbar.get_by_role("button", name="Open Zen", exact=True).click()
    assert toolbar.bounding_box()["width"] == 690 and toolbar.bounding_box()["height"] == 480
    grip.dblclick()
    def move_and_resize(window):
        box = window.bounding_box()
        assert box["x"] > 0 and box["y"] > 0
        page.mouse.move(box["x"] + 50, box["y"] + 24)
        page.mouse.down()
        page.mouse.move(box["x"] + 100, box["y"] + 52)
        page.mouse.up()
        moved = window.bounding_box()
        assert moved["x"] > box["x"] + 40 and moved["y"] > box["y"] + 20
        x, y = moved["x"] + moved["width"] - 10, moved["y"] + moved["height"] - 10
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x - 90, y - 60, steps=5)
        page.mouse.up()
        resized = window.bounding_box()
        assert resized["width"] < moved["width"] - 70 and resized["height"] < moved["height"] - 40
        return resized

    update = zen.get_by_role("button", name="Update preset", exact=True)
    update.click()
    popup = toolbar.locator(".pe-update-preset")
    preset_box = move_and_resize(popup)
    popup.get_by_text("Cancel", exact=True).click()
    popup.wait_for(state="detached")
    assert page.evaluate("!window.updatedPreset")
    update.click()
    assert popup.bounding_box() == preset_box
    popup.get_by_role("button", name="Update preset").click()
    page.wait_for_function("window.updatedPreset?.name === 'Lighting'")
    # Escape closes the question and leaves Zen open.
    zen.get_by_role("button", name="Delete preset", exact=True).click()
    question = page.locator(".pe-prompt-dialog")
    question.get_by_text("Delete preset Lighting?").wait_for()
    assert question.get_by_role("button", name="Delete").evaluate("e => getComputedStyle(e).backgroundColor !== getComputedStyle(e.previousSibling).backgroundColor")
    page.keyboard.press("Escape")
    question.wait_for(state="detached")
    assert update.is_visible()
    choose_model = toolbar.locator(".pe-model-bar > button")
    # What the model is doing sits beside the title. Neither its text nor the chosen model's name moves the star.
    place = """name => {
        document.querySelector(".pe-model-bar > button > span:not(.pe-icon)").textContent = name;
        const {x, width} = document.querySelector(".pe-zen-grip strong").getBoundingClientRect();
        const star = document.querySelector(".pe-model-bar .pe-star").getBoundingClientRect();
        const middle = star.x + star.width / 2;
        return [middle - x - width, star.y + star.height / 2, document.querySelector(".pe-zen-grip").offsetHeight];
    }"""
    chosen = choose_model.inner_text()
    idle = page.evaluate(place, "A")
    assert 0 < idle[0] < 40
    page.evaluate("window.nativeJob = {job:'id',model:'a-model-with-quite-a-long-name.gguf',phase:'Generating',device:'Partial GPU',seconds:128}")
    toolbar.get_by_text("Generating · a-model-with-quite-a-long-name.gguf · Partial GPU · 128s").wait_for()
    assert all(abs(a - b) < 1 for a, b in zip(idle, page.evaluate(place, "Another model with quite a long name")))
    page.evaluate(place, chosen)
    page.evaluate("window.nativeJob = undefined")
    toolbar.locator(".pe-monitor[data-state=idle]").wait_for()
    def model(key): return toolbar.locator(f'.pe-model-row[data-model="{key}"]')
    zen.locator("[data-context]").check()
    zen.get_by_text("Generation settings", exact=True).click()
    zen.get_by_label("Runs", exact=True).fill("2")
    zen.get_by_label("AI seed").fill("123")
    action("Generate").click()
    page.wait_for_function("document.querySelectorAll('.pe-zen-options button').length === 2")
    assert page.evaluate("localCalls.slice(-2).map(c=>c.sampling.seed).join() === '123,124'")
    assert page.evaluate("localCalls.at(-1).include_context && localCalls.at(-1).after === ', one portrait portrait'")
    toolbar.get_by_role("button", name="Debug", exact=True).click()
    debug = page.locator(".pe-model-debug")
    trace = debug.locator("pre").inner_text()
    assert "Seed 123" in trace and "Seed 124" in trace and "Example system" in trace
    resized = move_and_resize(debug)
    dismiss_panel(debug)
    # Debug opens inside Zen, so the workspace and its choices stay.
    def choices_kept():
        assert zen.is_visible()
        assert page.locator(".pe-zen-options button").count() == 2
    choices_kept()
    toolbar.get_by_role("button", name="Debug", exact=True).click()
    assert debug.bounding_box() == resized
    dismiss_panel(debug)
    choices_kept()
    zen.get_by_label("Runs", exact=True).fill("2")
    zen.get_by_label("AI seed").fill("123")
    action("Regenerate").click()
    page.wait_for_function("document.querySelectorAll('.pe-zen-options button').length === 2")
    zen.locator(".pe-zen-options").get_by_text("scene 124", exact=True).hover()
    assert final.input_value() == "scene 124"
    zen.locator(".pe-zen-options").get_by_text("scene 124", exact=True).click()
    zen.locator(".pe-zen-options").get_by_text("scene 123", exact=True).hover()
    assert final.input_value() == "scene 123"
    grip.hover()
    assert final.input_value() == "scene 124"
    zen.get_by_label("Random", exact=True).check()
    action("Regenerate").click()
    page.wait_for_function("document.querySelectorAll('.pe-zen-options button').length === 2 && localCalls.at(-1).sampling.seed !== 124")
    start = int(zen.get_by_label("AI seed").input_value())
    assert start >= 0 and page.evaluate("localCalls.slice(-2).map(c=>c.sampling.seed)") == [start,(start+1)%2147483648]
    zen.get_by_label("AI seed").fill("321")
    zen.get_by_label("Runs", exact=True).fill("4")
    zen.get_by_label("Thinking", exact=True).check()
    zen.get_by_label("Rewrite template", exact=True).select_option("Alternatives")
    action("Generate").click()
    zen.get_by_text("Model thinking").click()
    assert zen.get_by_text("Model notes 0").is_visible()
    assert page.evaluate("localCalls.slice(-4).map(c=>c.sampling.seed).join() === '321,322,323,324'")
    zen.locator(".pe-zen-options").get_by_text("dusk", exact=True).hover()
    assert zen.get_by_label("Final result").input_value() == "dusk"
    assert zen.get_by_text("Model notes 3").is_visible()
    zen.locator(".pe-zen-options").get_by_text("noon", exact=True).click()
    grip.hover()
    assert final.input_value() == "noon"
    assert zen.get_by_text("Model notes 2").is_visible()
    action("Replace").click()
    assert template.input_value() == "noon, one portrait portrait"
    template.fill("")
    page.evaluate("""localStorage.setItem("PromptEnvy.Rewrite.model", JSON.stringify({
        provider:"native",model:"a", label:"Chat · chat.gguf"}))""")
    template.locator("xpath=ancestor::label[1]").get_by_role("button", name="Vision", exact=True).click()
    assert zen.get_by_label("Rewrite template", exact=True).input_value() == "Describe image"
    png = page.evaluate("document.createElement('canvas').toDataURL().split(',')[1]")
    zen.locator("input[type=file]").set_input_files([
        dict(name="test.png", mimeType="image/png", buffer=base64.b64decode(png))] * 2)
    zen.get_by_text("Remove 2").click(timeout=3000)
    zen.get_by_text("Advanced image options", exact=True).click()
    zen.get_by_label("Vision handler").select_option("qwen3")
    zen.get_by_label("Vision backend").select_option("jamepeng")
    zen.get_by_label("Runs", exact=True).fill("1")
    action("Generate").click()
    page.wait_for_function("localCalls.at(-1).images?.length === 1", timeout=3000)
    assert page.evaluate("localCalls.at(-1).vision_handler === 'qwen3' && localCalls.at(-1).vision_backend === 'jamepeng'")
    assert page.evaluate("localCalls.at(-1).prompt === '' && localCalls.at(-1).images[0].startsWith('/9j/')")
    action("Replace").click()
    assert template.input_value().startswith("scene ")
    template.fill("")
    template.locator("xpath=ancestor::label[1]").get_by_role("button", name="Vision", exact=True).click()
    choose_model.click()
    toolbar.get_by_role("group", name="Model family").get_by_role("button", name="All").click()
    model("comfy:old.safetensors").click()
    toolbar.get_by_role("button", name="Done", exact=True).click()
    assert zen.get_by_label("Vision projector").is_hidden()
    assert zen.get_by_label("Vision backend").is_hidden()
    zen.locator("input[type=file]").set_input_files(dict(name="test.png", mimeType="image/png", buffer=base64.b64decode(png)))
    zen.get_by_text("Remove 1").wait_for(timeout=3000)
    action("Generate").click()
    page.wait_for_function("localCalls.at(-1).provider === 'comfy' && localCalls.at(-1).images?.length === 1", timeout=3000)
    assert page.evaluate("!('projector' in localCalls.at(-1)) && localCalls.at(-1).encoder_type === 'krea2'")
    action("Replace").click()
    assert template.input_value().startswith("scene ")
    print("Selection toolbar and Zen checks passed")
