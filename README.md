# Dingvote™

Your Personalized Voting & Polling Assistant. A small static site for friend groups to vote on things
(escape rooms, restaurants, whatever) with seven counting methods: plurality, approval, ranked choice (IRV),
Borda, Condorcet, score and STAR. Every poll is re-tallied under every method for comparison.

- Hosting: GitHub Pages (static files, no build step).
- Data: Supabase. Run `supabase/schema.sql` once in the Supabase SQL Editor.
- Config: `js/config.js` holds the Supabase URL and publishable key (safe to be public; the database
  rules in the schema decide what it can do).

Run locally: `python3 -m http.server 8765` then open http://localhost:8765.
