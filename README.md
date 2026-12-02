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

En la pantalla inicial, "Plan de hoy" pide los minutos disponibles y cómo te sientes, y propone una sesión completa de esa duración (la recuperación se limita a 45 minutos y la calibración tiene la suya) con la explicación de por qué esa y no otra. "Usar esta sesión" la carga y, si el rodillo o la simulación están listos, la empieza. La propuesta queda como una sesión más en la lista ("Plan de hoy: …").

**Con qué decide.** Todo lo que sabe está en el navegador, en "Carga de entrenamiento y objetivo":

- *Carga.* Cada sesión de la app suma su TSS: exacto si había FTP; si no, estimado con el FTP propuesto por la calibración o por esfuerzo (marcado con `*` en el historial). Los entrenamientos fuera de la app se importan desde los archivos de Garmin Connect o Strava ("exportar original": FIT, TCX, ZIP o GZ, varios a la vez; dentro de un ZIP se toman los FIT y TCX y se avisa de los que fallen; las actividades que ya están en el historial se reconocen por la hora de inicio y no se duplican; una fecha futura se rechaza) o se apuntan a mano con fecha, minutos (5-600) y esfuerzo. El orden de preferencia para la carga de una actividad importada: potencia normalizada con el FTP actual de la app (la única fuente de FTP); si no, el esfuerzo que escribas; si no, el TSS que traiga el archivo (un Garmin con FTP configurado); si no, el pulso medio como fracción del pulso umbral, si lo indicas, convertida a fracción del FTP por los límites de zonas de Allen y Coggan (al 68 % del pulso umbral se rueda al 55 % del FTP; al 83 %, al 75 %; al 94 %, al 90 %); y en último caso la tabla de esfuerzo (sesión-RPE de Foster: esfuerzo 1 → IF 0,45, 4 → 0,65, 7 → 0,85, 10 → 1,05) con 0,65 por defecto. Una actividad cuenta como dura si su IF llega a 0,85, si pasó 15 minutos o más por encima del 85 % del FTP (así una sesión de intervalos hecha en otra app cuenta aunque su IF global sea bajo; sin potencia, por encima del 92 % del pulso umbral), si suma 150 TSS o si el esfuerzo fue 7 o más. Al importar se guarda cuántos segundos pasó la actividad por encima de cada tramo de 10 W y de 5 ppm, así que la dureza también se recalcula con el FTP y el pulso umbral actuales. Con la serie diaria de TSS se calculan fitness (CTL, media exponencial de 42 días), fatiga (ATL, 7 días) y forma (TSB = CTL − ATL del día anterior), el Performance Management Chart de Coggan, y la monotonía de la última semana (media de la carga diaria dividida por su desviación) según [Foster 1998](https://pubmed.ncbi.nlm.nih.gov/9662690/). El modelo no parte de cero: con pocas semanas de datos la forma saldría muy negativa y nunca tocaría intensidad, así que se asume que antes entrenabas al ritmo medio de tus primeros 42 días de datos (como mínimo dos semanas, para que una sesión suelta no se tome por ritmo), o al que indiques en "Horas/semana últimamente" (55 TSS por hora).
- *Objetivo.* Subir el FTP, base aeróbica, mantener o preparar un evento con fecha; días por semana; progresión normal (+4 puntos de fitness por semana) o suave (+2). [TrainingPeaks](https://www.trainingpeaks.com/learn/articles/why-ramp-rate-is-an-important-training-metric/) sitúa la subida razonable del CTL entre 3 y 8 puntos por semana, con más riesgo cuanto más alta. Con un evento: las dos últimas semanas son de afinamiento, con el volumen al 70 % y al 50 % y una sola sesión intensa más corta, siguiendo el metaanálisis de [Bosquet et al. 2007](https://pubmed.ncbi.nlm.nih.gov/17762369/) (recortar el volumen un 41-60 % durante unas dos semanas sin tocar la intensidad ni la frecuencia); los tres días anteriores y el del evento, solo activación corta; la semana siguiente, recuperación sin intensidad; pasada esa semana la app pide actualizar el objetivo.
- *Semana.* TSS previsto = 7 × fitness + 42 × progresión (lo que hace falta para que el CTL suba esa cantidad), con un mínimo de 100 y limitado por lo que cabe en tus minutos semanales (los días marcados × los minutos del Plan de hoy, o la media real de las últimas semanas si es mayor, a ≈ 65 TSS por hora), pero nunca por debajo de mantener la fitness que ya tienes (7 × CTL). Sesiones duras por semana: 1 con uno o dos días, 2 en los demás casos (3 solo con seis o más días, forma ≥ −10 y fase de construcción), 1 en afinamiento o mantenimiento y ninguna la semana después de un evento. Con tres o cuatro días por semana eso significa que la mitad de las sesiones son intensas, más una de tempo cuando las duras ya están hechas: una distribución piramidal, la habitual en aficionados con poco tiempo; el reparto 80/20 de sesiones que [Seiler](https://pubmed.ncbi.nlm.nih.gov/20861519/) describe en deportistas de resistencia solo se aproxima con cinco o más días. Cuando la semana ya supera en un 10 % lo previsto tampoco se propone intensidad.

**Reglas del día**, en este orden, y cada una se muestra en la explicación:

1. Forma por debajo de −30: descanso, o 40 minutos suaves como máximo (el límite habitual del Performance Management Chart).
2. Si dices que estás cansado: sin intensidad (rodaje suave, o recuperación si hay 45 minutos o menos). La sensación manda sobre los números.
3. Sesión dura ya hecha hoy, seis días seguidos entrenando, o monotonía mayor de 2 con cuatro días seguidos: recuperación.
4. Sesión dura solo si se cumple todo: forma ≥ −25, un día entero sin intensidad desde la última dura (la última fue antes de ayer o antes; cuentan también las importadas y la calibración), cupo semanal libre, semana no cumplida y 32 minutos o más (lo que necesita un 2×8 con calentamiento y vuelta a la calma compactos). La zona: primero sweet spot; umbral cuando el nivel de sweet spot es de 30 minutos o más, la última dura fue sweet spot y hay 40 minutos; VO2max solo después de haber hecho umbral, tras dos sesiones de sweet spot o umbral y con 35 minutos: la rotación es sweet spot → umbral → VO2max y en ella solo cuentan esas tres zonas hechas en la app (ni tempo, ni importadas, ni calibración). Base aeróbica: siempre sweet spot. Mantener: alterna sweet spot y umbral. Afinamiento: umbral al 60 % del nivel, nunca por debajo del primer escalón (2×8). Los bloques de VO2max son de 3 a 8 minutos por encima del FTP (3 min al 115 %, 4 al 112 %, 6 al 106 %, 5 al 108 %, 8 al 105 %) con recuperación igual al trabajo hasta 4 min, siguiendo la práctica habitual de intervalos largos; el tope de la progresión es el 4×8 que en [Seiler et al. 2013](https://pubmed.ncbi.nlm.nih.gov/21812820/) mejoró más el VO2max y la potencia umbral que el 4×4 más intenso o el 4×16. Los intervalos cortos (30/15) de Rønnestad están pendientes.
5. Si no toca intensidad: recuperación si la semana ya superó en un 10 % lo previsto; tempo (78 %) si la forma es ≥ −10, las duras de la semana están hechas, ayer no hubo carga, hay 40 minutos y no es afinamiento; resistencia (65 %) en los demás casos, y con forma entre −25 y −30 como mucho 90 minutos.

**Construcción.** Calentamiento (10-12 min en dos o tres tramos), los bloques que dicta el nivel de la zona, 3-5 min suaves entre bloques (3 en tempo, 4 en sweet spot, 5 en umbral, igual al trabajo hasta 4 en VO2max) y 5 min de vuelta a la calma. Si no cabe, calentamiento y vuelta a la calma compactos (8 y 4 min); si tampoco, resistencia. El tiempo sobrante alarga el calentamiento hasta 5 min, la vuelta a la calma hasta 5 min, y lo que quede es un tramo de resistencia al 65 % antes de enfriar (si son menos de 3 min, van al calentamiento). La explicación muestra los vatios con el FTP actual y la carga estimada de la sesión, y avisa si supera en más de 30 TSS lo que queda previsto en la semana; si cambias el FTP, el objetivo o la carga, la propuesta del día se rehace. Así 53 minutos sin historial dan: 15 de calentamiento, 3×8 al 88 % con 4 suaves entre medio y 6 de vuelta a la calma.

**Niveles de progresión** (minutos de trabajo que manejas en cada zona; empiezan en sweet spot 24, umbral 16, VO2max 12, tempo 30): suben un escalón al completar la sesión al 100 % de intensidad con esfuerzo 7 o menos; se mantienen con esfuerzo 8; bajan un escalón con esfuerzo 9 o más, o con 8 si no se completó o se bajó la intensidad. Si la sesión propuesta era más corta que el nivel (por falta de tiempo), la bajada parte del nivel y nunca deja más trabajo del que no se completó. Escalones: sweet spot 2×8, 3×8, 3×9, 3×10, 3×12, 2×20, 3×15, 3×20; umbral 2×8, 2×10, 3×8, 3×10, 2×16, 3×12, 2×20; VO2max 4×3, 5×3, 4×4, 5×4, 4×6, 5×5, 4×8; tempo 2×10, 2×15, 2×20, 3×15, 3×20. La regla del FTP del sweet spot se aplica también a las sesiones de sweet spot propuestas comparables al 3×8 (24-30 minutos de trabajo y hasta 15 minutos de relleno); una más larga solo puede subir el FTP, porque sentirla dura es lo normal y no indica que el FTP esté alto.

Una sesión intensa de la app cuenta como dura solo si hizo trabajo de verdad (al menos 8 minutos sumados en bloques de calidad, o un escalón completo en la calibración): abandonarla en el calentamiento no consume el cupo semanal ni bloquea el día siguiente. Un día con menos de 20 TSS (una recuperación) no cuenta como día entrenado, así que rompe la racha de días seguidos; la regla de monotonía exige además cuatro días con al menos 30 TSS en la última semana. Sin FTP, la propuesta es la calibración suave.

**Esta semana.** En la tarjeta de carga, "Esta semana" reparte las sesiones por días: marca tus días de entrenamiento (L a D) y la app decide cada día que queda, uno tras otro, con las mismas reglas que "Plan de hoy" y con el estado que resultaría de hacer lo propuesto los días anteriores (con los minutos del Plan de hoy por sesión). Los días pasados muestran lo hecho. Es orientativo: se recalcula cada día con lo que hagas, y los niveles no se simulan.

**Formatos.** Dentro de la rotación, el slot de umbral alterna umbral estable y over-unders (bloques de 9 a 15 minutos alternando 2 min al 95 % y 1 min al 105 % del FTP, con 5 min suaves entre bloques; solo tras haber completado un 2×10 estable), y el slot de VO2max alterna bloques largos y series 30/15 (series de 13 repeticiones de 30 s al 118 % y 15 s al 50 %, con 3 min entre series). Los over-unders son el formato de umbral clásico de la práctica de Allen y Coggan, sin ensayo propio; las series 30/15 vienen de [Rønnestad et al.](https://e-space.mmu.ac.uk/630338/1/Ronnestad%202021%20-%20Superior%20Physiological%20Adaptations%20After%20a%20Microcycle%20of%20Short%20Intervals%20Versus%20Long%20Intervals%20in%20Cyclists.pdf), que en ciclistas entrenados encontraron más mejora de VO2max y rendimiento con 3 × 13 × 30/15 que con intervalos largos a igual esfuerzo. Las dos variantes necesitan 40 minutos. Niveles: over-under empieza en 18 min de trabajo (escalones 2×9, 3×9, 2×15, 3×12, 3×15, bloques × minutos) y 30/15 en 13 (2×13, 3×13, 3×15, 4×13, series × repeticiones; el trabajo son las repeticiones × 0,5 min). En el rodillo cada repetición de 30 y 15 s es un intervalo, con su pitido, y en el FIT una vuelta.

**Potencia a pulso fijo.** Con banda de pulso, cada sesión con al menos 15 minutos estables (bloques de trabajo o rodaje de 8 minutos o más, saltando sus 3 primeros minutos) guarda su eficiencia aeróbica: potencia normalizada dividida por el pulso medio, en vatios por pulsación, el Efficiency Factor de [Friel](https://trainingpeaks.com/blog/efficiency-factor-and-decoupling). A igual pulso, más vatios es más forma, y se compara entre sesiones de la misma zona porque van a la misma intensidad. Con 20 minutos estables se calcula además el desacople pulso/potencia (la caída de esa eficiencia entre la primera y la segunda mitad): por debajo del 5 % la resistencia aeróbica es sólida, según [Friel](https://www.trainingpeaks.com/learn/articles/aerobic-endurance-and-decoupling/). La tarjeta "Potencia a pulso fijo" muestra la tabla, la tendencia por zona (recta sobre las últimas 8 semanas, con al menos 4 sesiones y 3 semanas) y el desacople medio. Una subida del 5 % o más aparece en la propuesta del día como apoyo para probar un FTP más alto, pero no lo mueve: eso sigue dependiendo del sweet spot completo con esfuerzo bajo, porque el pulso también cambia con el calor, la cafeína, la hidratación o el cansancio.

**Límites.** Es un conjunto de reglas explícitas con umbrales tomados de la literatura y de la práctica habitual, no un modelo validado ni un entrenador: las cifras (−30, un día entre sesiones duras, +4 por semana, 65 TSS por hora, los escalones) son conservadoras y se pueden discutir. La carga de actividades sin potencia es una estimación. Garmin Connect no tiene API personal: los archivos se importan a mano.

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

## Copia de seguridad y sincronización

Todo vive en el navegador, así que un borrado de datos del navegador lo pierde. En "Copia de seguridad y sincronización":

- **Descargar copia** guarda un JSON con el historial, las importaciones, los niveles, el objetivo, el FTP y la propuesta. **Restaurar o fusionar una copia** la combina con lo que haya: nada se duplica (historial e importaciones se unen por sesión, y en lo demás gana lo más reciente), así que también sirve para pasar datos de un dispositivo a otro a mano.
- **Sincronizar** entre dispositivos usa un repositorio privado de GitHub como almacén, porque la app no tiene servidor: crea un repositorio privado (por ejemplo `rodillo-datos`), genera en GitHub un token *fine-grained* limitado a ese repositorio con permiso de contenidos (lectura y escritura) y pega repositorio y token en cada dispositivo. Al abrir la app y tras cada cambio (a los pocos segundos) se baja el archivo, se fusiona y se sube si hay diferencias; un borrado de una importación deja una marca para que no vuelva desde otro dispositivo, y si dos dispositivos suben a la vez el segundo vuelve a fusionar. El token se guarda solo en ese navegador, en texto plano: usa un token limitado a ese repositorio y con caducidad. La sesión en curso no se sincroniza.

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
- [x] Potencia a pulso fijo: eficiencia aeróbica y desacople por sesión, con tendencia por zona
- [x] Copia de seguridad en JSON y sincronización entre dispositivos vía repositorio privado de GitHub
- [x] Vista semanal con reparto de sesiones por días
- [ ] Más sesiones fijas en la biblioteca e importar .zwo
- [x] Intervalos cortos 30/15 y over-unders en el planificador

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

No hay rodillo en CI. `tests/smoke.js` abre la app en Chromium sin ventana, en modo simulación y a 60×, y recorre calibración (con la descarga real del FIT), sweet spot (subiendo y bajando la intensidad, con saltos, pausa y pausa automática), una sesión a velocidad real con un bloqueo del hilo y una pausa, la recuperación de una sesión interrumpida, comprobaciones unitarias (muestras sintéticas con huecos, ráfagas y datos ausentes; parsers Bluetooth; regla de calibración) y el planificador (reglas del día con estados sintéticos, duración exacta para 10-240 minutos en todas las zonas, modelo de carga, niveles, una sesión de 53 minutos de principio a fin e importación de FIT, TCX, ZIP y GZ con duplicados), la copia de seguridad y la sincronización con un GitHub simulado entre dos dispositivos (fusión, lápidas y un conflicto real), la vista semanal con fecha fija, una serie 30/15 de principio a fin y la eficiencia aeróbica, verificando los FTP propuestos, los textos y las exportaciones. Con `--solo=nombre` corre un solo escenario (p. ej. `node tests/smoke.js --solo=week`). El FIT se valida con un lector propio independiente del codificador (cabecera, CRC, tipos base, mensajes, vueltas, eventos de pausa). Tarda unos doce minutos:

```bash
npm i -g playwright && npx playwright install chromium
node tests/smoke.js
```
