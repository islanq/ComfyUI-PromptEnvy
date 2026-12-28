[← PromptEnvy](../README.md) · [All guides](README.md)

# Community embeddings

Learn wording from well-loved public prompts.

Collect well-loved prompts for a whole model family, choose which ones count, and train a small embedding that suggests wording as you type. Open **Resolve & Preview → Suggestions → Community** beside either template.

![A collection of made-up prompts with images, reactions and buttons to promote, use less or leave out each one](community-gallery.png)

1. **New collection.** Pick a **model family**, such as Krea2, which covers Krea 2 and Krea 2 Turbo. PromptEnvy preselects the family of your workflow. Add up to 8 Civitai tags if you want a subject, such as `portrait`. Results must have every tag, so one or two give a larger collection.
2. **Collect prompts.** Choose how many images to search, up to 4,000, by **Most collected** or **Most reactions**. Images without a prompt are skipped. **Stop** keeps what was found, and **Collect 1,000 more** continues from there.
3. **Gallery.** Browse the images behind the collection with their reactions, creator and prompt. Click an image to open it on Civitai: civitai.com for PG, civitai.red for higher ratings. The green up arrow makes a prompt count three times in training, the yellow down arrow a quarter, and the red circle leaves it out. Click again to undo. Filter by vote, search the prompts, or drag the image size slider for larger images. PromptEnvy remembers the size. Scroll up a little anywhere to bring back the **Analytics**, **Gallery** and **Explore** buttons. Rest the pointer on an image for a much larger view, then press **S** to save the original or Esc to close it. S types normally while you are in a text box.
4. **Train embedding.** Takes a few seconds on the CPU and downloads nothing. It needs at least 50 different prompts. Around 300 is workable, and results improved little beyond 1,000 in testing. Train again after voting or collecting more.
5. **Analytics.** Shows what the embedding learned and how it changes your suggestions. See below.
6. **Training vaults.** Click the star on a prompt to save it to a vault. The menu beside the search chooses which one, and the first star creates **Favorites**. You can also drag an image onto a vault in the sidebar, or onto **New vault** to start one with it. See below.
7. **Explore.** Type a phrase to see the ones used most like it, and click a neighbor to follow it.
8. **Use for suggestions.** Turns the embedding on for positive prompts in this browser. The one in use is bold with an **In use** badge. See [Community suggestions in the editor](#community-suggestions-in-the-editor).

![The phrases closest to “crashing waves” in a trained example](community-explore.png)

![Resting the pointer on a thumbnail opens a much larger view beside it, with the save shortcut underneath](community-zoom.png)

## Analytics

![Analytics for a made-up collection: four summary numbers and suggestions for a phrase, split between your history and the community](community-analytics.png)

Opens first for a trained collection.

- **The four numbers** show how many prompts it studied and from how many creators, how much your promoted and vault prompts steer the training, how much of its common wording is new to you, and how much say it has in your suggestions.
- **Try it** takes any phrase or prompt and lists what would be suggested next. Move the balance slider and the list changes as you drag. Each bar shows how much comes from your history and how much from the community. As the order changes, a row that rises or appears flashes green with **▲**, and one that sinks flashes red with **▼**. The right column compares it with your history alone: **New**, or the place it had. Wording that was pushed out is listed underneath. It works before you turn the embedding on, and saves nothing except the balance.
- **Is it any good?** compares it with always offering the most common wording.
- **How your style differs** lists phrases the community uses more than you, and the ones you use more.

![Phrases the community uses more, beside phrases you use more, with the share of prompts for each](community-style.png)

## Training vaults

![A vault of saved prompts, with buttons to vote on each one or remove it](community-vault.png)

A vault keeps favorite prompts from any collection or model family. Click the star or drag images onto it, including from one vault to another.

![Dragging a gallery image onto a vault, which lights up in the sidebar](community-drag.png)

Make as many as you like with **New vault**. You can use one in two ways:

- **Add it to other trainings.** Open a collection and check the vault under **Also train with**. Its prompts count as promoted, unless you vote them down inside the vault. A prompt you left out of the collection stays out. When a vault changes, collections that use it say **Train again**.
- **Train it on its own** once it holds 50 different prompts.

Vaults keep their own copies, so they stay complete when you delete the collection the prompts came from. The trash can on a card takes its prompt out of a vault.

## Merge collections

**Merge collections…** combines two or more searches, vaults or earlier merges into a new collection. Your votes come along, and an image found twice counts once and keeps its first vote. The originals don’t change. A merged collection cannot collect more, so extend the originals and merge again. If the prompts come from more than one model family, the embedding is labeled **Mixed**, works with every model and suggests no LoRAs.

**What the score means.** Training sets aside one creator in five, shows the embedding the first half of their prompts and counts how many of its 6 suggestions appear in the second half. A phrase counts by the share of its words that do, so “soft light” counts half when only “light” appears. The second number does the same with the most common wording, which is hard to beat. In a test on 661 public Krea2 prompts, the embedding scored 1.7 to 2.0 of 6 across five splits, against 1.5 to 1.9 for common wording. Collections trained before this change show the older, stricter score until you train again. It measures wording, not image quality. No score appears when there are too few creators.

**Maximum rating** defaults to PG and includes every lower rating. PromptEnvy remembers it in ComfyUI settings and applies it to new collections, the gallery and Civitai micro-scripts. Lowering it hides higher-rated images in the gallery but does not remove them from a collection or its embedding.

**Civitai account** takes an optional read-only API key, since anonymous results are limited. Use it only on a trusted local or HTTPS ComfyUI server. A key typed here lasts until you leave the form. To fill it in every time, save **Civitai API key** under **Settings → PromptEnvy → Community**, which may be readable by anyone with access to that profile. Collections made with different keys stay separate.

**What is sent and stored.** Nothing is requested until you click **Collect**. It sends the family, tag numbers, order and rating to [Civitai's images endpoint](https://developer.civitai.com/site/reference/images), at most one request per second, with a one-minute pause if Civitai asks for it. Opening the gallery loads thumbnails from Civitai’s picture servers (`image.civitai.com` and `blobs-b2.civitai.com`), and resting on one loads a larger copy. The gallery opens by itself after a first **Collect**. Your prompts, files and history are never sent. `PromptEnvy/community.sqlite3` in your ComfyUI profile keeps each image's ID, address, creator name, prompt, reactions and LoRA versions, plus your votes and the trained embedding. API keys are not stored there. The file is excluded from profile backups. The trash can beside a collection's buttons deletes a collection or vault after asking.

## Community suggestions in the editor

![After a comma, the menu mixes wording from your history with wording from the community, shown in blue](community-suggestions.png)

With an embedding in use, [next words and phrases](suggestions.md#next-words-and-phrases) and the **Suggestions** panel add wording that goes with your positive prompt. Fuller phrases such as “depth of field” come before single words that are only a little more common. Community wording is marked in blue in the menu. Hover it to see which part of your prompt it goes with.

The slider in the Community window, also **Personal ↔ community balance** in settings, sets roughly how many of the suggestions for a new part of the prompt come from each side, from 100% your history to 100% community. It starts at 50%. An embedding pauses when the workflow's model belongs to another family, unless it is Mixed. Negative prompts always use your history alone. Typing makes no Civitai requests.

Suggestions also checks the ten LoRA versions used most in the collection against installed files matched by SHA-256 in the LoRA browser. Known family conflicts are skipped. Click one to insert the average weight people used, or 1 when none was recorded. Check compatibility before generating.
