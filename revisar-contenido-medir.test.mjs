// node --test revisar-contenido-medir.test.mjs · salidas REALES de ffmpeg (recortadas a las líneas que usa clasificar)
// guardadas en pruebas/revisar-contenido/ el 11/12/2026: videos de la app y 3 armados con ffmpeg (lavfi).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { clasificar } from "./revisar-contenido-medir.mjs";

const caso = (n) => clasificar(readFileSync(new URL(`./pruebas/revisar-contenido/${n}.txt`, import.meta.url), "utf8"));

test("Radiante (Recoleta, ig-sc:DcUThRvv74j): 3 s de intro horizontal con franjas y después vertical → franjas-inicio", () => {
  const m = caso("radiante-intro-franjas");
  assert.equal(m.tipo, "franjas-inicio");
  assert.deepEqual([m.cw, m.ch], [480, 270]);
});

test("Lab de Juju (ig-sc:DYXoQGQJRSa): horizontal con franjas todo el video → franjas (como antes)", () => {
  assert.equal(caso("lab-de-juju-franjas").tipo, "franjas");
});

test("foto quieta (17853661377146620) → foto (como antes)", () => {
  assert.equal(caso("foto-quieta").tipo, "foto");
});

test("reel con cartel 4:5 de promo al arrancar (ig-sc:DeR6Fgbg_yK, 480×602 en 480×854) → vertical", () => {
  assert.equal(caso("cartel-4x5-vertical").tipo, "vertical");
});

test("cartel de texto angosto 2,5 s sobre negro y después el reel → vertical (no es una franja de ancho completo)", () => {
  assert.equal(caso("sintetico-cartel-texto-2-5s").tipo, "vertical");
});

test("franja horizontal breve (1,2 s) y después el reel → vertical (en los 2 s ya apareció imagen alta)", () => {
  assert.equal(caso("sintetico-franja-1-2s").tipo, "vertical");
});

test("medio segundo negro y 3 s de franja → franjas-inicio (el negro de arranque no salva)", () => {
  assert.equal(caso("sintetico-negro-y-franja-3s").tipo, "franjas-inicio");
});

const linea = (t, w, h) => ` t:${t} crop=${w}:${h}:0:0`;
const cabecera = (dur, W = 480, H = 854) => `  Duration: 00:00:${dur}, start: 0.000000\n  Stream #0:0: Video: h264, yuv420p, ${W}x${H}, 30 fps\n`;

test("video de menos de 2,5 s: no se mira la apertura", () => {
  const s = cabecera("02.10") + [0.5, 1, 1.5, 2].map((t) => linea(t, 480, 270)).join("\n");
  assert.equal(clasificar(s).tipo, "franjas"); // el recuadro más repetido ya es la franja
  const s2 = cabecera("02.10") + [0.5, 1, 1.5, 2].map((t) => linea(t, 480, 270)).join("\n") + "\n" + Array.from({ length: 10 }, (_, i) => linea(2.05 + i / 100, 480, 854)).join("\n");
  assert.equal(clasificar(s2).tipo, "vertical");
});

test("sin marcas de tiempo (salida vieja) se comporta como antes", () => {
  const s = cabecera("10.00") + Array.from({ length: 20 }, () => " crop=480:854:0:0").join("\n");
  assert.equal(clasificar(s).tipo, "vertical");
  assert.equal(clasificar("nada").error, "no se pudo leer");
});
