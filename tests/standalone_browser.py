"""Serve the portable file from a Playwright route with networking disabled."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from PIL import Image
from PIL.PngImagePlugin import PngInfo
from playwright.sync_api import sync_playwright
from browser import launch

root = Path(__file__).resolve().parents[1]
page_file = root / "standalone/PromptEnvy.html"
reader = (root / "web/image_import.js").read_text(encoding="utf-8").split("export function attachImageImport")[0]
reader = "".join(line for line in reader.splitlines(keepends=True) if not line.startswith("import ")).lstrip("\n")
assert reader in page_file.read_text(encoding="utf-8"), "Run standalone/sync_reader.py"

with TemporaryDirectory() as tmp, sync_playwright() as playwright:
    browser = launch(playwright)
    page = browser.new_page(offline=True, permissions=["clipboard-read", "clipboard-write"])
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(3000)
    page.route("http://localhost/", lambda route: route.fulfill(path=page_file))
    page.goto("http://localhost/")
    image = Image.new("RGB", (10, 20))
    from io import BytesIO
    exif = Image.Exif()
    exif[0x8298] = "workflow:" + json.dumps({"nodes":[{"type":"CLIPTextEncode","widgets_values":["clouds"]}]})
    stream = BytesIO()
    image.save(stream, "WEBP", exif=exif)
    damaged = bytearray(stream.getvalue())
    start = damaged.index(b"MM\0*") if b"MM\0*" in damaged else damaged.index(b"II*\0")
    damaged[start+18:start+22] = (999999).to_bytes(4, "big" if damaged[start] == 77 else "little")
    assert page.evaluate("""async bytes => {
        const fields = await imageFields(new Blob([new Uint8Array(bytes)]));
        return imageChoices(fields)[0].positive;
    }""", list(damaged)) == "clouds"
    png = Path(tmp) / "test.png"
    info = PngInfo()
    info.add_text("promptenvy", json.dumps({"positive":"青", "negative":"blur",
                  "templates":{"positive":"__blue__", "negative":"blur"}}))
    image.save(png, pnginfo=info)
    with page.expect_file_chooser() as chooser:
        page.click("#browse")
    chooser.value.set_files(png)
    page.wait_for_selector("#save:enabled")
    assert page.input_value("#positive") == "青"
    page.click('[data-copy="positive"]')
    page.get_by_text("Prompt copied.").wait_for()
    assert page.evaluate("navigator.clipboard.readText()") == "青"
    page.select_option("#source", index=1)
    with page.expect_download() as downloaded:
        page.click("#save")
    assert downloaded.value.suggested_filename == "test-prompts.txt"
    assert downloaded.value.path().read_text(encoding="utf-8") == "Positive prompt\n__blue__\n\nNegative prompt\nblur"
    page.click("#clear")
    assert page.is_disabled("#save") and not page.input_value("#positive")
    for fmt in ["webp", "jpeg"]:
        path = Path(tmp) / ("test." + fmt)
        exif = Image.Exif()
        exif[0x010e] = "parameters:forest\nNegative prompt: rain\nSteps: 10"
        image.save(path, exif=exif)
        page.evaluate("""bytes => {
            const dt = new DataTransfer();
            dt.items.add(new File([new Uint8Array(bytes)], "test"));
            window.dispatchEvent(new DragEvent("drop", {dataTransfer:dt}));
        }""", list(path.read_bytes()))
        page.wait_for_selector("#save:enabled")
        assert page.input_value("#negative") == "rain"
        page.click("#clear")
    # The standalone page also exposes embedded workflow JSON, just like the in-app importer.
    workflow_info = PngInfo()
    workflow_info.add_text("workflow", json.dumps({"nodes": [
        {"id": 1, "type": "KSampler", "widgets_values": ["sunrise over water"]}
    ]}))
    image.save(png, pnginfo=workflow_info)
    page.set_input_files("#file", png)
    page.get_by_text("No supported prompts recognized", exact=False).wait_for()
    page.locator("#embedded summary").click()
    assert "sunrise over water" in page.input_value("#workflow-json")
    page.evaluate("""() => {
        const field = document.getElementById("workflow-json");
        const start = field.value.indexOf("sunrise over water");
        field.focus();
        field.setSelectionRange(start, start + "sunrise over water".length);
        field.dispatchEvent(new Event("select"));
    }""")
    page.click("#replace-selection")
    assert page.input_value("#positive") == "sunrise over water"
    assert page.is_enabled("#save")
    page.locator("#target").select_option("negative")
    page.click("#append-selection")
    assert page.input_value("#negative") == "sunrise over water"
    page.click("#clear")
    assert page.is_hidden("#embedded") and page.is_disabled("#save")
    image.save(png)
    page.set_input_files("#file", png)
    page.get_by_text("No supported prompts", exact=False).wait_for()
    assert page.is_disabled("#save") and not errors, errors
    browser.close()
print("Offline reader checks passed")
