# Changelog

## Unreleased

- The icon is back on the right of each post button, and the name opens out to its left.
- Fix: pointing at the post's buttons drew a thin square box around them. The lens marked the dock with the class `lit`, which is the site's rim-light class, so it drew a square-cornered rim. The lens now uses its own class (`gliding`), and the browser test checks that no square rim is drawn.
- The like count reads inside the open pill (Like · 12, Liked · 13); the small number under the heart folds away while the pill is open.
- The nav has the same gliding lens as the post's buttons: one glass that springs to the tab you point at and fits it. One `glide()` drives every group of buttons, so they all move alike.
- The lens is tinted glass in the colour of the button under it (back to the top white, like red, copy link peach, share blue), blending from one colour to the next. A critically damped spring moves it in small fixed steps, so it glides the same at any frame rate, bends toward a new button instead of restarting, and stretches a little along its path like a drop. The icon now leads on the left and the name (Like, Liked, Share…) opens on its right as the pill grows. The browser test checks the lens fits the button, takes its colour, and that the icon leads.
- The post's buttons share one gliding lens: a near-white glass that travels to the button you point at and fits its name as it opens, while the others step back. Back to the top is a solid near-white sphere with a dark arrow. Liking blooms red ink out from where you clicked and settles into a tint (no burst). The browser test waits for the Resume scroll to settle before checking the top of the page (it was flaky).
- Fix: the post's buttons showed no name on hover (the name had only the sphere's 52 px to grow into). The browser test now hovers Share and Copy link on a post.
- Motion is slow in and slow out, the same on both sides (`--fluid` is now cubic-bezier(.65,0,.35,1), `--t` 1 s, colours .8 s). A button's name now opens to exactly its own width (a grid that grows from 0fr to 1fr, not a guessed max-width), so the whole curve can be seen instead of ending early with a jump. The browser test checks the curve is symmetric, takes about a second and is the only one in use.
- The footer is a sign-off: "— Yash" in the serif, a line about the blog (`signature`, `signoff` in blog.toml), the verse as an epigraph, then RSS, GitHub, LinkedIn and X as the same glass spheres as the post's buttons (their name slides out to the right, pushing the others along).
- One motion for the whole site: a gentle ease in and out (`--fluid`) at a calm pace (`--t` .85 s, colours .6 s) on every hover, sheet, card and button; names open after a short rest (.12 s), the like beats without a bounce, page cross-fades are slower, and a card's tilt trails the pointer.
- The reading bar at the top follows the page exactly like the scrollbar (it used to count only the post's text, so it ran ahead of the scroll). The browser test checks it at 0, 25, 50, 75 and 100% down the page, also after a resize.
- A post's "On this page" is a thin line beside the titles with a near-white marker that slides to the section you're in and grows as you read through it; the titles leave out their emoji (they stay in the post).
- Like, copy link, share and back to the top are separate glass spheres on the right, like the portfolio's links: pointing at one slides its name out to the left in its colour (like red, share blue). Back to the top is first and shows once you've scrolled; the like button says Liked. On a phone they sit in a row along the bottom.
- The browser test builds without the real likes Worker (`VANMAYA_LIKES_API=""`), so its like checks pass again.
- A post's own image (Kīrti's 16:9 cover) is shown whole: no cropping on the home page, the cards, the topic pages or the post, and no tag, icon or shade drawn over it. Posts without an image keep the drawn covers.
- index.json lists each post's image (`i`, its full URL), for the portfolio's Blog page.

## 0.1.0 (2026-12-07)

- The blog: home with the big headline, a featured post and a bento grid; a page per topic; each post with its contents, reading progress and a like dock; 404, RSS, sitemap and link previews.
- Spatial on true black: graphite glass that floats, rim light that follows the pointer, pages that cross-fade with the cover growing into the post, all of it off under reduced motion.
- Search (`/`, `Ctrl+K`) and sort on every list; likes through a Cloudflare Worker at likes.theyashsawarkar.dev (one per browser, nothing personal kept, rate-limited).
- Every "Yash Sawarkar" opens the portfolio; coming back lands where you were, and a half-read post offers to resume.
