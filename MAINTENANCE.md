# Mantenimiento

Cómo mantener Hanzi SRS sin Claude Code: arrancarlo, probarlo, desplegarlo, actualizar
dependencias, cuidar los datos y arreglar el CI. Todo se hace con Node, npm, git y, opcionalmente,
la CLI de GitHub (`gh`).

> Los _hooks_ de `.claude/` (Prettier/ESLint al editar, `tsc` + tests al terminar) solo se
> ejecutan dentro de Claude Code. Sin Claude, esas comprobaciones las haces tú con la secuencia de
> [antes de hacer commit](#antes-de-hacer-commit). `CLAUDE.md` sigue siendo útil como resumen de
> las reglas de arquitectura.

## Arrancar el proyecto

Requisitos: **Node 24** (`.nvmrc`; `package.json` exige `>=24.0.0` y `.npmrc` tiene
`engine-strict`, así que npm se niega con otra versión) y npm.

```sh
nvm use                # o instala Node 24 a mano
npm ci                 # instala exactamente lo del package-lock.json
npm run dev            # servidor de desarrollo
```

Para probar la PWA y el modo sin conexión usa la versión de producción, nunca `dev`:

```sh
npm run build          # tsc -b + vite build → dist/
npm run preview        # http://localhost:4173/hanzi-srs/
```

Recuerda que en el iPhone la app instalada en la pantalla de inicio y Safari tienen almacenamiento
separado.

## Tests y comprobaciones

| Comando                 | Qué hace                                                                                                     |
| ----------------------- | ------------------------------------------------------------------------------------------------------------ |
| `npm test`              | Todos los tests (Vitest): dominio, base de datos con fake-indexeddb, importadores, pantallas y servidor MCP. |
| `npm run test:watch`    | Tests en modo vigilancia mientras programas.                                                                 |
| `npm run test:coverage` | Tests + umbral de cobertura (≥ 80 % en `src/domain`, `src/db`, `src/importers` y `mcp`).                     |
| `npm run lint`          | ESLint sin warnings permitidos.                                                                              |
| `npm run format`        | Prettier reescribe los archivos; `format:check` solo comprueba.                                              |
| `npm run typecheck`     | `tsc -b` (app, Node y MCP).                                                                                  |
| `npm run test:hooks`    | Tests de los scripts de `.claude/hooks/` (no están en el CI).                                                |

Un solo archivo o un solo test: `npx vitest run src/domain/merge.test.ts` o
`npx vitest run -t "nombre del test"`.

Los tests de propiedades de la fusión usan 500 casos y una semilla fija en el CI; para probar más:
`FC_RUNS=10000 npx vitest run src/domain/merge.property.test.ts` (en PowerShell:
`$env:FC_RUNS=10000; npx vitest run src/domain/merge.property.test.ts`). `FC_SEED` cambia la
semilla.

### Antes de hacer commit

La misma secuencia que el CI:

```sh
npm ci && npm run lint && npm run format:check && npm run test:coverage && npm run build
```

Commits pequeños con [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`,
`fix:`, `test:`, `docs:`, `chore:`). Código, comentarios y commits en inglés.

### Reglas que no hay que romper

- `src/db/schema.ts`: `DB_VERSIONS` solo crece. Nunca cambies una versión publicada; añade otra
  (con `upgrade` si cambian filas) y un test de migración.
- Formato de copia de seguridad: si cambia, sube `BACKUP_SCHEMA_VERSION`, añade un paso en
  `BACKUP_MIGRATIONS` y tests. Si no, las copias antiguas de los usuarios dejarían de restaurarse.
- `src/domain/` no usa React, Dexie ni `Date.now()`; el reloj y los UUID entran por parámetro.
- `ReviewLog` nunca se modifica ni se borra; las entidades se borran con `deletedAt`.

## Despliegue

El despliegue es automático: cada `push` a `main` ejecuta `.github/workflows/ci.yml`
(`npm ci → lint → format:check → test:coverage → build`) y, si todo pasa, publica `dist/` en
GitHub Pages: <https://alexandrusolovei8.github.io/hanzi-srs/>. Los pull requests ejecutan las
comprobaciones pero no despliegan.

```sh
git push origin main
gh run list --limit 3          # estado de las últimas ejecuciones
gh run watch                   # seguir la ejecución en curso
```

En GitHub, **Settings › Pages › Source** tiene que seguir en **GitHub Actions**.

La app se actualiza sola en los dispositivos (`registerType: 'autoUpdate'` del service worker) la
próxima vez que se abra con conexión. Los datos de los usuarios no se tocan al desplegar; los
cambios de esquema se aplican con las migraciones de `DB_VERSIONS`.

### Volver a una versión anterior

No reescribas el historial de `main`. Revierte el commit (o el merge) que rompió algo y sube el
revert; el CI despliega la versión corregida:

```sh
git revert <commit>            # para un merge: git revert -m 1 <merge-commit>
git push origin main
```

Cuidado: si la versión que revierte ya había migrado la base de datos a una versión nueva de
`DB_VERSIONS`, la versión antigua no podrá abrirla. En ese caso arregla hacia delante en vez de
revertir.

## Actualizar dependencias con seguridad

Las versiones están fijadas exactas (`.npmrc` con `save-exact`). No uses `npm update`, ni
`overrides`, ni `npm install` sin nombrar un paquete: cambian el lockfile de golpe.

Para cada paquete, de uno en uno:

1. **Mira qué hay.** `npm outdated` lista lo desactualizado.
2. **Investiga la versión nueva** antes de instalarla:
   ```sh
   npm view <paquete>@<versión> license engines peerDependencies dependencies
   npm view <paquete> time --json      # fecha de publicación de cada versión
   ```
   - Espera a que la versión (y sus dependencias nuevas) tenga **al menos 14 días**: da tiempo a
     que se detecte un paquete comprometido.
   - Lee el changelog si es una versión mayor.
   - Comprueba que `engines` y `peerDependencies` encajan con Node 24, React 19 y TypeScript 6.0.
3. **Instala solo ese paquete** con versión exacta:
   ```sh
   npm install <paquete>@<versión>          # o -D para devDependencies
   ```
4. **Revisa el diff del lockfile** (`git diff package-lock.json`): solo deberían cambiar ese
   paquete y sus dependencias. Si cambia mucho más, deshazlo (`git checkout package.json
package-lock.json && npm ci`).
5. `npm audit` y la secuencia completa de [antes de hacer commit](#antes-de-hacer-commit).
6. Un commit por paquete: `chore(deps): bump <paquete> to <versión>`, con el motivo en el cuerpo.
   Si es una dependencia de producción nueva, explica por qué hace falta y actualiza
   [THIRD_PARTY.md](THIRD_PARTY.md).

Restricciones conocidas (también en `CLAUDE.md`):

- `typescript` se queda en 6.0.x: `typescript-eslint` exige `<6.1`.
- `jsdom` se queda en 29.x: la 30 necesita Node ≥ 24.15.
- Pendiente en `ROADMAP.md`: actualizar `cross-spawn` (aviso de seguridad, a partir del
  2026-12-12) y añadir `@modelcontextprotocol/client` (no antes del 2026-12-14).

### Licencias de terceros al actualizar

El build genera `THIRD_PARTY_LICENSES.txt` (se ve en la app en **Settings › Open-source
licences**) con la licencia de cada paquete que acaba en el bundle. Casi todo se detecta solo,
pero hay paquetes que el build no ve porque entran por otro camino. Están en una lista fija,
`EXTRA_PACKAGES` en `scripts/licenses/thirdPartyLicenses.ts`:

- **Al actualizar `vite-plugin-pwa`** (o Workbox): revisa los cuatro paquetes `workbox-*` de la
  lista. Si el lockfile cambia sus versiones, falla `extraPackages.test.ts`; si el service worker
  pasa a usar otros módulos de Workbox, falla `build.test.ts`. Actualiza la lista con lo que
  diga el test.
- **Al actualizar `tailwindcss`**: actualiza también su versión en la lista.
- **Si el build falla con "has no LICENSE file and no copyright notice"**: un paquete nuevo del
  bundle no trae su licencia. Busca el texto de la licencia antes de publicar (o quita la
  dependencia); no desactives la comprobación.
- Después, actualiza las tablas de [THIRD_PARTY.md](THIRD_PARTY.md) (no se generan solas).

**GitHub Actions** están fijadas a un SHA de commit con la etiqueta en un comentario
(`uses: actions/checkout@<sha> # v7.0.1`). Para actualizar una, busca el SHA de la etiqueta nueva y
cambia ambos:

```sh
git ls-remote --tags https://github.com/actions/checkout 'v7.*'
```

(Si la etiqueta es anotada, usa la línea terminada en `^{}`, que apunta al commit.)

## Copias de seguridad y restauración

**El código** está en GitHub (`origin`). Basta con tener el repositorio clonado; `npm ci`
reconstruye `node_modules`.

**Los datos de estudio** no están en ningún servidor: viven en el navegador de cada dispositivo.
La guía de uso explica el procedimiento para usuarios ([español](docs/GUIA_DE_USO.es.md),
[inglés](docs/USER_GUIDE.md)). En resumen:

- **Exportar:** _Export backup_ en la pantalla principal → archivo `hanzi-srs-backup-AAAA-MM-DD.json`.
  Guárdalo fuera del dispositivo.
- **Comprobar una copia sin tocar nada:** _Restore backup…_ → elige el archivo. La pantalla muestra
  fecha, mazos, palabras, tarjetas y repasos sin escribir nada; sal con _‹ Home_ sin confirmar.
- **Restaurar:** _Restore backup…_ → marcar la casilla → _Replace all data_. Reemplaza todo.
- **Fusionar** dos dispositivos: _Merge backup…_ en los dos sentidos. La última fusión se puede
  deshacer (_Undo merge…_).
- Los ajustes y el tema seleccionado no van en las copias.

**Nunca subas copias reales ni material de clase al repositorio.** Las listas de vocabulario
personales van en `private/`, que está en `.gitignore`. Los tests usan solo datos sintéticos.

El servidor MCP lee copias de una carpeta de datos fuera del repositorio (`HANZI_DATA_DIR`, ver
[docs/mcp.md](docs/mcp.md)).

## Si falla el CI

1. **Mira qué paso falló:**
   ```sh
   gh run list --limit 5
   gh run view <id> --log-failed
   ```
   (o en la pestaña **Actions** del repositorio).
2. **Reprodúcelo en local** con el mismo comando y Node 24:

| Paso falla              | Qué suele ser                                                        | Qué hacer                                                                                                |
| ----------------------- | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `npm ci`                | `package.json` y `package-lock.json` no coinciden, o versión de Node | `npm install` del paquete concreto en local, revisa el diff y sube el lockfile; comprueba `.nvmrc`.      |
| `npm run lint`          | Errores de ESLint                                                    | `npx eslint --fix <archivo>` y corrige a mano lo que quede.                                              |
| `npm run format:check`  | Archivos sin formatear                                               | `npm run format` y commit.                                                                               |
| `npm run test:coverage` | Un test falla o la cobertura baja de 80 %                            | `npx vitest run <archivo>`; si la cobertura baja, añade tests al código nuevo.                           |
| `npm run build`         | Errores de tipos (`tsc -b`) o de Vite                                | `npm run typecheck` en local.                                                                            |
| Deploy                  | Permisos o configuración de Pages                                    | Comprueba **Settings › Pages › Source: GitHub Actions** y vuelve a lanzar: `gh run rerun <id> --failed`. |

3. **Si un test falla solo a veces** (intermitente), no lo reintentes hasta que pase: ejecútalo
   muchas veces solo (`npx vitest run <archivo> -t "<nombre>"` en bucle) y busca la condición de
   carrera. Ya pasó una vez con `MergeScreen` (documentado en `ROADMAP.md`).
4. **Si falla algo que no has tocado** (por ejemplo, una Action o el runner), vuelve a lanzarlo con
   `gh run rerun <id> --failed`. Si sigue fallando, revisa si hubo cambios en las Actions fijadas o
   en `ubuntu-latest`.

Mientras el CI esté en rojo, la versión publicada sigue siendo la última que pasó: el despliegue
solo ocurre si todo lo anterior pasa.

## Otras tareas

- **Iconos de la app:** edita `public/icon.svg` y ejecuta `npm run generate-pwa-assets`; sube los
  PNG generados en `public/`.
- **Plantillas CSV:** `public/templates/`. Las comprueba `src/importers/templates.test.ts`.
- **Servidor MCP:** se prueba con `npm test`; uso en [docs/mcp.md](docs/mcp.md) y reglas de
  seguridad en [docs/mcp-security.md](docs/mcp-security.md).
