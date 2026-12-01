# Rodillo ERG — contexto para Claude

App personal de Vicente para entrenar en un Tacx Neo 2T. Interfaz y comentarios en español.

## Arquitectura

- Un solo archivo, `index.html`: HTML, CSS y JS sin dependencias ni build. Mantenerlo así mientras sea manejable; si se divide, que siga abriendo con doble clic (sin bundler obligatorio).
- Estado persistente en `localStorage` con prefijo `rodillo.` (ftp, startW, stepW, wk, history, run, plan, goal, levels, ext, minutes). `run` es la copia de seguridad de la sesión en curso: se escribe cada 10 s desde `second()`, se borra en `finish()` y `checkSaved()` la ofrece al cargar (continuar, ver resultado o descartar).
- Sesiones: `WK` son las fijas; `wkList()` antepone la propuesta del planificador (`cfg.plan`, id `plan`). `buildWorkout("plan")` copia `cfg.plan.wk` y recalcula `w` desde `p` (fracción del FTP) con el FTP actual. Tipos de intervalo: warm, work (bloques de calidad: solo ellos cuentan para la regla del FTP y los niveles; `scaleMin/scaleMax` cuentan work y step), rest, step, cool y base (rodaje/resistencia de relleno). El bloque de la sesión fija "Resistencia 45 min" es work por herencia.
- Bucle `tick()` cada 250 ms; `second(ts)` registra una muestra por segundo de sesión con el instante que representa (las muestras recuperadas tras un bloqueo breve se reparten hacia atrás desde `Date.now()`). Si pasan más de 8 s reales entre ticks (pestaña congelada, equipo suspendido), la sesión se pausa sola en vez de fabricar muestras. Lo que cambia la pantalla fuera del tick (saltar, cambiar sesión, intensidad) llama a `render()` para no esperar al siguiente tick.
- Potencia normalizada, IF y TSS se calculan sobre las muestras con dato de potencia (misma base que la media); los huecos por corte Bluetooth no cuentan como 0 W. Decimales con coma (`dec()`).
- Intensidad: `run.scale` (0,5-1,5, pasos de 0,02) multiplica todos los objetivos vía `targetOf(iv)`. Las muestras guardan en `w` el objetivo ya escalado; `scaleMin`/`scaleMax` se registran solo en intervalos `work` y `step`, y la regla del sweet spot los usa.

## Planificador

- Carga: `loadEntries()` une el historial (con `tss`, `est`, `hard`, `zone`, `work`, `full` guardados por `saveHistory()`) y las actividades externas (`ext`, importadas o a mano; su TSS se recalcula al leer con `entryLoad()`: NP/FTP actual > esfuerzo escrito > TSS del archivo > pulso/umbral por zonas (`hrToPower`) > 0,65; la dureza sale de los histogramas `aboveW`/`aboveHr` guardados al importar, con el FTP y el pulso umbral actuales). `trainingState()` calcula CTL/ATL/TSB día a día (42 y 7 días, TSB con los valores del día anterior), semana en curso (lunes a domingo), sesiones duras, días seguidos, monotonía de Foster, fase (`phaseOf`: build, base, maintain, taper1, taper2, eve, race, after, post) y objetivo semanal (`weekTarget`: mínimo 100, tope por minutos semanales habituales y nunca por debajo de 7 × CTL). Un día con menos de 20 TSS no cuenta como entrenado. `dataChanged()` rehace la propuesta del día cuando cambian carga u objetivo.
- `decideSession(st, minutes, feel)` es determinista (solo depende del estado, de `levels` y de `goal.aim`) y devuelve `{ zone, why[], cap?, short? }`; `pickHardZone()` elige la zona dura (rotación sweet spot → umbral → VO2max por `levels` y `hardZones`, que solo lista sesiones estructuradas). Una sesión cuenta como dura con trabajo real (`isHard` y `realWork` en `summarize`); `isCalib(wk)` reconoce la calibración por id o zona. `buildPlan(zone, minutes)` construye intervalos para exactamente esos minutos (salvo recuperación, 45 máx.) con las tablas de `ZONES` y el nivel; el sobrante va a calentamiento (+5), vuelta a la calma (+5) y un tramo "base". `proposePlan()` guarda `cfg.plan`; `updateLevels()` mueve `levels` tras responder el esfuerzo (idempotente vía `levelBase`).
- Importación: `decodeFit()` (lector FIT general: cabeceras comprimidas, campos de desarrollador, big endian), `fitActivities()`, `tcxActivities()`, `unzip()` y `inflate()` (DecompressionStream), `addExternal()` desduplica por hora de inicio (±120 s) contra historial y `ext`.
- Toda regla nueva del planificador va con su caso en `tests/smoke.js` (escenario `planner`) y su párrafo en el README, con la fuente.

## Exportación

- `sampleTimes()` da el instante real de cada muestra, forzado a ser estrictamente creciente (dos muestras seguidas pueden caer en el mismo segundo por el reparto del tick). TCX, FIT y CSV lo usan; un hueco ≥ 3 s entre muestras se trata como pausa. Convención Garmin: cada record cierra su segundo, y el inicio de un tramo (evento de inicio, `start_time` de lap y session, `StartTime` del TCX) va un segundo antes de su primer record, de modo que `start_time + total_elapsed_time == timestamp`.
- `fit()` es un codificador FIT 1.0 propio, sin dependencias: `def()` escribe un mensaje de definición y `msg()` los datos en el mismo orden; los valores `null` se escriben como el valor inválido del tipo. Mensajes: file_id (actividad, fabricante 255 "development"), file_creator, event (temporizador 0 inicio / 4 parada, también alrededor de cada pausa), record por segundo (pulso, cadencia, potencia), lap por intervalo (medias, intensidad según el tipo de intervalo, trigger tiempo o fin de sesión), session (ciclismo 2, indoor 6, NP, TSS ×10, IF ×1000, threshold_power) y activity. CRC-16 de tabla en `crc16()`.
- Si se toca `fit()`, verificar con el SDK oficial (`npm i @garmin/fitsdk`, `Decoder.checkIntegrity()` y `read({includeUnknownData:true})`: un campo con clave numérica es un número de campo equivocado) o con `fitdecode` en Python, además de `tests/smoke.js`, que trae un lector FIT propio.

## Bluetooth

- Rodillo: FTMS `0x1826`. Datos en Indoor Bike Data `0x2AD2`; control en `0x2AD9` (0x00 pedir control, 0x07 iniciar, 0x05 + int16 LE potencia objetivo). Las respuestas del punto de control (0x80, op, código) pasan por `onControlResponse()`: si rechaza 0x00 o 0x05 se avisa en la cabecera ("sin control").
- Respaldo Tacx FE-C sobre BLE: servicio `6e40fec1-…`, notificaciones en `fec2`, escritura en `fec3`; página ANT+ 0x31 para potencia objetivo (unidades de 0,25 W), página 0x19 para datos.
- Pulso: `0x180D` / `0x2A37`, decodificado en `parseHr()`: bits 1-2 de las banderas = estado de contacto (2 = sin contacto) y 0 ppm no son dato. La cadencia caduca junto con la potencia (4 s sin datos del rodillo) y al soltarlo.
- `write()` elige escritura sin respuesta solo si la característica no admite la escritura con respuesta. Un rechazo del punto de control (0x00 o 0x05) repone el aviso "sin control" en cada respuesta, y `setupTrainer()` respeta ese estado al terminar. `bt.busy[which]` evita dos bucles de reconexión en paralelo.
- Todas las escrituras GATT pasan por `enqueue()` para no solaparse. Devuelve la promesa de esa escritura (puede rechazar; quien no la espera debe añadir `.catch`), la cola en sí nunca se rompe. `writeTarget()` descarta la escritura si la característica cambió antes de que le toque (reconexión).
- Conexión: `watchLoss()` registra el `gattserverdisconnected` y reintenta hasta ~1 min con esperas crecientes; `drop()` suelta el dispositivo (segundo clic en el botón, fallo o agotados los reintentos) y quita el listener para que no reintente.
- El respaldo Tacx y la reconexión no se han probado con equipo real.

## Pruebas

No hay rodillo en CI. `node tests/smoke.js` (Playwright + Chromium, ~6 min) abre `index.html#x60` en modo simulación y comprueba calibración (con descarga real del FIT), sweet spot con intensidad arriba y abajo, saltos, pausa y pausa automática, exportaciones (FIT con lector propio que valida tipos base, TCX, CSV), una sesión a velocidad real con un bloqueo del hilo y una pausa (cambia el hash a `#x1`), la recuperación de sesión, pruebas unitarias vía `page.evaluate` (muestras sintéticas en `lastRun`, `parseHr`, `onBikeData`, `onControlResponse`, `summarize` de calibración) y el planificador (escenarios `planner` y `planner2`: reglas con estados sintéticos, construcción exacta, modelo de carga, niveles, sesión de 53 min, importación FIT/TCX/ZIP/GZ con `makeFit`/`makeZip`, calibración sin FTP, sesión abandonada). Correrla tras cualquier cambio en la lógica de sesión o de resultados; si se añade una regla, añadir su caso ahí. Para probar algo a mano: modo simulación y `#x60` en la URL, completar la calibración respondiendo el esfuerzo y revisar `summaryText()`.

## Reglas de entrenamiento

- Toda regla de ajuste (FTP, niveles, carga) debe ser explícita, conservadora y explicarse al usuario en la pantalla de resultados (`out.why`) y en el resumen copiable.
- Justificar los cambios de lógica con literatura; no presentar la app como validada ni como reemplazo de un entrenador.
- Usar una sola fuente de potencia (el rodillo) para el FTP.
- Solo se propone mover el FTP con evidencia en ese sentido: cumplimiento a intensidad completa más esfuerzo percibido. Una sesión incompleta o con intensidad reducida no baja el FTP por sí sola (hace falta esfuerzo ≥ 8). Los detalles están en el README.
