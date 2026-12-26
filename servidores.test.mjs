import test from "node:test";
import assert from "node:assert/strict";
import { frenoPorServidor, SinRespuesta } from "./servidores.mjs";
const u = (h, i = 1) => `https://${h}.cdninstagram.com/${i}.jpg`;
const correr = (cola, falla) => {
  const f = frenoPorServidor();
  const r = { bien: 0, mal: 0, salteados: 0, corte: false };
  for (const x of cola) {
    if (r.corte) break;
    if (f.saltear(x)) { r.salteados++; continue; }
    const e = falla(x);
    if (e) { r.mal++; r.corte = f.mal(x, e); } else { r.bien++; f.bien(x); }
  }
  return r;
};
test("26/12: un servidor caído al frente de la cola no traba el resto", () => {
  const cola = [...Array.from({ length: 12 }, (_, i) => u("akl1", i)), ...Array.from({ length: 500 }, (_, i) => u("eze1", i))];
  assert.deepEqual(correr(cola, (x) => (x.includes("akl1") ? new SinRespuesta("fetch failed") : null)), { bien: 500, mal: 2, salteados: 10, corte: false });
});
test("sin red: tres servidores distintos seguidos cortan", () => {
  const r = correr(Array.from({ length: 50 }, (_, i) => u("s" + (i % 10), i)), () => new SinRespuesta("fetch failed"));
  assert.equal(r.corte, true); assert.equal(r.mal, 3);
});
test("otros errores (R2, D1, 500) cortan a los 3 seguidos como siempre", () => {
  const r = correr(Array.from({ length: 9 }, (_, i) => u("eze1", i)), () => new Error("Instagram 500"));
  assert.equal(r.corte, true); assert.equal(r.mal, 3);
});
test("una bajada buena entre medio reinicia la cuenta", () => {
  let n = 0;
  assert.equal(correr(Array.from({ length: 30 }, (_, i) => u("eze1", i)), () => (++n % 3 ? new Error("x") : null)).corte, false);
});
import { bajar } from "./servidores.mjs";
const L = "https://scontent-akl1-1.cdninstagram.com/v/a.jpg?oe=1&oh=2";
test("servidor caído: baja por la dirección general, con la misma ruta y firma, una sola vez", async () => {
  const v = [];
  const r = await bajar(L, async (x) => { v.push(x); if (x.includes("akl1")) throw new TypeError("fetch failed"); return { status: 200 }; });
  assert.equal(r.status, 200); assert.deepEqual(v, [L, L.replace("scontent-akl1-1", "scontent")]);
});
test("caídos los dos: SinRespuesta; un 403 o 429 vuelve tal cual, sin segundo intento", async () => {
  await assert.rejects(bajar(L, async () => { throw new TypeError("fetch failed"); }), SinRespuesta);
  for (const status of [403, 429]) { let n = 0; assert.equal((await bajar(L, async () => (n++, { status }))).status, status); assert.equal(n, 1); }
});
test("un link de otro sitio no se cambia", async () => {
  const v = []; await assert.rejects(bajar("https://otro.test/a.jpg", async (x) => { v.push(x); throw new Error("x"); }), SinRespuesta); assert.equal(v.length, 1);
});
