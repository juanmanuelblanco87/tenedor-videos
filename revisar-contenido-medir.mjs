// Medida de un video para revisar-contenido.mjs (separada el 11/12/2026 para poder probarla con node --test sin red ni
// base). Lee los primeros 8 s con ffmpeg: cropdetect (recuadro con imagen; reset 0 = el recuadro sólo crece, es la
// unión de todo lo visto hasta ese cuadro) y freezedetect (movimiento).
//
// Veredictos (los que no son «vertical» se guardan en video_medida, fuente «contenido», vertical 0):
//   · franjas: el recuadro que más se repite en los 8 s es apaisado (horizontal con barras negras en un MP4 9:16);
//   · foto: quieto ≥ 85 % de lo leído;
//   · horizontal: el archivo mismo es apaisado;
//   · franjas-inicio (11/12/2026, caso Radiante de Recoleta: reel con 3 s de intro horizontal con franjas y después
//     vertical; el recuadro más repetido de los 8 s daba vertical): la apertura es lo primero que se ve en el feed.
//     Regla: el recuadro acumulado hasta los 2 s (unión de TODOS los cuadros de 0 a 2 s) es una franja de ancho
//     completo (≥ 90 % del ancho) y apaisada (ancho ≥ 0,95 × alto). Que sea la unión hace que alcance con un solo
//     cuadro de imagen alta en esos 2 s para que NO cuente: un cartel breve (< 2 s) seguido del reel no se marca, y un
//     cartel de texto (más angosto que el cuadro) tampoco, aunque dure más. Si el video dura menos de 2,5 s no se mira.
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const ejecutar = promisify(execFile);
export const LEER_S = 8;
export const INICIO_S = 2;

/** Clasifica con la salida de ffmpeg (stderr). Pura: la usan los tests con salidas reales guardadas. */
export function clasificar(stderr, { inicio = INICIO_S } = {}) {
  const dur = Number(stderr.match(/Duration: (\d+):(\d+):([\d.]+)/)?.slice(1).reduce((a, x, i) => a + Number(x) * [3600, 60, 1][i], 0) ?? 0);
  const tam = stderr.match(/Stream #\S+: Video: .*?, (\d{2,5})x(\d{2,5})/);
  if (!tam) return { error: "no se pudo leer" };
  const W = Number(tam[1]), H = Number(tam[2]);
  const util = (w, h) => w > W * 0.3 && h > H * 0.1; // ignora los cuadros negros de transición (recortes absurdos)
  // El recuadro que más se repite y el acumulado al final de la apertura (último cuadro con t ≤ inicio).
  const cuenta = {};
  let ini = null;
  for (const m of stderr.matchAll(/(?: t:([\d.]+)[^\n]*?)?crop=(\d+):(\d+):\d+:\d+/g)) {
    const w = Number(m[2]), h = Number(m[3]), t = m[1] === undefined ? null : Number(m[1]);
    if (t !== null && t <= inicio + 1e-6) ini = { t, w, h };
    if (util(w, h)) cuenta[`${w}x${h}`] = (cuenta[`${w}x${h}`] ?? 0) + 1;
  }
  const [cw, ch] = (Object.entries(cuenta).sort((a, b) => b[1] - a[1])[0]?.[0] ?? `${W}x${H}`).split("x").map(Number);
  const congelado = [...stderr.matchAll(/freeze_duration: ([\d.]+)/g)].reduce((a, m) => a + Number(m[1]), 0);
  const abierto = /freeze_start: [\d.]+(?![\s\S]*freeze_end)/.test(stderr); // sigue quieto hasta el final de lo leído
  const leido = Math.min(LEER_S, dur || LEER_S);
  const quieto = congelado + (abierto ? leido - Number([...stderr.matchAll(/freeze_start: ([\d.]+)/g)].pop()?.[1] ?? leido) : 0);
  let tipo = H > W && cw >= ch * 0.95 ? "franjas" : quieto >= leido * 0.85 ? "foto" : H < W ? "horizontal" : "vertical";
  let caja = [cw, ch];
  const franjaInicial = H > W && dur >= inicio + 0.5 && ini && ini.t >= inicio - 0.25 && util(ini.w, ini.h) && ini.w >= W * 0.9 && ini.w >= ini.h * 0.95;
  if (tipo === "vertical" && franjaInicial) {
    tipo = "franjas-inicio";
    caja = [ini.w, ini.h];
  }
  return { tipo, W, H, cw: caja[0], ch: caja[1], dur, quieto: Math.round(quieto * 10) / 10, inicio: ini ? `${ini.w}x${ini.h}@${ini.t}` : null };
}

/** Mide los primeros 8 s del video (URL o archivo). */
export async function medir(url) {
  const { stderr } = await ejecutar("ffmpeg", ["-hide_banner", "-v", "info", "-t", String(LEER_S), "-i", url, "-vf", "cropdetect=24:2:0,freezedetect=n=0.003:d=3", "-an", "-f", "null", "-"], {
    timeout: 90_000,
    maxBuffer: 20 * 1024 * 1024,
  }).catch((e) => ({ stderr: String(e.stderr ?? e) }));
  return clasificar(stderr);
}
