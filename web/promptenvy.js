// Registers PromptEnvy with ComfyUI. Nodes are set up in node_setup.js and settings in settings.js.
import { api } from "../../scripts/api.js";
import { app } from "../../scripts/app.js";
import { setupSignals } from "./director/signals.js";
import { conditionHistory } from "./nodes/condition_store.js";
import { showWarning } from "./shared/console.js";
import { openEditor } from "./editor/editor.js";
import { loraCopyMenu } from "./lora/lora_copy.js";
import { mainMenu } from "./main_menu.js";
import { setupNodeIcons } from "./nodes/node_icons.js";
import { libraryButton } from "./nodes/node_prompt.js";
import { setupNode } from "./nodes/node_setup.js";
import { editorValue } from "./nodes/node_widgets.js";
import { watchSeeds } from "./nodes/seed_queue.js";
import { repeaterSelector } from "./nodes/seed_repeater.js";
import { seedSelector } from "./nodes/seeds.js";
import { logSetting, setupSettings } from "./settings.js";
import { watchTextGenOutputs } from "./nodes/textgen_outputs.js";
import { thiefSnapshot } from "./thief/thief_store.js";
import { triggers } from "./nodes/trigger.js";

// A hidden input whose value is worked out when the workflow is queued or saved.
const hidden = read => (node, name) => editorValue(node, name, () => read(node));

// Inputs that nodes declare in Python and fill in here.
const customWidgets = {
    ENVY_THIEF_DATA:hidden(node => thiefSnapshot(node, app.rootGraph ?? app.graph)),
    ENVY_INFO_PASSES:hidden(() => "[]"),
    ENVY_REPEATER_SOURCE:repeaterSelector,
    PROMPTENVY_SEED_SOURCE:seedSelector,
    PROMPTENVY_LOG_LORAS:hidden(() => app.ui.settings.getSettingValue(logSetting) === true),
    PROMPTENVY_VARIABLES:hidden(({properties}) => JSON.stringify({
        definitions:properties.promptEnvyVariables || [],
        family:properties.promptEnvyFamily || "", mappings:properties.promptEnvyMappings || [],
    })),
    PROMPTENVY_RECIPE:hidden(node => node.properties.promptEnvyRecipe || ""),
    PROMPTENVY_LIBRARY:libraryButton,
    PROMPTENVY_HISTORY_COUNT(node, name) {
        const field = node.addWidget("button", name, "", () => {}, {serialize:true});
        field.label = "Test rule";
        field.serializeValue = () => conditionHistory(api, node);
        return {widget:field};
    },
};

app.registerExtension({
    name: "PromptEnvy.Preview",
    ...mainMenu(app, api, openEditor),
    getNodeMenuItems:node => loraCopyMenu(app, app.canvas, node),
    getCanvasMenuItems:canvas => loraCopyMenu(app, canvas),
    getCustomWidgets:() => customWidgets,
    setup() {
        setupNodeIcons(app);
        window.EnvyTrigger = triggers(app, api);
        const signalQueued = setupSignals(api), textGenQueued = watchTextGenOutputs(app, api);
        watchSeeds(app, api, (...job) => {
            signalQueued(...job);
            textGenQueued?.(...job);
        });
        const warn = detail => showWarning(app, detail);
        setupSettings(app, api, warn);
        // Problems a node worked around while the workflow kept running.
        api.addEventListener("promptenvy-warning", ({detail}) => warn(detail.message));
    },
    nodeCreated:setupNode,
});
