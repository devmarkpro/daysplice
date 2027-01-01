# Narrative preview cutoffs

The receipt keeps the server's preview time and the latest reported end for each watcher active in the preceding minute. Window, AFK and browser watchers can finish at different times. Clip events to those bounds for both the rollup and optional focus calculation. Earlier corrections still change the packet.

That minute can span two reporting dates. Bypass the daily cache for those dates so verification checks the recorded bounds and never caches a clipped day for ordinary reports.

Only the in-memory receipt knows these cutoffs. Keep the receipt single-use and check both receipt expiry and historical cache age against the live clock. New previews and saved-review reads use fresh evidence.
