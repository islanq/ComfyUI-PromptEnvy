// A larger view beside a thumbnail while the pointer rests on it. S saves the original and Escape closes the view.
import { element } from "./components.js";

const wait = 300, margin = 12;
let close;

// Browsers ignore the download attribute on another site's address, so fetch the image first.
async function saveImage(url, name) {
    const response = await fetch(url, {referrerPolicy:"no-referrer"});
    const blob = await response.blob();
    if (!response.ok || !blob.type.startsWith("image/")) throw Error("Civitai sent no image (" + response.status + ")");
    const link = element("a", {href:URL.createObjectURL(blob), download:name + "." + (blob.type.split("/")[1] || "jpg").replace("jpeg", "jpg")});
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

// thumbnail is the small image inside target, large and original are addresses of the same picture.
export function hoverZoom(target, thumbnail, {large, original, name}) {
    let timer;
    function show() {
        if (!target.isConnected || !thumbnail.naturalWidth) return;
        close?.();
        const picture = element("img", {src:thumbnail.src, alt:"", referrerPolicy:"no-referrer"});
        const caption = element("span", {role:"status", textContent:"S saves the original · Click opens Civitai · Esc closes"});
        const view = element("div", {className:"pe-image-zoom", popover:"manual"}, picture, caption);
        const sharp = element("img", {referrerPolicy:"no-referrer", onload:() => { picture.src = sharp.src; }, src:large});

        // Use the roomier side of the thumbnail, or cover it when neither side has space.
        const around = target.getBoundingClientRect(), right = innerWidth - around.right, beside = Math.max(right, around.left) - 2 * margin;
        const room = beside < 260 ? innerWidth - 2 * margin : beside, tall = innerHeight - 2 * margin - 26;
        const scale = Math.min(room / thumbnail.naturalWidth, tall / thumbnail.naturalHeight);
        const width = thumbnail.naturalWidth * scale, height = thumbnail.naturalHeight * scale;
        picture.style.width = width + "px";
        picture.style.height = height + "px";
        const left = beside < 260 ? (innerWidth - width) / 2 : right >= around.left ? around.right + margin : around.left - margin - width;
        view.style.left = left + "px";
        view.style.top = Math.max(margin, Math.min(around.top + around.height / 2 - height / 2, innerHeight - height - 26 - margin)) + "px";

        let saving = false;
        async function key(event) {
            if (event.ctrlKey || event.metaKey || event.altKey) return;
            const typing = document.activeElement?.matches("input:not([type=range]):not([type=checkbox]), textarea, select");
            const pressed = event.key.toLowerCase();
            if (pressed !== "escape" && (pressed !== "s" || typing)) return;
            // Keep Escape from closing the window behind, and S from reaching ComfyUI's shortcuts.
            event.preventDefault();
            event.stopImmediatePropagation();
            if (pressed === "escape") return close?.();
            if (saving) return;
            saving = true;
            caption.textContent = "Saving…";
            try {
                await saveImage(original, name);
                caption.textContent = "Saved to your downloads.";
            } catch (error) { caption.textContent = "Could not save: " + error.message; }
            saving = false;
        }
        close = () => {
            window.removeEventListener("keydown", key, true);
            window.removeEventListener("scroll", close, true);
            sharp.onload = null;
            view.remove();
            close = undefined;
        };
        window.addEventListener("keydown", key, true);
        window.addEventListener("scroll", close, true);
        target.closest("dialog").append(view);
        view.showPopover();
    }
    function leave() {
        clearTimeout(timer);
        close?.();
    }
    target.addEventListener("pointerenter", event => {
        if (event.pointerType === "mouse") timer = setTimeout(show, wait);
    });
    for (const event of ["pointerleave", "pointerdown", "dragstart"]) target.addEventListener(event, leave);
}
