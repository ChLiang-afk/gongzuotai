"""Local-only preview. Never forwards a request to a production API."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit, unquote
import json
import os

ROOT = Path(__file__).resolve().parents[1]
STATIC = {'index.html', 'lowfan.js', 'lowfan.json', 'wechat-import.html',
          'gpt-wechat-final-guide.md', 'wechat-import-guide-v22.md',
          'wechat-import-guide.md', 'gpt-drafts-v2-openapi.json',
          'gpt-drafts-openapi.json'}

class Handler(SimpleHTTPRequestHandler):
    def do_GET(self):
        path = unquote(urlsplit(self.path).path)
        if path.startswith('/gongzuotai/api/'):
            return self.block_api()
        relative = path.removeprefix('/gongzuotai/').lstrip('/') or 'index.html'
        file = (ROOT / relative).resolve()
        if not file.is_relative_to(ROOT) or not file.is_file():
            return self.send_error(404)
        if relative not in STATIC and not (relative.startswith('operations/') and file.suffix in {'.js', '.css', '.txt'}):
            return self.send_error(404)
        self.path = '/' + relative
        super().do_GET()

    def do_POST(self):
        self.block_api()

    def block_api(self):
        data = json.dumps({'error': 'isolated_preview', 'message': '隔离预览，不连接真实公众号'} , ensure_ascii=False).encode()
        self.send_response(403)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

if __name__ == '__main__':
    os.chdir(ROOT)
    ThreadingHTTPServer(('127.0.0.1', 18827), Handler).serve_forever()
