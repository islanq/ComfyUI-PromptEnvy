"""Optional Chromium test: Wording checks and vocabulary."""
from pathlib import Path
from tempfile import TemporaryDirectory
import json
from editor_page import dismiss_panel, history, open_editor

with open_editor() as (page, click):
    click("close")
    page.wait_for_selector("dialog", state="detached")
    with TemporaryDirectory() as tmp:
        db = Path(tmp) / "history.sqlite3"
        page.expose_function("storage", lambda method, data: history(db, method, data))
        page.evaluate("""() => {
            const original = api.fetchApi;
            api.fetchApi = async (url, opts={}) => {
                if (/[/](resolve|tokens)$/.test(url)) return original(url, opts);
                const data = opts.body ? JSON.parse(opts.body) : Object.fromEntries(new URL(url, "http://test").searchParams);
                const payload = await storage(opts.method || "GET", data);
                return {ok:true, json:()=>payload};
            };
            launch();
        }""")
        page.get_by_label("positive template").fill("sun, sun, trees")
        click("resolve")
        review = page.locator(".pe-wording-review")
        page.get_by_label("Check positive wording in preview").click(timeout=4000)
        review.get_by_text("Remove repeated tags", exact=False).wait_for(timeout=4000)
        assert page.locator(".pe-wording-mark").count() == 1
        review.get_by_text("Remove repeated tags", exact=False).click()
        assert page.get_by_label("positive preview").input_value() == "sun, trees"
        assert page.get_by_label("positive template").input_value() == "sun, sun, trees"
        click("undo")
        assert page.get_by_label("positive preview").input_value() == "sun, sun, trees"
        page.get_by_label("Check positive wording in template").click()
        review.get_by_label("Dismiss").click()
        assert not page.locator(".pe-wording-mark").count()
        history(db, "POST", dict(action="import", filename="phrases.json", content=json.dumps([
            {"positive":"early morning light, river, forest"}, {"positive":"dawn, river, forest"}])))
        draft = page.get_by_label("positive template")
        draft.fill("early morning light, river")
        check = page.get_by_label("Check positive wording in template")
        check.click()
        review.get_by_text("Prefer", exact=True).click(timeout=4000)
        review.get_by_text("Preferred wording").wait_for(timeout=4000)
        review.get_by_text("Hide", exact=True).click()
        review.get_by_text("No repeated tags", exact=False).wait_for(timeout=4000)
        review.get_by_text("Vocabulary").click()
        vocab = page.locator(".pe-vocab")
        rules = vocab.get_by_label("Saved rules")
        rules.select_option(index=0, timeout=4000)
        assert vocab.get_by_label("Alternative phrase").input_value() == "dawn"
        vocab.get_by_label("Preference", exact=True).select_option("synonym")
        vocab.get_by_text("Save rule").click()
        rules.locator("option").filter(has_text="positive · synonym").wait_for(state="attached",timeout=4000)
        with page.expect_download() as backup:
            vocab.get_by_text("Export JSON").click()
        rules.select_option(index=0)
        vocab.get_by_text("Remove rule").click()
        vocab.get_by_text("0 saved rules", exact=False).wait_for(timeout=4000)
        vocab.locator("input[type=file]").set_input_files({"name":"vocab.json","mimeType":"application/json",
            "buffer":backup.value.path().read_bytes()})
        vocab.get_by_text("Imported 1.", exact=False).wait_for(timeout=4000)
        vocab.get_by_label("Original phrase").fill("boy")
        vocab.get_by_label("Alternative phrase").fill("man")
        vocab.get_by_label("Preference", exact=True).select_option("prefer")
        vocab.get_by_text("Save rule").click()
        vocab.get_by_text("2 saved rules", exact=False).wait_for()
        dismiss_panel(vocab)
        review.get_by_text("Personal synonym").wait_for(timeout=4000)
        review.get_by_text("early morning light → dawn", exact=False).click(timeout=4000)
        assert draft.input_value() == "dawn, river"
        draft.fill("There was a boy")
        page.locator(".pe-suggestions").get_by_text("man", exact=True).wait_for()
        draft.press("Tab")
        assert draft.input_value() == "There was a man"
        draft.fill("There was a boy working on a car, cowboy, __boy__")
        assert page.locator(".pe-wording-mark").all_text_contents() == ["boy"]
        draft.fill("There was a boy working on a car")
        click("resolve")
        page.wait_for_function("document.querySelectorAll('.pe-wording-mark').length === 2")
        page.get_by_label("Check positive wording in preview").click()
        review.get_by_text("boy → man", exact=False).click()
        assert page.get_by_label("positive preview").input_value() == "There was a man working on a car"
        draft.fill("dawn, river")
        assert page.locator('[data-action=lock]').is_disabled()
        page.evaluate("""() => {
            const fetch = api.fetchApi;
            api.fetchApi = async (url, opts) => {
                if (url.endsWith("/history") && opts.method === "POST") {
                    await new Promise(resolve => window.releaseWording = resolve);
                }
                return fetch(url, opts);
            };
        }""")
        check.click()
        page.wait_for_function("!!window.releaseWording", timeout=3000)
        draft.fill("new text")
        page.evaluate("releaseWording()")
        assert not review.is_visible()
        assert draft.input_value() == "new text"
        click("close")
    page.wait_for_selector("dialog", state="detached")
    print("Wording checks and vocabulary checks passed")
