"""Run in Spyder (F5) or Python. Stop the script when finished."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import webbrowser

ROOT = Path(__file__).resolve().parents[1]
PORT = 8000  # Use 0 for a free port. Saved routes are specific to the port.


class LocalSite(SimpleHTTPRequestHandler):
    def do_GET(self):
        path = Path(self.translate_path(self.path)).resolve()
        if path == ROOT:
            path = ROOT / 'index.html'
        if (ROOT not in path.parents or path.is_dir()
                or any(p.startswith('.') for p in path.relative_to(ROOT).parts)):
            self.send_error(404)
            return
        super().do_GET()

    def do_HEAD(self):
        self.send_error(405)


if __name__ == '__main__':
    handler = partial(LocalSite, directory=str(ROOT))
    with ThreadingHTTPServer(('127.0.0.1', PORT), handler) as server:
        url = f'http://127.0.0.1:{server.server_port}/'
        print('Longshank is at', url, flush=True)
        webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
