"""Optional Chromium test: Model dashboard."""
import re
from playwright.sync_api import expect
from editor_page import open_editor

with open_editor() as (page, _):
    template = page.locator("textarea").first
    page.evaluate("""localStorage.setItem("PromptEnvy.Rewrite.model", JSON.stringify({
        provider:"ollama",model:"one",label:"one"}))""")
    template.fill("two, one portrait portrait")
    template.evaluate("el=>{el.focus();el.setSelectionRange(0,3)}")
    toolbar = page.locator(".pe-rewrite:visible")
    zen = toolbar.locator(".pe-zen-body")
    toolbar.get_by_role("button", name="Open Zen", exact=True).click()
    choose_model = toolbar.locator(".pe-model-bar > button")
    def model(key): return toolbar.locator(f'.pe-model-row[data-model="{key}"]')
    source = toolbar.get_by_label("Model source", exact=True)
    search = toolbar.get_by_label("Search models", exact=True)
    def rescan():
        toolbar.get_by_role("button", name="Rescan", exact=True).click()
        page.wait_for_function("![...document.querySelectorAll('.pe-model-source button')].some(b => b.disabled)")
    # The list says it is looking, not that there are no models, until the first reply.
    choose_model.evaluate("el => { el.click(); window.firstList = el.closest('.pe-rewrite').querySelector('.pe-model-list').textContent; }")
    assert page.evaluate("firstList") == "Looking for models…"
    assert source.input_value() == "ollama" and search.evaluate("el => el === document.activeElement")
    rescan()
    assert page.evaluate("localCalls.at(-1).refresh")
    source.select_option("host")
    model("comfy:old.safetensors").click()
    assert "old · ComfyUI" in choose_model.inner_text()
    assert model("comfy:old.safetensors").get_attribute("aria-pressed") == "true" and zen.is_hidden()
    details = toolbar.get_by_role("region", name="Model details")
    assert "50 tok/s" in model("comfy:old.safetensors").inner_text() and "Built to read images." in details.inner_text()
    badges = model("comfy:old.safetensors").locator(".pe-model-badge")
    assert [badge.get_attribute("aria-label") or badge.inner_text() for badge in badges.all()] == ["Q4_K_M", "MTP", "Sees images", "Thinking", "Tool calling"]
    assert "315 vision tensors" in details.inner_text()
    assert "Average think time · Medium 6.4 s (stopped at the limit in 1 of 4)" in details.inner_text()
    assert "Average reply · 48 words · 286 characters (5 replies)" in details.inner_text()
    # Each encoder keeps its own type.
    kind = toolbar.get_by_label("Encoder type", exact=True)
    kind.select_option("wan")
    model("comfy:twin.safetensors").click()
    assert kind.input_value() == "krea2"
    kind.select_option("krea2")
    model("comfy:old.safetensors").click()
    assert kind.input_value() == "wan"
    assert page.evaluate("JSON.parse(localStorage['PromptEnvy.Rewrite.comfyModel']).encoder_type") == "wan"
    # The dashboard names the models scripts use, and marks them in the list.
    defaults = toolbar.locator(".pe-model-defaults")
    assert "local.textGen · Not set" in defaults.inner_text() and "local.ggufGen · Chat · chat (the only one)" in defaults.inner_text()
    toolbar.get_by_role("button", name="Use for scripts", exact=True).click()
    defaults.get_by_text("old", exact=True).wait_for()
    marked = [row.get_attribute("data-model") for row in toolbar.locator(".pe-model-row:has(.pe-badge-default)").all()]
    assert "comfy:old.safetensors" in marked and "comfy:twin.safetensors" not in marked
    details.get_by_text("Script default").wait_for()
    kind.select_option("krea2")
    toolbar.get_by_role("button", name="Analytics", exact=True).click()
    analytics = toolbar.get_by_role("region", name="Analytics")
    bar = analytics.get_by_role("button", name="old, 50 tok/s, ComfyUI, 3 runs")
    assert bar.get_attribute("aria-pressed") == "true" and details.is_hidden() and "different lengths" in analytics.inner_text()
    # The charts open with their answer and every family, with the filters one click away.
    headline = analytics.get_by_role("heading", level=3)
    assert headline.inner_text() == "old: 50 tokens per second"
    show_filters = toolbar.get_by_role("button", name=re.compile("^Filter"))
    families = toolbar.get_by_role("group", name="Model family")
    assert families.is_hidden() and toolbar.get_by_role("button", name="Rescan", exact=True).is_hidden() and show_filters.inner_text() == "Filter"
    show_filters.click()
    assert families.get_by_role("button", name=re.compile("^All ")).get_attribute("aria-pressed") == "true"
    families.get_by_role("button", name="Qwen3-VL 1", exact=True).click()
    assert show_filters.inner_text() == "Filter · Qwen3-VL" and show_filters.get_attribute("aria-expanded") == "true"
    # A family you picked stays when the charts are opened again.
    for _ in range(2):
        toolbar.get_by_role("button", name="Analytics", exact=True).click()
    assert show_filters.inner_text() == "Filter · Qwen3-VL"
    families.get_by_role("button", name=re.compile("^All ")).click()
    bar.focus()
    assert "recent 45 tok/s to 55 tok/s" in analytics.locator(".pe-analytics-tip").inner_text()
    analytics.get_by_role("button", name="Think time", exact=True).click()
    analytics.get_by_role("button", name="old, 6.4 s, ComfyUI, 4 runs").wait_for(timeout=3000)
    assert analytics.get_by_label("Level", exact=True).input_value() == "Medium"
    analytics.get_by_role("button", name="Reply length", exact=True).click()
    longest = analytics.get_by_role("button", name="old, 48 words, ComfyUI, 5 runs")
    longest.focus()
    assert "286 characters" in analytics.locator(".pe-analytics-tip").inner_text() and analytics.get_by_label("Level", exact=True).is_hidden()
    analytics.get_by_role("button", name="Loading time", exact=True).click()
    analytics.get_by_role("button", name="old, 2.0 s, ComfyUI, 1 run").wait_for(timeout=3000)
    analytics.get_by_role("button", name="Writing speed", exact=True).click()
    analytics.get_by_role("button", name=re.compile("^Test ")).click()
    analytics.get_by_role("button", name="twin, 64 tok/s, ComfyUI, 1 run").wait_for(timeout=3000)
    # A double-click on a point or bar leaves the charts for that model's details.
    analytics.locator("svg g").last.dblclick()
    assert analytics.is_hidden() and details.is_visible()
    toolbar.get_by_role("button", name="Analytics", exact=True).click()
    analytics.get_by_role("button", name="old, 64 tok/s, ComfyUI, 1 run").dblclick()
    assert analytics.is_hidden() and model("comfy:old.safetensors").get_attribute("aria-pressed") == "true"
    filters = toolbar.get_by_role("group", name="Filter models")
    filters.get_by_label("Sees images").check()
    assert model("comfy:old.safetensors").is_visible() and model("comfy:twin.safetensors").count() == 0
    filters.get_by_label("GGUF").check()
    assert toolbar.get_by_text("No models match.").is_visible()
    filters.get_by_label("ComfyUI").check()
    assert model("comfy:old.safetensors").is_visible()
    for name in ("Sees images", "GGUF", "ComfyUI"):
        filters.get_by_label(name).uncheck()
    toolbar.get_by_role("button", name="Analytics", exact=True).click()
    analytics.get_by_role("button", name="Error rate", exact=True).click()
    analytics.get_by_role("button", name="old, 0%, 0 of 4 replies").wait_for(timeout=3000)
    analytics.get_by_label("Compare by").select_option("Thinking")
    assert analytics.get_by_role("button", name="old · On, 0%, 0 of 1 reply").is_visible()
    # Kept replies start empty, then rank with what was flagged.
    analytics.get_by_role("button", name="Kept", exact=True).click()
    assert analytics.get_by_text("Nothing counted yet. Generate in Zen").is_visible() and analytics.get_by_label("Compare by").is_hidden()
    page.evaluate("""window.outcomes = [["Tries", 10], ["Replies", 12], ["Kept", 7], ["Refused", 1], ["Unchanged", 2]].map(([kind, count]) =>
        ({kind, count, settings:{Instructions:"Cinematic"}})).concat([{kind:"Tries", count:1, settings:{Instructions:"Prompt tags"}}, {kind:"Replies", count:1, settings:{Instructions:"Prompt tags"}}])""")
    source.dispatch_event("change")
    expect(analytics.get_by_role("group", name="Models by replies kept").get_by_role("button")).to_have_count(1)
    assert headline.inner_text() == "old: you kept 7 of 11 generations"
    assert analytics.get_by_role("group", name="Models by replies kept").get_by_role("button").first.get_attribute("aria-label") == "old, 64%, 7 of 11 generations"
    assert analytics.get_by_role("button", name="old, 23%, 3 of 13 replies, Unchanged 2 · Refused 1").is_visible()
    analytics.get_by_label("Compare by").select_option("Instructions")
    assert analytics.get_by_role("button", name="old · Prompt tags, 0%, 0 of 1 generation").is_visible()
    # Prompt tests run on the models shown, then rank them by similarity.
    analytics.get_by_role("button", name="Prompt tests", exact=True).click()
    analytics.get_by_role("button", name="Add examples").click()
    analytics.get_by_label("Tags", exact=True).wait_for()
    analytics.get_by_role("button", name="Add test").click()
    for name, text in (("Name", "Fox"), ("Instructions", "Return only the prompt."), ("Prompt", "fox"), ("Expected result", "a red fox")):
        analytics.locator("form").get_by_label(name, exact=True).fill(text)
    analytics.get_by_role("button", name="Save test").click()
    analytics.get_by_role("button", name="Remove Fox", exact=True).click()
    page.locator(".pe-prompt-dialog").get_by_role("button", name="Cancel").click()
    analytics.get_by_label("Fox", exact=True).uncheck()
    filters.get_by_label("Sees images").check()
    analytics.get_by_label("Temperatures").fill("0, 0.7")
    # Tests can't start while other work runs, and can start again afterwards.
    press = """names => { for (const name of names) [...document.querySelectorAll('.pe-model-picker button')].find(b => b.textContent === name).click(); }"""
    for before, after in (("Unlocked", "Locked"), ("Locked", "Unlocked")):
        page.evaluate(press, [before, "Run 2 replies"])
        toolbar.locator(".pe-model-options button", has_text=re.compile(f"^{after}$")).wait_for(state="attached")
        expect(analytics.get_by_role("button", name="Run 2 replies")).to_be_enabled()
    analytics.get_by_role("button", name="Run 2 replies").click()
    ranked = analytics.get_by_role("group", name="Models by similarity").get_by_role("button")
    expect(ranked).to_have_count(2)
    assert ranked.first.get_attribute("aria-label") == "old, Temperature 0.7 · Thinking Off, similarity 0.90, 1 of 1 tests"
    assert ranked.last.get_attribute("aria-label").endswith("similarity 0.80, 1 of 1 tests, 1 with extra text")
    assert headline.inner_text() == "old: 0.90 similarity to what you expected"
    analytics.locator(".pe-tests details summary").first.click()
    assert "red fox" in analytics.locator(".pe-tests details pre").first.inner_text()
    filters.get_by_label("Sees images").uncheck()
    analytics.get_by_role("button", name="Writing speed", exact=True).click()
    assert page.evaluate("localCalls.filter(c => c.action === 'speed' && c.provider === 'comfy').map(c => c.encoder_type).join()") == "krea2,krea2"
    toolbar.get_by_role("button", name="Analytics", exact=True).click()
    toolbar.get_by_role("button", name="Larger text", exact=True).click()
    assert page.evaluate("document.querySelector('.pe-model-picker').style.zoom") == "1.15"
    toolbar.get_by_role("button", name="Smaller text", exact=True).click()
    details.get_by_role("button", name="Unlocked", exact=True).click()
    details.get_by_role("button", name="Locked", exact=True).wait_for(timeout=3000)
    delete = details.get_by_role("button", name="Delete…", exact=True)
    assert delete.is_disabled()
    details.get_by_role("button", name="Locked", exact=True).click()
    details.get_by_role("button", name="Unlocked", exact=True).wait_for(timeout=3000)
    delete.click()
    question = page.get_by_role("dialog", name="Delete model")
    assert "Recycle Bin" in question.inner_text() and question.get_by_role("button", name="Cancel").evaluate("e => e === document.activeElement")
    page.keyboard.press("Escape")
    assert question.count() == 0 and details.is_visible()
    toolbar.get_by_role("group", name="Model family").get_by_role("button", name="Qwen3-VL 1", exact=True).click()
    assert toolbar.locator(".pe-model-row").count() == 1
    details.get_by_role("button", name="Look up", exact=True).click()
    details.get_by_text("<b>Vivid</b> captions.").wait_for(timeout=3000)
    assert details.get_by_role("link", name="maker/model").get_attribute("href") == "https://huggingface.co/maker/model"
    delete.click()
    question.get_by_role("button", name="Delete", exact=True).click()
    toolbar.get_by_text("moved to the Recycle Bin").wait_for(timeout=3000)
    assert page.evaluate("localCalls.filter(c => c.action === 'delete').map(c => c.model)") == ["old.safetensors"]
    model("comfy:new.safetensors").wait_for(timeout=3000)
    assert model("comfy:old.safetensors").count() == 0 and "Choose a model" in choose_model.inner_text()
    source.select_option("ollama")
    model("ollama:one").wait_for(timeout=3000)
    search.fill("ne o")
    search.press("Enter")
    assert "one · Ollama" in choose_model.inner_text()
    search.press("Escape")
    assert search.is_hidden() and choose_model.evaluate("el => el === document.activeElement")
    print("Model dashboard checks passed")
