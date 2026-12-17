#!/usr/bin/env python3
"""Browser check for the front door: Level 0 at /, its Still mode and the CSS-room fallback.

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


async def front(browser, url, origin, viewport, tag):
    ctx = await browser.new_context(viewport=viewport, service_workers='block',
                                    is_mobile=viewport is PHONE, has_touch=viewport is PHONE)
    page = await ctx.new_page()
    log = watch(page, origin)
    await page.goto(url, wait_until='load')
    try:
        await page.wait_for_function("document.documentElement.matches('.world.scene-ready')", timeout=30000)
        ready = True
    except Exception:
        ready = False
    check(ready, f'{tag}: html.world.scene-ready not reached in 30 s')
    engine = [u for u in log['urls'] if ENGINE.search(urllib.parse.urlparse(u).path)]
    check(engine, f'{tag}: no engine scripts requested')
    check(not log['foreign'](), f'{tag}: requests to other origins: {log["foreign"]()}')
    check(not log['errors'], f'{tag}: console errors: {log["errors"]}')
    opt = await page.evaluate('''() => Array.from(document.querySelectorAll('a'))
      .filter((a) => /level0|^\\.\\/$/.test(a.getAttribute('href') || '')).map((a) => a.textContent.trim())''')
    check(not opt, f'{tag}: plain-page / opt-in links left: {opt}')
    fonts = await page.evaluate('''async () => { await document.fonts.ready; return document.fonts.check('16px "Clark Hand"'); }''')
    check(fonts, f'{tag}: Clark Hand not loaded')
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
    await page.goto(url, wait_until='load')
    await page.wait_for_timeout(5000)
    cls = await page.evaluate('document.documentElement.className')
    check(not re.search(r'\b(world|still)\b', cls), f'without renderer: html class {cls!r}')
    check(await page.locator('#name').is_visible(), 'without renderer: #name not visible')
    check(await page.evaluate("getComputedStyle(document.querySelector('.matrix')).display") == 'none',
          'without renderer: .matrix is displayed')
    await ctx.close()


async def reduced(browser, url):
    ctx = await browser.new_context(viewport=DESKTOP, service_workers='block', reduced_motion='reduce')
    page = await ctx.new_page()
    await page.goto(url, wait_until='domcontentloaded')
    check(await page.evaluate("document.documentElement.classList.contains('still')"),
          'reduced motion: html lacks class still')
    await ctx.close()


async def offline(browser, url):
    ctx = await browser.new_context(viewport=DESKTOP)
    page = await ctx.new_page()
    await page.goto(url, wait_until='load')
    await page.evaluate('navigator.serviceWorker.ready.then(() => true)')
    log = watch(page, urllib.parse.urlsplit(url).scheme + '://' + urllib.parse.urlsplit(url).netloc)
    await page.goto(urllib.parse.urljoin(url, '?bench'))
    await page.wait_for_function('window.__l0 && __l0.settled()')
    await page.wait_for_function('''async () => {
      const files = performance.getEntriesByType('resource').filter(e=>/\\/(level0|shared)\\/.*\\.js/.test(e.name));
      return files.length > 10 && (await Promise.all(files.map(e=>caches.match(e.name)))).every(Boolean);
    }''')
    async def walk():
        await page.locator('[data-roam]:visible').first.click()
        await page.keyboard.down('w')
        await page.wait_for_timeout(1200)
        await page.keyboard.up('w')
        await page.wait_for_timeout(2400)
        return await page.evaluate('__l0.roam()')
    check(await page.evaluate('__l0.checkpoint()') == 'fresh', 'expected fresh origin')
    before = await walk()
    check(await page.evaluate('__l0.checkpoint()') == 'saved', 'grounded checkpoint missing')
    keys = await page.evaluate('caches.keys()')
    check(keys == ['seref-portfolio-v83'], f'sw: cache keys {keys}')
    await ctx.set_offline(True)
    try:
        await page.reload(wait_until='load')
        check(await page.locator('#name').is_visible(), 'sw offline: #name not visible')
        await page.wait_for_function('window.__l0 && __l0.settled()')
        check(await page.evaluate('__l0.checkpoint()') == 'restored', 'offline restore failed')
        await page.locator('[data-roam]:visible').first.click()
        at = await page.evaluate('__l0.roam()')
        check(math.dist([at['x'], at['z']], [before['x'], before['z']]) < .05, 'offline pose differs')
        await page.keyboard.down('s')
        await page.wait_for_timeout(900)
        await page.keyboard.up('s')
        end = await page.evaluate('__l0.roam()')
        check(math.dist([at['x'], at['z']], [end['x'], end['z']]) > .2, 'offline movement blocked')
        check(not log['foreign']() and not any('/vibe/' in u for u in log['urls']), 'unexpected offline assets')
    except Exception as e:
        check(False, f'sw offline reload failed: {e}')
    await ctx.set_offline(False)
    # Simulate a refused write. Reload must still read the last complete record.
    await page.evaluate("""() => { IDBObjectStore.prototype.put = () => { throw new DOMException('full','QuotaExceededError'); }; }""")
    await page.keyboard.press('Escape')
    await page.wait_for_function("__l0.checkpoint() === 'unavailable'")
    await page.reload()
    await page.wait_for_function('window.__l0 && __l0.settled()')
    check(await page.evaluate('__l0.checkpoint()') == 'restored', 'quota lost previous record')
    for bad in ('seed', 'malformed'):
        await page.evaluate('''bad=>new Promise((ok,fail)=>{
          const req=indexedDB.open('level0-world');
          req.onsuccess=()=>{
            const tx=req.result.transaction('checkpoint','readwrite'), store=tx.objectStore('checkpoint');
            tx.oncomplete=ok;tx.onabort=fail;
            const read=store.get('active');
            read.onsuccess=()=>store.put(bad==='seed'?JSON.stringify({...JSON.parse(read.result),seed:-1}):'{','active');
          };
        })''', bad)
        await page.reload()
        await page.wait_for_function('window.__l0 && __l0.settled()')
        check(await page.evaluate('__l0.checkpoint()') == 'invalid', f'accepted {bad} save')
    await page.add_init_script("Object.defineProperty(window,'indexedDB',{get(){throw new Error('denied')}})")
    await page.reload()
    await page.wait_for_function('window.__l0 && __l0.settled()')
    check(await page.evaluate('__l0.checkpoint()') == 'invalid', 'indexedDB denial did not fall back')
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
    await page.goto(url + '?bench', wait_until='load')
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
    await page.goto(url, wait_until='load')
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


async def touch_stick(browser, url):
    ctx = await browser.new_context(viewport=PHONE, is_mobile=True, has_touch=True, service_workers='block')
    page = await ctx.new_page()
    await page.goto(url + '?bench')
    await page.wait_for_function('window.__l0')
    await page.evaluate('__l0.roamTo(6, 6, 0, 0, 0)')
    stick = page.locator('.stick')
    await stick.wait_for(state='visible')
    session = await ctx.new_cdp_session(page)

    async def touch(kind, *points):
        await session.send('Input.dispatchTouchEvent', {
            'type': kind, 'touchPoints': [{'x': x, 'y': y, 'id': i + 1} for i, (x, y) in enumerate(points)]})

    async def geometry():
        return await stick.evaluate("""el => {
          const r = el.getBoundingClientRect(), k = new DOMMatrix(getComputedStyle(el.querySelector('.stick-knob')).transform);
          return [r.x + r.width / 2, r.y + r.height / 2, k.e, k.f];
        }""")

    await touch('touchStart', (70, 360))
    await touch('touchMove', (310, 360))
    x, y, dx, dy = await geometry()
    check(abs(x - 70) < 1 and abs(y - 360) < 1 and 51 <= dx <= 53 and dy == 0,
          f'touch: overdrag moved the base or escaped the ring: {(x, y, dx, dy)}')
    await touch('touchMove', (70, 360))
    check((await geometry())[2:] == [0, 0], 'touch: returning to the original anchor is not neutral')
    await touch('touchEnd')
    await touch('touchStart', (130, 400))
    x, y, dx, dy = await geometry()
    check(abs(x - 130) < 1 and abs(y - 400) < 1 and dx == dy == 0, 'touch: new press did not re-anchor')
    await touch('touchMove', (130, 252))
    await page.wait_for_timeout(700)
    await touch('touchMove', (130, 250))
    check(await stick.evaluate("el => el.classList.contains('locked')"), 'touch: anchored forward hold did not lock run')
    await touch('touchMove', (130, 400))
    check(not await stick.evaluate("el => el.classList.contains('locked')"), 'touch: returning to neutral kept auto-run')
    await touch('touchCancel')
    check(not await stick.evaluate("el => el.classList.contains('active')"), 'touch: cancel left stick active')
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
            await front(browser, url, origin, DESKTOP, '/ 1440x900')
            await front(browser, url, origin, PHONE, '/ 390x844')
            await bench(browser, url, origin)
            await broken_engine(browser, url)
            await reduced(browser, url)
            await offline(browser, url)
            await entry(browser, url)
            await touch_stick(browser, url)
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
