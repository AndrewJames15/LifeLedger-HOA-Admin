from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


class LocalHandler(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        '.js': 'text/javascript',
        '.mjs': 'text/javascript',
    }

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()


if __name__ == '__main__':
    root = Path(__file__).resolve().parent.parent
    handler = partial(LocalHandler, directory=root)
    with ThreadingHTTPServer(('127.0.0.1', 8080), handler) as server:
        print('Open http://127.0.0.1:8080/ in your browser.', flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
