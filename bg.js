/* 抖音清屏 · DouyinCleanView — 点工具栏图标时切一次 */
chrome.action.onClicked.addListener(async (tab) => {
  if (!tab || !tab.id) return;
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'dyc-toggle' });
  } catch (e) {
    try {
      await chrome.action.setTitle({ tabId: tab.id, title: '请在网页版抖音（douyin.com）页面使用，或刷新页面后重试' });
    } catch (e2) { /* ignore */ }
  }
});
