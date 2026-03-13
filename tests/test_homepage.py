import re
import pytest
from playwright.sync_api import Page, expect
from pages.home_page import HomePage


@pytest.fixture
def home(page: Page) -> HomePage:
    hp = HomePage(page)
    hp.open()
    return hp


def test_homepage_loads(home: HomePage):
    """Главная открывается с корректным заголовком"""
    expect(home.page).to_have_title(re.compile(r"Selectel", re.IGNORECASE))


def test_logo_visible(home: HomePage):
    """Логотип отображается"""
    expect(home.logo).to_be_visible()


def test_login_button_exists(home: HomePage):
    """Кнопка входа ведёт на my.selectel.ru"""
    expect(home.login_link).to_be_attached()
    assert "my.selectel.ru" in home.get_login_href()


def test_navigation_has_items(home: HomePage):
    """В навигации достаточно пунктов"""
    expect(home.navigation).to_be_visible()
    assert home.get_nav_items_count() >= 5


def test_footer_has_links(home: HomePage):
    """Футер содержит ссылки."""
    home.page.evaluate("window.scrollTo(0, document.body.scrollHeight)")
    expect(home.footer).to_be_visible(timeout=10000)
    assert home.get_footer_links_count() >= 5


def test_meta_description_exists(home: HomePage):
    """Мета-описание существует и не слишком короткое."""
    expect(home.meta_description).to_be_attached()
    content = home.get_meta_description_content()
    assert len(content) > 20, f"Мета-описание слишком короткое: {content}"


def test_no_console_errors(page: Page):
    """На главной нет критических JS-ошибок."""
    errors = []
    ignore = ["mindbox", "metrika", "gtag", "analytics", "facebook", "vk.com"]

    def on_error(err):
        msg = str(err)
        if not any(word in msg.lower() for word in ignore):
            errors.append(msg)

    page.on("pageerror", on_error)
    page.goto("https://selectel.ru", wait_until="domcontentloaded")
    assert len(errors) == 0, f"JS-ошибки: {errors}"


def test_no_broken_images(home: HomePage):
    """Видимые изображения на главной загружены."""
    home.page.wait_for_load_state("networkidle")
    images = home.page.locator("img[src]:visible")
    broken = []
    for i in range(images.count()):
        img = images.nth(i)
        if img.evaluate("el => el.naturalWidth") == 0:
            broken.append(img.get_attribute("src"))
    assert len(broken) == 0, f"Битые картинки: {broken}"


@pytest.mark.parametrize("path, expected_title", [
    ("/", "Selectel"),
    ("/prices/calculator/", "Калькулятор"),
    ("/about/company/", "Selectel"),
])
def test_page_loads_with_title(page: Page, path: str, expected_title: str):
    """Страницы открываются с ожидаемым заголовком"""
    page.goto(f"https://selectel.ru{path}", wait_until="domcontentloaded")
    expect(page).to_have_title(re.compile(expected_title, re.IGNORECASE))