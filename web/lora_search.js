import { button, element, field as labeled, markChoice } from "./components.js";
import { browseLoras } from "./lora_browser.js";
import { freshLoraIndex, loraIndex } from "./lora_store.js";
import { downloadFile } from "./save_notice.js";

function folderPanel(api, refresh) {
    let loaded = false;
    const status = element("div", {role:"status"});
    const reload = button("Refresh folders and search", () => { freshLoraIndex(api).catch(() => {}); read(); refresh(); });
    const input = labeled("textarea", "Additional LoRA folders", {rows:3, placeholder:"D:\\Models\\LoRAs"});
    const message = element("small", {role:"alert"});
    const panel = element("details", {className:"pe-lora-folders", ontoggle:() => { if (panel.open && !loaded) read(); }},
        element("summary", {textContent:"LoRA folders"}), status, reload,
        element("p", {textContent:"First matching relative path wins. To add folders, enter one absolute server path per line. Save the file as user/lora_paths.txt inside PromptEnvy and restart ComfyUI."}),
        input, button("Download lora_paths.txt", download), message);
    async function read() {
        status.textContent = "Checking registered folders…";
        reload.disabled = true;
        try {
            const response = await api.fetchApi("/promptenvy/lora-roots", {cache:"no-store"});
            if (!response.ok) throw new Error();
            const roots = await response.json();
            status.textContent = roots.length ? "" : "No registered LoRA folders.";
            status.append(...roots.map(({path, state}, i) => element("div", {textContent:(i+1) + ". " + path + " · " + state})));
            loaded = true;
        } catch { status.textContent = "Could not read LoRA folders. Restart ComfyUI and refresh."; }
        finally { reload.disabled = false; }
    }
    function download() {
        const lines = [...new Set(input.value.split(/\r?\n/).map(s => s.trim()).filter(Boolean))];
        if (!lines.length || lines.some(line => !/^(?:[a-z]:[\\/]|\/|\\\\)/i.test(line))) {
            message.textContent = " Enter absolute paths without quotes.";
            return;
        }
        const link = document.createElement("a");
        link.href = URL.createObjectURL(new Blob([lines.join("\n") + "\n"], {type:"text/plain"}));
        link.download = "lora_paths.txt";
        downloadFile(link);
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
        message.textContent = " If the file already exists, append the new lines to it.";
    }
    return panel;
}

export function loraSearch(field, api, limit, trigger, enableDragging) {
    const search = labeled("input", "Search LoRAs", {type:"search", placeholder:"Search folders and files · krea sli light",
        oninput:() => { if (session) render(session.query = search.value); }, onkeydown:keys});
    const list = element("div", {className:"pe-suggestions", role:"listbox", ariaLabel:"Matching LoRAs"});
    const menu = element("div", {className:"pe-lora-search", popover:"auto", role:"dialog", ariaLabel:"Add LoRA"}, search, list);
    const folders = trigger && folderPanel(api, () => { if (session) render(session.query); });
    if (folders) {
        menu.prepend(button("Browse LoRAs", () => {
            close();
            browseLoras(field, api, () => freshLoraIndex(api), enableDragging);
        }));
        menu.append(folders);
    }
    let session, selected = 0;
    function close() {
        session = null;
        if (menu.isConnected) {
            menu.hidePopover();
            menu.remove();
        }
    }
    menu.onbeforetoggle = e => {
        if (e.newState === "closed") {
            session = null;
            list.replaceChildren();
            field.removeAttribute("aria-activedescendant");
            search.removeAttribute("aria-activedescendant");
        }
    };
    function select(i) {
        const rows = list.children;
        selected = (i + rows.length) % rows.length;
        Array.from(rows).forEach((row, n) => {
            row.classList.toggle("pe-selected", n === selected);
        });
        markChoice(session.inline ? field : search, rows, selected);
        rows[selected].scrollIntoView({block:"nearest"});
    }
    function insert(path, comma) {
        if (!session || field.disabled || field.value !== session.text) return close();
        const {start, end, text, inline} = session;
        const suffix = text.slice(end);
        const prefix = !inline && start && !/[\s,]$/.test(text.slice(0,start)) ? ", " : "";
        const separator = comma ? suffix.match(/^[ \t]*(?:,[ \t]*)?/)[0] : "";
        const tag = prefix + "<lora:" + path + ":1.0>" + (comma ? ", " : "");
        close();
        field.focus();
        field.setRangeText(tag, start, end + separator.length, "end");
        field.dispatchEvent(new Event("input", {bubbles:true}));
        if (trigger) field.dispatchEvent(new CustomEvent("pe-lora-insert", {detail:path}));
    }
    async function render(query) {
        const current = session;
        list.textContent = "Loading LoRAs…";
        try {
            const items = await loraIndex(api);
            if (!session || session !== current || query !== session.query) return;
            const terms = query.toLowerCase().trim().split(/[\s/\\]+/).filter(Boolean);
            list.replaceChildren();
            const max = limit();
            for (const {key,path} of items) {
                if (!terms.every(term => key.includes(term))) continue;
                list.append(button(path, () => insert(path, true), {
                    onpointerdown:event => event.preventDefault(), onEnter:() => insert(path, false),
                }));
                if (list.childElementCount >= max) break;
            }
            if (list.childElementCount) select(0);
            else list.textContent = items.length ? "No matching LoRAs" : "No LoRAs in ComfyUI’s configured folders";
        } catch {
            if (session === current) list.textContent = "Could not read ComfyUI’s LoRA index. Reopen to retry.";
        }
    }
    function open(match) {
        const end = field.selectionEnd;
        const inline = !!match;
        const start = inline ? end - match[0].length : field.selectionStart;
        const query = inline ? match[1] : "";
        session = {text:field.value, start, end, inline, query};
        if (!menu.isConnected) (field.closest("dialog") || document.body).append(menu);
        search.hidden = inline;
        if (folders) {
            menu.firstElementChild.hidden = inline;
            folders.hidden = inline;
            folders.style.display = inline ? "none" : "block";
            folders.open = false;
        }
        menu.scrollTop = 0;
        search.value = "";
        if (!menu.matches(":popover-open")) menu.showPopover();
        const box = field.getBoundingClientRect();
        menu.style.left = Math.max(4, Math.min(box.left, innerWidth - menu.offsetWidth - 6)) + "px";
        menu.style.top = Math.max(4, Math.min(box.top + 36, innerHeight * .58 - 65)) + "px";
        if (!inline) {
            menu.style.top = Math.max(5, Math.min(box.top, innerHeight * .16)) + "px";
            search.focus();
        }
        render(query);
    }
    function keys(event) {
        if (!session || event.isComposing) return;
        const n = list.childElementCount;
        if (event.key === "Escape") { close(); field.focus(); }
        else if (n && event.key === "ArrowDown") select(selected + 1);
        else if (n && event.key === "ArrowUp") select(selected - 1);
        else if (n && event.key === "Enter") list.children[selected].onEnter();
        else if (n && event.key === "Tab" && !event.shiftKey) list.children[selected].click();
        else {
            if (session.inline && ["ArrowLeft","ArrowRight","Home","End"].includes(event.key)) close();
            return;
        }
        event.preventDefault();
        event.stopImmediatePropagation();
    }
    if (trigger) trigger.onclick = event => { event.preventDefault(); open(); };
    field.addEventListener("keydown", keys, true);
    field.addEventListener("blur", () => { if (session?.inline) close(); });
    return () => {
        const match = field.value.slice(0, field.selectionEnd).match(/<lora:([^:<>\r\n]*)$/i);
        if (!match || field.value.slice(field.selectionEnd).match(/^[^<>\n]*>/)) {
            close();
            return false;
        }
        open(match);
        return true;
    };
}
