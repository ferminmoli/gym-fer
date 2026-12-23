# Gym Fer

App web personal para registrar entrenamientos de gimnasio. Node.js + Express + SQLite (better-sqlite3),
frontend vanilla, Chart.js servido localmente, PWA instalable en iPhone. Un contenedor, un archivo de base.

## Qué hace

La idea central es **planificar antes y entrenar por excepción**: todo viene precargado y durante el entrenamiento solo registrás lo que hiciste distinto.

- **Inicio**: plan activo (semana X de Y, N de M completados), **próximo entrenamiento** con Comenzar / Ver, lo hecho hoy, la semana, los próximos y el último entrenamiento. Sin plan activo, sugiere una rutina como antes. Entrenamiento libre siempre disponible.
- **Planes** (`#/plans`): plan actual y anteriores, crear (vacío o a partir de rutinas), **importar JSON** (pegar o subir archivo → validar → previsualizar → confirmar), exportar, editar, duplicar, pausar/reanudar, completar y archivar. Un solo plan activo. Cada entrenamiento del plan tiene sus propios ejercicios, series y cargas (las semanas no tienen por qué ser iguales).
- **Calendario flexible**: las fechas son orientativas. El próximo es siempre el primer pendiente de la rotación: si no entrenás, nada avanza ni se marca solo. Podés reprogramar, adelantar ("hacer que sea el próximo"), reordenar, saltar (y deshacer) y entrenar cualquier día. Zona horaria de Argentina.
- **Entrenamiento por excepción** (`#/workout`): al comenzar, todas las series aparecen con lo planificado, como texto legible (sin inputs ni checks). Tocar una serie permite cambiar peso, reps o duración, marcarla como no realizada o restaurar el plan. El ⋯ de cada ejercicio: editar, agregar serie, omitir completo, reemplazar, observación, reordenar, restaurar. Omitidas tachadas, modificadas con una marca sutil, deshacer en un toque. Ejercicios extra, descanso opcional y botón fijo de **Finalizar**. La cabecera muestra ejercicios, series previstas, cambios y omisiones (no un contador inventado de "hechas").
- **Finalizar**: resumen (duración, ejercicios, series realizadas y omitidas, volumen real, extras, cambios respecto del plan). Energía, fatiga, hombro y notas son opcionales: se puede finalizar en un toque. Recién ahí las series no omitidas pasan a realizadas.
- **Notas** (botón 📝 en la barra inferior del entrenamiento): texto libre, escrito o dictado con el micrófono del teclado. Se guardan solas, primero en el teléfono y después en el servidor (si cerrás la app o no hay señal, se recuperan y se envían al volver). Se pueden agregar o editar también después de finalizar, desde el resumen o el historial. Viajan completas en todas las exportaciones. No se interpretan ni modifican series o estadísticas.
- **Planificado vs. realizado**: cada serie guarda el valor planificado y el real. Cambiar algo en la sesión no toca el plan; opcionalmente, "Aplicar a próximos" suma la diferencia a los entrenamientos equivalentes futuros, con previsualización y confirmación.
- **Análisis con IA** (`#/ai`): sin APIs. **COPIAR CONTEXTO PARA CHATGPT** genera un JSON con perfil, plan, historial planificado/realizado, omisiones, récords, evolución y catálogo, para pegar en ChatGPT. También exporta historial (4/8 semanas o completo), plan activo, catálogo y perfil: ver en textarea, copiar o descargar.
- **Perfil deportivo** (`#/profile`), **Historial**, **Progreso** (lo de antes más cumplimiento del plan, series vs. planificadas, omitidos y extras frecuentes, cargas planificadas vs. reales, volumen por grupo, energía/fatiga/hombro y comparación entre semanas) y **Rutinas** (siguen disponibles en Más).

Para ChatGPT: [docs/chatgpt-integration.md](docs/chatgpt-integration.md), [docs/training-plan-schema.json](docs/training-plan-schema.json) y un ejemplo importable de 4 semanas en [docs/training-plan-example.json](docs/training-plan-example.json).

### Reglas de datos

- `NULL` es un dato desconocido: no cuenta como cero ni en el volumen ni en los récords. En los textos aparece como `s/d`.
- Estadísticas y récords usan solo entrenamientos **finalizados** y series **realizadas**. Abrir o comenzar no cuenta; una sesión abandonada se descarta sin dejar rastro y su entrenamiento del plan sigue pendiente.
- El volumen es peso × reps de las series **efectivas realizadas**. Por mancuerna se multiplica por 2. En peso corporal solo suma el lastre; asistidos, por tiempo, solo reps, banda y sin peso no suman volumen.
- Nada cambia cargas futuras solo: ni subas automáticas, ni ejercicios eliminados, ni progresiones sobrescritas.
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
npm test             # tests con node:test (base temporal, no toca ./data)
```

## Migraciones

Versionadas en `src/db.js` (tabla `schema_migrations`), corren solas al arrancar y son idempotentes.

- **1**: esquema original.
- **2** (planes y ejecución por excepción): solo **agrega**. Tablas `training_plans`, `plan_workouts`, `plan_exercises`; columnas nuevas en `workouts` (`plan_id`, `plan_workout_id`), `workout_exercises` (`origin`, `section`, `weight_mode`, `skipped`, `plan_exercise_id`, `planned_exercise_id`, `planned_rest_sec`), `workout_sets` (`has_plan`, `planned_*`, `skipped`, `notes`), `profile` (`reference_weight_kg`, `fasted`, `preferences`) y `exercises.slug` (único, generado del nombre). `exercises` se reconstruye para ampliar el CHECK de `tracking` (`band`, `none`) conservando ids. No borra ni modifica entrenamientos: los históricos quedan sin plan asociado (`has_plan = 0`) y siguen contando igual.
- Antes de aplicar una migración sobre una base con datos, la app hace un **backup automático** con `VACUUM INTO`: `/data/gym.db.pre-migration-2-<fecha>.bak`. Si algo falla, la transacción se revierte y la app no arranca (los datos quedan como estaban).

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

### Actualizar a la versión 2 (planes)

1. **Terminá o abandoná** cualquier entrenamiento en curso (la sesión vieja no tiene valores planificados).
2. **Backup manual** antes de desplegar (además del automático de la migración):
   ```bash
   docker exec <contenedor> node -e "require('better-sqlite3')('/data/gym.db').backup('/data/backup-pre-v2.db').then(()=>console.log('ok'))"
   docker cp <contenedor>:/data/backup-pre-v2.db ./
   ```
   y bajate también Más → Backup completo (JSON).
3. **Verificá la persistencia**: en Coolify → la aplicación → *Persistent Storage* tiene que figurar el volumen con *Destination Path* `/data`. En el servidor: `docker inspect <contenedor> --format '{{json .Mounts}}'` debe mostrar un mount con `"Destination":"/data"`. Si no está, **no despliegues**: agregalo primero o vas a perder la base.
4. Push / redeploy. En los logs del arranque tienen que aparecer `[db] backup previo a migrar: …` y `[db] migración 2 aplicada`.
5. Chequeo: `/health` responde `{"ok": true, …}`, el historial y las estadísticas muestran lo mismo que antes, y en Más → Planes no hay ningún plan (el de ejemplo **no** se activa solo).
6. Importá tu plan real en Plan → Importar plan.

**Volver atrás**: redeploy de la versión anterior y restaurar `backup-pre-v2.db` (la v1 no conoce las columnas nuevas, por eso hay que restaurar el backup, no alcanza con volver el código).

En el iPhone abrí la URL en Safari → Compartir → **Agregar a pantalla de inicio**.

## Backups de SQLite

La base es `/data/gym.db`, con WAL (`gym.db-wal` y `gym.db-shm`). No copies esos archivos en caliente con `cp`.

- **Rápido, desde la app**: Más → Backup completo (JSON). Incluye planes. Te bajás todo a tu teléfono o compu.
- **Copia consistente en el servidor**, sin parar la app:

  ```bash
  docker exec <contenedor> node -e "require('better-sqlite3')('/data/gym.db').backup('/data/backup-'+new Date().toISOString().slice(0,10)+'.db').then(()=>console.log('ok'))"
  docker cp <contenedor>:/data/backup-AAAA-MM-DD.db ./
  ```

- **Automático**: en Coolify, Scheduled Tasks del servicio, cargá el comando `node -e "..."` de arriba (por ejemplo `0 4 * * *`) y bajá los archivos cada tanto. También podés hacer backup del volumen `gym-fer-data` desde el host.
- **Restaurar**: pará la app, reemplazá `/data/gym.db` por el backup, borrá `gym.db-wal` y `gym.db-shm` y volvé a levantarla.

## Estructura

```
src/server.js     Arranque: valida env, migra, seeds, escucha
src/app.js        Express: sesión (cookie HttpOnly y token en SQLite), CSP, /health y estáticos
src/db.js         Conexión y migraciones versionadas (schema_migrations) con backup previo
src/seed.js       Catálogo, perfil, rutinas e historial real (idempotente)
src/api.js        API REST (perfil, ejercicios, rutinas, entrenamientos, series, estadísticas, export)
src/workouts.js   Sesiones: comenzar, editar por excepción, finalizar, cambios vs. plan
src/plans.js      Planes: CRUD, rotación, saltar/reordenar, importar, aplicar a futuros
src/plan-format.js Contrato JSON (schema_version 1.0): validación, hash, export
src/analysis.js   Exportaciones para ChatGPT
src/stats.js      Estadísticas de plan
src/calc.js       Volumen, récords, 1RM (Epley) y resúmenes
src/catalog.js    Modos de carga y slugs de ejercicios
src/time.js       Fechas en hora de Argentina
public/           SPA (index.html, app.js, session.js, plans.js, app.css), PWA (manifest, sw.js, íconos)
docs/             Contrato JSON, ejemplo de plan y guía para ChatGPT; formato de rutinas
test/             Tests (node --test) y una base v1 de fixture para probar la migración
```
