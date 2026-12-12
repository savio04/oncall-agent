import { chmodSync, writeFileSync } from "node:fs"
import { join } from "node:path"

export const fakeSessionId = "11111111-1111-4111-8111-111111111111"

/**
 * Fake `claude` for tests (no network, no cost).
 *  - prompt "sleep": writes its pid to <directory>/pid and stays idle until killed
 *  - prompt "edit...": creates new.txt in the cwd; "secret...": creates .env;
 *    "fail...": ends with an error result
 *  - anything else: echoes {argv, cwd, prompt} in a text event and succeeds (cost 0.001)
 */
export function createFakeClaude(directory: string): string {
  const path = join(directory, "fake-claude.mjs")
  writeFileSync(
    path,
    `#!/usr/bin/env node
import { writeFileSync } from "node:fs";
let s=""; process.stdin.on("data",d=>s+=d).on("end",()=>{
  const out=(o)=>console.log(JSON.stringify(o));
  const argv=process.argv.slice(2);
  const i=argv.indexOf("--session-id"); const r=argv.indexOf("--resume");
  const sid = r>=0 ? argv[r+1] : (i>=0 ? argv[i+1] : "${fakeSessionId}");
  out({type:"system",subtype:"init",session_id:sid});
  if (s==="sleep") { writeFileSync(${JSON.stringify(join(directory, "pid"))}, String(process.pid)); setTimeout(()=>{},60000); return; }
  if (s.startsWith("edit")) writeFileSync("new.txt", "new content\\n");
  if (s.startsWith("secret")) writeFileSync(".env", "TOKEN=1\\n");
  if (s.startsWith("fail")) { out({type:"result",subtype:"error_during_execution",is_error:true,result:"x",session_id:sid,total_cost_usd:0,permission_denials:[]}); return; }
  out({type:"assistant",message:{content:[{type:"text",text:JSON.stringify({argv,cwd:process.cwd(),prompt:s})}]}});
  out({type:"result",subtype:"success",is_error:false,result:"ok",session_id:sid,total_cost_usd:0.001,permission_denials:[]});
});`,
  )
  chmodSync(path, 0o755)

  return path
}
