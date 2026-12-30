[← PromptEnvy](../README.md) · [All guides](README.md)

# Suggestions

Autocomplete, next words, and wording ideas from your history.

![Side by side: the same prompt takes 139 keys in a plain text box and 35 with suggestions](compare-typing.webp)

This demo's history is made up and repeats itself. On 40 real prompts, suggestions saved 29% of the keys. Your savings depend on how often you reuse your own wording.

## Local prompt suggestions

Start a comma-separated tag with two letters, or press **Ctrl+Space** after a comma to browse suggestions. Try `portrait, so` and `landscape, so` to see how the other tags affect the order. Use the arrow keys and **Tab** or click a suggestion. **Escape** dismisses it. **Enter** still inserts a newline for ordinary tags.

### Next words and phrases

![A menu under the prompt offering the next word and a whole phrase, with how many recorded prompts used each](next-words.png)

With **Record executed prompts** on, the editor learns your wording and offers the next word as you type, inside sentences as well as tags. The menu opens just under the word you are typing, or above it when there is no room. Press **Tab** to accept it. A space is added and the word after it is offered, so you can keep pressing Tab. When your prompts agree on a longer phrase, it follows the single words. If no tags match, it is last, and **↑** reaches it in one press. The number shows how many of your recorded prompts used it. **Ctrl+Space** also shows weaker guesses.

![After a comma the menu offers wording that goes with the rest of the prompt](paired-words.png)

Start a new part of the prompt, after a comma, period or line break, and the menu offers wording that goes with what you have already written. After "shot from behind" it might offer "looking back", which it would not for "portrait photo". It finds the 80 earlier prompts sharing the most unusual words and phrases with yours, then favors wording that appears in them more than it usually does. The label names the wording each suggestion goes with.

The space added after an accepted word closes up when you type punctuation next. Accept "waves below", type a comma, and you get "waves below," with no gap. Spaces you type yourself stay.

Predictions come from your latest 3,000 runs, separately for positive and negative prompts, and skip runs rated 1–2. Each distinct prompt counts once. New runs are learned right away and deleted runs are forgotten. Code blocks, script expressions, comments, wildcards, macros and LoRA tags are never learned, and nothing is offered while you type inside them. Everything stays on your ComfyUI server and in this browser. Turn this off with **Predict next words** in **Settings → PromptEnvy → Autocomplete**.

Predictions appear in **Resolve & Preview**, the quick prompt editor and the PromptEnvy node's own text boxes. Text boxes on Envyous Client suggest wildcards and LoRAs, and those on PromptEnvy Sweep suggest wildcards.

![Matching tags under the word being typed in a PromptEnvy node](suggestions-on-node.png)

### Your wording comes first

![Typing “crash” offers “crashing” and “crashing waves below” from earlier prompts above matching dictionary tags](own-words-first.png)

When next words and tags both match, the menu lists them in this order:

1. Your personal dictionary
2. Words and phrases that at least two of your recorded prompts agree on
3. Other matching tags, which keep at least a third of the list
4. Words from a single prompt

A new setup starts with tags and becomes more personal as you record prompts.

### Tags

Suggestions combine a tag dictionary, built-in context hints and simple tags from the last 30 saves or locks per prompt side on this node. **Save templates** teaches the template tags and **Lock preview** teaches the final tags. Learned terms appear in lowercase. Editing a field alone does not train suggestions. This history stays in browser memory and clears on page reload. The default dictionary works offline. Suggestions leave queued output unchanged unless you accept an edit.

### Autocomplete settings

Under **Settings → PromptEnvy → Autocomplete**, adjust **Max suggestions** from 1 to 50 (default 6) for next words, tags, wildcards and LoRAs. When both match, [your wording comes first](#your-wording-comes-first). Enable **Auto remove underscores** to display and insert `long_hair` as `long hair`. This option starts off and always preserves wildcard names.

Click or press Tab to insert a tag followed by a comma and space. Existing commas are reused. For a wildcard inside a sentence or choice, press Enter to insert it without a comma.

### Personal dictionary

Open **Resolve & Preview → More → Dictionary**. Search the bundled tags and click a match to add it, or enter your own words and phrases, one per line or separated by commas. Click **Save dictionary**. Remove lines and save to delete entries. You can also edit the comma-separated list in **Settings → PromptEnvy → Autocomplete → Personal dictionary**.

![Personal dictionary with bundled tags matching “light” above a list of your own words](dictionary.png)

Personal matches appear first in both prompt fields, in the order you saved them. Capitalization, spaces and underscores are ignored when checking for duplicates. The editor keeps the original spelling so you can switch underscore removal on and off. Your personal list is stored in your ComfyUI settings and stays active when you switch remote dictionaries.

### Choose a tag dictionary

PromptEnvy ships with 100,000 rows in `web/autocomplete.txt`. Try typing `long ha` or `long_ha` to find `long_hair`. The underscore setting controls both the menu and inserted text. Higher counts rank first among dictionary entries. Context and learned tags can rank above them.

In **Settings → PromptEnvy → Autocomplete**, set **Remote tag dictionary URL** to a direct HTTPS text file. Clear the setting to restore the bundled file. The remote list replaces the file-based suggestions for both prompt sides. Context hints and learned tags stay available.

Use UTF-8 with one tag per line, optionally followed by a comma and an integer frequency. For example,

```text
soft_window_light,250
soft_shadows,120
golden_hour
```

The browser downloads the file on startup or when the setting changes. Use a trusted public URL without secrets. The host must allow cross-origin browser requests (CORS). PromptEnvy sends no prompt text or cookies to the dictionary host. Files are limited to 8 MiB and 250,000 entries. Unsupported rows such as markup and wildcard syntax are skipped. If the download fails or contains no usable rows, PromptEnvy warns you and tries the bundled dictionary.

## Contextual suggestions

Set **History influence** above zero, then open **Resolve & Preview → Suggestions** beside either template. Click a suggestion to append it to that side. This uses the same local history signal as tag autocomplete. Hover a history-backed autocomplete entry for its evidence. No language model or external lookup is involved.

![The Suggestions window listing phrases that go with “portrait photo”, each with its run and like counts](suggestions-panel.png)

- The panel checks the last 20 recorded entries. It counts distinct runs containing each simple tag on the selected side, skips ratings of 1–2 and omits tags already present. “Liked” counts runs with a favorite, a 4–5 rating or an A/B win. The counts describe your history, not a prediction of quality.
- A shared prompt tag or connected input tag boosts a run's contribution. The reader checks referenced `caption` and `input_1` inputs and applicable PromptEnvy Input chains for literal text widgets. It cannot see text generated only during execution.
- An exact checkpoint or UNet path match gets a larger boost than a family match. Runs identified solely with a different recognized family are skipped unless the exact model matches. Unknown models remain eligible.
- The editor follows downstream links to sampler or guider model inputs and looks for a single checkpoint or UNet. Multiple detected models are shown as ambiguous. The active Director default family takes priority over filename hints. Unusual loaders, custom routing and runtime switches can make detection incomplete. Check the indicated model before relying on the suggestions.

## Train personal suggestions

Open **Resolve & Preview → Suggestions → Personal → Train personal** beside either template. Repeat on the other side to train it separately. This is independent of the recent-history slider. Type a tag prefix or press Ctrl+Space. Suggestions and autocomplete tooltips label personal frequency, overlap and learned similarity separately from community wording. The preference multiplier is the average weight of distinct sets containing the proposed tag.

Training uses the newest 500 eligible runs across models in the current history database. Ratings of 1 or 2 are excluded. Each distinct tag set starts at weight one, with one extra point each for a favorite, a rating of 4 or 5, and winning at least one comparison. Duplicate sets keep their highest weight. A tag must recur in distinct sets. At ten or more sets the trainer also attempts weighted embeddings on the CPU. When evidence is sparse, the Personal section explains why only statistics are available.

Training runs on the ComfyUI server without external calls. Only the selected node and side use the resulting index in this browser session. **Personal training influence** defaults to 50 and zero mutes it. **Forget personal** discards the index without deleting history. Reloading the page, editing or deleting history, importing history, restoring a profile or changing comparison votes in this tab clears personal indexes. Retrain to include new runs or changes made elsewhere.

## Explore wording

![Alternative wording suggested for a phrase in the template](wording.png)

Drag the lower-right corner of **Prompt History** or **Dashboard** to resize. Each remembers its own size and position in this browser. Double-click the header to center it.

In **Resolve & Preview**, click **Wording** (the amber **Aa** icon) beside a template or editable preview to check that field against up to 1,000 recent history entries on the same prompt side. Underlines mark phrases with suggestions. Each choice shows the proposed change, supporting context and before/after token counts when available. Click a choice to apply it, or close the popup to keep the text. **Prefer** and **Hide** save a rule for that replacement, and **Vocabulary** opens all of your rules. Changing a template requires resolving again. A preview edit leaves the template intact and supports **Undo**. For templates containing wildcards or other syntax, check the resolved preview if it contains plain text.

Choose **Explore wording** on a history entry or paste plain comma-separated text into **Dashboard → Try wording**. Select the period and positive or negative side, then click **Find alternatives**. **Try in draft** lets you review a change and run the analysis again. **Copy draft** copies the result. Closing discards the draft and leaves history and workflow prompts unchanged.

PromptEnvy checks for repeated tags and compares the surrounding tags of phrases in the latest 1,000 runs for the selected period. For example, if both “early morning light” and “dawn” appear alongside “forest” and “river” in separate prompts, it can suggest exchanging them. The local comparison uses cosine similarity of tag co-occurrence counts, requires two shared tags and excludes phrases seen together. Similar contexts can include opposites. Review the wording before using it.

Up to three candidates are compared by full prompt word count, or by tokens if [Prompt counter](editor.md#prompt-counter) is set to a text encoder. If that tokenizer is unavailable, suggestions remain visible without savings estimates. Repetition can affect emphasis. Analysis accepts up to 64 plain phrases of 96 characters each. Use resolved text for prompts with wildcards, weights or other syntax.

## Personal vocabulary

Open **Wording → Vocabulary** in the editor or **Dashboard → Try wording → Vocabulary**. Choose the positive or negative side, enter an original phrase and an alternative, then select **Save rule**. These rules work with recording disabled and no existing runs.

For example, save **boy → man** as a positive rule. Type `There was a boy` and click **man** or press **Tab** to change just that word without adding a comma. Continue typing to leave the text unchanged. In **Resolve & Preview**, click inside an underlined phrase to see its alternatives, or click **Wording** to review them. The match also works in `There was a boy working on a car` and skips `cowboy`, LoRA tags and wildcard names.

![Personal vocabulary with one rule chosen from the list and ready to change above it](vocabulary.png)

- **Prefer** prioritizes a replacement, for example “early morning light” → “dawn”.
- **Synonym** offers an additional alternative without giving it priority.
- **Hide** suppresses that specific replacement. The reverse direction stays independent.

You can also choose **Prefer** or **Hide** directly beside a suggestion. Select a saved rule in Vocabulary to change its preference or remove it. Matching ignores case and treats underscores as spaces. Each phrase must be plain text up to 96 characters. Applying suggestions always requires an explicit choice.

Rules live in the current ComfyUI user's history database. **Export JSON** downloads only vocabulary rules for both sides. **Import JSON** merges a backup, keeping existing pairs and skipping duplicates. An invalid rule cancels the entire import. Each database supports up to 500 rules.
