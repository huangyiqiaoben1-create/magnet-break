// Shared helpers for driving the MAGNET BREAK menu UI in puppeteer tests.
// The deploy flow is a 3-step wizard: title -> PLAY hub -> mode card ->
// CONTINUE -> arena card -> step 3 -> .btn-launch (DEPLOY).

export const uiSleep = (ms) => new Promise((r) => setTimeout(r, ms));

const clickFirst = (page, selector, text) =>
  page.evaluate(
    (sel, t) => {
      const els = [...document.querySelectorAll(sel)];
      const el = els.find((e) => (e.textContent || '').replace(/\s+/g, ' ').includes(t) && !e.disabled);
      if (!el) return false;
      el.click();
      return true;
    },
    selector,
    text,
  );

/** Click the first element matching `selector` whose text contains `text`. */
export const clickUI = async (page, selector, text, wait = 300) => {
  const ok = await clickFirst(page, selector, text);
  await uiSleep(wait);
  if (!ok) console.log(`  !! clickUI miss: ${text} (${selector})`);
  return ok;
};

/**
 * From the title screen, run the deploy wizard and launch a local match.
 * modeName/mapName are matched as substrings of .mode-card / .map-card text.
 * Pass mapName=null to pick the first arena.
 */
export const launchMatchUI = async (page, modeName, mapName, { finalWait = 500 } = {}) => {
  await page.evaluate(() => window.__magnetBreak?.toTitle?.());
  await uiSleep(300);
  await clickUI(page, 'button', 'PLAY', 350);
  await clickUI(page, '.play-card', 'CUSTOM MATCH', 350);
  if (modeName) await clickUI(page, '.mode-card', modeName, 250);
  await clickUI(page, 'button', 'CONTINUE', 350);
  if (mapName) await clickUI(page, '.map-card', mapName, 350);
  else
    await page.evaluate(() => {
      const el = document.querySelector('.map-grid .map-card');
      el?.click();
    });
  await uiSleep(300);
  await page.evaluate(() => document.querySelector('.btn-launch')?.click());
  await uiSleep(finalWait);
};
