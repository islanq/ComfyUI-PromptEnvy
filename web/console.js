export function envyLog(...args) {
    console.info("%c[EnvyPrompt]%c", "color:#b46cff;font-weight:bold", "", ...args);
}

export function envyWarn(...args) {
    console.warn("%c[EnvyPrompt]%c", "color:#b46cff;font-weight:bold", "", ...args);
}

// Log a problem and also show it in ComfyUI's corner notices.
export function showWarning(app, detail) {
    envyWarn(detail);
    app.extensionManager?.toast?.add({severity:"warn", summary:"PromptEnvy", detail, life:7000});
}
