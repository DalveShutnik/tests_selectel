from playwright.sync_api import Page


class BasePage:
    BASE_URL = "https://selectel.ru"

    def __init__(self, page: Page):
        self.page = page

    def open(self, path: str = ""):
        self.page.goto(f"{self.BASE_URL}{path}", wait_until="domcontentloaded")
        return self
