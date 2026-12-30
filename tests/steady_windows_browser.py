"""Optional Chromium test: windows stay put while their sections, messages and buttons change."""
from editor_page import open_editor

HELPERS = """
    window.wait = time => new Promise(done => setTimeout(done, time));
    window.shown = item => item.checkVisibility() && item.offsetWidth > 0;
    // How far the controls of a window move when a change is made.
    window.shove = async (panel, change) => {
        const all = [...panel.querySelectorAll("button, input, select, textarea, summary")].filter(shown);
        const before = all.map(item => item.getBoundingClientRect());
        change();
        await wait(50);
        return Math.max(...all.map((item, i) => {
            const {x, y} = item.getBoundingClientRect();
            return Math.max(Math.abs(x - before[i].x), Math.abs(y - before[i].y));
        }));
    };
"""

with open_editor() as (page, click):
    page.set_viewport_size({"width":1500, "height":950})
    page.evaluate("() => {" + HELPERS + "}")

    # A message has its place before it arrives, so it moves nothing.
    for action, window in (("library", ".pe-library"), ("memory", ".pe-memory"), ("transfer", ".pe-transfer"),
            ("dictionary", ".pe-dictionary"), ("import-image", ".pe-image-import"), ("history", ".pe-history")):
        click(action)
        page.locator(window).wait_for()
        page.wait_for_timeout(200)
        moved = page.evaluate("""async window => {
            const panel = document.querySelector(window);
            const status = [...panel.querySelectorAll("p[role=status], div[role=status]")].find(shown);
            status.textContent = "";
            await wait(50);
            const moved = await shove(panel, () => { status.textContent = "Saved."; });
            panel.close();
            return moved;
        }""", window)
        assert moved < 1, (action, moved)

    # Choosing a page doesn't move the other tabs.
    click("history")
    page.locator(".pe-history button", has_text="Dashboard").click()
    page.locator(".pe-dashboard").wait_for()
    page.wait_for_timeout(300)
    assert page.evaluate("""async () => {
        const bar = document.querySelector(".pe-dashboard .pe-toolbar");
        return shove(bar, () => bar.querySelector("button[aria-current=false]").click());
    }""") < .1
    page.evaluate("[...document.querySelectorAll('dialog[open]')].slice(1).reverse().forEach(item => item.close())")

    # Zen keeps its size and place while a section slides open into view.
    template = page.locator(".pe-editor textarea").first
    template.fill("a cat on a mat")
    template.evaluate("el => { el.focus(); el.setSelectionRange(0, 5); }")
    # The selection menu has even edges, and its three actions share the right half.
    page.locator(".pe-rewrite:visible").wait_for()
    menu = page.evaluate("""() => {
        const place = item => item.getBoundingClientRect(), panel = document.querySelector(".pe-rewrite"), box = place(panel);
        const first = place(panel.querySelector(".pe-mini select")), model = place(panel.querySelector(".pe-model-bar > button"));
        const close = place(panel.querySelector(".pe-button-close")), actions = [...panel.querySelectorAll(".pe-mini .pe-icon-button")];
        const places = actions.map(place);
        return {edges:[first.y - box.y, first.x - box.x, box.right - close.right, box.bottom - model.bottom].map(Math.round),
            widths:places.map(item => Math.round(item.width)), half:places[0].x - box.x - box.width / 2,
            beside:[model.x - places[0].x, model.right - places[2].right].map(Math.abs), names:actions.map(item => item.innerText.trim())};
    }""")
    assert len(set(menu["edges"])) == 1 and len(set(menu["widths"])) == 1 and 0 <= menu["half"] < 8, menu
    # The model button is exactly as wide as the actions above it.
    assert max(menu["beside"]) < 1 and menu["names"] == ["Stash", "Launch", "Zen"], menu
    page.get_by_role("button", name="Open Zen", exact=True).click()
    page.locator(".pe-model-picker").get_by_role("button", name="Done", exact=True).click()
    page.locator(".pe-zen-body").wait_for()
    slide = """async name => {
        const zen = document.querySelector(".pe-zen"), columns = zen.querySelector(".pe-zen-columns");
        const summary = [...zen.querySelectorAll("summary")].find(item => item.innerText.includes(name));
        const section = summary.parentElement, place = () => JSON.stringify(zen.getBoundingClientRect());
        const start = section.offsetHeight, before = place(), places = new Set([before]), heights = [];
        summary.click();
        for (let i = 0; i < 6; i++) {
            await wait(80);
            places.add(place());
            heights.push(section.offsetHeight);
        }
        const view = columns.getBoundingClientRect(), box = section.getBoundingClientRect();
        return {start, first:heights[0], end:heights.at(-1), places:places.size, open:section.open,
            seen:box.bottom <= view.bottom + 1 || box.top <= view.top + 1};
    }"""
    page.emulate_media(reduced_motion="no-preference")
    opened = page.evaluate(slide, "Generation settings")
    assert opened["places"] == 1 and opened["open"] and opened["seen"], opened
    assert opened["start"] < opened["first"] < opened["end"], opened
    closed = page.evaluate(slide, "Generation settings")
    assert closed["places"] == 1 and not closed["open"], closed
    assert closed["start"] > closed["first"] > closed["end"], closed
    # Generate keeps its width as its name changes.
    widths = page.evaluate("""async () => {
        const button = document.querySelector(".pe-zen [data-generate]"), label = button.querySelector(".pe-label") ?? button;
        const name = label.textContent, widths = [];
        for (const text of ["Generate", "Cancel", "Regenerate"]) {
            label.textContent = text;
            widths.push(button.offsetWidth);
        }
        label.textContent = name;
        return widths;
    }""")
    assert len(set(widths)) == 1, widths

    # A section in any window slides, and changes at once with reduced motion.
    page.keyboard.press("Escape")
    page.emulate_media(reduced_motion="reduce")
    page.get_by_label("Suggestions for positive").click()
    assert page.evaluate("""() => {
        const section = document.querySelector(".pe-recommendations .pe-personal"), start = section.offsetHeight;
        section.querySelector("summary").click();
        return section.open && section.offsetHeight > start && !section.getAnimations().length;
    }""")

    # The gallery count, whatever it says, leaves the controls beside it alone.
    ideas = page.locator(".pe-recommendations[open]")
    ideas.get_by_text("Community", exact=True).click()
    community = page.locator(".pe-community")
    community.get_by_role("button", name="Collect prompts").click()
    community.get_by_role("button", name="Gallery", exact=True).click()
    community.locator("article").first.wait_for()
    assert page.evaluate("""() => {
        const bar = document.querySelector(".pe-community-filter");
        return shove(bar, () => { bar.querySelector("small").textContent = "Showing 1,250 of 12,500 prompts"; });
    }""") < 1
    page.evaluate("[...document.querySelectorAll('dialog[open]')].slice(1).reverse().forEach(item => item.close())")

    # The details of a LoRA stay put when a message arrives.
    page.get_by_label("Add LoRA to positive").click()
    page.locator(".pe-catalog article").first.get_by_title("Details", exact=True).click()
    page.locator(".pe-lora-details form").wait_for()
    assert page.evaluate("""() => {
        const details = document.querySelector(".pe-lora-details"), status = details.querySelector("header [role=status]");
        status.textContent = "";
        return shove(details, () => { status.textContent = "Saved."; });
    }""") < 1

    # The inspector's lists keep their width when runs arrive, and a sort arrow fits beside its name.
    page.evaluate("app.graph = {serialize:() => ({id:'inspected'})}; inspectSeeds()")
    page.locator(".pe-inspector").wait_for()
    page.wait_for_timeout(200)
    assert page.evaluate("""() => {
        const panel = document.querySelector(".pe-inspector"), headers = panel.querySelectorAll("th");
        return shove(panel, () => {
            panel.querySelector("[aria-label='Inspected run']").options[0].text = "10:42:07 · 1a2b3c4d · Completed";
            headers[2].setAttribute("aria-sort", "ascending");
        });
    }""") < 1
    # Wider fonts, as on Linux, leave no spare room for the arrow.
    heights = page.evaluate("""() => {
        const header = document.querySelectorAll(".pe-inspector th")[2], button = header.querySelector("button");
        return [0, 1, 2, 3, 4, 5].map(space => {
            button.style.letterSpacing = space + "px";
            header.removeAttribute("aria-sort");
            const plain = button.offsetHeight;
            header.setAttribute("aria-sort", "ascending");
            return button.offsetHeight - plain;
        });
    }""")
    assert not any(heights), heights
    print("Steady window checks passed")
