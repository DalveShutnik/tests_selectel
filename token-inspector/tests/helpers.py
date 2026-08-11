"""Заглушки и утилиты для тестов панели Token Inspector.

Панель — обычная веб-страница, поэтому её можно открыть в Playwright,
подменив API `chrome.devtools.*` заглушкой, и проверить поведение UI.
"""
import json
from pathlib import Path

EXTENSION_ROOT = Path(__file__).resolve().parent.parent

ACCOUNT_TOKEN = "gAAAAABmAccountTokenValue0123456789abcdef"
PROJECT_TOKEN = "gAAAAABmProjectTokenValue0123456789abcdef"
PROJECT_ID = "1a2b3c4d-1111-2222-3333-444455556666"

DEFAULT_STORAGE = [
    {"area": "localStorage", "key": "accountToken", "value": ACCOUNT_TOKEN},
    {"area": "localStorage", "key": f"project_token_{PROJECT_ID}", "value": PROJECT_TOKEN},
    {"area": "localStorage", "key": "currentProjectId", "value": PROJECT_ID},
]

_STUB = """
window.chrome = {
  storage: { local: { get: async () => ({}), set: async () => {} } },
  devtools: {
    panels: { create: () => {}, themeName: 'default' },
    network: {
      onRequestFinished: { addListener: () => {} },
      onNavigated: { addListener: () => {} },
    },
    inspectedWindow: {
      eval: (expr, cb) => cb({ origin: 'https://my.selectel.ru', entries: %s }, null),
    },
  },
};
"""


def devtools_stub(storage=None):
    return _STUB % json.dumps(DEFAULT_STORAGE if storage is None else storage)


class Panel:
    """Обёртка над открытой панелью: умеет подсовывать ей сетевые запросы."""

    def __init__(self, page):
        self.page = page

    def push(self, *entries):
        self.page.evaluate(
            """(items) => {
                window.__tiQueue = window.__tiQueue || [];
                items.forEach((har) => window.__tiQueue.push({ type: 'request', har }));
                window.__tiDrain();
            }""",
            list(entries),
        )
        self.page.wait_for_timeout(150)

    @staticmethod
    def request(url, token=None, method="GET", status=200, header="X-Auth-Token"):
        headers = [{"name": "Accept", "value": "application/json"}]
        if token:
            headers.insert(0, {"name": header, "value": token})
        return {
            "startedDateTime": "2026-08-11T10:00:00.000Z",
            "time": 42,
            "request": {"method": method, "url": url, "headers": headers, "queryString": []},
            "response": {"status": status, "headers": []},
        }
