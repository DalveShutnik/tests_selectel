import http.server
import socketserver
import threading

import pytest

from helpers import EXTENSION_ROOT, Panel, devtools_stub


class _Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(EXTENSION_ROOT), **kwargs)

    def log_message(self, *args):  # тишина в выводе pytest
        pass


@pytest.fixture(scope="session")
def panel_server():
    """Отдаёт файлы расширения по http: ES-модули не грузятся с file://."""
    with socketserver.TCPServer(("127.0.0.1", 0), _Handler) as httpd:
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        yield f"http://127.0.0.1:{httpd.server_address[1]}"
        httpd.shutdown()


@pytest.fixture
def panel(page, panel_server):
    page.add_init_script(devtools_stub())
    page.goto(f"{panel_server}/panel.html")
    page.wait_for_selector("#tokens .token")
    return Panel(page)
