# Rodillo ERG

App web personal para entrenar en rodillo inteligente con control ERG, inspirada en la lógica de TrainerRoad pero con reglas explícitas basadas en evidencia en vez de un modelo de IA.

Equipo de referencia: Tacx Neo 2T, banda de pulso Garmin (Bluetooth), Chrome en computador.

## Uso

Abrir `index.html` en Chrome o Edge (escritorio) o Chrome en Android. Web Bluetooth no existe en Safari ni en iOS. Funciona desde `file://` o desde cualquier servidor HTTPS / `localhost`.

1. Cerrar otras apps que controlen el rodillo (Zwift, Tacx, Garmin Connect).
2. "Conectar rodillo" y "Conectar banda de pulso".
3. Elegir sesión y "Empezar".

"Modo simulación" genera datos falsos para probar sin equipos. Con `#x60` en la URL la simulación corre 60 veces más rápido.

## Estado

- [x] Control ERG por FTMS (servicio 0x1826), con respaldo por protocolo Tacx FE-C sobre BLE
- [x] Pulso por servicio estándar 0x180D
- [x] Sesiones: calibración suave, resistencia 45 min, sweet spot 3×8
- [x] FTP provisorio desde la calibración y ajuste ±2% tras sweet spot
- [x] Exportar resumen, CSV por segundo y TCX (Strava)
- [ ] Probar con el Neo 2T real (hasta ahora solo simulación)
- [ ] Niveles de progresión por zona (resistencia, tempo, sweet spot, umbral, VO2max)
- [ ] Modelo de potencia crítica sobre la curva de potencia
- [ ] Tendencia de potencia a pulso fijo y deriva del pulso
- [ ] Plan semanal que se adapta con reglas
- [ ] Más sesiones en la biblioteca e importar .zwo

## Lógica de estimación del FTP

1. **Ancla.** Calibración suave (escalones de 3 min, se detiene al marcar esfuerzo 7/10): FTP provisorio = escalón más alto completado con esfuerzo ≤ 6. Más adelante: potencia crítica (P = CP + W'/t) con esfuerzos máximos de 3 a 20 min, o test de rampa (≈75% del mejor minuto).
2. **Tendencia.** Potencia a pulso fijo y deriva del pulso en tramos estables, sobre varias sesiones.
3. **Corrección.** Según cumplimiento y esfuerzo percibido: sube 1-2% si los entrenamientos de umbral o sweet spot salen fáciles, baja si se fallan.

El FTP se trata como un rango, no como un número exacto: cualquier método tiene 3-5% de error.
