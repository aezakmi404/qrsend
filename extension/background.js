const api = typeof browser !== "undefined" ? browser : chrome;

api.action.onClicked.addListener(async () => {
  const url = api.runtime.getURL("app.html");
  try {
    const tabs = await api.tabs.query({
      url: url
    });
    if (tabs.length) {
      await api.tabs.update(tabs[0].id, {
        active: true
      });
      try {
        await api.windows.update(tabs[0].windowId, {
          focused: true
        });
      } catch {}
      return;
    }
  } catch {}
  await api.tabs.create({
    url: url
  });
});