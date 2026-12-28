"""Optional Chromium test: Prompts read from images."""
from io import BytesIO
import base64
import json
from PIL import Image
from PIL.PngImagePlugin import PngInfo
from editor_page import close_is_at_right, dismiss_panel, open_editor

with open_editor() as (page, click):
    # Exercise actual PNG chunks and EXIF in the editor, without uploading files.
    image = Image.new("RGB", (8, 8))
    panel = page.locator(".pe-image-import")
    def drop(fmt, **options):
        stream = BytesIO()
        image.save(stream, fmt, **options)
        page.locator('[data-action=import-image]').evaluate("""(button, encoded) => {
            const dt = new DataTransfer();
            dt.items.add(new File([Uint8Array.from(atob(encoded), c=>c.charCodeAt(0))], "sample"));
            button.closest("dialog").dispatchEvent(new DragEvent("drop", {dataTransfer:dt,bubbles:true}));
        }""", base64.b64encode(stream.getvalue()).decode())
        panel.wait_for()
    def dismiss(text=None):
        if text:
            panel.get_by_text(text, exact=True).click()
        else:
            dismiss_panel(panel)
        panel.wait_for(state="detached")
    png = PngInfo()
    png.add_text("parameters", "forest\nNegative prompt: haze\nSteps: 25")
    stream = BytesIO()
    image.save(stream, "PNG", pnginfo=png)
    click("import-image")
    close_is_at_right(panel)
    with page.expect_file_chooser() as chooser:
        panel.get_by_text("Choose image").click()
    chooser.value.set_files({"name":"test.png","mimeType":"image/png","buffer":stream.getvalue()})
    panel.get_by_label("Prompt source").wait_for()
    assert panel.get_by_label("Imported negative").input_value() == "haze"
    dismiss()
    drop("PNG")
    panel.get_by_text("No supported prompt", exact=False).wait_for()
    dismiss()
    info = PngInfo()
    info.add_itxt("promptenvy", json.dumps({"tiles":[{"positive":"sky","negative":"fog"},
        {"positive":"海","negative":"","templates":{"positive":"__sea__","negative":"rain"}}]}, ensure_ascii=False), zip=True)
    drop("PNG", pnginfo=info)
    panel.get_by_label("Prompt source").select_option(label="Tile 2 · resolved")
    assert panel.locator("textarea").first.input_value() == "海"
    panel.get_by_label("Prompt source").select_option(label="Tile 2 · templates")
    assert panel.locator("textarea").first.input_value() == "__sea__"
    dismiss()
    assert page.get_by_label("positive template").input_value() == "{cat|dog}"
    exif = Image.Exif()
    exif[0x0110] = "prompt:" + json.dumps({"1":{"class_type":"KSampler","inputs":{"positive":["2",0],"negative":["3",0]}},
        "2":{"class_type":"CLIPTextEncode","inputs":{"text":"beach"}},
        "3":{"class_type":"CLIPTextEncode","inputs":{"text":"clouds"}}})
    drop("WEBP", exif=exif)
    panel.get_by_label("Prompt source").wait_for()
    assert panel.get_by_label("Imported negative").input_value() == "clouds"
    dismiss("Apply to templates")
    assert page.get_by_label("positive template").input_value() == "beach"
    exif = Image.Exif()
    exif[0x8769] = {0x9286:b"UNICODE\0" + "猫\nNegative prompt: blur\nSteps: 20, Seed: 5".encode("utf-16-be")}
    drop("JPEG", exif=exif)
    panel.get_by_label("Prompt source").wait_for()
    panel.locator("[type=checkbox]").last.uncheck()
    dismiss("Apply to templates")
    assert page.get_by_label("positive template").input_value() == "猫"
    assert page.get_by_label("negative template").input_value() == "clouds"
    workflow = PngInfo()
    workflow.add(b"comf", b"workflow\0" + json.dumps(json.dumps({"nodes":[{"type":"Custom","note":"river"}]})).encode())
    positive = page.get_by_label("positive template")
    positive.fill("a  view")
    positive.evaluate("el => el.setSelectionRange(2,2)")
    for action, expected in [("Insert selection at cursor","a river view"),
                             ("Replace prompt with selected text","river"),
                             ("Append prompt with selected text","river river")]:
        drop("PNG",pnginfo=workflow)
        panel.locator("[data-workflow] summary").click()
        code = panel.get_by_label("Embedded workflow JSON")
        assert '\n  "nodes"' in code.input_value()
        code.evaluate("el=>{const i=el.value.indexOf('river');el.focus();el.setSelectionRange(i,i+5)}")
        dismiss(action)
        assert positive.input_value() == expected
    print("Prompts read from images checks passed")
