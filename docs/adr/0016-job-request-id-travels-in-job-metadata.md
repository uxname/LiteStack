# ADR 0016: a job's request id travels in the job metadata

- **Date:** 2027-01-01
- **Status:** accepted; replaces the payload rule in the consequences of [ADR-0004](./0004-logs-are-the-diagnostic-surface.md)

## Context

The backend moved its jobs from asynq to River (backend ADR-0011). ADR-0004 requires every job
payload type to keep a `request_id` field, because asynq had no headers.

## Decision

The queue's middleware writes `request_id` into each job's metadata on insert and puts it on the
job's log lines and context. Job argument types carry no such field.

## Alternatives

- **Keep the field in every payload.** Each new job type must remember it.

## Consequences

A new job is correlated without any code of its own. The rest of ADR-0004 stands.
