# Rodillo ERG — contexto para Claude

App personal de Vicente para entrenar en un Tacx Neo 2T. Interfaz y comentarios en español.

## Arquitectura

- Un solo archivo, `index.html`: HTML, CSS y JS sin dependencias ni build. Mantenerlo así mientras sea manejable; si se divide, que siga abriendo con doble clic (sin bundler obligatorio).
- Estado persistente en `localStorage` con prefijo `rodillo.` (ftp, startW, stepW, wk, history).
- Bucle `tick()` cada 250 ms; `second()` registra una muestra por segundo de sesión.

## Bluetooth

- Rodillo: FTMS `0x1826`. Datos en Indoor Bike Data `0x2AD2`; control en `0x2AD9` (0x00 pedir control, 0x07 iniciar, 0x05 + int16 LE potencia objetivo).
- Respaldo Tacx FE-C sobre BLE: servicio `6e40fec1-…`, notificaciones en `fec2`, escritura en `fec3`; página ANT+ 0x31 para potencia objetivo (unidades de 0,25 W), página 0x19 para datos.
- Pulso: `0x180D` / `0x2A37`.
- Todas las escrituras GATT pasan por `enqueue()` para no solaparse.
- El respaldo Tacx y la reconexión no se han probado con equipo real.

## Pruebas

No hay rodillo en CI. Probar con el modo simulación y `#x60` en la URL (60× más rápido) usando un navegador headless: completar la calibración respondiendo el esfuerzo y revisar `summaryText()`.

## Reglas de entrenamiento

- Toda regla de ajuste (FTP, niveles, carga) debe ser explícita, conservadora y explicarse al usuario en la pantalla de resultados.
- Justificar los cambios de lógica con literatura; no presentar la app como validada ni como reemplazo de un entrenador.
- Usar una sola fuente de potencia (el rodillo) para el FTP.
