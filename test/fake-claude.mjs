#!/usr/bin/env node
// Stand-in for the `claude` command: every answer "costs" 0.01 USD and 0.4 % of the 5-hour limit. State in $FAKE_CLAUDE_STATE.
import fs from "node:fs";
const args = process.argv.slice(2), state = process.env.FAKE_CLAUDE_STATE;
const answers = () => (fs.existsSync(state) ? fs.statSync(state).size : 0);
if (args.includes("--version")) console.log("9.9.9 (fake)");
else if (args.includes("--input-format")) {
  process.stdin.once("data", (d) => {
    const q = JSON.parse(d);
    const w = (x) => ({ utilization: Math.floor(x), utilization_precise: +x.toFixed(1), resets_at: "2030-01-01T00:00:00Z" });
    console.log(JSON.stringify({ type: "system", subtype: "init" }));
    console.log(JSON.stringify({ type: "control_response", response: { subtype: "success", request_id: q.request_id, response: { subscription_type: "max", rate_limits_available: true, rate_limits: { five_hour: w(20 + answers() * 0.4), seven_day: w(5 + answers() * 0.05) } } } }));
  });
} else {
  process.stdin.resume().on("end", () => {
    fs.appendFileSync(state, "x"); // one byte per answer: safe with several processes at once
    const result = JSON.stringify({ reaccion: "ok", hallazgos: [], accion: { tipo: "terminar", motivo: "ok" }, veredicto: { volveria: 5, recomendaria: 5, entendio_que_es: "si", abandono: "no", resumen: "ok", cita: "ok" }, hallazgos_finales: [], resumen_segmento: "ok", temas: [], resumen_ejecutivo: "ok", prioridades: [] });
    console.log(JSON.stringify({ result, usage: { input_tokens: 10, output_tokens: 10 }, total_cost_usd: 0.01 }));
  });
}
