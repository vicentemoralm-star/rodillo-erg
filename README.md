# Rodillo ERG

App web personal para entrenar en rodillo inteligente con control ERG, inspirada en la lógica de TrainerRoad pero con reglas explícitas basadas en evidencia en vez de un modelo de IA.

Equipo de referencia: Tacx Neo 2T, banda de pulso Garmin (Bluetooth), Chrome en computador.

## Uso

Abrir `index.html` en Chrome o Edge (escritorio) o Chrome en Android. Web Bluetooth no existe en Safari ni en iOS. Funciona desde `file://` o desde cualquier servidor HTTPS / `localhost`. Para usarla en Android lo más cómodo es publicarla con GitHub Pages (Settings → Pages → rama `main`) y abrir esa dirección en Chrome.

1. Cerrar otras apps que controlen el rodillo (Zwift, Tacx, Garmin Connect).
2. "Conectar rodillo" y "Conectar banda de pulso". Un segundo clic en el mismo botón desconecta. Si se pierde la conexión, la app reintenta durante un minuto.
3. Elegir sesión y "Empezar".

Durante la sesión:

- **Intensidad**: los botones −2 % / +2 % (o las flechas ↑ ↓) escalan todos los objetivos de la sesión entre 50 % y 150 %, como en TrainerRoad. El objetivo muestra también el % del FTP y la potencia media del intervalo en curso.
- **Pausa**: botón o barra espaciadora. En pausa el rodillo baja a 60 W como máximo.
- **Saltar intervalo** y **Terminar y enfriar** acortan la sesión; los intervalos no completados salen como "parcial" en el resultado.
- La sesión se guarda cada 10 segundos. Si el navegador se cierra o se recarga, al volver a abrir la app ofrece continuarla, ver su resultado o descartarla.

## Exportar la sesión

Al terminar, la pantalla de resultados ofrece:

- **FIT** (Garmin, Strava): el formato nativo de Garmin. Lleva un registro por segundo con potencia, pulso y cadencia, una vuelta por intervalo con sus medias, los eventos de inicio, pausa y fin, y el resumen de la sesión (potencia media y máxima, normalizada, IF, TSS, FTP usado, calorías). Va marcado como ciclismo indoor (sport `cycling`, sub_sport `indoor_cycling`, el mismo subtipo que usan los Garmin para la bici indoor). Garmin Connect debería mostrarla como ciclismo indoor y Strava como salida en bici con la etiqueta indoor, sin mapa ni segmentos; Strava reserva el tipo "Virtual Ride" a lo que llega como `virtual_activity` desde plataformas asociadas (Zwift y similares), así que si prefieres ese tipo cámbialo a mano en Strava. Falta comprobarlo con una subida real: hasta ahora el archivo se ha validado con el SDK oficial de Garmin y con `fitdecode`.
- **TCX**: la misma serie por segundo en XML (Training Center XML, también de Garmin), con una vuelta por intervalo y su potencia media y máxima, pero sin NP, IF, TSS ni FTP; por si algún servicio no acepta FIT. Sin dato de potencia escribe 0 W (el formato no tiene valor "ausente").
- **CSV**: una fila por segundo con su instante real, para analizar en una hoja de cálculo o con Claude.
- **Copiar resumen**: texto con el resultado, el FTP propuesto y el motivo, y la tabla por intervalos.

Para subirla a Garmin Connect: entrar en connect.garmin.com/modern/import-data desde un navegador de escritorio (la app del móvil no importa archivos y el navegador del teléfono suele no dejar elegir archivos `.fit`) y elegir el `.fit`. Si Garmin Connect está enlazado con Strava, la actividad pasa sola a Strava. No hay subida automática: la API de Garmin exige su programa de socios y un servidor, y esta app es un solo archivo sin servidor.

Según los reportes de usuarios en los foros de Garmin, Garmin Connect no calcula carga de entrenamiento ni Training Effect para archivos importados de terceros (solo para sus dispositivos y para integraciones como la de Zwift): la actividad aparece con todos sus datos, pero no suma al estado de entrenamiento. Existe el truco de cambiar el fabricante del archivo a Garmin con una herramienta externa; la app no lo hace porque haría pasar el archivo por grabado con un dispositivo Garmin.

Las pausas se conservan: el tiempo de temporizador cuenta solo los segundos de sesión (sin las pausas, se pedalee o no) y el tiempo transcurrido incluye las pausas. Cada muestra lleva el instante que representa, también las que se recuperan tras un bloqueo breve del navegador. Si el navegador detiene el reloj de la página más de 8 segundos (pestaña congelada en Android, equipo suspendido, pestaña oculta más de cinco minutos en Chrome), la sesión queda en pausa en vez de inventar datos, y hay que pulsar Continuar.

"Modo simulación" genera datos falsos para probar sin equipos. Con `#x60` en la URL la simulación corre 60 veces más rápido.

## Estado

- [x] Control ERG por FTMS (servicio 0x1826), con respaldo por protocolo Tacx FE-C sobre BLE
- [x] Pulso por servicio estándar 0x180D
- [x] Sesiones: calibración suave, resistencia 45 min, sweet spot 3×8
- [x] FTP provisorio desde la calibración y ajuste ±2% tras sweet spot
- [x] Intensidad ajustable durante la sesión, y la regla del FTP la tiene en cuenta
- [x] Recuperación de una sesión interrumpida (continuar, ver resultado o descartar)
- [x] Desconexión manual y reconexión automática con aviso si el rodillo no acepta órdenes
- [x] Exportar FIT (Garmin Connect, Strava; con pausas y una vuelta por intervalo), TCX (una vuelta por intervalo), CSV por segundo y resumen de texto
- [x] Prueba automática en simulación (`tests/smoke.js`)
- [ ] Probar con el Neo 2T real (hasta ahora solo simulación)
- [ ] Niveles de progresión por zona (resistencia, tempo, sweet spot, umbral, VO2max)
- [ ] Modelo de potencia crítica sobre la curva de potencia
- [ ] Tendencia de potencia a pulso fijo y deriva del pulso
- [ ] Plan semanal que se adapta con reglas
- [ ] Más sesiones en la biblioteca e importar .zwo

## Lógica de estimación del FTP

1. **Ancla.** Calibración suave (escalones de 3 min, se detiene al marcar esfuerzo 7/10): FTP provisorio = escalón más alto completado con esfuerzo ≤ 6. Más adelante: potencia crítica (P = CP + W'/t) con esfuerzos máximos de 3 a 20 min, o test de rampa (≈75% del mejor minuto).
2. **Tendencia.** Potencia a pulso fijo y deriva del pulso en tramos estables, sobre varias sesiones.
3. **Corrección.** Tras el sweet spot 3×8, con el esfuerzo de la sesión completa (1-10):
   - Tres bloques completos al 100 % o más y esfuerzo ≤ 6: sube 2 %. Esfuerzo ≥ 9: baja 2 %. Entre medio: se mantiene.
   - Tres bloques completos pero bajando la intensidad: se mantiene (baja 2 % solo si además el esfuerzo fue ≥ 8).
   - Bloques incompletos: baja 2 % solo si el esfuerzo fue ≥ 8; si no, se mantiene y se sugiere repetir. Una sesión cortada por falta de tiempo o una interrupción no es evidencia de que el FTP esté mal.

El FTP se trata como un rango, no como un número exacto: cualquier método tiene 3-5% de error. La app propone y explica el cambio; el usuario decide si lo acepta.

Métricas descriptivas (no son reglas): potencia normalizada, factor de intensidad (IF = NP / FTP) y TSS (= horas × IF² × 100), métricas de Coggan; véase Allen y Coggan, *Training and Racing with a Power Meter* (VeloPress). La potencia normalizada se calcula siempre que la sesión dure al menos un minuto, sobre las muestras con dato de potencia (un corte Bluetooth no cuenta como 0 W, igual que en la media); IF y TSS solo si había FTP definido al empezar.

## Pruebas

No hay rodillo en CI. `tests/smoke.js` abre la app en Chromium sin ventana, en modo simulación y a 60×, y recorre calibración (con la descarga real del FIT), sweet spot (subiendo y bajando la intensidad, con saltos, pausa y pausa automática), una sesión a velocidad real con un bloqueo del hilo y una pausa, la recuperación de una sesión interrumpida y comprobaciones unitarias (muestras sintéticas con huecos, ráfagas y datos ausentes; parsers Bluetooth; regla de calibración), verificando los FTP propuestos, los textos y las exportaciones. El FIT se valida con un lector propio independiente del codificador (cabecera, CRC, tipos base, mensajes, vueltas, eventos de pausa). Tarda unos tres minutos:

```bash
npm i -g playwright && npx playwright install chromium
node tests/smoke.js
```
