"""Optional Chromium test: Local AI."""
from editor_page import open_editor

with open_editor() as (page, _):
    template = page.locator("textarea").first
    template.fill("portrait, ri")
    template.press("Escape")
    ideas = page.locator(".pe-recommendations[open]")
    page.get_by_label("Suggestions for positive").click()
    ideas.get_by_text("Local AI", exact=True).click()
    ai = page.locator(".pe-ai")
    assert ai.get_by_label("AI provider").input_value() == "native"
    ai.get_by_label("Embedding model", exact=True).select_option(index=1)
    assert ai.get_by_label("Embedding model", exact=True).input_value() == "b"
    page.evaluate("window.nativeJob = {job:'test-id',model:'test.gguf',phase:'Loading',device:'CPU',seconds:9}")
    ai.get_by_text("Native AI: test.gguf · Loading · CPU · 9s").wait_for()
    # One star stays in place and changes colour, instead of starting over with each report.
    star = ai.locator(".pe-monitor .pe-star")
    star.evaluate("el => { window.star = el; }")
    color = "getComputedStyle(star).backgroundColor"
    page.emulate_media(reduced_motion="no-preference")
    page.wait_for_timeout(900)
    loading = page.evaluate(color)
    page.evaluate("window.nativeJob = {job:'test-id',model:'test.gguf',phase:'Generating',device:'CPU',seconds:12}")
    ai.locator(".pe-monitor[data-state=generating]").wait_for()
    page.wait_for_timeout(900)
    assert page.evaluate("star.isConnected && getComputedStyle(star).animationName") == "pe-working"
    assert page.evaluate(color) != loading
    page.emulate_media(reduced_motion="reduce")
    ai.get_by_text("Force eject").click()
    page.wait_for_function("window.ejected === 'test-id'")
    page.evaluate("window.nativeJob = {job:'kept-id',model:'test.gguf',phase:'Loaded',device:'CPU',expires:290}")
    ai.get_by_text("Native AI: test.gguf · Loaded · frees in 5 min").wait_for()
    assert page.evaluate("star.isConnected && getComputedStyle(star).animationName") == "none"
    ai.get_by_role("button", name="Free VRAM", exact=True).click()
    page.wait_for_function("window.ejected === 'kept-id'")
    ai.get_by_label("Chat model", exact=True).select_option(index=1)
    assert ai.get_by_label("Chat model", exact=True).input_value() == "a"
    ai.get_by_label("GGUF device").select_option("Partial GPU")
    ai.get_by_label("Partial GPU layers").fill("12")
    ai.get_by_label("Candidate tags").fill("fog, rain")
    ai.get_by_text("Rank tags").click()
    assert page.evaluate("localCalls.at(-1).layers === 12 && localCalls.at(-1).model === 'b'")
    ai.get_by_label("AI provider").select_option("ollama")
    ai.get_by_text("Discover models", exact=True).click()
    ai.get_by_label("Embedding model", exact=True).select_option("embed")
    ai.get_by_label("Candidate tags").fill("rain, fog")
    ai.get_by_text("Rank tags").click()
    assert ai.get_by_label("Candidate tags").input_value() == "fog, rain"
    ai.get_by_label("Chat model", exact=True).select_option("one")
    ai.get_by_label("Compare model", exact=True).select_option("two")
    ai.get_by_text("Expand prompt").click()
    ai.get_by_text("Replace template").nth(1).wait_for()
    assert template.input_value() == "portrait, ri"
    assert page.evaluate("localCalls.slice(-2).every(c=>c.tags.join() === 'fog,rain')")
    ai.get_by_text("Replace template").nth(1).click()
    assert template.input_value() == "two portrait"
    # The model gets markers instead of a wildcard. A reply that loses one can't replace the template.
    template.fill("fog, __sky__")
    page.get_by_label("Suggestions for positive").click()
    ideas.get_by_text("Local AI", exact=True).click()
    ai.get_by_label("Chat model", exact=True).select_option("a")
    ai.get_by_text("Expand prompt").click()
    ai.get_by_text("This reply lost a wildcard").wait_for()
    assert page.evaluate("localCalls.at(-1).prompt") == "fog, @@PE0@@"
    assert ai.get_by_text("Replace template").count() == 0
    page.evaluate("window.expanded = 'thick fog, @@PE0@@'")
    ai.get_by_text("Expand prompt").click()
    ai.get_by_text("Replace template").click()
    assert template.input_value() == "thick fog, __sky__"
    print("Local AI checks passed")
