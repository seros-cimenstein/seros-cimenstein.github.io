"""Record local Level 0 walks. Only the diagnostic start uses roamTo."""
import argparse
import json
import math
import os
from pathlib import Path
from time import monotonic
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright


def drive(page, phone, log, route):
    cdp = page.context.new_cdp_session(page) if phone else None

    def touch(kind, y=None):
        cdp.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': [] if y is None else [{'x': 85, 'y': y, 'id': 1}]})

    def hold(on):
        if not phone:
            (page.keyboard.down if on else page.keyboard.up)('w')
        elif on:
            touch('touchStart', 400)
            touch('touchMove', 347)
        else:
            touch('touchEnd')

    def sample():
        p = page.evaluate('() => ({...__l0.roam(), ms:performance.now()})')
        log['poses'].append(p)
        # Body eases over individual stair risers (0.175 m); never allow flight.
        tolerance = .2 if p.get('grade') or (route and route['family'] == 'approach-hall') else .05
        if p.get('air', True) or abs(p['floor'] - p['feet']) > tolerance or p['ceil'] - p['feet'] < 1.73:
            raise ValueError(f'unsupported pose: {p}')
        return p

    def heading(a, b):
        return math.degrees(math.atan2(b['x'] - a['x'], b['z'] - a['z']))

    def turn(yaw):
        start = sample()['yaw']
        delta = (yaw - start + 180) % 360 - 180
        steps = max(1, math.ceil(abs(delta) / 7))
        for i in range(1, steps + 1):
            page.evaluate('yaw => __l0.look(yaw,0)', start + delta * i / steps)
            page.wait_for_timeout(32)

    opted = log['suite'] == 'history' or log['opted']
    if route is None or log['suite'] != 'comparison':
        page.locator('[data-roam]:visible').first.click()
        page.wait_for_function('__l0.roam() !== null')
        if opted:
            page.locator('#roam-hud-toggle').click()
            page.locator('#hud-settings summary').click()
            page.locator('[name=plain]').uncheck()
            page.locator('[name=echoes]' if route is None else '[name=age]').check()
            page.locator('#roam-hud-toggle').click()
            page.locator('#scene').focus()
        page.wait_for_function('__l0.encounters().running')
        log['entry'] = page.evaluate('__l0.encounters()')
    if route is None:
        import random
        elapsed = 0
        log['events'] = []
        while elapsed < 600:
            hold(True)
            try:
                page.wait_for_timeout(420)
                last = page.evaluate('__l0.roam()')
                while elapsed < 600:
                    page.wait_for_timeout(400)
                    p = page.evaluate('() => ({...__l0.roam(),ms:performance.now()})')
                    log['poses'].append(p)
                    event = page.evaluate('__l0.encounters()')
                    log['events'].append(event)
                    if math.hypot(p['x'] - last['x'], p['z'] - last['z']) < .06:
                        break
                    elapsed = event['active'] if opted else elapsed + (p['ms']-last.get('ms',p['ms']))/1000
                    last = p
                    if random.random() < .026:
                        break
            finally:
                hold(False)
            angle = last['yaw'] + random.choice([-1,1])*random.uniform(55,135)
            page.evaluate('yaw=>__l0.look(yaw,0)',angle)
        return

    points = route['points']
    a = points[0]
    log['diagnosticStart'] = page.evaluate('args => __l0.roamTo(...args)', [a['x'], a['z'], heading(a, points[1]), 0, a['y']])
    page.wait_for_timeout(1200)
    p = sample()
    plan = page.evaluate('p => __l0.quantum(p.x,p.z)', p)
    log['observed'] = plan['stats']
    log['matchesSurvey'] = plan['segs'] == route['segs'] and p['storey'] == route['storey']
    if not log['matchesSurvey']:
        log['mismatch'] = plan['segs']
    for view in ('default', 'alternate'):
        if view == 'alternate':
            page.keyboard.press('v')
            page.keyboard.press('m')
        log[view] = page.evaluate("() => [performance.now(), ...['vhs','mute'].map(k=>document.getElementById('roam-'+k).getAttribute('aria-pressed'))]")
        for target in points[1:] + route['return'][1:]:
            turn(heading(sample(), target))
            start = monotonic()
            hold(True)
            try:
                while True:
                    p = sample()
                    dist = math.hypot(target['x'] - p['x'], target['z'] - p['z'])
                    if dist < .23:
                        break
                    if monotonic() - start > 14:
                        raise ValueError(f'blocked toward {target}, remaining {dist:.2f}m')
                    page.evaluate('yaw => __l0.look(yaw,0)', heading(p, target))
                    page.wait_for_timeout(35)
            finally:
                hold(False)
            page.wait_for_timeout(650)
            if target['y'] > a['y']:
                page.evaluate('yaw => __l0.look(yaw,-31)', heading(sample(), points[-2]))
                page.wait_for_timeout(1800)


def record(browser, args, device, route, opted=False):
    phone = device == 'phone'
    size = dict(width=844, height=480) if phone else dict(width=1120, height=700)
    dest = args.out / device / (route['id'] if route else 'echoes' if opted else 'plain')
    dest.mkdir(parents=True, exist_ok=True)
    ctx = browser.new_context(viewport=size, is_mobile=phone, has_touch=phone,
                              record_video_dir=dest, record_video_size=size)
    log = dict(seed=args.seed, suite=args.suite, opted=opted, poses=[], requests=[], errors=[])
    origin = urlsplit(args.url).netloc

    def audit(req):
        url = urlsplit(req.request.url)
        if url.netloc != origin or '/vibe/' in url.path.lower():
            log['errors'].append('unexpected request: ' + req.request.url)
            req.abort()
        else:
            log['requests'].append(url.path)
            req.continue_()
    ctx.route('**/*', audit)
    page = ctx.new_page()
    page.on('pageerror', lambda exc: log['errors'].append(str(exc)))
    try:
        page.goto(args.url.rstrip('/') + '/?bench')
        page.wait_for_function('window.__l0 && __l0.settled()', timeout=60000)
        page.evaluate('n => __l0.setSeed(n)', args.seed)
        page.wait_for_function('__l0.settled()', timeout=60000)
        drive(page, phone, log, route)
    except Exception as exc:
        log['errors'].append(str(exc))
    finally:
        ctx.close()
        log['video'] = str(page.video.path())
        (dest / 'walk.json').write_text(json.dumps(log))
    print(dest, len(log['poses']), log.get('matchesSurvey'), log['errors'], flush=True)
    return not log['errors'] and log.get('matchesSurvey', True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', required=True)
    parser.add_argument('--seed', type=int, required=True)
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--devices', default='desktop,phone')
    parser.add_argument('--entry', choices=['plain','echoes','both'], default='both')
    parser.add_argument('--suite', choices=['comparison', 'thresholds', 'history', 'exploration'], required=True)
    args = parser.parse_args()
    if urlsplit(args.url).hostname not in ('localhost', '127.0.0.1'):
        parser.error('serve a private runtime export on loopback')
    routes = [None]
    if args.suite != 'exploration':
        source = Path(os.environ['OUT']) / 'sheets' / str(args.seed) / 'routes.json'
        routes = json.loads(source.read_text())['routes']
        pins = {20261109: ['-6,-2', '3,5'], 603821: ['10,11']}.get(args.seed)
        if pins and args.suite == 'comparison':
            routes = [next(r for r in routes if r['id'] == pin) for pin in pins]
        else:
            routes = [next(r for r in routes if r['family'] == f) for f in sorted({r['family'] for r in routes})]
        if not routes:
            parser.error('no completed survey routes')
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path='/usr/bin/chromium', headless=True)
        entries = ([False,True] if args.entry=='both' else [args.entry=='echoes']) if args.suite=='exploration' else [False]
        results = [record(browser, args, device, r, opt) for device in args.devices.split(',') for r in routes for opt in entries]
        browser.close()
    raise SystemExit(0 if all(results) else 1)


if __name__ == '__main__':
    main()
