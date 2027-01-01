# Custom Decimal Rollover Versioning

HostQubix Connect uses a custom **decimal rollover** versioning scheme while remaining valid SemVer syntax (`MAJOR.MINOR.PATCH`).

## Rules

- `MAJOR` is a non-negative integer (`0`, `1`, `2`, ..., `10`, ...).
- `MINOR` is constrained between `0` and `9`.
- `PATCH` is constrained between `0` and `9`.
- No leading zeros.

::: info Important
Because decimal rollover increments `MAJOR` after `x.9.9`, a major version increment **does not necessarily imply a breaking change**. Always review the changelog and release notes.
:::

## Automatic Increment Examples

| Current | Next | Rule Applied |
|---|---|---|
| `1.0.0` | `1.0.1` | Increment PATCH |
| `1.0.8` | `1.0.9` | Increment PATCH |
| `1.0.9` | `1.1.0` | PATCH rollover → reset to 0, increment MINOR |
| `1.8.9` | `1.9.0` | PATCH rollover |
| `1.9.9` | `2.0.0` | PATCH & MINOR rollover → increment MAJOR |
| `9.9.9` | `10.0.0` | Rollover continues beyond single-digit MAJOR |

Automatic increments never generate `1.0.10`, `1.10.0`, or `2.4.15`.

## Prereleases

Prerelease channels (`alpha`, `beta`, `rc`) may use counters greater than 9:

```text
1.3.0-alpha.1 -> 1.3.0-alpha.2 -> 1.3.0-beta.1 -> 1.3.0-rc.1 -> 1.3.0
```

| Channel | npm dist-tag |
|---|---|
| `stable` | `latest` |
| `alpha` | `alpha` |
| `beta` | `beta` |
| `rc` | `rc` |

## Checking & Previewing Versions

```bash
connect release current
connect release next
connect release next --beta
connect release check
connect release --dry-run
```
