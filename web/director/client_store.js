// Works out where an Envyous Client gets its seed, models and text from. client_info.js shows it.
import { directorName, hasAlias } from "./director_store.js";
import { widget } from "../nodes/prompt_node.js";
import { linkedSlot, seedSource, sourceLabel } from "../nodes/seeds.js";

const value = (node, name) => widget(node, name)?.value;
const text = (node, name) => String(value(node, name) ?? "").trim();
const active = node => ![2, 4].includes(node.mode);
const titleOf = node => node.title || node.comfyClass || node.type || "another node";

// Every node in the workflow, inside subgraphs too, because the server matches Directors across all of them.
export function workflowNodes(graph) {
    const seen = new Set(), nodes = [];
    (function add(part) {
        if (!part || seen.has(part)) return;
        seen.add(part);
        for (const node of part._nodes ?? []) {
            nodes.push(node);
            add(node.subgraph);
        }
    })(graph?.rootGraph ?? graph);
    return nodes;
}

// The node connected to an input, past any reroutes.
function source(node, input) {
    let from = node?.getInputNode?.(node.inputs?.findIndex(slot => slot.name === input) ?? -1);
    for (let i = 0; from?.type === "Reroute" && i < 32; i++) from = from.getInputNode(0);
    return from ?? null;
}

const files = {
    model:["unet_name", "ckpt_name", "model_name"],
    clip:["clip_name", "clip_name1", "clip_name2", "clip_name3", "ckpt_name"],
    vae:["vae_name", "ckpt_name"],
};
const baseName = path => path.split(/[\\/]/).at(-1).replace(/\.\w+$/, "");

// The file a MODEL, CLIP or VAE was loaded from, or the title of the node it comes from if there is no file to name.
function fileOf(node, kind, group) {
    const first = node;
    for (let i = 0; node && i < 32; i++) {
        const names = files[kind].map(name => value({widgets:node.widgets ?? []}, name)).filter(name => typeof name === "string" && name);
        if (names.length) return names.map(baseName).join(" + ");
        const loader = source(node, "adapter");
        if (loader) return adapterParts(loader, group)?.[kind]?.file ?? titleOf(first);
        node = source(node, kind);
    }
    return titleOf(first);
}

// What the node giving an adapter supplies: {model, clip, vae}, each with its file and the Envy Load Adapter that adds it.
// `open` means it is only Envy Load Adapters and lacks a model or CLIP, which a client takes from its Director.
function adapterParts(node, group, depth = 0) {
    if (!node || depth > 32) return null;
    const before = adapterParts(source(node, "adapter"), group, depth + 1);
    if (node.comfyClass !== "EnvyLoadAdapter") {
        // A client without an adapter of its own passes on its Director's.
        if (before) return {...before, open:false};
        if (node.comfyClass !== "EnvyousClient" || text(node, "mode") === "Standalone") return null;
        const others = groupOf(node);
        return others.directors.length === 1 && others.name !== group ? adapterParts(others.directors[0], others.name, depth + 1) : null;
    }
    const parts = {...before};
    for (const kind of Object.keys(files)) {
        const from = source(node, kind);
        if (from) parts[kind] = {file:fileOf(from, kind, group), loader:node};
    }
    parts.open = (before?.open ?? true) && !(parts.model && parts.clip);
    return parts;
}

// Every Director with a name of its own, and the clients following it.
export function broadcastGroups(graph) {
    const nodes = workflowNodes(graph).filter(active);
    const directors = nodes.filter(node => node.comfyClass === "PromptEnvy" && value(node, "broadcast"));
    return directors.map(director => ({name:directorName(director), director}))
        .filter(({name}) => name && directors.filter(node => directorName(node) === name).length === 1)
        .map(group => ({...group, clients:nodes.filter(node => node.comfyClass === "EnvyousClient" &&
            text(node, "mode") !== "Standalone" && directorName(node) === group.name)}));
}

function groupOf(client) {
    const name = directorName(client);
    const nodes = workflowNodes(client.graph).filter(active);
    const directors = nodes.filter(node => node.comfyClass === "PromptEnvy" && value(node, "broadcast"));
    return {name, everyDirector:directors, directors:directors.filter(node => directorName(node) === name),
        clients:nodes.filter(node => node.comfyClass === "EnvyousClient" && text(node, "mode") !== "Standalone" && directorName(node) === name)};
}

function seedRow(client, name, standalone, director) {
    const row = {key:"seed", label:"Seed", icon:"dice-three", kind:"write", node:director};
    const wired = linkedSlot(client) >= 0, shared = seedSource(client);
    if (wired) return {...row, text:"Receiving from " + titleOf(client.getInputNode(linkedSlot(client)) ?? {}), detail:"Connected by wire",
        node:client.getInputNode(linkedSlot(client))};
    if (shared) return {...row, text:"Receiving from " + sourceLabel(shared), detail:"The broadcast Envy Seed chosen under Seed source", node:shared};
    const own = value(client, "seed_value");
    if (standalone) return {...row, text:"Its own, " + own, detail:"Standalone clients don't follow a broadcaster", node:null};
    if (!director && value(client, "seed_mode") !== "fixed") return {...row, warn:true, text:"Missing", detail:`Needs one broadcaster named ${name}`};
    return {...row, ...{
        inherit:{text:"Receiving from " + name, detail:"The same seed as " + name},
        offset:{text:`Receiving from ${name}, plus ${own}`, detail:"The offset is set on this client"},
        fixed:{text:`Overriding ${name} with ${own}`, detail:"Seed Mode is fixed", override:true},
    }[value(client, "seed_mode")] ?? {text:`Receiving from ${name}, varied by name`, detail:"Mixed with this client's name, so clients differ but repeat with " + name}};
}

const kinds = {model:["Model", "cube"], clip:["CLIP", "text-aa"], vae:["VAE", "image"]};

function modelRows(client, name, standalone, director) {
    const used = client.outputs?.some(output => output.name === "adapter" && output.links?.length);
    const row = kind => ({key:kind, label:kinds[kind][0], icon:kinds[kind][1], kind:"direct"});
    if (!used) return ["model", "clip"].map(kind => ({...row(kind), quiet:true, text:"Not used",
        detail:"Connect the adapter output to Envy Adaptation Loader to use one"}));
    const loader = source(client, "adapter");
    const own = adapterParts(loader, name), shared = standalone ? null : adapterParts(source(director, "adapter"), name);
    const inherits = !loader || own?.open;
    const rows = [];
    for (const kind of Object.keys(kinds)) {
        const mine = own?.[kind], theirs = shared?.[kind];
        if (mine) rows.push({...row(kind), node:mine.loader, override:!!theirs,
            text:theirs ? `Overriding ${name} with ${mine.file}` : `${mine.file} from ${titleOf(mine.loader)}`,
            detail:theirs ? `${titleOf(mine.loader)} replaces ${theirs.file}` : "Connected to this client's adapter input"});
        else if (theirs && inherits) rows.push({...row(kind), node:theirs.loader, text:`Receiving ${theirs.file} from ${name}`,
            detail:"Loaded by " + titleOf(theirs.loader)});
        else if (kind !== "vae") rows.push({...row(kind), warn:true, text:"Missing",
            detail:loader && !inherits ? `Connect a ${kinds[kind][0]} to the Envy Load Adapter before ${titleOf(loader)}`
                : standalone ? "Connect Envy Load Adapter to this client" : `Connect a ${kinds[kind][0]} to Envy Load Adapter on ${name} or on this client`});
    }
    return rows;
}

function loraRow(client, name, standalone, director) {
    const template = text(client, "template"), count = template.match(/<lora:/gi)?.length ?? 0;
    const borrowed = !standalone && [`{{${name}.prompt}}`, `{{${name}.loras}}`].some(part => template.includes(part));
    const row = {key:"loras", label:"LoRAs", icon:"stack", kind:"direct", quiet:!count && !borrowed,
        text:(count || "None") + " in its text" + (borrowed ? `, plus ${name}'s` : ""),
        detail:borrowed ? `Its text includes ${name}'s prompt or LoRA tags` : "LoRAs come from this client's own text"};
    if (standalone || !director) return row;
    const own = text(client, "family"), family = own || String(director.properties?.promptEnvyFamily ?? "").trim();
    const rules = (director.properties?.promptEnvyMappings ?? []).filter(item => (hasAlias(item) || (item.source && (item.path || item.disabled))) &&
        String(item.family ?? "").trim().toLowerCase() === family.toLowerCase()).length;
    if (!family || !rules) return row;
    return {...row, quiet:false, node:director, text:`${row.text}, ${rules} ${rules === 1 ? "mapping" : "mappings"} for ${family}`,
        detail:`Mappings come from ${name}. The family is ${own ? "set on this client" : name + "'s default"}.`};
}

// The {{names}} a client's text uses and where each comes from.
function references(client, group, director) {
    const variables = (director?.properties?.promptEnvyVariables ?? []).map(item => item.name);
    const template = text(client, "template");
    const names = new Set([...template.matchAll(/\{\{([A-Za-z_]\w*(?:\.[A-Za-z_][\w-]*)?)\}\}/g)].map(match => match[1]));
    const unknown = {text:"Unknown", detail:"Not a variable or client of " + (group.name || "a broadcaster"), warn:true};
    return [...names].map(name => {
        const [first, part] = name.split(".");
        const peer = group.clients.find(node => node !== client && text(node, "name") === name);
        if (/^lora$/i.test(first) && part) return {name, text:"LoRA mapping from " + group.name, node:director};
        if (part) return first === group.name && director ? {name, text:`${group.name}'s resolved ${part}`, node:director} : {name, ...unknown};
        if (variables.includes(name)) return {name, text:"Variable from " + group.name, node:director};
        return peer ? {name, text:"Text of the client " + name, node:peer} : {name, ...unknown};
    });
}

// Everything the status card and info page show. `problem` is why the client can't run as it is.
export function clientStatus(client) {
    const group = groupOf(client), name = group.name || "its broadcaster", own = text(client, "name");
    const standalone = text(client, "mode") === "Standalone";
    const director = !standalone && group.directors.length === 1 ? group.directors[0] : null;
    const twins = group.clients.filter(node => text(node, "name") === own).length > 1;
    const problem = standalone ? ""
        : !group.directors.length ? `No PromptEnvy node broadcasts as “${group.name}”`
        : !director ? `${group.directors.length} PromptEnvy nodes broadcast as “${group.name}”`
        : twins ? `Another client is also named “${own}”` : "";
    return {
        name:own, standalone, director, problem,
        heading:problem || (standalone ? "Standalone" : "Following " + group.name),
        // Broadcasters to follow instead of a missing one.
        choices:standalone || group.directors.length ? [] : [...new Set(group.everyDirector.map(directorName))],
        rows:[seedRow(client, name, standalone, director), ...modelRows(client, name, standalone, director),
            loraRow(client, name, standalone, director)],
        references:standalone ? [] : references(client, group, director),
        outputs:(client.outputs ?? []).flatMap((output, slot) => output.links?.length
            ? (client.getOutputNodes?.(slot) ?? []).map(node => ({name:output.name, text:titleOf(node), node})) : []),
    };
}
