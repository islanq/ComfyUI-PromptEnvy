"""Shared setup for the optional Chromium tests."""
from functools import partial
from pathlib import Path

web = Path(__file__).resolve().parents[1] / "web"
extension = "http://local.test/extensions/ComfyUI-PromptEnvy/"
system_chromium = Path("/usr/bin/chromium")


def launch(playwright):
    if system_chromium.exists():
        browser = playwright.chromium.launch(executable_path=str(system_chromium), args=["--no-sandbox"])
    else:
        browser = playwright.chromium.launch()
    # Windows open and close at once, so tests don't measure one on its way. Tests of the motion turn it back on.
    browser.new_page = partial(browser.new_page, reduced_motion="reduce")
    return browser


def serve_extension(page):
    """Serve web/ where ComfyUI does, with its app and api modules backed by window.app and window.api."""
    def serve(route):
        file = web / route.request.url.removeprefix(extension).split("?")[0]
        if file.is_file():
            route.fulfill(path=file)
        else:
            route.fulfill(status=404)
    page.route(extension + "**", serve)
    page.route("http://local.test/scripts/*.js", lambda route: route.fulfill(
        content_type="text/javascript", body="export const {0} = window.{0};".format(Path(route.request.url).stem)))
