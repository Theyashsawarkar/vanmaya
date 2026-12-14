+++
title = "You pay monthly for links and get a spreadsheet. I built the dashboard instead."
summary = "Sambandh is live: honest backlinks built with the client, on a live dashboard of every prospect, pitch, reply and won link, plus real Search Console numbers."
date = 2027-01-21
category = "devlog"
cover = "you-pay-monthly-for-links-and-get-a-spreadsheet-i-built-the.png"
+++
Most link building is sold the same way. You pay an agency every month, and what comes back is a spreadsheet. A list of URLs. You don't see the work behind it. You're paying for work you can't look at.

The tools don't fix that either. Ahrefs and Semrush show the gap between your site and a competitor's. They don't close it. Outreach tools still need you to do the work.

Sambandh is my answer to that gap, and it's live now. It's a link-building service with its own software: honest backlinks from real, relevant sites, built together with the client, on a live dashboard where the client sees every prospect, every pitch, every reply and every link won.

## Where link building goes dark

The spreadsheet shows the result: a list of URLs. It doesn't show the work that produced them.

That's the part Sambandh puts on screen. Every prospect, every pitch, every reply and every link won is on the client's dashboard while it happens.

## The rule underneath it

There's one rule the whole service runs on:

> No paid links, no private blog networks, no link swaps at scale. Only sites a real editor chose to link from.

Showing the work and keeping that rule go together. The dashboard lists every pitch and every reply, and the client is the one looking at it.

## What a client sees

The dashboard has 10 client pages. The sidebar splits them into results (overview, backlinks, rankings, traffic and authority, competitors) and the work itself (prospects, outreach, a work log, monthly reports).

The screenshot uses sample data: a made-up tea company on an `.example` domain. None of its numbers are real results, so I'll describe what the page does rather than what it says.

The overview puts a handful of headline numbers across the top: live backlinks, referring domains, authority, organic visits, keywords in the top 10, and the average authority of new links. Under that there's a chart of links built per week, split into followed and nofollow, so you can see the pace of the work and the mix.

Next to the chart is a panel called **This period**, with the subtitle "What changed, in plain words". Each line is one kind of change:

- **Won**: how many links went live, from how many sites
- **Best link**: the strongest site that linked, and which page it linked to
- **Biggest climb**: the search that moved the most
- **Page one**: searches that reached the top 10
- **Lost**: links that were removed
- **Waiting**: links placed but not live yet

I want to point at **Lost**. The panel shows losses next to the wins, in the same words, and the sample text for it reads "we're asking for them back".

Further down, keyword positions are grouped into buckets (top 3, 4 to 10, 11 to 20, 21 to 50, 51 to 100, not yet ranking), so you see the spread of every tracked search.

## Real Search Console numbers, read-only

The traffic side of the dashboard comes from Google Search Console: clicks, searches and positions. Around it sit traffic and authority, competitors, keyword positions and a monthly report.

Search Console is connected **read-only**, and no keys are stored anywhere. The client isn't handing over anything that can change their site's setup in Search Console. And the numbers on the page are Google's, not my estimate of how things are going. When a service reports on its own work, the useful numbers are the ones it can't edit.

## Running it as one developer

Sambandh is built in public by one developer: me.

- There's a **production** and a **staging** environment.
- **Every deploy is checked**, and if the checks fail it's **rolled back automatically**. A bad deploy doesn't wait for me to notice it.
- There are **9 alarms** watching it.
- The whole thing costs **about Rs 1,260 a month** to run.

That last number is the one I'd point other solo builders at. A product with staging, checked deploys with automatic rollback and real alerting doesn't need a big bill. The rollback is what makes shipping alone safe: the cost of a mistake is a failed deploy that undoes itself, not a broken dashboard in front of a client.

## Who it's for first

I'm taking a few clients first. It's a small team and the spots are limited. I'm starting with Indian SaaS and D2C founders and small agencies.

The sign-up form on the Sambandh site asks three things: about your site, the searches you want to show up for, and your competitors. We reply to every one personally.

## What I'd tell anyone buying links

If you can't see the pitch, you can't judge the link. Whoever builds links for you, ask to see the prospects they picked and what they sent, not only the URLs that came out the other end. The URLs are the least informative part of the work.

## Also in this launch

- Competitor tracking and keyword positions in the same dashboard as the links
- A monthly report alongside the live pages
- A work log page in the dashboard
