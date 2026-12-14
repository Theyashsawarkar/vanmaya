+++
title = "My settings app marked the chosen theme twice, and GTK picked one of the colours"
summary = "In vinyasa, GTK drew the selected theme's name in its own accent, on top of the card's accent outline. One CSS line fixed it, and the same idea reshaped the rest of the look."
date = 2026-12-31
category = "linux"
tool = "vinyasa"
cover = "my-settings-app-marked-the-chosen-theme-twice-and-gtk.png"
+++
Open the Theme page in vinyasa 0.1.0 and look at the card for the theme you're using. It has an accent outline around it. Its name is in colour too: the label under the little desktop preview reads "Vayu" in purple, while every other card's name is plain text. The page you're on in the sidebar has a coloured bar down its left edge as well.

The screenshots in the README are still from 0.1.0, so you can see all of this there. None of it was wrong on its own. Together, the screen marked "this one" in several places at once.

## Where the second colour came from

The outline was mine. In the app's stylesheet, a selected card gets a border in the theme's accent:

```css
flowboxchild:selected .theme-card { border-color: @accent; }
flowboxchild:selected .thumb { outline: 2px solid @accent; }
```

The coloured name wasn't. vinyasa's cards live in a `Gtk.FlowBox`, and when a `flowboxchild` is selected, GTK styles the labels inside it as selected. The name came out in GTK's own accent. I never set a colour for `.card-title` in the selected state, so GTK's default won.

## One line of CSS

The fix is to say what the label's colour should be when its card is selected:

```css
flowboxchild:selected .card-title, flowboxchild:selected .card-sub { color: @text; }
```

`@text` is the theme's text colour, the same one every other card uses for its name. The selected card now looks like its neighbours, plus the outline. The outline is the only thing that says it's selected.

That's the whole fix for the name. Since it took one selector, I went looking for other places where selection was marked louder than it needed to be.

## The sidebar lost its left bar

The page you're on used to have a bar on its left edge. Now the selected row is a slightly brighter pane of glass with a thin rim:

```css
.sidebar row { border-radius: 14px; margin: 1px 8px; padding: 6px 10px; color: @subtext0; }
.sidebar row:selected { background-color: alpha(@accent, 0.15); color: @text;
                        box-shadow: inset 0 0 0 1px alpha(@accent, 0.22); }
```

It's a 15% wash of the accent and a 1px inset rim at 22%. Unselected rows are in `@subtext0`, the selected one goes to `@text`, so the label gets brighter rather than changing hue. The row the keys act on inside a page (`.setting.cursor`) already used the same wash and rim, so the sidebar and the page now mark "where you are" the same way.

## Rounder, and pills

The rest of the Spatial look is shape. Setting rows have an 18px radius, theme cards 20px, the help and palette overlays 24px. Segmented buttons, like the Dark/Light pair, are pills:

```css
.segmented button { border-radius: 999px; }
.segmented button:checked { background-color: @accent; color: @crust; }
```

The checked segment still uses the accent, as do switches, slider highlights and the main button. In those places the colour tells you a state: on, how far, which one. A coloured label on an already outlined card didn't add anything.

## The website went the same way, in two passes

The website got Vayu's Spatial look in this release too: graphite glass, a floating navigation bar, near-white for links and the main button. In the first pass, I kept the tool's own colour as a signature in three places: a glow behind the logo, a line beside the shloka, and the dots on the releases.

The next pass took two of those out. There's no glow behind the logo now and no coloured line beside the verse. The hero is centred with the logo and the verse, the page you're on in the nav is a white pill, the "On this page" and footer panels are glass, and releases are cards. Behind everything sits the tool's own screenshot, blurred far out of focus. The comment at the top of the site's CSS in `scripts/build-site.py` says where that left the colour:

```css
/* Vayu's Spatial look (the same as vayu.theyashsawarkar.dev): graphite
   glass floating over the tool's own screenshot, blurred far out of focus;
   very round; where you are is a near-white pill or brighter glass; no
   glows; colour only where it means something. The tool's own colour
   (--tool) is only its signature: the release dots. */
```

So the first version of "colour only as a signature" still had too much colour. The changelog keeps both entries, so you can see the first idea and the correction. All-caps labels went too.

## What I'd do differently

I'd style the selected state of every widget I put in a `FlowBox` or `ListBox` from the start. GTK's defaults for `:selected` reach the children too, and if you don't set a colour, you get GTK's. In my case, one missing rule produced a second marker on the card.

The README screenshots also need retaking. They still show the left bar and the coloured name that this release removed.

The takeaway is easy to check on your own UI: count how many things change when one item is selected. If the answer is more than one, the extra ones probably aren't telling anybody anything. Keep the accent for state (on, off, how much, which one) and let it mark each thing once.

## Also in this release

- The website footer's family list now includes pranali, and the site builder passes ruff.
- The site publishes itself to AWS (S3 and CloudFront) on every push that touches `docs/`. The workflow gets its role from GitHub OIDC, so no AWS keys are stored in the repo. It reads the host from `docs/CNAME`, refuses anything that isn't a theyashsawarkar.dev host, syncs `docs/` to that host's folder in the bucket, and invalidates the CloudFront cache for it.

vinyasa is the settings app for Vayu: themes for every tool through varna, plus fonts, wallpaper and window gaps, all with vim keys. It's at https://vinyasa.theyashsawarkar.dev/ and on my GitHub at https://github.com/Theyashsawarkar/vinyasa.
