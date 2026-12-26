// Freno por errores de los directos de Instagram (26/12/2026). Los links apuntan a muchos servidores; desde GitHub alguno
// puede no responder (el 26/12 scontent-akl1-1: «fetch failed»). Antes, tres links seguidos de ESE servidor cortaban la parte
// entera y, como la cola va por vencimiento, volvían a quedar primeros: 1.161 contenidos trabados con el resto sano.
//   · un servidor que no responde 2 veces se saltea hasta el final de la corrida; no cuenta para el corte;
//   · 3 errores seguidos en servidores DISTINTOS, o de otra clase (R2, D1, ffmpeg), cortan igual que siempre.
export const TOPE_SERVIDOR = 2;
export const TOPE_SEGUIDOS = 3;
const host = (u) => {
  try {
    return new URL(u).host;
  } catch {
    return "";
  }
};
/** Error de red al bajar (sin respuesta del servidor), marcado por quien hace la bajada. */
export class SinRespuesta extends Error {}

export function frenoPorServidor() {
  const caidas = new Map();
  let seguidos = 0;
  let hostsSeguidos = new Set();
  return {
    saltear: (url) => (caidas.get(host(url)) ?? 0) >= TOPE_SERVIDOR,
    bien(url) {
      seguidos = 0;
      hostsSeguidos = new Set();
      caidas.delete(host(url));
    },
    /** Anota el error; true = cortar la corrida. */
    mal(url, error) {
      if (error instanceof SinRespuesta && host(url)) {
        caidas.set(host(url), (caidas.get(host(url)) ?? 0) + 1);
        hostsSeguidos.add(host(url));
        return hostsSeguidos.size >= TOPE_SEGUIDOS;
      }
      return ++seguidos >= TOPE_SEGUIDOS;
    },
    caidos: () => [...caidas].filter(([, n]) => n >= TOPE_SERVIDOR).map(([h]) => h),
  };
}

const GENERAL = "scontent.cdninstagram.com";
/** Baja el link; si su servidor no responde, prueba UNA vez el mismo link por la dirección general de Instagram. */
export async function bajar(url, traer = fetch, tope = 120_000) {
  const pedir = (u) => traer(u, { signal: AbortSignal.timeout(tope) });
  const h = host(url);
  try {
    return await pedir(url);
  } catch (e) {
    if (/^scontent[^.]*\.cdninstagram\.com$/.test(h) && h !== GENERAL) {
      try {
        return await pedir(url.replace(h, GENERAL));
      } catch {
        // cae al error de abajo
      }
    }
    throw new SinRespuesta(`${h}: ${e instanceof Error ? e.message : e}`);
  }
}
