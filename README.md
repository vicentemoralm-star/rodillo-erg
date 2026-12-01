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

"Modo simulación" genera datos falsos para probar sin equipos. Con `#x60` en la URL la simulación corre 60 veces más rápido.

## Estado

- [x] Control ERG por FTMS (servicio 0x1826), con respaldo por protocolo Tacx FE-C sobre BLE
- [x] Pulso por servicio estándar 0x180D
- [x] Sesiones: calibración suave, resistencia 45 min, sweet spot 3×8
- [x] FTP provisorio desde la calibración y ajuste ±2% tras sweet spot
- [x] Intensidad ajustable durante la sesión, y la regla del FTP la tiene en cuenta
- [x] Recuperación de una sesión interrumpida (continuar, ver resultado o descartar)
- [x] Desconexión manual y reconexión automática con aviso si el rodillo no acepta órdenes
- [x] Exportar resumen, CSV por segundo y TCX (Strava)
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

## Pruebas

No hay rodillo en CI. `tests/smoke.js` abre la app en Chromium sin ventana, en modo simulación y a 60×, y recorre calibración, sweet spot (subiendo y bajando la intensidad, con saltos y pausa) y la recuperación de una sesión interrumpida, comprobando los FTP propuestos, los textos y las exportaciones. Tarda unos dos minutos:

```bash
npm i -g playwright && npx playwright install chromium
node tests/smoke.js
```
