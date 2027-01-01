# Keep live Narrative previews usable (#110)

## Why

A watcher can extend the current capture while someone reads the preview. A fresh read then has different totals, so the service refuses to generate the approved review.

## What Changes

Rebuild the review through the watcher cutoffs recorded at preview. Verify the exact packet and all existing approval conditions. Show later activity on a fresh read.
