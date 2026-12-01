# Rodillo ERG

App web personal para entrenar en rodillo inteligente con control ERG, inspirada en la lógica de TrainerRoad pero con reglas explícitas basadas en evidencia en vez de un modelo de IA.

Equipo de referencia: Tacx Neo 2T, banda de pulso Garmin (Bluetooth), Chrome en computador.

## Uso

Abrir `index.html` en Chrome o Edge (escritorio) o Chrome en Android. Web Bluetooth no existe en Safari ni en iOS. Funciona desde `file://` o desde cualquier servidor HTTPS / `localhost`. Para usarla en Android lo más cómodo es publicarla con GitHub Pages (Settings → Pages → rama `main`) y abrir esa dirección en Chrome.

1. Cerrar otras apps que controlen el rodillo (Zwift, Tacx, Garmin Connect).
2. "Conectar rodillo" y "Conectar banda de pulso". Un segundo clic en el mismo botón desconecta. Si se pierde la conexión, la app reintenta durante un minuto.
3. Decir cuántos minutos hay ("Plan de hoy", vale cualquier número, 53 por ejemplo) y pedir una propuesta, o elegir una sesión fija. "Empezar".

Durante la sesión:

- **Intensidad**: los botones −2 % / +2 % (o las flechas ↑ ↓) escalan todos los objetivos de la sesión entre 50 % y 150 %, como en TrainerRoad. El objetivo muestra también el % del FTP y la potencia media del intervalo en curso.
- **Pausa**: botón o barra espaciadora. En pausa el rodillo baja a 60 W como máximo.
- **Saltar intervalo** y **Terminar y enfriar** acortan la sesión; los intervalos no completados salen como "parcial" en el resultado.
- La sesión se guarda cada 10 segundos. Si el navegador se cierra o se recarga, al volver a abrir la app ofrece continuarla, ver su resultado o descartarla.

## Planificador: "tengo 53 minutos"

En la pantalla inicial, "Plan de hoy" pide los minutos disponibles y cómo te sientes, y propone una sesión completa de exactamente esa duración con la explicación de por qué esa y no otra. "Usar esta sesión" la carga y, si el rodillo o la simulación están listos, la empieza. La propuesta queda como una sesión más en la lista ("Plan de hoy: …").

**Con qué decide.** Todo lo que sabe está en el navegador, en "Carga de entrenamiento y objetivo":

- *Carga.* Cada sesión de la app suma su TSS: exacto si había FTP; si no, estimado con el FTP propuesto por la calibración o por esfuerzo (marcado con `*` en el historial). Los entrenamientos fuera de la app se importan desde los archivos de Garmin Connect o Strava ("exportar original": FIT, TCX, ZIP o GZ, varios a la vez; las actividades que ya están en el historial se reconocen por la hora de inicio y no se duplican) o se apuntan a mano con fecha, minutos y esfuerzo. Para una actividad importada sin potencia se estima el IF con el pulso medio dividido por el pulso umbral, si lo indicas, o con la tabla de esfuerzo (sesión-RPE de Foster: esfuerzo 1 → IF 0,45, 4 → 0,65, 7 → 0,85, 10 → 1,05); el esfuerzo que escribas manda sobre el pulso. Con potencia se recalcula siempre con el FTP actual de la app, que es la única fuente de FTP. Con la serie diaria de TSS se calculan fitness (CTL, media exponencial de 42 días), fatiga (ATL, 7 días) y forma (TSB = CTL − ATL del día anterior), el Performance Management Chart de Coggan, y la monotonía y el strain de la última semana según [Foster 1998](https://pubmed.ncbi.nlm.nih.gov/9662690/). Sin historial, "Horas/semana últimamente" sirve de punto de partida (55 TSS por hora); quítalo cuando haya seis semanas de datos.
- *Objetivo.* Subir el FTP, base aeróbica, mantener o preparar un evento con fecha; días por semana; progresión normal (+4 puntos de fitness por semana) o suave (+2). [TrainingPeaks](https://www.trainingpeaks.com/learn/articles/why-ramp-rate-is-an-important-training-metric/) sitúa la subida razonable del CTL entre 3 y 8 puntos por semana, con más riesgo cuanto más alta. Con un evento: las dos últimas semanas son de afinamiento, con el volumen al 70 % y al 50 % y una sola sesión intensa más corta, siguiendo el metaanálisis de [Bosquet et al. 2007](https://pubmed.ncbi.nlm.nih.gov/17762369/) (recortar el volumen un 41-60 % durante unas dos semanas sin tocar la intensidad ni la frecuencia), y el día del evento solo una activación.
- *Semana.* TSS previsto = 7 × fitness + 42 × progresión (lo que hace falta para que el CTL suba esa cantidad), limitado por lo que cabe en tus días y tus minutos habituales (≈ 65 TSS por hora). Sesiones duras por semana: 1 con uno o dos días, 2 con tres o cuatro, 3 con cinco o más si la forma lo permite, y 1 en afinamiento o mantenimiento; el resto va suave, siguiendo el reparto 80/20 de [Seiler](https://pubmed.ncbi.nlm.nih.gov/20861519/).

**Reglas del día**, en este orden, y cada una se muestra en la explicación:

1. Forma por debajo de −30: descanso, o 40 minutos suaves como máximo (el límite habitual del Performance Management Chart).
2. Si dices que estás cansado: sin intensidad (rodaje suave, o recuperación si hay 45 minutos o menos). La sensación manda sobre los números.
3. Sesión dura ya hecha hoy, seis días seguidos entrenando, o monotonía mayor de 2 con cuatro días seguidos: recuperación.
4. Sesión dura solo si se cumple todo: forma ≥ −25, al menos 48 horas desde la última dura, cupo semanal libre y 30 minutos o más. La zona: primero sweet spot; en cuanto el nivel de sweet spot llega a 27 minutos se rota sweet spot → umbral → VO2max (umbral cuando el nivel de sweet spot es de 30 minutos o más y hay 40 minutos; VO2max tras dos sesiones de sweet spot o umbral y con 35 minutos). Base aeróbica: siempre sweet spot. Mantener: alterna sweet spot y umbral. Afinamiento: umbral al 60 % del nivel. Los formatos vienen de [Seiler et al. 2013](https://pubmed.ncbi.nlm.nih.gov/21812820/) (4×8 min a alta intensidad fue el que más mejoró VO2max y potencia umbral) y de los intervalos cortos de Rønnestad; aquí los bloques de VO2max son de 3 a 5 minutos al 115-108 % del FTP con recuperación igual al trabajo.
5. Si no toca intensidad: recuperación si la semana ya superó en un 10 % lo previsto; tempo (78 %) si la forma es ≥ −10, las duras de la semana están hechas y hay 40 minutos; resistencia (65 %) en los demás casos.

**Construcción.** Calentamiento (10-12 min en dos o tres tramos), los bloques que dicta el nivel de la zona, 4-5 min suaves entre bloques (1:1 en VO2max) y 5 min de vuelta a la calma. Si no cabe, calentamiento y vuelta a la calma compactos (8 y 4 min); si tampoco, resistencia. El tiempo sobrante alarga el calentamiento hasta 5 min, la vuelta a la calma hasta 5 min, y lo que quede es un tramo de resistencia al 65 % antes de enfriar. Así 53 minutos sin historial dan: 15 de calentamiento, 3×8 al 88 % con 4 suaves entre medio y 6 de vuelta a la calma.

**Niveles de progresión** (minutos de trabajo que manejas en cada zona; empiezan en sweet spot 24, umbral 16, VO2max 12, tempo 30): suben un escalón al completar la sesión al 100 % de intensidad con esfuerzo 7 o menos; se mantienen con esfuerzo 8; bajan un escalón con esfuerzo 9 o más, o con 8 si no se completó o se bajó la intensidad. Escalones: sweet spot 2×8, 3×8, 3×9, 3×10, 3×12, 2×20, 3×15, 3×20; umbral 2×8, 2×10, 3×8, 3×10, 2×16, 3×12, 2×20; VO2max 4×3, 5×3, 4×4, 5×4, 6×4, 5×5, 6×5; tempo 2×10, 2×15, 2×20, 3×15, 3×20. La regla del FTP del sweet spot se aplica también a las sesiones de sweet spot propuestas (al menos dos bloques y 24 minutos de trabajo).

**Límites.** Es un conjunto de reglas explícitas con umbrales tomados de la literatura y de la práctica habitual, no un modelo validado ni un entrenador: las cifras (−30, 48 horas, +4 por semana, 65 TSS por hora, los escalones) son conservadoras y se pueden discutir. La carga de actividades sin potencia es una estimación. Garmin Connect no tiene API personal: los archivos se importan a mano.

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
- [x] Planificador: sesión a medida del tiempo disponible según carga (CTL/ATL/TSB), semana, objetivo y niveles
- [x] Niveles de progresión por zona (tempo, sweet spot, umbral, VO2max)
- [x] Importar actividades de Garmin Connect y Strava (FIT, TCX, ZIP, GZ) para la carga
- [ ] Modelo de potencia crítica sobre la curva de potencia
- [ ] Tendencia de potencia a pulso fijo y deriva del pulso
- [ ] Más sesiones fijas en la biblioteca e importar .zwo
- [ ] Intervalos cortos (30/15) en el planificador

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

No hay rodillo en CI. `tests/smoke.js` abre la app en Chromium sin ventana, en modo simulación y a 60×, y recorre calibración (con la descarga real del FIT), sweet spot (subiendo y bajando la intensidad, con saltos, pausa y pausa automática), una sesión a velocidad real con un bloqueo del hilo y una pausa, la recuperación de una sesión interrumpida, comprobaciones unitarias (muestras sintéticas con huecos, ráfagas y datos ausentes; parsers Bluetooth; regla de calibración) y el planificador (reglas del día con estados sintéticos, duración exacta para 10-240 minutos en todas las zonas, modelo de carga, niveles, una sesión de 53 minutos de principio a fin e importación de FIT, TCX, ZIP y GZ con duplicados), verificando los FTP propuestos, los textos y las exportaciones. El FIT se valida con un lector propio independiente del codificador (cabecera, CRC, tipos base, mensajes, vueltas, eventos de pausa). Tarda unos cuatro minutos:

```bash
npm i -g playwright && npx playwright install chromium
node tests/smoke.js
```
