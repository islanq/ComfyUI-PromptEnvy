# PromptEnvy icons

Open the Editor, Workflow, and Library & AI SVG sheets to compare the 36 icons on a dark background. Each icon uses a 24 × 24 grid and a 1.75 px outline. The three sheet colors are examples for the theme.

The individual SVGs live in `individual/`. Inline them to inherit the control's CSS `color`. An SVG loaded as an image uses its own color context.

For a shared sprite, serve `sprite.svg` with the extension and reference the icon ID listed on the sheet. Give the enclosing button a visible label or an accessible name.

```html
<button type="button">
  <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
    <use href="sprite.svg#stash"></use>
  </svg>
  Stash
</button>
```
