#!/usr/bin/env node
/* Prueba de humo de Rodillo ERG en modo simulación, sin equipos.
   Uso: node tests/smoke.js [ruta/a/index.html]
   Requiere Node y Playwright con Chromium: npm i -g playwright && npx playwright install chromium
   Abre la app con #x60 (60 veces más rápido) en un navegador sin ventana y recorre:
   calibración completa (con la descarga real del FIT), sweet spot subiendo la intensidad, sweet spot bajándola con saltos,
   pausa y pausa automática, una sesión de resistencia a velocidad real con un bloqueo del hilo y una pausa (eventos de pausa
   en el FIT y hueco en el TCX), una sesión interrumpida que se continúa, se recupera como resultado y se descarta,
   comprobaciones unitarias con muestras sintéticas (huecos, ráfagas, datos ausentes), los parsers Bluetooth y la calibración,
   y el planificador (reglas del día, construcción exacta, modelo de carga, niveles, importación FIT/TCX/ZIP/GZ, sesión de 53 min).
   Tarda unos cuatro minutos. Termina con código 1 si alguna comprobación falla. */
"use strict";
const path = require("path");
const fs = require("fs");
const { chromium } = require("playwright");

const file = path.resolve(process.argv[2] || path.join(__dirname, "..", "index.html"));
const URL = "file://" + file + "#x60";
const FIT_EPOCH = 631065600;
let failures = 0;
const check = (cond, msg) => { console.log((cond ? "  ok    " : "  FALLA ") + msg); if (!cond) failures++; };
const hidden = (page, id) => page.$eval("#" + id, el => el.classList.contains("hidden"));
const text = (page, id) => page.$eval("#" + id, el => el.textContent.trim());
const totalSecs = page => page.$eval("#totTime", el => { const m = /(\d+):(\d+)/.exec(el.textContent); return m ? +m[1] * 60 + +m[2] : 0; });
async function waitFor(page, fn, msg, timeout = 120000, arg = null){
  try { await page.waitForFunction(fn, arg, { timeout, polling: 50 }); }
  catch(e){ throw new Error("Tiempo agotado esperando: " + msg); }
}
const waitSecs = (page, s, msg) => waitFor(page, s => /(\d+):(\d+)/.exec(document.getElementById("totTime").textContent).slice(1).reduce((a, b) => a * 60 + +b, 0) >= s, msg, 120000, s);
const waitResults = page => waitFor(page, () => !document.getElementById("results").classList.contains("hidden"), "pantalla de resultados");
const summary = page => page.evaluate(() => summaryText());
const fitBytes = async page => Uint8Array.from(await page.evaluate(() => Array.from(fit())));

/* Lector FIT mínimo e independiente del codificador de la app: cabecera, CRC (variante bit a bit, no la de tabla),
   definiciones (con el tamaño validado contra el tipo base) y datos. Devuelve los mensajes por número global con los campos por número. */
function parseFit(b){
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const crc = (from, to) => { let c = 0; for (let i = from; i < to; i++){ c ^= b[i]; for (let k = 0; k < 8; k++) c = (c & 1) ? (c >>> 1) ^ 0xA001 : c >>> 1; } return c; };
  const SZ = { 0x00:1, 0x01:1, 0x02:1, 0x83:2, 0x84:2, 0x85:4, 0x86:4, 0x8C:4 };   // bytes por tipo base; las cadenas (0x07) llevan su tamaño
  const hdr = b[0], size = dv.getUint32(4, true);
  const out = { magic: String.fromCharCode(...b.slice(8, 12)), sizeOk: b.length === hdr + size + 2, hdrCrcOk: dv.getUint16(12, true) === crc(0, 12),
                crcOk: dv.getUint16(b.length - 2, true) === crc(0, b.length - 2), msgs: {} };
  const defs = {}; let p = hdr;
  while (p < hdr + size){
    const h = b[p++], local = h & 0x0F;
    if (h & 0x80) throw new Error("cabecera comprimida inesperada");
    if (h & 0x40){
      const arch = b[p + 1], global = dv.getUint16(p + 2, !arch), nf = b[p + 4], fields = []; p += 5;
      for (let i = 0; i < nf; i++){
        const f = { num: b[p], size: b[p + 1], type: b[p + 2] }; p += 3;
        if (f.type !== 0x07 && SZ[f.type] !== f.size) throw new Error("tipo base y tamaño incoherentes en el campo " + f.num + " del mensaje " + global);
        fields.push(f);
      }
      if (h & 0x20) throw new Error("campos de desarrollador no soportados por el lector");
      defs[local] = { global, arch, fields };
    } else {
      const d = defs[local]; if (!d) throw new Error("dato sin definición previa");
      const m = {};
      for (const f of d.fields){
        m[f.num] = f.type === 0x07 ? String.fromCharCode(...b.slice(p, p + f.size)).replace(/\0[\s\S]*$/, "")
                 : f.size === 1 ? b[p] : f.size === 2 ? dv.getUint16(p, !d.arch) : dv.getUint32(p, !d.arch);
        p += f.size;
      }
      (out.msgs[d.global] = out.msgs[d.global] || []).push(m);
    }
  }
  out.endOk = p === hdr + size;
  return out;
}
// Potencia normalizada de referencia, escrita aparte de la de la app.
function npRef(P){ if (P.length < 60) return null; let acc = 0, n = 0; for (let i = 29; i < P.length; i++){ let s = 0; for (let k = i - 29; k <= i; k++) s += P[k]; acc += (s / 30) ** 4; n++; } return (acc / n) ** 0.25; }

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
    await page.click("#btnPause");   // la pregunta dura 45 s de sesión (0,75 s reales a x60): se congela mientras se responde
    if (!(await page.evaluate(() => run.askIdx === run.idx))) throw new Error("La pregunta de esfuerzo llegó tarde (el escalón ya había terminado)");
    const title = await text(page, "rpeTitle"), w = +(/\((\d+) W\)/.exec(title) || [])[1];
    if (!answers[w]) throw new Error("Pregunta inesperada: " + title);
    await page.click(`#rpeScale button[data-v="${answers[w]}"]`);
    await waitFor(page, () => document.getElementById("rpeBox").classList.contains("hidden"), "cierre de la pregunta", 10000);
    await page.click("#btnPause");
  }
  const t = await summary(page);
  check(/FTP propuesto: 180 W/.test(t), "FTP provisorio 180 W: escalón más alto completado con esfuerzo ≤ 6");
  check(/Escalón 6;/.test(t) && !/Escalón 7;/.test(t), "pasó a la vuelta a la calma tras el escalón marcado con 7");
  check(/Vuelta a la calma;/.test(t), "incluye la vuelta a la calma");
  check(/ppm cada 10 W/.test(await text(page, "resBody")), "pendiente pulso/potencia calculada");
  check(/, \d+ min$/.test(await text(page, "resTitle")), "título con minutos: " + await text(page, "resTitle"));
  const secs = await page.evaluate(() => lastRun.summary.secs);
  const [tcxN, csvN, csvHead] = await page.evaluate(() => [(tcx().match(/<Trackpoint>/g) || []).length, csv().split("\n").length - 1, csv().split("\n")[1]]);
  check(tcxN === secs && csvN === secs, `TCX y CSV con un punto por segundo (${secs})`);
  check(/^1,\d{4}-\d{2}-\d{2}T[\d:.]+Z,Calentamiento,/.test(csvHead), "CSV con el instante real de cada muestra");
  check((await page.evaluate(() => tcx())).startsWith('<?xml version="1.0"'), "TCX bien formado al inicio");
  const laps = await page.evaluate(() => lastRun.summary.per.length), per = await page.evaluate(() => lastRun.summary.per);
  check((await page.evaluate(() => (tcx().match(/<Lap /g) || []).length)) === laps, "TCX: una vuelta por intervalo");
  const fp = parseFit(await fitBytes(page)), se = fp.msgs[18][0];
  check(fp.magic === ".FIT" && fp.sizeOk && fp.hdrCrcOk && fp.crcOk && fp.endOk, "FIT: cabecera, tamaño y los dos CRC correctos");
  check(fp.msgs[0][0][0] === 4 && fp.msgs[0][0][1] === 255 && fp.msgs[0][0][8] === "Rodillo ERG", "FIT: file_id de tipo actividad, fabricante development, nombre del producto");
  check(fp.msgs[20].length === secs, "FIT: un record por segundo");
  check(fp.msgs[19].length === laps && se[26] === laps && se[25] === 0, `FIT: una vuelta por intervalo (${laps}) y num_laps coincide`);
  check(se[5] === 2 && se[6] === 6 && fp.msgs[19].every(l => l[25] === 2 && l[39] === 6), "FIT: ciclismo indoor en session y laps");
  check(se[8] === secs * 1000 && se[7] >= se[8], "FIT: tiempo de temporizador = segundos activos, transcurrido ≥ temporizador");
  check(se[45] === 0xFFFF && se[36] === 0xFFFF && se[35] === 0xFFFF, "FIT: sin FTP al empezar, threshold_power, IF y TSS quedan inválidos");
  check(fp.msgs[19].reduce((a, l) => a + l[8], 0) === se[8] && fp.msgs[19].every((l, i) => l[8] === per[i].n * 1000 && l[19] === Math.round(per[i].p) &&
        l[23] === ({ warm:2, cool:3, rest:4 }[per[i].type] ?? 0) && l[24] === (i === laps - 1 ? 7 : 1)), "FIT: tiempo, potencia media, intensidad y disparador por vuelta");
  const ev = fp.msgs[21].map(e => e[1]);
  check(ev[0] === 0 && ev[ev.length - 1] === 4 && ev.length === 2, "FIT: eventos de temporizador inicio y fin, sin pausas");
  check(fp.msgs[34].length === 1 && fp.msgs[34][0][1] === 1, "FIT: un mensaje activity con una sesión");
  const smp = await page.evaluate(() => lastRun.samples.slice(100, 101)[0]);
  check(fp.msgs[20][100][7] === (smp.p ?? 0xFFFF) && fp.msgs[20][100][3] === (smp.hr ?? 0xFF), "FIT: record 100 coincide con la muestra (potencia y pulso)");
  const rt = fp.msgs[20].map(r => r[253]);
  check(rt.every((t, i) => !i || t > rt[i - 1]) && fp.msgs[19].every(l => l[2] + l[7] / 1000 === l[253]) && se[2] + se[7] / 1000 === se[253],
        "FIT: tiempos de records crecientes; start_time + transcurrido = timestamp en laps y session");
  const fitLen = (await fitBytes(page)).length;
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#btnFit")]);
  const bytes = fs.readFileSync(await dl.path());
  check(/^rodillo-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}\.fit$/.test(dl.suggestedFilename()) && bytes.length === fitLen && bytes[0] === 14,
        "descarga del FIT con nombre y contenido (" + dl.suggestedFilename() + ")");
  check(await page.evaluate(() => localStorage.getItem("rodillo.run")) === null, "copia de seguridad borrada al terminar");
  await page.click("#btnUseFtp");
  check((await page.inputValue("#inFtp")) === "180", "FTP guardado en ajustes");
  await page.click("#btnNew");
}

async function sweetspotUp(page){
  console.log("Sweet spot subiendo la intensidad al 102 %");
  await page.check("#wk-sweetspot");
  check((await text(page, "ivNext")) === "Duración máxima 47 min", "duración prevista del sweet spot");
  check(await page.$eval("#btnSim", b => !b.disabled), "la simulación se puede cambiar fuera de sesión");
  await page.click("#btnStart");
  check(await page.$eval("#btnSim", b => b.disabled), "la simulación no se puede cambiar durante la sesión");
  await page.click("#btnUp");
  check((await text(page, "scaleLbl")) === "102 %", "intensidad 102 % con el botón");
  await page.keyboard.press("Space");
  check(/en pausa/.test(await text(page, "ivName")) && (await text(page, "scaleLbl")) === "102 %", "Espacio pausa aunque se acabe de pulsar un botón con el ratón");
  await page.keyboard.press("Space");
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
  const fp = parseFit(await fitBytes(page)), se = fp.msgs[18][0], s = await page.evaluate(() => lastRun.summary);
  check(se[45] === 180 && se[34] === Math.round(s.np) && Math.abs(se[36] - s.ifac * 1000) <= 0.5 && Math.abs(se[35] - s.tss * 10) <= 0.5, "FIT: FTP, NP, IF×1000 y TSS×10 de la sesión coinciden con la pantalla");
  check(/IF \d,\d\d · TSS \d+/.test(await text(page, "resBody")) && /IF \d,\d\d, TSS \d+/.test(t), "IF y TSS en resultados y resumen, con coma decimal");
  await page.click("#btnNew");
}

async function sweetspotDown(page){
  console.log("Sweet spot bajando al 94 %, saltando calentamientos, pausando y con pausa automática");
  await page.check("#wk-sweetspot"); await page.click("#btnStart");
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowDown");
  check((await text(page, "scaleLbl")) === "94 %", "intensidad 94 % con las flechas");
  await waitSecs(page, 15, "un tick de sesión");   // que el primer calentamiento tenga muestras y salga como parcial
  await page.click("#btnSkip"); await page.click("#btnSkip");
  check((await text(page, "ivName")).startsWith("Sweet spot 1"), "primer bloque tras saltar los calentamientos");
  await page.keyboard.press("Space");
  check(/en pausa/.test(await text(page, "ivName")), "pausa con la barra espaciadora");
  const before = await totalSecs(page); await new Promise(r => setTimeout(r, 600));
  check((await totalSecs(page)) === before, "el tiempo no avanza en pausa");
  await page.keyboard.press("Space");
  await page.evaluate(() => { run.last = performance.now() - 9000; });   // como si el navegador hubiera congelado la pestaña 9 s
  await page.waitForTimeout(400);
  check((await text(page, "btnPause")) === "Continuar" && /en pausa/.test(await text(page, "ivName")), "se pausa sola si el reloj del navegador se detuvo más de 8 s");
  await page.click("#btnPause");
  await waitFor(page, () => document.getElementById("ivName").textContent.startsWith("Vuelta a la calma"), "llegada a la vuelta a la calma");
  await page.waitForTimeout(300);   // al menos un tick de vuelta a la calma, para que salga como parcial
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

async function pause1x(page){
  console.log("Resistencia a velocidad real con un bloqueo del hilo de 3,3 s y una pausa de 4 s");
  await page.evaluate(() => { location.hash = "#x1"; });
  await page.check("#wk-endurance"); await page.click("#btnStart");
  await waitSecs(page, 5, "cinco segundos reales");
  await page.evaluate(() => { const t = Date.now(); while (Date.now() - t < 3300); });   // bloqueo real del hilo principal: se recupera sin inventar una pausa
  await waitSecs(page, 20, "veinte segundos reales");
  await page.click("#btnPause"); await page.waitForTimeout(4200); await page.click("#btnPause");
  await waitSecs(page, 32, "doce segundos más");
  await page.click("#btnStop"); await waitResults(page);
  const fp = parseFit(await fitBytes(page)), se = fp.msgs[18][0], ev = fp.msgs[21].map(e => e[1]);
  check(fp.crcOk && fp.endOk, "FIT: archivo íntegro");
  check(JSON.stringify(ev) === "[0,4,0,4]", "FIT: eventos inicio, parada por pausa, reanudación y fin; el bloqueo no cuenta como pausa (" + JSON.stringify(ev) + ")");
  check(se[7] - se[8] >= 3000 && se[7] - se[8] <= 7000, "FIT: el tiempo transcurrido supera al de temporizador en lo que duró la pausa (" + (se[7] - se[8]) + " ms)");
  const times = await page.evaluate(() => Array.from(tcx().matchAll(/<Time>([^<]+)<\/Time>/g)).map(m => Date.parse(m[1]) / 1000));
  const gaps = times.map((t, i) => i ? t - times[i - 1] : 1);
  check(gaps.every(g => g >= 1) && Math.max(...gaps) >= 4 && gaps.filter(g => g >= 3).length === 1, "TCX: tiempos crecientes con un solo hueco, el de la pausa");
  const ts = await page.evaluate(() => lastRun.samples.map(x => x.ts));
  const d = ts.map((t, i) => i ? t - ts[i - 1] : 1000).filter(x => x < 3000);
  check(Math.min(...d) >= 950 && Math.max(...d) <= 1050, "las muestras recuperadas tras el bloqueo llevan su instante real, un segundo cada una");
  await page.click('#rpeScale button[data-v="3"]'); await page.click("#btnNew");
  await page.evaluate(() => { location.hash = "#x60"; });
}

async function recovery(page){
  console.log("Sesión interrumpida: continuar");
  await page.check("#wk-endurance"); await page.click("#btnStart");
  await waitSecs(page, 120, "dos minutos de sesión");
  await page.click("#btnPause");   // congela la sesión: la copia guardada es la del último múltiplo de 10 s
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("rodillo.run")).tTot);
  await page.reload();
  check(!(await hidden(page, "resume")), "aviso de sesión sin terminar tras recargar");
  check(/Resistencia 45 min/.test(await text(page, "resumeTxt")), "el aviso nombra la sesión");
  await page.click("#btnSim");
  check(await page.$eval("#btnStart", b => b.disabled) && /sesión sin terminar/.test(await text(page, "startHint")), "no se puede empezar otra sesión sin decidir qué hacer con la pendiente");
  await page.click("#btnResume");
  check(await hidden(page, "setup") && (await text(page, "btnPause")) === "Continuar" && /en pausa/.test(await text(page, "ivName")), "se retoma en pausa");
  const saved = await totalSecs(page);
  check(saved === stored && stored >= 120, "tiempo recuperado igual al de la copia (" + saved + " s)");
  await page.click("#btnPause");
  await waitSecs(page, stored + 30, "la sesión sigue avanzando");
  await page.click("#btnStop"); await waitResults(page);
  check(/^Resistencia 45 min, \d+ min$/.test(await text(page, "resTitle")), "resultado de la sesión continuada");
  check(await page.evaluate(() => localStorage.getItem("rodillo.run")) === null, "copia de seguridad borrada al terminar");
  await page.click('#rpeScale button[data-v="4"]'); await page.click("#btnNew");

  console.log("Sesión interrumpida: ver resultado");
  await page.click("#btnStart");
  await waitSecs(page, 60, "un minuto de sesión");
  await page.reload();
  await page.click("#btnResumeRes");
  check(!(await hidden(page, "results")) && await hidden(page, "setup") && await hidden(page, "resume"), "muestra el resultado de la sesión recuperada");
  check(/^Resistencia 45 min, 1 min$/.test(await text(page, "resTitle")), "título del resultado recuperado: " + await text(page, "resTitle"));
  check(await page.evaluate(() => localStorage.getItem("rodillo.run")) === null, "copia de seguridad borrada al recuperar");
  await page.click('#rpeScale button[data-v="3"]'); await page.click("#btnNew");

  console.log("Sesión interrumpida: descartar");
  await page.click("#btnSim"); await page.click("#btnStart");
  await waitSecs(page, 40, "cuarenta segundos de sesión");
  await page.reload();
  await page.click("#btnResumeDrop");
  check(await hidden(page, "resume") && await page.evaluate(() => localStorage.getItem("rodillo.run")) === null, "descartada y sin copia de seguridad");
  await page.reload();
  check(await hidden(page, "resume"), "no vuelve a avisar tras descartar");
}

async function synthetic(page){
  console.log("Muestras sintéticas: huecos de 2 y 3 s, ráfaga con el mismo instante, datos ausentes y potencia negativa");
  const r = await page.evaluate(() => {
    const t0 = 1700000000, S = [], add = (t, p, hr, cad, i) => S.push({ ts: t * 1000, i, w: 150, p, hr, cad });
    let t = t0; for (let k = 0; k < 40; k++) add(t++, 150, 120, 90, 0);
    t += 1;  for (let k = 0; k < 10; k++) add(t++, 160, 125, 90, 1);       // hueco de 2 s: no es pausa
    t += 2;  for (let k = 0; k < 10; k++) add(t++, 170, 130, 90, 1);       // hueco de 3 s: pausa
    for (let k = 0; k < 5; k++) add(t, 180, 135, 90, 1); t++;              // cinco muestras con el mismo instante
    for (let k = 0; k < 10; k++) add(t++, null, null, 85.5, 2);            // sin potencia ni pulso, cadencia con decimales
    add(t++, -5, 140, 90, 2);                                              // potencia negativa (no debería ocurrir: setPower la acota)
    lastRun = { wk: buildWorkout("endurance"), samples: S, rpe: {}, startedAt: t0 * 1000, ftpAtStart: 180, scaleMin: 1, scaleMax: 1 };
    lastRun.summary = summarize(lastRun);
    return { times: sampleTimes(S), n: S.length, np: lastRun.summary.np, avgP: lastRun.summary.avgP, P: S.map(x => x.p).filter(x => x != null), tcx: tcx(), csvRow: csv().split("\n")[1] };
  });
  const fp = parseFit(await fitBytes(page)), ev = fp.msgs[21].map(e => [e[253], e[1]]), rec = fp.msgs[20], se = fp.msgs[18][0];
  check(fp.crcOk && fp.endOk && rec.length === r.n, "FIT: archivo íntegro con un record por muestra");
  check(r.times.every((t, i) => !i || t > r.times[i - 1]) && r.times[64] === r.times[60] + 4, "instantes estrictamente crecientes: la ráfaga se reparte un segundo cada una");
  check(ev.map(e => e[1]).join() === "0,4,0,4", "FIT: una sola pausa (el hueco de 3 s), ninguna en el de 2 s (" + ev.map(e => e[1]).join() + ")");
  check(ev[1][0] === r.times[49] - FIT_EPOCH && ev[2][0] === r.times[50] - 1 - FIT_EPOCH && ev[0][0] === r.times[0] - 1 - FIT_EPOCH, "FIT: la pausa va entre los bordes del hueco y el inicio un segundo antes del primer record");
  check(rec[65][3] === 0xFF && rec[65][7] === 0xFFFF && rec[65][4] === 86, "FIT: pulso y potencia ausentes como inválidos, cadencia 85,5 redondeada a 86");
  check(rec[75][7] === 0, "FIT: una potencia negativa se acota a 0 en vez de desbordar");
  check(Math.abs(r.np - npRef(r.P)) < 1e-6 && se[34] === Math.round(r.np), "NP calculada solo sobre las muestras con potencia, igual que la media, y escrita en el FIT");
  check(fp.msgs[19].length === 3 && fp.msgs[19].every(l => l[2] + l[7] / 1000 === l[253]) && fp.msgs[19][1][7] === (r.times[64] - r.times[40] + 1) * 1000, "FIT: tres vueltas, con el hueco dentro del tiempo transcurrido de la segunda");
  check((r.tcx.match(/<Lap /g) || []).length === 3 && /<ns3:AvgWatts>/.test(r.tcx) && (r.tcx.match(/<ns3:Watts>0<\/ns3:Watts>/g) || []).length === 11, "TCX: una vuelta por intervalo con potencia media; sin dato va 0 W");
  check(r.csvRow === "1,2023-11-14T22:13:20.000Z,Calentamiento,150,150,120,90", "CSV: fila con instante real (" + r.csvRow + ")");

  console.log("Calibración con el primer escalón sin responder y 7 en el segundo");
  const c = await page.evaluate(() => {
    cfg.startW = 100; cfg.stepW = 20;
    const wk = buildWorkout("calib"), S = [];
    wk.iv.forEach((iv, i) => { if (i <= 3) for (let k = 0; k < iv.dur; k++) S.push({ ts: 0, i, w: iv.w, p: iv.w, hr: 120 + i * 5, cad: 90 }); });   // calentamientos y escalones 1 y 2 completos
    const s = summarize({ wk, samples: S, rpe: { 3: 7 }, startedAt: 0, ftpAtStart: null, scaleMin: 1, scaleMax: 1 });
    return [s.ftpNew, s.why];
  });
  check(c[0] === 100 && /antes del que marcaste 7/.test(c[1]), "queda el escalón 1 completo (" + c[0] + " W), no el 90 % del escalón marcado");

  console.log("Parsers Bluetooth");
  const b = await page.evaluate(() => {
    const dv = (...bytes) => new DataView(Uint8Array.from(bytes).buffer);
    const hr = [parseHr(dv(0x00, 130)), parseHr(dv(0x04, 0)), parseHr(dv(0x04, 95)), parseHr(dv(0x06, 95)), parseHr(dv(0x01, 0x2C, 0x01)), parseHr(dv(0x00, 0))];
    onBikeData(dv(0x44, 0x00, 0x10, 0x00, 0xB4, 0x00, 0xFB, 0xFF));   // velocidad, cadencia 180 (= 90 rpm) y potencia -5
    const p = live.p, cad = live.cad;
    onControlResponse(dv(0x80, 0x00, 0x05));                             // rechazo al pedir control
    const lbl = document.getElementById("lblTrainer").textContent, ok = bt.ctrlOk;
    onControlResponse(dv(0x80, 0x05, 0x01));                             // objetivo aceptado: se recupera
    const ok2 = bt.ctrlOk; drop("Trainer");
    return { hr, p, cad, lbl, ok, ok2 };
  });
  check(JSON.stringify(b.hr) === "[130,null,null,95,300,null]", "pulso: formato de 8 y 16 bits, sin contacto o 0 ppm no es dato (" + JSON.stringify(b.hr) + ")");
  check(b.p === 0 && b.cad === 90, "datos del rodillo: potencia negativa acotada a 0 y cadencia en medias rpm");
  check(!b.ok && /sin control/.test(b.lbl) && b.ok2, "rechazo del punto de control avisado y recuperado al aceptar un objetivo");
}


// ZIP mínimo (deflate) para probar la importación; el lector de la app no comprueba el CRC-32, así que va a 0.
function makeZip(entries){
  const zlib = require("zlib"), parts = [], cd = []; let off = 0;
  for (const { name, data } of entries){
    const comp = zlib.deflateRawSync(Buffer.from(data)), n = Buffer.from(name), lh = Buffer.alloc(30), ce = Buffer.alloc(46);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(n.length, 26);
    ce.writeUInt32LE(0x02014b50, 0); ce.writeUInt16LE(20, 4); ce.writeUInt16LE(20, 6); ce.writeUInt16LE(8, 10); ce.writeUInt32LE(comp.length, 20); ce.writeUInt32LE(data.length, 24); ce.writeUInt16LE(n.length, 28); ce.writeUInt32LE(off, 42);
    parts.push(lh, n, comp); cd.push(ce, n); off += lh.length + n.length + comp.length;
  }
  const cdBuf = Buffer.concat(cd), eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10); eocd.writeUInt32LE(cdBuf.length, 12); eocd.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cdBuf, eocd]);
}

async function planner(page){
  console.log("Planificador: construcción de sesiones a medida");
  const bad = await page.evaluate(() => {
    const out = [];
    for (const z of ["ss", "thr", "vo2", "tempo", "end", "easy", "rec", "open"]) for (let m = 10; m <= 240; m++){
      const r = buildPlan(z, m), tot = r.wk.iv.reduce((a, x) => a + x.dur, 0), okTot = z === "rec" ? tot === Math.min(m, 45) * 60 : tot === m * 60;
      if (!okTot || r.wk.iv.some(x => x.dur < 30 || !(x.w > 0) || x.w > cfg.ftp * 1.2)) out.push(z + " " + m + " → " + tot + " s " + JSON.stringify(r.wk.iv.map(x => [x.name, x.dur, x.w])));
    }
    return out;
  });
  check(bad.length === 0, "duración exacta y vatios válidos para 10-240 min en todas las zonas" + (bad.length ? " (" + bad.length + " fallos, p. ej. " + bad[0] + ")" : ""));
  const ex = await page.evaluate(() => { levels.ss = 24; const n = (z, m) => buildPlan(z, m).wk.name; return [n("ss", 53), n("ss", 47), n("ss", 31), n("thr", 53), n("vo2", 34), n("open", 25), n("rec", 60), n("end", 20)]; });
  check(ex.join("|") === "Sweet spot 3×8|Sweet spot 3×8|Resistencia 31 min|Umbral 2×8|VO2max 4×3|Activación 25 min|Recuperación 45 min|Resistencia 20 min", "sesiones de ejemplo: " + ex.join(", "));

  console.log("Planificador: reglas del día con estados sintéticos");
  const d = await page.evaluate(() => {
    const base = { ctl:40, atl:45, tsb:-5, phase:{ id:"build" }, weekDone:100, target:300, hardWeek:0, maxHard:2, lastHardDays:3, hardZones:[], hardToday:false, trainedToday:false, daysInRow:2, monotony:1.2, dataDays:30 };
    const z = (o, m = 53, feel = "normal") => { const r = decideSession(Object.assign({}, base, o), m, feel); return r.zone + (r.cap ? ":" + r.cap : "") + (r.short ? ":short" : ""); };
    const aim = goal.aim; levels.ss = 24; goal.aim = "ftp";
    const out = { fresh:z({}), fatigued:z({ tsb:-35 }), tired:z({}, 53, "cansado"), tiredShort:z({}, 40, "cansado"), hardToday:z({ hardToday:true, lastHardDays:0 }), yesterday:z({ lastHardDays:1 }),
                  weekFull:z({ hardWeek:2, lastHardDays:2 }), weekFullTsbLow:z({ hardWeek:2, tsb:-15 }), over:z({ weekDone:340, lastHardDays:1 }), short:z({}, 25), row6:z({ daysInRow:6 }),
                  mono:z({ monotony:2.5, daysInRow:4 }), race:z({ phase:{ id:"race" } }), taper:z({ phase:{ id:"taper1" } }), tsb26:z({ tsb:-26 }), whyN:decideSession(base, 53, "normal").why.length };
    levels.ss = 30; out.thr = z({ hardZones:["ss"] }); out.vo2 = z({ hardZones:["ss", "thr"] }); out.afterVo2 = z({ hardZones:["vo2", "ss"] }); out.vo2short = z({ hardZones:["ss", "ss"] }, 34);
    goal.aim = "base"; out.base = z({ hardZones:["ss", "thr"] }); goal.aim = "maintain"; out.maint = z({ hardZones:["ss"] }); goal.aim = aim; levels.ss = 24;
    return out;
  });
  check(d.fresh === "ss" && d.thr === "thr" && d.vo2 === "vo2" && d.afterVo2 === "ss" && d.vo2short === "ss" && d.whyN >= 3, "rotación sweet spot → umbral → VO2max, con el estado explicado (" + [d.fresh, d.thr, d.vo2, d.afterVo2, d.vo2short].join(", ") + ")");
  check(d.fatigued === "rec:40" && d.tired === "easy" && d.tiredShort === "rec" && d.hardToday === "rec" && d.row6 === "rec" && d.mono === "rec", "frenos: forma < −30, cansancio, sesión dura hoy, seis días seguidos, monotonía");
  check(d.yesterday === "end" && d.weekFull === "tempo" && d.weekFullTsbLow === "end" && d.over === "rec" && d.short === "end" && d.tsb26 === "end", "sin intensidad: 48 h, cupo semanal (tempo si hay forma), semana cumplida, poco tiempo, forma < −25");
  check(d.race === "open" && d.taper === "thr:short" && d.base === "ss" && d.maint === "thr", "fases y objetivos: activación, afinamiento, base, mantenimiento");

  console.log("Planificador: modelo de carga, niveles y TSS por entrada");
  const pmc = await page.evaluate(() => {
    const today = dayKey(Date.now()), ext = []; for (let i = 1; i <= 42; i++) ext.push({ key:1e9 + i, date:dayOf(addDays(today, -i)).toISOString(), name:"x", secs:3600, tssFile:100, src:"archivo" });
    const h = store.get("history", []), e = store.get("ext", []); store.set("history", []); store.set("ext", ext);
    const st = trainingState(); store.set("history", h); store.set("ext", e);
    return { ctl:st.ctl, atl:st.atl, tsb:st.tsb, days:st.dataDays, last7:st.monotony };
  });
  check(Math.abs(pmc.ctl - 62.14) < .3 && Math.abs(pmc.tsb + 36.19) < .3 && pmc.days === 43, "42 días de 100 TSS: fitness 62, forma −36 (" + dec2(pmc.ctl) + ", " + dec2(pmc.tsb) + ")");
  const lv = await page.evaluate(() => {
    const mk = (doneAll, scaleMin, rpe) => ({ wk:{ planned:24, zone:"ss" }, summary:{ zone:"ss", doneAll, scaleMin, rpe } }), r = [];
    for (const [a, b, c] of [[true, 1, 6], [true, 1, 8], [true, 1, 9], [false, 1, 6], [true, .94, 8], [false, 1, 8]]){ levels.ss = 24; r.push(updateLevels(mk(a, b, c)) + " → " + levels.ss); }
    levels.ss = 24; store.set("levels", levels); return r;
  });
  check(lv.map(x => x.split("→ ")[1]).join() === "27,24,16,24,16,16" && /27 min/.test(lv[0]), "niveles: 24 → 27 con esfuerzo 6; igual con 8; baja a 16 con 9, o con 8 si no se completó o se bajó la intensidad");
  const el = await page.evaluate(() => {
    const old = goal.lthr, f = cfg.ftp; goal.lthr = 160; cfg.ftp = 200;
    const r = [{ secs:3600, np:170 }, { secs:3600, avgHr:144 }, { secs:3600, rpe:4 }, { secs:3600 }, { secs:3600, avgHr:144, rpe:7 }].map(entryLoad);
    goal.lthr = old; cfg.ftp = f; return r;
  });
  check(el.map(x => Math.round(x.tss * 100) / 100).join() === "72.25,81,42.25,42.25,72.25" && !el[0].est && el[0].hard && el[1].est && !el[1].hard && el[4].hard, "TSS por entrada: NP/FTP exacto (IF 0,85 → dura), pulso/umbral, esfuerzo 4, sin datos, esfuerzo 7 manda sobre el pulso");

  console.log("Planificador: 53 min sin historial, de principio a fin");
  await page.evaluate(() => { store.set("history", []); store.set("ext", []); store.del("plan"); store.set("ftp", 200); store.set("minutes", 60); levels.ss = 24; store.set("levels", levels); });
  await page.reload(); await page.click("#btnSim");
  await page.fill("#inMin", "53"); await page.click("#btnPlan");
  check((await text(page, "planName")) === "Sweet spot 3×8" && (await text(page, "planDur")) === "53 min", "propuesta para 53 min sin historial: sweet spot 3×8 de 53 min");
  const why = await text(page, "planWhy");
  check(/Total 53 min: calentamiento 15 min, 3 × 8 min al 88 % \(175 W\) con 4 min suaves entre medio, vuelta a la calma 6 min\./.test(why) && /Fitness 0/.test(why) && /sube a 27 min/.test(why), "explicación con estado, estructura, vatios y progresión");
  check(await page.$eval("#wk-plan", r => !!r), "la propuesta aparece en la lista de sesiones");
  await page.click("#btnUsePlan");
  check(await page.evaluate(() => !!run && run.wk.id === "plan" && run.wk.iv.length === 8 && run.wk.iv.reduce((a, x) => a + x.dur, 0) === 53 * 60 && run.wk.iv[2].w === 175), "Usar esta sesión la empieza con el perfil propuesto");
  await waitResults(page);
  await page.click('#rpeScale button[data-v="6"]');
  const rb = await text(page, "resBody");
  check(/FTP propuesto\s*204 W/.test(rb) && /la próxima vez propongo 27 min/.test(rb), "resultado: sube el FTP 2 % y el nivel de sweet spot a 27 min");
  check(await page.evaluate(() => { const h = store.get("history", [])[0]; return levels.ss === 27 && h.zone === "ss" && h.full === true && h.hard === true && Math.round(h.tss) === Math.round(lastRun.summary.tss); }), "historial con zona, cumplimiento, dureza y TSS");
  const files = await page.evaluate(() => {
    const orig = lastRun, shift = d => { const r = JSON.parse(JSON.stringify(orig)); r.startedAt -= d * 86400000; r.samples.forEach(s => s.ts -= d * 86400000); return r; };
    const mk = r => { lastRun = r; lastRun.summary = summarize(r); return { f:Array.from(fit()), t:tcx() }; };
    const same = mk(orig), two = mk(shift(2)), four = mk(shift(4)), six = mk(shift(6)); lastRun = orig; lastRun.summary = summarize(orig);
    return { same:same.f, two:two.f, twoTcx:two.t, four:four.f, six:six.f, tss:orig.summary.tss };
  });
  await page.click("#btnNew"); await page.click("#btnPlan");
  check(/^Recuperación/.test(await text(page, "planName")) && /sesión dura/.test(await text(page, "planWhy")), "segunda propuesta del día: recuperación porque ya hubo sesión dura");

  console.log("Planificador: importar FIT, TCX, ZIP y GZ con duplicados, y apuntar a mano");
  const up = async (name, data) => {
    await page.setInputFiles("#inImport", [{ name, mimeType:"application/octet-stream", buffer:Buffer.from(data) }]);
    await waitFor(page, () => document.getElementById("importMsg").textContent !== "", "importación de " + name, 20000);
    const m = await text(page, "importMsg"); await page.evaluate(() => { document.getElementById("importMsg").textContent = ""; }); return m;
  };
  const m1 = await up("hoy.fit", files.same); check(/ya está en el historial/.test(m1), "FIT exportado por esta app: no se duplica (" + m1 + ")");
  const m2 = await up("antes.fit", files.two); check(new RegExp("antes \\(.*\\): " + Math.round(files.tss) + " TSS$").test(m2), "FIT de hace dos días: importado con su TSS exacto (" + m2 + ")");
  const m3 = await up("antes.tcx", files.twoTcx); check(/ya importada/.test(m3), "TCX de la misma actividad: no se duplica (" + m3 + ")");
  const m4 = await up("export.zip", makeZip([{ name:"cuatro.fit", data:files.four }])); check(/cuatro \(.*\): \d+ TSS$/.test(m4), "ZIP con un FIT dentro (" + m4 + ")");
  const m5 = await up("seis.fit.gz", require("zlib").gzipSync(Buffer.from(files.six))); check(/seis \(.*\): \d+ TSS$/.test(m5), "FIT comprimido con gzip (" + m5 + ")");
  const m6 = await up("nada.txt", "hola"); check(/formato no reconocido/.test(m6), "formato desconocido avisado (" + m6 + ")");
  check((await page.$$eval("#extList tbody tr", r => r.length)) === 3, "tres actividades externas en la lista");
  await page.fill("#inExtDate", await page.evaluate(() => addDays(dayKey(Date.now()), -3))); await page.fill("#inExtMin", "60"); await page.fill("#inExtRpe", "4"); await page.click("#btnExtAdd");
  check(/42 TSS estimados/.test(await text(page, "importMsg")), "salida apuntada a mano: 60 min a esfuerzo 4 = 42 TSS estimados");
  await page.click("#extList tbody tr:first-child button[data-del]");
  check((await page.$$eval("#extList tbody tr", r => r.length)) === 3 && (await page.$$eval("#extList select.extRpe", r => r.length)) === 1, "quitar una actividad; solo la apuntada a mano permite cambiar el esfuerzo");
  await page.selectOption("#extList select.extRpe", "7");
  check(await page.evaluate(() => { const st = trainingState(); return st.entries.filter(e => e.hard).length === 2 && st.entries.length === 4 && Math.round(st.entries.find(e => e.src === "manual").tss) === 72; }), "esfuerzo 7 en la salida a mano: 72 TSS y cuenta como dura");
  await page.selectOption("#inAim", "event"); await page.fill("#inEvent", await page.evaluate(() => addDays(dayKey(Date.now()), 10)));
  check(/afinamiento/.test(await text(page, "loadStat")) && (await page.$$eval("#nextTbl tbody tr", r => r.map(x => x.textContent))).some(x => /semana del evento/.test(x)), "evento en 10 días: fase de afinamiento y semana del evento en las próximas semanas");
  await page.selectOption("#inAim", "ftp"); await page.fill("#inSeed", "5");
  check(await page.evaluate(() => trainingState().ctl > 30), "horas por semana recientes como punto de partida de la fitness");
  await page.fill("#inSeed", "");
  const weeks = await page.$$eval("#weeksTbl tbody tr", r => r.map(x => x.textContent));
  check(weeks.length >= 1 && weeks.length <= 2 && /\(esta\)/.test(weeks[weeks.length - 1]), "tabla de semanas: la última fila es la semana en curso (" + weeks.length + " filas)");
}
const dec2 = x => Math.round(x * 100) / 100;

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1100, height: 900 }, acceptDownloads: true });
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
    await pause1x(page);
    await recovery(page);
    const rows = await page.$$eval("#history tbody tr", r => r.length);
    check(rows === 6, "historial con 6 sesiones (" + rows + ")");
    await synthetic(page);
    await planner(page);
  } catch(e){ console.log("  ERROR " + e.message); failures++; }
  check(errors.length === 0, "sin errores de JavaScript" + (errors.length ? ": " + errors.join(" | ") : ""));
  await browser.close();
  console.log(failures ? `\n${failures} comprobación(es) fallida(s)` : "\nTodo en orden");
  process.exit(failures ? 1 : 0);
})();
