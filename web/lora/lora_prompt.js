// Reads and edits the LoRA tags in one prompt field, for the LoRA browser and its details.
import { removeTag, replaceStack, stackTags, uniqueStackTags } from "./lora_store.js";

// find turns the name in a tag into a file's path. changed runs after each edit, and say shows a message.
export function loraPrompt({field, find, changed, say}) {
    // The last tag of each LoRA taken out, so adding it again brings its weight back.
    const removed = new Map();
    const locked = () => field.disabled || field.readOnly;
    const tags = () => stackTags(field.value);
    const tagOf = path => find(path) && tags().find(tag => find(tag[1]) === find(path));

    function write(text) {
        field.value = text;
        field.dispatchEvent(new Event("input", {bubbles:true}));
        changed();
    }
    function addTags(values) {
        const prefix = !field.value.trim() || /(,[ \t]+|\n)$/.test(field.value) ? "" : field.value.endsWith(",") ? " " : ", ";
        write(field.value + prefix + values.join(", "));
    }
    // Add or remove one LoRA.
    function toggle(item) {
        if (locked()) return;
        const title = item.label;
        const present = tags().filter(tag => find(tag[1]) === item.path);
        if (!present.length) {
            addTags([removed.get(item.path) ?? "<lora:" + item.path + ":1.0>"]);
            say("Added " + title + ".");
            return;
        }
        removed.set(item.path, present[0][0].replace(/^<lora-off/i, "<lora"));
        write(present.reduceRight(removeTag, field.value));
        say("Removed " + title + ".");
    }
    // Add a stack. unique skips LoRAs that are already there.
    function addStack(values, unique) {
        if (locked()) return;
        if (unique) values = uniqueStackTags(values, tags()).filter(value => !tagOf(stackTags(value)[0][1]));
        if (!values.length) {
            say("These LoRAs are already in the template.");
            return;
        }
        addTags(values);
        say("Added to the template. Save templates or resolve when ready.");
    }
    function useStack(values) {
        if (locked()) return;
        if (tags().length) write(replaceStack(field.value, values));
        else addTags(values);
        say("Replaced the prompt’s LoRAs.");
    }
    // Point tags at another copy of the same file, keeping their weights.
    function swap(path, other) {
        if (locked()) return;
        const used = tags().filter(tag => find(tag[1]) === path);
        if (used.length) write(used.reduceRight((text, tag) => text.slice(0, tag.index) + tag[0].replace(tag[1], () => other) +
            text.slice(tag.index + tag[0].length), field.value));
    }
    function weight(path) {
        const tag = tagOf(path);
        return tag && Number(tag[0].slice(0, -1).split(":")[2]);
    }
    function setWeight(path, weight) {
        const text = Number.isInteger(weight) ? weight.toFixed(1) : String(weight);
        const tag = tagOf(path);
        if (!tag) return addTags(["<lora:" + path + ":" + text + ">"]);
        const parts = tag[0].slice(0, -1).split(":");
        parts[2] = text;
        write(field.value.slice(0, tag.index) + parts.join(":") + ">" + field.value.slice(tag.index + tag[0].length));
    }
    // Put a trigger word right after its LoRA, or at the end if the LoRA isn't there.
    function addWord(path, word) {
        const tag = tagOf(path);
        if (!tag) return addTags([word]);
        const end = tag.index + tag[0].length;
        write(field.value.slice(0, end) + ", " + word + field.value.slice(end));
    }
    return {
        tags, toggle, addStack, useStack, swap, weight, setWeight, addWord,
        has:path => !!tagOf(path),
        // The files the prompt uses.
        paths:() => new Set(tags().map(tag => find(tag[1]))),
        hasWord:word => field.value.split(/[,\n]/).some(part => part.trim().toLowerCase() === word.toLowerCase()),
    };
}
