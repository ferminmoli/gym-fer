# Gym Fer · Guía para ChatGPT

Esta guía es para un asistente (por ejemplo, un agente de ChatGPT que usa el navegador) que analiza los entrenamientos de Fermín y le carga planes nuevos en la app **Gym Fer**. No hay API de IA: todo se hace desde la interfaz web, con textareas visibles.

## Reglas para el asistente

- Fermín tiene una **lesión SLAP en el hombro derecho**. Evitá press por encima de la cabeza pesado, aperturas profundas y fondos. Incluí trabajo de hombro liviano (rotación externa, face pull, banda).
- **Evitar sentadillas.** Para piernas usá prensa, extensiones, curl femoral, peso muerto rumano, glúteos en máquina.
- Entrena ~3 días por semana a la mañana, en ayunas, 50 a 60 minutos, y juega al tenis.
- `null` significa **dato desconocido**, no cero. No inventes valores históricos.
- La app **nunca cambia cargas sola**: lo que planifiques es exactamente lo que va a ver Fermín.
- No incluyas datos de autenticación en ningún lado. Fermín inicia sesión él mismo.

## Dónde está cada cosa (URLs dentro de la app)

| Sección | URL | Para qué |
| --- | --- | --- |
| Análisis con IA | `#/ai` | Exportar contexto e historial en JSON (botón **COPIAR CONTEXTO PARA CHATGPT**) |
| Importar plan | `#/plans/import` | Pegar JSON, validar, previsualizar y confirmar |
| Planes | `#/plans` | Plan actual, anteriores, exportar, duplicar, archivar |
| Plan actual | `#/plan` | Semanas, entrenamientos, estado de cada uno |
| Historial | `#/history` | Entrenamientos realizados |
| Perfil | `#/profile` | Datos deportivos y restricciones |

## Flujo recomendado

1. **Leer el contexto.** En `#/ai`, elegí el período y tocá **COPIAR CONTEXTO PARA CHATGPT**, o leé el textarea de solo lectura `#ai-output`. Incluye perfil, plan activo, próximos entrenamientos, historial con series **planificadas** y **realizadas**, omisiones, récords, evolución por ejercicio y catálogo.
2. **Generar el plan** en JSON con `schema_version: "1.0"` (formato abajo). Usá slugs del catálogo (`exercise_catalog`).
3. **Importar.** En `#/plans/import`:
   1. Pegá el JSON en el textarea **JSON del plan** (`#plan-json`).
   2. Tocá **Validar**. Si hay errores, cada uno indica semana, día, ejercicio y serie (por ejemplo `Semana 2 › Día 1 «Fuerza general» › Ejercicio 3 «press-plano-con-mancuernas» › Serie 2: …`). Corregí y validá otra vez.
   3. Revisá la previsualización: semanas, entrenamientos, ejercicios nuevos, advertencias y entrenamientos futuros que serían reemplazados.
   4. Marcá **Activar el plan al importar** si corresponde y, si hay ejercicios nuevos, **Crear los ejercicios nuevos**.
   5. Tocá **Confirmar importación**. Aparece un mensaje de éxito con el enlace al plan.

La importación es transaccional (todo o nada). Importar dos veces el mismo JSON no duplica: la app responde que ya existe. Activar un plan nuevo **archiva** el anterior y marca sus entrenamientos pendientes como *reemplazados*; los realizados y el que esté en curso no se tocan.

## Formato (schema_version 1.0)

Esquema completo: botón **Copiar esquema JSON** en `#/plans/import` (o `docs/training-plan-schema.json`). Ejemplo importable de 4 semanas: **Copiar ejemplo JSON** (o `docs/training-plan-example.json`).

```json
{
  "schema_version": "1.0",
  "name": "Fuerza e hipertrofia - Enero 2027",
  "goal": "Fuerza y ganancia muscular",
  "start_date": "2027-01-04",
  "duration_weeks": 4,
  "sessions_per_week": 3,
  "notes": "Plan compatible con tenis",
  "weeks": [
    {
      "week": 1,
      "workouts": [
        {
          "day": 1,
          "name": "Fuerza general",
          "suggested_date": "2027-01-04",
          "estimated_minutes": 55,
          "notes": "Descansos completos",
          "exercises": [
            {
              "slug": "prensa-de-piernas",
              "section": "strength",
              "weight_mode": "total",
              "rest_seconds": 120,
              "notes": "",
              "sets": [
                { "type": "warmup", "weight_kg": 80, "reps": 8 },
                { "type": "working", "weight_kg": 120, "reps": 8 },
                { "type": "working", "weight_kg": 122.5, "reps": 8 }
              ]
            },
            {
              "slug": "press-plano-con-mancuernas",
              "section": "strength",
              "weight_mode": "per_dumbbell",
              "rest_seconds": 90,
              "sets": [
                { "type": "warmup", "weight_kg": 10, "reps": 15 },
                { "type": "working", "weight_kg": 20, "reps": 8 }
              ]
            },
            {
              "slug": "plancha",
              "section": "core",
              "weight_mode": "bodyweight",
              "rest_seconds": 45,
              "sets": [{ "type": "working", "duration_seconds": 60 }]
            }
          ]
        }
      ]
    }
  ]
}
```

### Campos

**Plan:** `schema_version` ("1.0", obligatorio), `name`, `start_date` (AAAA-MM-DD), `duration_weeks` (1–52), `sessions_per_week` (1–14) y `weeks` son obligatorios. `goal` y `notes` son opcionales.

**Semana:** `week` (1…duration_weeks, sin repetir) y `workouts`. Cada semana puede ser distinta: ejercicios, pesos, series y repeticiones propios.

**Entrenamiento:** `day` (orden en la semana: 1, 2, 3…), `name`, `exercises`. Opcionales: `suggested_date` (orientativa), `estimated_minutes`, `notes`. El orden de ejecución es semana → día. Si Fermín no entrena un día, ese entrenamiento queda pendiente y sigue siendo el próximo.

**Ejercicio:** `slug` del catálogo (o `name` para crear uno nuevo, con `muscle_group`), `sets` (al menos una). Opcionales:

- `section`: `warmup` (calentamiento general), `strength` (principal, por defecto), `accessory` (complementarios), `extra`, `core`, `mobility` (movilidad), `shoulder` (trabajo de hombro).
- `weight_mode`:
  - `total`: peso total de máquina o barra.
  - `per_dumbbell`: peso de **una** mancuerna (el volumen cuenta ambas).
  - `bodyweight`: `weight_kg` es el lastre (0 o null = solo peso corporal).
  - `assisted`: `weight_kg` es la asistencia (más asistencia = más fácil).
  - `time`: por tiempo, con `duration_seconds`.
  - `reps`: solo repeticiones.
  - `band`: banda elástica.
  - `none`: sin peso registrado.
- `rest_seconds` (0–900) y `notes` (indicaciones técnicas).

**Serie:** `type` (`warmup` o `working`, por defecto `working`), `weight_kg` (número ≥ 0, decimales con punto, o `null`), `reps` (entero o `null`), `duration_seconds` (entero o `null`), `notes` opcional.

### Validaciones

- Tipos y rangos exactos. Un error indica exactamente semana, día, ejercicio y serie, además de la ruta JSON (`weeks[1].workouts[0].exercises[2].sets[1].weight_kg`).
- Slugs desconocidos sin `name`: error. Con `name`: se listan como **ejercicios nuevos** y se crean solo si se confirma.
- Un slug parecido o un nombre igual a uno del catálogo se asocia al existente, con una advertencia (no se duplica).
- Campos desconocidos: advertencia, se ignoran.
- Sentadillas: advertencia por la preferencia del perfil.

### Compatibilidad

`schema_version` "1.x" se acepta como 1.0 con advertencia. Una versión distinta (por ejemplo "2.0") se rechaza. Las exportaciones (`Planes → Exportar`) usan el mismo formato y se pueden reimportar; agregan `status` informativo, que se ignora al importar.

## Datos para el análisis

Cada entrenamiento exportado trae, por serie:

```json
{ "type": "working", "status": "done", "planned": { "weight_kg": 20, "reps": 8, "duration_seconds": null }, "actual": { "weight_kg": 22, "reps": 8, "duration_seconds": null }, "modified": true }
```

- `status`: `done` (realizada) o `skipped` (no realizada).
- `planned: null` en entrenamientos históricos sin planificación: no se inventa.
- `origin` del ejercicio: `plan`, `routine`, `extra` (agregado en el momento) o `historical`.
- Volumen = peso × reps de series efectivas realizadas. Mancuernas ×2. Peso corporal: solo lastre. Asistido, tiempo, reps, banda y sin peso: no suman.
- Solo cuentan entrenamientos **finalizados**. Una sesión abandonada no deja datos.
- `notes` de cada entrenamiento: texto libre que Fermín escribe o dicta durante o después de la sesión (saltos de línea incluidos). Puede contar extras, cambios de peso o sensaciones que **no** están en las series. La app no lo interpreta: tomalo como contexto y, si algo no coincide con los números, preguntá antes de suponer.
- Fechas en hora argentina (`America/Argentina/Buenos_Aires`).
