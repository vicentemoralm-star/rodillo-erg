#!/usr/bin/env node
/* Prueba de humo de Rodillo ERG en modo simulación, sin equipos.
   Uso: node tests/smoke.js [ruta/a/index.html]
   Requiere Node y Playwright con Chromium: npm i -g playwright && npx playwright install chromium
   Abre la app con #x60 (60 veces más rápido) en un navegador sin ventana y recorre:
   calibración completa, sweet spot subiendo la intensidad, sweet spot bajándola con saltos y pausa,
   y una sesión de resistencia interrumpida que se continúa, se recupera como resultado y se descarta.
   Tarda unos dos minutos. Termina con código 1 si alguna comprobación falla. */
"use strict";
const path = require("path");
const { chromium } = require("playwright");

const file = path.resolve(process.argv[2] || path.join(__dirname, "..", "index.html"));
const URL = "file://" + file + "#x60";
let failures = 0;
const check = (cond, msg) => { console.log((cond ? "  ok    " : "  FALLA ") + msg); if (!cond) failures++; };
const hidden = (page, id) => page.$eval("#" + id, el => el.classList.contains("hidden"));
const text = (page, id) => page.$eval("#" + id, el => el.textContent.trim());
const totalSecs = page => page.$eval("#totTime", el => { const m = /(\d+):(\d+)/.exec(el.textContent); return m ? +m[1] * 60 + +m[2] : 0; });
async function waitFor(page, fn, msg, timeout = 120000){
  try { await page.waitForFunction(fn, null, { timeout, polling: 50 }); }
  catch(e){ throw new Error("Tiempo agotado esperando: " + msg); }
}
const waitResults = page => waitFor(page, () => !document.getElementById("results").classList.contains("hidden"), "pantalla de resultados");
const blur = page => page.evaluate(() => document.activeElement && document.activeElement.blur());
const summary = page => page.evaluate(() => summaryText());

async function calibration(page){
  console.log("Calibración suave");
  await page.fill("#inStart", "100"); await page.fill("#inStep", "20");
  await page.check("#wk-calib");
  check((await text(page, "ivNext")) === "Duración máxima 57 min", "duración prevista de la calibración");
  await page.click("#btnStart");
  const answers = { 100: 3, 120: 4, 140: 5, 160: 5, 180: 6, 200: 7 };   // esfuerzo por escalón (W)
  for (;;){
    await waitFor(page, () => !document.getElementById("rpeBox").classList.contains("hidden") || !document.getElementById("results").classList.contains("hidden"), "pregunta de esfuerzo o resultados");
    if (!(await hidden(page, "results"))) break;
    const title = await text(page, "rpeTitle"), w = +(/\((\d+) W\)/.exec(title) || [])[1];
    if (!answers[w]) throw new Error("Pregunta inesperada: " + title);
    await page.click(`#rpeScale button[data-v="${answers[w]}"]`);
    await waitFor(page, () => document.getElementById("rpeBox").classList.contains("hidden"), "cierre de la pregunta", 10000);
  }
  const t = await summary(page);
  check(/FTP propuesto: 180 W/.test(t), "FTP provisorio 180 W: escalón más alto completado con esfuerzo ≤ 6");
  check(/Escalón 6;/.test(t) && !/Escalón 7;/.test(t), "pasó a la vuelta a la calma tras el escalón marcado con 7");
  check(/Vuelta a la calma;/.test(t), "incluye la vuelta a la calma");
  check(/ppm cada 10 W/.test(await text(page, "resBody")), "pendiente pulso/potencia calculada");
  check(/, \d+ min$/.test(await text(page, "resTitle")), "título con minutos: " + await text(page, "resTitle"));
  const secs = await page.evaluate(() => lastRun.summary.secs);
  const [tcxN, csvN] = await page.evaluate(() => [(tcx().match(/<Trackpoint>/g) || []).length, csv().split("\n").length - 1]);
  check(tcxN === secs && csvN === secs, `TCX y CSV con un punto por segundo (${secs})`);
  check((await page.evaluate(() => tcx())).startsWith('<?xml version="1.0"'), "TCX bien formado al inicio");
  check(await page.evaluate(() => localStorage.getItem("rodillo.run")) === null, "copia de seguridad borrada al terminar");
  await page.click("#btnUseFtp");
  check((await page.inputValue("#inFtp")) === "180", "FTP guardado en ajustes");
  await page.click("#btnNew");
}

async function sweetspotUp(page){
  console.log("Sweet spot subiendo la intensidad al 102 %");
  await page.check("#wk-sweetspot");
  check((await text(page, "ivNext")) === "Duración máxima 47 min", "duración prevista del sweet spot");
  await page.click("#btnStart");
  await page.click("#btnUp");
  check((await text(page, "scaleLbl")) === "102 %", "intensidad 102 % con el botón");
  check((await text(page, "vTarget")) === "92", "objetivo escalado: 90 W × 1,02 = 92 W");
  check(/% FTP/.test(await text(page, "uTarget")), "porcentaje del FTP junto al objetivo");
  await waitResults(page);
  check(!(await hidden(page, "rpeBox")), "pide el esfuerzo de la sesión completa");
  await page.click('#rpeScale button[data-v="5"]');
  const t = await summary(page);
  check(/FTP propuesto: 184 W/.test(t), "sube 2 %: 180 → 184 al completar al 102 % con esfuerzo 5");
  check(/Intensidad 102 %/.test(t), "resumen indica intensidad 102 %");
  check(/Sweet spot 1 de 3; 163;/.test(t), "objetivo registrado con la intensidad aplicada (160 × 1,02 = 163)");
  check(/Motivo: /.test(t), "resumen incluye el motivo del cambio");
  await page.click("#btnNew");
}

async function sweetspotDown(page){
  console.log("Sweet spot bajando al 94 %, saltando calentamientos y pausando");
  await page.check("#wk-sweetspot"); await page.click("#btnStart"); await blur(page);
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowDown");
  check((await text(page, "scaleLbl")) === "94 %", "intensidad 94 % con las flechas");
  await page.click("#btnSkip"); await page.click("#btnSkip"); await blur(page);
  check((await text(page, "ivName")).startsWith("Sweet spot 1"), "primer bloque tras saltar los calentamientos");
  await page.keyboard.press("Space");
  check(/en pausa/.test(await text(page, "ivName")), "pausa con la barra espaciadora");
  const before = await totalSecs(page); await new Promise(r => setTimeout(r, 600));
  check((await totalSecs(page)) === before, "el tiempo no avanza en pausa");
  await page.keyboard.press("Space");
  await waitFor(page, () => document.getElementById("ivName").textContent.startsWith("Vuelta a la calma"), "llegada a la vuelta a la calma");
  await page.click("#btnStop");
  await waitResults(page);
  await page.click('#rpeScale button[data-v="6"]');
  const t = await summary(page);
  check(!/FTP propuesto/.test(t), "no cambia el FTP al completar con menos intensidad");
  check(/bajando la intensidad al 94%/.test(t), "explica que se bajó la intensidad");
  check(/Intensidad 94 %/.test(t), "resumen indica intensidad 94 %");
  check(/parcial/.test(await text(page, "resBody")), "intervalos saltados marcados como parciales");
  await page.click("#btnNew");
}

async function recovery(page){
  console.log("Sesión interrumpida: continuar");
  await page.check("#wk-endurance"); await page.click("#btnStart");
  await waitFor(page, () => /(\d+):(\d+)/.exec(document.getElementById("totTime").textContent).slice(1).reduce((a, b) => a * 60 + +b, 0) >= 120, "dos minutos de sesión");
  await page.reload();
  check(!(await hidden(page, "resume")), "aviso de sesión sin terminar tras recargar");
  check(/Resistencia 45 min/.test(await text(page, "resumeTxt")), "el aviso nombra la sesión");
  await page.click("#btnSim"); await page.click("#btnResume");
  check(await hidden(page, "setup") && (await text(page, "btnPause")) === "Continuar" && /en pausa/.test(await text(page, "ivName")), "se retoma en pausa");
  const saved = await totalSecs(page);
  check(saved >= 110 && saved <= 125, "tiempo recuperado (" + saved + " s, guardado cada 10 s)");
  await page.click("#btnPause");
  await waitFor(page, () => /(\d+):(\d+)/.exec(document.getElementById("totTime").textContent).slice(1).reduce((a, b) => a * 60 + +b, 0) >= 150, "la sesión sigue avanzando");
  await page.click("#btnStop"); await waitResults(page);
  check(/^Resistencia 45 min, \d+ min$/.test(await text(page, "resTitle")), "resultado de la sesión continuada");
  check(await page.evaluate(() => localStorage.getItem("rodillo.run")) === null, "copia de seguridad borrada al terminar");
  await page.click('#rpeScale button[data-v="4"]'); await page.click("#btnNew");

  console.log("Sesión interrumpida: ver resultado");
  await page.click("#btnStart");
  await waitFor(page, () => /(\d+):(\d+)/.exec(document.getElementById("totTime").textContent).slice(1).reduce((a, b) => a * 60 + +b, 0) >= 60, "un minuto de sesión");
  await page.reload();
  await page.click("#btnResumeRes");
  check(!(await hidden(page, "results")) && await hidden(page, "setup") && await hidden(page, "resume"), "muestra el resultado de la sesión recuperada");
  check(/^Resistencia 45 min, 1 min$/.test(await text(page, "resTitle")), "título del resultado recuperado: " + await text(page, "resTitle"));
  check(await page.evaluate(() => localStorage.getItem("rodillo.run")) === null, "copia de seguridad borrada al recuperar");
  await page.click('#rpeScale button[data-v="3"]'); await page.click("#btnNew");

  console.log("Sesión interrumpida: descartar");
  await page.click("#btnSim"); await page.click("#btnStart");
  await waitFor(page, () => /(\d+):(\d+)/.exec(document.getElementById("totTime").textContent).slice(1).reduce((a, b) => a * 60 + +b, 0) >= 40, "cuarenta segundos de sesión");
  await page.reload();
  await page.click("#btnResumeDrop");
  check(await hidden(page, "resume") && await page.evaluate(() => localStorage.getItem("rodillo.run")) === null, "descartada y sin copia de seguridad");
  await page.reload();
  check(await hidden(page, "resume"), "no vuelve a avisar tras descartar");
}

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
  const errors = [];
  page.on("pageerror", e => errors.push(String(e)));
  page.on("dialog", d => d.accept());   // acepta el aviso "beforeunload" al recargar con una sesión en curso
  await page.goto(URL);
  await page.evaluate(() => localStorage.clear()); await page.reload();
  await page.click("#btnSim");
  check((await text(page, "btnSim")) === "Salir de simulación", "modo simulación activo");
  try {
    await calibration(page);
    await sweetspotUp(page);
    await sweetspotDown(page);
    await recovery(page);
    const rows = await page.$$eval("#history tbody tr", r => r.length);
    check(rows === 5, "historial con 5 sesiones (" + rows + ")");
  } catch(e){ console.log("  ERROR " + e.message); failures++; }
  check(errors.length === 0, "sin errores de JavaScript" + (errors.length ? ": " + errors.join(" | ") : ""));
  await browser.close();
  console.log(failures ? `\n${failures} comprobación(es) fallida(s)` : "\nTodo en orden");
  process.exit(failures ? 1 : 0);
})();
