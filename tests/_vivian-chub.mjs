import { chromium } from 'playwright-core';
const browser = await chromium.launch({ headless: true, executablePath: 'C:/Users/Gedeon/AppData/Local/ms-playwright/chromium-1255/chrome-win64/chrome.exe' });
const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
await page.goto('https://chub.ai/search?search=Vaelenor', { waitUntil: 'networkidle', timeout: 90000 }).catch(() => {});
await page.waitForTimeout(4000);
console.log('TEXT:', (await page.evaluate(() => document.body.innerText)).slice(0, 1800));
const links = await page.evaluate(() => [...document.querySelectorAll('a[href]')].map(a => a.getAttribute('href')).filter(h => h && (h.includes('/lorebooks/') || h.includes('/characters/') || h.includes('/users/'))));
console.log('LINKS', JSON.stringify([...new Set(links)].slice(0, 60), null, 1));
await browser.close();
