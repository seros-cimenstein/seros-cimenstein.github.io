#!/usr/bin/env python3
"""Browser check for the front door: the plain recruiter page at / and the opt-in walk.

Python Playwright drives /usr/bin/chromium headless (the bundled builds do not launch here).
Serve the repo first (python3 -m http.server 8417), then: python3 tools/page/page-check.py.
Prints "PAGE ok: N checks" and exits 0, or prints each failure and exits 1.
"""
import argparse
import asyncio
import math
import re
import sys
import urllib.parse

from playwright.async_api import async_playwright

CHROMIUM = '/usr/bin/chromium'
ENGINE = re.compile(r'/(shared|level0)/.+\.js(\?|$)')
LINKEDIN = 'https://www.linkedin.com/in/%C5%9Feref-%C3%A7imen-b1bb43201'
DESKTOP = {'width': 1440, 'height': 900}
PHONE = {'width': 390, 'height': 844}

passed = 0
failures = []


def check(ok, what):
    global passed
    if ok:
        passed += 1
    else:
        failures.append(what)


def watch(page, origin):
    """Collect requests and console errors of one page."""
    log = {'urls': [], 'errors': []}
    page.on('request', lambda r: log['urls'].append(r.url))
    page.on('console', lambda m: m.type == 'error' and log['errors'].append(m.text))
    page.on('pageerror', lambda e: log['errors'].append(str(e)))
    log['foreign'] = lambda: [u for u in log['urls'] if not u.startswith(origin) and not u.startswith('data:')]
    return log


async def plain(browser, url, origin, viewport, tag):
    ctx = await browser.new_context(viewport=viewport, service_workers='block',
                                    is_mobile=viewport is PHONE, has_touch=viewport is PHONE)
    page = await ctx.new_page()
    log = watch(page, origin)
    await page.goto(url, wait_until='load')
    await page.wait_for_timeout(500)
    engine = [u for u in log['urls'] if ENGINE.search(urllib.parse.urlparse(u).path)]
    check(not engine, f'{tag}: engine scripts requested: {engine}')
    check(not log['foreign'](), f'{tag}: requests to other origins: {log["foreign"]()}')
    check(not log['errors'], f'{tag}: console errors: {log["errors"]}')
    fold = await page.evaluate('''() => {
      const q = {
        name: '#name',
        cv: '.ident a[href="Seref_Cimen_CV.pdf"]',
        email: '.ident a[href^="mailto:"]',
        github: '.ident a[href="https://github.com/seros-cimenstein"]',
      };
      const out = {};
      for (const [k, s] of Object.entries(q)) {
        const el = document.querySelector(s);
        out[k] = !!el && el.getBoundingClientRect().top < innerHeight;
      }
      return out;
    }''')
    for k, ok in fold.items():
        check(ok, f'{tag}: {k} not above the fold')
    check(await page.evaluate("document.documentElement.classList.contains('plain')"), f'{tag}: html lacks class plain')
    check(await page.evaluate("getComputedStyle(document.querySelector('.matrix')).display") == 'none',
          f'{tag}: .matrix is displayed')
    fonts = await page.evaluate('''async () => { await document.fonts.ready; return document.fonts.check('16px "Clark Hand"'); }''')
    check(fonts, f'{tag}: Clark Hand not loaded')
    family = await page.evaluate("getComputedStyle(document.querySelector('.card > p')).fontFamily")
    check('system-ui' in family, f'{tag}: .card > p font is {family!r}, not sans')
    if viewport is DESKTOP:
        counts = await page.evaluate('''() => ({
          projects: document.querySelectorAll('[data-panel="project"]').length,
          tags: document.querySelectorAll('[data-tags]').length,
          filters: document.querySelectorAll('#filters').length,
        })''')
        check(counts['projects'] == 6, f'{tag}: {counts["projects"]} project panels, want 6')
        check(counts['tags'] == 0, f'{tag}: {counts["tags"]} [data-tags] left')
        check(counts['filters'] == 0, f'{tag}: #filters still present')
        check(await page.locator(f'a[href="{LINKEDIN}"]').count() > 0, f'{tag}: no LinkedIn link')
    else:
        dock = await page.evaluate('''() => Array.from(document.querySelectorAll('.dock > *'))
          .filter((el) => el.getClientRects().length).map((el) => el.textContent.trim())''')
        check(dock == ['Work', 'Profile', 'Contact', 'CV · PDF'], f'{tag}: dock items {dock}')
        check(await page.locator('#rchip-toggle').count() == 0, f'{tag}: #rchip-toggle exists')
    await ctx.close()


async def bench(browser, url, origin):
    ctx = await browser.new_context(viewport=DESKTOP, service_workers='block')
    page = await ctx.new_page()
    log = watch(page, origin)
    # Arriving with #work lands on the first project paper (world.js anchorPanel). The header
    # link's smooth walk is not used here: in headless Chromium a relayout cancels it midway.
    await page.goto(url + '?bench#work', wait_until='load')
    try:
        await page.wait_for_function("document.documentElement.matches('.world.scene-ready')", timeout=10000)
        ready = True
    except Exception:
        ready = False
    check(ready, '?bench: html.world.scene-ready not reached in 10 s')
    if ready:
        check(await page.evaluate("getComputedStyle(document.getElementById('rchip')).display") == 'none',
              '?bench: #rchip is displayed')
        await page.wait_for_timeout(3000)
        shown = await page.evaluate("window.__l0.shownCore().filter((e) => e.shown).map((e) => e.key)")
        check(any(k.startswith('project ') for k in shown), f'?bench#work: no project panel shown: {shown}')
    check(not log['errors'], f'?bench: console errors: {log["errors"]}')
    await ctx.close()


async def broken_engine(browser, url):
    ctx = await browser.new_context(viewport=DESKTOP, service_workers='block')
    page = await ctx.new_page()
    await page.route(re.compile(r'/level0/render/.+\.js(\?|$)'), lambda route: route.abort())
    await page.goto(url + '?level0', wait_until='load')
    await page.wait_for_timeout(5000)
    cls = await page.evaluate('document.documentElement.className')
    check(not re.search(r'\b(world|still)\b', cls), f'?level0 without renderer: html class {cls!r}')
    check(await page.locator('#name').is_visible(), '?level0 without renderer: #name not visible')
    await ctx.close()


async def reduced(browser, url):
    ctx = await browser.new_context(viewport=DESKTOP, service_workers='block', reduced_motion='reduce')
    page = await ctx.new_page()
    await page.goto(url + '?level0', wait_until='domcontentloaded')
    check(await page.evaluate("document.documentElement.classList.contains('still')"),
          '?level0 with reduced motion: html lacks class still')
    await ctx.close()


async def offline(browser, url):
    ctx = await browser.new_context(viewport=DESKTOP)
    page = await ctx.new_page()
    await page.goto(url, wait_until='load')
    await page.evaluate('navigator.serviceWorker.ready.then(() => true)')
    keys = await page.evaluate('caches.keys()')
    check(keys == ['seref-portfolio-v35'], f'sw: cache keys {keys}')
    await ctx.set_offline(True)
    try:
        await page.reload(wait_until='load')
        check(await page.locator('#name').is_visible(), 'sw offline: #name not visible')
    except Exception as e:
        check(False, f'sw offline reload failed: {e}')
    await ctx.set_offline(False)
    res = await page.goto(urllib.parse.urljoin(url, 'no-such-page.html'))
    check(res is not None and res.status == 404, f'sw: missing page status {res and res.status}')
    await ctx.close()


# The same idle counters as jank-check.py: every rAF request and every canvas write.
IDLE = """(() => { window.__idle = { raf: 0, writes: 0 };
  const r = window.requestAnimationFrame;
  window.requestAnimationFrame = function (cb) { window.__idle.raf++; return r.call(window, cb); };
  const put = CanvasRenderingContext2D.prototype.putImageData;
  CanvasRenderingContext2D.prototype.putImageData = function (img, x, y) {
    window.__idle.writes++; return put.call(this, img, x, y); }; })()"""


async def entry(browser, url):
    """Room 0: a held W lets the opening glide turn to the west doorway, then walks on it."""
    ctx = await browser.new_context(viewport=DESKTOP, service_workers='block')
    page = await ctx.new_page()
    await page.goto(url + '?level0&bench', wait_until='load')
    await page.wait_for_function('window.__l0 && window.__l0.settled()', timeout=30000)
    p0 = await page.evaluate('__l0.poses()[0]')
    x, z = p0['x'], p0['z']
    check(2 <= x < 10 and 2 <= z < 10, f'entry: pose 0 ({x:.2f}, {z:.2f}) is not in Room 0')
    await page.focus('#scene')
    await page.keyboard.down('KeyW')
    await page.wait_for_timeout(1200)
    yaw = await page.evaluate('__l0.roam() && __l0.roam().yaw')
    await page.keyboard.up('KeyW')
    want = math.degrees(math.atan2(1 - x, 5 - z))
    off = None if yaw is None else ((yaw - want + 180) % 360 + 360) % 360 - 180
    check(off is not None and abs(off) < 1.5, f'entry: held W walked at yaw {yaw}, doorway is {want:.1f}')
    await ctx.close()


async def roam_body(browser, url, origin):
    """Free roam has a body while walking and a live tape at rest, with no script running."""
    ctx = await browser.new_context(viewport=DESKTOP, service_workers='block')
    page = await ctx.new_page()
    log = watch(page, origin)
    await page.goto(url + '?level0', wait_until='load')
    await page.wait_for_function("document.documentElement.matches('.world.scene-drawn')", timeout=30000)
    await page.focus('#scene')
    await page.keyboard.down('KeyW')
    seen = set()
    for _ in range(25):
        await page.wait_for_timeout(80)
        t = await page.evaluate("(document.querySelector('.world-canvas-fast') || {style: {}}).style.transform || ''")
        if t:
            seen.add(t)
    await page.keyboard.up('KeyW')
    check(len(seen) >= 3, f'roam: {len(seen)} distinct moving-frame transforms, want >= 3')
    await page.wait_for_timeout(4000)
    mode = await page.evaluate("document.getElementById('cam-mode').textContent")
    check(mode == 'PLAY \u25B8', f'roam at rest: #cam-mode is {mode!r}')
    check(await page.evaluate("document.documentElement.classList.contains('roam-idle')"),
          'roam at rest: html lacks class roam-idle')
    await page.evaluate(IDLE)
    await page.wait_for_timeout(2000)
    idle = await page.evaluate('window.__idle')
    check(idle['raf'] == 0 and idle['writes'] == 0, f'roam at rest: not idle {idle}')
    check(await page.evaluate("document.getAnimations().some((a) => a.animationName === 'l0-breathe')"),
          'roam at rest: no l0-breathe animation')
    check(not log['errors'], f'roam: console errors: {log["errors"]}')
    await ctx.close()


async def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--url', default='http://127.0.0.1:8417/')
    url = ap.parse_args().url
    if not url.endswith('/'):
        url += '/'
    parts = urllib.parse.urlparse(url)
    origin = f'{parts.scheme}://{parts.netloc}/'
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(executable_path=CHROMIUM, headless=True)
        try:
            await plain(browser, url, origin, DESKTOP, '/ 1440x900')
            await plain(browser, url, origin, PHONE, '/ 390x844')
            await bench(browser, url, origin)
            await broken_engine(browser, url)
            await reduced(browser, url)
            await offline(browser, url)
            await entry(browser, url)
            await roam_body(browser, url, origin)
        finally:
            await browser.close()
    if failures:
        for f in failures:
            print('FAIL', f)
        sys.exit(1)
    print(f'PAGE ok: {passed} checks')


if __name__ == '__main__':
    asyncio.run(main())
