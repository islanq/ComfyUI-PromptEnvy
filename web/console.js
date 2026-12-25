export function envyLog(...args) {
    console.info("%c[EnvyPrompt]%c", "color:#b46cff;font-weight:bold", "", ...args);
}

export function envyWarn(...args) {
    console.warn("%c[EnvyPrompt]%c", "color:#b46cff;font-weight:bold", "", ...args);
}
