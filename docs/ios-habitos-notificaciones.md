# Notificaciones de hábitos en iPhone

> **Obsoleto (2026-11-24).** Estos atajos llaman a Apps Script, cuyos deployments ya están
> archivados: no funcionan más. Hoy los avisos los manda el Worker `gastos-app` por web push
> (23, 00, 01 y 02 para el cierre del día, 07:00 tareas del día, 09:00 a qué hora te
> levantaste), así que no hacen falta. Se conserva solo como referencia histórica.

La idea: de noche el teléfono insiste hasta que cierres el día, y a la mañana
te pregunta una sola cosa (a qué hora te levantaste). Si ya cargaste, no
molesta más.

Son **dos atajos** y **cinco automatizaciones**. Se hace una sola vez.

URL base (la misma de la app):

```
https://script.google.com/macros/s/AKfycbw_Nom1eonYjrZvHIAixp6YzEhKfYqGjl5qfUrddtbEm8zJLIviB1oULPWcP2GH9VRUZA/exec
```

---

## Atajo 1 — "Cerrar el día"

Atajos → **+** → nombre `Cerrar el día`.

### 1. Get Contents of URL

```
<URL>?action=habitPending&modo=noche
```

Devuelve un JSON con `pendingNum` (1 = falta algo, 0 = está todo),
`date` (el día que hay que cerrar) y `msg` (qué falta).

### 2. Get Dictionary Value → `pendingNum`
Guardalo en una variable `pend`.

### 3. Get Dictionary Value → `date`
Guardalo en una variable `dia`. **Importante**: después de medianoche el día
que se cierra es el de ayer, y esta fecha ya viene corregida. No uses "Fecha
de hoy".

### 4. If — `pend` **is** `1`

Adentro del If:

**4.1 Ask for Input** — `¿A qué hora te acostaste?` → tipo **Hora**
→ Set Variable `acoste`
(Formatear como `HH:mm`: usá **Format Date** con formato personalizado `HH:mm`.)

**4.2 Choose from Menu** — `¿Fuiste al gimnasio?`
- `Sí` → Set Variable `ejer` = `Gimnasio`
- `No` → Set Variable `ejer` = (vacío)

**4.3 Choose from Menu** — `¿Meditaste?`
- `Sí` → Set Variable `med` = `si`
- `No` → Set Variable `med` = `no`

**4.4 Choose from Menu** — `¿Leíste o estudiaste?`
- `Sí` → Set Variable `lei` = `si`
- `No` → Set Variable `lei` = `no`

**4.5 Ask for Input** — `¿A cuántas abordaste?` → tipo **Número** → variable `abord`

**4.6 Ask for Input** — `¿Cuántas veces?` → tipo **Número** → variable `mast`

**4.7 Get Contents of URL** — una sola llamada guarda todo:

```
<URL>?action=habitDay&date=[dia]&acoste=[acoste]&ejercicio=[ejer]&medite=[med]&lei=[lei]&abordajes=[abord]&mast=[mast]
```

**4.8 Show Notification** — `✓ Día cerrado`

### 5. Otherwise
**Show Notification** — `Ya está todo cargado` (o dejalo vacío para que no
diga nada).

---

## Atajo 2 — "Me levanté"

Igual pero más corto:

1. **Get Contents of URL** → `<URL>?action=habitPending&modo=manana`
2. **Get Dictionary Value** → `pendingNum` → variable `pend`
3. **If** `pend` is `1`:
   - **Ask for Input** → `¿A qué hora te levantaste?` (Hora, formato `HH:mm`)
   - **Get Contents of URL** → `<URL>?action=habitDay&levante=[hora]`
   - **Show Notification** → `✓ Anotado`

No hace falta mandar la fecha: a la mañana el día es el de hoy.

---

## Las automatizaciones

Atajos → pestaña **Automatización** → **+** → **Hora del día**.

Una por cada horario (iOS no repite por hora, hay que crear una por cada uno):

| Hora  | Atajo          |
|-------|----------------|
| 23:00 | Cerrar el día  |
| 00:00 | Cerrar el día  |
| 01:00 | Cerrar el día  |
| 02:00 | Cerrar el día  |
| 09:00 | Me levanté     |

En todas: **Repetir: Diariamente** y **Ejecutar inmediatamente** activado
(así te llega la notificación sin tener que confirmar nada).

Si ya cargaste, el atajo corta en el `If` y no pregunta nada: la insistencia
se apaga sola.

---

## Probar sin esperar a la noche

Corré el atajo a mano. Para ver qué contesta el servidor, pegá esto en el
navegador:

```
<URL>?action=habitPending&modo=noche
```

- `pendingNum: 1` → falta algo (lo dice en `msg` y en `faltantes`)
- `pendingNum: 0` → está todo cerrado

---

## Qué pregunta cada modo

**modo=noche** (de 23 a 3 AM). Pide lo que se contesta al final del día:

- a qué hora te acostaste
- si fuiste al gimnasio
- si meditaste
- si leíste
- a cuántas abordaste
- el contador

No pide la hora de levantarte: esa se contesta al otro día.

**modo=manana**. Solo la hora de levantarte, que es lo que cierra el cálculo
de sueño de esa noche.

**Sin modo** (el de siempre, para el día). Agua, comidas y trabajo,
entre las 9 y las 23.

---

## Parámetros que acepta `habitDay`

Todos opcionales, se manda solo lo que se quiere escribir:

| Parámetro      | Ejemplo      | Qué hace                                  |
|----------------|--------------|-------------------------------------------|
| `date`         | `2026-08-18` | Qué día. Si falta, hoy.                   |
| `levante`      | `07:15`      | Hora de levantarse                        |
| `acoste`       | `23:40`      | Hora de acostarse (calcula las hs sueño)  |
| `ejercicio`    | `Gimnasio`   | Qué hiciste (ver nota abajo)              |
| `ejercicioMin` | `60`         | Minutos (ver nota abajo)                  |
| `medite`       | `si` / `no`  | Se guarda como Sí/No                      |
| `mediteMin`    | `15`         | Minutos meditados                         |
| `lei`          | `si` / `no`  | Leí o estudié                             |
| `abordajes`    | `3`          | A cuántas personas abordaste              |
| `mast`         | `1`          | Total del día                             |
| `mastDelta`    | `1`          | Suma al que ya había                      |
| `trabajo`      | `6.5`        | Horas trabajadas                          |
| `avance`       | `4`          | Del 1 al 5                                |
| `animo`        | `3`          | Del 1 al 5                                |
| `notas`        | `texto`      | Notas del día                             |

---

## Ejercicio: varias sesiones en el mismo día

Cada sesión es una fila del log del día (la tabla "REGISTRO DEL DÍA" de la hoja
del mes, con `Registro = Ejercicio` y los minutos en la columna `ml / min`). La
fila diaria guarda el **resumen calculado**: la columna `Ejercicio` con los tipos
unidos por `+` y `Min ejerc.` con la suma de minutos. El análisis del mes sigue
leyendo esas dos columnas, así que no cambió nada de los reportes.

Para agregar una sesión suelta desde un atajo:

```
<URL>?action=addExercise&tipo=Gimnasio&min=60&date=2026-09-07&hora=19:30
```

| Parámetro | Ejemplo      | Qué hace                                       |
|-----------|--------------|------------------------------------------------|
| `tipo`    | `Gimnasio`   | Obligatorio. Qué ejercicio fue.                |
| `min`     | `60`         | Opcional. Sin minutos también es válido.       |
| `hora`    | `19:30`      | Opcional. Si falta, la hora actual.            |
| `date`    | `2026-09-07` | Opcional. Si falta, hoy.                       |

Cada llamada **suma** una sesión y recalcula el resumen del día.

`habitDay` con `ejercicio` / `ejercicioMin` sigue funcionando, pero escribe
directamente en la fila diaria sin pasar por el log: sirve para corregir el
resumen a mano, no para cargar sesiones. Si después se guarda el día desde el
formulario, el resumen se recalcula desde el log y pisa lo que se haya puesto
por ahí.
