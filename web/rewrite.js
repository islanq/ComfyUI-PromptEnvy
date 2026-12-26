import { button, element, field, setOptions } from "./components.js";
import { providers } from "./local_ai.js";
import { gpuPicker, modelDebug, modelSearch, nativeMonitor, thinkingBox } from "./model_controls.js";
import { modelOption, pathOption } from "./model_paths.js";
import { generateLocalAI, protectRewrite, readRewrite, requestLocalAI, saveRewrite } from "./rewrite_store.js";
import { savedAt } from "./save_notice.js";
import { stashSelection } from "./stash_store.js";
import { createModal, movableGrip, styleClose } from "./ui.js";
import { referencePanel, visionTemplates } from "./vision.js";
import { contextPreview, systemPromptControls, zenControls } from "./zen_controls.js";

export function attachRewrite(dialog, templates, fields, api, checkpoint, count, editorLayout, scriptSettings, {quick = false, surrounding = {}} = {}) {
    const panel = element("div", {className:"pe-rewrite", popover:"auto", role:"dialog", ariaLabel:"Selection tools"});
    panel.innerHTML = '<button>Rewrite</button><button>Expand</button><button>Condense</button>' +
        '<button>Alternatives</button><button>Custom</button><button>Model</button><button>Cancel</button>' +
        '<div hidden><select aria-label="Rewrite provider"></select><button>Discover</button>' +
        '<select aria-label="Rewrite model"></select></div>' +
        '<div hidden><textarea aria-label="Describe the edit" placeholder="Describe the edit"></textarea>' +
        '<select aria-label="Saved instructions"></select><button>Save</button><button>Remove</button><button>Run</button></div>' +
        '<small role="status"></small><div data-rewrites></div>';
    dialog.append(panel);
    const [settings, custom] = panel.querySelectorAll("div");
    const [provider, model, presets] = panel.querySelectorAll("select");
    setOptions(provider, providers);
    const instructions = custom.querySelector("textarea");
    const status = panel.querySelector("small"), results = panel.querySelector("[data-rewrites]");
    const [rewrite, expand, condense, alternatives, edit, setup, cancel, discover, save, remove, run] = panel.querySelectorAll("button");
    const debug = modelDebug(cancel, editorLayout);
    const live = element("p");
    let active, controller;
    const refreshMonitor = nativeMonitor(panel, api, status, () => { if (active) position(); });
    function position() {
        if (zen) return;
        const box = active.field.getBoundingClientRect();
        panel.style.left = Math.max(4, Math.min(box.left, innerWidth - panel.offsetWidth - 6)) + "px";
        panel.style.top = Math.max(4, Math.min(box.bottom + 4, innerHeight - panel.offsetHeight - 8)) + "px";
    }
    const zenButton = button("Zen", toggleZen, {title:"Open the full rewrite workspace"});
    setup.before(zenButton);
    let zen;
    function leaveZen() {
        if (!zen) return;
        // Disconnect before the shared popover returns to compact dimensions.
        zen.stopLayout();
        panel.style.width = panel.style.height = "";
        panel.querySelector(".pe-zen-grip").remove();
        for (const key of ["margin","inset","position"]) panel.style.removeProperty(key);
        zen.remove();
        zen = null;
        setup.hidden = false;
        refreshMonitor();
        panel.classList.remove("pe-zen", "pe-launch");
        zenButton.textContent = "Zen";
        for (const action of [rewrite, expand, condense, alternatives, edit, stash]) action.hidden = false;
    }
    function toggleZen() {
        if (zen && panel.classList.contains("pe-launch")) {
            panel.classList.remove("pe-launch");
            panel.querySelector(".pe-zen-grip").firstChild.textContent = "Zen - 🤖 Local AI Enhancement";
            zenButton.textContent = "Compact";
            zen.render();
            return;
        }
        if (zen) {
            leaveZen();
            position();
            return;
        }
        panel.style.removeProperty("inset");
        panel.classList.add("pe-zen");
        for (const action of [rewrite, expand, condense, alternatives, edit, stash]) action.hidden = true;
        const editingCustom = !custom.hidden;
        custom.hidden = true;
        zenButton.textContent = "Compact";
        zen = document.createElement("div");
        zen.className = "pe-zen-body";
        zen.innerHTML = `
            <div class="pe-zen-caption"><strong>Selected text</strong><small></small></div>
            <textarea aria-label="Selected text"></textarea>
            <label class="pe-zen-option"><input type="checkbox" data-context>
                Send surrounding text to the model (up to 240 characters per side)</label>
            <div class="pe-zen-caption"><strong>Final result</strong><small aria-live="polite"></small></div>
            <textarea readonly aria-label="Final result" placeholder="Choose a template or describe your edit, then generate."></textarea>
            <div hidden><b>Choices</b> · Hover to preview, click to select<div class="pe-zen-options"></div></div>
            <div class="pe-zen-caption"><strong>Instructions</strong>
            <select aria-label="Rewrite template"></select></div>
            <textarea aria-label="Custom instructions" placeholder="Describe your changes…"></textarea>
            <div class="pe-zen-actions"><button data-generate>Generate</button>
            <button disabled>Append</button><button disabled>Replace</button><span class="pe-zen-gap"></span><button>Save preset</button></div>`;
        panel.append(zen);
        const engine = element("select", {onchange:() => {
            if (active.pending) { engine.value = readRewrite("engine") || "local"; return; }
            saveRewrite("engine", engine.value);
            syncEngine();
        }});
        engine.dataset.engine = "";
        setOptions(engine, [["PromptEnvy Local AI", "local"], ["ComfyUI Text Generation", "comfy"]]);
        const saveEncoder = () => {
            saveRewrite("comfyModel", {provider:"comfy", model:nativeModel.value, encoder_type:encoderType.value});
            refreshMonitor();
        };
        const nativeModel = field("select", "Native text encoder", {onchange:saveEncoder});
        const encoderType = field("select", "Encoder type", {onchange:saveEncoder});
        const encoder = element("label", {className:"pe-zen-encoder"}, "Model ", nativeModel);
        const encoderKind = element("label", {}, "Encoder type ", encoderType);
        const rescan = button("Discover", () => { if (!active.pending) syncEngine(true); }, {title:"Rescan ComfyUI text encoder folders"});
        const use = button("Use for scripts", useForScripts,
            {title:"Save the selected TextGen or GGUF model as your default for local script calls"});
        const engineRow = element("div", {className:"pe-zen-engine"},
            element("label", {}, "Inference engine ", engine), encoder, encoderKind, rescan, use);
        zen.prepend(engineRow);
        const resetEncoderSearch = modelSearch(nativeModel);
        nativeModel.previousElementSibling.placeholder = "Search encoders · qwen 4b";
        async function useForScripts() {
            const comfy = engine.value === "comfy";
            const config = comfy ? zen.comfyConfig() : readRewrite("model");
            if (!config?.model || (!comfy && (config.provider !== "native" || !/\.gguf\b/i.test(config.label)))) {
                status.textContent = "Select a ComfyUI text encoder or a GGUF chat model first.";
                return;
            }
            const defaults = comfy ? {TextModel:config.model, EncoderType:config.encoder_type} :
                {GGUFModel:config.model, GGUFLayers:config.layers ?? 0};
            use.disabled = true;
            try {
                for (const [key, value] of Object.entries(defaults))
                    await scriptSettings.setSettingValue("PromptEnvy.Scripts." + key, value);
                status.textContent = "Saved default for " + (comfy ? "local.textGen" : "local.ggufGen");
                savedAt("Saved in the active ComfyUI profile · comfy.settings.json · PromptEnvy.Scripts");
            } catch (error) { status.textContent = error.message; }
            finally { use.disabled = false; }
        }
        zen.engine = engine;
        engine.value = readRewrite("engine") === "comfy" ? "comfy" : "local";
        zenControls(panel, zen);
        systemPromptControls(api, zen);
        let scan = 0;
        async function syncEngine(refresh = false) {
            const revision = ++scan;
            const workspace = zen;
            const comfy = engine.value === "comfy";
            encoder.hidden = encoderKind.hidden = rescan.hidden = !comfy;
            setup.hidden = comfy;
            if (comfy) settings.hidden = true;
            zen.syncProvider();
            refreshMonitor();
            if (!comfy) return;
            rescan.disabled = nativeModel.disabled = encoderType.disabled = true;
            if (refresh) status.textContent = "Scanning text encoders…";
            try {
                const response = await requestLocalAI(api, {provider:"comfy", action:"models", refresh}, {cache:"no-store"});
                const catalog = await debug.response(response);
                if (revision !== scan || zen !== workspace || engine.value !== "comfy") return;
                if (!response.ok) throw Error(catalog.error || "Native discovery failed.");
                zen.comfyCatalog = catalog;
                const config = readRewrite("comfyModel") || {};
                resetEncoderSearch();
                nativeModel.replaceChildren(new Option("Choose a text encoder",""), ...catalog.models.map(v => pathOption(v.split(/[\\/]/).pop(), v, catalog.paths?.[v] || v)));
                setOptions(encoderType, catalog.encoder_types.map(type => [type, type]));
                nativeModel.value = catalog.models.includes(config.model) ? config.model : "";
                if (refresh && config.model && !nativeModel.value) saveRewrite("comfyModel", {...config, model:""});
                if (refresh) status.textContent = catalog.models.length + " text encoders found.";
                encoderType.value = catalog.encoder_types.includes(config.encoder_type) ? config.encoder_type :
                    (catalog.encoder_types.includes("krea2") ? "krea2" : catalog.encoder_types[0]);
                nativeModel.disabled = encoderType.disabled = false;
                zen.syncProvider();
                refreshMonitor();
            } catch (error) {
                if (revision === scan && zen === workspace) {
                    debug.add({error:error.message}, {provider:"comfy", action:"models"});
                    status.textContent = error.message;
                }
            } finally {
                if (revision === scan) rescan.disabled = false;
            }
        }
        zen.comfyConfig = () => nativeModel.disabled || !nativeModel.value ? null :
            ({provider:"comfy",model:nativeModel.value,encoder_type:encoderType.value,...zen.nativeOptions()});
        const ready = syncEngine();
        const [source, output, command] = zen.querySelectorAll("textarea");
        const [contextLabel, tokens] = zen.querySelectorAll("small");
        const contextual = contextPreview(output, quick ? "quickContextualView" : "contextualView", surrounding, () => {
            const review = active?.review;
            contextual.render(review?.choices[review.displayed ?? review.selected], active);
        });
        contextual.render(null);

        const [generateButton, append, replace, savePreset] = zen.querySelectorAll(".pe-zen-actions button");
        const picker = zen.querySelector('select[aria-label="Rewrite template"]');
        const list = zen.querySelector(".pe-zen-options");
        const thinking = thinkingBox("");
        list.parentElement.after(thinking);
        source.value = active.text ?? active.original.slice(active.start, active.end);
        const applySource = button("Apply text", () => { if (!active?.pending) applySelection(source.value); }, {
            className:"pe-button-primary", title:"Replace the original selection with this edited text without running AI"});
        source.previousElementSibling.append(applySource);
        source.oninput = () => {
            if (!active) return;
            active.text = source.value;
            controller?.abort();
            active.pending = false;
            active.review = null;
            results.replaceChildren();
            debug.reset();
            status.textContent = "";
            zen.render();
        };
        contextLabel.textContent = active.side + (active.preview ? " preview" : " template");
        const templates = {
            Rewrite:"Improve clarity while preserving meaning.",
            Expand:"Add concrete visual details.",
            Condense:"Use fewer words while preserving key details.",
            Alternatives:"Generate at least three independently seeded alternatives.",
            Cinematic:"Describe the framing, lighting and atmosphere in cinematic language. Keep the subject and action.",
            "Prompt tags":"Convert the selection to concise comma-separated visual tags.",
            "Natural language":"Turn the selection into a fluent visual description without adding new subjects.",
            ...visionTemplates,
            Custom:"",
        };
        setOptions(picker, Object.keys(templates).map(name => [name, name]));
        const saved = element("optgroup", {label:"Saved instructions"});
        picker.append(saved);
        function populateSaved() {
            saved.replaceChildren(...[...presets.options].slice(1).map(o => new Option(o.text, "saved:" + o.value)));
        }
        populateSaved();
        picker.onchange = () => {
            command.value = templates[picker.value] ?? presetText(picker.value.slice(6));
            generateButton.textContent = "Generate";
            if (picker.value === "Custom") command.focus();
        };
        picker.value = editingCustom ? "Custom" : active.mode || "Rewrite";
        picker.onchange();
        if (picker.value === "Custom") command.value = instructions.value;
        const initial = readRewrite("defaultInstruction");
        if (!editingCustom && active.start !== active.end && initial?.text) {
            picker.value = templates[initial.mode] === initial.text ? initial.mode : "Custom";
            command.value = initial.text;
        }
        const makeDefault = button("Set as default", () => {
            if (!command.value.trim() && !zen.systemPrompt()?.trim()) return command.focus();
            const key = "PromptEnvy.Rewrite.defaultInstruction";
            try {
                localStorage.setItem(key, JSON.stringify({mode: picker.value, text: command.value}));
                status.textContent = "Default instruction saved in browser local storage · " + key;
            } catch {
                status.textContent = "Could not save default instruction. Check browser storage.";
            }
        }, {title:"Use these instructions for future text selections in Zen on this browser."});
        picker.after(makeDefault);
        command.oninput = () => {
            picker.value = "Custom";
            generateButton.textContent = "Generate";
        };
        zen.references = referencePanel(zen, engineRow, api, picker, active.start === active.end);
        zen.refreshPresets = () => {
            const previous = picker.value;
            populateSaved();
            if ([...picker.options].some(option => option.value === previous)) picker.value = previous;
            else picker.value = "Custom";
        };
        const updatePreset = button("Update preset", replacePreset);
        const deletePreset = button("Delete preset", async () => {
            if (!active.pending) await editPreset("delete", selectedPreset, command.value);
        }, {className:"pe-button-danger"});
        savePreset.after(updatePreset, deletePreset);
        let selectedPreset = picker.value.startsWith("saved:") ? picker.value.slice(6) : "";
        picker.addEventListener("change", () => {
            selectedPreset = picker.value.startsWith("saved:") ? picker.value.slice(6) : "";
        });
        zen.selectPreset = name => { picker.value = "saved:" + name; selectedPreset = name; };
        savePreset.onclick = () => {
            if (!active.pending) editPreset("save", "", command.value);
        };
        function replacePreset() {
            if (active.pending) return;
            if (!command.value.trim()) { command.focus(); return; }
            if (!savedPresets.length) { status.textContent = "No saved presets to update."; return; }
            const value = command.value;
            const popup = createModal("Update preset", "pe-update-preset");
            const constrain = movableGrip(popup, popup.querySelector("header"));
            const target = field("select", "Preset to update");
            setOptions(target, savedPresets.map(entry => [entry.name, entry.name]));
            popup.append(element("label", {}, "Choose an existing preset", target),
                element("small", {textContent:"Replace the selected preset with the current instructions."}),
                element("footer", {}, button("Cancel", () => popup.close()),
                    button("Update preset", () => popup.close("update"), {className:"pe-button-primary"})));
            if (savedPresets.some(entry => entry.name === selectedPreset)) target.value = selectedPreset;
            popup.addEventListener("close", async () => {
                window.removeEventListener("resize", constrain);
                const confirmed = popup.returnValue === "update", name = target.value;
                popup.remove();
                if (!confirmed || !active || active.pending) return;
                try {
                    await presetRequest("update", {name, old_name:name, instructions:value.trim()});
                    presets.value = name;
                    zen?.selectPreset?.(name);
                } catch (error) { status.textContent = error.message; }
            }, {once:true});
            panel.append(popup);
            popup.showModal();
            editorLayout(popup, "PromptEnvy.updatePreset.layout.v1", false);
            constrain();
            window.addEventListener("resize", constrain);
        }
        generateButton.onclick = () => {
            if (active.pending) return stopGenerating();
            if (!command.value.trim() && !zen.systemPrompt()?.trim()) return command.focus();
            const mode = ["Rewrite","Expand","Condense","Alternatives"].includes(picker.value) ? picker.value : "Custom";
            if (mode === "Custom") instructions.value = command.value;
            generate(mode);
        };
        command.onkeydown = e => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                if (!active.pending) generateButton.click();
            }
        };
        zen.render = () => {
            source.disabled = !!active.pending;
            applySource.disabled = !!active.pending || source.value === active.original.slice(active.start, active.end);
            const review = active.review;
            generateButton.textContent = active.pending ? "Cancel" : review ? "Regenerate" : "Generate";
            if (!review) list.replaceChildren();
            list.parentElement.hidden = !review || (review.choices.length < 2 && !panel.classList.contains("pe-launch"));
            replace.disabled = append.disabled = !review;
            output.value = tokens.textContent = "";
            contextual.render(null);
            thinking.hidden = true;
            if (!review) return;
            const {choices, apply, notes} = review;
            append.hidden = review.protected;
            replace.onclick = () => apply(choices[review.selected], false);
            append.onclick = () => apply(choices[review.selected], true);
            const caption = () => {
                const index = review.displayed;
                tokens.textContent = (index === review.selected ? "Selected " : "Preview ") +
                    (index + 1) + " / " + choices.length + " · " + notes[index].textContent;
            };
            const show = index => {
                review.displayed = index;
                output.value = choices[index];
                contextual.render(choices[index], active);
                output.scrollTop = 0;
                for (const [i, el] of [...list.children].entries()) {
                    el.dataset.preview = String(i === index);
                    el.setAttribute("aria-pressed", String(i === review.selected));
                }
                thinking.hidden = !review.reasoning[index];
                thinking.lastElementChild.textContent = review.reasoning[index] || "";
                caption();
            };
            zen.refreshTokens = caption;
            list.onmouseleave = () => show(review.selected);
            choices.forEach((value, i) => {
                if (i < list.children.length) return;
                const duplicate = choices.indexOf(value);
                const card = button(value);
                card.dataset.choice = "Choice " + (i+1) + (review.seeds[i] == null ? "" : " · Seed " + review.seeds[i]) +
                    (duplicate === i ? "" : " · Same as " + (duplicate+1));
                const preview = () => { if (review.displayed !== i) show(i); };
                const choose = () => { review.selected = i; show(i); };
                card.addEventListener("mouseenter", preview);
                card.addEventListener("pointerover", preview);
                card.addEventListener("focus", preview);
                card.addEventListener("pointerdown", e => { if (e.button === 0 && e.pointerType === "mouse") choose(); });
                card.addEventListener("click", choose);
                list.append(card);
            });
            show(review.displayed ?? review.selected);
        };
        const grip = panel.querySelector(".pe-zen-grip");
        const exit = element("button");
        styleClose(exit, "Close Zen");
        exit.onpointerdown = event => event.stopPropagation();
        exit.onclick = close;
        grip.append(exit);
        zen.showLive = text => {
            output.value = text;
            output.scrollTop = output.scrollHeight;
        };
        zen.launch = async value => {
            const workspace = zen;
            picker.value = value;
            picker.onchange();
            if (!picker.value || picker.value === "Custom") return;
            if (engine.value === "comfy") await ready;
            if (workspace !== zen || !active) return;
            if (engine.value === "comfy" ? !zen.comfyConfig() : !readRewrite("model")) {
                status.textContent = "Choose a model in Zen first.";
                return;
            }
            panel.classList.add("pe-launch");
            grip.firstChild.textContent = "Launch · " + picker.selectedOptions[0].text;
            zenButton.textContent = "Open Zen";
            contextual.enabled.checked = true;
            for (const el of [source.previousElementSibling, source, contextual.row.previousElementSibling,
                    ...(quick ? [contextual.row] : []), output, contextual.view, list.parentElement, thinking, generateButton.parentElement])
                el.dataset.launchVisible = "";
            generateButton.click();
        };
        zen.render();
        zen.stopLayout = editorLayout(panel, "PromptEnvy.zen.layout.v1", false);
        zen.keepVisible();
        if (zen.engine.value !== "comfy" && !readRewrite("model")) setup.click();
    }
    function applySelection(value, append = false, signal) {
        if (!active) return;
        const {field, original, start, end, preview} = active;
        if (signal?.aborted || field.value !== original || field.disabled || field.readOnly) {
            status.textContent = "Prompt changed. Select the text again.";
            return;
        }
        close();
        if (preview) checkpoint();
        field.focus();
        field.setSelectionRange(append ? end : start, end);
        const insert = append && end > 0 ? ", " + value : value;
        // Keep the browser's native undo transaction when available.
        if (!document.execCommand?.("insertText", false, insert)) {
            field.setRangeText(insert, append ? end : start, end, "end");
            field.dispatchEvent(new Event("input", {bubbles:true}));
        }
    }
    function close() {
        controller?.abort();
        active = null;
        panel.hidePopover();
    }
    panel.onbeforetoggle = e => {
        if (e.newState === "closed") { leaveZen(); controller?.abort(); active = null; }
    };
    const stash = button("📦", () => {
        if (!active || active.pending) return;
        const {field, preview, original} = active;
        if (field.value !== original || field.disabled || field.readOnly) return;
        const start = field.selectionStart, end = field.selectionEnd;
        if (start === end) return;
        try { stashSelection(original.slice(start, end)); }
        catch (error) { status.textContent = "Could not save to Stash. " + error.message; return; }
        close();
        if (preview) checkpoint();
        field.setRangeText("", start, end, "end");
        field.dispatchEvent(new Event("input", {bubbles:true}));
        field.focus();
    }, {title:"Add to stash", ariaLabel:"Add to stash"});
    cancel.onclick = close;
    cancel.hidden = true;
    zenButton.dataset.expand = "";
    const mini = element("div", {className:"pe-mini"});
    mini.innerHTML = `<select aria-label="Instruction mode"><option>Quick Actions</option><option>User</option></select>
        <select aria-label="Instruction preset"></select>
        <button title="Launch" aria-label="Launch">🚀</button>
        <button title="Open Zen" aria-label="Open Zen">🧘</button><button></button>`;
    const [mode, choice] = mini.querySelectorAll("select");
    const [launchAction, openZen, dismiss] = mini.querySelectorAll("button");
    launchAction.before(stash);
    styleClose(dismiss, "Close selection menu");
    dismiss.onclick = close;
    panel.prepend(mini);
    mode.value = readRewrite("miniMode") || "Quick Actions";
    function choices() {
        const user = mode.value === "User";
        const items = user ? savedPresets.map(p => new Option(p.name, "saved:" + p.name)) :
            [rewrite, expand, condense, alternatives, edit].map(b => new Option(b.textContent, b.textContent));
        choice.replaceChildren(...items);
        if (!items.length) choice.add(new Option("Save a preset in Zen", ""));
        const previous = readRewrite("mini." + mode.value);
        if (items.some(item => item.value === previous)) choice.value = previous;
        launchAction.disabled = !items.length;
    }
    mode.onchange = () => { saveRewrite("miniMode", mode.value); choices(); };
    choice.onchange = () => saveRewrite("mini." + mode.value, choice.value);
    openZen.onclick = () => zenButton.click();
    launchAction.onclick = () => {
        if (!active || active.pending) return;
        zenButton.click();
        zen?.launch(choice.value);
    };
    dialog.addEventListener("close", close);
    function select(field, side, preview, {allowEmpty = false, range = [field.selectionStart, field.selectionEnd]} = {}) {
        if (document.activeElement !== field || field.readOnly || field.disabled || !dialog.open) return;
        const original = field.value;
        const raw = original.slice(...range);
        const text = raw.trim();
        if (!text && !allowEmpty) return close();
        const start = range[0] + raw.length - raw.trimStart().length;
        const end = start + text.length;
        if (active?.field === field && active.start === start && active.end === end && panel.matches(":popover-open")) return;
        controller?.abort();
        leaveZen();
        debug.reset();
        active = {field, side, preview, original, start, end};
        settings.hidden = custom.hidden = true;
        status.textContent = "";
        setup.title = readRewrite("model")?.label || "Choose a local chat model";
        results.replaceChildren();
        panel.showPopover();
        position();
    }
    for (const [side, template] of Object.entries(templates)) {
        for (const field of [template, fields[side]].filter(Boolean)) {
            const launch = button(quick ? "Local AI" : "Vision", openAtSelection, {className:"pe-check",
                title:quick ? "Open Zen with the selected text or the full prompt" :
                    "Open Zen at the cursor or with the selected text"});
            const selectionRange = () => [field.selectionStart, field.selectionEnd];
            let pressedSelection;
            launch.onpointerdown = event => {
                if (event.button === 0) pressedSelection = {value:field.value, range:selectionRange()};
            };
            launch.onpointercancel = () => { pressedSelection = null; };
            launch.onmousedown = event => {
                if (event.button === 0) event.preventDefault();
            };
            function openAtSelection(e) {
                e.preventDefault();
                let range = e.detail && pressedSelection?.value === field.value ? pressedSelection.range : selectionRange();
                pressedSelection = null;
                if (quick && range[0] === range[1]) range = [0, field.value.length];
                field.focus();
                select(field, side, field !== template, {allowEmpty:true, range});
                if (active?.field === field && !zen) zenButton.click();
                if (!quick) {
                    const refs = zen?.querySelector("details:has([data-strip])");
                    if (refs) refs.open = true;
                }
            }
            if (quick) field.previousElementSibling.append(launch);
            else field.closest("label")?.querySelector("output")?.before(launch);
            const show = () => { if (!zen) select(field, side, field !== template); };
            let dragging = false;
            field.addEventListener("pointerdown", event => {
                if (event.button !== 0) return;
                dragging = true;
                const finish = up => {
                    if (up.pointerId !== event.pointerId) return;
                    dragging = false;
                    window.removeEventListener("pointerup", finish, true);
                    window.removeEventListener("pointercancel", finish, true);
                    if (up.type === "pointerup") requestAnimationFrame(() => {
                        if (!dialog.open || !field.isConnected) return;
                        if (field.selectionStart !== field.selectionEnd) field.focus({preventScroll:true});
                        show();
                    });
                };
                window.addEventListener("pointerup", finish, true);
                window.addEventListener("pointercancel", finish, true);
            });
            field.addEventListener("select", () => { if (!dragging) show(); });
            field.addEventListener("input", () => { if (active?.field === field) close(); });
            field.addEventListener("keydown", e => {
                if (e.ctrlKey && e.shiftKey && e.code === "KeyR" && field.selectionStart !== field.selectionEnd) {
                    e.preventDefault();
                    e.stopPropagation();
                    show();
                    if (active?.field === field) generate("Rewrite");
                } else if (active?.field === field) close();
            });
        }
    }
    let savedPresets = [];
    const update = button("Update", () => editPreset("update", presets.value, instructions.value));
    remove.textContent = "Delete";
    remove.before(update);
    async function presetRequest(action, payload = {}) {
        const response = await api.fetchApi("/promptenvy/ai-presets", {
            method:"POST", headers:{"Content-Type":"application/json"},
            body:JSON.stringify({action, ...payload}),
        });
        const data = await response.json();
        if (!response.ok) throw Error(data.error || "Preset request failed.");
        if (action === "save" || action === "update") savedAt(response);
        savedPresets = data.presets;
        listPresets();
    }
    function listPresets() {
        setOptions(presets, [["Saved instructions", ""], ...savedPresets.map(entry => [entry.name, entry.name])]);
        choices();
        zen?.refreshPresets?.();
    }
    function presetText(name) {
        return savedPresets.find(entry => entry.name === name)?.instructions || "";
    }
    async function loadPresets() {
        try {
            const legacy = readRewrite("presets");
            if (Array.isArray(legacy) && legacy.length) {
                await presetRequest("migrate", {presets:legacy});
                saveRewrite("presets", []);
            } else await presetRequest("list");
        } catch (error) { status.textContent = error.message; }
    }
    presets.onchange = () => instructions.value = presetText(presets.value);
    async function editPreset(action, name, value) {
        try {
            if (action === "delete") {
                if (!name || !window.confirm("Delete preset " + name + "?")) return;
                await presetRequest(action, {name});
                return;
            }
            if (!value.trim()) throw Error("Enter instructions first.");
            if (action === "update" && !name) throw Error("Select a saved preset first.");
            const next = window.prompt("Preset name", name || value.trim().slice(0,85));
            if (!next?.trim()) return;
            await presetRequest(action, {name:next.trim(), old_name:name, instructions:value.trim()});
            presets.value = next.trim();
            if (zen) zen.selectPreset?.(next.trim());
        } catch (error) { status.textContent = error.message; }
    }
    save.onclick = () => editPreset("save", "", instructions.value);
    remove.onclick = () => editPreset("delete", presets.value, instructions.value);
    choices();
    loadPresets();
    function stopGenerating() {
        controller.abort();
        active.pending = false;
        if (!active.review) results.replaceChildren();
        status.textContent = "Generation cancelled.";
        zen?.render();
        position();
    }
    async function request(body, use, runs = 1, preview) {
        controller?.abort();
        const scanning = body.action === "models";
        if (!scanning) debug.reset();
        const current = controller = new AbortController();
        active.pending = true;
        if (!scanning) {
            active.review = null;
            live.textContent = "";
            results.replaceChildren(live, button("Cancel", stopGenerating));
        }
        zen?.render();
        status.textContent = scanning ? "Scanning models…" : "Waiting for local AI…";
        position();
        let pending = body;
        const showText = text => {
            if (active.review) return;
            text = preview(text);
            live.textContent = text;
            zen?.showLive(text);
            position();
        };
        try {
            const failures = [];
            const batch = runs > 1 && ["native", "comfy"].includes(body.provider);
            for (let i = 0; i < (batch ? 1 : runs); i++) {
                const payload = body.sampling ? {...body, sampling:{...body.sampling,
                    seed:(body.sampling.seed + i) % 2147483648}} : body;
                pending = payload;
                if (runs > 1) status.textContent = batch ? "Generating " + runs + " choices…" : "Generating " + (i+1) + " of " + runs + "…";
                const response = await (scanning ? requestLocalAI(api, {...payload, debug:true}, {cache:"no-store", signal:current.signal}) :
                    generateLocalAI(api, {...payload, runs:batch ? runs : 1, debug:true}, showText, {cache:"no-store", signal:current.signal}));
                const data = await debug.response(response);
                if (current.signal.aborted) return;
                if (!response.ok && !data.retryable) {
                    const error = data.error || "Local request failed.";
                    debug.add({...data, error}, payload, response.status);
                    failures.push("Run " + (i + 1) + " · " + error);
                    continue;
                }
                for (const [index, row] of (batch && data.results || [data]).entries()) {
                    try {
                        if (row.error) throw Error(row.error);
                        use(row, current.signal, row.seed ?? payload.sampling?.seed);
                        debug.add(row, payload);
                    } catch (error) {
                        debug.add({...row, error:error.message}, payload, response.ok ? undefined : response.status);
                        failures.push("Run " + (i + index + 1) + " · " + error.message);
                    }
                }
            }
            if (!scanning || failures.length) status.textContent = failures.join(" ");
            if (!scanning && !failures.length && active.review && new Set(active.review.choices).size < active.review.choices.length)
                status.textContent = "Repeated wording detected. Check Sample and try a higher temperature.";
        } catch (error) {
            if (!current.signal.aborted) {
                debug.add({error:error.message}, pending);
                status.textContent = error.message;
            }
        }
        if (active && !current.signal.aborted) {
            active.pending = false;
            if (!scanning && !active.review) results.replaceChildren();
            zen?.render();
            position();
        }
    }
    const layerInput = element("input", {type:"number", max:256});
    const gpu = element("label", {}, "GGUF ", layerInput);
    settings.append(gpu);
    const device = gpuPicker(layerInput, 0);
    const clearSearch = modelSearch(model);
    layerInput.onchange = () => {
        const saved = readRewrite("model");
        if (saved?.provider === "native" && model.value === saved.model)
            saveRewrite("model", {...saved, layers:device.value()});
    };
    setup.onclick = () => {
        if (zen?.engine?.value === "comfy") return;
        settings.hidden = false;
        provider.value = readRewrite("model")?.provider || "native";
        discover.click();
    };
    provider.onchange = discover.onclick = () => {
        gpu.hidden = provider.value !== "native";
        device.reset(readRewrite("model")?.layers ?? 0);
        clearSearch();
        model.replaceChildren(new Option("Choose a chat model", ""));
        request({action:"models", provider:provider.value, refresh:true}, data => {
            for (const id of data.models) model.add(modelOption(data.entries?.[id], id));
            const saved = readRewrite("model");
            if (saved?.provider === provider.value && data.models.includes(saved.model)) model.value = saved.model;
            else if (saved?.provider === provider.value) {
                saveRewrite("model", null);
                setup.title = "Choose a model";
                refreshMonitor();
            }
            status.textContent = data.models.length ? data.models.length + " models found. Choose a model." : "No models found.";
        });
    };
    model.onchange = () => {
        if (!model.value) return;
        saveRewrite("model", {provider:provider.value, model:model.value, label:model.selectedOptions[0].text,
            layers:device.value(), context:readRewrite("model")?.context});
        zen?.syncProvider();
        setup.title = model.selectedOptions[0].text;
        settings.hidden = true;
        status.textContent = "Using " + setup.title;
        position();
    };
    edit.onclick = () => { custom.hidden = false; position(); instructions.focus(); };
    run.onclick = () => generate("Custom");
    for (const action of [rewrite, expand, condense, alternatives]) action.onclick = () => generate(action.textContent);

    function generate(mode) {
        if (zen?.systemPromptLoading()) {
            status.textContent = "Loading the custom system prompt. Try again shortly.";
            return;
        }
        const comfy = zen?.engine?.value === "comfy";
        const config = comfy ? zen.comfyConfig() : readRewrite("model");
        if (!config) {
            if (comfy) { status.textContent = "Choose a native text encoder first."; return; }
            return setup.click();
        }
        const {original, start, end, side} = active;
        const before = original.slice(0, start), after = original.slice(end);
        const text = active.text ?? original.slice(start, end);
        const edited = before + text + after;
        let mask;
        try { mask = protectRewrite(edited, start, start + text.length); }
        catch (error) { debug.reset(); debug.add({error:error.message}, config); status.textContent = error.message; position(); return; }
        settings.hidden = true;
        active.mode = mode;
        custom.hidden = !!zen || mode !== "Custom";
        const {provider, model, context, layers} = config;
        let references;
        try { references = zen?.references(config) || {}; }
        catch (error) { debug.reset(); debug.add({error:error.message}, config); status.textContent = error.message; return; }
        const params = zen?.sampling();
        if (zen && !params) return;
        const {runs = 1, thinking = false, ...sampling} = params || {};
        const independent = !!params && mode === "Alternatives";
        request({...references, provider, model, context:references.images ? Math.max(context || 0, 4096 * references.images.length) : context, layers, encoder_type:config.encoder_type, use_default_template:config.use_default_template, mtp:config.mtp, thinking, independent, sampling:params ? sampling : undefined, action:"rewrite", mode, side,
            instructions:mode === "Custom" ? instructions.value : "",
            system_prompt:zen?.systemPrompt(),
            prompt:mask.prompt, ...(zen?.querySelector("[data-context]").checked ?
                {include_context:true, before:before.slice(-240), after:after.slice(0,240)} : {})}, (data, signal, seed) => {
            const lines = mode === "Alternatives" && !independent ? data.text.split(/\r?\n/).filter(s => s.trim()).slice(0,3) : [data.text];
            const choices = lines.map(line => mask.restore(line.trim()));
            if ((before.trim() || after.trim()) && choices.some(value => [original.trim(), edited.trim()].includes(value.trim())))
                throw Error("The model repeated the full prompt. Try again with surrounding text off.");
            function apply(value, append) { applySelection(value, append, signal); }
            function add(tag, label, click) {
                return results.appendChild(element(tag, {textContent:label, onclick:click}));
            }
            if (!active.review) { results.replaceChildren(); add("p", "Original · " + text); }
            if (data.reasoning) results.append(thinkingBox(data.reasoning));
            const notes = choices.map(value => {
                add("p", value);
                add("button", "Replace", () => apply(value, false));
                if (!mask.protected) add("button", "Append", () => apply(value, true));
                return add("small", seed == null ? "" : "Seed " + seed);
            });
            if (!active.review) {
                active.review = {choices:[], seeds:[], reasoning:[], notes:[], apply, selected:0, protected:mask.protected};
                active.review.retry = add("button", "Regenerate", () => generate(mode));
            }
            active.review.choices.push(...choices);
            active.review.seeds.push(...choices.map(() => seed));
            active.review.notes.push(...notes);
            active.review.reasoning.push(...choices.map(() => data.reasoning));
            results.append(active.review.retry);
            zen?.render();
            count(edited, choices.map(value => ({text:before + value + after}))).then(({counts, family}) => {
                if (signal.aborted || !counts) return;
                notes.forEach((note, i) => note.textContent = (seed == null ? "" : "Seed " + seed + " · ") + family + " tokens · " + counts[0].tokens + " → " + counts[i+1].tokens);
                zen?.refreshTokens?.();
                position();
            });
        }, independent ? Math.max(3, runs) : runs, mask.preview);
    }
}
