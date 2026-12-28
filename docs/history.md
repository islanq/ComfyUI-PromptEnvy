[← PromptEnvy](../README.md) · [All guides](README.md)

# Prompt history

Record, search, compare, and analyze your prompts.

## Prompt history and learning

Open **Prompt History** and click **Turn on recording**, or turn on **Record executed prompts** in **Settings → PromptEnvy → History**. PromptEnvy then saves prompt pairs, templates, seeds, cleanup settings and timestamps. Recording starts off. The browser saves results when it receives a PromptEnvy execution event. Previewing, editing and headless API calls without a connected editor do not record entries. A cached result uses its existing run ID.

![Prompt History with images, ratings, tags, and actions for each run](history.png)

After a successful job, the connected browser checks ComfyUI job history for the recorded run. Reopen **Prompt History** after completion to see searchable model and LoRA names and links to saved images. PromptEnvy follows downstream connections and reads literal `ckpt_name`, `unet_name` and `lora_name` inputs from those nodes and their dependencies. Merged branches can show several loaders. Custom loaders and dynamically supplied names may be missing. These details are informational and restoring text leaves the workflow loaders unchanged.

Labels with a **T** icon list text encoder filenames from connected CLIP loaders, including multi-encoder loaders and matching Director client branches. **Embedded** identifies the checkpoint supplying CLIP when a separate encoder filename is unavailable. These names come from graph connections, independently of the token counter setting. Custom switches, dynamically supplied filenames and inactive paths can make the list incomplete or include unused encoders. The dashboard lists recorded encoders under **Setup → Text encoders**.

Each entry can include up to 64 names per category and 64 output image references. Available temporary output previews can be archived as reduced WebP copies in the history database. JSON exports include image references. If job history is unavailable, the prompt record still works.

The history search bar and dashboard filters stay pinned while you scroll. Open **Prompt History** on a node to search across entries for the current ComfyUI user. Results update as you type, and **Favorites** shows only the runs you marked. Click the heart, a star or the tag button on a run. Changes save at once. Click the current star again to clear the rating. Separate tags with commas, then press Enter. Click a thumbnail to open the available image. For batches, use the arrows to choose an output. Labels under each prompt name the models, LoRAs, text encoders and tags. Point at one to see its full file name. Icons on the right of each run compare it, explore its wording or delete it. Select **Compare** on two entries, even across pages, to see images, seeds and prompt text side by side. Each column has independent batch controls synced with its history card. Narrow windows stack the entries. Missing images leave the text available. The **×** on an image detaches it from its history entry. **Delete** removes an entry after confirmation.

- **Use exact text** locks both resolved prompts on the current node.
- **Use templates** restores editable templates and the recorded seed. The current workflow supplies connected inputs.
- **Reroll** restores templates with the next seed. None of these actions queues a generation.

![Two runs with the same seed side by side, with buttons to prefer one](history-compare.png)

When two entries have the same PromptEnvy seed, choose **Prefer A** or **Prefer B**. Switch sides or use **Clear preference** at any time. The choice follows the prompt pair even if you reverse the comparison order. It applies to the whole run, including every batch image. Matching prompt seeds do not guarantee matching sampler seeds or model settings. Different seeds still support visual comparison.

Preferences stay in the local history database and are excluded from JSON exports. Deleting either entry removes its comparison. Winning at least one comparison gives an entry one extra autocomplete boost, regardless of win count. Votes leave ratings and favorites unchanged.

**History influence** ranges from 0 (off) to 100. Increasing it boosts frequent tags and combinations in the latest 20 entries across nodes, separately for positive and negative prompts. Favorites and ratings of 4–5 get extra weight. Ratings of 1–2 are skipped. This control is independent of recording and the existing in-memory suggestions.

By default the database is stored in plain text within SQLite at `PromptEnvy/history.sqlite3` under the ComfyUI user directory on the server. Users sharing a ComfyUI profile share its history. Turning off recording keeps existing entries. History records node results even if downstream image generation fails.

## Prompt dashboard

Open **Prompt History → Dashboard** to see what your recorded prompts are made of, including imports. Pick the last 7 days, last 30 days or all time, and positive or negative prompts. It reads up to the latest 3,000 runs and says so when there are more. Everything is worked out on your computer from the history you already have. Use **Refresh** after more runs.

![The Words page listing phrases, words and tags with what usually comes next](dashboard-words.png)

- **Overview** shows runs, different prompts, different words and days used, a chart of runs per day (UTC) and your latest images. Rated images come first. All time charts the last 30 days.

  ![The Overview page with headline numbers, runs per day and the highest-rated images](dashboard-overview.png)

- **Words** lists your most used phrases, words and comma-separated tags. Choose a phrase or word to see what usually comes next and what it is **often paired with**: "57% vs 40%" means it is in 57% of prompts with that word and 40% of all prompts. Phrases have two to six words, appear in at least two different prompts and work for sentences as well as tags. Weights, LoRA tags and very common words such as "the" are left out. Repeated runs of one prompt count once for phrases and words. Tags count every run.
- **Learning** shows how [predictions](suggestions.md#next-words-and-phrases) improve as history grows. It hides your newest tenth of prompts, learns from more and more of the older ones, then counts how often the right next word is offered after two typed letters. It uses all recorded prompts and templates in the latest 3,000 runs, whatever period is chosen, and needs 20 different prompts.

  ![The Learning page with a bar for each step of history learned](dashboard-learning.png)

- **Setup** lists the models, LoRAs, text encoders and wildcard picks you use most. Model and LoRA lists cover both prompt sides.
- **Try wording** checks a draft for repeated tags and possible replacements. See [Explore wording](suggestions.md#explore-wording).

**Rank by → Most liked** appears once a run in the period is a favorite, rated 4–5 or an A/B winner. Counts describe what appeared together, not the effect of a word.

New unlocked runs record the selected wildcard list lines before nested expansion and cleanup, up to 32 per side with names and lines up to 128 characters each. These selections travel with history JSON exports. Older or locked runs have no inferred picks.
