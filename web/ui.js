const stylesheet = new URL("./ui.css", import.meta.url).href;

let stylesReady;

export function loadUIStyles() {
    stylesReady ??= new Promise(resolve => {
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.href = stylesheet;
        link.onload = link.onerror = resolve;
        document.head.append(link);
    });
    return stylesReady;
}

export function createModal(title, className, closeLabel = "Close") {
    const dialog = document.createElement("dialog");
    dialog.className = "pe-modal " + className;
    dialog.setAttribute("aria-label", title);
    const header = document.createElement("header");
    header.className = "pe-modal-header";
    const heading = document.createElement("strong");
    heading.textContent = title;
    const close = document.createElement("button");
    close.type = "button";
    close.textContent = closeLabel;
    close.onclick = () => dialog.close();
    header.append(heading, close);
    dialog.append(header);
    return dialog;
}
