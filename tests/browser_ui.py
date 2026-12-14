"""Browser smoke test. Run with uv run --with playwright tests/browser_ui.py --help."""
import argparse
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
SIZES = (320, 390, 768, 820, 1068, 1440)


def local_assets(route):
    """Preview the working tree over the configured server's read-only APIs."""
    path = urlsplit(route.request.url).path
    if path in ("/", "/grammar", "/lptd", "/admin"):
        path = ("/index" if path == "/" else path) + ".html"
    public = ROOT / "public"
    file = (public / path.lstrip("/")).resolve()
    if (file.is_relative_to(public) and file.is_file()
            and file.suffix in {".js", ".css", ".html", ".png", ".woff2", ".json"}):
        route.fulfill(path=file)
    else:
        route.continue_()


def widths(page, label):
    page.evaluate("document.fonts.ready")
    for width in SIZES:
        page.set_viewport_size({"width": width, "height": 844})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), (label, width)
    print(label, "layout OK", flush=True)


def voice_row(page):
    rects = page.locator(".voice-regions button").evaluate_all(
        "buttons => buttons.map(b => b.getBoundingClientRect().toJSON())"
    )
    assert len(rects) == 4
    for key in ("top", "width", "height"):
        values = [rect[key] for rect in rects]
        assert max(values) - min(values) < 1, rects
    assert rects[0]["height"] >= 44
    return rects[0]["top"]


def run(browser, base, preview):
    page = browser.new_page(viewport={"width": 390, "height": 844}, reduced_motion="reduce")
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    if preview:
        page.route(base + "/**", local_assets)
    # Avoid invoking a native share sheet or writing to the system clipboard.
    page.add_init_script("""Object.defineProperty(navigator, "share", {
        value: async data => { window.shared = data.url; }
    })""")
    page.set_default_timeout(12000)
    loc = page.locator

    def visit(path, ready):
        page.goto(base + path, wait_until="domcontentloaded")
        loc(ready).first.wait_for()

    visit("/", ".home-word-actions")
    widths(page, "home")
    page.keyboard.press("/")
    expect(loc("#term")).to_be_focused()
    loc("#term").fill("lear")
    loc("#suggestions li").first.wait_for()
    page.keyboard.press("ArrowDown")
    chosen = loc("#suggestions [aria-selected=true]").inner_text()
    page.keyboard.press("Enter")
    expect(loc(".word-title h1")).to_have_text(chosen)
    # No external audio requests on lookup. A missing third-party track must
    # leave the dictionary usable without playing a substitute voice.
    oxford_requests = []

    def missing_recording(route):
        oxford_requests.append(route.request.url)
        route.fulfill(status=404, body="")

    page.route("https://www.oxfordlearnersdictionaries.com/**", missing_recording)
    visit("/?q=opportunity", ".voice-regions")
    expect(loc(".human-btn")).to_have_count(2)
    expect(loc(".voice-status")).not_to_contain_text("Đang kiểm tra")
    widths(page, "opportunity")
    expect(loc(".oxford-play")).to_have_count(2)
    assert not oxford_requests
    loc(".oxford-play[data-region=uk]").click()
    expect(loc(".oxford-feedback")).to_contain_text("Không phát được")
    assert len(oxford_requests) == 1
    assert oxford_requests[0].endswith("/uk_pron/o/opp/oppor/opportunity__gb_1.mp3")
    expect(loc(".oxford-play[aria-busy=true]")).to_have_count(0)
    expect(loc(".oxford-row a")).to_have_attribute(
        "href", "https://www.oxfordlearnersdictionaries.com/search/english/?q=opportunity"
    )
    # Restore the normal layout for the viewport checks.
    visit("/?q=opportunity", ".voice-regions")
    page.evaluate("document.fonts.ready")
    for width in SIZES:
        page.set_viewport_size({"width": width, "height": 844})
        for gender in ("m", "f"):
            page.evaluate("scrollTo(0, 0)")
            top = voice_row(page)
            loc(f".voice-toggle [value={gender}]").click()
            assert abs(voice_row(page) - top) < 1, width
            expect(loc(f".voice-regions [data-gender={gender}]")).to_have_count(4)
            expect(loc(".voice-status")).to_have_count(1)
            assert loc(".sense-item").first.bounding_box()["y"] < 780
    loc(".voice-toggle [value=m]").click()
    loc("[data-accent=us]").click()
    page.wait_for_function("window.__lastPlayback?.duration > 0", timeout=25000)
    assert "accent=us" in page.evaluate("window.__lastPlayback.url")
    loc(".save-btn").click()
    expect(loc(".save-btn")).to_have_attribute("aria-pressed", "true")
    expect(loc("#shelf .chip-saved").first).to_have_text("opportunity")
    loc(".share-btn").click()
    assert page.evaluate("window.shared").endswith("?q=opportunity")
    assert "q=opportunity" in loc(".share-preview").get_attribute("href")
    loc(".more-ipa summary").click()
    expect(loc(".recording-credit a").first).to_be_visible()
    # Reproduce the mixed cached / online state without touching the server's cache.
    status_path = base + "/api/tts/status?*"
    delayed = []
    page.route(status_path, lambda r: delayed.append(r))
    page.set_viewport_size({"width": 320, "height": 844})
    visit("/?q=opportunity", ".voice-regions")
    expect(loc(".voice-status")).to_contain_text("Đang kiểm tra")
    page.evaluate("document.fonts.ready")
    initial_top = voice_row(page)
    initial_definition = loc(".sense-item").first.bounding_box()["y"]
    assert delayed
    delayed.pop().fulfill(json={"voices": [
        {"accent": "us", "gender": "m", "cached": True, "source": {"engine": "edge-tts"}},
        {"accent": "us", "gender": "f", "cached": False, "offline_fallback": False},
    ]})
    expect(loc(".voice-status")).to_contain_text("Microsoft Neural")
    assert abs(voice_row(page) - initial_top) < 1
    assert abs(loc(".sense-item").first.bounding_box()["y"] - initial_definition) < 1
    loc(".voice-toggle [value=f]").click()
    expect(loc(".voice-status")).to_contain_text("Cần mạng")
    assert abs(voice_row(page) - initial_top) < 1
    assert abs(loc(".sense-item").first.bounding_box()["y"] - initial_definition) < 1
    page.unroute(status_path)
    print("Delayed status and gender switch OK", flush=True)
    visit("/?q=run", ".pos-tab")
    loc(".oxford-play[data-region=us]").click()
    expect(loc(".oxford-feedback")).to_contain_text("Không phát được")
    assert oxford_requests[-1].endswith("/us_pron/r/run/run__/run__us_1.mp3")
    loc(".pos-tab").first.focus()
    page.keyboard.press("ArrowRight")
    expect(loc(".pos-tab").nth(1)).to_have_attribute("aria-selected", "true")
    widths(page, "run")
    visit("/?q=zzzzzzqzxzz", "#status")
    expect(loc("#status")).to_contain_text("Chưa tìm thấy")

    visit("/grammar", "#lesson h2")
    widths(page, "grammar")
    for field, correct in enumerate((1, 0, 2)):
        loc(".grammar-quiz fieldset").nth(field).locator("input").nth(correct).check()
    loc(".grammar-actions button[type=submit]").click()
    expect(loc(".quiz-score")).to_contain_text("3/3")
    assert loc("#course-progress").evaluate("el => el.value") == 1
    loc(".grammar-next").click()
    expect(loc("#lesson h2")).to_have_text("Hiện tại đơn")
    loc("#lesson-search").fill("zzzz")
    expect(loc("#lesson-list")).to_contain_text("Chưa tìm thấy")

    page.set_viewport_size({"width": 390, "height": 844})
    visit("/lptd", "#unit-title")
    expect(loc(".voice-options")).not_to_have_attribute("open", "")
    loc("#voice-description").click()
    voice_row(page)
    loc(".voice-toggle [value=m]").click()
    expect(loc("#voice-description")).to_contain_text("Nam")
    loc("#voice-description").click()
    loc("#next-sent").click()
    expect(loc("#sent-counter")).to_contain_text("2 /")
    loc("#dictation-input").fill("practice")
    page.keyboard.press("Enter")
    expect(loc("#diff-box")).to_be_visible()
    loc("[data-mode=dictation]").focus()
    page.keyboard.press("ArrowRight")
    loc("#reading-body .word-btn").first.click()
    expect(loc("#word-pop")).to_be_visible()
    expect(loc("#word-pop .oxford-row a")).to_be_visible()
    page.keyboard.press("Escape")
    widths(page, "reading")
    loc("#toggle-materials-btn").click()
    expect(loc("#materials-panel")).to_be_visible()
    loc("[data-ws=reading]").click()
    widths(page, "worksheet")
    loc("#close-materials-btn").click()
    loc("[data-book='2']").click()
    expect(loc("#unit-badge")).to_contain_text("Book 2")

    visit("/admin", "#login-card")
    widths(page, "login")
    # Only supply a client-side session fixture. Never send login or write requests.
    page.route(base + "/api/admin/me", lambda r: r.fulfill(json={"authenticated": True}))
    page.reload()
    loc("#admin-tbody tr").first.wait_for()
    widths(page, "admin")
    loc("#filter-units").fill("zzzzzz")
    expect(loc("#admin-tbody")).to_contain_text("Không tìm thấy")
    loc("#new-unit-btn").click()
    expect(loc("#editor-card")).to_be_visible()
    widths(page, "editor")
    assert not errors, errors
    print("PASS", base, "preview" if preview else "live")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", default="http://127.0.0.1:8471")
    parser.add_argument("--channel", help="Installed Chromium channel, e.g. msedge")
    parser.add_argument("--preview", action="store_true", help="Serve UI assets from public/")
    args = parser.parse_args()
    with sync_playwright() as engine:
        run(engine.chromium.launch(channel=args.channel), args.base.rstrip("/"), args.preview)
