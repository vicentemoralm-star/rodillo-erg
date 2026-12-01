# Rodillo ERG — contexto para Claude

App personal de Vicente para entrenar en un Tacx Neo 2T. Interfaz y comentarios en español.

## Arquitectura

- Un solo archivo, `index.html`: HTML, CSS y JS sin dependencias ni build. Mantenerlo así mientras sea manejable; si se divide, que siga abriendo con doble clic (sin bundler obligatorio).
- Estado persistente en `localStorage` con prefijo `rodillo.` (ftp, startW, stepW, wk, history, run). `run` es la copia de seguridad de la sesión en curso: se escribe cada 10 s desde `second()`, se borra en `finish()` y `checkSaved()` la ofrece al cargar (continuar, ver resultado o descartar).
- Bucle `tick()` cada 250 ms; `second()` registra una muestra por segundo de sesión. Lo que cambia la pantalla fuera del tick (saltar, cambiar sesión, intensidad) llama a `render()` para no esperar al siguiente tick.
- Intensidad: `run.scale` (0,5-1,5, pasos de 0,02) multiplica todos los objetivos vía `targetOf(iv)`. Las muestras guardan en `w` el objetivo ya escalado; `scaleMin`/`scaleMax` se registran solo en intervalos `work` y `step`, y la regla del sweet spot los usa.

## Bluetooth

- Rodillo: FTMS `0x1826`. Datos en Indoor Bike Data `0x2AD2`; control en `0x2AD9` (0x00 pedir control, 0x07 iniciar, 0x05 + int16 LE potencia objetivo). Las respuestas del punto de control (0x80, op, código) pasan por `onControlResponse()`: si rechaza 0x00 o 0x05 se avisa en la cabecera ("sin control").
- Respaldo Tacx FE-C sobre BLE: servicio `6e40fec1-…`, notificaciones en `fec2`, escritura en `fec3`; página ANT+ 0x31 para potencia objetivo (unidades de 0,25 W), página 0x19 para datos.
- Pulso: `0x180D` / `0x2A37`.
- Todas las escrituras GATT pasan por `enqueue()` para no solaparse. Devuelve la promesa de esa escritura (puede rechazar; quien no la espera debe añadir `.catch`), la cola en sí nunca se rompe. `writeTarget()` descarta la escritura si la característica cambió antes de que le toque (reconexión).
- Conexión: `watchLoss()` registra el `gattserverdisconnected` y reintenta hasta ~1 min con esperas crecientes; `drop()` suelta el dispositivo (segundo clic en el botón, fallo o agotados los reintentos) y quita el listener para que no reintente.
- El respaldo Tacx y la reconexión no se han probado con equipo real.

## Pruebas

No hay rodillo en CI. `node tests/smoke.js` (Playwright + Chromium, ~2 min) abre `index.html#x60` en modo simulación y comprueba calibración, sweet spot con intensidad arriba y abajo, saltos, pausa, exportaciones y la recuperación de sesión. Correrla tras cualquier cambio en la lógica de sesión o de resultados; si se añade una regla, añadir su caso ahí. Para probar algo a mano: modo simulación y `#x60` en la URL, completar la calibración respondiendo el esfuerzo y revisar `summaryText()`.

## Reglas de entrenamiento

- Toda regla de ajuste (FTP, niveles, carga) debe ser explícita, conservadora y explicarse al usuario en la pantalla de resultados (`out.why`) y en el resumen copiable.
- Justificar los cambios de lógica con literatura; no presentar la app como validada ni como reemplazo de un entrenador.
- Usar una sola fuente de potencia (el rodillo) para el FTP.
- Solo se propone mover el FTP con evidencia en ese sentido: cumplimiento a intensidad completa más esfuerzo percibido. Una sesión incompleta o con intensidad reducida no baja el FTP por sí sola (hace falta esfuerzo ≥ 8). Los detalles están en el README.
