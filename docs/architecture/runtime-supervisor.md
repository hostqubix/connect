# Runtime Supervisor

Internal `connect runtime run` command enforces single-instance locking with PID + start-time identity checks, heartbeats, exponential backoff, and crash-loop detection.
