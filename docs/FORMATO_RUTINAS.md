# Formato JSON de rutinas · Gym Fer (gym-fer.routines.v1)

Instrucciones para ChatGPT: generá rutinas de gimnasio en JSON con EXACTAMENTE este formato,
sin texto antes ni después, para importarlas en mi app "Gym Fer".

## Estructura

```json
{
  "format": "gym-fer.routines.v1",
  "routines": [
    {
      "name": "Día 4 · Empuje",
      "weekday": null,
      "notes": "Texto opcional",
      "exercises": [
        {
          "name": "Press plano con mancuernas",
          "muscle_group": "Pecho",
          "tracking": "weight",
          "per_dumbbell": true,
          "rest_sec": 120,
          "notes": "Opcional",
          "sets": [
            { "kind": "warmup", "weight": 10, "reps": 15 },
            { "kind": "working", "weight": 20, "reps": 8 },
            { "kind": "working", "weight": 20, "reps": 8 }
          ]
        },
        {
          "name": "Plancha",
          "muscle_group": "Core",
          "tracking": "time",
          "rest_sec": 60,
          "sets": [
            { "kind": "working", "duration_sec": 45 },
            { "kind": "working", "duration_sec": 45 }
          ]
        }
      ]
    }
  ]
}
```

## Campos

Rutina:
- `name` (texto, obligatorio).
- `weekday` (opcional): entero 0 = domingo, 1 = lunes … 6 = sábado, o `null` para rotación sin día fijo.
- `notes` (texto, opcional).
- `exercises` (lista, obligatoria, mínimo 1).

Ejercicio:
- `name` (obligatorio). Si coincide con un ejercicio del catálogo (sin importar mayúsculas ni acentos) se usa ese.
- `muscle_group` (obligatorio solo si el ejercicio es nuevo). Uno de:
  `Pecho`, `Espalda`, `Hombros`, `Bíceps`, `Tríceps`, `Cuádriceps`, `Isquios`, `Glúteos`, `Gemelos`, `Core`, `Antebrazo`, `Cardio`, `Otro`.
- `tracking` (opcional, por defecto `weight`):
  - `weight`: peso externo en kg + repeticiones.
  - `bodyweight`: peso corporal; `weight` es el lastre opcional en kg.
  - `assisted`: máquina asistida; `weight` son los kg de asistencia.
  - `time`: por tiempo; usar `duration_sec`.
  - `reps`: solo repeticiones (ej.: banda elástica).
- `per_dumbbell` (true/false, opcional): `true` si el peso es POR MANCUERNA. El volumen cuenta ambas.
- `rest_sec` (entero 0-900, opcional): descanso entre series.
- `notes` (texto, opcional).
- `sets` (lista, opcional, máximo 30):
  - `kind`: `"warmup"` (aproximación/calentamiento) o `"working"` (efectiva).
  - `weight` (kg, número o `null`), `reps` (entero o `null`), `duration_sec` (entero o `null`).
  - `null` = sin objetivo definido: al entrenar se completa con lo de la última vez.

## Reglas para generar

- Pesos en kilogramos; en mancuernas, el peso de UNA mancuerna.
- Una serie de aproximación (`warmup`) y 2-3 efectivas (`working`) en los ejercicios principales.
- Perfil: Fermín, 39 años, 180 cm, 72 kg, fuerza e hipertrofia, 3 días por semana, 45-60 minutos, full body.
- Lesión SLAP en hombro derecho: evitar press por encima de la cabeza, fondos y aperturas profundas salvo que se indique.
- Sin sentadillas.
- Core y trabajo de hombro al final.
- Usar los nombres del catálogo cuando existan, por ejemplo: Prensa de piernas, Press plano con mancuernas,
  Press inclinado con mancuernas, Press de pecho en máquina, Remo sentado en máquina, Remo con agarre neutro,
  Remo serrucho con mancuerna, Jalón al pecho, Dominadas asistidas, Curl femoral, Extensión de cuádriceps,
  Glúteos en máquina, Gemelos en máquina, Bíceps martillo, Bíceps alternado, Tríceps en polea con cuerda,
  Tríceps en polea, Face pull en polea, Rotación externa en polea, Banda elástica para hombro,
  Abdominales con rueda, Abdominales bajos, Plancha, Lumbares.

## Importación

En la app: Más → Importar rutinas desde JSON → pegar → Validar → Importar.
La validación muestra errores por campo (ej.: `routines[0].exercises[2].sets[1].reps`) antes de guardar nada.
Importar nunca modifica el historial de entrenamientos.
