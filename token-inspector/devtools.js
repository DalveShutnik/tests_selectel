/**
 * Страница DevTools. Живёт всё время, пока открыт инструмент разработчика,
 * поэтому слушатель сети вешаем именно здесь: запросы копятся ещё до того,
 * как пользователь первый раз откроет вкладку «Tokens».
 */
const MAX_BACKLOG = 3000;
const backlog = [];
let panelWindow = null;

function deliver(item) {
  if (!panelWindow) {
    backlog.push(item);
    if (backlog.length > MAX_BACKLOG) backlog.shift();
    return;
  }
  panelWindow.__tiQueue = panelWindow.__tiQueue || [];
  panelWindow.__tiQueue.push(item);
  if (typeof panelWindow.__tiDrain === 'function') panelWindow.__tiDrain();
}

chrome.devtools.network.onRequestFinished.addListener((har) => deliver({ type: 'request', har }));
chrome.devtools.network.onNavigated.addListener((url) => deliver({ type: 'navigated', url }));

chrome.devtools.panels.create('Tokens', '', 'panel.html', (panel) => {
  panel.onShown.addListener((win) => {
    panelWindow = win;
    win.__tiQueue = win.__tiQueue || [];
    win.__tiQueue.push(...backlog.splice(0, backlog.length));
    if (typeof win.__tiDrain === 'function') win.__tiDrain();
    if (typeof win.__tiShown === 'function') win.__tiShown();
  });
});
