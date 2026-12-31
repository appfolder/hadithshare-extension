from http.server import *
class H(BaseHTTPRequestHandler):
    def do_GET(s):
        print('REQ', s.path, '| cookie:', s.headers.get('Cookie'), flush=True)
        s.send_response(200); s.send_header('Content-Type','text/html')
        if 'pose' in s.path: s.send_header('Set-Cookie','essai=1; Path=/; Max-Age=3600')
        s.end_headers(); s.wfile.write(b'<title>page</title><h1>ok</h1>')
    def log_message(*a): pass
ThreadingHTTPServer(('127.0.0.1',8099),H).serve_forever()
