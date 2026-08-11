"""UI-тесты панели Token Inspector."""
from helpers import ACCOUNT_TOKEN, PROJECT_TOKEN

API = "https://api.selectel.ru"


def test_tokens_from_storage_are_listed(panel):
    cards = panel.page.locator("#tokens .token")
    assert cards.count() == 2, "id проекта не должен попадать в список токенов"
    labels = panel.page.locator("#tokens .token-label").evaluate_all("els => els.map(e => e.value)")
    assert sorted(labels) == ["ACCOUNT", "PROJECT·1a2b3c"]


def test_requests_get_token_badges(panel):
    panel.push(
        panel.request(f"{API}/v1/cloud/projects", PROJECT_TOKEN),
        panel.request(f"{API}/v1/account/billing", ACCOUNT_TOKEN),
        panel.request(f"{API}/v1/cloud/servers", "gAAAAABmStaleUnknownToken0000000000000"),
        panel.request("https://selectel.ru/static/logo.svg"),
    )
    badges = panel.page.locator("#rows .badge").all_text_contents()
    assert badges == ["PROJECT·1a2b3c", "ACCOUNT", "НЕИЗВЕСТНЫЙ", "—"]


def test_rule_from_request_marks_wrong_token(panel):
    panel.push(panel.request(f"{API}/v1/cloud/projects", PROJECT_TOKEN))
    panel.page.locator("#rows tr").first.click()
    panel.page.locator("#detail button", has_text="здесь всегда").first.click()

    rule_url = panel.page.locator("#rules .rule input[type=text]").input_value()
    assert rule_url == "/v1/cloud/projects"

    panel.push(panel.request(f"{API}/v1/cloud/projects/limits", ACCOUNT_TOKEN))
    verdicts = panel.page.locator("#rows .verdict-fail, #rows .verdict-pass").all_text_contents()
    assert verdicts == ["✓ Отправлен PROJECT", "✗ Ожидался PROJECT, отправлен ACCOUNT"]


def test_only_mismatches_filter(panel):
    panel.push(panel.request(f"{API}/v1/cloud/projects", PROJECT_TOKEN))
    panel.page.locator("#rows tr").first.click()
    panel.page.locator("#detail button", has_text="здесь всегда").first.click()
    panel.push(panel.request(f"{API}/v1/cloud/projects/limits", ACCOUNT_TOKEN))

    panel.page.locator("#only-fail").check()
    rows = panel.page.locator("#rows tr")
    assert rows.count() == 1
    assert "limits" in rows.first.inner_text()


def test_url_filter_and_reveal(panel):
    panel.push(
        panel.request(f"{API}/v1/cloud/projects", PROJECT_TOKEN),
        panel.request(f"{API}/v1/account/billing", ACCOUNT_TOKEN),
    )
    panel.page.locator("#filter").fill("billing")
    assert panel.page.locator("#rows tr").count() == 1

    assert ACCOUNT_TOKEN not in panel.page.locator("#tokens").inner_text()
    panel.page.locator("#reveal").check()
    assert ACCOUNT_TOKEN in panel.page.locator("#tokens").inner_text()


def test_counters(panel):
    panel.push(
        panel.request(f"{API}/v1/cloud/projects", PROJECT_TOKEN),
        panel.request("https://selectel.ru/static/logo.svg"),
    )
    assert panel.page.locator("#counters").inner_text() == "запросов: 2 · с токеном: 1 · несоответствий: 0"
