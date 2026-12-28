"""Optional Chromium test: Wildcard files changing on disk."""
from pathlib import Path
from tempfile import TemporaryDirectory
from editor_page import open_editor, package
from promptenvy.prompts import wildcard_editor
from promptenvy.prompts.wildcard_editor import edit_list

with open_editor() as (page, click):
    out = page.locator("textarea").nth(1)
    click("close")
    page.wait_for_selector("dialog", state="detached")
    # Drive the watch endpoint with real files. Shorten only its poll timer.
    with TemporaryDirectory() as folder:
        root = Path(folder)
        light = root / "lighting.txt"
        light.write_text("day")
        page.expose_function("diskWatch", lambda version, name: wildcard_editor.watch_wildcards(version, name, root))
        page.expose_function("diskEdit", lambda data: edit_list(data, root))
        page.evaluate("""() => {
            window.oldApi = api.fetchApi;
            window.oldTimer = window.setTimeout;
            window.setTimeout = (fn, ms, ...args) => oldTimer(fn, ms === 3000 ? 100 : ms, ...args);
            prefs["PromptEnvy.Wildcards.Watch"] = true;
            window.polls = 0;
            api.fetchApi = async (url, opts) => {
                if (url.includes("/wildcards/watch?")) {
                    polls++;
                    const params = new URLSearchParams(url.split("?")[1]);
                    const state = await diskWatch(params.get("version"),params.get("name"));
                    return {ok:true,json:()=>state};
                }
                if (url.endsWith("/list")) return {ok:true,json:()=>diskEdit(JSON.parse(opts.body))};
                return oldApi(url, opts);
            };
            launch();
        }""")
        page.wait_for_selector('[data-action=lock]:enabled')
        preview_before = out.input_value()
        click("lists")
        draft = page.get_by_label("List contents")
        page.wait_for_function("document.querySelector('.pe-wildcards textarea')?.value === 'day'")
        light.write_text("night")
        (root / "sky.json").write_text('["blue"]')
        page.wait_for_function("document.querySelector('.pe-wildcards textarea').value === 'night'")
        page.wait_for_selector('.pe-wildcards option[value=sky]', state="attached")
        draft.fill("unsaved")
        light.write_text("dusk")
        page.get_by_text("File changed on disk", exact=False).wait_for()
        assert draft.input_value() == "unsaved"
        assert page.get_by_text("Save shared list").is_disabled()
        light.unlink()
        page.get_by_text("File removed", exact=False).wait_for()
        assert draft.input_value() == "unsaved"
        light.write_text("dawn")
        page.once("dialog", lambda confirm: confirm.accept())
        page.get_by_text("Reload from disk").click()
        page.wait_for_function("document.querySelector('.pe-wildcards textarea').value === 'dawn'")
        page.locator(".pe-wildcards header button").click()
        assert out.input_value() == preview_before
        click("close")
        page.wait_for_selector("dialog", state="detached")
        polls = page.evaluate("polls")
        page.wait_for_timeout(250)
        assert polls == page.evaluate("polls")
        page.evaluate("""() => {
            api.fetchApi = oldApi;
            window.setTimeout = oldTimer;
            prefs["PromptEnvy.Wildcards.Watch"] = false;
        }""")
    print("Wildcard files changing on disk checks passed")
