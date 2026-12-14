// FormFlow Background Service Worker
// Enables tab-specific Side Panel so each tab has its own isolated extension instance.

async function disableGlobalSidePanel() {
  if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
  }
  if (chrome.sidePanel && chrome.sidePanel.setOptions) {
    await chrome.sidePanel.setOptions({ enabled: false }).catch(() => {});
  }
}

chrome.runtime.onInstalled.addListener(() => {
  disableGlobalSidePanel();
});

chrome.runtime.onStartup.addListener(() => {
  disableGlobalSidePanel();
});

// Open a fresh, tab-specific Side Panel when the user clicks the extension icon
chrome.action.onClicked.addListener((tab) => {
  if (!tab || !tab.id) return;
  // Must call setOptions & open synchronously inside user-gesture handler
  chrome.sidePanel.setOptions({
    tabId: tab.id,
    path: `dashboard.html?tabId=${tab.id}`,
    enabled: true
  });
  chrome.sidePanel.open({ tabId: tab.id });
});

// Clean up per-tab storage when tab is closed
chrome.tabs.onRemoved.addListener((tabId) => {
  chrome.storage.local.remove([`tabState_${tabId}`]).catch(() => {});
});

function isSupportedFormUrl(url) {
  if (!url) return false;
  return (
    url.startsWith('https://docs.google.com/forms/') ||
    url.startsWith('https://forms.gle/') ||
    /^https:\/\/([a-z0-9-]+\.)*geministudentambassador\.com(\/|$)/i.test(url)
  );
}

// Relay tab readiness during auto-fill loop for that specific tab
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo.status !== 'complete' || !tab.url) return;
  if (!isSupportedFormUrl(tab.url)) return;

  const key = `tabState_${tabId}`;
  const data = await chrome.storage.local.get([key]);
  const tabState = data[key];
  const runState = tabState?.runState;

  if (!runState || runState.status !== 'running') {
    return;
  }

  setTimeout(() => {
    chrome.tabs.sendMessage(tabId, { type: 'CONTINUE_RUN', tabId }, { frameId: 0 }).catch(() => {
      chrome.scripting.executeScript({
        target: { tabId, frameIds: [0] },
        files: ['content.js']
      }).then(() => {
        setTimeout(() => {
          chrome.tabs.sendMessage(tabId, { type: 'CONTINUE_RUN', tabId }, { frameId: 0 }).catch(() => {});
        }, 500);
      }).catch(() => {});
    });
  }, 800);
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'GET_MY_TAB_ID') {
    sendResponse({ tabId: sender.tab?.id ?? null });
    return;
  }

  if (message.type === 'CAPTURE_SCREENSHOT') {
    const winId = sender.tab?.windowId;
    chrome.tabs.captureVisibleTab(winId, { format: 'jpeg', quality: 75 })
      .then((dataUrl) => sendResponse({ ok: true, dataUrl }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }
});
