"""Optional Chromium regression for deleting LoRA files and reviewing exact copies."""
from playwright.sync_api import expect, sync_playwright
from browser import extension, launch, serve_extension

BACKEND = """
window.app = {}; window.calls = [];
window.paths = ["Krea2/light.safetensors", "old/light.safetensors", "old/light copy.safetensors", "Krea2/fog.safetensors", "backup/fog.safetensors", "solo.safetensors"];
const same = [["Krea2/light.safetensors", "old/light.safetensors", "old/light copy.safetensors"], ["Krea2/fog.safetensors", "backup/fog.safetensors"]];
const answer = data => {
    if (data.action === "lora_collection") return {favorites:["Krea2/fog.safetensors"], stacks:[{name:"Glow", tags:["<lora:old/light.safetensors:1>"]}]};
    if (data.action === "lora_usage") return {uses:{"Krea2/light.safetensors":12}, modified:{}};
    if (data.action === "lora_catalog") return {items:data.names.map(name => ({name, title:"", base:"Krea 2", triggers:[], words:[]}))};
    if (data.action.startsWith("lora_duplicates") && window.restart?.length) {
        const step = restart.shift();
        if (step === "lost") throw new TypeError("Failed to fetch");
        return {state:step};
    }
    if (data.action.startsWith("lora_duplicates")) { window.scanned ||= data.action === "lora_duplicates"; return {state:"idle"}; }
    if (data.action === "lora_copies") return {recycles:true, total:paths.length, indexed:window.scanned ? paths.length : 0, groups:window.scanned ?
        same.map(group => group.filter(name => paths.includes(name)).map(name => ({name, bytes:228000000, modified:1750000000000, folder:"D:/loras/" + name.split("/")[0], beside:name === "backup/fog.safetensors" ? ["fog.json", "fog.png"] : [], link:"",
            links:name === "backup/fog.safetensors" ? [{name:"Flux/glow.safetensors", breaks:true}] : []}))).filter(group => group.length > 1) : []};
    if (data.action === "lora_links") return {link:"D:/real/solo.safetensors", links:[]};
    if (data.action === "lora_delete") {
        if (data.name === window.stuck) return {error:"ComfyUI is using it."};
        paths = paths.filter(name => name !== data.name);
        return {deleted:data.name};
    }
    return {base:"", bytes:228000000, recycles:true, triggers:[], training:[], words:[], current:{weight:null}, partners:[],
        stats:{runs:0, total:0, liked:0, rated:0, weights:[], models:[]}};
};
window.api = {apiURL:path => path, fetchApi:async (url, options) => {
    if (url === "/models/loras") return Response.json(paths);
    if (url.endsWith("lora-roots")) return Response.json([]);
    const data = JSON.parse(options.body);
    if (url.endsWith("lora-folder")) {
        (window.opened ||= []).push(data.name);
        return data.name.startsWith("solo") ? Response.json({error:"Could not open the folder."}, {status:400}) : Response.json({opened:true});
    }
    calls.push(data);
    if (window.held?.action === data.action) await held.wait;
    const result = answer(data);
    return Response.json(result, {status:result.error ? 400 : 200});
}};
"""


def check(pw, shots=None):
    browser = launch(pw)
    page = browser.new_page(viewport={"width": 1100, "height": 800})
    page.set_default_timeout(6000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    serve_extension(page)
    page.route("http://local.test/", lambda route: route.fulfill(content_type="text/html",
        body='<body style="background:#222"><textarea aria-label="positive template"></textarea><script>' + BACKEND + '</script></body>'))
    page.goto("http://local.test/")
    field = page.get_by_label("positive template")
    field.fill("sky, <lora:old/light.safetensors:0.6>, <lora:solo:1>")
    page.evaluate("""async url => {
        const {browseLoras} = await import(url + "lora/lora_browser.js");
        const {loraIndex} = await import(url + "lora/lora_store.js");
        await browseLoras(document.querySelector("textarea"), api, () => loraIndex(api), () => {});
    }""", extension)
    window = page.get_by_role("dialog", name="LoRA browser")
    deletes = lambda: page.evaluate("calls.filter(call => call.action === 'lora_delete').map(({name, keep}) => [name, keep ?? null])")

    # The details ask first, and the button stays locked for three seconds.
    window.locator("article", has_text="solo").get_by_title("Details", exact=True).click()
    window.get_by_role("button", name="Open folder").click()
    window.get_by_text("Could not open the folder.").wait_for()
    window.get_by_role("button", name="Delete file…").click()
    ask = page.get_by_role("dialog", name="Delete LoRA file?")
    expect(ask).to_contain_text("solo.safetensors")
    expect(ask).to_contain_text("228 MB")
    expect(ask).to_contain_text("Recycle Bin")
    expect(ask).to_contain_text("This prompt uses it")
    expect(ask).to_contain_text("This is a link. Only the link is deleted")
    confirm = ask.locator(".pe-button-danger")
    expect(confirm).to_be_disabled()
    expect(ask.get_by_role("button", name="Cancel")).to_be_focused()
    if shots:
        page.screenshot(path=shots + "/confirm.png")
    page.keyboard.press("Escape")
    expect(ask).to_have_count(0)
    expect(window.get_by_label("LoRA details", exact=True)).to_be_visible()
    assert not deletes()
    window.get_by_role("button", name="Delete file…").click()
    expect(confirm).to_have_text("Delete", timeout=5000)
    confirm.click()
    window.get_by_text("solo moved to the Recycle Bin.").wait_for()
    expect(window.locator("main article")).to_have_count(5)
    expect(window.get_by_label("LoRA details", exact=True)).to_have_count(0)
    assert deletes() == [["solo.safetensors", None]]

    # The page says what it is waiting for, and that the library scan doesn't hold it up.
    hold = """action => { let release; const wait = new Promise(done => release = done); window.held = {action, wait, release}; }"""
    page.evaluate(hold, "lora_copies")
    window.get_by_role("toolbar", name="LoRA window").get_by_text("Duplicates").click()
    copies = window.locator(".pe-lora-copies")
    expect(copies.get_by_role("button", name="Loading…")).to_be_disabled()
    copies.get_by_text("Listing copies…").wait_for()
    page.evaluate("held.release()")
    expect(copies.get_by_role("button", name="Scan for duplicates")).to_be_enabled()
    expect(copies.get_by_text("LoRA library scan")).to_have_count(0)
    # The scan opens the review page, with nothing selected.
    copies.get_by_text("5 files not scanned yet", exact=False).wait_for()
    # ComfyUI restarts during the scan: the page waits, then scans again.
    page.evaluate("restart = ['running', 'lost', 'lost', 'idle']; calls.length = 0")
    copies.get_by_text("Scan for duplicates").click()
    expect(copies.get_by_role("button", name="Scanning…")).to_be_disabled()
    copies.get_by_text("Scanning for duplicates", exact=False).wait_for()
    copies.get_by_text("Waiting for ComfyUI to respond", exact=False).wait_for()
    copies.get_by_text("2 LoRAs with extra copies, using 684 MB more than needed.").wait_for()
    assert page.evaluate("calls.filter(call => call.action === 'lora_duplicates').length") == 2
    expect(copies.get_by_role("alert")).to_have_count(0)
    remove = copies.locator(".pe-button-danger")
    expect(remove).to_be_disabled()
    expect(copies.locator("input:checked")).to_have_count(0)
    # The copy with files beside it is suggested, then the one in the prompt.
    row = lambda name: copies.locator(".pe-copy", has=page.get_by_label("Delete " + name, exact=True))
    expect(row("old/light.safetensors")).to_contain_text("Suggested to keep")
    expect(row("old/light.safetensors")).to_contain_text("In stack Glow")
    expect(row("backup/fog.safetensors")).to_contain_text("Suggested to keep")
    expect(row("backup/fog.safetensors")).to_contain_text("Also in this folder: fog.json, fog.png")
    expect(row("old/light.safetensors")).to_contain_text("D:/loras/old")
    expect(row("backup/fog.safetensors")).to_contain_text("Same file as: Flux/glow.safetensors")
    # Opening a folder leaves the selection alone.
    copies.get_by_role("button", name="Open folder of backup/fog.safetensors").click()
    page.wait_for_function("opened.includes('backup/fog.safetensors')")
    expect(copies.locator("input:checked")).to_have_count(0)
    # Selecting every copy is allowed, with a warning.
    row("Krea2/fog.safetensors").click()
    expect(row("backup/fog.safetensors")).to_contain_text("Stays")
    expect(copies.get_by_text("Every copy is selected.", exact=False)).to_have_count(2)
    warning = copies.locator(".pe-copy-caution:visible")
    expect(warning).to_have_count(0)
    row("backup/fog.safetensors").click()
    expect(warning).to_have_count(1)
    # The suggestions say why, and follow what the user favors.
    expect(row("old/light.safetensors")).to_contain_text("In this prompt")
    place = copies.get_by_label("Favor a drive or folder")
    place.select_option("D:/loras/Krea2")
    copies.get_by_text("your selection was cleared").wait_for()
    expect(copies.locator("input:checked")).to_have_count(0)
    for name in ("light", "fog"):
        expect(row(f"Krea2/{name}.safetensors")).to_contain_text("In the folder you favor")
    place.select_option("")
    copies.get_by_role("button", name="JSON").click()
    expect(row("backup/fog.safetensors")).to_contain_text("Has JSON")
    assert page.evaluate("JSON.parse(localStorage.getItem('PromptEnvy.favorCopies'))") == {"folder": "", "used": False, "files": ["JSON"]}
    # Usage is shown on every copy, and can be favored.
    expect(row("Krea2/light.safetensors")).to_contain_text("Used 12×")
    expect(row("old/light.safetensors")).to_contain_text("No recorded runs")
    copies.get_by_role("button", name="Most used").click()
    expect(row("Krea2/light.safetensors")).to_contain_text("You use it most")
    expect(row("backup/fog.safetensors")).to_contain_text("Has JSON")
    copies.get_by_role("button", name="Most used").click()
    expect(row("old/light.safetensors")).to_contain_text("Suggested to keep")
    copies.get_by_text("Select extra copies").click()
    expect(remove).to_have_text("Delete 3 files…")
    if shots:
        page.screenshot(path=shots + "/copies.png")
        page.set_viewport_size({"width": 480, "height": 700})
        page.screenshot(path=shots + "/narrow.png")
        page.set_viewport_size({"width": 1100, "height": 800})
    # Keep a different copy than suggested. The prompt follows it.
    row("Krea2/light.safetensors").click()
    row("old/light.safetensors").click()
    row("Krea2/fog.safetensors").click()
    row("backup/fog.safetensors").click()
    page.evaluate("stuck = 'backup/fog.safetensors'")
    remove.click()
    ask = page.get_by_role("dialog", name="Delete 3 LoRA files?")
    expect(ask).to_contain_text("684 MB")
    expect(ask).to_contain_text("beside a deleted LoRA stay in its folder")
    expect(ask).to_contain_text("will stop working:\nFlux/glow.safetensors", use_inner_text=True)
    page.evaluate(hold, "lora_delete")
    confirm = ask.locator(".pe-button-danger")
    expect(confirm).to_have_text("Delete", timeout=5000)
    confirm.click()
    # Each step is shown on the button, under it and on the file.
    expect(remove).to_have_text("Deleting 1 of 3…")
    expect(copies.locator("p.pe-working")).to_contain_text("Deleting 1 of 3…")
    expect(copies.locator(".pe-copy .pe-working")).to_have_text("Deleting…")
    if shots:
        page.screenshot(path=shots + "/deleting.png")
    page.evaluate("held.release()")
    expect(copies.get_by_role("alert")).to_contain_text("2 files moved to the Recycle Bin.")
    expect(copies.get_by_role("alert")).to_contain_text("backup/fog.safetensors: ComfyUI is using it.")
    assert sorted(deletes()) == [["backup/fog.safetensors", "Krea2/fog.safetensors"],
        ["old/light copy.safetensors", "Krea2/light.safetensors"], ["old/light.safetensors", "Krea2/light.safetensors"]]
    assert field.input_value() == "sky, <lora:Krea2/light.safetensors:0.6>, <lora:solo:1>"
    expect(copies.locator("article")).to_have_count(1)
    # Earlier results open again without another scan.
    window.get_by_role("toolbar", name="LoRA window").get_by_text("Browse").click()
    expect(window.locator("main article")).to_have_count(3)
    window.get_by_role("toolbar", name="LoRA window").get_by_text("Duplicates").click()
    expect(copies.locator("article")).to_have_count(1)
    # Delete every copy of one LoRA. No copy takes over what was saved.
    expect(copies.locator(".pe-working")).to_have_count(0)
    page.evaluate("stuck = ''; calls.length = 0")
    # The file that could not be deleted is still selected.
    expect(copies.get_by_label("Delete backup/fog.safetensors")).to_be_checked()
    row("Krea2/fog.safetensors").click()
    remove.click()
    ask = page.get_by_role("dialog", name="Delete 2 LoRA files?")
    expect(ask).to_contain_text("Caution: you selected every copy of this LoRA. None will be left")
    expect(ask).not_to_contain_text("One copy of each LoRA stays")
    if shots:
        page.screenshot(path=shots + "/caution.png")
    confirm = ask.locator(".pe-button-danger")
    expect(confirm).to_have_text("Delete", timeout=5000)
    confirm.click()
    expect(copies.locator("article")).to_have_count(0)
    expect(copies.get_by_role("alert")).to_have_text("2 files moved to the Recycle Bin.")
    assert sorted(deletes()) == [["Krea2/fog.safetensors", None], ["backup/fog.safetensors", None]]
    # A window opened during the library scan shows its progress until it finishes.
    page.keyboard.press("Escape")
    expect(window).to_have_count(0)
    page.evaluate(hold, "lora_catalog")
    page.evaluate("""async url => {
        const {browseLoras} = await import(url + "lora/lora_browser.js");
        const {freshLoraIndex} = await import(url + "lora/lora_store.js");
        localStorage.clear();
        paths.push("late.safetensors");
        await browseLoras(document.querySelector("textarea"), api, () => freshLoraIndex(api), () => {});
    }""", extension)
    window.get_by_role("toolbar", name="LoRA window").get_by_text("Duplicates").click()
    copies.get_by_text("LoRA library scan in progress", exact=False).wait_for()
    expect(copies.get_by_role("button", name="Scan for duplicates")).to_be_enabled()
    page.evaluate("held.release()")
    expect(copies.get_by_text("LoRA library scan")).to_have_count(0)
    assert not errors, errors
    browser.close()


if __name__ == "__main__":
    with sync_playwright() as pw:
        check(pw)
    print("LoRA deletion checks passed")
