"""Optional Chromium test: windows and menus fade in and out, and long text leaves the controls beside it alone."""
from editor_page import open_editor

WATCH = """
    window.frame = () => new Promise(requestAnimationFrame);
    // How see-through a box is and how far it has moved, frame by frame, once an action starts.
    window.watch = async (find, act) => {
        const seen = [], end = performance.now() + 600;
        act();
        while (performance.now() < end) {
            await frame();
            const box = document.querySelector(find);
            if (!box || !box.checkVisibility()) { if (seen.length) break; continue; }
            const {opacity, translate} = getComputedStyle(box), pointerEvents = box.inert ? "none" : getComputedStyle(box).pointerEvents;
            seen.push({opacity:Number(opacity), translate, pointerEvents, width:box.offsetWidth});
        }
        return seen;
    };
"""


def rises(seen):
    """It starts see-through and ends solid and in place."""
    steps = [item["opacity"] for item in seen]
    assert steps[0] < .5 and steps[-1] == 1 and steps == sorted(steps), steps
    assert seen[-1]["translate"] == "none", seen[-1]


def fades(seen):
    """It gets more see-through without changing size or catching clicks."""
    steps = [item["opacity"] for item in seen]
    assert len(steps) > 1 and steps == sorted(steps, reverse=True) and steps[-1] < .6, steps
    assert len({item["width"] for item in seen}) == 1 and all(item["pointerEvents"] == "none" for item in seen), seen


with open_editor() as (page, click):
    page.set_viewport_size({"width":1500, "height":950})
    page.emulate_media(reduced_motion="no-preference")
    page.evaluate("() => {" + WATCH + "}")

    # A window, then a menu, then a question.
    rises(page.evaluate("watch('.pe-library', () => document.querySelector('[data-action=library]').click())"))
    fades(page.evaluate("watch('.pe-library', () => document.querySelector('.pe-library .pe-button-close').click())"))
    page.locator(".pe-library").wait_for(state="detached")
    rises(page.evaluate("watch('.pe-menu:popover-open', () => document.querySelector('[data-action=more]').click())"))
    fades(page.evaluate("watch('.pe-menu:has([data-action=dictionary])', () => document.querySelector('.pe-menu:popover-open').hidePopover())"))

    # A window and the background behind it leave together and evenly, so the page doesn't flash.
    page.locator("[data-action=library]").click()
    page.wait_for_timeout(300)
    steps = page.evaluate("""async () => {
        const panel = document.querySelector(".pe-library"), seen = [];
        panel.close();
        await frame();
        const moves = document.getAnimations();
        moves.forEach(item => item.pause());
        for (let time = 0; time <= 300; time += 20) {
            moves.forEach(item => { item.currentTime = time; });
            seen.push([getComputedStyle(panel).opacity, getComputedStyle(panel, "::backdrop").opacity].map(Number));
        }
        moves.forEach(item => item.finish());
        return seen;
    }""")
    assert all(abs(behind - window) < .05 for window, behind in steps), steps
    assert max(a[1] - b[1] for a, b in zip(steps, steps[1:])) < .16, steps

    # Zen keeps its shape until it is gone, then the selection menu opens small again.
    template = page.locator(".pe-editor textarea").first
    template.fill("a cat on a mat")
    pick = "() => { const box = document.querySelector('.pe-editor textarea'); box.focus(); box.setSelectionRange(0, 5); }"
    rises(page.evaluate("watch('.pe-rewrite', " + pick + ")"))
    # The menu fades out while Zen fades in.
    fades(page.evaluate("watch('.pe-rewrite[inert]:not(.pe-zen)', () => [...document.querySelectorAll('.pe-rewrite [aria-label=\"Open Zen\"]')].find(item => item.checkVisibility()).click())"))
    fades(page.evaluate("watch('.pe-zen', () => document.querySelector('.pe-zen').hidePopover())"))
    template.evaluate("box => { box.setSelectionRange(0, 0); box.setSelectionRange(0, 5); }")
    page.get_by_role("button", name="Open Zen", exact=True).click()
    page.wait_for_timeout(300)
    fades(page.evaluate("watch('.pe-rewrite', () => document.querySelector('.pe-zen').hidePopover())"))

    # Selecting again before Zen is gone counts too.
    template.evaluate("box => { box.setSelectionRange(0, 0); box.setSelectionRange(0, 5); }")
    page.get_by_role("button", name="Open Zen", exact=True).click()
    page.wait_for_timeout(300)
    template.evaluate("""async box => {
        document.querySelector(".pe-zen").hidePopover();
        await frame();
        box.focus();
        box.setSelectionRange(2, 9);
    }""")
    page.locator(".pe-mini").wait_for()
    assert page.locator(".pe-zen").count() == 0
    page.keyboard.press("Escape")

    # A list opened while its window is still arriving goes by the text, not by the window.
    assert page.evaluate("""async () => {
        const box = document.querySelector(".pe-editor textarea"), panel = box.closest("dialog");
        const arriving = panel.animate([{translate:"0 8px"}, {translate:"0 7px"}], 2000);
        box.value = "";
        box.focus();
        box.setRangeText("__", 0, 0, "end");
        box.dispatchEvent(new InputEvent("input", {bubbles:true}));
        await new Promise(done => setTimeout(done, 300));
        const list = document.querySelector(".pe-suggestions:not([inert])"), {left, top} = list.getBoundingClientRect();
        arriving.cancel();
        return Math.abs(left - parseFloat(list.style.left)) < 1 && Math.abs(top - parseFloat(list.style.top)) < 1;
    }""")
    page.keyboard.press("Escape")

    # The suggestion list appears once and holds still while a word is typed.
    template.fill("")
    template.press("End")
    template.type("__")
    page.locator(".pe-suggestions:not([inert])").wait_for()
    page.wait_for_timeout(250)
    assert page.evaluate("""async () => {
        const box = document.querySelector(".pe-editor textarea"), seen = [];
        for (const letter of "li") {
            box.setRangeText(letter, box.selectionEnd, box.selectionEnd, "end");
            box.dispatchEvent(new InputEvent("input", {bubbles:true}));
            for (let i = 0; i < 4; i++) {
                await frame();
                seen.push(...[...document.querySelectorAll(".pe-suggestions")].map(item => getComputedStyle(item).opacity));
            }
        }
        return seen.length === 8 && seen.every(value => value === "1");
    }""")
    page.keyboard.press("Escape")

    # Long counts stay on their line and move nothing.
    template.fill("a cat")
    assert page.evaluate("""async () => {
        const moved = [];
        for (const badge of document.querySelectorAll(".pe-editor output")) {
            const row = badge.parentElement, places = () => [...row.querySelectorAll("button")].map(item => item.getBoundingClientRect().x);
            const before = places(), height = row.offsetHeight;
            badge.textContent = "a very long count ".repeat(12);
            moved.push(...places().map((x, i) => Math.abs(x - before[i])), row.offsetHeight - height);
        }
        return Math.max(...moved) < 1;
    }""")
    template.evaluate("box => { box.focus(); box.setSelectionRange(0, 0); box.setSelectionRange(0, 5); }")
    page.get_by_role("button", name="Open Zen", exact=True).click()
    page.wait_for_timeout(250)
    assert page.evaluate("""() => {
        for (const button of document.querySelectorAll(".pe-model-picker button")) if (button.textContent === "Done" && button.checkVisibility()) button.click();
        const caption = document.querySelector(".pe-zen-output > .pe-zen-caption"), before = caption.offsetHeight;
        caption.querySelector("small").textContent = "a very long result note ".repeat(12);
        return caption.offsetHeight === before;
    }""")

    # Reduced motion shows and removes everything at once.
    page.keyboard.press("Escape")
    page.emulate_media(reduced_motion="reduce")
    assert page.evaluate("""async () => {
        document.querySelector("[data-action=library]").click();
        await frame();
        const panel = document.querySelector(".pe-library");
        const solid = getComputedStyle(panel).opacity === "1" && !panel.getAnimations().length;
        panel.close();
        await new Promise(done => setTimeout(done, 40));
        return solid && !panel.isConnected;
    }""")
    print("Fade checks passed")
