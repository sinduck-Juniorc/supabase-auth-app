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
    await page.getByText('first-account-walk', {exact: true}).click();
    assert.equal(await page.locator('[data-park-base]').count(), 3);
    await page.locator('[data-park-base="hybrid"]').click();
    assert.equal(await page.evaluate(() => mapView.parkBaseMode), 'hybrid');
    await page.locator('[data-park-base="storybook"]').click();
    assert.equal(await page.evaluate(() => mapView.parkBaseMode), 'storybook');
    await page.locator('[data-park-base="terrain"]').click();
    assert.equal(await page.evaluate(() => mapView.parkBaseMode), 'terrain');
    await page.locator('#backNav').click();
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
    await page.locator('#tabs button').nth(1).click();
    const replay = page.locator('#previewCourse');
    const trailPicker = page.locator('#previewTrail');
    const trailButtons = trailPicker.locator('[data-trail]');
    const chooseTrail = async target => {
      if ((await trailPicker.getAttribute('open')) === null) await trailPicker.locator('summary').click();
      const choice = typeof target === 'number' ? trailButtons.nth(target) :
        trailPicker.locator('[data-trail="' + target + '"]');
      await choice.click();
    };
    const destination = page.locator('#previewDestination');
    const details = page.locator('#previewDetails');
    const mountainPicker = page.locator('#mountain');
    for (const [index, course] of ['북한산', '지리산', '팔공산', '무등산', '내장산'].entries()) {
      await mountainPicker.selectOption(String(index + 1));
      assert.equal(await replay.isDisabled(), true);
      assert.equal(await page.evaluate(() => mapView.coursePreview), null);
      for (const trailIndex of ['0', '1']) {
        await chooseTrail(Number(trailIndex));
        const rendered = await page.evaluate(index => {
          const {trail, progress, projected, total} = mapView.coursePreview;
          return {
            mountain: mapView.mountain.name,
            correctTrail: trail === mapView.trailPreviews[Number(index)],
            oneTrace: projected.length === trail.points.length,
            progress, total
          };
        }, trailIndex);
        assert.equal(rendered.mountain, course);
        assert.equal(rendered.correctTrail, true);
        assert.equal(rendered.oneTrace, true);
        assert.equal(rendered.progress, 1);
        assert.ok(rendered.total > 0);
      }
    }
    await destination.selectOption('iljumun');
    await chooseTrail('seoraebong-loop');
    await details.getByText('미리보기 준비 중').waitFor();
    assert.equal(await replay.isDisabled(), true);
    assert.equal(await page.evaluate(() => mapView.coursePreview), null);
    await chooseTrail('nature-loop');
    await details.getByText('경로 데이터 없음').waitFor();
    assert.equal(await page.evaluate(() => mapView.coursePreview), null);

    await mountainPicker.selectOption('4');
    await destination.selectOption('dangsan');
    await chooseTrail(0);
    await details.getByText('목적지 · 당산나무 쉼터').waitFor();

    await mountainPicker.selectOption('2');
    await destination.selectOption('cheonwangbong');
    assert.ok(await trailButtons.count() >= 3);
    await chooseTrail('baengmudong-cheonwangbong');
    await details.getByText('경유 · 장터목대피소').waitFor();
    await chooseTrail('jungsanri-cheonwangbong');
    await details.getByText('목적지 · 천왕봉').waitFor();
    await chooseTrail('knps-jungsanri-ascent');
    assert.equal(await details.locator('h3').textContent(), '중산리 → 칼바위 → 로타리 → 천왕봉');
    await details.getByText('경유 · 로타리대피소').waitFor();
    await chooseTrail('guide-baengmu-jungsanri');
    assert.equal(await details.locator('h3').textContent(), '백무동 → 장터목 → 천왕봉 → 로타리 → 중산리');
    await details.getByText('종점 · 중산리 들머리').waitFor();
    await destination.selectOption('jangteomok');
    assert.ok(await trailButtons.count() >= 2);
    await chooseTrail('baengmudong-return');
    assert.equal(await details.locator('h3').textContent(), '백무동 → 장터목 → 천왕봉 → 장터목 → 백무동');
    assert.deepEqual(await details.locator('h3 strong').allTextContents(), ['장터목','장터목']);
    await details.getByText('복귀 · 백무동 들머리').waitFor();
    assert.deepEqual(await page.evaluate(() => mapView.coursePreview.stops.map(stop => stop.id)),
      ['baengmudong','jangteomok','cheonwangbong','jangteomok','baengmudong']);
    assert.equal(await page.evaluate(() => {
      const {points} = mapView.coursePreview.trail;
      return points[0].join(',') === points.at(-1).join(',');
    }), true);

    const loop = await page.evaluate(() => {
      // Synthetic geometry checks topology without representing a real trail.
      const points = [[127, 35], [127.01, 35], [127.01, 35.01], [127, 35]];
      const places = {
        gate: {name: '탐방로 입구', type: 'gate'},
        outlook: {name: '전망대', type: 'viewpoint'},
        fall: {name: '폭포', type: 'waterfall'}
      };
      const fixture = {kind: 'loop', points, officialDestination: 'gate',
        stops: [{place:'gate', pointIndex:0}, {place:'outlook', pointIndex:1},
          {place:'fall', pointIndex:2}, {place:'gate', pointIndex:3}]};
      const [valid, open, explicit, endpoint, unnamed] = loadTrailCatalog({places, previews: [
        fixture, {...fixture, points:points.slice(0,-1)},
        {...fixture, destination:'fall'}, {...fixture, officialDestination:undefined},
        {points: points.slice(0,3)}
      ]});
      mapView.playCoursePreview(valid, 'outlook');
      return {
        openStatus: open.status, explicitDestination: explicit.destination.id,
        officialDestination: valid.destination.id, endpoint: endpoint.destination.id,
        unnamedRole: trailPreviewStops(unnamed).at(-1).role,
        traceLength: mapView.coursePreview.projected.length, stops: mapView.coursePreview.stops.map(stop => stop.role)
      };
    });
    assert.deepEqual(loop, {
      openStatus:'missing', explicitDestination:'fall', officialDestination:'gate', endpoint:'gate',
      unnamedRole:'목적지', traceLength:4, stops:['출발','목적지','경유','복귀']
    });
    await page.setViewportSize({width:360, height:740});
    await trailPicker.locator('summary').click();
    assert.ok(await trailPicker.locator('[data-trail="guide-georim-jungsanri"]').evaluate(button => button.scrollWidth <= button.clientWidth));
    await trailPicker.locator('summary').click();
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await replay.click();
    await page.waitForFunction(() => mapView.coursePreview?.progress > 0 && mapView.coursePreview.progress < 1);
    const completedView = await page.evaluateHandle(() => mapView);
    await page.waitForFunction(() => mapView.coursePreview?.progress === 1, null, {timeout:7000});
    await replay.click();
    await mountainPicker.selectOption('1');
    assert.equal(await page.evaluate(() => mapView.coursePreview), null);
    await chooseTrail(1);
    await page.locator('#tabs button').nth(0).click();
    assert.equal(await completedView.evaluate(view => view.coursePreviewFrame), 0);
    await completedView.dispose();
    await page.locator('#action').click();
    await waitForCommand('launch');
    await reply({ kind: 'alert', message: '위치 권한을 확인하세요.' });
    await page.getByText('위치 권한을 확인하세요.', {exact: true}).waitFor();
    assert.equal(await page.locator('#action').isEnabled(), true);
    const active = { id: 2, mountain: '일상 산책', started: 1000, elapsedMs: 2500, meters: 12, points: 1 };
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.locator('#tabs button').nth(2).click();
    const roster = Array.from({length:7}, (_, i) => ({id:'peer-' + i, number:i + 2, name:'동일 기종'}));
    const host = {host:true, members:8, capacity:8, roster, prepared:7, mountain:active.mountain};
    await reply({kind:'state', active:null, group:host});
    await page.locator('[data-kick]').first().waitFor();
    assert.equal(await page.locator('[data-kick]').count(), 7);
    await page.locator('[data-kick="peer-3"]').click();
    await page.locator('dialog[open] button[value=cancel]').click();
    assert.equal(await page.evaluate(() => commands.some(cmd => cmd.kind === 'kickMember')), false);
    await page.locator('[data-kick="peer-3"]').click();
    await page.locator('dialog[open] button[value=kick]').click();
    await waitForCommand('kickMember');
    assert.equal(await page.evaluate(() => commands.find(cmd => cmd.kind === 'kickMember').id), 'peer-3');
    const guest = {host:false, confirmed:true, ready:true, members:2, mountain:active.mountain};
    await reply({kind:'state', active:null, group:guest});
    await reply({kind:'state', active, group:guest});
    const running = {...guest, running:true, gps:false};
    await reply({kind:'state', active, group:running});
    const axis = page.locator('.hike-control.running .globe-axis');
    await axis.waitFor();
    const originalAxis = await axis.elementHandle();
    await reply({kind:'state', active, group:{...running, turn:1}});
    await page.waitForFunction(() => group.turn === 1);
    assert.equal(await originalAxis.evaluate(el => el.isConnected), true);
    await page.locator('.echo-lit').waitFor({timeout:6000});
    await reply({ kind: 'state', cloud: account('second'), active, group: null });
    await page.getByText('기록 종료', {exact: true}).waitFor();
    await page.locator('#exitAppBtn').click();
    await page.getByRole('button', {name: '마치고 종료'}).click();
    await waitForCommand('stop');
    assert.equal(await page.evaluate(() => commands.some(cmd => cmd.kind === 'closeApp')), false);
    await state(account('second'));
    await page.waitForFunction(() => commands.some(cmd => cmd.kind === 'closeApp'), null, {timeout: 3000});
    assert.deepEqual(errors, []);
    console.log('PASS WebView session, destination filters, route geometry and missing data, group controls, finish and exit');
  } finally {
    await browser.close();
  }
}

test().catch(error => { console.error(error); process.exitCode = 1; });
