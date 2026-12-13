// Los evals usan la configuración real de `.env` (proveedor y claves). Solo se silencian los logs.
process.env.LOG_LEVEL ??= 'silent';
