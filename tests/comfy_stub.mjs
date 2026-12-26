// Let Node load modules that import ComfyUI's app and api. Import this before them.
import { registerHooks } from "node:module";

registerHooks({resolve(specifier, context, next) {
    const name = specifier.match(/\/scripts\/(app|api)\.js$/)?.[1];
    return name ? {url:"data:text/javascript,export const " + name + " = {};", shortCircuit:true} : next(specifier, context);
}});
