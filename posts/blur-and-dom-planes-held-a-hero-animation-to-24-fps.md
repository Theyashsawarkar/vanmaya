+++
title = "Blur and DOM planes held a hero animation to 24 fps"
summary = "A landing-page hero ran at 24 fps in headless Chromium. I switched parts off one at a time, found blur and DOM planes were the cost, and got it to 60 fps."
date = 2027-01-13
category = "devlog"
cover = "blur-and-dom-planes-held-a-hero-animation-to-24-fps.png"
+++
The hero animation on a new landing page measured 24 fps in headless Chromium with the GPU on. It shows a boarding pass, and paper planes (the product's logo) fly an application to each job site. That's well under half of 60.

The page was one piece of a larger day. The product is a job auto-apply service, and it went from idea to live in a single day: landing page, API, three environments and a deploy pipeline. The animation is the part with a clear before and after, so this post is mostly about that. The rest of what shipped is at the end.

## What the hero was doing

The hero had three parts that turned out to cost frames:

- a boarding pass of live-blurred glass, under the moving planes
- a soft background light with a full-screen 70px blur on it
- the paper planes, as DOM elements

Together they gave 24 fps.

## Finding the cost by switching things off

I found the causes by switching parts off one at a time and measuring the frame rate.

Three causes came out of it:

1. **Live-blurred glass under moving planes.**
2. **A full-screen 70px blur on the background light.**
3. **The planes as DOM elements.**

The third one had its own number. In headless Firefox, hiding the DOM planes alone took the page from 14 fps to 61 fps. Nothing else changed: same glass, same background. That one test decided where the planes would go next.

## The fixes

### Tinted glass instead of live blur

The glass became a tint in the page instead of a live blur. Here's a simplified sketch of the change. The values are examples, not the page's real ones:

```css
/* before: live-blurred glass */
.pass {
  backdrop-filter: blur(16px);
  background: rgba(255, 255, 255, 0.1);
}

/* after: tinted glass, no live blur */
.pass {
  background: rgba(255, 255, 255, 0.14);
  border: 1px solid rgba(255, 255, 255, 0.25);
}
```

### Plain gradients instead of a 70px blur

The soft background light had a 70px blur on it. It became plain soft gradients, with no blur. Again a sketch with example values:

```css
/* before: a full-screen element blurred by 70px */
.glow {
  position: fixed;
  inset: 0;
  filter: blur(70px);
}

/* after: the light as plain soft gradients */
.glow {
  position: fixed;
  inset: 0;
  background:
    radial-gradient(40% 35% at 30% 30%, rgba(120, 160, 255, 0.35), transparent 70%),
    radial-gradient(35% 30% at 75% 60%, rgba(255, 170, 120, 0.25), transparent 70%);
}
```

### Planes and trails on one canvas

The planes and their trails moved off the DOM and onto a single canvas. A simplified sketch, not the page's real code:

```js
const canvas = document.querySelector('#planes');
const ctx = canvas.getContext('2d');

function frame(t) {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  for (const plane of planes) {
    plane.update(t);
    drawTrail(ctx, plane);
    drawPlane(ctx, plane);
  }
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
```

## The result

In headless Chromium with the GPU on, the hero went from **24 fps to 60 fps** with all three changes in.

The Firefox number backs up the canvas move: hiding the DOM planes alone took it from 14 fps to 61 fps. That's why they went to a canvas.

## What carries over

The method is the part worth reusing. When an animation is slow, switching parts off one at a time and measuring after each change gives you the causes from the page itself, not from a guess.

It's also worth measuring in more than one browser. Chromium showed the overall problem. Firefox put a number on the planes alone.

## Also shipped that day

The animation was one part of the landing page, and the landing page was one part of the day.

**Landing page.** The boarding-pass hero, a floating dock and buttons, and an early-access list.

**API.** Node, Hono and Postgres, with the whole data model in from the start:

- a shared catalogue of 19 job sites that candidates can extend
- encrypted site logins with recorded consent
- a per-site profile tune-up where the candidate approves each change
- resume templates
- a timeline for every application, with the answers given and screenshots
- a ledger that can never charge one application twice

It has 10 tests.

**Environments.** Three of them: Docker on the laptop, then staging and production on one existing t4g.small that's shared with another product. Both sit behind a Cloudflare Tunnel, so the server has no open ports.

**CI/CD.** The pipeline uses GitHub OIDC, so there are no stored keys. Each image is built once, deployed to staging, and the same image is promoted to production. If a new version isn't healthy, the pipeline rolls back on its own.

The animation fix is the part with numbers to show.
