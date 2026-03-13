import re
import pytest
from playwright.sync_api import Page, expect
from pages.calculator_page import CalculatorPage


@pytest.fixture
def calc(page: Page) -> CalculatorPage:
    cp = CalculatorPage(page)
    cp.open()
    return cp


def test_calculator_page_loads(calc: CalculatorPage):
    """Калькулятор открывается с правильным заголовком"""
    expect(calc.page).to_have_title(re.compile(r"Калькулятор", re.IGNORECASE))
    expect(calc.heading).to_be_visible(timeout=15000)
    expect(calc.heading).to_have_text(re.compile(r"Калькулятор"))


def test_calculator_shows_total_price(calc: CalculatorPage):
    """Блок итоговой цены отображается"""
    total = calc.page.get_by_text(re.compile(r"/мес")).first
    expect(total).to_be_visible(timeout=15000)


EXPECTED_TABS = [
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


def test_all_product_tabs_present(calc: CalculatorPage):
    """Все табы продуктов на месте"""
    actual_tabs = calc.get_tab_names()
    for product in EXPECTED_TABS:
        assert product in actual_tabs, f"Таб '{product}' не найден. Есть: {actual_tabs}"


@pytest.mark.parametrize("tab_name", EXPECTED_TABS)
def test_tab_is_clickable(calc: CalculatorPage, tab_name: str):
    """Каждый таб кликабелен."""
    calc.click_tab(tab_name)


def test_select_tab_and_see_summary(calc: CalculatorPage):
    """Клик по табу показывает карточку с названием продукта"""
    tab_name = "Готовое облако 1С"
    calc.click_tab(tab_name)
    assert calc.is_summary_card_visible(), "Карточка итога не появилась"
    title = calc.get_summary_card_title_text()
    assert tab_name in title, f"Ожидали '{tab_name}' в заголовке, получили: '{title}'"


def test_select_config_updates_price(calc: CalculatorPage):
    """Выбор конфигурации меняет цену на ненулевую"""
    calc.click_tab("Готовое облако 1С")
    expect(calc.config_options.first).to_be_visible(timeout=15000)
    calc.click_config_option(0)
    price_text = calc.get_total_price_text()
    assert "0,00" not in price_text, f"Цена осталась нулевой: {price_text}"


def test_switch_between_tabs(calc: CalculatorPage):
    """Добавление двух продуктов создаёт две карточки"""
    calc.click_tab("Готовое облако 1С")
    expect(calc.config_options.first).to_be_visible(timeout=15000)
    calc.click_config_option(0)
    assert calc.is_summary_card_visible()
    cards_after_first = calc.page.locator(".single-summary-card").count()

    calc.click_tab("S3")
    calc.click_add_to_calc()
    expect(calc.page.locator(".single-summary-card")).to_have_count(cards_after_first + 1, timeout=10000)
    assert calc.page.locator(".single-summary-card").count() > cards_after_first, \
        "Новая карточка не добавилась"