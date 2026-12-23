# Gym Fer

App web personal para registrar entrenamientos de gimnasio. Node.js + Express + SQLite (better-sqlite3),
frontend vanilla, Chart.js servido localmente, PWA instalable en iPhone. Un contenedor, un archivo de base.

## Qué hace

- **Inicio**: entrenamiento del día (por día fijo o rotación tras la última rutina hecha), comenzar o continuar, resumen semanal, peso corporal y últimos entrenamientos.
- **Rutinas** (plantillas): crear, editar, duplicar, reordenar y eliminar. Ejercicios con series de calentamiento o efectivas, peso, reps o tiempo, descanso y peso por mancuerna. Se guardan solas.
- **Entrenamiento activo**: cronómetro, check por serie, edición directa, valores de la vez anterior (tocalos para copiarlos), agregar series y ejercicios sobre la marcha, descanso automático configurable y cancelable (±15 s, con sonido y vibración donde el dispositivo lo permite), barra de progreso y pantalla siempre encendida. Guarda cada cambio al instante y, si no hay señal, deja una cola local que reintenta sola. Si cerrás la app, al volver te deja en el entrenamiento en curso.
- **Cierre**: energía, fatiga, molestia de hombro de 0 a 10, otras molestias, notas y resumen con récords nuevos.
- **Historial**: calendario mensual, listado, detalle y edición completa de entrenamientos anteriores.
- **Progreso**: evolución por ejercicio (peso máximo y 1RM estimado), récords, volumen semanal, frecuencia, series por grupo muscular y peso corporal.
- **Datos**: exportar todo en JSON, exportar rutinas, copiar un entrenamiento o la semana en texto (para ChatGPT) e importar rutinas JSON con validación previa. El formato está en [docs/FORMATO_RUTINAS.md](docs/FORMATO_RUTINAS.md) y también en la app (Más → Formato JSON para ChatGPT).

### Reglas de datos

- `NULL` es un dato desconocido: no cuenta como cero ni en el volumen ni en los récords. En los textos aparece como `s/d`.
- El volumen es peso × reps de las series **efectivas completadas**. Si el peso es por mancuerna, se multiplica por 2. En peso corporal solo suma el lastre; asistidos, por tiempo y solo reps no suman volumen.
- Los entrenamientos copian todo de la plantilla al empezar, así que editar o borrar una rutina no toca el historial.
- Las series nuevas se precargan con la plantilla y, donde la plantilla no tiene valor, con lo de la última vez.

## Datos iniciales (seeds)

Corren una sola vez, cada bloque marcado en la tabla `meta`. No duplican ni sobrescriben, aunque reinicies el contenedor mil veces.

- Perfil de Fermín, peso de 72 kg (21/12/2026) y catálogo de 57 ejercicios por grupo muscular, sin sentadillas y marcando los de precaución para el hombro.
- Rutinas **Día 1 · Fuerza general**, **Día 2 · Hipertrofia y complementarios** (propuesta pendiente de validar) y **Día 3 · Fuerza y estabilidad**.
- Historial real:
  - **14/12**: ejercicios con 1 serie liviana y 2 pesadas, sin pesos.
  - **16/12**: solo los ejercicios.
  - **21/12**: todos los pesos y reps. El tríceps con cuerda queda con 3 series sin datos. La duración y la energía no tienen valor numérico y quedan en las notas.

## Desarrollo local

```bash
npm install
npm run dev          # http://localhost:3911 · contraseña: gymdev · base en ./data/gym.db
```

## Deploy en Coolify

1. Subí este repo a GitHub (`ferminmoli/gym-fer`, rama `main`).
2. En Coolify: **+ New → Application → Git Repository (with GitHub App)** → elegí el repo → **Build Pack: Dockerfile**.
3. **Ports Exposes**: `3000`.
4. **Environment Variables**:
   - `APP_PASSWORD`: contraseña larga, obligatoria. Sin ella la app no arranca.
   - Opcionales: `SESSION_DAYS=90`, `PORT=3000`. `TZ=America/Argentina/Cordoba` y `DATA_DIR=/data` ya vienen en la imagen.
5. **Persistent Storage → + Add → Volume**: nombre `gym-fer-data`, **Destination Path** `/data`. Sin esto, perdés los datos en cada deploy.
6. **Domains**: asignale un dominio, por ejemplo `https://gym-fer.duckdns.org`. Coolify/Traefik pone el HTTPS; la cookie de sesión sale con `Secure` automáticamente.
7. **Health check**: path `/health` (la imagen también trae `HEALTHCHECK`).
8. Deploy. Con el webhook de la GitHub App, cada push a `main` vuelve a desplegar. Las migraciones corren solas al arrancar y son idempotentes.

En el iPhone abrí la URL en Safari → Compartir → **Agregar a pantalla de inicio**.

## Backups de SQLite

La base es `/data/gym.db`, con WAL (`gym.db-wal` y `gym.db-shm`). No copies esos archivos en caliente con `cp`.

- **Rápido, desde la app**: Más → Exportar todos los datos (JSON). Te bajás todo a tu teléfono o compu.
- **Copia consistente en el servidor**, sin parar la app:

  ```bash
  docker exec <contenedor> node -e "require('better-sqlite3')('/data/gym.db').backup('/data/backup-'+new Date().toISOString().slice(0,10)+'.db').then(()=>console.log('ok'))"
  docker cp <contenedor>:/data/backup-AAAA-MM-DD.db ./
  ```

- **Automático**: en Coolify, Scheduled Tasks del servicio, cargá el comando `node -e "..."` de arriba (por ejemplo `0 4 * * *`) y bajá los archivos cada tanto. También podés hacer backup del volumen `gym-fer-data` desde el host.
- **Restaurar**: pará la app, reemplazá `/data/gym.db` por el backup, borrá `gym.db-wal` y `gym.db-shm` y volvé a levantarla.

## Estructura

```
src/server.js   Express, sesión (cookie HttpOnly y token en SQLite), /health y estáticos
src/db.js       Conexión y migraciones versionadas (schema_migrations)
src/seed.js     Catálogo, perfil, rutinas e historial real (idempotente)
src/api.js      API REST
src/calc.js     Volumen, récords, 1RM (Epley) y resúmenes
src/text.js     Exportación en texto legible
src/import.js   Validación de importación de rutinas
public/         SPA (index.html, app.js, app.css), PWA (manifest, sw.js, íconos)
docs/           Formato JSON para ChatGPT
```
