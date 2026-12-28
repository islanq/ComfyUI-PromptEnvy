"""Optional Chromium test: Suggestions, Community and personal training."""
from editor_page import dismiss_panel, open_editor

with open_editor() as (page, _):
    template = page.locator("textarea").first
    page.evaluate("""async () => {
        const original = api.fetchApi;
        prefs["PromptEnvy.History.Learning"] = 50;
        api.fetchApi = async () => ({ok:true, json:()=>({entries:[
            {positive:"portrait, soft light", negative:"blur", rating:5, context:{models:["Krea2/base.safetensors"]}},
            {positive:"portrait, weak light", negative:"", rating:1},
        ]})});
        await loadSuggestions();
        api.fetchApi = original;
    }""")
    template.fill("portrait")
    page.get_by_label("Suggestions for positive").click()
    ideas = page.locator(".pe-recommendations[open]")
    ideas.get_by_text("1 run · 1 liked · with portrait", exact=True).wait_for()
    assert not ideas.get_by_text("weak light").count()
    row = ideas.locator(".pe-suggestion").first
    color = "el => getComputedStyle(el).backgroundColor"
    page.mouse.move(0, 0)
    resting = row.evaluate(color)
    row.hover()
    assert row.evaluate(color) != resting, "suggestion does not light up under the pointer"
    page.evaluate('prefs["PromptEnvy.Community.CivitaiKey"]="test-prefill"')
    ideas.get_by_text("Community", exact=True).click()
    community = page.locator(".pe-community")
    collect = community.get_by_role("button", name="Collect prompts")
    collect.wait_for()
    assert page.evaluate("communityRequests.map(r => r.action)") == ["list"], "Opening the window asks Civitai nothing"
    community.get_by_text("Civitai account").click()
    assert community.get_by_label("Civitai API key").input_value() == "test-prefill"
    community.get_by_label("Civitai API key").fill("")
    community.get_by_label("Model family").select_option("Krea2")
    community.get_by_label("Images to search").select_option("1000")
    community.get_by_label("Maximum rating").select_option("R")
    assert page.evaluate('prefs["PromptEnvy.Community.MaximumRating"]') == "R"
    fetched = []
    def picture(route):
        fetched.append(route.request.url)
        route.fulfill(content_type="image/svg+xml", headers={"Access-Control-Allow-Origin":"*"},
                      body='<svg xmlns="http://www.w3.org/2000/svg" width="300" height="400"><rect width="300" height="400" fill="teal"/></svg>')
    page.route("https://image.civitai.com/**", picture)
    assert collect.evaluate("""button => {
        button.click();
        return document.querySelector(".pe-community nav").inert;
    }"""), "The sidebar waits, so Stop stays in reach"
    community.get_by_text("750 prompts from 1,000 images", exact=False).wait_for()
    requests = page.evaluate("communityRequests.filter(r => r.action === 'collect')")
    assert requests[0] == dict(action="collect", family="Krea2", tags=[], rating="R", sort="Most Collected")
    assert requests[1:] == [dict(action="collect", id=7)] * 4
    assert community.get_by_role("button", name="Use for suggestions").is_disabled()
    card = community.locator("article").first
    assert card.locator("a").get_attribute("href") == "https://civitai.com/images/1"
    assert community.locator("article").nth(1).locator("a").get_attribute("href") == "https://civitai.red/images/2"
    assert community.get_by_role("button", name="Show more").is_hidden()
    card.get_by_label("Promote").click()
    community.locator("option", has_text="Promoted · 1").wait_for(state="attached")
    assert card.get_by_label("Promote").get_attribute("aria-pressed") == "true"
    assert page.evaluate("communityRequests.at(-1)") == dict(action="vote", id=7, image=1, vote=1)
    card.get_by_label("Save to vault").click()
    community.get_by_text("Saved to Favorites · 1 prompt.").wait_for()
    assert card.get_by_label("Save to vault").get_attribute("aria-pressed") == "true"
    assert page.evaluate("communityRequests.slice(-2)") == [dict(action="new_vault", name="Favorites"), dict(action="save", id=7, image=1, vault=8, saved=True)]
    card.locator("a").hover()
    zoom = page.locator(".pe-image-zoom")
    zoom.locator('img[src*="/width=1200/"]').wait_for()
    assert zoom.bounding_box()["height"] > card.locator("img").bounding_box()["height"] * 1.5
    with page.expect_download() as download:
        page.keyboard.press("s")
    assert download.value.suggested_filename.startswith("civitai-1.svg")
    assert any("/original=true/" in url for url in fetched), "Saves the original, not the larger copy"
    page.keyboard.press("Escape")
    zoom.wait_for(state="detached")
    assert community.is_visible(), "Escape closes the view, not the window"
    page.mouse.move(1, 1)
    sidebar = community.get_by_role("navigation")
    community.locator("article").nth(1).locator("a").drag_to(sidebar.get_by_role("button", name="Favorites"))
    community.get_by_text("Saved to Favorites · 2 prompts.").wait_for()
    assert community.locator("article").nth(1).get_by_label("Save to vault").get_attribute("aria-pressed") == "true"
    assert page.evaluate("communityRequests.at(-1)") == dict(action="save", id=7, image=2, vault=8, saved=True)
    card.locator("a").drag_to(sidebar.get_by_role("button", name="Krea2 · portrait"))
    assert page.evaluate("communityRequests.at(-1).image") == 2, "Only vaults accept images"
    card.locator("a").drag_to(sidebar.get_by_role("button", name="New vault"))
    community.get_by_label("Vault name").fill("Dropped")
    community.get_by_role("button", name="Create vault").click()
    community.get_by_text("Saved to Dropped.").wait_for()
    assert page.evaluate("communityRequests.find(r => r.vault === 9)") == dict(action="save", id=7, image=1, vault=9, saved=True)
    page.evaluate("communityMade.pop()")
    card.wait_for()
    height = card.locator("a").bounding_box()["height"]
    community.get_by_label("Image size").fill("400")
    assert card.locator("a").bounding_box()["height"] > height * 1.8
    assert page.evaluate("localStorage.getItem('PromptEnvy.Community.ThumbnailSize')") == "400"
    # The page tabs scroll away, then return on scrolling up a little.
    scroller = community.locator(".pe-community-body > div")
    tabs_shown = """() => {
        const tabs = document.querySelector(".pe-community main > .pe-toolbar").getBoundingClientRect();
        return tabs.top >= document.querySelector(".pe-community-body").getBoundingClientRect().top - 1;
    }"""
    # Wait for the page to see this scroll, or the browser can report it and the next one as a single scroll.
    scroller.evaluate("""el => new Promise(seen => {
        el.addEventListener("scroll", seen, {once:true});
        el.scrollTop = el.scrollHeight;
    }).then(() => {})""")
    page.wait_for_function("!(" + tabs_shown + ")()")
    scroller.evaluate("el => { el.scrollTop -= 20; }")
    page.wait_for_function(tabs_shown)
    assert scroller.evaluate("el => el.scrollTop") > 100, "The tabs return without scrolling to the top"
    community.get_by_role("navigation").get_by_role("button", name="Krea2 · portrait").click()
    community.get_by_role("group", name="Also train with").get_by_label("Favorites").check()
    community.get_by_text("Vaults add 1.", exact=False).wait_for()
    community.get_by_role("button", name="Merge collections…").click()
    choices = community.get_by_role("group", name="Collections to merge")
    choices.get_by_label("Favorites").check()
    assert community.get_by_role("button", name="Choose at least two").is_disabled()
    choices.get_by_label("Krea2 · portrait").check()
    community.get_by_role("button", name="Merge 2").click()
    community.get_by_text("Merged. The originals are unchanged.").wait_for()
    assert page.evaluate("communityRequests.find(r => r.action === 'merge')") == dict(action="merge", ids=[8, 7], name="Favorites + Krea2 · portrait")
    community.get_by_role("navigation").get_by_role("button", name="Krea2 · portrait").last.click()
    community.get_by_role("heading", name="Krea2 · portrait", exact=True).wait_for()
    community.get_by_role("button", name="Train embedding").click()
    community.get_by_text("1.6 of 6", exact=True).wait_for()
    community.get_by_text("Yes. It guesses 14% better", exact=False).wait_for()
    community.get_by_text("By 40 creators. The busiest made 6%.").wait_for()
    community.get_by_text("Preview only.", exact=False).wait_for()
    trial = community.get_by_label("Try a phrase or prompt")
    trial.fill("portrait")
    community.get_by_label("Personal to community balance").fill("100")
    community.locator(".pe-insights li", has_text="warm mist").get_by_text("New", exact=True).wait_for()
    community.get_by_text("At 100% community, 2 of 2 suggestions come mostly from the community", exact=False).wait_for()
    trial.fill("city")
    trial.fill("portrait")
    risen = community.locator(".pe-insights ol").first.locator("li").first
    assert risen.locator("b").inner_text() == "▲"
    assert risen.evaluate("el => el.getAnimations().length") >= 1
    page.wait_for_function("el => !el.getAnimations().length", arg=risen.element_handle())
    trial.fill("zzz")
    community.get_by_text("Neither side knows", exact=False).wait_for()
    community.get_by_label("Personal to community balance").fill("50")
    community.get_by_role("button", name="Explore", exact=True).click()
    graph = community.get_by_role("group", name="Closest phrases")
    graph.get_by_role("button", name="fog").click()
    assert community.get_by_label("Explore a word or phrase").input_value() == "fog"
    community.get_by_role("button", name="Back", exact=True).click()
    assert community.get_by_label("Explore a word or phrase").input_value() == "portrait"
    community.get_by_role("button", name="Use for suggestions").click()
    community.get_by_text("Suggesting from Krea2 · portrait", exact=False).wait_for()
    marked = sidebar.get_by_role("button", name="Krea2 · portrait").last
    marked.get_by_text("● In use").wait_for()
    assert marked.evaluate("el => getComputedStyle(el).fontWeight") == "700"
    assert sidebar.get_by_text("In use").count() == 1
    community.get_by_label("Personal to community balance").fill("100")
    community.get_by_text("100% Community").wait_for()
    community.get_by_text("Your history 0%").wait_for()
    assert page.evaluate('prefs["PromptEnvy.Community.Balance"]') == 100
    community.get_by_label("Close Community").click()
    ideas.get_by_text("Community with portrait", exact=False).first.wait_for()
    assert not ideas.get_by_role("button", name="soft light").count(), "Community only leaves history out"
    ideas.get_by_text("mean 0.75 from 3", exact=False).wait_for()
    dismiss_panel(ideas)
    page.evaluate('prefs["PromptEnvy.Autocomplete.NextWords"] = true')
    template.fill("portrait")
    template.press("End")
    template.press_sequentially(", ")
    page.locator(".pe-suggestions .pe-from-community", has_text="warm mist").wait_for()
    template.press("Escape")
    page.evaluate("""() => {
        delete prefs["PromptEnvy.Autocomplete.NextWords"];
        document.dispatchEvent(new Event("promptenvy-history-changed"));
    }""")
    template.fill("portrait")
    page.get_by_label("Suggestions for positive").click()
    ideas.get_by_text("Community", exact=True).click()
    community.get_by_role("button", name="Stop using").click()
    community.get_by_text("Suggesting from your history only").wait_for()
    assert page.evaluate("localStorage.getItem('PromptEnvy.Community.Embedding')") is None
    community.get_by_role("button", name="Delete…").click()
    page.get_by_role("button", name="Delete", exact=True).click()
    collect.wait_for()
    assert page.evaluate("communityRequests.at(-2)") == dict(action="delete", id=7)
    page.evaluate('prefs["PromptEnvy.Community.CivitaiKey"]=""; prefs["PromptEnvy.Community.MaximumRating"]="PG"')
    community.get_by_label("Close Community").click()
    ideas.get_by_role("button", name="soft light").click()
    assert template.input_value() == "portrait, soft light"
    page.evaluate("""async () => {
        prefs["PromptEnvy.History.Learning"] = 0;
        await loadSuggestions();
    }""")
    page.get_by_label("Suggestions for positive").click()
    ideas.get_by_text("Personal · Train from history").click()
    ideas.get_by_role("button", name="Train personal").click()
    ideas.get_by_text("Personal frequency 3/4 tag sets", exact=False).wait_for()
    dismiss_panel(ideas)
    template.fill("portrait, ri")
    page.locator('.pe-suggestions button[title*="Personal frequency"]').wait_for()
    template.press("Escape")
    page.get_by_label("Suggestions for positive").click()
    ideas.get_by_text("Personal · 4 tag sets", exact=False).click()
    ideas.get_by_role("button", name="Forget personal").click()
    ideas.get_by_text("Personal · Train from history").wait_for()
    dismiss_panel(ideas)
    print("Suggestions, Community and personal training checks passed")
