// Sets up each PromptEnvy node when it is added to the graph.
import { api } from "../../../scripts/api.js";
import { app } from "../../../scripts/app.js";
import { setupClientCard } from "../director/client_info.js";
import { setupClientLoras } from "../director/client_loras.js";
import { openApiDebug } from "../editor/api_debug.js";
import { autocomplete } from "../editor/autocomplete.js";
import { setupAttached } from "./attached.js";
import { testCondition } from "./condition_store.js";
import { addNodeIcon } from "./node_icons.js";
import { setupPromptNode } from "./node_prompt.js";
import { onTextBox } from "./node_text.js";
import { addMenuItem, refreshAfter } from "./node_widgets.js";
import { widget } from "./prompt_node.js";
import { setupRepeater } from "./seed_repeater.js";
import { layoutSeeds, setupSeedNode } from "./seeds.js";
import { setupThiefReceiver } from "../thief/thief.js";
import { setupThiefAppearance } from "../thief/thief_appearance.js";
import { openThiefReadout } from "../thief/thief_readout.js";
import { triggers } from "./trigger.js";
import { enableDragging } from "../shared/windows.js";

const setupReceiver = node => setupThiefReceiver(node, () => app.rootGraph ?? app.graph ?? node.graph?.rootGraph ?? node.graph, enableDragging);
const setupTrigger = node => triggers(app, api).attach(node);

const setups = {
    PromptEnvy:setupPromptNode,
    EnvyousClient:setupClient,
    PromptEnvySweep:node => suggestIn(node, "positive", "negative", "values"),
    PromptEnvyCondition:setupCondition,
    EnvyLoadAdapter:setupAttached,
    EnvyAdaptationLoader(node) {
        setupAdapterSide(node);
        setupAttached(node);
    },
    EnvySeed:setupSeedNode,
    EnvySeedRepeater:setupRepeater,
    EnvyTrigger:setupTrigger,
    EnvyGo:setupTrigger,
    EnvyInfo(node) {
        const debug = node.addWidget("button", "API debug", null, () => openApiDebug(api, enableDragging), {serialize:false});
        addNodeIcon(debug, "bug", "refine");
    },
    EnvyThief:node => setupThiefAppearance(node, openThiefReadout),
    EnvyThiefWidget:setupReceiver,
    EnvyThiefKSampler:setupReceiver,
    EnvyThiefReceiver:setupReceiver,
    EnvyThiefReadWidget:setupReceiver,
};

export function setupNode(node) {
    if (Object.hasOwn(setups, node.comfyClass)) setups[node.comfyClass](node);
}

// Offer suggestions while typing in these text widgets.
function suggestIn(node, ...keys) {
    for (const key of keys) onTextBox(node, key, field => autocomplete(field, node, key, null, true));
}

const clientLabels = {name:"Name", mode:"Mode", director:"Director", seed_mode:"Seed Mode", seed_value:"Seed Value", family:"LoRA Family"};

function setupClient(node) {
    suggestIn(node, "template");
    for (const [key, label] of Object.entries(clientLabels)) if (widget(node, key)) widget(node, key).label = label;
    // Room for a few lines of text. Drag the node taller for more.
    const template = widget(node, "template");
    if (template) (template.options ??= {}).getMinHeight = () => 104;
    layoutSeeds(node);
    setupClientLoras(node);
    setupClientCard(node);
}

// The Test rule button, which shows the branch the rule would take or last took.
function setupCondition(node) {
    let revision = 0;
    const test = widget(node, "history_count");
    if (!test) return;
    test.callback = async () => {
        const ticket = ++revision;
        function show(label) {
            if (ticket !== revision) return;
            test.label = label;
            node.setDirtyCanvas(true, true);
        }
        try {
            show("Testing…");
            const data = await testCondition(api, node);
            show("Test · " + data[2]);
        } catch (error) {
            if (ticket !== revision) return;
            show("Test rule · check inputs");
            app.extensionManager?.toast?.add({severity:"warn",summary:"PromptEnvy Condition",detail:error.message,life:7000});
        }
    };
    const executed = node.onExecuted;
    node.onExecuted = function(message, ...args) {
        executed?.call(this, message, ...args);
        if (message?.promptenvy_branch?.length) {
            revision++;
            test.label = "Last run · " + message.promptenvy_branch[0];
            node.setDirtyCanvas(true,true);
        }
    };
    const changed = node.onWidgetChanged;
    node.onWidgetChanged = function(...args) {
        revision++;
        test.label = "Test rule";
        return changed?.apply(this,args);
    };
}

// Show the prompt side only when it is negative or asked for.
function setupAdapterSide(node) {
    const side = widget(node, "side");
    if (!side) return;
    const refresh = () => {
        side.hidden = !(node.properties?.promptEnvyShowSide || side.value === "negative");
        (side.options ??= {}).hidden = side.hidden;
        node.setDirtyCanvas?.(true, true);
    };
    refreshAfter(node, "configure", refresh);
    addMenuItem(node, () => ({
        content: side.hidden ? "Show prompt side" : "Hide prompt side",
        disabled: side.value === "negative",
        callback: () => {
            node.properties.promptEnvyShowSide = !!side.hidden;
            refresh();
        },
    }));
    refresh();
}
