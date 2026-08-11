Задание 1

https://docs.google.com/spreadsheets/d/1THan2hFaOQiv2dQXTFb2_7Kbpouvh15xxcEXMY_wWZw/edit?usp=sharing

# Автотесты для selectel.ru
Задание 2

UI-тесты на Playwright + pytest для главной страницы и калькулятора цен Selectel.

## Инструменты

- **Python 3.13**
- **Playwright** — браузерная автоматизация
- **pytest** + **pytest-playwright** — запуск тестов
- **Page Object** — паттерн организации кода (`pages/`)

## Реализованные проверки

### Главная страница (`tests/test_homepage.py`)

- Загрузка страницы с корректным заголовком
- Отображение логотипа
- Кнопка входа ведёт на my.selectel.ru
- Навигационное меню содержит пункты
- Футер содержит ссылки
- Наличие мета-описания (SEO)
- Отсутствие JS-ошибок в консоли
- Отсутствие битых изображений
- Параметризованная проверка заголовков нескольких страниц

### Калькулятор цен (`tests/test_calculator.py`)

- Загрузка страницы калькулятора
- Отображение блока итоговой цены
- Наличие всех табов продуктов (12 штук)
- Кликабельность каждого таба (параметризованный тест)
- Выбор таба показывает карточку с названием продукта
- Выбор конфигурации обновляет цену
- Добавление двух продуктов создаёт две карточки

### Smoke-тесты (`main.py`)

Быстрые проверки без Page Object: загрузка страниц, навигация, футер, SEO, регистрация.

## Запуск

```bash
# Клонировать репозиторий
git clone <url>
cd tests_selectel.py

# Создать виртуальное окружение
python -m venv .venv
source .venv/bin/activate

# Установить зависимости
pip install -r requirements.txt
playwright install chromium

# Запустить все тесты
pytest -v

# Запустить конкретный файл
pytest tests/test_homepage.py -v

# Запустить конкретный тест
pytest tests/test_calculator.py::test_switch_between_tabs -v

# Запустить с видимым браузером
pytest --headed -v
```

## Структура проекта

```
├── conftest.py                 # Глобальные фикстуры (таймауты)
├── main.py                     # Smoke-тесты без Page Object
├── requirements.txt
├── pages/
│   ├── base_page.py            # Базовый класс страницы
│   ├── calculator_page.py      # Page Object калькулятора
│   └── home_page.py            # Page Object главной
├── tests/
│   ├── test_calculator.py      # Тесты калькулятора
│   └── test_homepage.py        # Тесты главной страницы
└── token-inspector/            # Расширение Chrome для ручного тестирования
```

# Token Inspector

Расширение для Chrome, которое показывает прямо в DevTools, какой токен из
`localStorage` ушёл в каждый сетевой запрос — аккаунта, проекта или неизвестный, —
и умеет проверять это по правилам («на этих URL всегда должен быть PROJECT»).

Подробности, установка и скриншот таблицы — в [`token-inspector/README.md`](token-inspector/README.md).
