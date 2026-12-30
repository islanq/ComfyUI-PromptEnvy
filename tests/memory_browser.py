"""Optional Chromium test: Memory and Transfer."""
import json
from editor_page import dismiss_panel, open_editor

with open_editor() as (page, click):
    out = page.locator("textarea").nth(1)
    click("memory")
    mem = page.locator(".pe-memory")
    mem.get_by_label("Memory name").fill("Test note")
    mem.get_by_label("Temporary snippet").fill("misty forest")
    mem.get_by_text("Save snippet", exact=True).click()
    mem.get_by_text("Saved to session.").wait_for()
    mem.locator("input").first.fill("Film")
    mem.get_by_text("Copy to project").click()
    mem.get_by_text("Saved to project.").wait_for()
    page.get_by_text("Saved to My Profile/memory.sqlite3", exact=True).wait_for()
    mem.get_by_text("Copy to global").click()
    mem.get_by_text("Saved to global.").wait_for()
    mem.get_by_role("button", name="Delete", exact=True).click()
    page.locator(".pe-prompt-dialog").get_by_text("Delete this entry from global?").wait_for()
    page.locator(".pe-prompt-dialog").get_by_role("button", name="Delete", exact=True).click()
    mem.get_by_label("Memory entries").get_by_text("No entries yet").wait_for(state="attached")
    mem.get_by_label("Memory scope").select_option("session")
    mem.get_by_text("Save preview", exact=True).click()
    mem.get_by_text("Restore preview").wait_for()
    dismiss_panel(mem)
    page.wait_for_selector(".pe-memory", state="detached")
    saved_output = out.input_value()
    out.fill("temporary edit")
    click("memory")
    page.once("dialog", lambda confirm: confirm.accept())
    mem.get_by_text("Restore preview", exact=True).click()
    page.wait_for_selector(".pe-memory", state="detached")
    assert out.input_value() == saved_output
    click("transfer")
    transfer = page.locator(".pe-transfer")
    with page.expect_download() as exported:
        transfer.get_by_text("Download profile backup").click()
    backup_file = exported.value.path()
    bundle = json.loads(backup_file.read_text())
    assert bundle["kind"] == "backup" and "browser" in bundle
    bundle["browser"]["pairs"] = [dict(name="Travel", positive="sea", negative="haze")]
    bundle["browser"]["recipes"] = [["Travel", json.dumps({"steps":[{"type":"dedupe"}]})]]
    bundle["browser"]["preferences"]["Wildcards.Watch"] = True
    page.evaluate("localStorage.setItem('PromptEnvy.Stash', JSON.stringify(['kept here']))")
    bundle["browser"]["stash"] = ["kept here", "from the backup"]
    upload_bundle = transfer.locator('input[type="file"]')
    upload_bundle.set_input_files({"name":"restore.json", "mimeType":"application/json", "buffer":json.dumps(bundle).encode()})
    transfer.get_by_text("Merge backup", exact=True).click()
    transfer.get_by_text("Backup merged.", exact=False).wait_for()
    assert not page.evaluate("prefs['PromptEnvy.Wildcards.Watch']")
    assert page.evaluate("JSON.parse(localStorage.getItem('PromptEnvy.recipes.v1'))[0][0]") == "Travel"
    assert page.evaluate("JSON.parse(localStorage.getItem('PromptEnvy.Stash'))") == ["kept here", "from the backup"]
    page.evaluate("localStorage.removeItem('PromptEnvy.Stash')")
    page.evaluate("localStorage.removeItem('PromptEnvy.recipes.v1');localStorage.removeItem('promptenvy.pairs.v1')")
    with page.expect_download() as portable:
        transfer.get_by_text("Export prompt bundle", exact=True).click()
    draft = json.loads(portable.value.path().read_text())
    assert draft["kind"] == "prompt" and "browser" not in draft
    dismiss_panel(transfer)
    transfer.wait_for(state="detached")
    print("Memory and Transfer checks passed")
