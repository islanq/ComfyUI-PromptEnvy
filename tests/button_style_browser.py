"""Optional Chromium test for the button style setting."""
from playwright.sync_api import expect, sync_playwright
from browser import extension, launch, serve_extension

with sync_playwright() as pw:
    browser = launch(pw)
    page = browser.new_page(viewport={"width":1100, "height":700})
    page.set_default_timeout(5000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    serve_extension(page)
    page.route("http://local.test/", lambda route: route.fulfill(content_type="text/html", body="<!doctype html><body></body>"))
    page.goto("http://local.test/")
    page.evaluate("""async base => {
        const {button, iconButton, setLabel} = await import(base + "shared/components.js");
        const {createModal, loadUIStyles, openModal} = await import(base + "shared/ui.js");
        const {addNodeIcon} = await import(base + "nodes/node_icons.js");
        window.style = await import(base + "shared/button_style.js");
        window.setLabel = setLabel;
        await loadUIStyles();
        const dialog = createModal("Buttons", "pe-panel");
        dialog.append(button("Save", null, {icon:"floppy-disk"}),
            button("Rescan", null, {icon:"arrows-clockwise", title:"Look for new models"}),
            button("Merge", null, {icon:"arrows-merge", disabled:true}),
            button("landscape", null, {icon:"folder", content:true}),
            button("Cancel", null), iconButton("trash", "Delete", null));
        openModal(dialog);
        // Count the icon shapes and note where the text starts on a node's canvas button.
        const field = addNodeIcon({name:"Resolve", y:0}, "play", "write");
        window.drawNode = () => {
            const ctx = document.createElement("canvas").getContext("2d"), drawn = {shapes:0};
            const fill = ctx.fill.bind(ctx);
            ctx.fill = shape => { if (shape) drawn.shapes++; shape ? fill(shape) : fill(); };
            ctx.fillText = (text, x) => Object.assign(drawn, {text, x});
            field.drawWidget(ctx, {width:200});
            return drawn;
        };
        style.setupButtonStyle(undefined);
    }""", extension)

    def named(name):
        return page.get_by_role("button", name=name, exact=True)

    def shows(name):
        """Whether a button's icon and its text take up room on the page."""
        return named(name).evaluate("""el => {
            const icon = el.querySelector(".pe-icon"), label = el.querySelector(".pe-label");
            return [!!icon && icon.getBoundingClientRect().width > 5,
                label ? label.getBoundingClientRect().width > 5 : !!el.textContent];
        }""")

    def check(style, labelled):
        page.mouse.move(0, 0)
        page.evaluate("value => style.setButtonStyle(value)", style)
        for name in ("Save", "Rescan", "Merge"):
            assert shows(name) == labelled, (style, name, shows(name))
        # Text that is content, buttons without an icon and small icon buttons never change.
        assert shows("landscape") == [True, True], style
        assert shows("Cancel") == [False, True], style
        assert shows("Delete") == [True, False], style

    check("Icons and text", [True, True])
    named("Save").hover()
    assert not named("Save").get_attribute("title"), "a visible name needs no tooltip"
    beside = page.evaluate("drawNode()")
    assert beside["shapes"], beside

    check("Icons only", [True, False])
    for name, title in (("Save", "Save"), ("Rescan", "Rescan · Look for new models"), ("Merge", "Merge"), ("Delete", "Delete")):
        named(name).hover(force=True)
        expect(named(name)).to_have_attribute("title", title)
    # A tooltip goes back to what it was, and follows a name that changes.
    expect(named("Rescan")).to_have_attribute("title", "Look for new models")
    named("Save").evaluate("el => setLabel(el, 'check-circle', 'Saved')")
    named("Saved").hover()
    expect(named("Saved")).to_have_attribute("title", "Saved")
    named("Saved").evaluate("el => setLabel(el, 'floppy-disk', 'Save')")
    assert page.evaluate("drawNode()") == beside, "node buttons keep their text"

    check("Text only", [False, True])
    named("Rescan").hover()
    expect(named("Rescan")).to_have_attribute("title", "Look for new models")
    alone = page.evaluate("drawNode()")
    assert alone["shapes"] == 0 and alone["text"] == "Resolve" and alone["x"] < beside["x"], alone

    check("not a style", [True, True])
    # Icon size: the icon and its small button grow, the choice is saved, and other icons stay put.
    check("Icons and text", [True, True])
    page.evaluate("""async base => {
        const {editorFrame} = await import(base + "editor/editor_layout.js");
        const {dialog} = editorFrame();
        document.body.append(dialog);
        dialog.showModal();
    }""", extension)
    size = page.get_by_label("Icon size", exact=True)
    expect(size).to_have_value("100")
    def widths():
        return page.evaluate("""() => ["[data-action=library] .pe-icon", "[data-action=undo]", ".pe-select .pe-icon"].map(name =>
            document.querySelector(".pe-editor " + name).getBoundingClientRect().width)""")
    normal = widths()
    size.select_option("200")
    large = widths()
    assert abs(large[0] - 2 * normal[0]) < .1 and large[1] > normal[1] and large[2] == normal[2], (normal, large)
    assert page.evaluate("""() => [...document.querySelectorAll(".pe-editor button")].every(el => {
        const box = el.getBoundingClientRect(), icon = el.querySelector(":scope > .pe-icon")?.getBoundingClientRect();
        return !icon?.width || icon.left >= box.left && icon.right <= box.right && icon.top >= box.top && icon.bottom <= box.bottom;
    })"""), "an icon is larger than its button"
    page.evaluate("document.documentElement.style.removeProperty('--pe-icon-scale'); style.setupButtonStyle(undefined)")
    assert widths() == large, "the saved size comes back"
    page.evaluate("localStorage.setItem('PromptEnvy.iconSize', 'huge'); style.setupButtonStyle(undefined)")
    assert widths() == normal, "an unknown saved size is ignored"

    assert not errors, errors
    browser.close()
print("Button style checks passed.")
