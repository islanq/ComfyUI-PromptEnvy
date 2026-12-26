import assert from "node:assert/strict";
import {mainMenu} from "../web/main_menu.js";

const calls = [], notices = [];
const app = {extensionManager: {toast: {add: note => notices.push(note)}}};
let response;
const menu = mainMenu(app, {fetchApi: async (url, options) => {
    calls.push({url, options});
    return response;
}});
function command(path, label) {
    const id = menu.menuCommands.find(item => item.path[0] === path).commands[0];
    const action = menu.commands.find(item => item.id === id);
    assert.equal(action.label, label);
    return action.function;
}
const reboot = command("File", "⟳ Reboot ComfyUI");
globalThis.window = {location: {hostname: "remote.example"}, confirm: () => false};
await reboot();
assert.equal(calls.length, 0);
window.confirm = () => true;
response = {status: 403, ok: false};
await reboot();
assert.equal(calls.length, 1);
assert.equal(calls[0].url, "/manager/reboot");
assert.equal(calls[0].options.method, "POST");
assert.equal(notices.at(-1).severity, "error");

const refresh = command("Edit", "Refresh EnvyPrompt Wildcards");
const field = new EventTarget();
let names, synced;
field.addEventListener("pe-wildcards", event => names = event.detail);
const panel = {open: true, querySelector: () => ({value: "style/night"}), syncFiles: (...args) => synced = args};
globalThis.document = {querySelectorAll: selector => selector === "textarea" ? [field] : [panel]};
response = {ok: true, json: async () => ({names: ["day"], revision: null})};
await refresh();
assert.match(calls.at(-1).url, /name=style%2Fnight/);
assert.equal(calls.at(-1).options.cache, "no-store");
assert.deepEqual(names, ["day"]);
assert.deepEqual(synced, [["day"], "style/night", null]);
assert.equal(notices.at(-1).severity, "success");

window.location.hostname = "127.0.0.1";
response = {ok: true, status: 202, json: async () => ({token: "test"})};
await reboot();
assert.equal(calls.at(-2).url, "/promptenvy/reboot-token");
assert.equal(calls.at(-1).url, "/promptenvy/reboot");
assert.equal(calls.at(-1).options.headers["X-PromptEnvy-Reboot-Token"], "test");
assert.equal(notices.at(-1).severity, "info");

const opened = [];
const shortcuts = mainMenu(app, {}, node => opened.push(node));
const binding = shortcuts.keybindings[0];
const preview = shortcuts.commands.find(c => c.id === binding.commandId).function;
const first = {comfyClass:"PromptEnvy"}, second = {...first};
app.canvas = {graph:{_nodes:[first]}, selected_nodes:{}};
preview();
app.canvas.graph._nodes.push(second);
preview();
app.canvas.selected_nodes = {2:second};
preview();
assert.equal(opened.length, 2);
assert.equal(opened[0], first);
assert.equal(opened[1], second);

const restart = shortcuts.keybindings.find(b => b.combo.key === "r");
assert.deepEqual(restart, {commandId:"PromptEnvy.Reboot", combo:{key:"r", ctrl:true, alt:true}});
assert(shortcuts.commands.some(c => c.id === restart.commandId));
