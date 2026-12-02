#!/usr/bin/env node
/* Prueba de humo de Rodillo ERG en modo simulación, sin equipos.
   Uso: node tests/smoke.js [ruta/a/index.html]
   Requiere Node y Playwright con Chromium: npm i -g playwright && npx playwright install chromium
   Abre la app con #x60 (60 veces más rápido) en un navegador sin ventana y recorre:
   calibración completa (con la descarga real del FIT), sweet spot subiendo la intensidad, sweet spot bajándola con saltos,
   pausa y pausa automática, una sesión de resistencia a velocidad real con un bloqueo del hilo y una pausa (eventos de pausa
   en el FIT y hueco en el TCX), una sesión interrumpida que se continúa, se recupera como resultado y se descarta,
   comprobaciones unitarias con muestras sintéticas (huecos, ráfagas, datos ausentes), los parsers Bluetooth y la calibración,
   el planificador (reglas del día, construcción exacta, modelo de carga, niveles, importación FIT/TCX/ZIP/GZ, sesión de 53 min),
   la copia de seguridad y la sincronización con un GitHub simulado (dos dispositivos, dos pestañas, conflicto real, reloj adelantado,
   repositorio público), la vista semanal con fecha fija, una serie 30/15 de principio a fin y la eficiencia aeróbica.
   Tarda unos doce minutos. Con --solo=nombre corre un solo escenario. Termina con código 1 si alguna comprobación falla. */
"use strict";
const path = require("path");
const fs = require("fs");
const { chromium } = require("playwright");

const file = path.resolve(process.argv.slice(2).find(a => !a.startsWith("--")) || path.join(__dirname, "..", "index.html"));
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
  for (const { name, data, stored } of entries){
    const comp = stored ? Buffer.from(data) : zlib.deflateRawSync(Buffer.from(data)), n = Buffer.from(name), lh = Buffer.alloc(30), ce = Buffer.alloc(46), method = stored ? 0 : 8;
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(method, 8); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(n.length, 26);
    ce.writeUInt32LE(0x02014b50, 0); ce.writeUInt16LE(20, 4); ce.writeUInt16LE(20, 6); ce.writeUInt16LE(method, 10); ce.writeUInt32LE(comp.length, 20); ce.writeUInt32LE(data.length, 24); ce.writeUInt16LE(n.length, 28); ce.writeUInt32LE(off, 42);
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
    for (const z of ["ss", "thr", "vo2", "tempo", "ou", "short", "end", "easy", "rec", "open"]) for (let m = 10; m <= 240; m++){
      const r = buildPlan(z, m), tot = r.wk.iv.reduce((a, x) => a + x.dur, 0), okTot = z === "rec" ? tot === Math.min(m, 45) * 60 : tot === m * 60;
      if (!okTot || r.wk.iv.some(x => x.dur < 15 || !(x.w > 0) || x.w > cfg.ftp * 1.2)) out.push(z + " " + m + " → " + tot + " s " + JSON.stringify(r.wk.iv.map(x => [x.name, x.dur, x.w])));
    }
    return out;
  });
  check(bad.length === 0, "duración exacta y vatios válidos para 10-240 min en todas las zonas" + (bad.length ? " (" + bad.length + " fallos, p. ej. " + bad[0] + ")" : ""));
  const ex = await page.evaluate(() => { levels.ss = 24; const n = (z, m) => buildPlan(z, m).wk.name; return [n("ss", 53), n("ss", 47), n("ss", 31), n("thr", 53), n("vo2", 34), n("open", 25), n("rec", 60), n("end", 20), n("short", 53), n("ou", 53), n("short", 39), n("short", 34), n("ou", 34)]; });
  check(ex.join("|") === "Sweet spot 3×8|Sweet spot 3×8|Resistencia 31 min|Umbral 2×8|VO2max 4×3|Activación 25 min|Recuperación 45 min|Resistencia 20 min|30/15 2×13|Over-under 2×9|30/15 2×13|Resistencia 34 min|Resistencia 34 min", "sesiones de ejemplo (a 39 min el 30/15 cabe con calentamiento compacto, a 34 no): " + ex.join(", "));
  const fm = await page.evaluate(() => {
    const a = buildPlan("short", 53).wk, b = buildPlan("ou", 53).wk, on = a.iv.filter(x => x.type === "work"), off = a.iv.filter(x => x.name === "Suave"), un = b.iv.filter(x => /^Under/.test(x.name)), ov = b.iv.filter(x => /^Over/.test(x.name));
    return { on:on.length, onDur:on.every(x => x.dur === 30 && x.w === Math.round(cfg.ftp * 1.18 / 5) * 5), off:off.length, offDur:off.every(x => x.dur === 15), sets:a.iv.filter(x => x.name === "Recuperación").length, planned:a.planned,
             un:un.length, unOk:un.every(x => x.dur === 120 && x.w === Math.round(cfg.ftp * .95 / 5) * 5), ov:ov.length, ovOk:ov.every(x => x.dur === 60 && x.w === Math.round(cfg.ftp * 1.05 / 5) * 5), ouPlanned:b.planned,
             nxt:[nextLevel(ZONES.short, 13), nextLevel(ZONES.ou, 18), prevLevel(ZONES.short, 19.5)], txt:planText(a) + " | " + planText(b) };
  });
  check(fm.on === 26 && fm.onDur && fm.off === 26 && fm.offDur && fm.sets === 1 && fm.planned === 13 && fm.un === 6 && fm.unOk && fm.ov === 6 && fm.ovOk && fm.ouPlanned === 18, "30/15 2×13: 26 × 30 s al 118 % con 15 s suaves y 3 min entre series; over-under 2×9: 6 × (2 min al 95 % + 1 min al 105 %)");
  check(fm.nxt.join() === "19.5,27,13" && /2 series de 13 × 30 s al 118 %/.test(fm.txt) && /2 bloques de 9 min alternando 2 min al 95 %/.test(fm.txt), "niveles y texto de los formatos nuevos (" + fm.nxt.join() + ")");
  const tp = await page.evaluate(() => { const a = buildPlan("thr", 53, { short:true }); levels.thr = 24; const b = buildPlan("thr", 53, { short:true }); const c = buildPlan("thr", 53); levels.thr = 16; return [a.wk.name, a.note, b.wk.name, b.note, c.wk.name]; });
  check(tp[0] === "Umbral 2×8" && tp[1] === "" && tp[2] === "Umbral 2×8" && /acortada por el afinamiento \(16 de tus 24/.test(tp[3]) && tp[4] === "Umbral 3×8", "afinamiento: con nivel 16 no se acorta ni se dice; con nivel 24 baja a 2×8 y lo explica");
  const rot = await page.evaluate(() => { levels.ss = 30; const base = { ctl:40, atl:45, tsb:-5, phase:{ id:"build" }, weekDone:100, target:300, hardWeek:0, maxHard:2, lastHardDays:3, hardToday:false, trainedToday:false, daysInRow:2, monotony:1.2, dataDays:30 };
    const r = [decideSession(Object.assign({}, base, { hardZones:["ext", "ext"] }), 53, "normal").zone, decideSession(Object.assign({}, base, { hardZones:["calib"] }), 53, "normal").zone]; levels.ss = 24; return r; });
  check(rot.join() === "ss,ss", "la rotación hacia VO2max no cuenta salidas importadas ni la calibración (" + rot.join() + ")");

  console.log("Planificador: reglas del día con estados sintéticos");
  const d = await page.evaluate(() => {
    const base = { ctl:40, atl:45, tsb:-5, phase:{ id:"build" }, weekDone:100, target:300, hardWeek:0, maxHard:2, lastHardDays:3, hardZones:[], hardToday:false, trainedToday:false, daysInRow:0, monotony:1.2, loaded7:5, dataDays:30 };
    const z = (o, m = 53, feel = "normal") => { const r = decideSession(Object.assign({}, base, o), m, feel); return r.zone + (r.cap ? ":" + r.cap : "") + (r.short ? ":short" : ""); };
    const aim = goal.aim; levels.ss = 24; goal.aim = "ftp";
    const out = { fresh:z({}), fatigued:z({ tsb:-35 }), tired:z({}, 53, "cansado"), tiredShort:z({}, 40, "cansado"), hardToday:z({ hardToday:true, lastHardDays:0 }), yesterday:z({ lastHardDays:1 }),
                  weekFull:z({ hardWeek:2, lastHardDays:2 }), weekFullTsbLow:z({ hardWeek:2, tsb:-15 }), over:z({ weekDone:340, lastHardDays:1 }), short:z({}, 25), row6:z({ daysInRow:6 }),
                  mono:z({ monotony:2.5, daysInRow:4 }), race:z({ phase:{ id:"race" } }), taper:z({ phase:{ id:"taper1" } }), tsb26:z({ tsb:-26 }), whyN:decideSession(base, 53, "normal").why.length,
                  overFresh:z({ weekDone:340 }), eve:z({ phase:{ id:"eve", d:2 } }), after:z({ phase:{ id:"after", d:-1 } }), afterShort:z({ phase:{ id:"after", d:-1 } }, 40), monoLight:z({ monotony:2.5, daysInRow:4, loaded7:2 }),
                  fatiguedLong:z({ tsb:-26 }, 180), minutes31:z({}, 31), minutes32:z({}, 32), tempoAfterLoad:z({ hardWeek:2, lastHardDays:2, daysInRow:1 }) };
    levels.ss = 30; out.thr = z({ hardZones:["ss"] }); out.vo2 = z({ hardZones:["ss", "thr"] }); out.afterVo2 = z({ hardZones:["vo2", "ss"] }); out.vo2short = z({ hardZones:["ss", "thr"] }, 34); out.noThr = z({ hardZones:["ss", "ss"] });
    levels.thr = 24; out.ou = z({ hardZones:["ss", "vo2", "thr"] }); out.ouShort = z({ hardZones:["ss", "vo2", "thr"] }, 39); out.v30 = z({ hardZones:["ou", "ss", "vo2"] }); out.v30Short = z({ hardZones:["ou", "ss", "vo2"] }, 39); out.afterV30 = z({ hardZones:["short", "ou", "ss"] });
    out.ouCounts = z({ hardZones:["ss", "ou", "ss"] }); levels.thr = 20; out.ouLevel20 = z({ hardZones:["ss", "vo2", "thr"] }); levels.thr = 16; out.ouNoLevel = z({ hardZones:["ss", "vo2", "thr"] });
    goal.aim = "base"; out.base = z({ hardZones:["ss", "thr"] }); goal.aim = "maintain"; out.maint = z({ hardZones:["ss"] }); goal.aim = aim; levels.ss = 24;
    return out;
  });
  check(d.fresh === "ss" && d.thr === "thr" && d.vo2 === "vo2" && d.afterVo2 === "ss" && d.vo2short === "ss" && d.noThr === "thr" && d.whyN >= 3, "rotación sweet spot → umbral → VO2max (sin umbral previo no hay VO2max), con el estado explicado (" + [d.fresh, d.thr, d.vo2, d.afterVo2, d.vo2short, d.noThr].join(", ") + ")");
  check(d.ou === "ou" && d.ouShort === "ss" && d.v30 === "short" && d.v30Short === "vo2" && d.afterV30 === "ss" && d.ouCounts === "vo2" && d.ouLevel20 === "thr" && d.ouNoLevel === "thr",
        "variantes: over-under solo tras completar un 2×10 (nivel ≥ 24; con 20 aún no) y con 40 min (con 39 ni siquiera umbral), tras VO2max largo tocan series 30/15 (con 40 min, si no VO2max), un over-under cuenta como umbral para la rotación (" + [d.ou, d.ouShort, d.v30, d.v30Short, d.afterV30, d.ouCounts, d.ouLevel20, d.ouNoLevel].join(", ") + ")");
  check(d.eve === "open" && d.after === "easy" && d.afterShort === "rec" && d.monoLight === "ss" && d.fatiguedLong === "end:90" && d.minutes31 === "end" && d.minutes32 === "ss", "víspera → activación; tras el evento → suave; monotonía solo con cuatro días cargados; forma −26 → como mucho 90 min; 32 min es el mínimo para intervalos");
  check(d.fatigued === "rec:40" && d.tired === "easy" && d.tiredShort === "rec" && d.hardToday === "rec" && d.row6 === "rec" && d.mono === "rec", "frenos: forma < −30, cansancio, sesión dura hoy, seis días seguidos, monotonía");
  check(d.yesterday === "end" && d.weekFull === "tempo" && d.weekFullTsbLow === "end" && d.tempoAfterLoad === "end" && d.over === "rec" && d.overFresh === "rec" && d.short === "end" && d.tsb26 === "end:90", "sin intensidad: un día entre duras, cupo semanal (tempo si hay forma y ayer fue descanso), semana cumplida (aunque haya forma), poco tiempo, forma < −25");
  const mh = await page.evaluate(() => { const d = goal.days, r = []; for (const n of [2, 4, 5, 6]){ goal.days = n; r.push(trainingState().maxHard); } goal.days = d; return r; });
  check(mh.join() === "1,2,2,2" || mh.join() === "1,2,2,3", "cupo de sesiones duras: 1 con dos días, 2 con cuatro o cinco, 3 solo con seis y forma (" + mh.join() + ")");
  const ph = await page.evaluate(() => { const a = goal.aim, e = goal.eventDate, today = dayKey(Date.now()), r = [];
    for (const [aim, d] of [["maintain", null], ["event", 10], ["event", 2], ["event", 0], ["event", -1], ["event", -10]]){ goal.aim = aim; goal.eventDate = d == null ? null : addDays(today, d); const st = trainingState(); r.push(st.phase.id + ":" + st.maxHard); }
    goal.aim = a; goal.eventDate = e; return r.join(); });
  check(ph === "maintain:1,taper1:1,eve:1,race:1,after:0,post:2", "fases por fecha del evento y su cupo de duras (" + ph + ")");
  check(d.race === "open" && d.taper === "thr:short" && d.base === "ss" && d.maint === "thr", "fases y objetivos: activación, afinamiento, base, mantenimiento");

  console.log("Planificador: modelo de carga, niveles y TSS por entrada");
  const pmc = await page.evaluate(() => {
    const today = dayKey(Date.now()), ext = []; for (let i = 8; i <= 49; i++) ext.push({ key:1e9 + i, date:dayOf(addDays(today, -i)).toISOString(), name:"x", secs:3600, tssFile:100, src:"archivo" });
    const h = store.get("history", []), e = store.get("ext", []); store.set("history", []); store.set("ext", ext);
    const st = trainingState(); store.set("ext", [ext[0]]); const one = trainingState(); store.set("history", h); store.set("ext", e);
    return { ctl:st.ctl, atl:st.atl, tsb:st.tsb, days:st.dataDays, oneCtl:one.ctl, oneTsb:one.tsb };
  });
  check(Math.abs(pmc.ctl - 82.47) < .3 && Math.abs(pmc.tsb - 50.49) < .3 && pmc.days === 50, "42 días de 100 TSS y 8 de descanso: fitness 82, forma +50 (" + dec2(pmc.ctl) + ", " + dec2(pmc.tsb) + ")");
  const seed = 100 / 14, c8 = seed + (100 - seed) / 42, a8 = seed + (100 - seed) / 7;   // una sola entrada de 100 TSS hace 8 días: se parte de su media sobre al menos dos semanas (100/14), no de cero
  check(Math.abs(pmc.oneCtl - c8 * Math.pow(41 / 42, 8)) < .05 && Math.abs(pmc.oneTsb - (c8 * Math.pow(41 / 42, 7) - a8 * Math.pow(6 / 7, 7))) < .05, "con poca historia se parte del ritmo medio observado, no de cero (fitness " + dec2(pmc.oneCtl) + ", forma " + dec2(pmc.oneTsb) + ")");
  const ts = await page.evaluate(() => {
    const today = dayKey(Date.now()), h = store.get("history", []), e = store.get("ext", []);
    const mk = (d, zone, tss) => ({ key:d, date:dayOf(addDays(today, -d)).toISOString(), name:zone, secs:3600, avgP:150, np:150, avgHr:140, rpe:6, ftp:200, ftpNew:null, tss, est:false, hard:true, zone, work:24, full:true });
    store.set("history", [mk(5, "ss", 60), mk(3, "thr", 70), mk(1, "vo2", 65)]);
    store.set("ext", [{ key:7e8, date:dayOf(addDays(today, -2)).toISOString(), name:"salida", secs:7200, np:160, src:"archivo", hardSecs:1200 }]);   // dura (20 min sobre el 85 %) pero no estructurada
    const f = cfg.ftp; cfg.ftp = 200; const st = trainingState(), d = goal.days, r = goal.ramp; goal.days = 4; goal.ramp = "normal";
    const wt = [weekTarget(50, "build", 240), weekTarget(50, "taper1", 240), weekTarget(50, "taper2", 240), weekTarget(0, "build", 2400), weekTarget(50, "maintain", 2400), weekTarget(20, "build", 2400), weekTarget(80, "build", 120)];
    goal.days = d; goal.ramp = r; cfg.ftp = f; store.set("history", h); store.set("ext", e);
    const last7 = [0, 65, 128, 70, 0, 60, 0], mean = last7.reduce((a, b) => a + b) / 7, sd = Math.sqrt(last7.reduce((a, b) => a + (b - mean) ** 2, 0) / 7);
    return { zones:st.hardZones.join(), lastHardDays:st.lastHardDays, daysInRow:st.daysInRow, mono:st.monotony, monoRef:mean / sd, wt:wt.map(Math.round).join(), hardN:st.entries.filter(x => x.hard).length };
  });
  check(ts.zones === "vo2,thr,ss" && ts.lastHardDays === 1 && ts.daysInRow === 3 && Math.abs(ts.mono - ts.monoRef) < 1e-9 && ts.hardN === 4, "estado: zonas duras recientes en orden (solo estructuradas), última dura ayer, tres días seguidos, monotonía de Foster (" + JSON.stringify([ts.zones, ts.lastHardDays, ts.daysInRow, dec2(ts.mono)]) + ")");
  check(ts.wt === "350,245,175,168,350,308,560", "objetivo semanal: tope por minutos semanales pero nunca menos que mantener (7 × 50 = 350 con 240 min); afinamiento 70 % y 50 %; suelo 100 + 168 sin fitness; mantener; 7 × 20 + 168; CTL 80 con 2 h semanales → 560 (" + ts.wt + ")");
  const lv = await page.evaluate(() => {
    const mk = (doneAll, scaleMin, rpe) => ({ wk:{ planned:24, zone:"ss" }, summary:{ zone:"ss", doneAll, scaleMin, rpe } }), r = [];
    for (const [a, b, c] of [[true, 1, 6], [true, 1, 8], [true, 1, 9], [false, 1, 6], [true, .94, 8], [false, 1, 8]]){ levels.ss = 24; r.push(updateLevels(mk(a, b, c)) + " → " + levels.ss); }
    levels.ss = 30; updateLevels(mk(false, 1, 8)); r.push("30/24 → " + levels.ss);   // sesión más corta que el nivel: baja un escalón desde el nivel, no desde la sesión
    levels.ss = 30; updateLevels(mk(true, 1, 6)); r.push("30/24 ok → " + levels.ss);
    levels.thr = 24; updateLevels({ wk:{ planned:16, zone:"thr" }, summary:{ zone:"thr", doneAll:true, scaleMin:1, rpe:9 } }); r.push("thr 24/16 con 9 → " + levels.thr); levels.thr = 16;   // acortada por el afinamiento y completada con 9: un escalón, no dos
    levels.ss = 24; store.set("levels", levels); return r;
  });
  check(lv.map(x => x.split("→ ")[1]).join() === "27,24,16,24,16,16,24,30,20" && /27 min/.test(lv[0]), "niveles: 24 → 27 con esfuerzo 6; igual con 8; baja a 16 con 9, o con 8 si no se completó o se bajó la intensidad; desde 30 una sesión de 24 fallida deja 24 y una buena no sube; una acortada completada con 9 baja un escalón");
  const el = await page.evaluate(() => {
    const old = goal.lthr, f = cfg.ftp; goal.lthr = 160; cfg.ftp = 200;
    const r = [{ secs:3600, np:170 }, { secs:3600, avgHr:144 }, { secs:3600, rpe:4 }, { secs:3600 }, { secs:3600, avgHr:144, rpe:7 }, { secs:3600, np:150, hardSecs:1500 }, { secs:12000, np:140 }, { secs:3600, avgHr:110 }].map(entryLoad);
    goal.lthr = old; cfg.ftp = f; return r;
  });
  check(el.map(x => Math.round(x.tss * 100) / 100).join() === "72.25,71.48,42.25,42.25,72.25,56.25,163.33,31.36" && !el[0].est && el[0].hard && el[1].est && !el[1].hard && el[4].hard && el[5].hard && el[6].hard && !el[2].hard,
        "TSS por entrada: NP/FTP exacto (IF 0,85 → dura), pulso 90 % del umbral → IF 0,85 por zonas (71), esfuerzo 4, sin datos, esfuerzo 7 manda; 25 min sobre el 85 % → dura; 3 h 20 (163 TSS) → dura; pulso 69 % → 31");

  console.log("Planificador: 53 min sin historial, de principio a fin");
  await page.evaluate(() => { store.set("history", []); store.set("ext", []); store.del("plan"); store.set("ftp", 200); store.set("minutes", 60); levels.ss = 24; store.set("levels", levels); });
  await page.reload(); await page.click("#btnSim");
  await page.fill("#inMin", "53"); await page.click("#btnPlan");
  check((await text(page, "planName")) === "Sweet spot 3×8" && (await text(page, "planDur")) === "53 min", "propuesta para 53 min sin historial: sweet spot 3×8 de 53 min");
  const why = await text(page, "planWhy");
  check(/Total 53 min: calentamiento 15 min, 3 × 8 min al 88 % \(175 W\) con 4 min suaves entre medio, vuelta a la calma 6 min\. Carga ≈ \d+ TSS/.test(why) && /Fitness 0/.test(why) && /Semana: 0 de 168 TSS previstos, 0 de 2 sesiones duras/.test(why) && /sube a 27 min/.test(why), "explicación con estado, semana, estructura, vatios, carga y progresión");
  check(await page.$eval("#wk-plan", r => r.checked) && (await text(page, "ivName")) === "Sweet spot 3×8", "la propuesta queda seleccionada y dibujada en la lista de sesiones");
  await page.click("#btnUsePlan");
  check(await page.evaluate(() => !!run && run.wk.id === "plan" && run.wk.iv.length === 8 && run.wk.iv.reduce((a, x) => a + x.dur, 0) === 53 * 60 && run.wk.iv[2].w === 175), "Usar esta sesión la empieza con el perfil propuesto");
  await waitResults(page);
  await page.click('#rpeScale button[data-v="6"]');
  const rb = await text(page, "resBody");
  check(/FTP propuesto\s*204 W/.test(rb) && /la próxima vez propongo 27 min/.test(rb), "resultado: sube el FTP 2 % y el nivel de sweet spot a 27 min");
  const long = await page.evaluate(() => {
    const r = JSON.parse(JSON.stringify(lastRun)); r.wk.iv.push({ name:"Resistencia", dur:7200, p:.65, w:130, type:"base" });   // misma sesión con dos horas de relleno: ya no es comparable al 3×8
    let t = r.samples[r.samples.length - 1].ts; for (let k = 0; k < 7200; k++) r.samples.push({ ts:t += 1000, i:8, w:130, p:130, hr:130, cad:88 });
    r.sessionRpe = 9; const a = summarize(r); r.sessionRpe = 6; const b = summarize(r); return [a.ftpNew ?? null, a.why, b.ftpNew ?? null];
  });
  check(long[0] === null && /no el FTP/.test(long[1]) && long[2] === 204, "una sesión de sweet spot con dos horas de relleno no baja el FTP por el esfuerzo, pero sí lo sube si fue fácil");
  check(await page.evaluate(() => { const h = store.get("history", [])[0]; return levels.ss === 27 && h.zone === "ss" && h.full === true && h.hard === true && Math.round(h.tss) === Math.round(lastRun.summary.tss) && h.planMade === cfg.plan.key; }), "historial con zona, cumplimiento, dureza, TSS y plan del que viene");
  await page.click('#rpeScale button[data-v="9"]');
  check(await page.evaluate(() => levels.ss === 16) && /baja a 16 min/.test(await text(page, "resBody")), "cambiar la respuesta a 9 recalcula el nivel desde el nivel previo (24 → 16), no desde el ya subido");
  await page.click('#rpeScale button[data-v="6"]');
  check(await page.evaluate(() => levels.ss === 27), "y volver a 6 lo deja en 27");
  const files = await page.evaluate(() => {
    const orig = lastRun, shift = d => { const r = JSON.parse(JSON.stringify(orig)); r.startedAt -= d * 86400000; r.samples.forEach(s => s.ts -= d * 86400000); return r; };
    const mk = r => { lastRun = r; lastRun.summary = summarize(r); return { f:Array.from(fit()), t:tcx() }; };
    const same = mk(orig), two = mk(shift(2)), four = mk(shift(4)), six = mk(shift(6)); lastRun = orig; lastRun.summary = summarize(orig);
    return { same:same.f, two:two.f, twoTcx:two.t, four:four.f, six:six.f, tss:orig.summary.tss };
  });
  await page.click("#btnNew");
  check(/Ya hecha\./.test(await page.$eval("#wkList", e => e.textContent)), "la lista marca la propuesta como hecha");
  await page.reload(); await page.click("#btnSim");
  check(await page.evaluate(() => levels.ss === 27 && cfg.plan && cfg.plan.wk.name === "Sweet spot 3×8") && /Ya hecha\./.test(await page.$eval("#wkList", e => e.textContent)) && (await text(page, "planName")) === "Sweet spot 3×8", "tras recargar siguen el nivel, la propuesta y la marca de hecha");
  await page.evaluate(() => { cfg.plan.made = addDays(dayKey(Date.now()), -1); store.set("plan", cfg.plan); });
  await page.reload(); await page.click("#btnSim");
  check(/Ya hecha\.|Propuesta del/.test(await page.$eval("#wkList", e => e.textContent)) && /vuelve a pedirla/.test(await text(page, "planDur")), "una propuesta de otro día se marca como tal");
  await page.evaluate(() => { localStorage.setItem("rodillo.plan", JSON.stringify({ wk:{} })); });
  await page.reload(); await page.click("#btnSim");
  check(await page.evaluate(() => cfg.plan === null && localStorage.getItem("rodillo.plan") === null && !!document.getElementById("wk-calib")) && await hidden(page, "planOut"), "un plan guardado corrupto se descarta sin romper el arranque");
  await page.click("#btnPlan");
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
  check(await page.evaluate(() => { const st = trainingState(); return st.entries.filter(e => e.hard).length === 4 && st.entries.length === 4 && Math.round(st.entries.find(e => e.src === "manual").tss) === 72 && store.get("ext", []).every(e => e.src === "manual" || (e.aboveW[17] >= 1400 && e.aboveW[17] <= 1440 && e.aboveW[0] === e.secs)); }),
        "esfuerzo 7 en la salida a mano: 72 TSS y cuenta como dura; los sweet spot importados cuentan como duros por sus 24 min sobre el 85 % del FTP (histograma por vatios)");
  check(await page.evaluate(() => { const f = cfg.ftp; cfg.ftp = 400; const n = trainingState().entries.filter(e => e.hard).length; cfg.ftp = f; return n === 2; }), "la dureza se recalcula con el FTP actual: con FTP 400 los sweet spot importados dejan de ser duros");
  check(await page.evaluate(() => { const st = trainingState(); return Math.abs(st.habitual - 219) < .01 && st.target >= 100 && st.target <= Math.max(100, 7 * st.ctl, 219 / 60 * 65) + .01; }), "minutos semanales habituales: 219 min en una semana cubierta, por encima de los 4 × 53 planeados, y objetivo acotado");
  await page.selectOption("#inAim", "event"); await page.fill("#inEvent", await page.evaluate(() => addDays(dayKey(Date.now()), 10)));
  check(/afinamiento/.test(await text(page, "loadStat")) && (await page.$$eval("#nextTbl tbody tr", r => r.map(x => x.textContent))).some(x => /semana del evento/.test(x)), "evento en 10 días: fase de afinamiento y semana del evento en las próximas semanas");
  await page.selectOption("#inAim", "ftp"); await page.fill("#inSeed", "5");
  check(await page.evaluate(() => trainingState().ctl > 30), "horas por semana recientes como punto de partida de la fitness");
  await page.fill("#inSeed", "");
  const weeks = await page.$$eval("#weeksTbl tbody tr", r => r.map(x => x.textContent));
  check(weeks.length >= 1 && weeks.length <= 2 && /\(esta\)/.test(weeks[weeks.length - 1]), "tabla de semanas: la última fila es la semana en curso (" + weeks.length + " filas)");
}
const dec2 = x => Math.round(x * 100) / 100;


// FIT sintético con cabeceras de marca de tiempo comprimida (tipo local 2) y un campo de desarrollador, como los de algunos relojes Garmin.
function makeFit(t0, n, power, hr){
  const out = [], w8 = v => out.push(v & 0xFF), w16 = v => { w8(v); w8(v >> 8); }, w32 = v => { w16(v); w16(v >>> 16); };
  const EPOCH = 631065600, ft = t => t - EPOCH;
  w8(0x41); w8(0); w8(0); w16(20); w8(3); [[253, 4, 0x86], [7, 2, 0x84], [3, 1, 0x02]].forEach(([a, b, c]) => { w8(a); w8(b); w8(c); });   // local 1: record con marca de tiempo
  w8(0x62); w8(0); w8(0); w16(20); w8(2); [[7, 2, 0x84], [3, 1, 0x02]].forEach(([a, b, c]) => { w8(a); w8(b); w8(c); }); w8(1); w8(0); w8(2); w8(0);   // local 2: record sin marca, con un campo de desarrollador de 2 bytes
  w8(0x40); w8(0); w8(0); w16(18); w8(5); [[253, 4, 0x86], [2, 4, 0x86], [8, 4, 0x86], [5, 1, 0x00], [20, 2, 0x84]].forEach(([a, b, c]) => { w8(a); w8(b); w8(c); });   // local 0: session
  w8(1); w32(ft(t0)); w16(power); w8(hr);
  for (let i = 1; i < n; i++){ w8(0xC0 | (ft(t0 + i) & 0x1F)); w16(power); w8(hr); w16(0x1234); }   // comprimidos, tipo local 2
  w8(0); w32(ft(t0 + n - 1)); w32(ft(t0 - 1)); w32(n * 1000); w8(2); w16(power);
  const data = Buffer.from(out), file = Buffer.alloc(14 + data.length + 2);
  const crc = (b, from, to) => { let c = 0; for (let i = from; i < to; i++){ c ^= b[i]; for (let k = 0; k < 8; k++) c = (c & 1) ? (c >>> 1) ^ 0xA001 : c >>> 1; } return c; };
  file[0] = 14; file[1] = 0x10; file.writeUInt16LE(2100, 2); file.writeUInt32LE(data.length, 4); file.write(".FIT", 8); file.writeUInt16LE(crc(file, 0, 12), 12);
  data.copy(file, 14); file.writeUInt16LE(crc(file, 0, 14 + data.length), 14 + data.length);
  return file;
}

// TCX mínimo: una vuelta con un punto por segundo; potencia o pulso pueden faltar.
function makeTcx(t0, n, power, hr){
  const iso = t => new Date(t * 1000).toISOString(); let x = '<?xml version="1.0" encoding="UTF-8"?><TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2" xmlns:ns3="http://www.garmin.com/xmlschemas/ActivityExtension/v2"><Activities><Activity Sport="Biking"><Id>' + iso(t0 - 1) + '</Id><Lap StartTime="' + iso(t0 - 1) + '"><TotalTimeSeconds>' + n + '</TotalTimeSeconds><DistanceMeters>0</DistanceMeters><Calories>0</Calories><Intensity>Active</Intensity><TriggerMethod>Manual</TriggerMethod><Track>';
  for (let i = 0; i < n; i++) x += "<Trackpoint><Time>" + iso(t0 + i) + "</Time>" + (hr ? "<HeartRateBpm><Value>" + hr + "</Value></HeartRateBpm>" : "") + (power ? "<Extensions><ns3:TPX><ns3:Watts>" + power + "</ns3:Watts></ns3:TPX></Extensions>" : "") + "</Trackpoint>";
  return x + "</Track></Lap></Activity></Activities></TrainingCenterDatabase>";
}

async function planner2(page){
  console.log("Planificador: casos de la revisión (calibración sin FTP, sesión abandonada, bloque saltado, FIT comprimido, ZIP mixto, límites)");
  const up = async (name, data) => {
    await page.setInputFiles("#inImport", [{ name, mimeType:"application/octet-stream", buffer:Buffer.from(data) }]);
    await waitFor(page, () => document.getElementById("importMsg").textContent !== "", "importación de " + name, 20000);
    const m = await text(page, "importMsg"); await page.evaluate(() => { document.getElementById("importMsg").textContent = ""; }); return m;
  };
  await page.evaluate(() => { levels.ss = 24; store.set("levels", levels); });   // el escenario anterior dejó el nivel en 27
  const t0 = Math.floor(Date.now() / 1000) - 20 * 86400;   // fechas que no choquen con las importaciones del escenario anterior
  const m1 = await up("reloj.fit", makeFit(t0, 1500, 180, 150));
  check(/reloj \(.*\): 34 TSS$/.test(m1) && await page.evaluate(() => { const e = store.get("ext", []).find(x => x.name === "reloj"); return e && e.secs === 1500 && e.avgP === 180 && e.np === 180 && e.aboveW[17] === 1500 && e.aboveW[19] === 0 && e.aboveHr[30] === 1500 && e.aboveHr[31] === 0 && entryLoad(e).hard; }),
        "FIT con cabeceras comprimidas y campo de desarrollador: 1500 registros, 180 W, 25 min sobre el 85 % (" + m1 + ")");
  const tcxHr = makeTcx(t0 - 2 * 86400, 2100, null, 152), mHr = await page.evaluate(async () => { document.getElementById("inLthr").value = 160; document.getElementById("inLthr").dispatchEvent(new Event("input")); return goal.lthr; });
  const m1b = await up("solo_pulso.tcx", tcxHr);
  check(mHr === 160 && /solo_pulso \(.*\): 49 TSS estimados$/.test(m1b) && await page.evaluate(() => { const e = store.get("ext", []).find(x => x.name === "solo_pulso"); return e && e.aboveW === null && e.aboveHr[29] === 2100 && entryLoad(e).hard; }),
        "TCX solo con pulso y FTP definido: 35 min al 95 % del pulso umbral cuentan como duros y la carga sale por zonas (" + m1b + ")");
  await page.evaluate(() => { document.getElementById("inLthr").value = ""; document.getElementById("inLthr").dispatchEvent(new Event("input")); });
  const m1c = await up("potencia.tcx", makeTcx(t0 - 3 * 86400, 1800, 160, 140));
  check(/potencia \(.*\): 32 TSS$/.test(m1c) && await page.evaluate(() => { const e = store.get("ext", []).find(x => x.name === "potencia"); return e && e.secs === 1800 && e.avgP === 160 && e.np === 160 && e.avgHr === 140 && e.aboveW[16] === 1800 && e.aboveW[17] === 0; }),
        "TCX con potencia y pulso: 30 min a 160 W (" + m1c + ")");
  const m2 = await up("strava.zip", makeZip([{ name:"activities.csv", data:"id,nombre\n1,x\n" }, { name:"roto.fit", data:"xx" }, { name:"bueno.fit", data:makeFit(t0 - 86400, 600, 120, 120) },
                                             { name:"activities/999.fit.gz", data:require("zlib").gzipSync(makeFit(t0 - 4 * 86400, 600, 130, 120)) }, { name:"guardado.fit", data:makeFit(t0 - 5 * 86400, 600, 140, 120), stored:true }]));
  check(/bueno \(.*\): \d+ TSS/.test(m2) && /roto\.fit: /.test(m2) && !/activities\.csv/.test(m2) && /activities\/999 \(.*\): \d+ TSS/.test(m2) && /guardado \(.*\): \d+ TSS/.test(m2),
        "ZIP mixto: FIT bueno, FIT.GZ dentro de una carpeta (exportación de Strava) y entrada sin comprimir importados; aviso del roto; CSV ignorado (" + m2 + ")");
  await page.fill("#inExtDate", await page.evaluate(() => addDays(dayKey(Date.now()), 30))); await page.fill("#inExtMin", "60"); await page.fill("#inExtRpe", "8"); await page.click("#btnExtAdd");
  check(/fecha en el futuro/.test(await text(page, "importMsg")) && (await page.$eval("#inExtDate", e => e.max)) === await page.evaluate(() => dayKey(Date.now())), "una fecha futura se rechaza y el campo tiene tope en hoy");
  await page.fill("#inExtDate", await page.evaluate(() => addDays(dayKey(Date.now()), -1))); await page.fill("#inExtMin", "100000"); await page.click("#btnExtAdd");
  check(/5-600/.test(await text(page, "importMsg")), "minutos fuera de rango rechazados");
  await page.fill("#inExtDate", await page.evaluate(() => addDays(dayKey(Date.now()), -9))); await page.fill("#inExtMin", "45"); await page.fill("#inExtRpe", "4"); await page.click("#btnExtAdd");
  await page.fill("#inExtMin", "60"); await page.fill("#inExtRpe", "7"); await page.click("#btnExtAdd");
  check(await page.evaluate(() => store.get("ext", []).filter(e => e.src === "manual" && dayKey(Date.parse(e.date)) === addDays(dayKey(Date.now()), -9)).length === 2), "dos salidas apuntadas a mano el mismo día se guardan las dos");
  const loop = await page.evaluate(() => {
    const today = dayKey(Date.now()), h = store.get("history", []), e = store.get("ext", []);
    store.set("history", []); store.set("ext", Array.from({ length:6 }, (_, i) => ({ key:5e8 + i, date:dayOf(addDays(today, -1 - i)).toISOString(), name:"rodaje", secs:3600, tssFile:40, src:"archivo" })));
    const a = trainingState(), za = decideSession(a, 60, "normal").zone;
    const ext = store.get("ext", []); ext.push({ key:5e8 + 9, date:dayOf(today).toISOString(), name:"recuperación", secs:2700, tssFile:19, src:"archivo" }); store.set("ext", ext);
    const b = trainingState(Date.now() + 86400000);
    store.set("history", h); store.set("ext", e); return [a.daysInRow, za, b.daysInRow, decideSession(b, 60, "normal").why.join(" ")];
  });
  check(loop[0] === 6 && loop[1] === "rec" && loop[2] === 0 && !/seguidos/.test(loop[3]), "seis días seguidos → recuperación; el día de recuperación rompe la racha y al siguiente no se repite (" + loop.slice(0, 3).join(", ") + ")");
  check(await page.evaluate(() => { const a = goal.aim, d = goal.eventDate, h = store.get("history", []), e = store.get("ext", []); store.set("history", []); store.set("ext", []); goal.aim = "event"; goal.eventDate = addDays(dayKey(Date.now()), 10);
        const st = trainingState(), dec = decideSession(Object.assign({}, st, { lastHardDays:1 }), 60, "normal"); goal.aim = a; goal.eventDate = d; store.set("history", h); store.set("ext", e);
        return st.target === 70 && dec.zone === "end"; }), "afinamiento sin historial: objetivo semanal 70 (no 0) y resistencia en un día no duro");
  const skip = await page.evaluate(() => {
    const wk = buildPlan("ss", 53).wk, S = []; let t = 1700000000;   // sweet spot 3×8 de 53 min; se omite el último bloque entero
    wk.iv.forEach((iv, i) => { if (iv.type === "work" && i === 6) return; for (let k = 0; k < iv.dur; k++) S.push({ ts:t++ * 1000, i, w:iv.w, p:iv.w, hr:130, cad:90 }); });
    const r = { wk, samples:S, rpe:{}, sessionRpe:6, startedAt:1700000000000, ftpAtStart:200, scaleMin:1, scaleMax:1 }; r.summary = summarize(r);
    const before = levels.ss; const msg = updateLevels(r); const after = levels.ss; levels.ss = before; store.set("levels", levels);
    return { doneAll:r.summary.doneAll, work:r.summary.work, hard:r.summary.hard, why:r.summary.why, before, after, msg };
  });
  check(skip.doneAll === false && skip.work === 16 && skip.hard && skip.after === skip.before && /No completaste los tres bloques/.test(skip.why) && /se mantiene/.test(skip.msg), "bloque final saltado: no cuenta como completa, el nivel no sube y la regla del FTP coincide");

  console.log("Planificador: sin FTP propone la calibración y la calibración funciona");
  await page.evaluate(() => { store.set("history", []); store.set("ext", []); store.del("plan"); store.del("ftp"); });
  await page.reload(); await page.click("#btnSim");
  await page.fill("#inMin", "40"); await page.click("#btnPlan");
  check((await text(page, "planName")) === "Calibración suave" && /Sin FTP/.test(await text(page, "planWhy")), "sin FTP la propuesta es la calibración suave");
  await page.click("#btnUsePlan");
  check(await page.evaluate(() => !!run && run.wk.id === "plan" && run.wk.zone === "calib"), "la calibración propuesta empieza");
  await page.evaluate(() => { run.idx = 2; run.tInt = 0; run.askIdx = null; });   // directo al escalón 1
  await waitFor(page, () => run.askIdx === 2, "pregunta del escalón 1");
  await page.click("#btnPause"); await page.click('#rpeScale button[data-v="7"]'); await page.click("#btnPause");
  check(await page.evaluate(() => run.stopAfter === 2), "marcar 7 detiene la calibración propuesta tras ese escalón");
  await waitResults(page);
  check(/FTP provisorio/.test(await text(page, "resBody")) && await page.evaluate(() => lastRun.summary.ftpNew === 90 && planDone(cfg.plan) && store.get("history", [])[0].hard === true), "resultado de calibración (FTP provisorio 90 W), plan marcado como hecho y sesión dura");
  check(await hidden(page, "rpeBox"), "la calibración propuesta no pide el esfuerzo de la sesión completa");
  await page.click("#btnNew");

  console.log("Planificador: una sesión intensa abandonada en el calentamiento no cuenta como dura");
  await page.evaluate(() => { store.set("history", []); store.del("plan"); store.set("ftp", 200); });
  await page.reload(); await page.click("#btnSim");
  await page.fill("#inMin", "53"); await page.click("#btnPlan"); await page.click("#btnUsePlan");
  await waitSecs(page, 45, "cuarenta y cinco segundos de calentamiento");
  await page.click("#btnStop"); await waitResults(page); await page.click('#rpeScale button[data-v="3"]');
  check(await page.evaluate(() => store.get("history", [])[0].hard === false && store.get("history", [])[0].work === 0), "sesión abandonada en el calentamiento: no es dura");
  await page.click("#btnNew"); await page.click("#btnPlan");
  check((await text(page, "planName")) === "Sweet spot 3×8", "la siguiente propuesta sigue siendo intensa (" + await text(page, "planName") + ")");
  await page.fill("#inFtp", "250");
  check(/\(220 W\)/.test(await text(page, "planWhy")) && !/\(175 W\)/.test(await text(page, "planWhy")) && await page.evaluate(() => buildWorkout("plan").iv[2].w === 220), "al cambiar el FTP la explicación y los objetivos llevan los vatios nuevos");
  await page.fill("#inFtp", "");
  check(/Sin FTP no hay vatios/.test(await text(page, "planWhy")) && !/\(0 W\)/.test(await text(page, "planWhy")), "sin FTP la explicación lo dice en vez de mostrar 0 W");
  await page.fill("#inFtp", "200");
  await page.fill("#inSeed", "4");
  check(/Fitness 3\d/.test(await text(page, "planWhy")), "al cambiar los datos la propuesta del día se rehace (horas por semana → fitness)");
  await page.fill("#inSeed", "");
}


// Servidor GitHub simulado (API de contenidos) compartido por varios "dispositivos": un archivo con su sha; 409 si el sha no coincide.
function fakeGitHub(){
  const st = { content:null, sha:0, puts:0, conflicts:0, raceOnce:null };   // raceOnce: tras el próximo GET, "otro dispositivo" sube ese contenido (sha nuevo) → el PUT siguiente choca
  return { st, async route(route){
    const req = route.request(), m = req.method();
    if (/^https:\/\/api\.github\.com\/repos\/[^/]+\/[^/]+$/.test(req.url())) return route.fulfill({ status:200, contentType:"application/json", body:JSON.stringify({ private:!st.public }) });
    if (!/^https:\/\/api\.github\.com\/repos\/[^/]+\/[^/]+\/contents\//.test(req.url())) return route.abort();
    if (!/^Bearer github_pat_/.test(req.headers().authorization || "")) return route.fulfill({ status:401, contentType:"application/json", body:'{"message":"Bad credentials"}' });
    if (m === "GET"){
      const body = st.content == null ? null : JSON.stringify({ sha:String(st.sha), content:Buffer.from(st.content).toString("base64").replace(/(.{60})/g, "$1\n") });
      if (st.raceOnce){ st.content = st.raceOnce; st.sha++; st.raceOnce = null; }
      return body == null ? route.fulfill({ status:404, contentType:"application/json", body:'{"message":"Not Found"}' }) : route.fulfill({ status:200, contentType:"application/json", body });
    }
    if (m === "PUT"){
      const body = JSON.parse(req.postData());
      if (st.content != null && body.sha !== String(st.sha)){ st.conflicts++; return route.fulfill({ status:409, contentType:"application/json", body:'{"message":"conflict"}' }); }
      st.content = Buffer.from(body.content, "base64").toString("utf8"); st.sha++; st.puts++;
      return route.fulfill({ status:st.sha === 1 ? 201 : 200, contentType:"application/json", body:JSON.stringify({ content:{ sha:String(st.sha) } }) });
    }
    return route.fulfill({ status:405, body:"" });
  } };
}

async function syncBackup(page, browser){
  const runSync = pg => pg.evaluate(async () => { clearTimeout(syncTimer); syncTimer = null; while (syncBusy) await new Promise(r => setTimeout(r, 50)); return syncNow(); });   // sin carreras con la subida diferida
  console.log("Copia de seguridad: descargar y fusionar");
  await page.evaluate(() => { store.set("ftp", 200); store.set("goal", goal); store.set("levels", levels); sync.repo = "vicente/rodillo-datos"; sync.token = "github_pat_prueba_123456"; store.put("sync", sync); });
  const h0 = await page.evaluate(() => store.get("history", []).length);
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#btnBackup")]);
  const copy = JSON.parse(fs.readFileSync(await dl.path(), "utf8"));
  check(/^rodillo-copia-\d{4}-\d{2}-\d{2}\.json$/.test(dl.suggestedFilename()) && copy.v === 1 && copy.history.length === h0 && copy.ftp === 200 && copy.levels && copy.goal && copy.meta && copy.exportedAt && !("sync" in copy) && !/github_pat/.test(JSON.stringify(copy)), "copia JSON con historial, niveles, objetivo, FTP y marcas de tiempo, sin el token (" + dl.suggestedFilename() + ")");
  await page.evaluate(() => { sync.repo = ""; sync.token = ""; store.put("sync", sync); });
  const extra = JSON.parse(JSON.stringify(copy)); extra.history.unshift({ key:1234, date:new Date(Date.now() - 86400000 * 15).toISOString(), name:"De otra copia", secs:3000, avgP:140, np:150, avgHr:135, rpe:5, ftp:200, ftpNew:null, tss:28, est:false, hard:false, zone:null, work:0, full:false, at:1 });
  extra.ext = [{ key:7000, date:new Date(Date.now() - 86400000 * 16).toISOString(), name:"Externa de la copia", secs:3600, np:150, src:"archivo", at:1 }];
  await page.setInputFiles("#inRestore", [{ name:"copia.json", mimeType:"application/json", buffer:Buffer.from(JSON.stringify(extra)) }]);
  await waitFor(page, () => /Copia fusionada/.test(document.getElementById("backupMsg").textContent), "restauración", 10000);
  check(/\(1 nuevas\) y 1 externas \(1 nuevas\)/.test(await text(page, "backupMsg")) && await page.evaluate(() => store.get("history", []).some(h => h.key === 1234) && store.get("ext", []).length === 1), "la copia se fusiona sin duplicar lo que ya estaba: " + await text(page, "backupMsg"));
  const bad = await page.evaluate(() => { const m = mergeData({ meta:{ ftp:5 }, ftp:200, history:[], ext:[], extDel:{} }, { meta:{ ftp:9 }, ftp:210, history:[], ext:[{ key:1, at:3, name:"x" }], extDel:{ 1:4 } }); return [m.ftp, m.meta.ftp, m.ext.length]; });
  const readd = await page.evaluate(() => mergeData({ ext:[{ key:1, at:10, name:"otra vez" }] }, { extDel:{ 1:4 } }).ext.length);
  check(bad.join() === "210,9,0" && readd === 1, "fusión: gana el FTP más reciente, la lápida borra la externa y una externa añadida después de borrarla vuelve");
  const cm = await page.evaluate(() => {
    const A = { levels:{ ss:30 }, meta:{} }, B = { levels:{ ss:24 }, meta:{} }, ab = mergeData(A, B), ba = mergeData(B, A);
    const e = (at, rpe) => ({ key:1, date:"2026-12-01T10:00:00Z", secs:60, name:"a", at, rpe });
    return { same:canon(ab) === canon(ba), ss:ab.levels.ss, legacy:mergeData({ meta:{} }, { levels:{ ss:30 }, meta:{} }).levels.ss, newer:mergeData({ history:[e(9, 6)] }, { history:[e(5, null)] }).history[0].rpe, tie:mergeData({ history:[e(0, null)] }, { history:[e(0, 6)] }).history[0].rpe,
             future:mergeData({ ftp:215, meta:{ ftp:Date.now() } }, { ftp:230, meta:{ ftp:Date.now() + 30 * 86400000 } }).meta.ftp <= Date.now() + 86400000 + 1000 };
  });
  check(cm.same && cm.ss === 30 && cm.legacy === 30 && cm.newer === 6 && cm.tie === 6 && cm.future, "fusión conmutativa con empate determinista, un valor guardado gana a uno nunca guardado, en el historial gana la marca más reciente y en empate la entrada con esfuerzo, las marcas futuras se recortan");
  const bad2 = await page.evaluate(() => { const c = cleanData({ v:1, history:[{}, { key:"abc", name:5, secs:"x" }, { key:5, date:"2026-11-01T10:00:00Z", secs:600, name:"<b>x</b>".repeat(40) }], ext:[null, { key:7, date:"2026-11-02T10:00:00Z", secs:600 }], goal:"hola", levels:{ ss:"30", thr:20 }, plan:{ wk:{ iv:[{}] } }, meta:{ ftp:"x", goal:5 }, extDel:[1] }); return [c.history.length, c.history[0].name.length, c.ext.length, c.goal, c.levels, c.plan, c.meta, c.dropped]; });
  check(bad2[0] === 1 && bad2[1] === 80 && bad2[2] === 1 && bad2[3] === undefined && JSON.stringify(bad2[4]) === '{"thr":20}' && bad2[5] === undefined && JSON.stringify(bad2[6]) === '{"goal":5}' && bad2[7] === 3, "una copia manipulada se limpia: entradas inválidas fuera, nombres acotados, objetivo y plan descartados, niveles y marcas solo numéricos");

  console.log("Sincronización con un GitHub simulado entre dos dispositivos");
  const gh = fakeGitHub();
  await page.route("https://api.github.com/**", gh.route);
  await page.fill("#inSyncRepo", "https://github.com/vicente/rodillo-datos.git"); await page.fill("#inSyncToken", "github_pat_prueba_123456");
  check(await page.evaluate(() => sync.repo === "vicente/rodillo-datos"), "el repositorio se guarda como usuario/nombre aunque se pegue la URL");
  check((await runSync(page)) === "ok" && gh.st.puts === 1 && /Sincronizado/.test(await text(page, "syncMsg")), "primera sincronización: sube la copia (" + await text(page, "syncMsg") + ")");
  const remote = JSON.parse(gh.st.content);
  check(remote.history.length === h0 + 1 && remote.ext.length === 1 && remote.ftp === 200 && remote.history.every(h => h.key !== undefined), "el archivo remoto contiene lo mismo que la copia local");
  const ctxB = await browser.newContext({ viewport:{ width:1100, height:900 } }), pageB = await ctxB.newPage(), errB = [];
  pageB.on("pageerror", e => errB.push(String(e)));
  await pageB.route("https://api.github.com/**", gh.route);
  await pageB.goto(URL); await pageB.evaluate(() => localStorage.clear()); await pageB.reload();
  await pageB.fill("#inSyncRepo", "vicente/rodillo-datos"); await pageB.fill("#inSyncToken", "github_pat_prueba_123456"); await pageB.click("#btnSync");
  await waitFor(pageB, () => /Sincronizado/.test(document.getElementById("syncMsg").textContent), "sincronización en B", 10000);
  check(await pageB.evaluate(() => store.get("history", []).length) === h0 + 1 && (await pageB.inputValue("#inFtp")) === "200" && (await pageB.$$eval("#history tbody tr", r => r.length)) === h0 + 1 && (await pageB.$$eval("#extList tbody tr", r => r.length)) === 1, "el segundo dispositivo recibe historial, FTP y externas, y la pantalla lo muestra");
  await page.fill("#inMin", "77");
  check((await runSync(page)) === "ok" && gh.st.puts === 1 && (await page.inputValue("#inMin")) === "77", "si nada cambió, no se vuelve a subir ni se repinta (lo tecleado sin guardar sigue ahí)");
  const pageC = await page.context().newPage(); await pageC.route("https://api.github.com/**", gh.route); await pageC.goto(URL);
  await page.evaluate(() => { levels.ss = 36; store.set("levels", levels); });
  check((await runSync(pageC)) === "ok" && JSON.parse(gh.st.content).levels.ss === 36 && await pageC.evaluate(() => levels.ss === 36), "otra pestaña del mismo navegador sube lo que escribió la primera (lee el almacén, no su memoria) y se pone al día");
  await pageC.close();
  await pageB.click("#extList tbody tr:first-child button[data-del]");
  check((await runSync(pageB)) === "ok" && JSON.parse(gh.st.content).ext.length === 0 && JSON.parse(gh.st.content).extDel[7000] > 0, "borrar una externa en B deja una lápida en el archivo remoto");
  check((await runSync(page)) === "ok" && await page.evaluate(() => store.get("ext", []).length) === 0 && (await page.$$eval("#extList tbody tr", r => r.length)) === 0, "A recibe el borrado");
  await pageB.evaluate(() => { goal.days = 5; store.set("goal", goal); });
  await page.evaluate(() => { store.set("minutes", 75); });
  check((await runSync(pageB)) === "ok", "B sube su cambio de objetivo");
  const third = JSON.parse(gh.st.content); third.ftp = 205; third.meta.ftp = Date.now() + 1000;   // entre el GET y el PUT de A, "otro dispositivo" sube un tercer cambio: el PUT de A choca (409) y A repite la fusión
  gh.st.raceOnce = JSON.stringify(third);
  check((await runSync(page)) === "ok" && gh.st.conflicts === 1 && await page.evaluate(() => goal.days === 5 && store.get("minutes") === 75 && cfg.ftp === 205) && (await page.inputValue("#inFtp")) === "205", "un conflicto real se resuelve volviendo a fusionar: A acaba con los tres cambios (" + gh.st.conflicts + " conflicto)");
  check((await runSync(pageB)) === "ok" && await pageB.evaluate(() => goal.days === 5 && store.get("minutes") === 75 && cfg.ftp === 205) && (await pageB.inputValue("#inMin")) === "75", "y B también, con la pantalla al día");
  await page.evaluate(() => { const m = store.get("meta", {}); m.ftp = Date.now() + 10 * 86400000; store.put("meta", m); store.put("ftp", 230); });   // A con el reloj diez días adelantado
  check((await runSync(page)) === "ok" && (await runSync(pageB)) === "ok" && (await pageB.inputValue("#inFtp")) === "230", "un FTP escrito con el reloj adelantado llega a B");
  await pageB.fill("#inFtp", "215");
  check((await runSync(pageB)) === "ok" && (await runSync(page)) === "ok" && (await page.inputValue("#inFtp")) === "215" && JSON.parse(gh.st.content).ftp === 215, "la corrección de B prevalece aunque la marca de A viniera del futuro");
  gh.st.public = true; await page.evaluate(() => { sync.checkedRepo = null; store.put("sync", sync); });
  check(/público/.test(await runSync(page)) && /público/.test(await text(page, "syncMsg")), "un repositorio público se rechaza antes de subir nada");
  gh.st.public = false; await page.evaluate(() => { sync.checkedRepo = null; store.put("sync", sync); });
  check((await runSync(page)) === "ok", "y vuelve a funcionar cuando es privado");
  await pageB.evaluate(() => { sync.token = "token_malo_123456"; store.put("sync", sync); });
  check(/token rechazado/.test(await runSync(pageB)) && /token rechazado/.test(await text(pageB, "syncMsg")), "un token rechazado se explica");
  check(errB.length === 0, "sin errores de JavaScript en el segundo dispositivo" + (errB.length ? ": " + errB.join(" | ") : ""));
  await ctxB.close(); await page.unroute("https://api.github.com/**");
  await page.evaluate(() => { sync.repo = ""; sync.token = ""; store.put("sync", sync); });
}


async function week(page){
  console.log("Vista semanal: reparto de sesiones por días con las mismas reglas");
  const w = await page.evaluate(() => {
    const h = store.get("history", []), e = store.get("ext", []), g = JSON.parse(JSON.stringify(goal)), m = store.get("minutes", 60);
    const now = dayOf("2026-12-08").getTime();   // un martes, con fecha fija para que la prueba no dependa del día
    store.set("history", [{ key:1, date:dayOf("2026-12-07").toISOString(), name:"Sweet spot 3×8", secs:3180, avgP:150, np:160, avgHr:140, rpe:6, ftp:200, ftpNew:null, tss:50, est:false, hard:true, zone:"ss", work:24, full:true },
                          { key:2, date:dayOf("2026-12-03").toISOString(), name:"Resistencia 60 min", secs:3600, avgP:130, np:132, avgHr:130, rpe:4, ftp:200, ftpNew:null, tss:44, est:false, hard:false, zone:"end", work:0, full:false }]);
    store.set("ext", []); goal.weekdays = [false, true, false, true, false, true, true]; goal.days = 4; goal.aim = "ftp"; store.set("minutes", 60); levels.ss = 24;
    const wp = weekPlan(now), rows = wp.rows.map(r => [r.day.slice(5), r.planned, r.entries.map(x => x.name).join("|"), r.proposal ? r.proposal.name + (r.proposal.hard ? "*" : "") : ""]);
    const wd1 = weekdaysOf().join(","); goal.weekdays = null; goal.days = 3; const wd2 = weekdaysOf().join(","); goal.weekdays = [false, true, false, true, false, true, true]; goal.days = 4;
    const names = wp => wp.rows.map(r => r.proposal ? r.proposal.name : "").join("|");
    const f = cfg.ftp; cfg.ftp = null; const noFtp = names(weekPlan(now)); cfg.ftp = f;
    const hh = store.get("history", []); hh.push({ key:3, date:dayOf("2026-12-08").toISOString(), name:"Resistencia 45 min", secs:2700, tss:45, hard:false, zone:"end", work:0, full:false }); store.set("history", hh);
    const trained = names(weekPlan(now)); hh.pop(); store.set("history", hh);
    const pl = cfg.plan; cfg.plan = { key:1, made:"2026-12-08", minutes:53, feel:"normal", ftp:200, wk:buildPlan("ss", 53).wk, why:["prueba"] }; const withPlan = names(weekPlan(now)); cfg.plan = pl;
    store.set("history", h); store.set("ext", e); Object.assign(goal, g); store.set("goal", goal); store.set("minutes", m);
    return { rows, monday:wp.monday, wd1, wd2, hardN:rows.filter(r => /\*$/.test(r[3])).length, noFtp, trained, withPlan };
  });
  const byDay = Object.fromEntries(w.rows.map(r => [r[0], r]));
  check(w.monday === "2026-12-07" && w.rows.length === 7 && byDay["12-07"][2] === "Sweet spot 3×8" && !byDay["12-07"][3] && !byDay["12-09"][1] && byDay["12-09"][3] === "", "semana del lunes 7: el lunes muestra lo hecho, el miércoles no es día de entrenamiento");
  check(/^Resistencia/.test(byDay["12-08"][3]) && /\*$/.test(byDay["12-10"][3]) && /^Tempo/.test(byDay["12-12"][3]) && /^Resistencia/.test(byDay["12-13"][3]) && w.hardN === 1,
        "martes suave (dura ayer), jueves dura (la segunda del cupo tras la del lunes), sábado tempo (cupo lleno, viernes libre), domingo resistencia (tras el tempo): " + w.rows.filter(r => r[3]).map(r => r[0] + " " + r[3]).join(", "));
  check(w.wd1 === "false,true,false,true,false,true,true" && w.wd2 === "false,true,false,true,false,true,false", "días marcados y reparto por defecto con tres días (martes, jueves, sábado)");
  check(w.noFtp === "|Calibración suave|||||" && w.trained.split("|")[1] === "" && w.trained.split("|").filter(Boolean).length === 3 && w.withPlan.split("|")[1] === "Sweet spot 3×8", "sin FTP solo la calibración; con un rodaje ya hecho hoy no se propone una segunda sesión; con una propuesta pedida hoy la semana la usa tal cual");
  await page.evaluate(() => renderLoad());
  check((await page.$$eval("#weekTbl tbody tr", r => r.length)) === 7 && /hoy/.test(await page.$eval("#weekTbl", e => e.textContent)) && /TSS en la semana/.test(await text(page, "weekNote")), "tabla de la semana con siete filas, el día de hoy marcado y el resumen");
  await page.click('#inWeekdays input.wd[data-d="4"]');
  check(await page.evaluate(() => goal.weekdays[4] === true && goal.days === weekdaysOf().filter(Boolean).length), "marcar el viernes lo añade a los días de entrenamiento");
  await page.click('#inWeekdays input.wd[data-d="4"]');
}


async function shortSession(page){
  console.log("Serie 30/15 de principio a fin: intervalos de 15 s, nivel y FIT");
  await page.evaluate(() => { store.set("ftp", 200); store.set("history", []); store.set("ext", []); levels.short = 13; store.set("levels", levels);
    const wk = buildPlan("short", 40).wk; store.set("plan", { key:Date.now(), made:dayKey(Date.now()), minutes:40, feel:"normal", ftp:200, wk, why:["prueba"] }); store.set("wk", "plan"); });
  await page.reload(); await page.click("#btnSim");
  check((await text(page, "ivName")) === "30/15 2×13" && (await text(page, "ivNext")) === "Duración máxima 40 min", "la serie 30/15 queda seleccionada: 40 min");
  await page.click("#btnStart");
  await waitResults(page);
  check(await page.evaluate(() => { const n = i => lastRun.samples.filter(s => s.i === i).length, k = lastRun.wk.iv.findIndex(x => x.name === "30/15 1 de 2 · 3/13"); return k > 0 && n(k) === 30 && lastRun.wk.iv[k + 1].name === "Suave" && n(k + 1) === 15; }), "el motor registra 30 muestras en cada repetición y 15 en cada descanso");
  await page.click('#rpeScale button[data-v="7"]');
  const r = await page.evaluate(() => ({ work:lastRun.summary.work, doneAll:lastRun.summary.doneAll, hard:lastRun.summary.hard, zone:lastRun.summary.zone, lvl:levels.short, msg:lastRun.levelMsg, n:lastRun.summary.per.length, secs:lastRun.summary.secs }));
  check(r.work === 13 && r.doneAll && r.hard && r.zone === "short" && r.lvl === 19.5 && /19,5 min/.test(r.msg) && r.secs === 2400, "13 min de trabajo en 26 repeticiones, sesión dura, nivel 13 → 19,5 con coma (" + r.msg + ")");
  const fp = parseFit(await fitBytes(page));
  check(fp.crcOk && fp.msgs[19].length === r.n && fp.msgs[19].filter(l => l[8] === 30000).length === 26, "FIT íntegro con una vuelta por repetición (26 de 30 s)");
  await page.click("#btnNew");
}


async function efficiency(page){
  console.log("Potencia a pulso fijo: eficiencia, desacople y tendencia");
  const r = await page.evaluate(() => {
    const wk = buildWorkout("endurance"), S = []; let t = 1700000000;   // calentamiento 5, resistencia 35, vuelta a la calma 5
    wk.iv.forEach((iv, i) => { for (let k = 0; k < iv.dur; k++){ const steady = i === 1 && k >= 180, half = steady && k - 180 < (iv.dur - 180) / 2; S.push({ ts:t++ * 1000, i, w:iv.w, p:i === 1 ? 130 : 100, hr:!steady ? 110 : half ? 120 : 126, cad:90 }); } });
    const s = summarize({ wk, samples:S, rpe:{}, startedAt:1700000000000, ftpAtStart:200, scaleMin:1, scaleMax:1 });
    const noHr = summarize({ wk, samples:S.map(x => Object.assign({}, x, { hr:null })), rpe:{}, startedAt:0, ftpAtStart:200, scaleMin:1, scaleMax:1 });
    return { ef:s.ef, dec:s.decoupling, hrS:s.hrSteady, pS:s.pSteady, noEf:noHr.ef ?? null };
  });
  const efRef = 130 / 123, decRef = (1 - 120 / 126) * 100;   // 1920 s estables: mitad a 120 ppm, mitad a 126
  check(Math.abs(r.ef - efRef) < 1e-6 && Math.abs(r.dec - decRef) < 1e-6 && Math.abs(r.hrS - 123) < 1e-9 && r.pS === 130 && r.noEf === null, "eficiencia 130/123 W/ppm y desacople 4,76 % en los 32 min estables; sin pulso no hay eficiencia");
  const th = await page.evaluate(() => {
    const mk = (zone, blocks) => { let t = 1700000000, i = 0; const iv = [], S = [];
      for (const b of blocks){ iv.push({ name:b.n || "b", dur:b.dur, p:b.p, w:Math.round(200 * b.p), type:b.type || "base" }); for (let k = 0; k < b.dur; k++) S.push({ ts:t++ * 1000, i, w:0, p:Math.round(200 * b.p), hr:b.hr, cad:90 }); i++; }
      return summarize({ wk:{ id:"plan", name:"x", zone, iv }, samples:S, rpe:{}, startedAt:1700000000000, ftpAtStart:200, scaleMin:1, scaleMax:1 }); };
    const r7 = mk("end", [{ dur:420, p:.65, hr:120 }]), r17 = mk("end", [{ dur:1020, p:.65, hr:120 }]), r18 = mk("end", [{ dur:1080, p:.65, hr:120 }]), r23 = mk("end", [{ dur:1380, p:.65, hr:120 }]);
    const ss = mk("ss", [{ dur:480, p:.88, hr:150, type:"work" }, { dur:240, p:.55, hr:120, type:"rest" }, { dur:480, p:.88, hr:150, type:"work" }, { dur:240, p:.55, hr:120, type:"rest" }, { dur:480, p:.88, hr:150, type:"work" }, { dur:1200, p:.65, hr:125 }]);
    const two = mk("end", [{ dur:700, p:.65, hr:120 }, { dur:700, p:.65, hr:122 }]);
    return { r7:r7.ef ?? null, r17:r17.ef ?? null, r18:[r18.ef != null, r18.decoupling ?? null], r23:[r23.ef != null, r23.decoupling != null], ss:[Math.round(ss.ef * 1000) / 1000, ss.decoupling ?? null, ss.pSteady], two:[two.ef != null, two.decoupling ?? null] };
  });
  check(th.r7 === null && th.r17 === null && th.r18[0] && th.r18[1] === null && th.r23[0] && th.r23[1], "umbrales: un bloque de 7 min no cuenta; con 17 min (14 estables) no hay eficiencia; con 18 sí pero sin desacople; con 23 (20 estables) los dos");
  check(th.ss[0] === Math.round(130 / 125 * 1000) / 1000 && th.ss[1] === null && th.ss[2] === 130 && th.two[0] && th.two[1] === null, "la eficiencia toma solo el tramo a una intensidad que más dura (el relleno al 65 %, no los bloques al 88 %) y el desacople no se calcula en intervalos ni con varios bloques");
  const tr = await page.evaluate(() => {
    const h = store.get("history", []), today = Date.now(), mk = (d, ef, zone) => ({ key:9e8 + d, date:new Date(today - d * 86400000).toISOString(), name:"Resistencia", secs:3600, tss:40, hard:false, zone, ef, dec:3, hrS:125, pS:135, at:1 });
    const hi = mk(10, 1.5, "end"); hi.pS = 160;   // misma zona pero a otra potencia (FTP más alto): no entra en la comparación
    store.set("history", [mk(28, 1.00, "end"), mk(21, 1.02, "end"), mk(14, 1.04, "end"), mk(7, 1.06, "end"), mk(3, 1.3, "ss"), hi]);
    const a = efTrend("end"), b = efTrend("ss"), plan = proposePlan(53, "normal"), why = plan.why.join(" "), tired = proposePlan(53, "cansado").why.join(" ");
    renderLoad(); const note = document.getElementById("efNote").textContent, rows = document.querySelectorAll("#efTbl tbody tr").length;
    store.set("history", h); store.del("plan"); cfg.plan = null; renderLoad();
    return { pct:a && a.pct, n:a && a.n, weeks:a && a.weeks, b, why, tired, note, rows };
  });
  check(/no es concluyente/.test(tr.tired) && !/apoya probar/.test(tr.tired), "cansado: la subida de eficiencia no se presenta como apoyo para subir el FTP");
  check(Math.abs(tr.pct - 6) < .05 && tr.n === 4 && tr.weeks === 3 && tr.b === null, "tendencia en resistencia: +6 % en tres semanas con cuatro sesiones a la misma potencia (la de otra potencia queda fuera); con una sola de sweet spot no hay tendencia");
  check(/potencia a pulso fijo ha subido un 6,0 %/.test(tr.why) && /apoya probar un FTP algo más alto/.test(tr.why), "la propuesta menciona la tendencia como apoyo, sin mover el FTP");
  check(/resistencia: \+6,0 % en 3 semanas \(4 sesiones\)/.test(tr.note) && /Desacople medio de los últimos 5 rodajes: 3,0 %/.test(tr.note) && tr.rows === 6, "tarjeta de potencia a pulso fijo con la tendencia, el desacople medio de los rodajes y la tabla");
}

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1100, height: 900 }, acceptDownloads: true }), page = await context.newPage();   // contexto propio: permite abrir una segunda pestaña
  const errors = [];
  page.on("pageerror", e => errors.push(String(e)));
  page.on("dialog", d => d.accept());   // acepta el aviso "beforeunload" al recargar con una sesión en curso
  await page.goto(URL);
  await page.evaluate(() => localStorage.clear()); await page.reload();
  await page.click("#btnSim");
  check((await text(page, "btnSim")) === "Salir de simulación", "modo simulación activo");
  const solo = (process.argv.find(a => a.startsWith("--solo=")) || "").slice(7);   // node tests/smoke.js --solo=syncBackup: solo ese escenario
  const SCENARIOS = { calibration, sweetspotUp, sweetspotDown, pause1x, recovery, synthetic, planner, planner2, syncBackup, week, shortSession, efficiency };
  try {
    if (solo){ if (!SCENARIOS[solo]) throw new Error("escenario desconocido: " + solo); await page.evaluate(() => { store.set("ftp", 200); }); await page.reload(); await page.click("#btnSim"); await SCENARIOS[solo](page, browser); }
    else {
    await calibration(page);
    await sweetspotUp(page);
    await sweetspotDown(page);
    await pause1x(page);
    await recovery(page);
    const rows = await page.$$eval("#history tbody tr", r => r.length);
    check(rows === 6, "historial con 6 sesiones (" + rows + ")");
    await synthetic(page);
    await planner(page);
    await planner2(page);
    await syncBackup(page, browser);
    await week(page);
    await shortSession(page);
    await efficiency(page);
    }
  } catch(e){ console.log("  ERROR " + e.message); failures++; }
  check(errors.length === 0, "sin errores de JavaScript" + (errors.length ? ": " + errors.join(" | ") : ""));
  await browser.close();
  console.log(failures ? `\n${failures} comprobación(es) fallida(s)` : "\nTodo en orden");
  process.exit(failures ? 1 : 0);
})();
