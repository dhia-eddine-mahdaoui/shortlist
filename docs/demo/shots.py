"""Takes the README's screenshots from the real interface, filled with sample.py.

    pip install playwright pillow
    python docs/demo/shots.py

It uses the Chrome that is already installed and never touches your own Shortlist.
"""
import functools
import http.server
import io
import json
import threading
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

import sample

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'docs' / 'img'


class Quiet(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript'}

    def log_message(self, *a):
        pass


def serve():
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(ROOT / 'ui')))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return f'http://127.0.0.1:{srv.server_port}/'


def open_app(pw, url, size, scale=2, jobs=None):
    page = pw.chromium.launch(channel='chrome').new_page(viewport=dict(width=size[0], height=size[1]), device_scale_factor=scale, color_scheme='dark')
    page.route('**/preview.json', lambda r: r.fulfill(json=json.loads(json.dumps(sample.preview(jobs)))))
    page.goto(url)
    page.wait_for_selector('#view-today h1')
    page.wait_for_timeout(500)
    return page


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        page = open_app(pw, serve(), (1280, 800))

        def shot(name):
            page.mouse.move(1279, 799)
            page.wait_for_timeout(250)
            im = Image.open(io.BytesIO(page.screenshot())).convert('RGB')
            im.save(OUT / f'{name}.webp', quality=90, method=6)
            print(name, im.size, (OUT / f'{name}.webp').stat().st_size // 1024, 'KB')

        shot('today')
        page.click('#nav [data-view=jobs]')
        page.wait_for_selector('#j-detail .points')
        page.set_viewport_size(dict(width=1280, height=1000))  # tall enough for the whole match
        shot('match')
        page.set_viewport_size(dict(width=1280, height=800))
        page.click('#nav [data-view=apps]')
        shot('applications')
        page.click('#nav [data-view=insights]')
        shot('insights')


if __name__ == '__main__':
    main()
