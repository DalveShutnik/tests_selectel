from pages.base_page import BasePage


class HomePage(BasePage):

    @property
    def logo(self):
        return self.page.locator(".header-main__logo").first

    @property
    def login_link(self):
        return self.page.locator("a[href*='login']").first

    @property
    def navigation(self):
        return self.page.locator(".main-nav__list").first

    @property
    def nav_items(self):
        return self.navigation.locator("li")

    @property
    def footer(self):
        return self.page.locator(".footer").first

    @property
    def footer_links(self):
        return self.footer.locator("a")

    @property
    def meta_description(self):
        return self.page.locator("meta[name='description']")

    def open(self):
        return super().open("")

    def get_meta_description_content(self) -> str:
        return self.meta_description.get_attribute("content") or ""

    def get_login_href(self) -> str:
        return self.login_link.get_attribute("href") or ""

    def get_nav_items_count(self) -> int:
        return self.nav_items.count()

    def get_footer_links_count(self) -> int:
        return self.footer_links.count()