// Revisión del contenido de los videos verticales elegidos (11/11/2026, dueño: «JW Bradley pone una imagen por delante
// de un video buenísimo» y «Ness muestra un video horizontal pero el 2do es vertical»). El archivo dice 9:16, pero:
//   - «franjas»: es un video horizontal con barras negras arriba y abajo (Ness) → cuenta como apaisado;
//   - «foto»: es una foto quieta hecha video, unos segundos sin movimiento (JW Bradley) → cuenta como apaisado;
//   - «franjas-inicio» (11/12/2026, Radiante): abre con ≥ 2 s de horizontal con franjas aunque después sea vertical.
// En todos los casos (y si se ve horizontal) cuenta como NO vertical: el feed lo pone al final de la tarjeta (detrás de los
// reels de verdad y de las fotos). Lee sólo los primeros 8 s del video copiado (no toca Instagram). La medida y la regla
// están en revisar-contenido-medir.mjs (con tests).
// 18/11/2026 (motor de videos verticales, paso 2; diseño v3 §V1, Roberto r3): ya NO escribe videos_elegidos (su único
// escritor es ordenarGuardados, en tenedor/src/lib/seleccion-videos.ts). Guarda el veredicto en video_medida con fuente
// «contenido» (motivo franjas / foto / horizontal / franjas-inicio, vertical 0): manda sobre el MP4 9:16. Requiere la
// migración app 0030.
// 11/12/2026: al guardar un veredicto de un video que videos_elegidos todavía tiene como vertical, pide «ordenar ya» del
// local (cola_ordenar, migración app 0051; la atiende el cron tenedor-videos-orden cada 20 min con ordenarGuardados),
// así la tarjeta se reordena sin esperar la vuelta de 12 h de la cola de orientación.
// Los revisados se anotan en R2 (control/revision-contenido-<parte>.json) para no repetirlos.
// --repasar (recuperar veredictos perdidos): revisa también los ya anotados; no toca la lista de R2. Con --ids-archivo
// (lista commiteada en repaso/) o --ids; en el workflow se reparte en 4 partes y espera la ventana fuera del pico.
// Uso: node revisar-contenido.mjs [--partes 4 --parte k] [--minutos 45] [--max N] [--simular] [--repasar]
//        [--ids id1,id2 | --ids-archivo repaso/x.json] [--forzar]
//      node revisar-contenido.mjs --armar-cola [--partes 4] [--rearmar] [--ids-archivo …]   (job «cola»)
//      node revisar-contenido.mjs --esperar-ventana [--minutos-ventana 50] [--max-espera 330]  (job «esperar»)
// 18/11/2026 (infra ágil, etapa 5: topes a D1): la lista la arma UNA máquina (--armar-cola, job «cola») recorriendo
// videos_elegidos por clave en tramos de 1.000 y la deja en R2; las partes la leen de ahí.
// 11/12/2026 (GitHub largó el cron de las 09:20 UTC entre 8 y 17 h tarde, cayó en hora pico y la corrida salía sin hacer
// nada; 07/12 y 09-11/12 sin revisión): la cola corre a cualquier hora y SÓLO la revisión espera la ventana fuera del
// pico (job «esperar», una sola máquina). La cola armada se reusa 20 h (varios horarios de cron por día sin releer
// D1) y el job dice cuántos quedan sin revisar: si no queda ninguno, ni espera ni revisa.
import { appendFileSync, readFileSync } from "node:fs";
import { agotado, consultar, d1Base, enPico, guardarCola, guardarCursor, hash, horaAR, leerCola, leerCursor, resumenLecturas, salirSiPico } from "./d1.mjs";
import { medir } from "./revisar-contenido-medir.mjs";

const arg = (n, def) => {
  const i = process.argv.indexOf(n);
  return i > 0 ? process.argv[i + 1] : def;
};
const env = process.env;
const salida = (linea) => env.GITHUB_OUTPUT && appendFileSync(env.GITHUB_OUTPUT, `${linea}\n`);
const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));

// ---------- Esperar la ventana (no usa la base) ----------
if (process.argv.includes("--esperar-ventana")) {
  const margen = Number(arg("--minutos-ventana", 50)) * 60_000, tope = Date.now() + Number(arg("--max-espera", 330)) * 60_000;
  const libre = () => !enPico() && !enPico(new Date(Date.now() + margen));
  if (!libre()) console.log(`Hora pico de la app (${horaAR()} h de Buenos Aires): la revisión espera la ventana (11 a 15 y 19 a 24 h son pico).`);
  while (!libre()) {
    if (Date.now() > tope) {
      console.log("Se pasó el tope de espera: la revisión queda para la próxima corrida.");
      salida("listo=0");
      process.exit(0);
    }
    await espera(60_000);
  }
  console.log(`Ventana abierta (${horaAR()} h de Buenos Aires): sigue la revisión.`);
  salida("listo=1");
  process.exit(0);
}

const PARTES = Number(arg("--partes", 1)), PARTE = Number(arg("--parte", 0)), MINUTOS = Number(arg("--minutos", 45)), MAX = Number(arg("--max", Infinity));
const SIMULAR = process.argv.includes("--simular");
const REPASAR = process.argv.includes("--repasar");
const ARCHIVO_IDS = arg("--ids-archivo", "");
/** Lista de ids de un archivo del repo (repaso): JSON (arreglo) o uno por línea. */
const leerIds = (ruta) => {
  const t = readFileSync(ruta, "utf8").trim();
  return t.startsWith("[") ? JSON.parse(t).map(String) : t.split(/\r?\n/);
};
const IDS = [...new Set([...(arg("--ids", "") ?? "").split(","), ...(ARCHIVO_IDS ? leerIds(ARCHIVO_IDS) : [])].map((x) => x.trim()).filter(Boolean))];
for (const k of ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID", "D1_APP_ID"]) if (!env[k]) throw new Error(`Falta el secreto ${k}`);
const t0 = Date.now();
const CF = `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}`;
const aut = { authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}` };

const d1 = (sql, params = []) => consultar(sql, params);
const ARMAR_COLA = process.argv.includes("--armar-cola");
const control = (parte) => `${CF}/r2/buckets/tenedor-media/objects/control/revision-contenido-${parte}.json`;
async function leerHechos(parte = PARTE) {
  const r = await fetch(control(parte), { headers: aut });
  return r.ok ? new Set(await r.json().catch(() => [])) : new Set();
}
async function guardarHechos(s) {
  if (SIMULAR || REPASAR) return;
  await fetch(control(PARTE), { method: "PUT", headers: { ...aut, "content-type": "application/json" }, body: JSON.stringify([...s]) });
}

const NOMBRE_COLA = "revisar-contenido";
const REUSO_H = 20;
/**
 * Verticales elegidos con copia, recorriendo videos_elegidos por clave (tramos de 1.000) hasta el tope de filas. Si el
 * tope corta, el cursor (ia_config «revisar_contenido_cursor») hace que la corrida siguiente siga desde ahí.
 */
const CURSOR = "revisar_contenido_cursor";
async function armarCola() {
  const items = [];
  let completo = false;
  for (let k = (await leerCursor(CURSOR)).desde ?? ["", ""]; ; ) {
    const tramo = await d1(
      `WITH t AS (SELECT restaurante_id, publicacion_id, vertical FROM videos_elegidos WHERE (restaurante_id, publicacion_id) > (?, ?) ORDER BY restaurante_id, publicacion_id LIMIT 1000)
       SELECT t.publicacion_id AS id, t.restaurante_id, t.vertical, c.url FROM t LEFT JOIN videos_copia c ON c.publicacion_id = t.publicacion_id AND t.vertical = 1`,
      k,
    );
    items.push(...tramo.filter((f) => Number(f.vertical) === 1 && f.url && !String(f.id).startsWith("tv-")).map(({ vertical, ...x }) => x));
    if (tramo.length < 1000) {
      completo = true;
      break;
    }
    k = [tramo.at(-1).restaurante_id, tramo.at(-1).id];
    if (agotado()) {
      if (!SIMULAR) await guardarCursor(CURSOR, { desde: k });
      break;
    }
  }
  if (completo && !SIMULAR) await guardarCursor(CURSOR, { desde: null, vuelta_completa: true });
  console.log(`Cola: ${items.length} verticales con copia${completo ? "" : " (cortada por el tope de filas: sigue la próxima corrida)"} · ${resumenLecturas()}`);
  return items;
}

if (ARMAR_COLA) {
  if (IDS.length) {
    // Repaso: las partes leen la lista del archivo; acá sólo se cuenta.
    console.log(`Repaso: ${IDS.length} ids de ${ARCHIVO_IDS || "--ids"}`);
    salida(`items=${IDS.length}`);
    process.exit(0);
  }
  const vieja = process.argv.includes("--rearmar") ? null : await leerCola(NOMBRE_COLA, { cualquiera: true });
  const reusar = vieja && Date.now() - Date.parse(vieja.armada_en) < REUSO_H * 3_600_000;
  const items = reusar ? vieja.items : await armarCola();
  if (reusar) console.log(`Cola reusada (armada ${vieja.armada_en}, menos de ${REUSO_H} h): ${items.length} verticales, sin leer D1.`);
  await guardarCola(NOMBRE_COLA, items, reusar ? { armada_en: vieja.armada_en, reusada: true } : {});
  const hechos = await Promise.all(Array.from({ length: PARTES }, (_, p) => leerHechos(p)));
  const pendientes = items.filter((f) => !hechos[hash(f.id) % PARTES].has(f.id)).length;
  console.log(`Sin revisar: ${pendientes} de ${items.length}${pendientes ? "" : " (nada que hacer: ni espera ni revisa)"}`);
  salida(`items=${pendientes}`);
  process.exit(0);
}

salirSiPico(`revisar-contenido parte ${PARTE + 1}/${PARTES}`);
const hechos = await leerHechos();
let filas;
if (IDS.length) {
  const mios = PARTES > 1 ? IDS.filter((id) => hash(id) % PARTES === PARTE) : IDS;
  filas = [];
  // Por el índice videos_elegidos_publicacion, de a 100 (≈ 2 filas leídas por id).
  for (let i = 0; i < mios.length; i += 100)
    filas.push(
      ...(await d1(
        `SELECT e.publicacion_id id, e.restaurante_id, e.vertical, c.url FROM videos_elegidos e JOIN videos_copia c ON c.publicacion_id = e.publicacion_id WHERE e.publicacion_id IN (SELECT value FROM json_each(?))`,
        [JSON.stringify(mios.slice(i, i + 100))],
      )),
    );
  console.log(`Lista: ${IDS.length} ids · parte ${PARTE + 1}/${PARTES}: ${mios.length}, ${filas.length} con elegido y copia`);
} else if (PARTES > 1) {
  const guardada = await leerCola(NOMBRE_COLA);
  if (!guardada) {
    console.log("No está la cola de esta corrida en R2 (el job «cola» no la armó): nada que hacer.");
    process.exit(0);
  }
  filas = guardada.items;
} else filas = await armarCola();
const mias = filas.filter((f) => IDS.length || (hash(f.id) % PARTES === PARTE && (REPASAR || !hechos.has(f.id))));
console.log(`Verticales con copia: ${filas.length} · parte ${PARTE + 1}/${PARTES}: ${mias.length} por revisar (${hechos.size} ya revisados)`);
const total = { vertical: 0, franjas: 0, "franjas-inicio": 0, foto: 0, horizontal: 0, errores: 0, ordenar: 0 };
const pedidos = new Set();
let n = 0;
for (const f of mias) {
  if (n >= MAX || Date.now() - t0 > MINUTOS * 60_000) break;
  n++;
  const m = await medir(f.url);
  if (m.error) { total.errores++; console.log(`${f.id}: ${m.error}`); continue; }
  total[m.tipo] = (total[m.tipo] ?? 0) + 1;
  if (m.tipo !== "vertical") {
    console.log(`${f.id} (${f.restaurante_id}): ${m.tipo} · ${m.W}x${m.H} con imagen ${m.cw}x${m.ch} · ${m.quieto}/${Math.min(8, m.dur)} s quieto · 0-2 s ${m.inicio}`);
    if (!SIMULAR) {
      await d1(
        `INSERT INTO video_medida (publicacion_id, fuente, ancho, alto, vertical, motivo, medido_en) VALUES (?, 'contenido', ?, ?, 0, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
         ON CONFLICT (publicacion_id, fuente) DO UPDATE SET ancho = excluded.ancho, alto = excluded.alto, vertical = 0, motivo = excluded.motivo, medido_en = excluded.medido_en`,
        [f.id, m.cw, m.ch, m.tipo],
      );
      // «Ordenar ya» sólo si la tarjeta todavía lo tiene como vertical (la cola de la corrida diaria son todos verticales).
      if (Number(f.vertical ?? 1) === 1 && !pedidos.has(f.restaurante_id)) {
        const r = await d1Base(env.D1_APP_ID, "INSERT OR IGNORE INTO cola_ordenar (restaurante_id, por) VALUES (?, 'contenido')", [String(f.restaurante_id)]).catch((e) => {
          if (/overloaded|7429/i.test(e.message)) throw e; // base saturada: frena la parte
          console.log(`cola_ordenar: ${e.message}`);
          return null;
        });
        pedidos.add(f.restaurante_id);
        if (r) total.ordenar++;
      }
    }
  }
  hechos.add(f.id);
  if (n % 50 === 0) { await guardarHechos(hechos); console.log(`[${n}] ${JSON.stringify(total)}`); }
}
await guardarHechos(hechos);
console.log(`Listo (${n}): ${JSON.stringify(total)}${SIMULAR ? " · simulación, no escribió" : ""} · ${resumenLecturas()}`);
