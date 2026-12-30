"""Optional Chromium test: Autocomplete, next words and dictionary."""
from editor_page import add_prompt_box, connect_events, open_editor

with open_editor() as (page, click):
    out = page.locator("textarea").nth(1)
    path = "Krea2/Sliders/lighting_v1.safetensors"
    # Load the LoRA list, and learn a word from locking a preview.
    page.locator("textarea").first.fill("<lora:krea sli light")
    page.locator(".pe-suggestions [role=option]").first.wait_for()
    click("resolve")
    page.wait_for_selector('[data-action=lock]:enabled')
    out.fill("edited")
    click("lock")
    page.wait_for_selector("dialog", state="detached")
    page.evaluate("node.widgets[4].value = false")
    add_prompt_box(page)
    page.evaluate("""() => {
        api.fetchApi = () => new Promise(resolve => window.finishLoad = () =>
            resolve({ok:true,json:()=>["lighting","style/night","atmospheric_details_bright"]}));
    }""")
    field = page.locator("textarea")
    field.press_sequentially("__")
    page.get_by_text("Loading wildcards…").wait_for()
    page.evaluate("finishLoad()")
    page.get_by_text("__lighting__").wait_for()
    field.press("ArrowDown")
    field.press("Enter")
    assert page.evaluate('node.widgets[0].value === "__style/night__"')
    field.fill("__lighting__, __at d brigh__")
    field.press("Enter")
    assert field.input_value() == "__lighting__, __atmospheric_details_bright__"
    field.fill("__style/night__")
    field.press_sequentially(", __LIG")
    page.get_by_text("__lighting__").click()
    assert field.input_value() == "__style/night__, __lighting__, "
    field.blur()
    page.evaluate("api.fetchApi = async () => ({ok:false})")
    field.fill("__")
    page.get_by_text("Wildcard list unavailable", exact=False).wait_for()
    field.press("Escape")
    assert not page.locator(".pe-suggestions").count()
    # Ordinary completions work even when wildcard discovery is unavailable.
    menu = page.locator(".pe-suggestions [role=option]")
    field.fill("portrait, so")
    assert menu.first.inner_text() == "soft window light"
    field.press("Tab")
    assert field.input_value() == "portrait, soft window light, "
    field.fill("landscape, so")
    assert menu.first.inner_text() == "soft morning mist"
    field.press("Enter")
    assert field.input_value() == "landscape, so\n"
    field.fill("portrait, soft window light, so")
    assert "soft window light" not in menu.all_inner_texts()
    field.fill("portrait, ")
    field.press("Control+Space")
    assert menu.first.inner_text() == "soft window light"
    field.press("Escape")
    field.fill("<lora:krea sli light")
    assert menu.first.inner_text() == path
    # With reduced motion the list is gone at once, not a moment later.
    assert field.evaluate("""el => {
        el.dispatchEvent(new KeyboardEvent("keydown", {key:"Escape", bubbles:true, cancelable:true}));
        return document.querySelectorAll(".pe-lora-search").length;
    }""") == 0
    for literal in ("{{so", "(so", "# so", "s"):
        field.fill(literal)
        assert not menu.count(), (literal, menu.all_inner_texts())
    field.fill("ed")
    assert menu.first.inner_text() == "edited"  # Learned from Lock preview.
    field.press("Escape")
    page.evaluate("""() => {
        const other = document.createElement("textarea");
        document.body.append(other);
        ext.nodeCreated({...node, addWidget(){}, widgets:[{name:"positive", inputEl:other}]});
    }""")
    page.locator("textarea").last.fill("ed")
    assert not menu.count()
    page.evaluate("launch()")
    negative = page.locator("dialog textarea").nth(2)
    negative.fill("jp")
    assert menu.first.inner_text() == "jpeg artifacts"
    negative.press("Tab")
    assert negative.input_value() == "jpeg artifacts, "
    negative.fill("ed")
    assert not menu.count()
    connect_events(page)
    page.evaluate("window.realApi = api.fetchApi")
    page.evaluate("""() => {
        api.fetchApi = async (url, opts) => url === "/promptenvy/history?texts=1" ? {ok:true, json:() => ({positive:[], negative:[
            "a chair by soft window light from the left, calm", "a lamp in soft window light from the left, warm",
            "a vase near soft window light, film grain"]})} : realApi(url, opts);
        window.dispatchEvent(new Event("promptenvy-history-changed"));
    }""")
    negative.focus()
    negative.fill("a table and soft wi")
    page.locator(".pe-next-word").first.wait_for()
    negative.press("Tab")
    assert negative.input_value() == "a table and soft window "
    guesses = page.locator(".pe-next-word")
    assert guesses.locator("small").first.inner_text() == "3 prompts"
    assert [text.split("\n")[0] for text in guesses.all_inner_texts()] == ["light", "light from the left"]
    negative.press("ArrowUp")
    negative.press("Tab")
    assert negative.input_value() == "a table and soft window light from the left "
    # Punctuation closes up to an accepted word, but only over the space that came with it.
    negative.press_sequentially(", calm")
    assert negative.input_value() == "a table and soft window light from the left, calm"
    for typed, result in ((")", "soft window)"), ("|", "soft window|"), ("x", "soft window x"), (" ,", "soft window  ,")):
        negative.fill("a table and soft wi")
        negative.press("Tab")
        negative.press_sequentially(typed)
        assert negative.input_value() == "a table and " + result, typed
    negative.fill("a table and soft wi")
    negative.press("Tab")
    negative.press("ArrowLeft")
    negative.press("ArrowRight")
    negative.press_sequentially(",")
    assert negative.input_value() == "a table and soft window ,", "Moving away keeps the space"
    negative.fill("a table and soft wi")
    negative.press("Tab")
    negative.evaluate("el => {el.value = 'x'.repeat(el.value.length); el.setSelectionRange(el.value.length, el.value.length)}")
    negative.press_sequentially(",")
    assert negative.input_value() == "x" * len("a table and soft window ") + ",", "Only a space is removed"
    negative.fill("typed by hand ")
    negative.press_sequentially(",")
    assert negative.input_value() == "typed by hand ,"
    negative.fill("a table and soft wi here")
    negative.evaluate("el => {el.setSelectionRange(19,19); el.dispatchEvent(new Event('input'))}")
    negative.press("Tab")
    assert negative.input_value() == "a table and soft window here"
    assert negative.evaluate("el => el.selectionStart") == len("a table and soft window ")
    negative.fill("sof")
    assert negative.evaluate("() => !document.querySelector('.pe-suggestions').firstChild.matches('.pe-next-word')"), "Tags come first"
    assert page.locator(".pe-suggestions [role=option]").count() == 6
    assert guesses.last.inner_text().startswith("soft window light")
    negative.fill("```soft wi")
    assert not page.locator(".pe-next-word").count()
    page.evaluate('prefs["PromptEnvy.Autocomplete.NextWords"] = false')
    negative.fill("a table and soft wi")
    assert not page.locator(".pe-next-word").count()
    page.evaluate('prefs["PromptEnvy.Autocomplete.NextWords"] = true')
    page.evaluate("""() => {
        api.fetchApi = async (url, opts) => url === "/promptenvy/history?texts=1" ?
            {ok:true, json:() => ({positive:[], negative:[]})} : realApi(url, opts);
        window.dispatchEvent(new Event("promptenvy-history-changed"));
    }""")
    negative.fill("long ha")
    page.get_by_text("long_hair", exact=True).wait_for()
    negative.press("Tab")
    assert negative.input_value() == "long_hair, "
    negative.fill("long_hair, long_ha")
    assert "long_hair" not in menu.all_inner_texts()
    page.evaluate("setting.onChange('https://custom.test/tags.txt')")
    negative.fill("zebra_")
    page.get_by_text("zebra_stripes", exact=True).wait_for()
    assert menu.first.inner_text() == "zebra_stripes"
    assert page.evaluate("lastFetch") == ["https://custom.test/tags.txt", "omit"]
    negative.fill("long ha")
    assert "long_hair" not in menu.all_inner_texts()
    page.evaluate("setting.onChange('https://invalid.test')")
    page.get_by_text("long_hair", exact=True).wait_for()
    page.evaluate("""() => new Promise(resolve => {
        document.addEventListener("promptenvy-dictionary", () => resolve(), {once:true});
        setting.onChange("");
    })""")
    page.evaluate('prefs["PromptEnvy.Autocomplete.MaxSuggestions"] = 2; prefs["PromptEnvy.Autocomplete.RemoveUnderscores"] = true')
    negative.fill("lo")
    assert menu.count() == 2
    page.evaluate('prefs["PromptEnvy.Autocomplete.MaxSuggestions"] = 15')
    negative.fill("bl")
    assert menu.count() == 15
    negative.fill("long ha, portrait")
    negative.evaluate("el => {el.setSelectionRange(7,7); el.dispatchEvent(new Event('input'))}")
    page.get_by_text("long hair", exact=True).click()
    assert negative.input_value() == "long hair, portrait"
    assert negative.evaluate("el => el.selectionStart") == len("long hair, ")
    negative.fill("long_ha")
    negative.press("Tab")
    assert negative.input_value() == "long hair, "
    click("dictionary")
    page.get_by_label("Search bundled tags").fill("long ha")
    page.locator(".pe-picks").get_by_text("long hair", exact=True).click()
    custom = page.locator("#pe-words")
    assert custom.input_value() == "long_hair"
    custom.fill("long_hair\nlong hair\nlofty_studio\nMy_Custom_Phrase")
    page.get_by_text("Save dictionary", exact=True).click()
    page.wait_for_selector("#pe-words", state="detached")
    assert page.evaluate("prefs['PromptEnvy.Autocomplete.PersonalWords']") == "long_hair, lofty_studio, My_Custom_Phrase"
    negative.fill("lo")
    assert menu.all_inner_texts()[:2] == ["long hair", "lofty studio"]
    assert menu.all_inner_texts().count("long hair") == 1
    negative.fill("my cu")
    assert menu.first.inner_text() == "My Custom Phrase"
    negative.press("Tab")
    assert negative.input_value() == "My Custom Phrase, "
    page.evaluate('prefs["PromptEnvy.Autocomplete.RemoveUnderscores"] = false')
    negative.fill("my_cu")
    assert menu.first.inner_text() == "My_Custom_Phrase"
    negative.press("Tab")
    assert negative.input_value() == "My_Custom_Phrase, "
    click("dictionary")
    assert "lofty_studio" in custom.input_value()
    custom.fill("")
    page.get_by_text("Save dictionary", exact=True).click()
    page.wait_for_selector("#pe-words", state="detached")
    negative.fill("lo")
    assert "lofty_studio" not in menu.all_inner_texts()
    page.evaluate("document.querySelector('dialog').close()")
    page.wait_for_selector("dialog", state="detached")
    print("Autocomplete, next words and dictionary checks passed")
