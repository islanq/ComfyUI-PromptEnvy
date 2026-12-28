import { button, element, field, iconButton } from "../shared/components.js";
import { loraPicture, pathKey, stackTags } from "./lora_store.js";
import { showPrompt } from "../shared/ui.js";

// Saved sets of LoRAs. collection() stores a change and resolves to true once saved.
export function stackPanel({api, find, tags, collection, add, replace}) {
    let stacks;
    const name = field("input", "Stack name", {type:"text", maxLength:100, placeholder:"Name for the LoRAs in your prompt", required:true});
    const save = button("Save current stack", null, {type:"submit", icon:"floppy-disk", className:"pe-button-accept"});
    const avoid = element("input", {type:"checkbox", checked:true});
    const cards = element("div", {className:"pe-stack-cards"});
    const panel = element("section", {className:"pe-lora-view"},
        element("form", {className:"stack", onsubmit:saveCurrent}, name, save), cards,
        element("label", {}, avoid, " Skip LoRAs already in the prompt when adding"));

    async function saveCurrent(event) {
        event.preventDefault();
        const title = name.value.trim();
        const overwrite = stacks?.some(stack => stack.name === title);
        if (overwrite && !await showPrompt({title:"Replace stack", message:"Replace “" + title + "” with the LoRAs in your prompt?",
            event:{currentTarget:save}, action:"Replace"})) return;
        if (await collection("save", {name:title, tags:tags().map(tag => tag[0]), overwrite:!!overwrite})) name.value = "";
    }
    function row([tag, path]) {
        const item = find(path);
        const picture = element("span", {className:"pe-stack-picture"});
        const src = item && loraPicture(api, item);
        if (src) picture.append(element("img", {src, alt:"", loading:"lazy", onerror:event => event.target.remove()}));
        const off = /^<lora-off/i.test(tag);
        const line = element("li", {title:item ? path : path + "\nNot found in your LoRA folders"}, picture,
            element("span", {textContent:item?.label ?? pathKey(path).split("/").pop()}),
            element("small", {textContent:(item ? "" : "missing · ") + (off ? "off · " : "") + tag.slice(0, -1).split(":").slice(2).join(" / ")}));
        line.toggleAttribute("data-dim", off || !item);
        return line;
    }
    function card(stack) {
        const title = element("b", {textContent:stack.name});
        const head = element("header", {}, title, element("small", {textContent:stack.tags.length + (stack.tags.length === 1 ? " LoRA" : " LoRAs")}));
        function rename() {
            const input = field("input", "New name for " + stack.name, {type:"text", maxLength:100, value:stack.name, required:true});
            head.replaceChildren(element("form", {className:"stack", onsubmit:event => {
                event.preventDefault();
                collection("rename", {old_name:stack.name, name:input.value.trim()});
            }}, input, button("Save", null, {type:"submit", icon:"floppy-disk"}), button("Cancel", () => draw(stacks))));
            input.select();
        }
        const action = (label, title, run, props) => button(label, run, {title, ariaLabel:label + " " + stack.name, ...props});
        const small = (name, label, title, run, kind) => iconButton(name, label + " " + stack.name, run, {title, kind});
        return element("article", {className:"pe-stack-card"}, head, element("ul", {}, ...stackTags(stack.tags.join(" ")).map(row)),
            element("footer", {},
                action("Add", "Add these LoRAs to the prompt", () => add(stack.tags, avoid.checked), {icon:"plus-circle", className:"pe-button-primary"}),
                action("Replace", "Swap the prompt's LoRAs for these", () => replace(stack.tags), {icon:"swap", kind:"write"}),
                small("pencil-simple", "Rename", "Rename this stack", rename),
                small("trash", "Delete", "Delete this stack", async event => {
                    if (await showPrompt({title:"Delete stack", message:"Delete “" + stack.name + "”? Your LoRA files stay.", event, action:"Delete", danger:true}))
                        collection("delete", {name:stack.name});
                }, "remove")));
    }
    function draw(next = stacks) {
        if (!next) return;
        stacks = next;
        cards.replaceChildren(...stacks.map(card));
        if (!stacks.length) cards.append(element("p", {textContent:"No stacks yet. Add LoRAs to your prompt, then name and save them here."}));
    }
    return {panel, name, draw, update() {
        const count = tags().length;
        save.disabled = !count;
        save.title = count ? "Save the " + count + " in your prompt" : "Add a LoRA to your prompt first";
    }};
}
