import pytest
from playwright.sync_api import Page


@pytest.fixture(autouse=True)
def set_timeouts(page: Page):
    page.set_default_navigation_timeout(60000)
    page.set_default_timeout(15000)
    yield page