# 1. Store to-dos in SQLite

Date: 2026-12-01

## Status

Accepted

## Context

The service runs on one machine and keeps a few thousand rows.

## Decision

Use SQLite through the standard library, behind the store module.

## Consequences

Only the store touches SQL, so swapping the database later stays a one-module change.
