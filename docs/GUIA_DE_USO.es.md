# Hanzi SRS — Guía de uso

_English version: [USER_GUIDE.md](USER_GUIDE.md)_

La aplicación está en inglés. En esta guía los botones y mensajes aparecen **en negrita y tal como
se ven en la pantalla**, con su traducción la primera vez.

## Qué es la aplicación

Hanzi SRS te ayuda a memorizar palabras en chino —los caracteres (hanzi), su pinyin y su
significado— con tarjetas que repasas un poco cada día.

Usa la **repetición espaciada**: cada vez que ves una tarjeta indicas cuánto te ha costado
recordarla, y la aplicación programa el siguiente repaso justo antes de que la olvides. Las palabras
que dominas vuelven pocas veces; las que te cuestan vuelven pronto.

Todo lo que añades se queda **en tu dispositivo**, salvo que configures la sincronización en la
nube, así que la sección de [copias de seguridad](#copias-de-seguridad-léelo) es importante.

**¿Solo quieres probarla?** En una instalación nueva, toca **Load HSK1 Demo Deck (20 words)**
(cargar el mazo de ejemplo HSK1) en la pantalla principal; también está en **Import words** y en
**Settings**.

## Instalarla en el iPhone

1. Abre **Safari** y entra en <https://alexandrusolovei8.github.io/hanzi-srs/>.
2. Toca el botón **Compartir** y después **Añadir a pantalla de inicio** y **Añadir**.
3. A partir de ahora, abre la aplicación desde su icono **Hanzi SRS** en la pantalla de inicio.

> **Usa siempre el icono.** En el iPhone, la aplicación abierta desde la pantalla de inicio y la
> misma página abierta en una pestaña de Safari guardan **datos separados**. Las palabras que
> importes en una no aparecen en la otra.

Después de la primera visita, la aplicación también se abre sin conexión a internet.

En un ordenador, basta con abrir la misma dirección en el navegador.

## Primeros pasos: importar tus palabras

La aplicación no trae palabras. Las añades desde una hoja de cálculo guardada como **archivo CSV**.

### 1. Preparar el archivo CSV

La primera fila es la cabecera, con los nombres de las columnas en inglés. Solo `hanzi` es
obligatoria:

| hanzi | pinyin | meaning | tags         |
| ----- | ------ | ------- | ------------ |
| 你好  | nǐ hǎo | hola    | saludo\|hsk1 |
| 谢谢  | xièxie | gracias |              |
| 朋友  |        | amigo   | personas     |

- **pinyin** puede llevar tildes de tono (`nǐ hǎo`) o números (`ni3 hao3`). Si lo dejas vacío, la
  aplicación lo rellena.
- **meaning** (significado) es el texto que quieras, en el idioma que quieras. Si lo dejas vacío,
  se queda vacío.
- **tags** (etiquetas) son opcionales; separa varias con `|`.

Lo más fácil es partir de una plantilla. En la pantalla de importar hay enlaces a ellas
(**Template (comma)**, separada por comas, y **Template (semicolon, Excel ES/EU)**, separada por
punto y coma, la que espera Excel en español), y también están en el repositorio:
[plantilla con comas](../public/templates/hanzi-srs-template.csv) ·
[plantilla con punto y coma](../public/templates/hanzi-srs-template-semicolon.csv).

Guarda el archivo como **CSV UTF-8**. En Excel: **Archivo › Guardar como** y elige
**CSV UTF-8 (delimitado por comas)**, no el "CSV (delimitado por comas)" normal. Con la
configuración regional española Excel usa `;` en vez de `,`; no pasa nada, la aplicación lo
detecta. Todas las reglas (Numbers, Google Sheets, límites, qué significa cada estado) están en
[import-format.md](import-format.md) (en inglés).

### 2. Importarlo

1. En la pantalla principal, toca **Import words** (importar palabras).
2. **1. CSV file** — elige tu archivo.
3. **2. Deck** (mazo) — elige un mazo que ya exista, o **New deck…** (mazo nuevo) y escribe un
   nombre en **New deck name** (al principio se rellena con el nombre del archivo). Un mazo es un
   grupo de palabras, por ejemplo una lección.
4. Toca **Preview** (vista previa).

Si el archivo tiene algún problema (codificación incorrecta, falta la cabecera…), la aplicación
muestra **✕ The file was not imported** (no se ha importado) y explica qué corregir.

### 3. Revisar la vista previa y confirmar

Todavía no se ha guardado nada. La vista previa muestra un resumen y una fila por palabra, cada una
con un estado:

| Estado      | Qué significa                                                               | ¿Se importa?                       |
| ----------- | --------------------------------------------------------------------------- | ---------------------------------- |
| + New       | Todavía no está en el mazo.                                                 | sí                                 |
| ↺ Restore   | Una palabra que habías borrado de este mazo; vuelve.                        | sí                                 |
| = Duplicate | Repetida en el archivo, o ya está en el mazo con los mismos datos.          | no                                 |
| ≠ Changed   | Ya está en el mazo, pero el archivo trae otro pinyin/significado/etiquetas. | solo si marcas la casilla de abajo |
| ✕ Error     | Hanzi vacío, sin caracteres chinos o con celdas de más.                     | no                                 |
| ⚠ Warning   | Algo que conviene revisar (normalmente el pinyin). La fila se importa.      | sí                                 |

- Si tu pinyin no coincide con la sugerencia de la aplicación, la fila lleva un aviso y tu pinyin
  **se mantiene tal como lo escribiste**. Toca **Use suggestion** (usar sugerencia) en esa fila si
  prefieres el de la aplicación.
- El pinyin generado por la aplicación aparece marcado como **generated**.
- Si hay palabras **Changed**, marca **Update the changed words (…) with the file's data**
  (actualizar las palabras cambiadas con los datos del archivo) para aplicar los datos nuevos.

Toca **Import N words** (importar N palabras) para guardar, o **Back** (atrás) para elegir otro
archivo. Al final verás **✓ Imported into …** con cuántas palabras se han añadido, restaurado,
actualizado y omitido. Toca **Done** (hecho) o **Import more files** (importar más archivos).

Puedes elegir varios archivos a la vez y ponerlos todos en un mazo (**One deck for all files**) o
un mazo por archivo, con el nombre del archivo (**One deck per file**). Un archivo con errores
aparece en **Not imported** con el motivo, y los demás se importan igualmente.

Importar dos veces el mismo archivo no crea duplicados.

## Estudiar cada día

En la pantalla principal ves lo que te espera hoy, por ejemplo **12 cards due** (12 tarjetas
pendientes) y "3 new · 2 learning · 7 to review" (nuevas · en aprendizaje · para repasar), además
de **Reviewed today: …** (repasado hoy).

**Topic** (tema), encima de los contadores cuando ya tienes mazos, te permite estudiar
**All decks** (todos los mazos) o los mazos que quieras: tócalo y marca o desmarca cada mazo. Si
desmarcas el último, o marcas todos, vuelve a **All decks**. El repaso y la práctica libre lo
siguen.

Toca **Start review** (empezar repaso), o **Continue review** (continuar) si dejaste una sesión a
medias.

### La pantalla de repaso

Arriba: **‹ Home** para salir, el título **Review** y tres números: tarjetas nuevas (azul), en
aprendizaje (rojo) y para repasar (verde) que quedan.

1. Ves el hanzi. Intenta recordar su pinyin y su significado.
2. Toca **Show answer** (mostrar respuesta). Aparecen el pinyin y el significado (o "No meaning
   yet" si la palabra no tiene significado).
3. Sé sincero y toca uno de los cuatro botones:

| Botón     | Úsalo cuando…                                      |
| --------- | -------------------------------------------------- |
| **Again** | no lo recordabas o te has equivocado.              |
| **Hard**  | lo has recordado, pero con mucho esfuerzo o dudas. |
| **Good**  | lo has recordado tras pensarlo un momento normal.  |
| **Easy**  | lo sabías al instante, sin pensar.                 |

**Good** debería ser tu respuesta más habitual. **Again** hace que la tarjeta vuelva pronto,
normalmente en la misma sesión; los demás botones la alejan en el tiempo.

Debajo de cada botón ves cuándo volvería la tarjeta (`10m`, `1d`, `4d`…). La barra de arriba
indica cuánto llevas de la sesión. En un ordenador, `Espacio` o `Intro` muestran la respuesta,
`1`–`4` responden y `Z` deshace.

### Deshacer

Después de cada respuesta aparece una barra **Rated …** (has respondido …) con un botón **Undo**
(deshacer) durante **5 segundos**. Tócalo si te has equivocado de botón: la tarjeta vuelve con la
respuesta oculta. Pasados esos segundos (o al responder la siguiente tarjeta o salir), la respuesta
se guarda y ya no se puede deshacer.

### Al terminar

- **Session complete** (sesión completada) — un resumen (tarjetas, nuevas, respuestas por botón,
  tiempo). Toca **Done**.
- **Only learning cards are left** (solo quedan tarjetas en aprendizaje) — algunas tarjetas que
  acabas de aprender vuelven en unos minutos. Quédate en la pantalla y la siguiente aparecerá
  cuando le toque (**Check again** comprueba en el momento), o toca **Home** y vuelve más tarde.
- **Nothing to review right now** (nada que repasar ahora) — has terminado por hoy.
- **Daily review limit reached (…). Change it in Settings** (límite diario de repasos alcanzado) —
  mira [Ajustes](#ajustes).

### Tarjetas de escritura

Cuando ya has visto una palabra en el repaso, la aplicación también puede pedirte que la
**escribas**. Hay tarjetas de escritura para las palabras de hasta 4 caracteres que tienen
significado (no para las que llevan la etiqueta `sentence` o `morpheme`).

1. La tarjeta dice **Write the word** (escribe la palabra) y muestra el pinyin y el significado.
2. Escribe el hanzi con el dedo en el recuadro de abajo (una cuadrícula te ayuda a situarlo). Usa
   **Undo stroke** para borrar el último trazo o **Clear** para empezar de nuevo.
3. Toca **Show answer**. El hanzi correcto aparece encima de tu dibujo, que se queda como lo
   dejaste.
4. Compara y evalúate con **Again / Hard / Good / Easy**, igual que antes.

La aplicación no comprueba tus trazos: decides tú si lo has hecho bien. Los dibujos no se guardan
nunca.

## Práctica libre

**Free practice** (práctica libre), en la pantalla principal, te deja estudiar todo lo que quieras
**sin afectar a tu programación**: no se guarda nada.

1. Elige **Recognition** (reconocimiento: ves el hanzi y recuerdas pinyin y significado) o
   **Writing** (escritura: ves pinyin y significado y escribes el hanzi). La escritura está
   disponible cuando ya has visto algunas palabras en el repaso.
2. Las tarjetas llegan en tandas aleatorias de hasta 20 del tema actual. **Show answer** y
   evalúate; **Again** manda la tarjeta al final de la tanda para que la vuelvas a ver.
3. **Finish** (terminar, arriba a la derecha) acaba la tanda cuando quieras.
4. Al final, **Practice finished** muestra cómo te ha ido. Toca **Practice … more** para otra
   tanda, **Change mode** (cambiar de modo) o **Done**.

## Palabras y mazos

**Words & decks** (palabras y mazos), en la pantalla principal, lista tus palabras. Elige un mazo o
busca por hanzi, pinyin (no hacen falta los tonos) o significado. Puedes editar una palabra,
borrarla o borrar un mazo entero (la aplicación pregunta antes).

## Estadísticas

**Statistics** (estadísticas) muestra tu racha actual y la mejor, la retención de los últimos 30
días, un calendario de actividad de 12 semanas, las tarjetas que tocan en los próximos 7 días y las
palabras que más te cuestan.

## Ajustes

Toca **Settings** (ajustes) al final de la pantalla principal. Cambia un valor y toca **Save**
(guardar). **Reset to defaults** vuelve a los valores iniciales (después hay que tocar **Save**).
Si sales con cambios sin guardar, la aplicación pregunta **Discard changes?** (¿descartar los
cambios?): **Discard** (descartar) o **Keep editing** (seguir editando).

| Ajuste                      | Por defecto | Rango  | Qué hace                                                                                                                                                                           |
| --------------------------- | ----------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Desired retention (%)**   | 90          | 70–99  | Retención deseada: la probabilidad de recordar una tarjeta cuando vuelve. Más alta = repasos más frecuentes; más baja = menos repasos pero olvidas más.                            |
| **New cards per day**       | 20          | 0–200  | Cuántas tarjetas ves por primera vez cada día (lectura y escritura juntas, todos los mazos). 0 = ninguna nueva.                                                                    |
| **Maximum reviews per day** | 200         | 0–9999 | Máximo de tarjetas de repaso al día, todos los mazos. Las que superan el límite esperan a los días siguientes. 0 = ningún repaso.                                                  |
| **Day cutoff hour**         | 4           | 0–23   | La hora a la que empieza un nuevo día de estudio (así, estudiar a la 1 de la madrugada cuenta como el día anterior). Los contadores y límites de hoy se reinician a la nueva hora. |

**Appearance** (apariencia: claro, oscuro o el del sistema) se aplica al momento.

Los ajustes **se guardan solo en este dispositivo y no van en las copias de seguridad**. Si usas
dos dispositivos, pon los mismos valores en los dos.

## Copias de seguridad (léelo)

> **Tus palabras y tu progreso solo existen en tu dispositivo.** iOS puede borrar los datos de las
> aplicaciones web en algunas situaciones (por ejemplo, cuando queda poco espacio), y solo un
> archivo de copia de seguridad puede recuperarlos. Exporta una copia con regularidad y guarda el
> archivo fuera de la aplicación.

### Exportar una copia

El recuadro **Backup** de la pantalla principal muestra **Last backup: never / today / N days
ago** (última copia: nunca / hoy / hace N días). A los 7 días (o si nunca has hecho una) el
recuadro se vuelve naranja con un recordatorio.

1. Toca **Export backup** (exportar copia).
2. La aplicación crea un archivo con un nombre como `hanzi-srs-backup-2026-12-01.json` y te ofrece
   compartirlo o guardarlo. Guárdalo fuera de la aplicación: en una nube, en tu ordenador, en un
   correo a ti mismo.
3. Si la aplicación muestra **Save backup file** (guardar archivo de copia), tócalo para elegir
   dónde guardarlo.

El mensaje bajo el botón confirma el resultado (**Backup saved.**, **Backup downloaded…** o
**Export cancelled. No backup was saved.**, es decir: guardada, descargada o cancelada).

La copia contiene tus mazos, palabras, tarjetas y todo el historial de repasos. **No** incluye los
ajustes ni el tema seleccionado.

### Restaurar una copia (reemplazarlo todo)

Úsalo en un dispositivo nuevo o si la aplicación ha perdido sus datos.

1. Toca **Restore backup…** (restaurar copia) y elige el archivo `.json`.
2. Revisa el resumen (cuándo se creó, mazos, palabras, tarjetas, repasos).
3. Lee el aviso **This replaces ALL data on this device.** (esto reemplaza TODOS los datos de este
   dispositivo), marca **I understand that all data on this device will be replaced.** y toca
   **Replace all data** (reemplazar todos los datos).

Todo lo que había en el dispositivo se borra y se sustituye por el contenido del archivo. Si el
archivo no es una copia válida, verás **✕ Nothing was restored** (no se ha restaurado nada) y tus
datos no se tocan.

### Fusionar una copia (combinar dos dispositivos)

**Merge backup…** (fusionar copia) combina una copia con lo que hay en este dispositivo: no se
reemplaza nada, ganan los cambios más recientes y se conservan todos los repasos. Sirve para
mantener al día dos dispositivos (por ejemplo, el móvil y el ordenador):

1. En el dispositivo **A**: **Export backup**. Pasa el archivo al dispositivo **B**.
2. En el dispositivo **B**: **Merge backup…**, elige el archivo, revisa la lista de
   **Changes on this device** (cambios en este dispositivo), marca **I have checked the changes.
   Merge this backup into the data on this device.** y toca **Merge**.
3. En el dispositivo **B**: **Export backup**. Pasa el archivo al dispositivo **A**.
4. En el dispositivo **A**: **Merge backup…** con ese archivo.

Ahora los dos dispositivos tienen las mismas palabras y el mismo progreso. Los ajustes no se
sincronizan.

Conviene saber:

- **Importa cada CSV en un solo dispositivo** y pasa las palabras al otro con Merge o Restore. Si
  importas el mismo CSV en los dos, la fusión ve dos copias de cada palabra y se queda solo con la
  modificada más recientemente, aunque la otra tenga tu progreso.
- Si la fusión fuera a dejar inactivas palabras estudiadas o a ocultar palabras, la vista previa
  las enumera en **Check before merging** (revisa antes de fusionar) y pide marcar una casilla más.
- **Deshacer una fusión:** mientras la aplicación guarda una copia de los datos de antes de la
  última fusión, la pantalla de fusionar muestra **Last merge: …** con **Undo merge…**. Te dice qué
  perderías (repasos y cambios hechos desde entonces) y después eliges **Undo merge** (deshacer) o
  **Keep the merged data** (conservar los datos fusionados). **Save pre-merge copy** guarda esa
  copia como archivo; **Discard undo copy** la borra para liberar espacio. Solo se puede deshacer
  la última fusión.

## Preguntas frecuentes y problemas habituales

**Han desaparecido mis palabras.**
Comprueba que has abierto la aplicación desde el icono de la pantalla de inicio y no desde Safari
(tienen datos separados). Si los datos se han borrado de verdad, usa **Restore backup…** con tu
última copia.

**"The file is not UTF-8 text…"** (el archivo no es texto UTF-8)
Vuelve a guardar la hoja como **CSV UTF-8** (mira [Preparar el archivo
CSV](#1-preparar-el-archivo-csv)) e impórtala de nuevo. Mientras tanto no se ha importado nada.

**"The first row looks like a word…, not a header."** (la primera fila parece una palabra, no una
cabecera)
Añade arriba del todo una fila de cabecera (`hanzi,pinyin,meaning,tags`).

**El pinyin de una palabra correcta sale con aviso.**
Las sugerencias de pinyin de la aplicación no conocen todos los tonos neutros; por ejemplo, 朋友
`péngyou` recibe un aviso. Si tu pinyin es correcto, ignora el aviso: se guarda tal como lo
escribiste.

**¿Cómo corrijo el significado o el pinyin de una palabra?**
Abre **Words & decks**, busca la palabra y toca **Edit** (editar). Para cambiar muchas a la vez,
corrige tu CSV, vuelve a importarlo en el mismo mazo y marca **Update the changed words** en la
vista previa.

**¿Cómo borro una palabra o un mazo?**
En **Words & decks**. Elige un mazo para poder borrarlo entero.

**¿Por qué "Writing" sale desactivado en la práctica libre?**
Una palabra necesita significado, como mucho 4 caracteres, y haberla visto al menos una vez en el
repaso.

**Solo veo unas pocas tarjetas nuevas al día.**
Es el ajuste **New cards per day** (20 por defecto). Súbelo en Ajustes si quieres más.

**Estudié a las 2 de la madrugada y contó para el día anterior.**
Es la **Day cutoff hour** (las 4 de la madrugada por defecto). Cámbiala en Ajustes.

**"The scheduler could not be loaded. Check your connection and reopen the app."** (no se pudo
cargar el planificador)
Conéctate a internet, cierra la aplicación del todo y vuelve a abrirla.

**¿Puedo usarla también en el ordenador?**
Sí, en cualquier navegador moderno. Para mantener el ordenador y el móvil al día, usa
[Fusionar](#fusionar-una-copia-combinar-dos-dispositivos) en los dos sentidos.

**¿Se envían mis datos a algún sitio?**
Solo si configuras la [sincronización en la nube](sync-setup.md), que envía tus datos a tu propio
proyecto de Supabase. Si no, tus palabras se quedan en el almacenamiento del navegador de cada
dispositivo y en las copias que decidas guardar.
