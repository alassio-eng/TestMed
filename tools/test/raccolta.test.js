/* Test nel browser della sezione «Raccolta di esercizi» e regressioni.
   Uso: dalla radice del repository
     python3 -m http.server 8765 &   node tools/test/raccolta.test.js
   (variabile BASE per un altro indirizzo). Richiede Playwright con Chromium. */
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://localhost:8765/';
let fallimenti = 0;
const ok = (cond, msg) => { console.log((cond ? 'ok   ' : 'FAIL ') + msg); if (!cond) fallimenti++; };

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const errJs = [];
  page.on('pageerror', e => errJs.push(e.message));
  page.on('dialog', d => d.accept());
  await page.goto(BASE);
  await page.waitForFunction(() => typeof banco !== 'undefined' && banco.materie && banco.materie.length >= 3, null, { timeout: 15000 });

  const vai = id => page.evaluate(id => cambiaMateria(id), id);

  // 1. visibilità della sezione
  for (const mid of ['chimica', 'biologia']) {
    await vai(mid);
    ok(await page.$eval('#raccolte-box', b => b.hidden), `${mid}: sezione raccolte nascosta`);
  }
  await vai('fisica');
  ok(!(await page.$eval('#raccolte-box', b => b.hidden)), 'fisica: sezione raccolte visibile');
  const tag = await page.$$eval('#raccolte-box .unit .unit-tag', t => t.map(x => x.textContent));
  ok(JSON.stringify(tag) === JSON.stringify(['✦', 'U1', 'U2', 'U3', 'U5', 'U6']), 'pulsanti: misto + U1 U2 U3 U5 U6 → ' + tag.join(' '));

  // 2. dati della raccolta
  const info = await page.evaluate(() => {
    const m = M(); const r = m.raccolte[0];
    return { n: r.domande.length, es: m.esercizi.length,
      fuoriBanco: !m.domande.some(q => q.raccolta),
      registrate: r.domande.every(q => banco.perId[chiave('fisica', q.id)] === q) };
  });
  ok(info.n === 63 && info.es === 63, 'raccolta: 63 domande');
  ok(info.fuoriBanco, 'le domande della raccolta non entrano nel banco normale');
  ok(info.registrate, 'le domande della raccolta sono registrate in banco.perId');

  // 3. test misto: 15 = 8 + 7, solo raccolta, ripetuto
  for (let i = 0; i < 5; i++) {
    const r = await page.evaluate(() => {
      const { domande } = componiRaccolta(M().raccolte[0]);
      return { n: domande.length, m: domande.filter(q => q.tipo === 'multipla').length,
        solo: domande.every(q => q.raccolta === 'esercizi'),
        ordine: domande.findIndex(q => q.tipo === 'completamento') >= domande.filter(q => q.tipo === 'multipla').length,
        unici: new Set(domande.map(q => q.id)).size };
    });
    ok(r.n === 15 && r.m === 8 && r.solo && r.ordine && r.unici === 15, `test misto #${i + 1}: 15 (8+7), solo raccolta, ordinato, senza doppioni`);
  }
  // 4. test per unità
  for (const u of ['u1', 'u2', 'u3', 'u5', 'u6']) {
    const r = await page.evaluate(u => {
      const rac = M().raccolte[0];
      const { domande } = componiRaccolta(rac, u);
      return { n: domande.length, pool: rac.domande.filter(q => q.unita === u).length,
        ok: domande.every(q => q.raccolta && q.unita === u) };
    }, u);
    ok(r.ok && r.n === Math.min(15, r.pool), `unità ${u}: ${r.n} domande, tutte della raccolta e dell'unità`);
  }
  // 5. i test normali non pescano dalla raccolta
  const pulito = await page.evaluate(() => {
    let ok = true;
    for (const a of ['u1', 'u2', 'u3', 'u4', 'u5', 'u6', 'u7', 'all']) {
      const { domande } = componiTest(a);
      if (domande.some(q => q.raccolta || q.appello)) ok = false;
    }
    return ok;
  });
  ok(pulito, 'test di unità e completo: nessuna domanda di raccolte o appelli');

  // 6. risposte numeriche e simboli
  const acc = await page.evaluate(() => {
    const q = id => banco.perId[chiave('fisica', id)];
    return {
      lt: rispostaCorretta(q('es-032'), '<'), ltp: rispostaCorretta(q('es-032'), 'minore'),
      gt: rispostaCorretta(q('es-032'), '>'),
      neg: rispostaCorretta(q('es-038'), '−0,75'), neg2: rispostaCorretta(q('es-038'), '-0,75'),
      pos: rispostaCorretta(q('es-038'), '0,75'),
      c54: rispostaCorretta(q('es-054'), '5'), c128: rispostaCorretta(q('es-128'), 'zero'),
      vuota: rispostaCorretta(q('es-007'), null)
    };
  });
  ok(acc.lt && acc.ltp && !acc.gt, 'es-032: «<» e «minore» accettati, «>» no');
  ok(acc.neg && acc.neg2 && !acc.pos, 'es-038: «−0,75» e «-0,75» accettati, «0,75» no');
  ok(acc.c54 && acc.c128, 'es-054 «5» ed es-128 «zero» accettati');
  ok(!acc.vuota, 'multipla senza risposta non conta come giusta');

  // 7. svolgimento dall'interfaccia: errori registrati
  await page.click('#raccolte-box .unit.full');
  await page.waitForSelector('#view-test:not([hidden])');
  const intest = await page.$eval('#test-question .qtype', e => e.textContent);
  ok(/esercizio n\. \d+/.test(intest), 'intestazione con numero dell\'esercizio: ' + intest);
  await page.click('#btn-submit');
  await page.waitForSelector('#view-results:not([hidden])');
  const dopo = await page.evaluate(() => {
    const s = stato.sessioni[stato.sessioni.length - 1];
    return { ambito: s.ambito, tot: s.totale, err: Object.keys(stato.errori).filter(k => k.startsWith('fisica/es-')).length,
      etichetta: etichettaAmbito(s.ambito) };
  });
  ok(dopo.ambito === 'raccolta:esercizi' && dopo.tot === 15, 'sessione salvata con ambito raccolta:esercizi');
  ok(dopo.err === 15, 'errori della raccolta registrati in «I miei errori» (' + dopo.err + ')');
  await page.click('#btn-results-home');
  await page.click('#btn-errors');
  const tagErr = await page.$$eval('#errors-list', l => l.map(x => x.textContent).join(' '));
  ok(/esercizio|Raccolta|raccolta/.test(tagErr), 'elenco errori: etichetta della raccolta');
  await page.click('#btn-home').catch(() => {});

  // 8. le inedite scendono dopo il test
  const ined = await page.evaluate(() => M().raccolte[0].domande.filter(q => !vistaDi(q)).length);
  ok(ined === 48, 'inedite dopo un test: ' + ined + ' su 63');

  // 9. sfoglia: sorgente «raccolte»
  await page.evaluate(() => mostra('home'));
  await page.click('#btn-browse');
  await page.evaluate(() => { document.querySelector('#browse-filters').open = true; });
  await page.selectOption('#browse-source', 'raccolte');
  const cnt = await page.$eval('#browse-count', e => e.textContent);
  ok(/63/.test(cnt), 'sfoglia, solo raccolte: ' + cnt);
  await page.selectOption('#browse-source', 'tutte');
  const cntT = await page.$eval('#browse-count', e => e.textContent);
  const attese = await page.evaluate(() => M().domande.length + M().appelli.reduce((a, x) => a + x.domande.length, 0) + 63);
  ok(cntT.includes(String(attese)), `sfoglia, tutto: ${cntT} (attese ${attese})`);
  await page.evaluate(() => cambiaMateria('chimica'));
  await page.evaluate(() => mostra('home'));
  await page.click('#btn-browse');
  const dis = await page.$eval('#browse-source option[value="raccolte"]', o => o.disabled);
  ok(dis, 'chimica: sorgente «raccolte» disabilitata');

  // 10. regressioni: test completo e appelli in tutte le materie
  for (const mid of ['chimica', 'fisica', 'biologia']) {
    const reg = await page.evaluate(mid => {
      cambiaMateria(mid);
      const m = M();
      const c = componiTest('all').domande;
      return { completo: c.length, pulito: !c.some(q => q.raccolta || q.appello),
        ap: m.appelli.length >= 2 && m.appelli.every(a => a.domande.length === 31) };
    }, mid);
    ok(reg.completo === 31 && reg.pulito && reg.ap, `${mid}: test completo 31 senza domande esterne, almeno due appelli da 31`);
  }

  // 11. versione e cache offline della raccolta
  const ver = await page.evaluate(() => APP_VERSIONE);
  ok(ver === 'v14', 'versione app ' + ver);
  await page.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller, null, { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(1500);
  const inCache = await page.evaluate(async () => {
    const nomi = await caches.keys();
    for (const n of nomi) {
      const c = await caches.open(n);
      for (const r of await c.keys()) if (r.url.includes('raccolte/fisica-esercizi.json')) return n;
    }
    return null;
  });
  ok(!!inCache, 'raccolta nella cache del service worker: ' + inCache);

  ok(errJs.length === 0, 'nessun errore JavaScript' + (errJs.length ? ': ' + errJs.join(' | ') : ''));
  await browser.close();
  console.log(fallimenti ? `\n${fallimenti} test falliti` : '\nTutti i test superati');
  process.exit(fallimenti ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
