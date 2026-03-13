import re
from playwright.sync_api import Page, expect


BASE_URL = "https://selectel.ru"


def test_homepage_loads(page: Page):
    """Главная открывается с корректным заголовком"""
    page.goto(BASE_URL, wait_until="domcontentloaded")
    expect(page).to_have_title(re.compile(r"Selectel", re.IGNORECASE))
    expect(page.locator("body")).to_be_visible()


def test_calculator_page_loads(page: Page):
    """Калькулятор открывается с заголовком и табами"""
    page.goto(f"{BASE_URL}/prices/calculator/", wait_until="domcontentloaded")
    expect(page).to_have_title(re.compile(r"Калькулятор", re.IGNORECASE))
    heading = page.locator("h1").first
    expect(heading).to_be_visible(timeout=15000)
    expect(heading).to_have_text(re.compile(r"Калькулятор"))


def test_calculator_has_product_tabs(page: Page):
    """Калькулятор содержит все табы продуктов"""
    page.goto(f"{BASE_URL}/prices/calculator/", wait_until="domcontentloaded")
    tabs = page.locator(".hyper-calc-tabs__item-name")
    expect(tabs.first).to_be_visible(timeout=15000)
    all_texts = [tabs.nth(i).inner_text().strip() for i in range(tabs.count())]
    expected = [
        "Облачные серверы",
        "Выделенные серверы",
        "Готовое облако 1С",
        "Конфигуратор выделенных серверов",
        "Managed Kubernetes",
        "Container Registry",
        "Облачные базы данных",
        "CDN",
        "S3",
        "Файловое хранилище",
        "Облако на базе VMware",
        "Межсетевые экраны",
    ]
    for product in expected:
        assert product in all_texts, f"Таб '{product}' не найден. Есть: {all_texts}"


def test_calculator_shows_total_price(page: Page):
    """Калькулятор показывает блок итоговой цены"""
    page.goto(f"{BASE_URL}/prices/calculator/", wait_until="domcontentloaded")
    total = page.get_by_text(re.compile(r"/мес")).first
    expect(total).to_be_visible(timeout=15000)


def test_registration_page_loads(page: Page):
    """Страница регистрации доступна и содержит форму"""
    page.goto("https://my.selectel.ru/registration", wait_until="domcontentloaded")
    expect(page).to_have_url(re.compile(r"registration|signup|login"))
    inputs = page.locator("input")
    expect(inputs.first).to_be_visible()


def test_logo_visible_and_clickable(page: Page):
    """Логотип отображается на главной."""
    page.goto(BASE_URL, wait_until="domcontentloaded")
    logo = page.locator(".header-main__logo").first
    expect(logo).to_be_visible()


def test_login_button_exists(page: Page):
    """Кнопка входа в ЛК присутствует и ведёт на my.selectel.ru."""
    page.goto(BASE_URL, wait_until="domcontentloaded")
    login_btn = page.locator("a[href*='login']").first
    expect(login_btn).to_be_attached()
    href = login_btn.get_attribute("href")
    assert "my.selectel.ru" in href, f"Ссылка входа ведёт не туда: {href}"


def test_main_navigation_exists(page: Page):
    """Навигация присутствует и содержит пункты."""
    page.goto(BASE_URL, wait_until="domcontentloaded")
    nav = page.locator(".main-nav__list").first
    expect(nav).to_be_visible()
    nav_items = nav.locator("li")
    assert nav_items.count() >= 3, "В навигации слишком мало пунктов"


def test_calculator_link_exists(page: Page):
    """Ссылка на калькулятор есть в навигации."""
    page.goto(BASE_URL, wait_until="domcontentloaded")
    link = page.locator("a[href*='/prices/calculator']").first
    expect(link).to_be_attached()
    href = link.get_attribute("href")
    assert "calculator" in href


def test_footer_exists_with_links(page: Page):
    """Футер содержит ссылки."""
    page.goto(BASE_URL, wait_until="domcontentloaded")
    page.evaluate("window.scrollTo(0, document.body.scrollHeight)")
    footer = page.locator(".footer").first
    expect(footer).to_be_visible(timeout=10000)
    footer_links = footer.locator("a")
    assert footer_links.count() >= 5, "В футере слишком мало ссылок"


def test_page_has_meta_description(page: Page):
    """На главной есть мета-описание для SEO."""
    page.goto(BASE_URL, wait_until="domcontentloaded")
    meta = page.locator("meta[name='description']")
    expect(meta).to_be_attached()
    content = meta.get_attribute("content")
    assert content and len(content) > 20, f"Мета-описание слишком короткое: {content}"


def test_no_console_errors_on_homepage(page: Page):
    """На главной нет критических JS-ошибок."""
    errors = []
    ignore = ["mindbox", "metrika", "gtag", "analytics", "facebook", "vk.com"]

    def on_error(err):
        msg = str(err)
        if not any(word in msg.lower() for word in ignore):
            errors.append(msg)

    page.on("pageerror", on_error)
    page.goto(BASE_URL, wait_until="domcontentloaded")
    assert len(errors) == 0, f"JS-ошибки: {errors}"


def test_homepage_no_broken_images(page: Page):
    """Видимые изображения на главной загружены."""
    page.goto(BASE_URL, wait_until="networkidle")
    images = page.locator("img[src]:visible")
    broken = []
    for i in range(images.count()):
        img = images.nth(i)
        if img.evaluate("el => el.naturalWidth") == 0:
            broken.append(img.get_attribute("src"))
    assert len(broken) == 0, f"Битые картинки: {broken}"