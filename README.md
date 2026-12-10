# AI Shopping Assistant

Plataforma para encontrar y comparar productos de tiendas online peruanas mediante un asistente conversacional con IA y un catálogo visual, ambos sobre el mismo motor de búsqueda.

Estado: **Fase 0 (análisis y planificación)**. Ver `docs/`.

## Documentación

| Documento | Contenido |
|---|---|
| [PROJECT_OVERVIEW](docs/PROJECT_OVERVIEW.md) | Visión, problema y alcance del MVP |
| [ARCHITECTURE](docs/ARCHITECTURE.md) | Modular Monolith, módulos y decisiones pendientes (D1–D6) |
| [AI_ARCHITECTURE](docs/AI_ARCHITECTURE.md) | Abstracción de proveedores de IA (OpenAI / Anthropic) |
| [DATABASE_DESIGN](docs/DATABASE_DESIGN.md) | Modelo de datos y schema Prisma |
| [INTEGRATIONS](docs/INTEGRATIONS.md) | Conectores de tiendas y hallazgos de APIs |
| [DEVELOPMENT_GUIDELINES](docs/DEVELOPMENT_GUIDELINES.md) | Convenciones, seguridad y pruebas |
| [ROADMAP](docs/ROADMAP.md) | Fases del proyecto |

## Sondeo de la API de Mercado Libre Perú

`scripts/probe-mercadolibre.mjs` verifica qué endpoints de Mercado Libre (sitio `MPE`) responden con un token de aplicación y cuánta cobertura de catálogo hay. Sirve para decidir el alcance del MVP (decisión D1).

### Requisitos

- Node.js 18 o superior (usa `fetch` nativo, sin dependencias).
- Una aplicación registrada en [developers.mercadolibre.com.pe](https://developers.mercadolibre.com.pe/) para obtener `Client ID` y `Client Secret`.

### Ejecución

Linux / macOS:

```bash
ML_CLIENT_ID=tu_client_id ML_CLIENT_SECRET=tu_client_secret node scripts/probe-mercadolibre.mjs
```

Windows (PowerShell):

```powershell
$env:ML_CLIENT_ID="tu_client_id"; $env:ML_CLIENT_SECRET="tu_client_secret"; node scripts/probe-mercadolibre.mjs
```

El resultado se guarda en `scripts/probe-result.json` (sin el token). Ese archivo está en `.gitignore`: compártelo por el chat del proyecto, no lo subas al repo.

> Nunca subas credenciales al repositorio. Usa variables de entorno o un `.env` local (ignorado por git).
