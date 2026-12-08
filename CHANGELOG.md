# Changelog

## Unreleased

- A post's own image (Kīrti's 16:9 cover) is shown whole: no cropping on the home page, the cards, the topic pages or the post, and no tag, icon or shade drawn over it. Posts without an image keep the drawn covers.
- index.json lists each post's image (`i`, its full URL), for the portfolio's Blog page.

## 0.1.0 (2026-12-07)

- The blog: home with the big headline, a featured post and a bento grid; a page per topic; each post with its contents, reading progress and a like dock; 404, RSS, sitemap and link previews.
- Spatial on true black: graphite glass that floats, rim light that follows the pointer, pages that cross-fade with the cover growing into the post, all of it off under reduced motion.
- Search (`/`, `Ctrl+K`) and sort on every list; likes through a Cloudflare Worker at likes.theyashsawarkar.dev (one per browser, nothing personal kept, rate-limited).
- Every "Yash Sawarkar" opens the portfolio; coming back lands where you were, and a half-read post offers to resume.
