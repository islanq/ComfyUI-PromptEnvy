import assert from "node:assert/strict";
import {setupInspector, monitorSetting} from "../web/inspector/inspector_recorder.js";
const api = new EventTarget();
let setting, reads = 0;
setupInspector(api, {
    addSetting(value) { setting = value; },
    getSettingValue(key) { return key === monitorSetting; }
}, () => {});
assert.equal(setting.defaultValue, false);
api.fetchApi = async () => { reads++; return Response.json({job:{prompt:[0,"job",{}]}}); };
async function run(id) {
    for (const event of ["execution_start","execution_success"])
        api.dispatchEvent(new CustomEvent(event,{detail:{prompt_id:id}}));
    await new Promise(resolve => setTimeout(resolve,280));
}
await run("job");
assert.equal(reads,1);
setting.onChange(false);
await run("off");
assert.equal(reads,1);
