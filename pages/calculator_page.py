from playwright.sync_api import expect
from pages.base_page import BasePage


class CalculatorPage(BasePage):

    @property
    def heading(self):
        return self.page.locator("h1").first

    @property
    def tabs(self):
        return self.page.locator(".hyper-calc-tabs__item-name")

    @property
    def total_price(self):
        return self.page.locator(".single-summary-card__total-price").first

    @property
    def summary_card(self):
        return self.page.locator(".single-summary-card").first

    @property
    def summary_card_title(self):
        return self.page.locator(".single-summary-card__title").first

    @property
    def calc_iframe(self):
        return self.page.frame_locator("iframe[src*='my.selectel.ru']")

    @property
    def config_options(self):
        return self.calc_iframe.locator(".custom-radio-option")

    @property
    def add_to_calc_button(self):
        return self.page.locator("[data-qa='hypercalc-section__button_add_from_calc_secondary']")

    @property
    def delete_button(self):
        return self.page.locator(".delete-button").first

    def open(self):
        return super().open("/prices/calculator/")

    def wait_for_tabs(self):
        expect(self.tabs.first).to_be_visible(timeout=15000)

    def get_tab_names(self) -> list[str]:
        self.wait_for_tabs()
        return [
            self.tabs.nth(i).inner_text().strip()
            for i in range(self.tabs.count())
        ]

    def click_tab(self, name: str):
        self.wait_for_tabs()
        self.tabs.filter(has_text=name).first.click()

    def get_total_price_text(self) -> str:
        expect(self.total_price).to_be_visible(timeout=15000)
        return self.total_price.inner_text().strip()

    def click_config_option(self, index: int):
        option = self.config_options.nth(index)
        expect(option).to_be_visible(timeout=10000)
        option.click()

    def click_add_to_calc(self):
        expect(self.add_to_calc_button.first).to_be_visible(timeout=10000)
        self.add_to_calc_button.first.click()

    def is_summary_card_visible(self) -> bool:
        try:
            expect(self.summary_card).to_be_visible(timeout=10000)
            return True
        except AssertionError:
            return False

    def get_summary_card_title_text(self) -> str:
        expect(self.summary_card_title).to_be_visible(timeout=10000)
        return self.summary_card_title.inner_text().strip()