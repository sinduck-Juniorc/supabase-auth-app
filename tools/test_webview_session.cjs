// Run with Node, Playwright, and optionally CHROMIUM_PATH for a system browser.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');

const origin = 'https://ecotrekking.appassets.androidplatform.net';
const assets = path.join(__dirname, '../android/eco-trekking/assets');
const signedOut = { configured: true, loggedIn: false };
const account = id => ({ configured: true, loggedIn: true, userId: id, email: id + '@example.test' });

async function test() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const page = await browser.newPage({ reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin || !/^\/[\w.-]+$/.test(url.pathname)) return route.abort();
      const file = path.join(assets, url.pathname.slice(1));
      try {
        await fs.access(file);
        await route.fulfill({ path: file });
      } catch {
        await route.fulfill({ status: 404 });
      }
    });
    await page.goto(origin + '/index.html');
    await page.evaluate(() => {
      const channel = new MessageChannel();
      window.nativePort = channel.port1;
      window.commands = [];
      nativePort.onmessage = event => commands.push(JSON.parse(event.data));
      window.postMessage('eco-trekking', location.origin, [channel.port2]);
    });
    const reply = data => page.evaluate(msg => nativePort.postMessage(JSON.stringify(msg)), data);
    const state = cloud => reply({ kind: 'state', cloud, active: null, group: null });
    const waitForCommand = kind => page.waitForFunction(k => commands.some(cmd => cmd.kind === k), kind);
    await waitForCommand('state');
    await state(signedOut);
    await page.locator('#authEmail').fill('first@example.test');
    await page.locator('#authPassword').fill('example-password');
    // A native status broadcast can arrive while the keyboard is open.
    await state(signedOut);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await page.locator('#authPassword').inputValue(), 'example-password');
    assert.equal(await page.locator('#authEmail').inputValue(), 'first@example.test');
    await page.locator('#authSubmitBtn').click();
    await waitForCommand('authSignIn');
    await reply({ kind: 'authResult', ok: true, cloud: account('first'), reloadHistory: true });
    await page.locator('#action').waitFor({ state: 'visible' });
    await page.locator('#tabs button').nth(3).click();
    await waitForCommand('history');
    const historyQuery = await page.evaluate(() => commands.find(cmd => cmd.kind === 'history'));
    const historyReply = { ...historyQuery, before: 0, entries: [
      { id: 1, mountain: 'first-account-walk', meters: 100, elapsedMs: 5000, points: 0, started: 1 }
    ] };
    await reply(historyReply);
    await page.getByText('first-account-walk', {exact: true}).waitFor();
    await page.locator('#logoutBtn').click();
    await page.locator('#logoutAsk button[value=cancel]').click();
    assert.equal(await page.evaluate(() => commands.some(cmd => cmd.kind === 'authSignOut')), false);
    await page.locator('#logoutBtn').click();
    await page.locator('#logoutAsk button[value=confirmLogout]').click();
    await waitForCommand('authSignOut');
    await reply({ kind: 'authResult', ok: true, cloud: signedOut });
    await page.locator('#authEmail').waitFor({ state: 'visible' });
    await state(account('second'));
    await page.locator('#action').waitFor({ state: 'visible' });
    await page.locator('#tabs button').nth(3).click();
    await reply(historyReply);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await page.getByText('first-account-walk', {exact: true}).count(), 0);
    await page.locator('#backNav').click();
    await page.locator('#action').click();
    await waitForCommand('launch');
    await reply({ kind: 'alert', message: '위치 권한을 확인하세요.' });
    await page.getByText('위치 권한을 확인하세요.', {exact: true}).waitFor();
    assert.equal(await page.locator('#action').isEnabled(), true);
    const active = { id: 2, mountain: '일상 산책', started: 1000, elapsedMs: 2500, meters: 12, points: 1 };
    await reply({ kind: 'state', cloud: account('second'), active, group: null });
    await page.getByText('기록 종료', {exact: true}).waitFor();
    await page.locator('#exitAppBtn').click();
    await page.getByRole('button', {name: '마치고 종료'}).click();
    await waitForCommand('stop');
    assert.equal(await page.evaluate(() => commands.some(cmd => cmd.kind === 'closeApp')), false);
    await state(account('second'));
    await page.waitForFunction(() => commands.some(cmd => cmd.kind === 'closeApp'), null, {timeout: 3000});
    assert.deepEqual(errors, []);
    console.log('PASS WebView sign-in, history, logout/cancel, account switch, stale reply, permission handling, finish and exit');
  } finally {
    await browser.close();
  }
}

test().catch(error => { console.error(error); process.exitCode = 1; });
