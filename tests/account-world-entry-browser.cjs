// Lane A consumption of lane B’s source-guard acceptance walk. Every static
// module is served unchanged, including real account entry. Only Edge replies
// are synthetic; this is not evidence of a real owner authentication.
const assert = require('node:assert/strict');
const {readFile} = require('node:fs/promises');
const {extname,resolve,sep} = require('node:path');
const {chromium} = require(process.env.ATLAS_PLAYWRIGHT_MODULE || 'playwright-core');
const completeArrival = require('./arrival-setup.cjs');
const {enterPlaceByAddress} = require('./atlas-build-browser-controls.cjs');

const origin = 'https://zateslofl.github.io', prefix = '/living-atlas-astra/';
const edge = 'https://ftnxmuenqfqkodizyekk.supabase.co';
const repo = resolve(__dirname,'..');
const holderKey = 'atlas-ai-anonymous-holder', sessionKey = 'living-atlas.account-session.v1';
const holder = 'a'.repeat(64), lease = 'b'.repeat(64);
const sourceKeys = [holderKey,'atlas-upload-review-session','living-atlas.mock-sources.v1',
  'living-atlas.upload-proposals.v1','living-atlas.model-preparation.v1'];
const archive = 'Synthetic device archive', photoName = 'Synthetic device photo.png';
const photoId = '10000000-0000-4000-8000-000000000001';
const photo = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAD0lEQVR4nGP4jwQYiOMAANuQL9FuRbCyAAAAAElFTkSuQmCC','base64');
const mediaTypes = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml'};
const unavailable = 'Connected sources are unavailable in your signed-in world.';

(async () => {
  const browser = await chromium.launch({executablePath:process.env.ATLAS_CHROMIUM || '/usr/bin/chromium',
    headless:true,args:['--no-sandbox','--enable-unsafe-swiftshader']});
  let page;
  try {
    const context = await browser.newContext({viewport:{width:430,height:932},hasTouch:true,isMobile:true,
      reducedMotion:'reduce',serviceWorkers:'block'});
    const sourceCalls = [], unexpected = [], accountCalls = [], errors = [];
    const usage = {usedBytes:photo.length,allotmentBytes:1000000000,reservedBytes:0};
    const cors = {'access-control-allow-origin':origin,'access-control-allow-methods':'GET, POST, PUT, OPTIONS',
      'access-control-allow-headers':'authorization, content-type'};
    let uid, item, revision = 0, records = {}, accountOpen = true;
    const proof = [];
    const pass = step => { proof.push(step); console.log('PASS '+step); };
    const fixtureRoute = async route => {
      const request = route.request(), url = new URL(request.url());
      try {
        if (url.origin === origin && url.pathname.startsWith(prefix)) {
          const relative = decodeURIComponent(url.pathname.slice(prefix.length)) || 'index.html';
          const file = resolve(repo,relative);
          assert.ok(file.startsWith(repo+sep));
          let body;
          try { body = await readFile(file); }
          catch (error) { if (error.code === 'ENOENT') return await route.fulfill({status:404}); throw error; }
          return await route.fulfill({status:200,contentType:mediaTypes[extname(file)],body});
        }
        const path = /^\/functions\/v1\/(atlas-account|atlas-sources|ai-proxy)\/(\w[\w-]*)$/.exec(url.pathname);
        assert.ok(url.origin === edge && path,'Unexpected URL '+url.origin+url.pathname);
        const [,gateway,action] = path, method = request.method();
        if (gateway !== 'atlas-account') sourceCalls.push({gateway,action,method});
        if (method === 'OPTIONS') return await route.fulfill({status:204,headers:cors});
        const json = (payload,status=200) => route.fulfill({status,headers:cors,json:payload});
        if (gateway === 'atlas-account') {
          accountCalls.push(`${method} ${action}`);
          assert.equal(request.headers().authorization,'Bearer '+lease);
          if (!accountOpen) return await json({code:'SESSION_CLOSED'},401);
          if (action === 'world' && method === 'GET') return await json({revision,records,
            account:{id:uid,assurance:'unverified',startingPresentation:'real',confirmedName:'Synthetic account'},
            expiresAt:new Date(Date.now()+3600000).toISOString()});
          if (action === 'world' && method === 'PUT') {
            const update = request.postDataJSON();
            if(update.revision!==revision)return await json({code:'WORLD_CHANGED'},409);
            records = update.records;
            return await json({revision:++revision,savedAt:new Date().toISOString(),receiptId:'fixture-account-write'});
          }
          assert.ok(['sign-out','revoke'].includes(action));
          accountOpen = false;
          return await json({receipt:{id:'fixture-account-'+action,action:action==='revoke'?'account_link_revoked':'session_closed',time:new Date().toISOString(),summary:{}}});
        }
        assert.equal(gateway,'atlas-sources');
        assert.equal(request.headers().authorization,'Bearer '+holder);
        if (action === 'list') return await json({items:[item],usage,metrics:{...usage,served:[]}});
        assert.equal(action,'media');
        assert.equal(request.postDataJSON().id,photoId);
        return await route.fulfill({status:200,headers:cors,contentType:'image/png',body:photo});
      } catch (error) {
        unexpected.push(error.message);
        await route.abort();
      }
    };
    await context.route('**/*',fixtureRoute);
    await context.addInitScript(keys => {
      window.fixtureSourceStorage = [];
      window.fixtureGuideHolderReads = 0;
      for (const operation of ['getItem','setItem','removeItem']) {
        const original = Storage.prototype[operation];
        Storage.prototype[operation] = function(key,...args) {
          if (keys.includes(key)) {
            // The public Docent transport uses the same browser holder key.
            // Count its pre-existing startup read apart from Sources activity.
            if (key === keys[0] && operation === 'getItem' && new Error().stack?.includes('/src/ai-proxy.js:')) {
              fixtureGuideHolderReads++;
            } else fixtureSourceStorage.push({operation,key});
          }
          return original.call(this,key,...args);
        };
      }
    },sourceKeys);
    page = await context.newPage();
    page.setDefaultTimeout(22000);
    page.on('pageerror',error => errors.push(error.message));
    const dialog = page.getByRole('dialog',{name:'Connected sources'});
    const builder = page.locator('#builder-hud');
    let home, drive;
    const verifyPage = async account => {
      await page.locator('#atlas-button').click();
      await page.locator(`[data-map-node="${drive}"][data-map-scene]`).press('Enter');
      await page.locator('#map-read-page').click();
      const article = page.locator('#page-form article').first();
      await article.waitFor();
      assert.equal(await page.evaluate(() => atlasStatus().room),drive);
      if (account) {
        assert.match(await article.innerText(),/Drive room/i);
        assert.doesNotMatch(await article.innerText(),/Synthetic device|Sample notebook/i);
        assert.equal(await article.locator('[data-managed-source]').count(),0);
      } else {
        const photoBlock = article.locator('[data-managed-source="image"]');
        await photoBlock.scrollIntoViewIfNeeded();
        await photoBlock.locator('img[src^="blob:"]').waitFor();
        assert.match(await article.innerText(),/Synthetic Device Photo/i);
      }
      await page.locator('#page-to-3d').click();
    };
    const openSources = async account => {
      await page.locator('#build-button').click();
      await builder.getByRole('button',{name:'Sources',exact:true}).click();
      if (account) await builder.getByText(unavailable,{exact:false}).waitFor();
      await builder.getByRole('button',{name:'Connected sources',exact:true}).click();
      await dialog.waitFor();
      assert.equal(await dialog.locator('[data-current-place]').innerText(),'Drive room');
      if (account) {
        await dialog.getByText(unavailable,{exact:false}).waitFor();
        assert.equal(await dialog.locator('form').count(),0);
        assert.equal(await dialog.getByRole('button',{name:'Source inspector'}).count(),0);
      } else {
        await dialog.getByRole('button',{name:'Source inspector'}).click();
        await dialog.getByText(archive,{exact:true}).waitFor();
        await dialog.getByText('Synthetic Device Photo',{exact:true}).waitFor();
      }
      await dialog.getByRole('button',{name:'Close connected sources'}).click();
      await builder.getByRole('button',{name:'Back to visiting'}).click();
    };

    await page.goto(origin+prefix+'?safe&test');
    await page.locator('#setup-form [name=name]').fill('Synthetic device');
    await page.locator('#setup-form [name=age]').fill('35');
    await completeArrival(page,{square:false});
    ({home,uid} = await page.evaluate(() => ({home:atlasStatus().room,uid:__atlas.state().lens.profileId})));
    assert.match(home,/^home\//);
    drive = home+'/drive';
    item = {id:photoId,sourceId:'upload-'+photoId,placeId:drive,filename:photoName,contentType:'image/png',
      state:'published',sha256:'c'.repeat(64),uploadedAt:'2026-12-09T15:00:00Z',originalBytes:photo.length,
      previewBytes:photo.length,declarationReceiptId:'fixture-declaration',snapshotReceiptId:'fixture-snapshot',
      scores:Object.fromEntries(['violence','sexual','language','disturbing','viewpoint','sensory'].map(key => [key,{amount:0,graphicness:0}]))};
    await page.evaluate(async ({drive,archive,holderKey,holder}) => {
      const {connectedSources} = await import('./src/connected-sources.js');
      const actorId = __atlas.state().lens.profileId;
      const source = await connectedSources.create({placeId:drive,owner:actorId,kind:'drive',label:archive},{actorId});
      const proposal = await connectedSources.proposeMapping(source.id,'drive-alcoves',{actorId});
      await connectedSources.approveMapping(source.id,proposal.id,{actorId});
      localStorage.setItem(holderKey,holder);
    },{drive,archive,holderKey,holder});
    await enterPlaceByAddress(page,drive);
    await openSources(false);
    await verifyPage(false);
    const baseline = await page.evaluate(keys => keys.map(key => localStorage.getItem(key)),sourceKeys);
    assert.ok(baseline[0] && baseline[2]);
    assert.ok(sourceCalls.some(call => call.action === 'list') && sourceCalls.some(call => call.action === 'media'));
    pass('Warm signed-out Drive showed its archive and rendered its photo through the anonymous client.');

    const guardStart = sourceCalls.length;
    await page.evaluate(({sessionKey,lease}) => sessionStorage.setItem(sessionKey,lease),{sessionKey,lease});
    await page.goto(origin+prefix+'?account&safe&test');
    await page.locator('[data-account-action=entrance]').click();
    await page.locator('#setup-form [name=age]').fill('35');
    await completeArrival(page,{square:false});
    const accountHome = await page.evaluate(() => ({room:atlasStatus().room,lens:__atlas.state().lens}));
    assert.equal(accountHome.room,home);
    assert.equal(accountHome.lens.signedIn,true);
    assert.equal(accountHome.lens.accountId,uid,'The synthetic account deliberately matches the local holder ID.');
    assert.equal(accountHome.lens.profileName,'Synthetic account');
    await enterPlaceByAddress(page,drive);
    await verifyPage(true);
    await openSources(true);
    assert.deepEqual(await page.evaluate(() => fixtureSourceStorage),[]);
    pass('A fresh account reached the same Home and Drive addresses, read Drive in Page and saw the unavailable state in Build and Connected sources.');

    await page.reload();
    await page.waitForFunction(id => window.__atlas?.state().lens.signedIn && atlasStatus().room === id,home);
    await enterPlaceByAddress(page,drive);
    await openSources(true);
    assert.deepEqual(await page.evaluate(() => fixtureSourceStorage),[]);
    pass('Reload restored the account world and kept the source guard active.');

    await page.locator('#profile-chip').click();
    await page.locator('[data-open-account]').click();
    await page.locator('[data-account-action=signout]').click();
    await page.locator('[data-account-action=local]').waitFor();
    const closed = await page.evaluate(async () => {
      const {sourceContext} = await import('./src/source-context.js');
      const {uploadClient} = await import('./src/source-session.js');
      return {mode:sourceContext().mode,error:await uploadClient.list().catch(error => error.message)};
    });
    assert.equal(closed.mode,'closed');
    assert.match(closed.error,/session closes/);
    const accountTraffic = sourceCalls.slice(guardStart);
    assert.deepEqual(accountTraffic,[]);
    assert.deepEqual(await page.evaluate(() => fixtureSourceStorage),[]);
    assert.doesNotMatch(JSON.stringify(records),/Synthetic device|atlas-ai-anonymous-holder|mock-sources/i);
    const guideHolderStartupReadsOnReload = await page.evaluate(() => fixtureGuideHolderReads);

    const localStart = sourceCalls.length;
    await page.locator('[data-account-action=local]').click();
    await page.waitForFunction(id => window.__atlas && !__atlas.state().lens.signedIn && atlasStatus().room === id,home);
    await enterPlaceByAddress(page,drive);
    await openSources(false);
    await verifyPage(false);
    assert.deepEqual(await page.evaluate(keys => keys.map(key => localStorage.getItem(key)),sourceKeys),baseline);
    const after = sourceCalls.slice(localStart);
    assert.ok(after.some(call => call.action === 'list') && after.some(call => call.action === 'media'));
    pass('Sign-out stayed closed until signed-out TEST MODE was explicitly chosen. It recovered the same archive, photo and browser records.');
    accountOpen = true;
    await page.evaluate(({sessionKey,lease}) => sessionStorage.setItem(sessionKey,lease),{sessionKey,lease});
    await page.goto(origin+prefix+'?safe&test');
    await page.waitForFunction(id => window.__atlas?.state().lens.signedIn && atlasStatus().room === id,home);
    await page.evaluate(()=>__atlas.discovery.profiles.session.flush());
    const second = await browser.newContext({viewport:{width:430,height:932},hasTouch:true,isMobile:true,serviceWorkers:'block'});
    await second.route('**/*',fixtureRoute);
    await second.addInitScript(({sessionKey,lease})=>sessionStorage.setItem(sessionKey,lease),{sessionKey,lease});
    const other = await second.newPage();other.setDefaultTimeout(22000);other.on('pageerror',error=>errors.push(error.message));
    const revocationStart=sourceCalls.length;
    await other.goto(origin+prefix+'?safe&test');
    await other.waitForFunction(id=>window.__atlas?.state().lens.signedIn&&atlasStatus().room===id,home);
    assert.equal(await other.evaluate(()=>__atlas.state().lens.profileName),'Synthetic account');
    assert.equal(await other.evaluate(()=>Object.keys(localStorage).some(k=>k.startsWith('living-atlas.profiles'))),false);
    pass('A separate browser context restored the same account-owned Home from account records.');
    await page.evaluate(async()=>{const {openAccount}=await import('./src/account-entry.js');openAccount();});
    await page.locator('#account-revoke summary').click();await page.locator('[data-account-action=revoke]').click();
    await page.locator('[data-account-action=local]').waitFor();
    await other.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    await other.locator('[data-account-action=local]').waitFor();
    for(const holderPage of [page,other]){
      assert.equal(await holderPage.evaluate(async()=>(await import('./src/source-context.js')).sourceContext().mode),'closed');
      assert.equal(await holderPage.evaluate(()=>sessionStorage.getItem('living-atlas.account-session.v1')),null);
      assert.equal(await holderPage.locator('#world').isVisible(),false);
    }
    assert.deepEqual(sourceCalls.slice(revocationStart),[]);
    pass('Positive fixture revocation closed both account worlds and kept their source context closed.');
    await second.close();
    assert.deepEqual(unexpected,[]);
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({proof,accountSourceRequests:accountTraffic.length,accountSourceStorageOperations:0,
      guideHolderStartupReadsOnReload,signedOutSourceActions:[...new Set(after.map(call => call.action))],
      fixtureSignOut:accountCalls.includes('POST sign-out'),fixtureRevocation:accountCalls.includes('POST revoke'),entryModules:'unmodified',liveCalls:0}));
  } catch (error) {
    console.error(await page?.evaluate(() => ({status:window.atlasStatus?.(),page:document.body.innerText.slice(-2400)})).catch(() => ({})));
    throw error;
  } finally { await browser.close(); }
})().catch(error => { console.error(error);process.exitCode=1; });
