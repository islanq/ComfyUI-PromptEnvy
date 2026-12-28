// Shared server requests.
import assert from "node:assert/strict";
import { postJSON, queuedJob, readReply } from "../web/shared/requests.js";

let sent, reply;
const api = {fetchApi:async (url, options) => { sent = {url, ...options}; return reply; }};
const json = (body, status = 200) => new Response(JSON.stringify(body), {status});

reply = json({saved:true});
const {signal} = new AbortController();
assert.equal(await postJSON(api, "/x", {a:1}, {method:"PATCH", signal}), reply);
assert.deepEqual(sent, {url:"/x", method:"PATCH", headers:{"Content-Type":"application/json"}, body:'{"a":1}', signal});
assert.deepEqual(await readReply(reply), {saved:true});
await assert.rejects(readReply(json({error:"Choose a name"}, 400), "Failed"), {message:"Choose a name"});
await assert.rejects(readReply(json({}, 500), "Failed"), {message:"Failed"});

reply = json({"a/b":{outputs:{}}});
assert.deepEqual(await queuedJob(api, "a/b", {cache:"no-store"}), {outputs:{}});
assert.deepEqual(sent, {url:"/history/a%2Fb", cache:"no-store"});
reply = json({});
assert.equal(await queuedJob(api, "a"), undefined, "not in the history yet");
reply = json({}, 500);
assert.equal(await queuedJob(api, "a"), undefined);
