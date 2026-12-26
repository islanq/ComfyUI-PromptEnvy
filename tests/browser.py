"""Shared setup for the optional Chromium tests."""
from pathlib import Path

web = Path(__file__).resolve().parents[1] / "web"
extension = "http://local.test/extensions/ComfyUI-PromptEnvy/"
system_chromium = Path("/usr/bin/chromium")


def launch(playwright):
    if system_chromium.exists():
        return playwright.chromium.launch(executable_path=str(system_chromium), args=["--no-sandbox"])
    return playwright.chromium.launch()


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
