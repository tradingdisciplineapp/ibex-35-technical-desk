# IBEX 35 Technical Desk

Aplicacion local para cribar los 35 valores del IBEX por estructura de medias moviles y volumen en diario, semanal y mensual.

## Arranque

```powershell
cd C:\Users\ignac\Documents\Codex\2026-06-01\necesito-que-me-crees-una-aplicaci\outputs\ibex-analyst-app
.\run.ps1
```

Abre `http://127.0.0.1:4173`.

En Windows tambien puedes hacer doble clic en `INICIAR_APP.cmd`. Abre el navegador, mantiene el servidor activo y deja visible la ventana de logs.

## Modelo tecnico y de inversion

- Historico diario: descarga bajo demanda desde Yahoo Finance chart API.
- Semanal y mensual: agregacion OHLCV desde el historico diario.
- Indicadores: SMA 10, 20, 50, 100 y 200; pendiente de SMA; ratio de volumen frente a media de 20 periodos.
- Indicadores ampliados: RSI14, MACD, ATR14%, momentum 20/60/120/252 sesiones y fuerza relativa frente a `^IBEX`.
- Ranking general: combina oportunidad de corto plazo, tesis de largo plazo y tendencia.
- Corto plazo: prioriza setup de entrada, cercania a SMA20/SMA50, volumen, RSI, MACD, ATR y fuerza relativa.
- Largo plazo: prioriza semanal/mensual, fuerza relativa anual, volatilidad controlada y calidad fundamental cuando hay datos.
- Senal: clasifica como `Entrada corto plazo`, `Potencial largo plazo`, `Vigilancia`, `Esperar` o `Descartar`.
- Plan: entrada condicionada sobre maximo reciente, stop tecnico y objetivo 2R.

## Fundamentales propios

Yahoo puede no entregar datos fundamentales en todas las sesiones. Para una implantacion corporativa, crea:

```text
data/fundamentals.json
```

Puedes usar [data/fundamentals.example.json](C:/Users/ignac/Documents/Codex/2026-06-01/necesito-que-me-crees-una-aplicaci/outputs/ibex-analyst-app/data/fundamentals.example.json) como plantilla. Campos admitidos:

- `forwardPE`, `trailingPE`
- `dividendYield`
- `revenueGrowth`, `earningsGrowth`
- `profitMargins`, `returnOnEquity`
- `debtToEquity`
- `targetMeanPrice`
- `recommendationMean`

Si no hay fundamentales, la app deja la puntuacion fundamental en neutral para no inventar conviccion.

## Fuentes revisadas

- BME: https://www.bolsasymercados.es/en/bme-exchange/indices/ibex
- Componentes MarketScreener consultados el 2026-06-01: https://www.marketscreener.com/quote/index/IBEX-35-7629/components/
- Datos historicos: Yahoo Finance chart API, descargados localmente bajo demanda.
- Fundamentales: Yahoo Finance quoteSummary si esta disponible, o `data/fundamentals.json` como fuente corporativa.

## Aviso

Esta herramienta es informativa y no sustituye a un asesor financiero registrado, gestion de riesgo, control de liquidez, fiscalidad ni validacion de noticias corporativas. En un entorno corporativo habria que reemplazar Yahoo Finance por un proveedor licenciado y versionar la composicion del indice.
